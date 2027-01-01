import { Api } from 'telegram';
import {
  CRYPTO_CONSTANTS,
  getMimeType,
  type DriveFile,
  type DriveFilePart,
  type StorageChannelInfo,
} from '@gramdrive/core';
import { getActiveTelegramClient, withFloodRetry } from './telegramClient';

/**
 * GramDrive Zero-RAM Byte-Range Streaming Engine
 *
 * Bridges `<video>` / `<audio>` / streaming downloads via our Service Worker (`/sw.js`)
 * directly to Telegram MTProto `upload.getFile` with:
 * - Exact 4096-byte & 1 MiB boundary alignment required by Telegram DCs
 * - Seamless multi-part 512 MiB split-file virtual byte addressing (2 GB–20+ GB files!)
 * - Exact random-access AES-256-GCM (`TDE1`) block decryption (seek inside encrypted videos!)
 * - Bounded LRU chunk cache (max 24 × 1 MiB = 24 MB RAM regardless of video size!)
 * - Background read-ahead prefetching for zero-stall playback
 */

const BLOCK_PLAIN = CRYPTO_CONSTANTS.CHUNK_SIZE; // 1 MiB (1_048_576)
const BLOCK_STORED = BLOCK_PLAIN + 4 + CRYPTO_CONSTANTS.TAG_BYTES; // 1_048_596
const TDE1_HEADER = CRYPTO_CONSTANTS.HEADER_BYTES; // 13 bytes
const TG_FETCH_BLOCK = 512 * 1024; // 512 KiB — exact power of 2, divides 1 MiB, divisible by 4 KiB
const MAX_CACHED_CHUNKS = 24;

interface RegisteredStream {
  file: DriveFile;
  channel: StorageChannelInfo;
  encryptionKey: Uint8Array | null;
  mimeType: string;
  parts: DriveFilePart[];
  partDocs: Map<number, Api.Document>; // partIndex -> Api.Document
  partSalts: Map<number, Uint8Array>; // partIndex -> TDE1 8-byte salt
  cache: Map<string, Uint8Array>; // LRU cache: `${partIdx}:${chunkIdx}` -> bytes
  inFlight: Map<string, Promise<Uint8Array>>;
}

const streams = new Map<string, RegisteredStream>();
let listenerAttached = false;
let streamSeq = 0;

function resolveMime(file: DriveFile): string {
  const m = (file.mimeType || '').trim().toLowerCase();
  if (m && m !== 'application/octet-stream') return m;
  return getMimeType(file.name);
}

function lruGet(map: Map<string, Uint8Array>, key: string): Uint8Array | undefined {
  const hit = map.get(key);
  if (!hit) return undefined;
  map.delete(key);
  map.set(key, hit);
  return hit;
}

function lruSet(map: Map<string, Uint8Array>, key: string, value: Uint8Array) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > MAX_CACHED_CHUNKS) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
    else break;
  }
}

async function getPartDocument(stream: RegisteredStream, part: DriveFilePart): Promise<Api.Document> {
  const cached = stream.partDocs.get(part.partIndex);
  if (cached) return cached;
  if (!part.telegramMessageId) {
    throw new Error(`Missing Telegram message ID for part ${part.partIndex + 1}`);
  }
  const client = await getActiveTelegramClient();
  const peer = new Api.InputPeerChannel({
    channelId: BigInt(stream.channel.id) as unknown as Api.long,
    accessHash: BigInt(stream.channel.accessHash || '0') as unknown as Api.long,
  });
  const msgs = await withFloodRetry(() => client.getMessages(peer, { ids: [part.telegramMessageId!] }));
  const msg = msgs[0];
  if (
    !msg ||
    !(msg instanceof Api.Message) ||
    !(msg.media instanceof Api.MessageMediaDocument) ||
    !(msg.media.document instanceof Api.Document)
  ) {
    throw new Error(`Telegram message #${part.telegramMessageId} is unavailable.`);
  }
  stream.partDocs.set(part.partIndex, msg.media.document);
  return msg.media.document;
}

/**
 * Fetches an exact byte range `[start, end]` (inclusive) from a single Telegram document
 * using aligned 512 KiB `upload.getFile` RPC calls directly on the document's DC.
 */
async function fetchTelegramDocBytes(
  doc: Api.Document,
  start: number,
  end: number,
): Promise<Uint8Array> {
  const client = await getActiveTelegramClient();
  const location = new Api.InputDocumentFileLocation({
    id: doc.id,
    accessHash: doc.accessHash,
    fileReference: doc.fileReference,
    thumbSize: '',
  });
  const docSize = Number(doc.size?.toString() ?? 0);
  const safeEnd = Math.min(end, Math.max(0, docSize - 1));
  if (safeEnd < start) return new Uint8Array(0);

  const length = safeEnd - start + 1;
  const out = new Uint8Array(length);
  let writeOffset = 0;

  let cursor = start;
  while (cursor <= safeEnd) {
    const alignedOffset = Math.floor(cursor / TG_FETCH_BLOCK) * TG_FETCH_BLOCK;
    const chunkBytes = await withFloodRetry(async () => {
      const chunks: Uint8Array[] = [];
      let received = 0;
      for await (const chunk of client.iterDownload({
        file: location,
        dcId: doc.dcId,
        offset: BigInt(alignedOffset) as unknown as Api.long,
        requestSize: TG_FETCH_BLOCK,
        limit: 1,
        fileSize: doc.size,
      })) {
        const arr = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk as unknown as ArrayBuffer);
        const copy = new Uint8Array(arr.byteLength);
        copy.set(arr);
        chunks.push(copy);
        received += copy.byteLength;
        if (received >= TG_FETCH_BLOCK) break;
      }
      if (chunks.length === 1) return chunks[0];
      const merged = new Uint8Array(received);
      let off = 0;
      for (const c of chunks) {
        merged.set(c, off);
        off += c.byteLength;
      }
      return merged;
    });

    if (chunkBytes.byteLength === 0) break;
    const sliceStart = cursor - alignedOffset;
    const sliceEnd = Math.min(chunkBytes.byteLength, safeEnd - alignedOffset + 1);
    if (sliceEnd <= sliceStart) break;
    const slice = chunkBytes.subarray(sliceStart, sliceEnd);
    out.set(slice, writeOffset);
    writeOffset += slice.byteLength;
    cursor += slice.byteLength;
  }

  return writeOffset === out.byteLength ? out : out.subarray(0, writeOffset);
}

/** Fetches a single aligned 512 KiB plaintext chunk from an unencrypted part (with LRU caching). */
async function readPlainChunk(
  stream: RegisteredStream,
  part: DriveFilePart,
  chunkIndex: number,
): Promise<Uint8Array> {
  const key = `p:${part.partIndex}:${chunkIndex}`;
  const cached = lruGet(stream.cache, key);
  if (cached) return cached;

  const existing = stream.inFlight.get(key);
  if (existing) return existing;

  const promise = (async () => {
    const doc = await getPartDocument(stream, part);
    const docSize = Number(doc.size?.toString() ?? part.storedSize ?? part.partSize);
    const start = chunkIndex * TG_FETCH_BLOCK;
    const end = Math.min(docSize - 1, start + TG_FETCH_BLOCK - 1);
    const bytes = await fetchTelegramDocBytes(doc, start, end);
    lruSet(stream.cache, key, bytes);
    return bytes;
  })();

  stream.inFlight.set(key, promise);
  try {
    return await promise;
  } finally {
    stream.inFlight.delete(key);
  }
}

/** Fetches & AES-GCM decrypts a single 1 MiB `TDE1` block on demand for encrypted video seeking! */
async function readEncryptedBlock(
  stream: RegisteredStream,
  part: DriveFilePart,
  blockIndex: number,
): Promise<Uint8Array> {
  const key = `e:${part.partIndex}:${blockIndex}`;
  const cached = lruGet(stream.cache, key);
  if (cached) return cached;

  const existing = stream.inFlight.get(key);
  if (existing) return existing;

  const promise = (async () => {
    if (!stream.encryptionKey) {
      throw new Error('Encryption key required to stream this encrypted file.');
    }
    const doc = await getPartDocument(stream, part);
    let salt = stream.partSalts.get(part.partIndex);
    if (!salt) {
      const header = await fetchTelegramDocBytes(doc, 0, TDE1_HEADER - 1);
      if (header.byteLength < TDE1_HEADER) throw new Error('Corrupt TDE1 header.');
      salt = header.subarray(5, 13);
      stream.partSalts.set(part.partIndex, salt);
    }

    const docSize = Number(doc.size?.toString() ?? 0);
    const blockStart = TDE1_HEADER + blockIndex * BLOCK_STORED;
    const blockEnd = Math.min(docSize - 1, blockStart + BLOCK_STORED - 1);
    const rawBlock = await fetchTelegramDocBytes(doc, blockStart, blockEnd);
    if (rawBlock.byteLength < 4 + CRYPTO_CONSTANTS.TAG_BYTES) {
      throw new Error('Truncated TDE1 block.');
    }

    const rawLen = new DataView(rawBlock.buffer, rawBlock.byteOffset, rawBlock.byteLength).getUint32(0, false);
    const isLast = (rawLen & CRYPTO_CONSTANTS.FINAL_FLAG) !== 0;
    const cipherLen = rawLen & ~CRYPTO_CONSTANTS.FINAL_FLAG;
    const cipherSlice = rawBlock.subarray(4, 4 + cipherLen);

    const nonce = new Uint8Array(12);
    nonce.set(salt, 0);
    new DataView(nonce.buffer).setUint32(8, blockIndex >>> 0, false);

    const aad = new Uint8Array(9);
    const aadView = new DataView(aad.buffer);
    aadView.setUint32(0, CRYPTO_CONSTANTS.VERSION, false);
    aadView.setUint32(4, blockIndex >>> 0, false);
    aad[8] = isLast ? 1 : 0;

    const keyCopy = new Uint8Array(stream.encryptionKey);
    const cryptoKey = await globalThis.crypto.subtle.importKey('raw', keyCopy.buffer, { name: 'AES-GCM' }, false, ['decrypt']);
    const cipherCopy = new Uint8Array(cipherSlice);
    const plainBuf = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: nonce.buffer, additionalData: aad.buffer, tagLength: 128 },
      cryptoKey,
      cipherCopy.buffer,
    );
    const plain = new Uint8Array(plainBuf);
    lruSet(stream.cache, key, plain);
    return plain;
  })();

  stream.inFlight.set(key, promise);
  try {
    return await promise;
  } finally {
    stream.inFlight.delete(key);
  }
}

async function readStreamRange(
  stream: RegisteredStream,
  globalStart: number,
  globalEnd: number,
  prefetchNext = true,
): Promise<Uint8Array> {
  const totalSize = stream.file.sizeBytes;
  const clampedStart = Math.max(0, globalStart);
  const clampedEnd = Math.min(totalSize - 1, globalEnd);
  if (clampedEnd < clampedStart) return new Uint8Array(0);

  const output = new Uint8Array(clampedEnd - clampedStart + 1);
  let writePos = 0;
  let cursor = clampedStart;

  while (cursor <= clampedEnd) {
    // Locate the split part covering `cursor`
    const part =
      stream.parts.find((p) => cursor >= p.partOffset && cursor < p.partOffset + p.partSize) ||
      stream.parts[stream.parts.length - 1];
    if (!part) break;

    const localOffset = cursor - part.partOffset;
    const partRemaining = part.partSize - localOffset;
    const wantLen = Math.min(clampedEnd - cursor + 1, partRemaining);

    if (stream.file.encrypted) {
      const blockIdx = Math.floor(localOffset / BLOCK_PLAIN);
      const inBlock = localOffset % BLOCK_PLAIN;
      const blockBytes = await readEncryptedBlock(stream, part, blockIdx);
      const copyLen = Math.min(wantLen, blockBytes.byteLength - inBlock);
      if (copyLen <= 0) break;
      output.set(blockBytes.subarray(inBlock, inBlock + copyLen), writePos);
      writePos += copyLen;
      cursor += copyLen;

      if (prefetchNext && cursor > clampedEnd && (blockIdx + 1) * BLOCK_PLAIN < part.partSize) {
        readEncryptedBlock(stream, part, blockIdx + 1).catch(() => {});
      }
    } else {
      const chunkIdx = Math.floor(localOffset / TG_FETCH_BLOCK);
      const inChunk = localOffset % TG_FETCH_BLOCK;
      const chunkBytes = await readPlainChunk(stream, part, chunkIdx);
      const copyLen = Math.min(wantLen, chunkBytes.byteLength - inChunk);
      if (copyLen <= 0) break;
      output.set(chunkBytes.subarray(inChunk, inChunk + copyLen), writePos);
      writePos += copyLen;
      cursor += copyLen;

      if (prefetchNext && cursor > clampedEnd && (chunkIdx + 1) * TG_FETCH_BLOCK < part.partSize) {
        readPlainChunk(stream, part, chunkIdx + 1).catch(() => {});
      }
    }
  }

  return writePos === output.byteLength ? output : output.subarray(0, writePos);
}

/** Attaches the Service Worker MessageChannel RPC listener once per browser tab. */
export function ensureStreamListener(): void {
  if (listenerAttached || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  listenerAttached = true;

  navigator.serviceWorker.addEventListener('message', async (event) => {
    const port = event.ports?.[0];
    const msg = event.data;
    if (!port || !msg || !msg.type) return;

    if (msg.type === 'GD_STREAM_META') {
      const stream = streams.get(msg.streamId);
      if (!stream) {
        port.postMessage({ error: 'Stream not registered or expired.' });
        return;
      }
      port.postMessage({
        size: stream.file.sizeBytes,
        mimeType: stream.mimeType,
        fileName: stream.file.name,
      });
      return;
    }

    if (msg.type === 'GD_STREAM_CHUNK') {
      const stream = streams.get(msg.streamId);
      if (!stream) {
        port.postMessage({ error: 'Stream not registered or expired.' });
        return;
      }
      try {
        const bytes = await readStreamRange(stream, msg.start, msg.end, !msg.isDownload);
        const transferable = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
          ? (bytes.buffer as ArrayBuffer)
          : bytes.slice().buffer;
        port.postMessage({ buffer: transferable }, [transferable]);
      } catch (err) {
        port.postMessage({ error: err instanceof Error ? err.message : String(err) });
      }
    }
  });
}

/** Ensures the streaming Service Worker is installed and actively controlling this page. */
export async function ensureServiceWorkerReady(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return false;
  ensureStreamListener();
  try {
    await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    await navigator.serviceWorker.ready;
    if (navigator.serviceWorker.controller) return true;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 1500);
      navigator.serviceWorker.addEventListener(
        'controllerchange',
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
    });
    return Boolean(navigator.serviceWorker.controller);
  } catch {
    return false;
  }
}

/** Registers a Telegram file for zero-RAM HTTP 206 streaming (and/or disk download). */
export function registerTelegramStream(
  file: DriveFile,
  channel: StorageChannelInfo,
  encryptionKey: Uint8Array | null,
): { streamId: string; streamUrl: string; downloadUrl: string } {
  ensureStreamListener();
  const streamId = `${file.id}-${++streamSeq}`;
  const sortedParts = [...file.parts].sort((a, b) => a.partIndex - b.partIndex);

  // Normalize missing partOffset/partSize for single-part files
  const normalizedParts: DriveFilePart[] =
    sortedParts.length === 1
      ? [{ ...sortedParts[0], partOffset: 0, partSize: file.sizeBytes }]
      : sortedParts;

  streams.set(streamId, {
    file,
    channel,
    encryptionKey,
    mimeType: resolveMime(file),
    parts: normalizedParts,
    partDocs: new Map(),
    partSalts: new Map(),
    cache: new Map(),
    inFlight: new Map(),
  });

  const encId = encodeURIComponent(streamId);
  return {
    streamId,
    streamUrl: `/__stream/${encId}`,
    downloadUrl: `/__download/${encId}`,
  };
}

/** Frees a registered stream and its bounded LRU cache. */
export function unregisterTelegramStream(streamId: string | null): void {
  if (!streamId) return;
  const s = streams.get(streamId);
  if (s) {
    s.cache.clear();
    s.partDocs.clear();
    s.partSalts.clear();
    s.inFlight.clear();
    streams.delete(streamId);
  }
}
