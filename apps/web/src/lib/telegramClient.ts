import { TelegramClient, Api } from 'telegram';
import { StringSession } from 'telegram/sessions';
import { readBigIntFromBuffer } from 'telegram/Helpers';
import { PromisedWebSockets } from 'telegram/extensions/PromisedWebSockets';
import type { AuthKey } from 'telegram/crypto/AuthKey';
import {
  PROTOCOL,
  decodeManifest,
  decryptManifestCaption,
  encodeManifest,
  encryptBytesTde1,
  encryptManifestCaption,
  getMimeType,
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
 * Default Telegram API credentials so users can sign in immediately without visiting my.telegram.org.
 * Users can override these anytime via Settings → Telegram → Custom API credentials,
 * or at build time via VITE_TG_API_ID / VITE_TG_API_HASH.
 */
export const DEFAULT_TELEGRAM_API_ID = Number(import.meta.env.VITE_TG_API_ID || 29847780);
export const DEFAULT_TELEGRAM_API_HASH = String(
  import.meta.env.VITE_TG_API_HASH || '5b3f263d4b04cad60e3ae0b78f21745c',
);

export function resolveApiCredentials(customApiId?: string | number, customApiHash?: string): {
  apiId: number;
  apiHash: string;
  isCustom: boolean;
} {
  const idNum = Number(String(customApiId ?? '').trim());
  const hashStr = String(customApiHash ?? '').trim();
  if (Number.isInteger(idNum) && idNum > 0 && hashStr.length >= 16) {
    return { apiId: idNum, apiHash: hashStr, isCustom: true };
  }
  return {
    apiId: DEFAULT_TELEGRAM_API_ID,
    apiHash: DEFAULT_TELEGRAM_API_HASH,
    isCustom: false,
  };
}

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
  isCodeViaApp: boolean;
  normalizedPhone: string;
}

/** Strips spaces, dashes, and parentheses while preserving leading '+'. */
export function normalizePhoneNumber(raw: string): string {
  const trimmed = raw.trim();
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  return hasPlus ? `+${digits}` : `+${digits}`;
}

/** Browser-safe base64url encoder (avoids Buffer polyfill quirks). */
function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Translates common Telegram MTProto auth errors into clear actionable advice. */
export function formatTelegramAuthError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('API_ID_INVALID')) {
    return 'Invalid api_id or api_hash. Double-check the values copied from my.telegram.org → API development tools.';
  }
  if (msg.includes('PHONE_NUMBER_INVALID')) {
    return 'Invalid phone number. Include your country code (e.g. +919876543210 or +15550192834).';
  }
  if (msg.includes('PHONE_NUMBER_FLOOD') || msg.includes('FLOOD_WAIT')) {
    return `Telegram temporarily rate-limited code requests (${msg}). Try QR Code login instead — it bypasses OTP limits!`;
  }
  if (msg.includes('SEND_CODE_UNAVAILABLE')) {
    return 'SMS/code delivery is currently unavailable for this app/number. Use QR Code login instead.';
  }
  if (msg.includes('PHONE_CODE_INVALID')) {
    return 'That login code is incorrect. Check the latest message from "Telegram" inside your app.';
  }
  if (msg.includes('PHONE_CODE_EXPIRED')) {
    return 'That login code expired. Go back and request a new code, or use QR Code login.';
  }
  if (msg.includes('PASSWORD_HASH_INVALID')) {
    return 'Incorrect two-step verification (2FA) password. Please try again.';
  }
  return msg;
}

async function finalizeAuthenticatedClient(
  client: TelegramClient,
  apiId: number,
  apiHash: string,
  phone = '',
): Promise<{ userName: string; userHandle: string; sessionString: string }> {
  const me = await client.getMe();
  const sessionString = String(client.session.save() ?? '');
  const userName = [me.firstName, me.lastName].filter(Boolean).join(' ') || 'Telegram User';
  const userHandle = me.username ? `@${me.username}` : (me.phone ? `+${me.phone}` : phone);

  activeClient = client;
  pendingAuthClient = null;

  await db.credentials.put({
    id: 1,
    apiId,
    apiHash,
    sessionString,
    userName,
    userHandle,
    phone: me.phone ? `+${me.phone}` : phone,
    mode: 'telegram',
    updatedAt: Date.now(),
  });

  return { userName, userHandle, sessionString };
}

export async function startPhoneLogin(
  apiId: number,
  apiHash: string,
  phoneNumber: string,
  forceSMS = false,
): Promise<AuthStartResult> {
  await disconnectTelegram();
  const normalizedPhone = normalizePhoneNumber(phoneNumber);
  const client = await connectTelegramWithSession(apiId, apiHash);
  pendingAuthClient = client;
  const res = await client.sendCode({ apiId, apiHash }, normalizedPhone, forceSMS);
  return {
    phoneCodeHash: res.phoneCodeHash,
    isCodeViaApp: Boolean(res.isCodeViaApp),
    normalizedPhone,
  };
}

export async function resendPhoneCodeSms(
  phoneNumber: string,
  phoneCodeHash: string,
): Promise<{ phoneCodeHash: string; isCodeViaApp: boolean }> {
  if (!pendingAuthClient) {
    throw new Error('Session expired — please request the login code again.');
  }
  const normalizedPhone = normalizePhoneNumber(phoneNumber);
  const res = await pendingAuthClient.invoke(
    new Api.auth.ResendCode({
      phoneNumber: normalizedPhone,
      phoneCodeHash,
    }),
  );
  if (res instanceof Api.auth.SentCodeSuccess) {
    throw new Error('ALREADY_LOGGED_IN');
  }
  return {
    phoneCodeHash: res.phoneCodeHash,
    isCodeViaApp: res.type instanceof Api.auth.SentCodeTypeApp,
  };
}

/**
 * Native Web Crypto + BigInt implementation of Telegram's official SRP-6a 2FA check.
 * Fixes GramJS's browser `Bytes or str expected` crash caused by dual Buffer instances
 * bundled across `vite-plugin-node-polyfills` and `crypto-browserify`'s `createHash`,
 * and runs PBKDF2-HMAC-SHA512 (100k iters) ~50x faster without freezing the UI thread.
 */
function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let result = 1n;
  let b = ((base % mod) + mod) % mod;
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % mod;
    e >>= 1n;
    b = (b * b) % mod;
  }
  return result;
}

function bytesToBigInt(bytes: Uint8Array): bigint {
  let res = 0n;
  for (let i = 0; i < bytes.length; i++) {
    res = (res << 8n) | BigInt(bytes[i]);
  }
  return res;
}

function bigIntToBytes256(val: bigint): Uint8Array {
  const out = new Uint8Array(256);
  let v = val;
  for (let i = 255; i >= 0 && v > 0n; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

function concatUint8(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((sum, a) => sum + a.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.byteLength;
  }
  return out;
}

async function sha256Bytes(data: Uint8Array): Promise<Uint8Array> {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', copy.buffer));
}

function pad256(bytes: Uint8Array): Uint8Array {
  if (bytes.byteLength >= 256) return bytes.subarray(bytes.byteLength - 256);
  const out = new Uint8Array(256);
  out.set(bytes, 256 - bytes.byteLength);
  return out;
}

function toGramBuffer(bytes: Uint8Array): Buffer {
  // Always construct via the global Buffer instance that GramJS serializeBytes checks.
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return Buffer.from(copy);
}

async function computeSrpCheckNative(
  srp: Api.account.Password,
  password: string,
): Promise<Api.InputCheckPasswordSRP> {
  const algo = srp.currentAlgo;
  if (!(algo instanceof Api.PasswordKdfAlgoSHA256SHA256PBKDF2HMACSHA512iter100000SHA256ModPow)) {
    throw new Error(`Unsupported 2FA password algorithm: ${algo?.className ?? 'unknown'}`);
  }
  if (!srp.srp_B || !srp.srpId) {
    throw new Error('Telegram did not return SRP parameters. Please try again.');
  }

  const salt1 = new Uint8Array(algo.salt1);
  const salt2 = new Uint8Array(algo.salt2);
  const pBytes = new Uint8Array(algo.p);
  const srpBBytes = new Uint8Array(srp.srp_B);
  const pwBytes = new TextEncoder().encode(password);

  // PH1 = H(salt1 | password | salt1)
  const ph1 = await sha256Bytes(concatUint8(salt1, pwBytes, salt1));
  // PH2 = H(salt2 | PH1 | salt2)
  const ph2 = await sha256Bytes(concatUint8(salt2, ph1, salt2));
  // PBKDF2-HMAC-SHA512(PH2, salt1, 100000, 64 bytes)
  const ph2Copy = new Uint8Array(ph2);
  const salt1Copy = new Uint8Array(salt1);
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    'raw',
    ph2Copy.buffer,
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const pbkdf2Out = new Uint8Array(
    await globalThis.crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-512', salt: salt1Copy.buffer, iterations: 100_000 },
      keyMaterial,
      512,
    ),
  );
  // x = H(salt2 | pbkdf2Out | salt2)
  const xBytes = await sha256Bytes(concatUint8(salt2, pbkdf2Out, salt2));
  const x = bytesToBigInt(xBytes);

  const p = bytesToBigInt(pBytes);
  const g = BigInt(algo.g);
  const B = bytesToBigInt(srpBBytes);
  if (B <= 0n || B >= p) {
    throw new Error('Invalid SRP B parameter received from Telegram.');
  }

  const pForHash = pad256(pBytes);
  const gForHash = bigIntToBytes256(g);
  const bForHash = pad256(srpBBytes);

  const k = bytesToBigInt(await sha256Bytes(concatUint8(pForHash, gForHash)));
  const gX = modPow(g, x, p);
  const kgX = (k * gX) % p;

  // Generate random 2048-bit `a` until A = g^a mod p and u = H(A | B) are valid
  let a = 0n;
  let aForHash: Uint8Array = new Uint8Array(256);
  let u = 0n;
  for (;;) {
    const rand = new Uint8Array(256);
    globalThis.crypto.getRandomValues(rand);
    a = bytesToBigInt(rand);
    const A = modPow(g, a, p);
    if (A <= 0n || A >= p) continue;
    aForHash = bigIntToBytes256(A);
    u = bytesToBigInt(await sha256Bytes(concatUint8(aForHash, bForHash)));
    if (u > 0n) break;
  }

  const gB = ((B - kgX) % p + p) % p;
  if (gB <= 0n || gB >= p) {
    throw new Error('Invalid SRP gB computation.');
  }
  const S = modPow(gB, a + u * x, p);
  const [K, pSha, gSha, salt1Sha, salt2Sha] = await Promise.all([
    sha256Bytes(bigIntToBytes256(S)),
    sha256Bytes(pForHash),
    sha256Bytes(gForHash),
    sha256Bytes(salt1),
    sha256Bytes(salt2),
  ]);

  const pgXor = new Uint8Array(pSha.length);
  for (let i = 0; i < pSha.length; i++) pgXor[i] = pSha[i] ^ gSha[i];

  const m1 = await sha256Bytes(
    concatUint8(pgXor, salt1Sha, salt2Sha, aForHash, bForHash, K),
  );

  return new Api.InputCheckPasswordSRP({
    srpId: srp.srpId,
    A: toGramBuffer(aForHash),
    M1: toGramBuffer(m1),
  });
}

async function submitSrpPassword(client: TelegramClient, password: string): Promise<void> {
  if (!password) throw new Error('Two-step verification password cannot be empty.');
  const srpParams = await client.invoke(new Api.account.GetPassword());
  const check = await computeSrpCheckNative(srpParams, password);
  await client.invoke(new Api.auth.CheckPassword({ password: check }));
}

export async function completePhoneLogin(
  apiId: number,
  apiHash: string,
  phoneNumber: string,
  phoneCodeHash: string,
  code: string,
  password?: string,
): Promise<{ userName: string; userHandle: string; sessionString: string }> {
  const normalizedPhone = normalizePhoneNumber(phoneNumber);
  const client = pendingAuthClient ?? (await connectTelegramWithSession(apiId, apiHash));
  pendingAuthClient = client;

  try {
    if (password) {
      await submitSrpPassword(client, password);
    } else {
      await client.invoke(
        new Api.auth.SignIn({
          phoneNumber: normalizedPhone,
          phoneCodeHash,
          phoneCode: code.trim(),
        }),
      );
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('SESSION_PASSWORD_NEEDED')) {
      if (!password) {
        throw new Error('2FA_REQUIRED');
      }
      await submitSrpPassword(client, password);
    } else {
      throw err;
    }
  }

  return finalizeAuthenticatedClient(client, apiId, apiHash, normalizedPhone);
}

/**
 * Clean abortable QR code login using Telegram's official auth.ExportLoginToken.
 * Avoids OTP/SMS delivery restrictions completely — scan from Telegram Settings → Devices.
 */
export async function startQrLogin(
  apiId: number,
  apiHash: string,
  signal: AbortSignal,
  onQrUrl: (url: string, expiresAtMs: number) => void,
  onNeedsPassword: (submit: (pwd: string) => void, error?: string) => void,
): Promise<{ userName: string; userHandle: string; sessionString: string }> {
  await disconnectTelegram();
  const client = await connectTelegramWithSession(apiId, apiHash);
  pendingAuthClient = client;

  const cleanup = () => {
    if (pendingAuthClient === client && activeClient !== client) {
      client.disconnect().catch(() => {});
      pendingAuthClient = null;
    }
  };
  signal.addEventListener('abort', cleanup, { once: true });

  try {
    let tokenScanned = false;
    const onUpdate = (update: Api.TypeUpdate) => {
      if (update instanceof Api.UpdateLoginToken) {
        tokenScanned = true;
      }
    };
    client.addEventHandler(onUpdate);

    let loginResult: Api.auth.TypeLoginToken | null = null;

    while (!signal.aborted) {
      const res = await client.invoke(
        new Api.auth.ExportLoginToken({
          apiId: Number(apiId),
          apiHash,
          exceptIds: [],
        }),
      );

      if (res instanceof Api.auth.LoginTokenSuccess || res instanceof Api.auth.LoginTokenMigrateTo) {
        loginResult = res;
        break;
      }

      if (res instanceof Api.auth.LoginToken) {
        const b64 = toBase64Url(new Uint8Array(res.token));
        onQrUrl(`tg://login?token=${b64}`, res.expires * 1000);

        // Poll quickly after a short pause so both UpdateLoginToken and polling detect approval promptly
        const refreshDeadline = Math.min(res.expires * 1000 - 2000, Date.now() + 25_000);
        while (!signal.aborted && !tokenScanned && Date.now() < refreshDeadline) {
          await new Promise((r) => setTimeout(r, 1500));
          if (signal.aborted || tokenScanned) break;
          const check = await client.invoke(
            new Api.auth.ExportLoginToken({
              apiId: Number(apiId),
              apiHash,
              exceptIds: [],
            }),
          );
          if (
            check instanceof Api.auth.LoginTokenSuccess ||
            check instanceof Api.auth.LoginTokenMigrateTo
          ) {
            loginResult = check;
            break;
          }
        }
        if (loginResult) break;
        if (tokenScanned) {
          const finalCheck = await client.invoke(
            new Api.auth.ExportLoginToken({
              apiId: Number(apiId),
              apiHash,
              exceptIds: [],
            }),
          );
          loginResult = finalCheck;
          break;
        }
      }
    }

    if (signal.aborted || !loginResult) {
      throw new Error('QR_CANCELLED');
    }

    if (loginResult instanceof Api.auth.LoginTokenMigrateTo) {
      await (client as unknown as { _switchDC: (dc: number) => Promise<void> })._switchDC(
        loginResult.dcId,
      );
      try {
        await client.invoke(
          new Api.auth.ImportLoginToken({
            token: toGramBuffer(new Uint8Array(loginResult.token)),
          }),
        );
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('SESSION_PASSWORD_NEEDED')) {
          await promptAndSubmit2fa(client, onNeedsPassword);
        } else {
          throw err;
        }
      }
    } else if (!(loginResult instanceof Api.auth.LoginTokenSuccess)) {
      throw new Error('Unexpected QR login response from Telegram.');
    }

    return await finalizeAuthenticatedClient(client, apiId, apiHash);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('SESSION_PASSWORD_NEEDED')) {
      await promptAndSubmit2fa(client, onNeedsPassword);
      return await finalizeAuthenticatedClient(client, apiId, apiHash);
    }
    cleanup();
    throw err;
  }
}

async function promptAndSubmit2fa(
  client: TelegramClient,
  onNeedsPassword: (submit: (pwd: string) => void, error?: string) => void,
): Promise<void> {
  let lastError: string | undefined;
  for (;;) {
    const password = await new Promise<string>((resolve) => {
      onNeedsPassword(resolve, lastError);
    });
    try {
      await submitSrpPassword(client, password);
      return;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('PASSWORD_HASH_INVALID')) {
        lastError = 'Incorrect two-step verification (2FA) password. Please try again.';
        continue;
      }
      throw err;
    }
  }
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

/** Syncs files and `teledrive.folders.json` from the user's private Telegram storage channel (paginated). */
export async function syncFromTelegramChannel(
  channel: StorageChannelInfo,
  encryptionKey: Uint8Array | null,
): Promise<SyncResult> {
  const client = await getActiveTelegramClient();
  const peer = getInputChannel(channel);
  const messages: Api.Message[] = [];
  let offsetId = 0;
  const maxMessages = 2000;
  while (messages.length < maxMessages) {
    const batch = await withFloodRetry(() =>
      client.getMessages(peer, { limit: 100, offsetId }),
    );
    if (!batch.length) break;
    for (const m of batch) {
      if (m instanceof Api.Message) messages.push(m);
    }
    const lastId = batch[batch.length - 1]?.id ?? 0;
    if (batch.length < 100 || !lastId || lastId === offsetId) break;
    offsetId = lastId;
  }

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
      const resolvedName = manifest?.n ?? (isEncryptedCaption(caption) ? `Encrypted file (${msg.id})` : fileName);
      const rawMime = manifest?.m || doc.mimeType || '';
      const resolvedMime =
        rawMime && rawMime !== 'application/octet-stream'
          ? rawMime
          : getMimeType(resolvedName);
      filesById.set(fileId, {
        id: fileId,
        name: resolvedName,
        folderId: manifest?.fid ?? null,
        folderPath: manifest?.p ?? '',
        mimeType: resolvedMime,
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

/**
 * Streaming browser-native chunked uploader directly via MTProto SaveFilePart / SaveBigFilePart.
 *
 * Fixes GramJS's `Either one of buffer or filePath should be specified` crash for files > 20 MB
 * when using CustomFile in browsers, never loads whole videos into RAM (slices 512 KiB at a time),
 * and uploads up to 4 chunks concurrently with automatic FloodWait & reconnect retries.
 */
async function uploadBlobChunked(
  client: TelegramClient,
  blob: Blob,
  fileName: string,
  onProgress?: (uploadedBytes: number, totalBytes: number) => void,
): Promise<Api.InputFile | Api.InputFileBig> {
  const totalBytes = blob.size;
  const isLarge = totalBytes > 10 * 1024 * 1024;
  // Valid Telegram upload part sizes: 512 KiB for large files (max allowed, fastest), 128 KiB otherwise.
  const chunkSize = isLarge ? 512 * 1024 : 128 * 1024;
  const partCount = Math.max(1, Math.ceil(totalBytes / chunkSize));

  const rand8 = new Uint8Array(8);
  globalThis.crypto.getRandomValues(rand8);
  const fileId = readBigIntFromBuffer(toGramBuffer(rand8), true, true);

  let uploadedBytes = 0;
  const concurrency = Math.min(4, partCount);
  let nextIndex = 0;

  const uploadPart = async (partIndex: number): Promise<void> => {
    const start = partIndex * chunkSize;
    const end = Math.min(totalBytes, start + chunkSize);
    const bytes = toGramBuffer(new Uint8Array(await blob.slice(start, end).arrayBuffer()));

    for (let attempt = 0; ; attempt++) {
      let sender: Awaited<ReturnType<TelegramClient['getSender']>> | undefined;
      try {
        sender = await client.getSender(client.session.dcId);
        await sender.send(
          isLarge
            ? new Api.upload.SaveBigFilePart({
                fileId,
                filePart: partIndex,
                fileTotalParts: partCount,
                bytes,
              })
            : new Api.upload.SaveFilePart({
                fileId,
                filePart: partIndex,
                bytes,
              }),
        );
        break;
      } catch (err: unknown) {
        const seconds = (err as { seconds?: number })?.seconds;
        const msg = err instanceof Error ? err.message : String(err);
        const floodMatch = msg.match(/FLOOD_WAIT_(\d+)/);
        const waitSec = seconds ?? (floodMatch ? Number(floodMatch[1]) : 0);
        if (waitSec > 0 && attempt < 5) {
          await new Promise((r) => setTimeout(r, (waitSec + 1) * 1000));
          continue;
        }
        if (sender && !sender.isConnected() && attempt < 5) {
          await new Promise((r) => setTimeout(r, 1500));
          continue;
        }
        if (attempt < 3) {
          await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
          continue;
        }
        throw err;
      }
    }

    uploadedBytes += end - start;
    onProgress?.(Math.min(totalBytes, uploadedBytes), totalBytes);
  };

  const workers = Array.from({ length: concurrency }, async () => {
    while (nextIndex < partCount) {
      const idx = nextIndex++;
      await uploadPart(idx);
    }
  });
  await Promise.all(workers);

  return isLarge
    ? new Api.InputFileBig({ id: fileId, parts: partCount, name: fileName })
    : new Api.InputFile({ id: fileId, parts: partCount, name: fileName, md5Checksum: '' });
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
    let uploadBlob: Blob;
    let storedSize: number;
    if (fileMeta.encrypted && encryptionKey) {
      const plain = new Uint8Array(await slice.arrayBuffer());
      const encrypted = await encryptBytesTde1(encryptionKey, plain);
      storedSize = encrypted.byteLength;
      uploadBlob = new Blob([encrypted.slice().buffer as ArrayBuffer], {
        type: 'application/octet-stream',
      });
    } else {
      // Zero-copy slice — never loads large .mkv/.mp4 videos into JS RAM!
      storedSize = slice.size;
      uploadBlob = slice;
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

    const inputFile = await uploadBlobChunked(client, uploadBlob, partName, (partUploaded, partTotal) => {
      const ratio = partTotal > 0 ? partUploaded / partTotal : 1;
      onProgress?.(
        Math.min(rawFile.size, bytesCompleted + Math.round(ratio * part.partSize)),
        rawFile.size,
        part.partIndex + 1,
        plan.partCount,
      );
    });

    const sent = (await withFloodRetry(() =>
      client.sendFile(peer, {
        file: inputFile,
        caption,
        forceDocument: true,
        attributes: [new Api.DocumentAttributeFilename({ fileName: partName })],
      }),
    )) as Api.Message;

    bytesCompleted += part.partSize;
    uploadedParts.push({
      partIndex: part.partIndex,
      partOffset: part.partOffset,
      partSize: part.partSize,
      telegramMessageId: sent.id,
      storedSize,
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

  const blob = new Blob([payload.slice().buffer as ArrayBuffer], { type: 'application/json' });
  const inputFile = await uploadBlobChunked(client, blob, PROTOCOL.FOLDERS_FILE_NAME);

  await withFloodRetry(() =>
    client.sendFile(peer, {
      file: inputFile,
      caption: `${PROTOCOL.FOLDERS_MARKER} ${new Date().toISOString()}`,
      forceDocument: true,
      attributes: [new Api.DocumentAttributeFilename({ fileName: PROTOCOL.FOLDERS_FILE_NAME })],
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

export interface DownloadProgressInfo {
  downloadedBytes: number;
  totalBytes: number;
  partIndex: number;
  partCount: number;
  speedBps: number;
}

/** Resolves the most accurate MIME type (never leaves known media stuck as application/octet-stream). */
export function resolveEffectiveMimeType(file: Pick<DriveFile, 'name' | 'mimeType'>): string {
  const m = (file.mimeType || '').trim().toLowerCase();
  if (m && m !== 'application/octet-stream') return m;
  return getMimeType(file.name);
}

/**
 * Downloads and reassembles (and decrypts if TDE1) a file's parts from Telegram with live
 * chunked progress, speed measurement, and abort support.
 */
export async function downloadFileFromTelegram(
  channel: StorageChannelInfo,
  file: DriveFile,
  encryptionKey: Uint8Array | null,
  decryptBytes: (key: Uint8Array, data: Uint8Array) => Promise<Uint8Array>,
  options?: {
    onProgress?: (info: DownloadProgressInfo) => void;
    signal?: AbortSignal;
  },
): Promise<Blob> {
  const client = await getActiveTelegramClient();
  const peer = getInputChannel(channel);
  const sortedParts = [...file.parts].sort((a, b) => a.partIndex - b.partIndex);
  const blobs: BlobPart[] = [];
  const totalBytes = Math.max(
    file.sizeBytes || 0,
    sortedParts.reduce((s, p) => s + (p.storedSize || p.partSize || 0), 0),
  );
  let completedBytes = 0;
  const startedAt = performance.now();

  for (let i = 0; i < sortedParts.length; i++) {
    if (options?.signal?.aborted) {
      throw new DOMException('Download cancelled', 'AbortError');
    }
    const part = sortedParts[i];
    if (!part.telegramMessageId) continue;

    const msgs = await withFloodRetry(() => client.getMessages(peer, { ids: [part.telegramMessageId!] }));
    const msg = msgs[0];
    if (!msg || !(msg instanceof Api.Message) || !msg.media) {
      throw new Error(`Missing Telegram message #${part.telegramMessageId}. It may have been deleted from your channel.`);
    }

    const partChunks: Uint8Array[] = [];
    let partDownloaded = 0;

    // Stream chunks directly via iterDownload for responsive progress + instant abort
    for await (const chunk of client.iterDownload({
      file: msg.media,
      requestSize: 512 * 1024,
    })) {
      if (options?.signal?.aborted) {
        throw new DOMException('Download cancelled', 'AbortError');
      }
      const arr = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk as unknown as ArrayBuffer);
      // Copy into a standalone Uint8Array so GramJS buffer reuse never corrupts bytes
      const copy = new Uint8Array(arr.byteLength);
      copy.set(arr);
      partChunks.push(copy);
      partDownloaded += copy.byteLength;

      const currentTotal = completedBytes + partDownloaded;
      const elapsedSec = Math.max(0.05, (performance.now() - startedAt) / 1000);
      options?.onProgress?.({
        downloadedBytes: currentTotal,
        totalBytes: Math.max(totalBytes, currentTotal),
        partIndex: i + 1,
        partCount: sortedParts.length,
        speedBps: currentTotal / elapsedSec,
      });
    }

    // Merge part chunks
    let partBytes: Uint8Array;
    if (partChunks.length === 1) {
      partBytes = partChunks[0];
    } else {
      partBytes = new Uint8Array(partDownloaded);
      let off = 0;
      for (const c of partChunks) {
        partBytes.set(c, off);
        off += c.byteLength;
      }
    }

    completedBytes += partBytes.byteLength;

    if (file.encrypted) {
      if (!encryptionKey) {
        throw new Error('This file is encrypted (TDE1). Load your encryption key in Settings → Encryption first.');
      }
      const plain = await decryptBytes(encryptionKey, partBytes);
      blobs.push(plain.slice().buffer as ArrayBuffer);
    } else {
      blobs.push(partBytes.slice().buffer as ArrayBuffer);
    }
  }

  const effectiveMime = resolveEffectiveMimeType(file);
  return new Blob(blobs, { type: effectiveMime });
}
