import { PROTOCOL } from './protocol.js';

/**
 * TeleDrive v1.6+ compatible zero-knowledge encryption implemented with standard Web Crypto API.
 * Works identically across Browsers, Cloudflare Workers, and Node.js 20+.
 *
 * Binary wire formats:
 * - TDE1 stream: "TDE1" + 0x01 + salt(8) + blocks of [u32BE len|(isLast?0x80000000:0)] + AES-GCM(1MiB) + tag(16)
 *   Nonce = salt(8) || u32BE(blockIndex); AAD = u32BE(1) || u32BE(blockIndex) || u8(isLast ? 1 : 0)
 * - tde1:/tdk1: caption: prefix + Base64(nonce(12) || AES-GCM(utf8 json) || tag(16))
 * - TDFS folders seal: "TDFS" + nonce(12) + AES-GCM(utf8 json) + tag(16)
 * - TDKB key backup: "TDKB" + 0x01 + iterations(u32BE) + salt(16) + hintLen(u16BE) + hint(utf8) + nonce(12)||GCM(kek, key)||tag(16)
 */

const TDE1_MAGIC = new Uint8Array([0x54, 0x44, 0x45, 0x31]); // "TDE1"
const TDFS_MAGIC = new Uint8Array([0x54, 0x44, 0x46, 0x53]); // "TDFS"
const TDKB_MAGIC = new Uint8Array([0x54, 0x44, 0x4b, 0x42]); // "TDKB"

export const CRYPTO_CONSTANTS = {
  VERSION: 1,
  SALT_BYTES: 8,
  KEYBACKUP_SALT_BYTES: 16,
  CHUNK_SIZE: 1024 * 1024, // 1 MiB
  TAG_BYTES: 16,
  NONCE_BYTES: 12,
  HEADER_BYTES: 4 + 1 + 8, // 13 bytes
  FINAL_FLAG: 0x80000000,
  DEFAULT_PBKDF2_ITERATIONS: 310_000,
  MAX_HINT_BYTES: 128,
} as const;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function getSubtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error('Web Crypto API is unavailable in this environment.');
  return s;
}

function randomBytes(length: number): Uint8Array {
  const buf = new Uint8Array(length);
  globalThis.crypto.getRandomValues(buf);
  return buf;
}

function toArrayBuffer(view: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(view.byteLength);
  copy.set(view);
  return copy.buffer;
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((acc, a) => acc + a.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const arr of arrays) {
    out.set(arr, offset);
    offset += arr.byteLength;
  }
  return out;
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < a.byteLength; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  if (clean.length % 2 !== 0) throw new Error('Invalid hex string length.');
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

export function generateContentKey(): Uint8Array {
  return randomBytes(32);
}

async function importAesKey(rawKey: Uint8Array): Promise<CryptoKey> {
  if (rawKey.byteLength !== 32) {
    throw new Error(`Expected 32-byte AES-256 key, got ${rawKey.byteLength} bytes.`);
  }
  return getSubtle().importKey('raw', toArrayBuffer(rawKey), { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
}

export async function sha256Hex(data: Uint8Array): Promise<string> {
  const digest = await getSubtle().digest('SHA-256', toArrayBuffer(data));
  return bytesToHex(new Uint8Array(digest));
}

function buildBlockNonce(salt: Uint8Array, blockIndex: number): Uint8Array {
  const nonce = new Uint8Array(12);
  nonce.set(salt.subarray(0, 8), 0);
  const view = new DataView(nonce.buffer);
  view.setUint32(8, blockIndex >>> 0, false);
  return nonce;
}

function buildBlockAad(blockIndex: number, isLast: boolean): Uint8Array {
  const aad = new Uint8Array(9);
  const view = new DataView(aad.buffer);
  view.setUint32(0, CRYPTO_CONSTANTS.VERSION, false);
  view.setUint32(4, blockIndex >>> 0, false);
  aad[8] = isLast ? 1 : 0;
  return aad;
}

/** Computes exact encrypted size in bytes for a plaintext payload of `plaintextSize`. */
export function encryptedStreamSize(plaintextSize: number): number {
  const size = Math.max(0, plaintextSize);
  const blocks = Math.max(1, Math.ceil(size / CRYPTO_CONSTANTS.CHUNK_SIZE));
  return CRYPTO_CONSTANTS.HEADER_BYTES + blocks * (4 + CRYPTO_CONSTANTS.TAG_BYTES) + size;
}

/** Encrypts raw file bytes into the TeleDrive `TDE1` 1 MiB chunked AES-256-GCM format. */
export async function encryptBytesTde1(rawKey: Uint8Array, plaintext: Uint8Array): Promise<Uint8Array> {
  const key = await importAesKey(rawKey);
  const salt = randomBytes(CRYPTO_CONSTANTS.SALT_BYTES);
  const header = concatBytes(TDE1_MAGIC, new Uint8Array([CRYPTO_CONSTANTS.VERSION]), salt);

  const totalBlocks = Math.max(1, Math.ceil(plaintext.byteLength / CRYPTO_CONSTANTS.CHUNK_SIZE));
  const chunks: Uint8Array[] = [header];

  for (let i = 0; i < totalBlocks; i++) {
    const start = i * CRYPTO_CONSTANTS.CHUNK_SIZE;
    const end = Math.min(plaintext.byteLength, start + CRYPTO_CONSTANTS.CHUNK_SIZE);
    const slice = plaintext.subarray(start, end);
    const isLast = i === totalBlocks - 1;

    const cipherBuf = await getSubtle().encrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(buildBlockNonce(salt, i)),
        additionalData: toArrayBuffer(buildBlockAad(i, isLast)),
        tagLength: 128,
      },
      key,
      toArrayBuffer(slice),
    );
    const cipherBytes = new Uint8Array(cipherBuf);
    const lenPrefix = new Uint8Array(4);
    new DataView(lenPrefix.buffer).setUint32(
      0,
      ((isLast ? CRYPTO_CONSTANTS.FINAL_FLAG : 0) | cipherBytes.byteLength) >>> 0,
      false,
    );
    chunks.push(lenPrefix, cipherBytes);
  }

  return concatBytes(...chunks);
}

/** Decrypts a TeleDrive `TDE1` encrypted payload back into plaintext bytes. */
export async function decryptBytesTde1(rawKey: Uint8Array, encrypted: Uint8Array): Promise<Uint8Array> {
  if (encrypted.byteLength < CRYPTO_CONSTANTS.HEADER_BYTES + 4 + CRYPTO_CONSTANTS.TAG_BYTES) {
    throw new Error('Encrypted payload is too short.');
  }
  if (!equalBytes(encrypted.subarray(0, 4), TDE1_MAGIC)) {
    throw new Error('Invalid TDE1 magic header.');
  }
  if (encrypted[4] !== CRYPTO_CONSTANTS.VERSION) {
    throw new Error(`Unsupported TDE1 version: ${encrypted[4]}`);
  }

  const key = await importAesKey(rawKey);
  const salt = encrypted.subarray(5, 13);
  const plainChunks: Uint8Array[] = [];
  const dataView = new DataView(encrypted.buffer, encrypted.byteOffset, encrypted.byteLength);

  let offset = CRYPTO_CONSTANTS.HEADER_BYTES;
  let blockIndex = 0;
  let sawLast = false;

  while (offset < encrypted.byteLength) {
    if (offset + 4 > encrypted.byteLength) throw new Error('Truncated TDE1 block length header.');
    const rawLen = dataView.getUint32(offset, false);
    offset += 4;

    const isLast = (rawLen & CRYPTO_CONSTANTS.FINAL_FLAG) !== 0;
    const cipherLen = rawLen & ~CRYPTO_CONSTANTS.FINAL_FLAG;
    if (offset + cipherLen > encrypted.byteLength) {
      throw new Error(`Truncated TDE1 block ${blockIndex}.`);
    }

    const cipherSlice = encrypted.subarray(offset, offset + cipherLen);
    offset += cipherLen;

    const plainBuf = await getSubtle().decrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(buildBlockNonce(salt, blockIndex)),
        additionalData: toArrayBuffer(buildBlockAad(blockIndex, isLast)),
        tagLength: 128,
      },
      key,
      toArrayBuffer(cipherSlice),
    );
    plainChunks.push(new Uint8Array(plainBuf));
    blockIndex += 1;

    if (isLast) {
      sawLast = true;
      break;
    }
  }

  if (!sawLast) {
    throw new Error('TDE1 stream missing final block marker.');
  }

  return concatBytes(...plainChunks);
}

/** Encrypts a small blob as `nonce(12) || ciphertext || tag(16)`. */
async function sealSmall(rawKey: Uint8Array, plaintext: Uint8Array): Promise<Uint8Array> {
  const key = await importAesKey(rawKey);
  const nonce = randomBytes(CRYPTO_CONSTANTS.NONCE_BYTES);
  const ct = await getSubtle().encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(nonce), tagLength: 128 },
    key,
    toArrayBuffer(plaintext),
  );
  return concatBytes(nonce, new Uint8Array(ct));
}

async function openSmall(rawKey: Uint8Array, blob: Uint8Array): Promise<Uint8Array> {
  if (blob.byteLength < CRYPTO_CONSTANTS.NONCE_BYTES + CRYPTO_CONSTANTS.TAG_BYTES) {
    throw new Error('Sealed blob is too short.');
  }
  const key = await importAesKey(rawKey);
  const nonce = blob.subarray(0, CRYPTO_CONSTANTS.NONCE_BYTES);
  const body = blob.subarray(CRYPTO_CONSTANTS.NONCE_BYTES);
  const pt = await getSubtle().decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(nonce), tagLength: 128 },
    key,
    toArrayBuffer(body),
  );
  return new Uint8Array(pt);
}

/** Encrypts a JSON manifest caption into `tde1:<base64>` (or `tdk1:<base64>` for per-drive keys). */
export async function encryptManifestCaption(
  rawKey: Uint8Array,
  manifestJson: string,
  prefix: 'tde1:' | 'tdk1:' = PROTOCOL.ENCRYPTED_MANIFEST_PREFIX,
): Promise<string> {
  const sealed = await sealSmall(rawKey, encoder.encode(manifestJson));
  return `${prefix}${bytesToBase64(sealed)}`;
}

/** Checks whether a caption is encrypted with `tde1:` or `tdk1:`. */
export function isEncryptedCaption(caption: string | null | undefined): boolean {
  const raw = (caption ?? '').trim();
  return (
    raw.startsWith(PROTOCOL.ENCRYPTED_MANIFEST_PREFIX) ||
    raw.startsWith(PROTOCOL.DRIVE_KEY_MANIFEST_PREFIX)
  );
}

/** Decrypts a `tde1:` or `tdk1:` caption back into plaintext JSON. */
export async function decryptManifestCaption(rawKey: Uint8Array, caption: string): Promise<string> {
  const raw = caption.trim();
  let b64: string;
  if (raw.startsWith(PROTOCOL.ENCRYPTED_MANIFEST_PREFIX)) {
    b64 = raw.slice(PROTOCOL.ENCRYPTED_MANIFEST_PREFIX.length);
  } else if (raw.startsWith(PROTOCOL.DRIVE_KEY_MANIFEST_PREFIX)) {
    b64 = raw.slice(PROTOCOL.DRIVE_KEY_MANIFEST_PREFIX.length);
  } else {
    throw new Error('Caption is not encrypted with tde1: or tdk1:.');
  }
  const plain = await openSmall(rawKey, base64ToBytes(b64));
  return decoder.decode(plain);
}

/** Seals `teledrive.folders.json` in TeleDrive's `TDFS` binary format. */
export async function sealFolderState(rawKey: Uint8Array, json: string): Promise<Uint8Array> {
  const sealed = await sealSmall(rawKey, encoder.encode(json));
  return concatBytes(TDFS_MAGIC, sealed);
}

/** Opens either a `TDFS`-sealed folder state or plaintext JSON fallback. */
export async function openFolderState(rawKey: Uint8Array | null, bytes: Uint8Array): Promise<string> {
  if (bytes.byteLength >= 4 && equalBytes(bytes.subarray(0, 4), TDFS_MAGIC)) {
    if (!rawKey) {
      throw new Error('Encryption key required to decrypt teledrive.folders.json.');
    }
    const plain = await openSmall(rawKey, bytes.subarray(4));
    return decoder.decode(plain);
  }
  return decoder.decode(bytes);
}

async function derivePassphraseKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
): Promise<Uint8Array> {
  const baseKey = await getSubtle().importKey('raw', toArrayBuffer(encoder.encode(passphrase)), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await getSubtle().deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: toArrayBuffer(salt),
      iterations,
    },
    baseKey,
    256,
  );
  return new Uint8Array(bits);
}

/** Encodes a TeleDrive-compatible `TDKB` passphrase-protected content key backup. */
export async function encodeKeyBackup(
  contentKey: Uint8Array,
  passphrase: string,
  hint = '',
  iterations: number = CRYPTO_CONSTANTS.DEFAULT_PBKDF2_ITERATIONS,
): Promise<Uint8Array> {
  if (!passphrase || passphrase.length < 6) {
    throw new Error('Recovery passphrase must be at least 6 characters.');
  }
  const salt = randomBytes(CRYPTO_CONSTANTS.KEYBACKUP_SALT_BYTES);
  const kek = await derivePassphraseKey(passphrase, salt, iterations);
  const sealedKey = await sealSmall(kek, contentKey);

  const hintBytes = encoder.encode(hint.slice(0, CRYPTO_CONSTANTS.MAX_HINT_BYTES));
  const header = new Uint8Array(4 + 1 + 4 + CRYPTO_CONSTANTS.KEYBACKUP_SALT_BYTES + 2);
  header.set(TDKB_MAGIC, 0);
  header[4] = CRYPTO_CONSTANTS.VERSION;
  const view = new DataView(header.buffer);
  view.setUint32(5, iterations >>> 0, false);
  header.set(salt, 9);
  view.setUint16(9 + CRYPTO_CONSTANTS.KEYBACKUP_SALT_BYTES, hintBytes.byteLength, false);

  return concatBytes(header, hintBytes, sealedKey);
}

/** Reads the hint & iterations from a `TDKB` backup without decrypting it. */
export function inspectKeyBackup(blob: Uint8Array): { version: number; iterations: number; hint: string } {
  if (blob.byteLength < 4 + 1 + 4 + CRYPTO_CONSTANTS.KEYBACKUP_SALT_BYTES + 2) {
    throw new Error('TDKB backup is too short.');
  }
  if (!equalBytes(blob.subarray(0, 4), TDKB_MAGIC)) {
    throw new Error('Invalid TDKB header.');
  }
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  const version = blob[4];
  const iterations = view.getUint32(5, false);
  const hintLenOffset = 9 + CRYPTO_CONSTANTS.KEYBACKUP_SALT_BYTES;
  const hintLen = view.getUint16(hintLenOffset, false);
  const hintStart = hintLenOffset + 2;
  const hintEnd = hintStart + hintLen;
  if (hintEnd > blob.byteLength) throw new Error('TDKB hint extends past end of file.');
  return { version, iterations, hint: decoder.decode(blob.subarray(hintStart, hintEnd)) };
}

/** Decrypts a `TDKB` backup with the user's recovery passphrase to restore the 32-byte content key. */
export async function decodeKeyBackup(blob: Uint8Array, passphrase: string): Promise<Uint8Array> {
  const { iterations } = inspectKeyBackup(blob);
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  const salt = blob.subarray(9, 9 + CRYPTO_CONSTANTS.KEYBACKUP_SALT_BYTES);
  const hintLenOffset = 9 + CRYPTO_CONSTANTS.KEYBACKUP_SALT_BYTES;
  const hintLen = view.getUint16(hintLenOffset, false);
  const sealedStart = hintLenOffset + 2 + hintLen;

  const kek = await derivePassphraseKey(passphrase, salt, iterations);
  return openSmall(kek, blob.subarray(sealedStart));
}
