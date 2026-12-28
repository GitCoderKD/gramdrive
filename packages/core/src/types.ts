export type FileCategory =
  | 'folder'
  | 'image'
  | 'video'
  | 'audio'
  | 'pdf'
  | 'document'
  | 'spreadsheet'
  | 'presentation'
  | 'archive'
  | 'code'
  | 'other';

export type DriveSection =
  | 'home'
  | 'my-drive'
  | 'shared'
  | 'recent'
  | 'starred'
  | 'encrypted'
  | 'trash'
  | 'storage';

export type ViewMode = 'list' | 'grid';

export type SortField = 'name' | 'modifiedAt' | 'sizeBytes' | 'lastOpenedAt';
export type SortDirection = 'asc' | 'desc';

export type FolderColor =
  | 'default'
  | 'blue'
  | 'teal'
  | 'green'
  | 'yellow'
  | 'orange'
  | 'red'
  | 'pink'
  | 'purple'
  | 'slate';

export interface RemoteFileManifest {
  v: number;
  id: string;
  n: string;
  p: string;
  fid?: string;
  m: string;
  s: number;
  h?: string;
  hd?: boolean;
  ar?: boolean;
  fv?: boolean;
  tr?: number;
  e?: boolean;
  ct: number;
  mt: number;
  w?: number;
  ht?: number;
  d?: number;
  pc?: number;
  pi?: number;
  po?: number;
  ps?: number;
  icon?: string;
}

export interface RemoteFolderEntry {
  id: string;
  p?: string | null;
  n: string;
  ct: number;
  mt: number;
  ca?: number;
  c?: FolderColor;
  fv?: boolean;
  tr?: number | null;
}

export interface RemoteFolderTombstone {
  id: string;
  at: number;
}

export interface RemoteCaptionOverride {
  mid: number;
  c: string;
  at: number;
}

export interface RemoteFolderState {
  v: number;
  f: RemoteFolderEntry[];
  d: RemoteFolderTombstone[];
  ix?: number | null;
  co?: RemoteCaptionOverride[];
}

export interface DriveFilePart {
  partIndex: number;
  partOffset: number;
  partSize: number;
  telegramMessageId?: number;
  telegramFileId?: string;
  storedSize?: number;
}

export interface DriveFile {
  id: string;
  name: string;
  folderId: string | null;
  folderPath: string;
  mimeType: string;
  sizeBytes: number;
  contentHash?: string;
  description?: string;
  hidden: boolean;
  archived: boolean;
  starred: boolean;
  encrypted: boolean;
  trashedAt: number | null;
  createdAt: number;
  modifiedAt: number;
  lastOpenedAt: number;
  ownerName: string;
  width?: number;
  height?: number;
  durationMs?: number;
  parts: DriveFilePart[];
  telegramChannelId?: string;
  telegramMessageId?: number;
  shareToken?: string;
  shareUrl?: string;
  isDemo?: boolean;
}

export interface DriveFolder {
  id: string;
  name: string;
  parentId: string | null;
  color: FolderColor;
  starred: boolean;
  trashedAt: number | null;
  createdAt: number;
  modifiedAt: number;
  updatedClock: number;
  ownerName: string;
  description?: string;
}

export interface ActivityEvent {
  id: string;
  type:
    | 'upload'
    | 'create_folder'
    | 'rename'
    | 'move'
    | 'star'
    | 'unstar'
    | 'trash'
    | 'restore'
    | 'delete'
    | 'share'
    | 'encrypt'
    | 'edit'
    | 'sync';
  itemName: string;
  itemId?: string;
  itemType: 'file' | 'folder' | 'drive';
  detail?: string;
  actor: string;
  timestamp: number;
}

export interface ShareRecord {
  token: string;
  fileId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
  hasPassword: boolean;
  expiresAt: string | null;
  maxDownloads: number | null;
  downloadCount: number;
  createdAt: string;
  note?: string;
}

export interface TransferItem {
  id: string;
  fileName: string;
  kind: 'upload' | 'download';
  totalBytes: number;
  transferredBytes: number;
  status: 'queued' | 'active' | 'paused' | 'completed' | 'failed' | 'cancelled';
  currentPart?: number;
  totalParts?: number;
  speedBps: number;
  error?: string;
  targetFolderId?: string | null;
  fileId?: string;
  startedAt: number;
  finishedAt?: number;
}

export interface StorageChannelInfo {
  id: string;
  title: string;
  accessHash?: string;
  description?: string;
  isDefault?: boolean;
  fileCount?: number;
}

export interface FilterState {
  type: FileCategory | 'all';
  modified: 'all' | 'today' | '7d' | '30d' | 'year';
  encryption: 'all' | 'encrypted' | 'plain';
  query: string;
}

export interface SortState {
  field: SortField;
  direction: SortDirection;
}
