import type {
  DriveFolder,
  RemoteFileManifest,
  RemoteFolderEntry,
  RemoteFolderState,
  RemoteFolderTombstone,
} from './types.js';
import { getMimeType } from './files.js';

/** Exact TeleDrive v1.6+ protocol constants for full cross-client interoperability. */
export const PROTOCOL = {
  MANIFEST_PREFIX: 'td1:',
  ENCRYPTED_MANIFEST_PREFIX: 'tde1:',
  DRIVE_KEY_MANIFEST_PREFIX: 'tdk1:',
  FOLDERS_FILE_NAME: 'teledrive.folders.json',
  FOLDERS_MARKER: '#teledrive-folders',
  KEYBACKUP_FILE_NAME: 'teledrive.keybackup',
  KEYBACKUP_MARKER: '#teledrive-keybackup',
  DRIVE_KEY_MARKER: '#drivekey',
  INDEX_FILE_NAME: 'teledrive.index.json.gz',
  INDEX_MARKER: '#teledrive-index',
  CHANNEL_DEFAULT_TITLE: 'TeleDrive',
  CHANNEL_STORAGE_MARKER: '#teledrive-storage',
  /** 512 MiB per split part (TeleDrive FileParts.PART_SIZE) */
  PART_SIZE: 512 * 1024 * 1024,
  /** 2,000 MiB single-message upload threshold (TelegramLimits.maxFileBytes) */
  SINGLE_FILE_LIMIT: 2000 * 1024 * 1024,
  /** Telegram Bot API public limits (for Cloudflare Worker direct streaming mode) */
  BOT_API_UPLOAD_LIMIT: 50 * 1024 * 1024,
  BOT_API_DOWNLOAD_LIMIT: 20 * 1024 * 1024,
  /** Telegram caption character limit */
  CAPTION_MAX_LENGTH: 1024,
  /** 30-day trash retention */
  TRASH_RETENTION_MS: 30 * 24 * 60 * 60 * 1000,
} as const;

const INTERNAL_FILENAMES = new Set([
  'teledrive.index.json.gz',
  'teledrive.folders.json',
  'teledrive.keybackup',
  'teldra.keybackup',
  'teledisco-indice.json',
]);

const INTERNAL_MARKERS = [
  '#teledrive-index',
  '#teledrive-folders',
  '#teledrive-keybackup',
  '#teldra-keybackup',
  '#teledrive-icon',
  '#teledisco-v1',
];

/** Normalizes a relative folder path into TeleDrive format (no leading/trailing slash; "" for root). */
export function normalizeRelativeFolderPath(input: string): string {
  const cleaned = (input || '')
    .replace(/\\/g, '/')
    .split('/')
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0 && segment !== '.' && segment !== '..')
    .join('/');
  return cleaned;
}

/** Guards internal metadata documents from being shown, overwritten, or deleted by user actions. */
export function isInternalTelegramFile(fileName?: string | null, caption?: string | null): boolean {
  const base = (fileName || '').split(/[\\/]/).pop()?.toLowerCase() ?? '';
  if (base && (INTERNAL_FILENAMES.has(base) || base.startsWith('teledrive.'))) {
    return true;
  }
  const cap = (caption || '').trim();
  if (cap && INTERNAL_MARKERS.some((marker) => cap.startsWith(marker))) {
    return true;
  }
  return false;
}

export interface EncodeManifestInput {
  id: string;
  name: string;
  folderPath?: string;
  folderId?: string | null;
  mimeType?: string;
  sizeBytes: number;
  contentHash?: string;
  hidden?: boolean;
  archived?: boolean;
  favorite?: boolean;
  trashedAt?: number | null;
  encrypted?: boolean;
  createdAt?: number;
  modifiedAt?: number;
  width?: number;
  height?: number;
  durationMs?: number;
  partCount?: number;
  partIndex?: number;
  partOffset?: number;
  partSize?: number;
}

/** Encodes a `td1:` manifest caption compatible with TeleDrive Android/Desktop & Teldra (encodeDefaults = false). */
export function encodeManifest(input: EncodeManifestInput): string {
  const now = Date.now();
  const partCount = Math.max(1, Math.floor(input.partCount ?? 1));
  const partIndex = Math.max(0, Math.floor(input.partIndex ?? 0));
  const partOffset = Math.max(0, Math.floor(input.partOffset ?? 0));
  const partSize = Math.max(0, Math.floor(input.partSize ?? 0));

  const payload: RemoteFileManifest = {
    v: partCount > 1 ? 2 : 1,
    id: String(input.id),
    n: String(input.name),
    p: normalizeRelativeFolderPath(input.folderPath ?? ''),
    m: input.mimeType || getMimeType(input.name),
    s: Math.max(0, Math.floor(input.sizeBytes)),
    ct: Math.floor(input.createdAt ?? now),
    mt: Math.floor(input.modifiedAt ?? input.createdAt ?? now),
  };

  if (input.folderId) payload.fid = String(input.folderId);
  if (input.contentHash) payload.h = input.contentHash;
  if (input.hidden) payload.hd = true;
  if (input.archived) payload.ar = true;
  if (input.favorite) payload.fv = true;
  if (input.trashedAt && input.trashedAt > 0) payload.tr = Math.floor(input.trashedAt);
  if (input.encrypted) payload.e = true;
  if (input.width && input.width > 0) payload.w = Math.floor(input.width);
  if (input.height && input.height > 0) payload.ht = Math.floor(input.height);
  if (input.durationMs && input.durationMs > 0) payload.d = Math.floor(input.durationMs);

  if (partCount > 1) {
    payload.pc = partCount;
    if (partIndex > 0) payload.pi = partIndex;
    if (partOffset > 0) payload.po = partOffset;
    if (partSize > 0) payload.ps = partSize;
  }

  return `${PROTOCOL.MANIFEST_PREFIX}${JSON.stringify(payload)}`;
}

/** Decodes a plaintext `td1:` caption into a normalized RemoteFileManifest, or returns null. */
export function decodeManifest(caption: string | null | undefined): RemoteFileManifest | null {
  const raw = (caption ?? '').trim();
  if (!raw.startsWith(PROTOCOL.MANIFEST_PREFIX)) return null;
  try {
    const parsed = JSON.parse(raw.slice(PROTOCOL.MANIFEST_PREFIX.length)) as Partial<RemoteFileManifest>;
    if (!parsed || typeof parsed !== 'object' || !parsed.id || !parsed.n) return null;
    return {
      v: typeof parsed.v === 'number' ? parsed.v : 1,
      id: String(parsed.id),
      n: String(parsed.n),
      p: normalizeRelativeFolderPath(typeof parsed.p === 'string' ? parsed.p : ''),
      fid: parsed.fid ? String(parsed.fid) : undefined,
      m: typeof parsed.m === 'string' && parsed.m.length > 0 ? parsed.m : getMimeType(String(parsed.n)),
      s: Math.max(0, Number(parsed.s) || 0),
      h: typeof parsed.h === 'string' ? parsed.h : undefined,
      hd: Boolean(parsed.hd),
      ar: Boolean(parsed.ar),
      fv: Boolean(parsed.fv),
      tr: typeof parsed.tr === 'number' && parsed.tr > 0 ? parsed.tr : undefined,
      e: Boolean(parsed.e),
      ct: Number(parsed.ct) || Date.now(),
      mt: Number(parsed.mt) || Number(parsed.ct) || Date.now(),
      w: typeof parsed.w === 'number' ? parsed.w : undefined,
      ht: typeof parsed.ht === 'number' ? parsed.ht : undefined,
      d: typeof parsed.d === 'number' ? parsed.d : undefined,
      pc: typeof parsed.pc === 'number' && parsed.pc > 1 ? parsed.pc : undefined,
      pi: typeof parsed.pi === 'number' && parsed.pi >= 0 ? parsed.pi : undefined,
      po: typeof parsed.po === 'number' && parsed.po >= 0 ? parsed.po : undefined,
      ps: typeof parsed.ps === 'number' && parsed.ps >= 0 ? parsed.ps : undefined,
      icon: typeof parsed.icon === 'string' ? parsed.icon : undefined,
    };
  } catch {
    return null;
  }
}

export interface FilePartPlan {
  partCount: number;
  parts: Array<{ partIndex: number; partOffset: number; partSize: number }>;
}

/** Computes exact upload part boundaries for a file of `sizeBytes`. */
export function planFileParts(
  sizeBytes: number,
  singleFileLimit: number = PROTOCOL.SINGLE_FILE_LIMIT,
  partSize: number = PROTOCOL.PART_SIZE,
): FilePartPlan {
  const safeSize = Math.max(0, Math.floor(sizeBytes));
  if (safeSize <= singleFileLimit) {
    return {
      partCount: 1,
      parts: [{ partIndex: 0, partOffset: 0, partSize: safeSize }],
    };
  }
  const parts: Array<{ partIndex: number; partOffset: number; partSize: number }> = [];
  let offset = 0;
  let index = 0;
  while (offset < safeSize) {
    const remaining = safeSize - offset;
    const size = Math.min(partSize, remaining);
    parts.push({ partIndex: index, partOffset: offset, partSize: size });
    offset += size;
    index += 1;
  }
  return { partCount: parts.length, parts };
}

/** Deterministic clock-based merge of remote and local `teledrive.folders.json` states with tombstones. */
export function mergeFolderStates(
  remote: Partial<RemoteFolderState> | null | undefined,
  local: Partial<RemoteFolderState> | null | undefined,
): RemoteFolderState {
  const r = remote ?? {};
  const l = local ?? {};
  const clockOf = (e: RemoteFolderEntry) => Number(e.ca ?? e.mt ?? e.ct ?? 0);

  const tombstones = new Map<string, number>();
  for (const list of [r.d, l.d]) {
    if (!Array.isArray(list)) continue;
    for (const t of list) {
      if (!t || !t.id) continue;
      const at = Number(t.at || 0);
      const prev = tombstones.get(t.id);
      if (prev === undefined || at > prev) {
        tombstones.set(t.id, at);
      }
    }
  }

  const folders = new Map<string, RemoteFolderEntry>();
  for (const list of [r.f, l.f]) {
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      if (!entry || !entry.id || !entry.n) continue;
      const existing = folders.get(entry.id);
      if (!existing || clockOf(entry) >= clockOf(existing)) {
        folders.set(entry.id, { ...entry });
      }
    }
  }

  // Tombstones delete folders unless the folder was updated strictly after the tombstone timestamp.
  for (const [id, deletedAt] of tombstones.entries()) {
    const folder = folders.get(id);
    if (folder && clockOf(folder) <= deletedAt) {
      folders.delete(id);
    }
  }

  const mergedTombstones: RemoteFolderTombstone[] = Array.from(tombstones.entries()).map(([id, at]) => ({
    id,
    at,
  }));

  const overrideMap = new Map<number, { mid: number; c: string; at: number }>();
  for (const list of [r.co, l.co]) {
    if (!Array.isArray(list)) continue;
    for (const co of list) {
      if (!co || typeof co.mid !== 'number') continue;
      const prev = overrideMap.get(co.mid);
      if (!prev || co.at >= prev.at) {
        overrideMap.set(co.mid, co);
      }
    }
  }

  const state: RemoteFolderState = {
    v: 1,
    f: Array.from(folders.values()),
    d: mergedTombstones,
  };
  const ix = l.ix ?? r.ix;
  if (typeof ix === 'number') state.ix = ix;
  if (overrideMap.size > 0) state.co = Array.from(overrideMap.values());
  return state;
}

/** Converts app DriveFolder objects into a RemoteFolderState payload. */
export function foldersToRemoteState(
  folders: DriveFolder[],
  deleted: RemoteFolderTombstone[] = [],
): RemoteFolderState {
  return {
    v: 1,
    f: folders.map((f) => ({
      id: f.id,
      p: f.parentId,
      n: f.name,
      ct: f.createdAt,
      mt: f.modifiedAt,
      ca: f.updatedClock || f.modifiedAt,
      ...(f.color && f.color !== 'default' ? { c: f.color } : {}),
      ...(f.starred ? { fv: true } : {}),
      ...(f.trashedAt ? { tr: f.trashedAt } : {}),
    })),
    d: deleted,
  };
}

/** Builds full relative path ("Projects/2026/Design") for a folder id. */
export function buildFolderPath(folderId: string | null, folders: DriveFolder[]): string {
  if (!folderId) return '';
  const byId = new Map(folders.map((f) => [f.id, f]));
  const parts: string[] = [];
  const seen = new Set<string>();
  let current = byId.get(folderId);
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    parts.unshift(current.name);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return parts.join('/');
}
