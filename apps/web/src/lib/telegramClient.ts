import { TelegramClient, Api } from 'telegram';
import { StringSession } from 'telegram/sessions';
import { CustomFile } from 'telegram/client/uploads';
import { PromisedWebSockets } from 'telegram/extensions/PromisedWebSockets';
import type { AuthKey } from 'telegram/crypto/AuthKey';
import {
  PROTOCOL,
  decodeManifest,
  decryptManifestCaption,
  encodeManifest,
  encryptBytesTde1,
  encryptManifestCaption,
  isEncryptedCaption,
  isInternalTelegramFile,
  mergeFolderStates,
  openFolderState,
  planFileParts,
  sealFolderState,
  foldersToRemoteState,
  type DriveFile,
  type DriveFolder,
  type RemoteFolderState,
  type StorageChannelInfo,
} from '@gramdrive/core';
import { db } from './db';

/**
 * PersistentSession persists BOTH the primary auth key AND per-DC auth keys in IndexedDB,
 * preventing AUTH_KEY_DUPLICATED errors across browser reloads when connecting via WSS.
 * Pattern inspired by fbpatel003/tgdrive.
 */
class PersistentSession extends StringSession {
  private dcKeys = new Map<number, AuthKey>();

  override save(): string {
    const str = super.save();
    if (str) {
      db.credentials.get(1).then((creds) => {
        if (creds && creds.sessionString !== str) {
          db.credentials.put({ ...creds, sessionString: str, updatedAt: Date.now() });
        }
      });
    }
    return str;
  }

  override getAuthKey(dcId?: number): AuthKey | undefined {
    if (dcId && dcId !== this.dcId) {
      return this.dcKeys.get(dcId);
    }
    return super.getAuthKey(dcId);
  }

  override setAuthKey(authKey?: AuthKey, dcId?: number): undefined {
    if (dcId && dcId !== this.dcId) {
      if (authKey) {
        this.dcKeys.set(dcId, authKey);
        this.persistDcKeys();
      } else {
        this.dcKeys.delete(dcId);
      }
      return undefined;
    }
    return super.setAuthKey(authKey, dcId);
  }

  private persistDcKeys() {
    const entries: Record<string, string> = {};
    this.dcKeys.forEach((key, dcId) => {
      const raw = key.getKey();
      if (raw) {
        entries[String(dcId)] = Array.from(raw, (b) => b.toString(16).padStart(2, '0')).join('');
      }
    });
    db.credentials.get(1).then((creds) => {
      if (creds) {
        db.credentials.put({ ...creds, dcKeys: JSON.stringify(entries), updatedAt: Date.now() });
      }
    });
  }

  async loadDcKeys(serialized: string) {
    const { AuthKey: AK } = await import('telegram/crypto/AuthKey');
    const entries = JSON.parse(serialized) as Record<string, string>;
    for (const [dcIdStr, hex] of Object.entries(entries)) {
      const ak = new AK();
      const bytes = new Uint8Array(hex.match(/.{1,2}/g)!.map((b) => parseInt(b, 16)));
      await ak.setKey(bytes as unknown as Parameters<typeof ak.setKey>[0]);
      this.dcKeys.set(Number(dcIdStr), ak);
    }
  }
}

let activeClient: TelegramClient | null = null;
let pendingAuthClient: TelegramClient | null = null;

/** FloodWait-safe retry wrapper for Telegram MTProto RPC calls. */
export async function withFloodRetry<T>(fn: () => Promise<T>, maxRetries = 3): Promise<T> {
  let attempt = 0;
  for (;;) {
    try {
      return await fn();
    } catch (err: unknown) {
      const seconds = (err as { seconds?: number })?.seconds;
      const msg = err instanceof Error ? err.message : String(err);
      const floodMatch = msg.match(/FLOOD_WAIT_(\d+)/);
      const waitSec = seconds ?? (floodMatch ? Number(floodMatch[1]) : 0);
      if (waitSec > 0 && attempt < maxRetries && waitSec <= 60) {
        attempt += 1;
        await new Promise((r) => setTimeout(r, (waitSec + 1) * 1000));
        continue;
      }
      throw err;
    }
  }
}

export async function connectTelegramWithSession(
  apiId: number,
  apiHash: string,
  sessionString = '',
  dcKeys?: string,
): Promise<TelegramClient> {
  const session = new PersistentSession(sessionString);
  if (dcKeys) {
    try {
      await session.loadDcKeys(dcKeys);
    } catch {
      // Ignore corrupt DC cache
    }
  }
  const client = new TelegramClient(session, apiId, apiHash, {
    connectionRetries: 5,
    useWSS: true,
    networkSocket: PromisedWebSockets,
  });
  await client.connect();
  return client;
}

export async function getActiveTelegramClient(): Promise<TelegramClient> {
  if (activeClient?.connected) return activeClient;
  const creds = await db.credentials.get(1);
  if (!creds || creds.mode !== 'telegram' || !creds.sessionString) {
    throw new Error('TELEGRAM_NOT_CONNECTED');
  }
  activeClient = await connectTelegramWithSession(
    creds.apiId,
    creds.apiHash,
    creds.sessionString,
    creds.dcKeys,
  );
  return activeClient;
}

export async function disconnectTelegram(): Promise<void> {
  if (activeClient) {
    await activeClient.disconnect().catch(() => {});
    activeClient = null;
  }
  if (pendingAuthClient) {
    await pendingAuthClient.disconnect().catch(() => {});
    pendingAuthClient = null;
  }
}

export interface AuthStartResult {
  phoneCodeHash: string;
}

export async function startPhoneLogin(
  apiId: number,
  apiHash: string,
  phoneNumber: string,
): Promise<AuthStartResult> {
  await disconnectTelegram();
  const client = await connectTelegramWithSession(apiId, apiHash);
  pendingAuthClient = client;
  const res = await client.sendCode({ apiId, apiHash }, phoneNumber);
  return { phoneCodeHash: res.phoneCodeHash };
}

export async function completePhoneLogin(
  apiId: number,
  apiHash: string,
  phoneNumber: string,
  phoneCodeHash: string,
  code: string,
  password?: string,
): Promise<{ userName: string; userHandle: string; sessionString: string }> {
  const client = pendingAuthClient ?? (await connectTelegramWithSession(apiId, apiHash));
  pendingAuthClient = client;

  try {
    await client.invoke(
      new Api.auth.SignIn({
        phoneNumber,
        phoneCodeHash,
        phoneCode: code.trim(),
      }),
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('SESSION_PASSWORD_NEEDED')) {
      if (!password) {
        throw new Error('2FA_REQUIRED');
      }
      await client.signInWithPassword(
        { apiId, apiHash },
        {
          password: async () => password,
          onError: (e) => {
            throw e;
          },
        },
      );
    } else {
      throw err;
    }
  }

  const me = await client.getMe();
  const sessionString = String(client.session.save() ?? '');
  const userName = [me.firstName, me.lastName].filter(Boolean).join(' ') || 'Telegram User';
  const userHandle = me.username ? `@${me.username}` : phoneNumber;

  activeClient = client;
  pendingAuthClient = null;

  await db.credentials.put({
    id: 1,
    apiId,
    apiHash,
    sessionString,
    userName,
    userHandle,
    phone: phoneNumber,
    mode: 'telegram',
    updatedAt: Date.now(),
  });

  return { userName, userHandle, sessionString };
}

export async function listStorageChannels(): Promise<StorageChannelInfo[]> {
  const client = await getActiveTelegramClient();
  const dialogs = await client.getDialogs({ limit: 100 });
  const channels: StorageChannelInfo[] = [];
  for (const d of dialogs) {
    if (d.isChannel && d.entity && d.entity instanceof Api.Channel) {
      const ch = d.entity;
      if (ch.broadcast || ch.megagroup) {
        channels.push({
          id: ch.id.toString(),
          accessHash: ch.accessHash?.toString(),
          title: ch.title || 'Untitled Channel',
          isDefault: (ch.title || '').toLowerCase().includes('teledrive') || (ch.title || '').toLowerCase().includes('gramdrive'),
        });
      }
    }
  }
  return channels.sort((a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)));
}

export async function ensureStorageChannel(title = PROTOCOL.CHANNEL_DEFAULT_TITLE): Promise<StorageChannelInfo> {
  const existing = await listStorageChannels();
  const match = existing.find((c) => c.isDefault);
  if (match) return match;

  const client = await getActiveTelegramClient();
  const result = (await withFloodRetry(() =>
    client.invoke(
      new Api.channels.CreateChannel({
        title,
        about: `${PROTOCOL.CHANNEL_STORAGE_MARKER} — Managed by GramDrive / TeleDrive. Do not delete this channel or its messages.`,
        broadcast: true,
        megagroup: false,
      }),
    ),
  )) as Api.Updates;

  const created = result.chats?.find((c): c is Api.Channel => c instanceof Api.Channel);
  if (!created) throw new Error('Failed to create private Telegram storage channel.');

  return {
    id: created.id.toString(),
    accessHash: created.accessHash?.toString(),
    title: created.title,
    isDefault: true,
  };
}

function getInputChannel(channel: StorageChannelInfo): Api.InputPeerChannel {
  return new Api.InputPeerChannel({
    channelId: BigInt(channel.id) as unknown as Api.long,
    accessHash: BigInt(channel.accessHash || '0') as unknown as Api.long,
  });
}

function extractDocumentName(doc: Api.Document): string {
  for (const attr of doc.attributes ?? []) {
    if (attr instanceof Api.DocumentAttributeFilename) {
      return attr.fileName;
    }
  }
  return `file-${doc.id.toString()}`;
}

export interface SyncResult {
  files: DriveFile[];
  folders: DriveFolder[];
  deletedFolders: Array<{ id: string; at: number }>;
}

/** Syncs files and `teledrive.folders.json` from the user's private Telegram storage channel. */
export async function syncFromTelegramChannel(
  channel: StorageChannelInfo,
  encryptionKey: Uint8Array | null,
): Promise<SyncResult> {
  const client = await getActiveTelegramClient();
  const peer = getInputChannel(channel);
  const messages = await withFloodRetry(() => client.getMessages(peer, { limit: 200 }));

  const filesById = new Map<string, DriveFile>();
  let latestFoldersMsg: Api.Message | null = null;

  for (const msg of messages) {
    if (!(msg instanceof Api.Message) || !msg.media || !(msg.media instanceof Api.MessageMediaDocument)) continue;
    const doc = msg.media.document;
    if (!(doc instanceof Api.Document)) continue;

    const fileName = extractDocumentName(doc);
    const caption = msg.message || '';

    if (
      fileName.toLowerCase() === PROTOCOL.FOLDERS_FILE_NAME ||
      caption.trim().startsWith(PROTOCOL.FOLDERS_MARKER)
    ) {
      if (!latestFoldersMsg || msg.id > latestFoldersMsg.id) {
        latestFoldersMsg = msg;
      }
      continue;
    }

    if (isInternalTelegramFile(fileName, caption)) continue;

    let manifest = decodeManifest(caption);
    let wasEncrypted = false;
    if (!manifest && isEncryptedCaption(caption) && encryptionKey) {
      try {
        const plainJson = await decryptManifestCaption(encryptionKey, caption);
        manifest = decodeManifest(plainJson);
        wasEncrypted = true;
      } catch {
        // Locked with a different key — expose placeholder metadata without failing sync
        manifest = null;
      }
    }

    const msgTs = (msg.date ?? Math.floor(Date.now() / 1000)) * 1000;
    const fileId = manifest?.id ?? `tg-${channel.id}-${msg.id}`;
    const docSize = Number(doc.size?.toString() ?? 0);

    const existing = filesById.get(fileId);
    const partInfo = {
      partIndex: manifest?.pi ?? 0,
      partOffset: manifest?.po ?? 0,
      partSize: manifest?.ps ?? docSize,
      telegramMessageId: msg.id,
      telegramFileId: doc.id.toString(),
      storedSize: docSize,
    };

    if (existing) {
      existing.parts.push(partInfo);
      existing.parts.sort((a, b) => a.partIndex - b.partIndex);
    } else {
      filesById.set(fileId, {
        id: fileId,
        name: manifest?.n ?? (isEncryptedCaption(caption) ? `Encrypted file (${msg.id})` : fileName),
        folderId: manifest?.fid ?? null,
        folderPath: manifest?.p ?? '',
        mimeType: manifest?.m ?? doc.mimeType ?? 'application/octet-stream',
        sizeBytes: manifest?.s ?? docSize,
        contentHash: manifest?.h,
        hidden: manifest?.hd ?? false,
        archived: manifest?.ar ?? false,
        starred: manifest?.fv ?? false,
        encrypted: manifest?.e ?? wasEncrypted ?? isEncryptedCaption(caption),
        trashedAt: manifest?.tr ?? null,
        createdAt: manifest?.ct ?? msgTs,
        modifiedAt: manifest?.mt ?? msgTs,
        lastOpenedAt: manifest?.mt ?? msgTs,
        ownerName: 'me',
        width: manifest?.w,
        height: manifest?.ht,
        durationMs: manifest?.d,
        parts: [partInfo],
        telegramChannelId: channel.id,
        telegramMessageId: msg.id,
      });
    }
  }

  // Merge remote folder state with local IndexedDB folders using TeleDrive clock rules
  let remoteState: RemoteFolderState | null = null;
  if (latestFoldersMsg) {
    try {
      const downloaded = await client.downloadMedia(latestFoldersMsg, {});
      if (downloaded instanceof Uint8Array || (typeof Buffer !== 'undefined' && Buffer.isBuffer(downloaded))) {
        const bytes = new Uint8Array(downloaded);
        const text = await openFolderState(encryptionKey, bytes);
        remoteState = JSON.parse(text) as RemoteFolderState;
      }
    } catch {
      // Keep local folders intact if teledrive.folders.json cannot be decrypted yet
    }
  }

  const localFolders = await db.folders.toArray();
  const localDeleted = await db.deletedFolders.toArray();
  const merged = mergeFolderStates(remoteState, foldersToRemoteState(localFolders, localDeleted));

  const folders: DriveFolder[] = merged.f.map((e) => ({
    id: e.id,
    name: e.n,
    parentId: e.p ?? null,
    color: e.c ?? 'default',
    starred: Boolean(e.fv),
    trashedAt: e.tr ?? null,
    createdAt: e.ct,
    modifiedAt: e.mt,
    updatedClock: e.ca ?? e.mt,
    ownerName: 'me',
  }));

  return {
    files: Array.from(filesById.values()),
    folders,
    deletedFolders: merged.d,
  };
}

/** Uploads a file to the Telegram storage channel (auto-splits >2000 MiB into 512 MiB parts). */
export async function uploadFileToTelegram(
  channel: StorageChannelInfo,
  fileMeta: DriveFile,
  rawFile: Blob,
  encryptionKey: Uint8Array | null,
  onProgress?: (transferred: number, total: number, partIndex: number, partCount: number) => void,
): Promise<DriveFile> {
  const client = await getActiveTelegramClient();
  const peer = getInputChannel(channel);
  const plan = planFileParts(rawFile.size);
  const uploadedParts: DriveFile['parts'] = [];
  let bytesCompleted = 0;

  for (const part of plan.parts) {
    const slice = rawFile.slice(part.partOffset, part.partOffset + part.partSize);
    let payloadBytes: Uint8Array;
    if (fileMeta.encrypted && encryptionKey) {
      const plain = new Uint8Array(await slice.arrayBuffer());
      payloadBytes = await encryptBytesTde1(encryptionKey, plain);
    } else {
      payloadBytes = new Uint8Array(await slice.arrayBuffer());
    }

    const partName =
      plan.partCount > 1
        ? `${fileMeta.id}.${part.partIndex}.part`
        : fileMeta.encrypted
          ? `${fileMeta.id}.enc`
          : fileMeta.name;

    const rawCaption = encodeManifest({
      id: fileMeta.id,
      name: fileMeta.name,
      folderPath: fileMeta.folderPath,
      folderId: fileMeta.folderId,
      mimeType: fileMeta.mimeType,
      sizeBytes: fileMeta.sizeBytes,
      favorite: fileMeta.starred,
      encrypted: fileMeta.encrypted,
      createdAt: fileMeta.createdAt,
      modifiedAt: fileMeta.modifiedAt,
      partCount: plan.partCount,
      partIndex: part.partIndex,
      partOffset: part.partOffset,
      partSize: part.partSize,
    });

    const caption =
      fileMeta.encrypted && encryptionKey
        ? await encryptManifestCaption(encryptionKey, rawCaption)
        : rawCaption;

    const customFile = new CustomFile(
      partName,
      payloadBytes.byteLength,
      '',
      Buffer.from(payloadBytes.buffer, payloadBytes.byteOffset, payloadBytes.byteLength),
    );

    const sent = (await withFloodRetry(() =>
      client.sendFile(peer, {
        file: customFile,
        caption,
        forceDocument: true,
        progressCallback: (ratio: number) => {
          onProgress?.(
            Math.min(rawFile.size, bytesCompleted + Math.round(ratio * part.partSize)),
            rawFile.size,
            part.partIndex + 1,
            plan.partCount,
          );
        },
      }),
    )) as Api.Message;

    bytesCompleted += part.partSize;
    uploadedParts.push({
      partIndex: part.partIndex,
      partOffset: part.partOffset,
      partSize: part.partSize,
      telegramMessageId: sent.id,
      storedSize: payloadBytes.byteLength,
    });
  }

  return {
    ...fileMeta,
    parts: uploadedParts,
    telegramChannelId: channel.id,
    telegramMessageId: uploadedParts[0]?.telegramMessageId,
    isDemo: false,
  };
}

/** Pushes the merged `teledrive.folders.json` state (TDFS-sealed if encryption is active). */
export async function pushFolderStateToTelegram(
  channel: StorageChannelInfo,
  folders: DriveFolder[],
  deletedFolders: Array<{ id: string; at: number }>,
  encryptionKey: Uint8Array | null,
): Promise<void> {
  const client = await getActiveTelegramClient();
  const peer = getInputChannel(channel);
  const stateJson = JSON.stringify(foldersToRemoteState(folders, deletedFolders));
  const payload = encryptionKey
    ? await sealFolderState(encryptionKey, stateJson)
    : new TextEncoder().encode(stateJson);

  const customFile = new CustomFile(
    PROTOCOL.FOLDERS_FILE_NAME,
    payload.byteLength,
    '',
    Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength),
  );

  await withFloodRetry(() =>
    client.sendFile(peer, {
      file: customFile,
      caption: `${PROTOCOL.FOLDERS_MARKER} ${new Date().toISOString()}`,
      forceDocument: true,
    }),
  );
}

/** Updates a file's caption manifest in Telegram (rename / move / star / trash). */
export async function updateTelegramManifest(
  channel: StorageChannelInfo,
  file: DriveFile,
  encryptionKey: Uint8Array | null,
): Promise<void> {
  if (!file.parts.length) return;
  const client = await getActiveTelegramClient();
  const peer = getInputChannel(channel);
  const partCount = file.parts.length;

  for (const part of file.parts) {
    if (!part.telegramMessageId) continue;
    const rawCaption = encodeManifest({
      id: file.id,
      name: file.name,
      folderPath: file.folderPath,
      folderId: file.folderId,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
      favorite: file.starred,
      trashedAt: file.trashedAt,
      encrypted: file.encrypted,
      createdAt: file.createdAt,
      modifiedAt: file.modifiedAt,
      partCount,
      partIndex: part.partIndex,
      partOffset: part.partOffset,
      partSize: part.partSize,
    });
    const caption =
      file.encrypted && encryptionKey
        ? await encryptManifestCaption(encryptionKey, rawCaption)
        : rawCaption;

    await withFloodRetry(() =>
      client.editMessage(peer, {
        message: part.telegramMessageId!,
        text: caption,
      }),
    );
  }
}

/** Permanently deletes a file's messages from Telegram. */
export async function deleteTelegramFileMessages(
  channel: StorageChannelInfo,
  file: DriveFile,
): Promise<void> {
  const ids = file.parts.map((p) => p.telegramMessageId).filter((id): id is number => typeof id === 'number');
  if (!ids.length) return;
  const client = await getActiveTelegramClient();
  const peer = getInputChannel(channel);
  await withFloodRetry(() => client.deleteMessages(peer, ids, { revoke: true }));
}

/** Downloads and reassembles (and decrypts if TDE1) a file's parts from Telegram. */
export async function downloadFileFromTelegram(
  channel: StorageChannelInfo,
  file: DriveFile,
  encryptionKey: Uint8Array | null,
  decryptBytes: (key: Uint8Array, data: Uint8Array) => Promise<Uint8Array>,
): Promise<Blob> {
  const client = await getActiveTelegramClient();
  const peer = getInputChannel(channel);
  const sortedParts = [...file.parts].sort((a, b) => a.partIndex - b.partIndex);
  const blobs: BlobPart[] = [];

  for (const part of sortedParts) {
    if (!part.telegramMessageId) continue;
    const msgs = await client.getMessages(peer, { ids: [part.telegramMessageId] });
    const msg = msgs[0];
    if (!msg) throw new Error(`Missing Telegram message ${part.telegramMessageId}`);
    const data = await client.downloadMedia(msg, {});
    if (!data) throw new Error(`Failed to download part ${part.partIndex + 1}`);
    const raw = data instanceof Uint8Array ? data : new Uint8Array(data as unknown as ArrayBuffer);
    const plain = file.encrypted && encryptionKey ? await decryptBytes(encryptionKey, raw) : raw;
    blobs.push(plain.slice().buffer as ArrayBuffer);
  }

  return new Blob(blobs, { type: file.mimeType || 'application/octet-stream' });
}
