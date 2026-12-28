import type {
  DriveFile,
  DriveFolder,
  FileCategory,
  FilterState,
  FolderColor,
  SortState,
} from './types.js';

const EXTENSION_MIME: Record<string, string> = {
  // Video
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.avi': 'video/x-msvideo',
  '.wmv': 'video/x-ms-wmv',
  '.3gp': 'video/3gpp',
  // Audio
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.aac': 'audio/aac',
  // Images
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.heic': 'image/heic',
  '.avif': 'image/avif',
  // Documents
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.rtf': 'application/rtf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.odt': 'application/vnd.oasis.opendocument.text',
  // Spreadsheets
  '.csv': 'text/csv',
  '.tsv': 'text/tab-separated-values',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ods': 'application/vnd.oasis.opendocument.spreadsheet',
  // Presentations
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.odp': 'application/vnd.oasis.opendocument.presentation',
  // Archives
  '.zip': 'application/zip',
  '.7z': 'application/x-7z-compressed',
  '.rar': 'application/vnd.rar',
  '.tar': 'application/x-tar',
  '.gz': 'application/gzip',
  '.iso': 'application/x-iso9660-image',
  '.apk': 'application/vnd.android.package-archive',
  // Code & Data
  '.json': 'application/json',
  '.xml': 'application/xml',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.ts': 'text/typescript',
  '.tsx': 'text/typescript',
  '.jsx': 'text/javascript',
  '.py': 'text/x-python',
  '.kt': 'text/x-kotlin',
  '.java': 'text/x-java-source',
  '.go': 'text/x-go',
  '.rs': 'text/x-rust',
  '.sh': 'text/x-shellscript',
  '.yaml': 'application/yaml',
  '.yml': 'application/yaml',
  '.sql': 'application/sql',
  '.toml': 'application/toml',
};

export const FOLDER_COLOR_HEX: Record<FolderColor, string> = {
  default: '#5F6368',
  blue: '#1A73E8',
  teal: '#00897B',
  green: '#188038',
  yellow: '#F9AB00',
  orange: '#E8710A',
  red: '#D93025',
  pink: '#D01884',
  purple: '#9334E6',
  slate: '#475569',
};

export function getExtension(fileName: string): string {
  const idx = fileName.lastIndexOf('.');
  if (idx <= 0 || idx === fileName.length - 1) return '';
  return fileName.slice(idx).toLowerCase();
}

export function getMimeType(fileName: string): string {
  return EXTENSION_MIME[getExtension(fileName)] ?? 'application/octet-stream';
}

export function classifyFile(mimeType: string, fileName: string): FileCategory {
  const mime = (mimeType || '').toLowerCase();
  const ext = getExtension(fileName);

  if (mime === 'application/vnd.google-apps.folder') return 'folder';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime === 'application/pdf' || ext === '.pdf') return 'pdf';

  if (
    mime.includes('spreadsheet') ||
    mime.includes('ms-excel') ||
    mime === 'text/csv' ||
    ext === '.csv' ||
    ext === '.xlsx' ||
    ext === '.xls' ||
    ext === '.ods'
  ) {
    return 'spreadsheet';
  }
  if (
    mime.includes('presentation') ||
    mime.includes('powerpoint') ||
    ext === '.ppt' ||
    ext === '.pptx' ||
    ext === '.odp'
  ) {
    return 'presentation';
  }
  if (
    mime.includes('wordprocessingml') ||
    mime.includes('msword') ||
    mime === 'text/plain' ||
    mime === 'text/markdown' ||
    mime === 'application/rtf' ||
    ext === '.md' ||
    ext === '.txt' ||
    ext === '.doc' ||
    ext === '.docx' ||
    ext === '.odt'
  ) {
    return 'document';
  }
  if (
    mime.includes('zip') ||
    mime.includes('rar') ||
    mime.includes('tar') ||
    mime.includes('gzip') ||
    mime.includes('7z') ||
    mime.includes('iso9660') ||
    ext === '.zip' ||
    ext === '.tar' ||
    ext === '.gz' ||
    ext === '.7z' ||
    ext === '.rar' ||
    ext === '.apk'
  ) {
    return 'archive';
  }
  if (
    mime.includes('json') ||
    mime.includes('javascript') ||
    mime.includes('typescript') ||
    mime.includes('xml') ||
    mime.includes('yaml') ||
    mime.includes('sql') ||
    mime === 'text/html' ||
    mime === 'text/css' ||
    mime.startsWith('text/x-') ||
    ['.ts', '.tsx', '.js', '.jsx', '.py', '.kt', '.java', '.go', '.rs', '.sh', '.json', '.yaml', '.yml', '.toml', '.sql', '.html', '.css'].includes(ext)
  ) {
    return 'code';
  }
  return 'other';
}

export function isTextPreviewable(mimeType: string, fileName: string): boolean {
  const mime = mimeType.toLowerCase();
  const ext = getExtension(fileName);
  if (mime.startsWith('text/') && mime !== 'text/html') return true;
  if (['application/json', 'application/xml', 'application/yaml', 'application/sql', 'application/toml'].includes(mime)) {
    return true;
  }
  return ['.txt', '.md', '.csv', '.tsv', '.json', '.xml', '.yaml', '.yml', '.toml', '.sql', '.ts', '.tsx', '.js', '.jsx', '.py', '.kt', '.java', '.go', '.rs', '.sh', '.css', '.html', '.htm', '.log', '.env', '.gitignore'].includes(ext);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let unit = 0;
  while (val >= 1024 && unit < units.length - 1) {
    val /= 1024;
    unit += 1;
  }
  return `${val < 10 && unit > 0 ? val.toFixed(1) : Math.round(val)} ${units[unit]}`;
}

export function formatRelativeDate(timestamp: number, now: number = Date.now()): string {
  const diff = now - timestamp;
  const min = 60 * 1000;
  const hour = 60 * min;
  const day = 24 * hour;

  if (diff < min) return 'Just now';
  if (diff < hour) return `${Math.floor(diff / min)}m ago`;
  if (diff < day) {
    const d = new Date(timestamp);
    return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  }
  if (diff < 7 * day) {
    return new Date(timestamp).toLocaleDateString(undefined, { weekday: 'short' });
  }
  const sameYear = new Date(timestamp).getFullYear() === new Date(now).getFullYear();
  return new Date(timestamp).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

export function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function sanitizeFileName(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim();
  return cleaned || 'untitled';
}

export function resolveUniqueName(desiredName: string, existingNames: Iterable<string>): string {
  const taken = new Set(Array.from(existingNames, (n) => n.toLowerCase()));
  if (!taken.has(desiredName.toLowerCase())) return desiredName;

  const dot = desiredName.lastIndexOf('.');
  const hasExt = dot > 0 && dot < desiredName.length - 1;
  const stem = hasExt ? desiredName.slice(0, dot) : desiredName;
  const ext = hasExt ? desiredName.slice(dot) : '';

  let counter = 1;
  while (taken.has(`${stem} (${counter})${ext}`.toLowerCase())) {
    counter += 1;
  }
  return `${stem} (${counter})${ext}`;
}

/** Returns true if moving `folderId` into `targetParentId` would create a cycle. */
export function wouldCreateFolderCycle(
  folderId: string,
  targetParentId: string | null,
  folders: DriveFolder[],
): boolean {
  if (!targetParentId) return false;
  if (folderId === targetParentId) return true;
  const byId = new Map(folders.map((f) => [f.id, f]));
  const visited = new Set<string>();
  let current: string | null = targetParentId;
  while (current) {
    if (current === folderId) return true;
    if (visited.has(current)) return true;
    visited.add(current);
    current = byId.get(current)?.parentId ?? null;
  }
  return false;
}

export function filterFiles(files: DriveFile[], filter: FilterState, now: number = Date.now()): DriveFile[] {
  const q = filter.query.trim().toLowerCase();
  const day = 24 * 60 * 60 * 1000;

  return files.filter((file) => {
    if (filter.type !== 'all' && classifyFile(file.mimeType, file.name) !== filter.type) {
      return false;
    }
    if (filter.encryption === 'encrypted' && !file.encrypted) return false;
    if (filter.encryption === 'plain' && file.encrypted) return false;
    if (filter.modified !== 'all') {
      const age = now - file.modifiedAt;
      if (filter.modified === 'today' && age > day) return false;
      if (filter.modified === '7d' && age > 7 * day) return false;
      if (filter.modified === '30d' && age > 30 * day) return false;
      if (filter.modified === 'year' && age > 365 * day) return false;
    }
    if (q) {
      const haystack = `${file.name} ${file.folderPath} ${file.description ?? ''} ${file.mimeType}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

export function sortFolders(folders: DriveFolder[], sort: SortState): DriveFolder[] {
  const dir = sort.direction === 'asc' ? 1 : -1;
  return [...folders].sort((a, b) => {
    if (sort.field === 'modifiedAt' || sort.field === 'lastOpenedAt') {
      return (a.modifiedAt - b.modifiedAt) * dir;
    }
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) * dir;
  });
}

export function sortFiles(files: DriveFile[], sort: SortState): DriveFile[] {
  const dir = sort.direction === 'asc' ? 1 : -1;
  return [...files].sort((a, b) => {
    switch (sort.field) {
      case 'sizeBytes':
        return (a.sizeBytes - b.sizeBytes) * dir;
      case 'modifiedAt':
        return (a.modifiedAt - b.modifiedAt) * dir;
      case 'lastOpenedAt':
        return ((a.lastOpenedAt || a.modifiedAt) - (b.lastOpenedAt || b.modifiedAt)) * dir;
      case 'name':
      default:
        return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) * dir;
    }
  });
}

export function generateId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}
