import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Clock,
  Cloud,
  Copy,
  Download,
  Edit3,
  FilePlus,
  FolderInput,
  FolderPlus,
  HardDrive,
  Home,
  Info,
  Keyboard,
  LayoutGrid,
  List,
  Lock,
  Menu,
  Moon,
  MoreVertical,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Share2,
  SlidersHorizontal,
  Star,
  Sun,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  buildFolderPath,
  bytesToBase64,
  base64ToBytes,
  classifyFile,
  decryptBytesTde1,
  encryptBytesTde1,
  filterFiles,
  FOLDER_COLOR_HEX,
  formatBytes,
  formatRelativeDate,
  generateId,
  getMimeType,
  resolveUniqueName,
  sanitizeFileName,
  sortFiles,
  sortFolders,
  wouldCreateFolderCycle,
  type ActivityEvent,
  type DriveFile,
  type DriveFolder,
  type DriveSection,
  type FileCategory,
  type FilterState,
  type FolderColor,
  type ShareRecord,
  type SortField,
  type SortState,
  type StorageChannelInfo,
  type TransferItem,
  type ViewMode,
} from '@gramdrive/core';
import { db, getSetting, setSetting } from './lib/db';
import { seedDemoDataIfNeeded } from './lib/seed';
import {
  deleteTelegramFileMessages,
  disconnectTelegram,
  downloadFileFromTelegram,
  pushFolderStateToTelegram,
  syncFromTelegramChannel,
  updateTelegramManifest,
  uploadFileToTelegram,
} from './lib/telegramClient';
import {
  ensureServiceWorkerReady,
  registerTelegramStream,
  unregisterTelegramStream,
} from './lib/streamEngine';
import { FileTypeGlyph, FolderGlyph, GramDriveLogo } from './components/FileIcons';
import { DetailsPanel } from './components/DetailsPanel';
import { PreviewModal, type PreviewProgress } from './components/PreviewModal';
import { TransferPanel } from './components/TransferPanel';
import { StorageView } from './components/StorageView';
import { MoveModal, ShareModal, ShortcutsModal, TextPromptModal } from './components/Modals';
import {
  TelegramSettingsModal,
  type AccentTheme,
  type ThemeMode,
} from './components/TelegramSettingsModal';

interface ContextMenuState {
  x: number;
  y: number;
  kind: 'file' | 'folder';
  id: string;
}

type ActiveModal =
  | null
  | { type: 'new-folder' }
  | { type: 'new-doc' }
  | { type: 'rename'; kind: 'file' | 'folder'; id: string; name: string }
  | { type: 'move'; fileIds: string[]; folderIds: string[]; label: string }
  | { type: 'share'; file: DriveFile }
  | { type: 'shortcuts' }
  | { type: 'settings'; tab?: 'telegram' | 'encryption' | 'appearance' | 'cloudflare' };

const FOLDER_COLORS: FolderColor[] = [
  'default',
  'blue',
  'teal',
  'green',
  'yellow',
  'orange',
  'red',
  'pink',
  'purple',
  'slate',
];

const SECTION_LABELS: Record<DriveSection, string> = {
  home: 'Home',
  'my-drive': 'My Drive',
  shared: 'Shared links',
  recent: 'Recent',
  starred: 'Starred',
  encrypted: 'Encrypted Vault',
  trash: 'Trash',
  storage: 'Storage',
};

const FILE_TYPE_FILTERS: Array<{ id: FileCategory | 'all'; label: string }> = [
  { id: 'all', label: 'All types' },
  { id: 'document', label: 'Documents' },
  { id: 'pdf', label: 'PDFs' },
  { id: 'spreadsheet', label: 'Spreadsheets' },
  { id: 'image', label: 'Images' },
  { id: 'video', label: 'Videos' },
  { id: 'audio', label: 'Audio' },
  { id: 'code', label: 'Code & Data' },
  { id: 'archive', label: 'Archives' },
];

const MODIFIED_FILTERS: Array<{ id: FilterState['modified']; label: string }> = [
  { id: 'all', label: 'Any time' },
  { id: 'today', label: 'Today' },
  { id: '7d', label: 'Last 7 days' },
  { id: '30d', label: 'Last 30 days' },
  { id: 'year', label: 'This year' },
];

export default function App() {
  // Core data state
  const [files, setFiles] = useState<DriveFile[]>([]);
  const [folders, setFolders] = useState<DriveFolder[]>([]);
  const [activity, setActivity] = useState<ActivityEvent[]>([]);
  const [shares, setShares] = useState<ShareRecord[]>([]);
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const [ready, setReady] = useState(false);

  // Connection & settings state
  const [mode, setMode] = useState<'demo' | 'telegram'>('demo');
  const [userName, setUserName] = useState('Local Account');
  const [userHandle, setUserHandle] = useState('Offline workspace');
  const [activeChannel, setActiveChannel] = useState<StorageChannelInfo | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [themeMode, setThemeMode] = useState<ThemeMode>('light');
  const [accent, setAccent] = useState<AccentTheme>('blue');
  const [encryptUploads, setEncryptUploads] = useState(false);
  const [encryptionKey, setEncryptionKey] = useState<Uint8Array | null>(null);
  const [workerUrl, setWorkerUrl] = useState('https://gramdrive-worker.joker-verse.workers.dev');
  const [ownerToken, setOwnerToken] = useState('');

  // Navigation & view state
  const [section, setSection] = useState<DriveSection>('home');
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [driveTreeExpanded, setDriveTreeExpanded] = useState(true);
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [sort, setSort] = useState<SortState>({ field: 'name', direction: 'asc' });
  const [filter, setFilter] = useState<FilterState>({
    type: 'all',
    modified: 'all',
    encryption: 'all',
    query: '',
  });
  const [searchFocused, setSearchFocused] = useState(false);
  const [selectedFileIds, setSelectedFileIds] = useState<Set<string>>(new Set());
  const [selectedFolderIds, setSelectedFolderIds] = useState<Set<string>>(new Set());
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [detailsTab, setDetailsTab] = useState<'details' | 'activity'>('details');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Popovers, Menus, Modals
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [openChip, setOpenChip] = useState<'type' | 'modified' | 'encryption' | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [modal, setModal] = useState<ActiveModal>(null);

  // Preview Lightbox
  const [previewFile, setPreviewFile] = useState<DriveFile | null>(null);
  const [previewBlob, setPreviewBlob] = useState<Blob | null>(null);
  const [previewStreamUrl, setPreviewStreamUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewProgress, setPreviewProgress] = useState<PreviewProgress | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [mobileNewSheetOpen, setMobileNewSheetOpen] = useState(false);
  const [clipboard, setClipboard] = useState<{ mode: 'cut' | 'copy'; fileIds: string[]; folderIds: string[] } | null>(null);
  const previewAbortRef = useRef<AbortController | null>(null);
  const activeStreamIdRef = useRef<string | null>(null);

  const isTouchLayout = () =>
    typeof window !== 'undefined' &&
    (window.innerWidth <= 780 || window.matchMedia('(pointer: coarse)').matches);

  // Drag & Drop
  const [osDragOver, setOsDragOver] = useState(false);
  const [dropTargetFolderId, setDropTargetFolderId] = useState<string | null>(null);

  // Transfers & Toasts
  const [transfers, setTransfers] = useState<TransferItem[]>([]);
  const [transfersOpen, setTransfersOpen] = useState(false);
  const [transfersMinimized, setTransfersMinimized] = useState(false);
  const [toasts, setToasts] = useState<Array<{ id: string; text: string }>>([]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);

  const pushToast = useCallback((text: string) => {
    const id = generateId();
    setToasts((prev) => [...prev.slice(-2), { id, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3200);
  }, []);

  const logActivity = useCallback(async (evt: Omit<ActivityEvent, 'id' | 'timestamp' | 'actor'>) => {
    const record: ActivityEvent = {
      ...evt,
      id: generateId(),
      actor: 'You',
      timestamp: Date.now(),
    };
    await db.activity.put(record);
    setActivity((prev) => [record, ...prev].slice(0, 120));
  }, []);

  const refreshLocalState = useCallback(async () => {
    const [fList, fldList, actList, shareList] = await Promise.all([
      db.files.toArray(),
      db.folders.toArray(),
      db.activity.orderBy('timestamp').reverse().limit(120).toArray(),
      db.shares.orderBy('createdAt').reverse().toArray(),
    ]);
    setFiles(fList);
    setFolders(fldList);
    setActivity(actList);
    setShares(shareList);
  }, []);

  // Load initial IndexedDB state & preferences
  useEffect(() => {
    (async () => {
      await seedDemoDataIfNeeded();
      const [
        savedTheme,
        savedAccent,
        savedView,
        savedEncUploads,
        savedKeyB64,
        savedWorkerUrl,
        savedOwnerToken,
        creds,
      ] = await Promise.all([
        getSetting<ThemeMode>('theme_mode', 'light'),
        getSetting<AccentTheme>('accent_theme', 'blue'),
        getSetting<ViewMode>('view_mode', 'grid'),
        getSetting<boolean>('encrypt_uploads', false),
        getSetting<string>('content_key_b64', ''),
        getSetting<string>('worker_url', 'https://gramdrive-worker.joker-verse.workers.dev'),
        getSetting<string>('owner_token', ''),
        db.credentials.get(1),
      ]);

      setThemeMode(savedTheme);
      setAccent(savedAccent);
      setViewMode(savedView);
      setEncryptUploads(savedEncUploads);
      setWorkerUrl(savedWorkerUrl);
      setOwnerToken(savedOwnerToken);
      if (savedKeyB64) {
        try {
          setEncryptionKey(base64ToBytes(savedKeyB64));
        } catch {
          // ignore
        }
      }

      if (creds && creds.mode === 'telegram' && creds.sessionString) {
        setMode('telegram');
        setUserName(creds.userName || 'Telegram User');
        setUserHandle(creds.userHandle || '');
        if (creds.channelId) {
          setActiveChannel({
            id: creds.channelId,
            accessHash: creds.channelAccessHash,
            title: creds.channelTitle || 'TeleDrive',
            isDefault: true,
          });
        }
      }

      await refreshLocalState();
      setReady(true);
    })();
  }, [refreshLocalState]);

  // Apply Material 3 Theme & Accent tokens
  useEffect(() => {
    const resolved =
      themeMode === 'system'
        ? window.matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light'
        : themeMode;
    document.documentElement.setAttribute('data-theme', resolved);
    document.documentElement.setAttribute('data-accent', accent);
  }, [themeMode, accent]);

  // Load lightweight image thumbnail URLs for visible/grid image files
  useEffect(() => {
    let cancelled = false;
    const urlsToRevoke: string[] = [];
    (async () => {
      const next: Record<string, string> = {};
      const imgFiles = files.filter((f) => f.mimeType.startsWith('image/') && !f.encrypted);
      for (const f of imgFiles) {
        const rec = await db.blobs.get(f.id);
        if (rec && !rec.encrypted) {
          const url = URL.createObjectURL(rec.blob);
          urlsToRevoke.push(url);
          next[f.id] = url;
        }
      }
      if (!cancelled) setThumbUrls(next);
    })();
    return () => {
      cancelled = true;
      urlsToRevoke.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [files]);

  // Global click-outside closer for menus
  useEffect(() => {
    const close = () => {
      setContextMenu(null);
      setOpenChip(null);
      setNewMenuOpen(false);
    };
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, []);

  // Sync with Telegram channel
  const syncTelegram = useCallback(
    async (channelOverride?: StorageChannelInfo) => {
      const ch = channelOverride ?? activeChannel;
      if (!ch) return;
      setSyncing(true);
      try {
        const result = await syncFromTelegramChannel(ch, encryptionKey);
        await db.transaction('rw', db.files, db.folders, db.deletedFolders, db.blobs, async () => {
          // Clear initial sample/demo items once connected to a real Telegram drive channel
          const existingFiles = await db.files.toArray();
          const demoIds = existingFiles.filter((f) => f.isDemo).map((f) => f.id);
          if (demoIds.length > 0) {
            await db.files.bulkDelete(demoIds);
            await db.blobs.bulkDelete(demoIds);
            await db.folders.bulkDelete(['fld-docs', 'fld-media', 'fld-code', 'fld-vault', 'fld-sub-specs']);
          }
          await db.files.bulkPut(result.files);
          await db.folders.bulkPut(result.folders);
          await db.deletedFolders.bulkPut(result.deletedFolders);
        });
        await refreshLocalState();
        await logActivity({
          type: 'sync',
          itemName: ch.title,
          itemType: 'drive',
          detail: `Synced ${result.files.length} files & ${result.folders.length} folders from Telegram`,
        });
        pushToast(`Synced ${result.files.length} files from ${ch.title}`);
      } catch (e) {
        pushToast(`Sync error: ${e instanceof Error ? e.message : String(e)}`);
      } finally {
        setSyncing(false);
      }
    },
    [activeChannel, encryptionKey, logActivity, pushToast, refreshLocalState],
  );

  // Persist folder tree remotely if connected to Telegram
  const persistFoldersRemote = useCallback(
    async (nextFolders: DriveFolder[]) => {
      if (mode !== 'telegram' || !activeChannel) return;
      const deleted = await db.deletedFolders.toArray();
      await pushFolderStateToTelegram(activeChannel, nextFolders, deleted, encryptionKey).catch(() => {});
    },
    [mode, activeChannel, encryptionKey],
  );

  // Read file blob (from local cache or Telegram MTProto, decrypting TDE1 if needed)
  const loadFileBlob = useCallback(
    async (
      file: DriveFile,
      options?: { onProgress?: (info: PreviewProgress) => void; signal?: AbortSignal },
    ): Promise<Blob | null> => {
      const cached = await db.blobs.get(file.id);
      if (cached) {
        if (cached.encrypted && encryptionKey) {
          const bytes = await decryptBytesTde1(encryptionKey, new Uint8Array(await cached.blob.arrayBuffer()));
          const mime = file.mimeType && file.mimeType !== 'application/octet-stream' ? file.mimeType : getMimeType(file.name);
          return new Blob([bytes.slice().buffer as ArrayBuffer], { type: mime });
        }
        const mime = file.mimeType && file.mimeType !== 'application/octet-stream' ? file.mimeType : getMimeType(file.name);
        return cached.blob.type && cached.blob.type !== 'application/octet-stream'
          ? cached.blob
          : new Blob([cached.blob], { type: mime });
      }

      if (mode === 'telegram' && activeChannel && file.parts.some((p) => p.telegramMessageId)) {
        const blob = await downloadFileFromTelegram(
          activeChannel,
          file,
          encryptionKey,
          decryptBytesTde1,
          options,
        );
        // Safely cache files <= 150 MB so replaying / re-opening is instant
        if (blob.size <= 150 * 1024 * 1024) {
          try {
            await db.blobs.put({ id: file.id, blob, encrypted: false, updatedAt: Date.now() });
          } catch {
            // IndexedDB quota full — ignore cleanly without breaking playback
          }
        }
        return blob;
      }
      return null;
    },
    [mode, activeChannel, encryptionKey],
  );

  // Filtered & sorted views
  const breadcrumbPath = useMemo(() => {
    if (section !== 'my-drive' || !currentFolderId) return [];
    const byId = new Map(folders.map((f) => [f.id, f]));
    const chain: DriveFolder[] = [];
    let cur = byId.get(currentFolderId);
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      chain.unshift(cur);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    return chain;
  }, [section, currentFolderId, folders]);

  const { visibleFolders, visibleFiles } = useMemo(() => {
    const isSearching = filter.query.trim().length > 0 || filter.type !== 'all' || filter.modified !== 'all' || filter.encryption !== 'all';

    let flds: DriveFolder[] = [];
    let fls: DriveFile[] = [];

    if (section === 'trash') {
      flds = folders.filter((f) => Boolean(f.trashedAt));
      fls = files.filter((f) => Boolean(f.trashedAt));
    } else if (isSearching) {
      flds = folders.filter(
        (f) => !f.trashedAt && filter.query.trim() && f.name.toLowerCase().includes(filter.query.trim().toLowerCase()),
      );
      fls = files.filter((f) => !f.trashedAt);
    } else {
      switch (section) {
        case 'home':
          flds = folders.filter((f) => !f.trashedAt).sort((a, b) => b.modifiedAt - a.modifiedAt).slice(0, 8);
          fls = files.filter((f) => !f.trashedAt).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt).slice(0, 12);
          break;
        case 'my-drive':
          flds = folders.filter((f) => !f.trashedAt && f.parentId === currentFolderId);
          fls = files.filter((f) => !f.trashedAt && f.folderId === currentFolderId);
          break;
        case 'starred':
          flds = folders.filter((f) => !f.trashedAt && f.starred);
          fls = files.filter((f) => !f.trashedAt && f.starred);
          break;
        case 'shared': {
          const sharedIds = new Set(shares.map((s) => s.fileId));
          fls = files.filter((f) => !f.trashedAt && (sharedIds.has(f.id) || Boolean(f.shareToken)));
          break;
        }
        case 'recent':
          fls = files.filter((f) => !f.trashedAt).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
          break;
        case 'encrypted':
          fls = files.filter((f) => !f.trashedAt && f.encrypted);
          break;
        case 'storage':
          fls = files.filter((f) => !f.trashedAt);
          break;
      }
    }

    const filteredFl = filterFiles(fls, filter);
    return {
      visibleFolders: sortFolders(flds, sort),
      visibleFiles: section === 'recent' && !isSearching ? filteredFl : sortFiles(filteredFl, sort),
    };
  }, [section, currentFolderId, folders, files, shares, filter, sort]);

  const searchHits = useMemo(() => {
    const q = filter.query.trim().toLowerCase();
    if (!q) return [];
    return files
      .filter((f) => !f.trashedAt && f.name.toLowerCase().includes(q))
      .slice(0, 6);
  }, [files, filter.query]);

  const totalSelected = selectedFileIds.size + selectedFolderIds.size;
  const primarySelectedFile =
    selectedFileIds.size === 1 ? files.find((f) => selectedFileIds.has(f.id)) ?? null : null;
  const primarySelectedFolder =
    selectedFileIds.size === 0 && selectedFolderIds.size === 1
      ? folders.find((f) => selectedFolderIds.has(f.id)) ?? null
      : null;

  const clearSelection = useCallback(() => {
    setSelectedFileIds(new Set());
    setSelectedFolderIds(new Set());
  }, []);

  // ---------------- CRUD Actions ----------------
  const createFolder = useCallback(
    async (name: string) => {
      const parentId = section === 'my-drive' ? currentFolderId : null;
      const siblings = folders.filter((f) => !f.trashedAt && f.parentId === parentId).map((f) => f.name);
      const uniqueName = resolveUniqueName(sanitizeFileName(name), siblings);
      const now = Date.now();
      const folder: DriveFolder = {
        id: generateId(),
        name: uniqueName,
        parentId,
        color: 'blue',
        starred: false,
        trashedAt: null,
        createdAt: now,
        modifiedAt: now,
        updatedClock: now,
        ownerName: 'me',
      };
      await db.folders.put(folder);
      const next = [...folders, folder];
      setFolders(next);
      await logActivity({
        type: 'create_folder',
        itemName: uniqueName,
        itemId: folder.id,
        itemType: 'folder',
        detail: `Created folder “${uniqueName}”`,
      });
      await persistFoldersRemote(next);
      pushToast(`Folder “${uniqueName}” created`);
    },
    [section, currentFolderId, folders, logActivity, persistFoldersRemote, pushToast],
  );

  const createDocument = useCallback(
    async (name: string) => {
      const targetFolderId = section === 'my-drive' ? currentFolderId : null;
      const safeName = name.includes('.') ? sanitizeFileName(name) : `${sanitizeFileName(name)}.md`;
      const siblings = files.filter((f) => !f.trashedAt && f.folderId === targetFolderId).map((f) => f.name);
      const uniqueName = resolveUniqueName(safeName, siblings);
      const mimeType = getMimeType(uniqueName);
      const starter = `# ${uniqueName.replace(/\.[^.]+$/, '')}\n\nStart writing here…\n`;
      const blob = new Blob([starter], { type: mimeType });
      const now = Date.now();
      const file: DriveFile = {
        id: generateId(),
        name: uniqueName,
        folderId: targetFolderId,
        folderPath: buildFolderPath(targetFolderId, folders),
        mimeType,
        sizeBytes: blob.size,
        hidden: false,
        archived: false,
        starred: false,
        encrypted: false,
        trashedAt: null,
        createdAt: now,
        modifiedAt: now,
        lastOpenedAt: now,
        ownerName: 'me',
        parts: [{ partIndex: 0, partOffset: 0, partSize: blob.size }],
        isDemo: mode === 'demo',
      };
      await db.files.put(file);
      await db.blobs.put({ id: file.id, blob, encrypted: false, updatedAt: now });
      setFiles((prev) => [file, ...prev]);
      await logActivity({
        type: 'upload',
        itemName: uniqueName,
        itemId: file.id,
        itemType: 'file',
        detail: `Created document “${uniqueName}”`,
      });
      setPreviewFile(file);
      setPreviewBlob(blob);
      pushToast(`Created “${uniqueName}”`);
    },
    [section, currentFolderId, files, folders, mode, logActivity, pushToast],
  );

  const handleUploadFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const incoming = Array.from(fileList);
      if (!incoming.length) return;
      const targetFolderId = section === 'my-drive' ? currentFolderId : null;
      const targetPath = buildFolderPath(targetFolderId, folders);
      const existingNames = files
        .filter((f) => !f.trashedAt && f.folderId === targetFolderId)
        .map((f) => f.name);

      setTransfersOpen(true);
      setTransfersMinimized(false);
      let succeeded = 0;
      let failed = 0;

      for (const raw of incoming) {
        const transferId = generateId();
        const uniqueName = resolveUniqueName(sanitizeFileName(raw.name), existingNames);
        existingNames.push(uniqueName);
        const now = Date.now();
        const shouldEncrypt = Boolean(encryptUploads && encryptionKey);

        setTransfers((prev) => [
          {
            id: transferId,
            fileName: uniqueName,
            kind: 'upload',
            totalBytes: raw.size,
            transferredBytes: 0,
            status: 'active',
            speedBps: 0,
            targetFolderId,
            startedAt: now,
          },
          ...prev,
        ]);

        try {
          let meta: DriveFile = {
            id: generateId(),
            name: uniqueName,
            folderId: targetFolderId,
            folderPath: targetPath,
            mimeType:
              raw.type && raw.type !== 'application/octet-stream'
                ? raw.type
                : getMimeType(uniqueName),
            sizeBytes: raw.size,
            hidden: false,
            archived: false,
            starred: false,
            encrypted: shouldEncrypt,
            trashedAt: null,
            createdAt: now,
            modifiedAt: raw.lastModified || now,
            lastOpenedAt: now,
            ownerName: 'me',
            parts: [{ partIndex: 0, partOffset: 0, partSize: raw.size }],
            isDemo: mode === 'demo',
          };

          if (mode === 'telegram' && activeChannel) {
            const uploadStart = performance.now();
            meta = await uploadFileToTelegram(
              activeChannel,
              meta,
              raw,
              encryptionKey,
              (transferred, total, partIndex, partCount) => {
                const elapsed = Math.max(0.05, (performance.now() - uploadStart) / 1000);
                setTransfers((prev) =>
                  prev.map((t) =>
                    t.id === transferId
                      ? {
                          ...t,
                          transferredBytes: transferred,
                          totalBytes: total,
                          currentPart: partIndex,
                          totalParts: partCount,
                          speedBps: transferred / elapsed,
                        }
                      : t,
                  ),
                );
              },
            );
            // Cache unencrypted uploads <= 150 MB locally so immediate playback/preview is instant!
            if (!shouldEncrypt && raw.size <= 150 * 1024 * 1024) {
              try {
                const typedBlob = new Blob([raw], { type: meta.mimeType });
                await db.blobs.put({ id: meta.id, blob: typedBlob, encrypted: false, updatedAt: Date.now() });
              } catch {
                // Ignore IndexedDB quota errors
              }
            }
          } else {
            // Smooth visual progress in local IndexedDB sandbox mode
            await new Promise((r) => setTimeout(r, 140));
            setTransfers((prev) =>
              prev.map((t) => (t.id === transferId ? { ...t, transferredBytes: Math.round(raw.size * 0.65) } : t)),
            );
            let storedBlob: Blob = raw;
            if (shouldEncrypt && encryptionKey) {
              const encBytes = await encryptBytesTde1(encryptionKey, new Uint8Array(await raw.arrayBuffer()));
              storedBlob = new Blob([encBytes.slice().buffer as ArrayBuffer], { type: 'application/octet-stream' });
            }
            await db.blobs.put({ id: meta.id, blob: storedBlob, encrypted: shouldEncrypt, updatedAt: Date.now() });
          }

          await db.files.put(meta);
          setFiles((prev) => [meta, ...prev]);
          setTransfers((prev) =>
            prev.map((t) =>
              t.id === transferId
                ? { ...t, status: 'completed', transferredBytes: raw.size, finishedAt: Date.now(), fileId: meta.id }
                : t,
            ),
          );
          await logActivity({
            type: 'upload',
            itemName: uniqueName,
            itemId: meta.id,
            itemType: 'file',
            detail: `Uploaded ${formatBytes(raw.size)}${shouldEncrypt ? ' (AES-256-GCM)' : ''}`,
          });
          succeeded += 1;
        } catch (err) {
          failed += 1;
          setTransfers((prev) =>
            prev.map((t) =>
              t.id === transferId
                ? { ...t, status: 'failed', error: err instanceof Error ? err.message : 'Upload failed' }
                : t,
            ),
          );
        }
      }
      if (failed > 0 && succeeded === 0) {
        pushToast(`Upload failed for ${failed} file${failed === 1 ? '' : 's'}`);
      } else if (failed > 0) {
        pushToast(`Uploaded ${succeeded}, failed ${failed}`);
      } else {
        pushToast(`Uploaded ${succeeded} file${succeeded === 1 ? '' : 's'}`);
      }
    },
    [section, currentFolderId, folders, files, encryptUploads, encryptionKey, mode, activeChannel, logActivity, pushToast],
  );

  const openFilePreview = useCallback(
    async (file: DriveFile) => {
      previewAbortRef.current?.abort();
      unregisterTelegramStream(activeStreamIdRef.current);
      activeStreamIdRef.current = null;
      const controller = new AbortController();
      previewAbortRef.current = controller;

      const updated = { ...file, lastOpenedAt: Date.now() };
      await db.files.put(updated);
      setFiles((prev) => prev.map((f) => (f.id === file.id ? updated : f)));

      setPreviewFile(updated);
      setPreviewBlob(null);
      setPreviewStreamUrl(null);
      setPreviewError(null);
      setPreviewProgress(null);

      // 1. Check local IndexedDB cache first (0 ms playback!)
      const cached = await db.blobs.get(updated.id);
      if (cached) {
        setPreviewLoading(true);
        try {
          const blob = await loadFileBlob(updated);
          if (!controller.signal.aborted) setPreviewBlob(blob);
        } catch (e) {
          if (!controller.signal.aborted) setPreviewError(e instanceof Error ? e.message : String(e));
        } finally {
          if (!controller.signal.aborted) setPreviewLoading(false);
        }
        return;
      }

      // 2. For Telegram video & audio: stream via Service Worker HTTP 206 (ZERO whole-file RAM!)
      const ext = updated.name.split('.').pop()?.toLowerCase() ?? '';
      const isStreamableMedia =
        classifyFile(updated.mimeType, updated.name) === 'video' ||
        classifyFile(updated.mimeType, updated.name) === 'audio' ||
        ['mp4', 'm4v', 'mkv', 'webm', 'mov', 'avi', 'ogv', 'mp3', 'm4a', 'flac', 'wav', 'ogg', 'opus'].includes(ext);

      if (
        mode === 'telegram' &&
        activeChannel &&
        isStreamableMedia &&
        updated.parts.some((p) => p.telegramMessageId) &&
        (!updated.encrypted || Boolean(encryptionKey))
      ) {
        const swReady = await ensureServiceWorkerReady();
        if (swReady && !controller.signal.aborted) {
          const { streamId, streamUrl } = registerTelegramStream(updated, activeChannel, encryptionKey);
          activeStreamIdRef.current = streamId;
          setPreviewStreamUrl(streamUrl);
          setPreviewLoading(false);
          return;
        }
      }

      // 3. Fallback for images, PDFs, text, or browsers without active SW controller
      setPreviewLoading(true);
      try {
        const blob = await loadFileBlob(updated, {
          signal: controller.signal,
          onProgress: (info) => setPreviewProgress(info),
        });
        if (!controller.signal.aborted) {
          setPreviewBlob(blob);
        }
      } catch (e) {
        if ((e as { name?: string })?.name === 'AbortError' || controller.signal.aborted) {
          return;
        }
        const msg = e instanceof Error ? e.message : String(e);
        setPreviewError(msg);
        pushToast(`Could not load file: ${msg}`);
      } finally {
        if (!controller.signal.aborted) {
          setPreviewLoading(false);
        }
      }
    },
    [mode, activeChannel, encryptionKey, loadFileBlob, pushToast],
  );

  const handleSaveText = useCallback(
    async (file: DriveFile, newContent: string) => {
      const blob = new Blob([newContent], { type: file.mimeType || 'text/plain' });
      const now = Date.now();
      const updated: DriveFile = { ...file, sizeBytes: blob.size, modifiedAt: now, lastOpenedAt: now };

      if (file.encrypted && encryptionKey) {
        const enc = await encryptBytesTde1(encryptionKey, new Uint8Array(await blob.arrayBuffer()));
        await db.blobs.put({ id: file.id, blob: new Blob([enc.slice().buffer as ArrayBuffer]), encrypted: true, updatedAt: now });
      } else {
        await db.blobs.put({ id: file.id, blob, encrypted: false, updatedAt: now });
      }
      await db.files.put(updated);
      setFiles((prev) => prev.map((f) => (f.id === file.id ? updated : f)));
      setPreviewFile(updated);
      setPreviewBlob(blob);
      await logActivity({ type: 'edit', itemName: file.name, itemId: file.id, itemType: 'file', detail: `Edited “${file.name}”` });
      pushToast(`Saved “${file.name}”`);
    },
    [encryptionKey, logActivity, pushToast],
  );

  const handleDownload = useCallback(
    async (file: DriveFile) => {
      // Zero-RAM streaming download directly to disk for large Telegram files (> 20 MB)!
      if (
        mode === 'telegram' &&
        activeChannel &&
        file.sizeBytes > 20 * 1024 * 1024 &&
        file.parts.some((p) => p.telegramMessageId) &&
        !(await db.blobs.get(file.id))
      ) {
        const swReady = await ensureServiceWorkerReady();
        if (swReady) {
          const { downloadUrl } = registerTelegramStream(file, activeChannel, encryptionKey);
          const a = document.createElement('a');
          a.href = downloadUrl;
          a.download = file.name;
          document.body.appendChild(a);
          a.click();
          a.remove();
          pushToast(`Streaming download started: “${file.name}”`);
          return;
        }
      }

      const txId = generateId();
      setTransfersOpen(true);
      setTransfersMinimized(false);
      setTransfers((prev) => [
        {
          id: txId,
          fileName: file.name,
          kind: 'download',
          totalBytes: file.sizeBytes,
          transferredBytes: 0,
          status: 'active',
          speedBps: 0,
          fileId: file.id,
          startedAt: Date.now(),
        },
        ...prev,
      ]);

      try {
        const blob = await loadFileBlob(file, {
          onProgress: (info) => {
            setTransfers((prev) =>
              prev.map((t) =>
                t.id === txId
                  ? {
                      ...t,
                      transferredBytes: info.downloadedBytes,
                      totalBytes: info.totalBytes,
                      currentPart: info.partIndex,
                      totalParts: info.partCount,
                      speedBps: info.speedBps,
                    }
                  : t,
              ),
            );
          },
        });
        if (!blob) {
          setTransfers((prev) =>
            prev.map((t) =>
              t.id === txId ? { ...t, status: 'failed', error: 'File unavailable offline' } : t,
            ),
          );
          pushToast('File content unavailable offline.');
          return;
        }
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = file.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
        setTransfers((prev) =>
          prev.map((t) =>
            t.id === txId
              ? { ...t, status: 'completed', transferredBytes: blob.size, totalBytes: blob.size, finishedAt: Date.now() }
              : t,
          ),
        );
        pushToast(`Downloaded “${file.name}”`);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setTransfers((prev) =>
          prev.map((t) => (t.id === txId ? { ...t, status: 'failed', error: msg } : t)),
        );
        pushToast(`Download failed: ${msg}`);
      }
    },
    [mode, activeChannel, encryptionKey, loadFileBlob, pushToast],
  );

  const renameItem = useCallback(
    async (kind: 'file' | 'folder', id: string, newName: string) => {
      const safe = sanitizeFileName(newName);
      const now = Date.now();
      if (kind === 'file') {
        const target = files.find((f) => f.id === id);
        if (!target) return;
        const updated = { ...target, name: safe, modifiedAt: now };
        await db.files.put(updated);
        setFiles((prev) => prev.map((f) => (f.id === id ? updated : f)));
        if (mode === 'telegram' && activeChannel) {
          await updateTelegramManifest(activeChannel, updated, encryptionKey).catch(() => {});
        }
        await logActivity({ type: 'rename', itemName: safe, itemId: id, itemType: 'file', detail: `Renamed “${target.name}” → “${safe}”` });
      } else {
        const target = folders.find((f) => f.id === id);
        if (!target) return;
        const updated = { ...target, name: safe, modifiedAt: now, updatedClock: now };
        await db.folders.put(updated);
        const nextFolders = folders.map((f) => (f.id === id ? updated : f));
        setFolders(nextFolders);
        await persistFoldersRemote(nextFolders);
        await logActivity({ type: 'rename', itemName: safe, itemId: id, itemType: 'folder', detail: `Renamed folder “${target.name}” → “${safe}”` });
      }
      pushToast(`Renamed to “${safe}”`);
    },
    [files, folders, mode, activeChannel, encryptionKey, persistFoldersRemote, logActivity, pushToast],
  );

  const makeCopy = useCallback(
    async (file: DriveFile) => {
      const siblings = files.filter((f) => !f.trashedAt && f.folderId === file.folderId).map((f) => f.name);
      const copyName = resolveUniqueName(`Copy of ${file.name}`, siblings);
      const now = Date.now();
      const copy: DriveFile = {
        ...file,
        id: generateId(),
        name: copyName,
        createdAt: now,
        modifiedAt: now,
        lastOpenedAt: now,
        shareToken: undefined,
        shareUrl: undefined,
      };
      const blobRec = await db.blobs.get(file.id);
      if (blobRec) await db.blobs.put({ ...blobRec, id: copy.id, updatedAt: now });
      await db.files.put(copy);
      setFiles((prev) => [copy, ...prev]);
      pushToast(`Created “${copyName}”`);
    },
    [files, pushToast],
  );

  const toggleStar = useCallback(
    async (kind: 'file' | 'folder', id: string) => {
      const now = Date.now();
      if (kind === 'file') {
        const f = files.find((x) => x.id === id);
        if (!f) return;
        const updated = { ...f, starred: !f.starred, modifiedAt: now };
        await db.files.put(updated);
        setFiles((prev) => prev.map((x) => (x.id === id ? updated : x)));
        if (previewFile?.id === id) setPreviewFile(updated);
        if (mode === 'telegram' && activeChannel) {
          await updateTelegramManifest(activeChannel, updated, encryptionKey).catch(() => {});
        }
        await logActivity({
          type: updated.starred ? 'star' : 'unstar',
          itemName: f.name,
          itemId: id,
          itemType: 'file',
          detail: updated.starred ? `Starred “${f.name}”` : `Removed star from “${f.name}”`,
        });
      } else {
        const f = folders.find((x) => x.id === id);
        if (!f) return;
        const updated = { ...f, starred: !f.starred, modifiedAt: now, updatedClock: now };
        await db.folders.put(updated);
        const next = folders.map((x) => (x.id === id ? updated : x));
        setFolders(next);
        await persistFoldersRemote(next);
      }
    },
    [files, folders, previewFile, mode, activeChannel, encryptionKey, persistFoldersRemote, logActivity],
  );

  const setFolderColor = useCallback(
    async (folderId: string, color: FolderColor) => {
      const target = folders.find((f) => f.id === folderId);
      if (!target) return;
      const now = Date.now();
      const updated = { ...target, color, modifiedAt: now, updatedClock: now };
      await db.folders.put(updated);
      const next = folders.map((f) => (f.id === folderId ? updated : f));
      setFolders(next);
      await persistFoldersRemote(next);
    },
    [folders, persistFoldersRemote],
  );

  const moveItems = useCallback(
    async (fileIds: string[], folderIds: string[], targetFolderId: string | null) => {
      const now = Date.now();
      const targetPath = buildFolderPath(targetFolderId, folders);

      if (fileIds.length) {
        const updatedFiles = files.map((f) =>
          fileIds.includes(f.id) ? { ...f, folderId: targetFolderId, folderPath: targetPath, modifiedAt: now } : f,
        );
        const changed = updatedFiles.filter((f) => fileIds.includes(f.id));
        await db.files.bulkPut(changed);
        setFiles(updatedFiles);
        if (mode === 'telegram' && activeChannel) {
          for (const f of changed) {
            await updateTelegramManifest(activeChannel, f, encryptionKey).catch(() => {});
          }
        }
      }

      if (folderIds.length) {
        const safeIds = folderIds.filter((fid) => !wouldCreateFolderCycle(fid, targetFolderId, folders));
        if (safeIds.length) {
          const nextFolders = folders.map((f) =>
            safeIds.includes(f.id) ? { ...f, parentId: targetFolderId, modifiedAt: now, updatedClock: now } : f,
          );
          await db.folders.bulkPut(nextFolders.filter((f) => safeIds.includes(f.id)));
          setFolders(nextFolders);
          await persistFoldersRemote(nextFolders);
        }
      }

      clearSelection();
      pushToast(`Moved ${fileIds.length + folderIds.length} item(s)`);
    },
    [files, folders, mode, activeChannel, encryptionKey, persistFoldersRemote, clearSelection, pushToast],
  );

  const trashItems = useCallback(
    async (fileIds: string[], folderIds: string[]) => {
      const now = Date.now();
      if (fileIds.length) {
        const changed = files.filter((f) => fileIds.includes(f.id)).map((f) => ({ ...f, trashedAt: now, modifiedAt: now }));
        await db.files.bulkPut(changed);
        setFiles((prev) => prev.map((f) => changed.find((c) => c.id === f.id) ?? f));
        if (mode === 'telegram' && activeChannel) {
          for (const f of changed) await updateTelegramManifest(activeChannel, f, encryptionKey).catch(() => {});
        }
      }
      if (folderIds.length) {
        const nextFolders = folders.map((f) =>
          folderIds.includes(f.id) ? { ...f, trashedAt: now, modifiedAt: now, updatedClock: now } : f,
        );
        await db.folders.bulkPut(nextFolders.filter((f) => folderIds.includes(f.id)));
        setFolders(nextFolders);
        await persistFoldersRemote(nextFolders);
      }
      await logActivity({
        type: 'trash',
        itemName: `${fileIds.length + folderIds.length} item(s)`,
        itemType: 'file',
        detail: `Moved ${fileIds.length + folderIds.length} item(s) to Trash`,
      });
      clearSelection();
      pushToast('Moved to Trash (recoverable for 30 days)');
    },
    [files, folders, mode, activeChannel, encryptionKey, persistFoldersRemote, logActivity, clearSelection, pushToast],
  );

  const restoreItems = useCallback(
    async (fileIds: string[], folderIds: string[]) => {
      const now = Date.now();
      if (fileIds.length) {
        const changed = files.filter((f) => fileIds.includes(f.id)).map((f) => ({ ...f, trashedAt: null, modifiedAt: now }));
        await db.files.bulkPut(changed);
        setFiles((prev) => prev.map((f) => changed.find((c) => c.id === f.id) ?? f));
        if (mode === 'telegram' && activeChannel) {
          for (const f of changed) await updateTelegramManifest(activeChannel, f, encryptionKey).catch(() => {});
        }
      }
      if (folderIds.length) {
        const nextFolders = folders.map((f) =>
          folderIds.includes(f.id) ? { ...f, trashedAt: null, modifiedAt: now, updatedClock: now } : f,
        );
        await db.folders.bulkPut(nextFolders.filter((f) => folderIds.includes(f.id)));
        setFolders(nextFolders);
        await persistFoldersRemote(nextFolders);
      }
      clearSelection();
      pushToast('Restored from Trash');
    },
    [files, folders, mode, activeChannel, encryptionKey, persistFoldersRemote, clearSelection, pushToast],
  );

  const deleteForever = useCallback(
    async (fileIds: string[], folderIds: string[]) => {
      if (mode === 'telegram' && activeChannel) {
        for (const id of fileIds) {
          const f = files.find((x) => x.id === id);
          if (f) await deleteTelegramFileMessages(activeChannel, f).catch(() => {});
        }
      }
      if (fileIds.length) {
        await db.files.bulkDelete(fileIds);
        await db.blobs.bulkDelete(fileIds);
        setFiles((prev) => prev.filter((f) => !fileIds.includes(f.id)));
      }
      if (folderIds.length) {
        const now = Date.now();
        await db.folders.bulkDelete(folderIds);
        await db.deletedFolders.bulkPut(folderIds.map((id) => ({ id, at: now })));
        const next = folders.filter((f) => !folderIds.includes(f.id));
        setFolders(next);
        await persistFoldersRemote(next);
      }
      clearSelection();
      pushToast('Deleted permanently');
    },
    [files, folders, mode, activeChannel, persistFoldersRemote, clearSelection, pushToast],
  );

  const emptyTrash = useCallback(async () => {
    const fIds = files.filter((f) => f.trashedAt).map((f) => f.id);
    const fldIds = folders.filter((f) => f.trashedAt).map((f) => f.id);
    if (!fIds.length && !fldIds.length) return;
    await deleteForever(fIds, fldIds);
    pushToast('Trash emptied');
  }, [files, folders, deleteForever, pushToast]);

  const handleCreateShare = useCallback(
    async (
      file: DriveFile,
      opts: { password: string; expiresInDays: number; maxDownloads: string; note: string },
    ): Promise<ShareRecord> => {
      const expiresAt =
        opts.expiresInDays > 0 ? new Date(Date.now() + opts.expiresInDays * 86_400_000).toISOString() : null;
      const maxDownloads = opts.maxDownloads ? Math.max(1, Number(opts.maxDownloads)) : null;

      let record: ShareRecord;
      if (workerUrl && ownerToken) {
        const res = await fetch(`${workerUrl}/api/shares`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Owner-Token': ownerToken },
          body: JSON.stringify({
            fileId: file.id,
            fileName: file.name,
            mimeType: file.mimeType,
            sizeBytes: file.sizeBytes,
            tgChatId: file.telegramChannelId ?? null,
            tgMessageId: file.telegramMessageId ?? null,
            encrypted: file.encrypted,
            password: opts.password || null,
            expiresAt,
            maxDownloads,
            note: opts.note || null,
          }),
        });
        if (!res.ok) throw new Error('Failed to create share link on Cloudflare Worker.');
        record = (await res.json()) as ShareRecord;
      } else {
        const token = generateId().slice(0, 12);
        record = {
          token,
          fileId: file.id,
          fileName: file.name,
          mimeType: file.mimeType,
          sizeBytes: file.sizeBytes,
          url: `${window.location.origin}/?share=${token}`,
          hasPassword: Boolean(opts.password),
          expiresAt,
          maxDownloads,
          downloadCount: 0,
          createdAt: new Date().toISOString(),
          note: opts.note || undefined,
        };
      }

      await db.shares.put(record);
      const updated = { ...file, shareToken: record.token, shareUrl: record.url };
      await db.files.put(updated);
      setShares((prev) => [record, ...prev]);
      setFiles((prev) => prev.map((f) => (f.id === file.id ? updated : f)));
      await logActivity({ type: 'share', itemName: file.name, itemId: file.id, itemType: 'file', detail: `Created share link for “${file.name}”` });
      return record;
    },
    [workerUrl, ownerToken, logActivity],
  );

  const handleRevokeShare = useCallback(
    async (token: string) => {
      if (workerUrl && ownerToken) {
        await fetch(`${workerUrl}/api/shares/${encodeURIComponent(token)}`, {
          method: 'DELETE',
          headers: { 'X-Owner-Token': ownerToken },
        }).catch(() => {});
      }
      const existing = shares.find((s) => s.token === token);
      await db.shares.delete(token);
      setShares((prev) => prev.filter((s) => s.token !== token));
      if (existing) {
        const f = files.find((x) => x.id === existing.fileId);
        if (f) {
          const updated = { ...f, shareToken: undefined, shareUrl: undefined };
          await db.files.put(updated);
          setFiles((prev) => prev.map((x) => (x.id === f.id ? updated : x)));
        }
      }
      pushToast('Share link revoked');
    },
    [workerUrl, ownerToken, shares, files, pushToast],
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
      if (modal || previewFile || typing) return;

      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === '?' || (e.shiftKey && e.key === '/')) {
        setModal({ type: 'shortcuts' });
      } else if (e.shiftKey && (e.key === 'N' || e.key === 'n')) {
        e.preventDefault();
        setModal({ type: 'new-folder' });
      } else if (e.key === 'u' || e.key === 'U') {
        fileInputRef.current?.click();
      } else if (e.key === 'v' || e.key === 'V') {
        setViewMode((prev) => {
          const next = prev === 'list' ? 'grid' : 'list';
          setSetting('view_mode', next);
          return next;
        });
      } else if (e.key === 'i' || e.key === 'I') {
        setDetailsOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        clearSelection();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setSelectedFolderIds(new Set(visibleFolders.map((f) => f.id)));
        setSelectedFileIds(new Set(visibleFiles.map((f) => f.id)));
      } else if (e.key === 'Delete' && totalSelected > 0) {
        if (section === 'trash') {
          deleteForever(Array.from(selectedFileIds), Array.from(selectedFolderIds));
        } else {
          trashItems(Array.from(selectedFileIds), Array.from(selectedFolderIds));
        }
      } else if (e.key === 'F2' && totalSelected === 1) {
        e.preventDefault();
        if (primarySelectedFile) {
          setModal({ type: 'rename', kind: 'file', id: primarySelectedFile.id, name: primarySelectedFile.name });
        } else if (primarySelectedFolder) {
          setModal({ type: 'rename', kind: 'folder', id: primarySelectedFolder.id, name: primarySelectedFolder.name });
        }
      } else if ((e.key === 's' || e.key === 'S') && !e.ctrlKey && !e.metaKey && totalSelected === 1) {
        if (primarySelectedFile) toggleStar('file', primarySelectedFile.id);
        else if (primarySelectedFolder) toggleStar('folder', primarySelectedFolder.id);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'x' && totalSelected > 0) {
        e.preventDefault();
        setClipboard({
          mode: 'cut',
          fileIds: Array.from(selectedFileIds),
          folderIds: Array.from(selectedFolderIds),
        });
        pushToast(`Cut ${totalSelected} item(s) — navigate & press Ctrl+V to move`);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && selectedFileIds.size === 1) {
        e.preventDefault();
        setClipboard({ mode: 'copy', fileIds: Array.from(selectedFileIds), folderIds: [] });
        pushToast('Copied file — press Ctrl+V to duplicate');
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v' && clipboard) {
        e.preventDefault();
        const targetFolder = section === 'my-drive' ? currentFolderId : null;
        if (clipboard.mode === 'cut') {
          moveItems(clipboard.fileIds, clipboard.folderIds, targetFolder);
          setClipboard(null);
        } else if (clipboard.fileIds.length) {
          for (const fid of clipboard.fileIds) {
            const f = files.find((x) => x.id === fid);
            if (f) makeCopy(f);
          }
        }
      } else if (e.key === 'Enter' && totalSelected === 1) {
        if (primarySelectedFile) openFilePreview(primarySelectedFile);
        else if (primarySelectedFolder) {
          setSection('my-drive');
          setCurrentFolderId(primarySelectedFolder.id);
          clearSelection();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    modal,
    previewFile,
    visibleFolders,
    visibleFiles,
    totalSelected,
    section,
    selectedFileIds,
    selectedFolderIds,
    primarySelectedFile,
    primarySelectedFolder,
    clipboard,
    currentFolderId,
    files,
    toggleStar,
    moveItems,
    makeCopy,
    pushToast,
    clearSelection,
    deleteForever,
    trashItems,
    openFilePreview,
  ]);

  const toggleSort = (field: SortField) => {
    setSort((prev) =>
      prev.field === field
        ? { field, direction: prev.direction === 'asc' ? 'desc' : 'asc' }
        : { field, direction: field === 'name' ? 'asc' : 'desc' },
    );
  };

  const handleSelectRow = (kind: 'file' | 'folder', id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const multi = e.ctrlKey || e.metaKey || e.shiftKey;
    if (kind === 'file') {
      setSelectedFileIds((prev) => {
        const next = multi ? new Set(prev) : new Set<string>();
        if (multi && next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
      if (!multi) setSelectedFolderIds(new Set());
    } else {
      setSelectedFolderIds((prev) => {
        const next = multi ? new Set(prev) : new Set<string>();
        if (multi && next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
      if (!multi) setSelectedFileIds(new Set());
    }
  };

  const handleContext = (kind: 'file' | 'folder', id: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (kind === 'file' && !selectedFileIds.has(id)) {
      setSelectedFileIds(new Set([id]));
      setSelectedFolderIds(new Set());
    } else if (kind === 'folder' && !selectedFolderIds.has(id)) {
      setSelectedFolderIds(new Set([id]));
      setSelectedFileIds(new Set());
    }
    const x = Math.min(window.innerWidth - 245, e.clientX);
    const y = Math.min(window.innerHeight - 360, e.clientY);
    setContextMenu({ x, y, kind, id });
  };

  // Drag & Drop (OS files)
  const onDragEnter = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setOsDragOver(true);
  };
  const onDragLeave = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setOsDragOver(false);
  };
  const onDropMain = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    dragDepthRef.current = 0;
    setOsDragOver(false);
    if (e.dataTransfer.files?.length) {
      handleUploadFiles(e.dataTransfer.files);
    }
  };

  const activeUsedBytes = useMemo(
    () => files.filter((f) => !f.trashedAt).reduce((acc, f) => acc + f.sizeBytes, 0),
    [files],
  );

  const previewIndex = previewFile ? visibleFiles.findIndex((f) => f.id === previewFile.id) : -1;
  const ctxFile = contextMenu?.kind === 'file' ? files.find((f) => f.id === contextMenu.id) : null;
  const ctxFolder = contextMenu?.kind === 'folder' ? folders.find((f) => f.id === contextMenu.id) : null;

  const isDarkEffective =
    themeMode === 'dark' ||
    (themeMode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);

  const rootFolders = folders.filter((f) => !f.trashedAt && f.parentId === null);

  if (!ready) {
    return (
      <div className="gd-app" style={{ display: 'grid', placeItems: 'center' }}>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
          <GramDriveLogo size={48} />
          <div style={{ fontSize: 15, color: 'var(--md-on-surface-muted)' }}>Loading GramDrive…</div>
        </div>
      </div>
    );
  }

  return (
    <div className="gd-app">
      {/* Hidden File Inputs */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files?.length) handleUploadFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        hidden
        webkitdirectory=""
        onChange={(e) => {
          if (e.target.files?.length) handleUploadFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {/* ================= TOP APP BAR ================= */}
      <header className="gd-header">
        <button
          className="gd-icon-btn gd-mobile-menu-btn"
          onClick={() => setMobileNavOpen(true)}
          aria-label="Open navigation menu"
        >
          <Menu size={22} />
        </button>

        <div
          className="gd-brand"
          onClick={() => {
            setSection('home');
            setCurrentFolderId(null);
            clearSelection();
          }}
        >
          <GramDriveLogo size={34} />
          <span className="gd-brand-title">GramDrive</span>
        </div>

        {/* Search Pill */}
        <div className="gd-search-wrap" onClick={(e) => e.stopPropagation()}>
          <div className="gd-search-box">
            <button
              className="gd-icon-btn sm"
              onClick={() => searchInputRef.current?.focus()}
              aria-label="Search"
            >
              <Search size={19} />
            </button>
            <input
              ref={searchInputRef}
              className="gd-search-input"
              placeholder="Search in Drive"
              value={filter.query}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setTimeout(() => setSearchFocused(false), 180)}
              onChange={(e) => setFilter((prev) => ({ ...prev, query: e.target.value }))}
            />
            {filter.query && (
              <button
                className="gd-icon-btn sm"
                onClick={() => setFilter((prev) => ({ ...prev, query: '' }))}
                aria-label="Clear search"
              >
                <X size={17} />
              </button>
            )}
            <button
              className="gd-icon-btn sm"
              title="Filter options"
              onClick={() => setOpenChip(openChip === 'type' ? null : 'type')}
              aria-label="Search filters"
            >
              <SlidersHorizontal size={18} />
            </button>
          </div>

          {searchFocused && searchHits.length > 0 && (
            <div className="gd-search-dropdown">
              {searchHits.map((hit) => (
                <button
                  key={hit.id}
                  className="gd-search-hit"
                  onMouseDown={() => openFilePreview(hit)}
                >
                  <FileTypeGlyph mimeType={hit.mimeType} fileName={hit.name} size={18} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {hit.name}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--md-on-surface-muted)' }}>
                      {hit.folderPath || 'My Drive'} · {formatRelativeDate(hit.modifiedAt)}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right Header Controls */}
        <div className="gd-header-actions">
          <button
            className="gd-status-pill"
            onClick={() => setModal({ type: 'settings', tab: 'telegram' })}
            title="Storage backend settings"
          >
            <span className={`gd-status-dot ${mode === 'telegram' ? 'online' : 'demo'}`} />
            {mode === 'telegram' ? activeChannel?.title || 'Connected' : 'Connect Telegram'}
          </button>

          {mode === 'telegram' && (
            <button
              className="gd-icon-btn"
              onClick={() => syncTelegram()}
              title="Sync with Telegram channel"
              disabled={syncing}
            >
              <RefreshCw size={19} style={syncing ? { animation: 'spin 1s linear infinite' } : undefined} />
            </button>
          )}

          <button
            className="gd-icon-btn gd-header-settings-btn"
            onClick={() => setModal({ type: 'settings', tab: 'telegram' })}
            title="Settings"
            aria-label="Settings"
          >
            <Settings size={20} />
          </button>

          <button
            className="gd-avatar"
            onClick={() => setModal({ type: 'settings', tab: 'telegram' })}
            title={`${userName} (${userHandle})`}
          >
            {userName.slice(0, 1).toUpperCase()}
          </button>
        </div>
      </header>

      {/* ================= BODY ================= */}
      <div className="gd-body">
        {/* Left Navigation Drawer */}
        <aside className="gd-sidebar" aria-label="Primary navigation">
          <div className="gd-new-wrap" onClick={(e) => e.stopPropagation()}>
            <button
              className="gd-fab-new"
              onClick={() => setNewMenuOpen((v) => !v)}
              aria-expanded={newMenuOpen}
            >
              <Plus size={22} />
              <span>New</span>
            </button>
            {newMenuOpen && (
              <div className="gd-menu dropdown">
                <button
                  className="gd-menu-item"
                  onClick={() => {
                    setNewMenuOpen(false);
                    setModal({ type: 'new-folder' });
                  }}
                >
                  <FolderPlus size={18} /> New folder
                  <span className="gd-menu-shortcut">Shift+N</span>
                </button>
                <div className="gd-menu-sep" />
                <button
                  className="gd-menu-item"
                  onClick={() => {
                    setNewMenuOpen(false);
                    fileInputRef.current?.click();
                  }}
                >
                  <Upload size={18} /> File upload
                  <span className="gd-menu-shortcut">U</span>
                </button>
                <button
                  className="gd-menu-item"
                  onClick={() => {
                    setNewMenuOpen(false);
                    folderInputRef.current?.click();
                  }}
                >
                  <FolderInput size={18} /> Folder upload
                </button>
                <div className="gd-menu-sep" />
                <button
                  className="gd-menu-item"
                  onClick={() => {
                    setNewMenuOpen(false);
                    setModal({ type: 'new-doc' });
                  }}
                >
                  <FilePlus size={18} color="#1A73E8" /> New Markdown Doc
                </button>
              </div>
            )}
          </div>

          <nav className="gd-nav-list">
            <button
              className={`gd-nav-item ${section === 'home' ? 'active' : ''}`}
              onClick={() => {
                setSection('home');
                setCurrentFolderId(null);
                clearSelection();
              }}
            >
              <Home size={19} />
              <span className="gd-nav-item-label">Home</span>
            </button>

            <button
              className={`gd-nav-item ${section === 'my-drive' && currentFolderId === null ? 'active' : ''} ${
                dropTargetFolderId === '__root__' ? 'drop-target' : ''
              }`}
              onClick={() => {
                setSection('my-drive');
                setCurrentFolderId(null);
                clearSelection();
              }}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes('application/x-gramdrive')) {
                  e.preventDefault();
                  setDropTargetFolderId('__root__');
                }
              }}
              onDragLeave={() => setDropTargetFolderId(null)}
              onDrop={(e) => {
                setDropTargetFolderId(null);
                const payload = e.dataTransfer.getData('application/x-gramdrive');
                if (payload) {
                  const { fileIds, folderIds } = JSON.parse(payload) as { fileIds: string[]; folderIds: string[] };
                  moveItems(fileIds, folderIds, null);
                }
              }}
            >
              <span
                onClick={(e) => {
                  e.stopPropagation();
                  setDriveTreeExpanded((v) => !v);
                }}
                style={{ display: 'inline-flex', marginLeft: -6 }}
              >
                {driveTreeExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </span>
              <HardDrive size={18} />
              <span className="gd-nav-item-label">My Drive</span>
            </button>

            {driveTreeExpanded &&
              rootFolders.slice(0, 8).map((fld) => (
                <button
                  key={fld.id}
                  className={`gd-nav-item gd-nav-subitem ${
                    section === 'my-drive' && currentFolderId === fld.id ? 'active' : ''
                  } ${dropTargetFolderId === fld.id ? 'drop-target' : ''}`}
                  onClick={() => {
                    setSection('my-drive');
                    setCurrentFolderId(fld.id);
                    clearSelection();
                  }}
                  onDragOver={(e) => {
                    if (e.dataTransfer.types.includes('application/x-gramdrive')) {
                      e.preventDefault();
                      setDropTargetFolderId(fld.id);
                    }
                  }}
                  onDragLeave={() => setDropTargetFolderId(null)}
                  onDrop={(e) => {
                    setDropTargetFolderId(null);
                    const payload = e.dataTransfer.getData('application/x-gramdrive');
                    if (payload) {
                      const { fileIds, folderIds } = JSON.parse(payload) as { fileIds: string[]; folderIds: string[] };
                      moveItems(fileIds, folderIds, fld.id);
                    }
                  }}
                >
                  <FolderGlyph color={fld.color} size={16} />
                  <span className="gd-nav-item-label">{fld.name}</span>
                </button>
              ))}

            <div className="gd-nav-divider" />

            <button
              className={`gd-nav-item ${section === 'shared' ? 'active' : ''}`}
              onClick={() => { setSection('shared'); clearSelection(); }}
            >
              <Users size={18} />
              <span className="gd-nav-item-label">Shared links</span>
              {shares.length > 0 && <span className="gd-nav-badge">{shares.length}</span>}
            </button>
            <button
              className={`gd-nav-item ${section === 'recent' ? 'active' : ''}`}
              onClick={() => { setSection('recent'); clearSelection(); }}
            >
              <Clock size={18} />
              <span className="gd-nav-item-label">Recent</span>
            </button>
            <button
              className={`gd-nav-item ${section === 'starred' ? 'active' : ''}`}
              onClick={() => { setSection('starred'); clearSelection(); }}
            >
              <Star size={18} />
              <span className="gd-nav-item-label">Starred</span>
            </button>
            <button
              className={`gd-nav-item ${section === 'encrypted' ? 'active' : ''}`}
              onClick={() => { setSection('encrypted'); clearSelection(); }}
            >
              <Lock size={18} />
              <span className="gd-nav-item-label">Encrypted Vault</span>
            </button>

            <div className="gd-nav-divider" />

            <button
              className={`gd-nav-item ${section === 'trash' ? 'active' : ''}`}
              onClick={() => { setSection('trash'); clearSelection(); }}
            >
              <Trash2 size={18} />
              <span className="gd-nav-item-label">Trash</span>
            </button>
            <button
              className={`gd-nav-item ${section === 'storage' ? 'active' : ''}`}
              onClick={() => { setSection('storage'); clearSelection(); }}
            >
              <Cloud size={18} />
              <span className="gd-nav-item-label">Storage</span>
            </button>
          </nav>

          <div className="gd-storage-widget">
            <div className="gd-storage-bar">
              <div
                className="gd-storage-bar-fill"
                style={{ width: `${Math.min(100, Math.max(4, (activeUsedBytes / (15 * 1024 * 1024 * 1024)) * 100))}%` }}
              />
            </div>
            <div className="gd-storage-caption">
              {formatBytes(activeUsedBytes)} stored · <strong>∞ Telegram</strong>
            </div>
            <button
              className="gd-tg-chip"
              onClick={() => setModal({ type: 'settings', tab: 'telegram' })}
            >
              <Cloud size={15} />
              {mode === 'telegram' ? 'Telegram Connected' : 'Connect Telegram'}
            </button>
          </div>
        </aside>

        {/* ================= MAIN CONTENT SURFACE ================= */}
        <main
          className="gd-main"
          onClick={() => clearSelection()}
          onDragEnter={onDragEnter}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('Files')) e.preventDefault();
          }}
          onDragLeave={onDragLeave}
          onDrop={onDropMain}
        >
          {osDragOver && (
            <div className="gd-drop-overlay">
              <Upload size={44} />
              <div style={{ fontSize: 20, fontWeight: 600 }}>Drop files to upload to GramDrive</div>
              <div style={{ fontSize: 13 }}>
                {mode === 'telegram'
                  ? `Uploading to Telegram channel “${activeChannel?.title || 'TeleDrive'}”`
                  : 'Saving locally — connect Telegram anytime to sync to the cloud'}
              </div>
            </div>
          )}

          {/* Toolbar */}
          <div className="gd-toolbar">
            <div className="gd-breadcrumbs">
              {section === 'my-drive' ? (
                <>
                  <button
                    className={`gd-crumb ${currentFolderId === null ? 'current' : ''}`}
                    onClick={() => { setCurrentFolderId(null); clearSelection(); }}
                  >
                    My Drive
                  </button>
                  {breadcrumbPath.map((fld, idx) => (
                    <React.Fragment key={fld.id}>
                      <ChevronRight size={18} color="var(--md-on-surface-muted)" />
                      <button
                        className={`gd-crumb ${idx === breadcrumbPath.length - 1 ? 'current' : ''}`}
                        onClick={() => { setCurrentFolderId(fld.id); clearSelection(); }}
                      >
                        {fld.name}
                      </button>
                    </React.Fragment>
                  ))}
                </>
              ) : (
                <span className="gd-crumb current">
                  {section === 'home' ? 'Welcome to GramDrive' : SECTION_LABELS[section]}
                </span>
              )}
            </div>

            <div className="gd-toolbar-right">
              {section !== 'storage' && (
                <div className="gd-segmented" role="group" aria-label="View layout">
                  <button
                    className={`gd-seg-btn ${viewMode === 'list' ? 'active' : ''}`}
                    onClick={() => { setViewMode('list'); setSetting('view_mode', 'list'); }}
                    title="List layout (V)"
                  >
                    <List size={17} />
                  </button>
                  <button
                    className={`gd-seg-btn ${viewMode === 'grid' ? 'active' : ''}`}
                    onClick={() => { setViewMode('grid'); setSetting('view_mode', 'grid'); }}
                    title="Grid layout (V)"
                  >
                    <LayoutGrid size={17} />
                  </button>
                </div>
              )}
              <button
                className={`gd-icon-btn ${detailsOpen ? 'active' : ''}`}
                onClick={() => setDetailsOpen((v) => !v)}
                title="View details (I)"
              >
                <Info size={20} />
              </button>
            </div>
          </div>

          {/* Subbar: Filter Chips OR Selection Action Bar */}
          {section !== 'storage' && (
            <div className="gd-subbar" onClick={(e) => e.stopPropagation()}>
              {totalSelected > 0 ? (
                <div className="gd-selection-bar">
                  <button className="gd-icon-btn sm" onClick={clearSelection} title="Clear selection">
                    <X size={17} />
                  </button>
                  <span className="gd-selection-count">{totalSelected} selected</span>

                  {section === 'trash' ? (
                    <>
                      <button
                        className="gd-icon-btn sm"
                        title="Restore"
                        onClick={() => restoreItems(Array.from(selectedFileIds), Array.from(selectedFolderIds))}
                      >
                        <RotateCcw size={17} />
                      </button>
                      <button
                        className="gd-icon-btn sm"
                        title="Delete forever"
                        onClick={() => deleteForever(Array.from(selectedFileIds), Array.from(selectedFolderIds))}
                      >
                        <Trash2 size={17} color="var(--md-error)" />
                      </button>
                    </>
                  ) : (
                    <>
                      {primarySelectedFile && (
                        <>
                          <button
                            className="gd-icon-btn sm"
                            title="Share"
                            onClick={() => setModal({ type: 'share', file: primarySelectedFile })}
                          >
                            <Share2 size={17} />
                          </button>
                          <button
                            className="gd-icon-btn sm"
                            title="Download"
                            onClick={() => handleDownload(primarySelectedFile)}
                          >
                            <Download size={17} />
                          </button>
                        </>
                      )}
                      <button
                        className="gd-icon-btn sm"
                        title="Move"
                        onClick={() =>
                          setModal({
                            type: 'move',
                            fileIds: Array.from(selectedFileIds),
                            folderIds: Array.from(selectedFolderIds),
                            label: `${totalSelected} item${totalSelected > 1 ? 's' : ''}`,
                          })
                        }
                      >
                        <FolderInput size={17} />
                      </button>
                      {totalSelected === 1 && (
                        <button
                          className="gd-icon-btn sm"
                          title="Rename"
                          onClick={() => {
                            if (primarySelectedFile) {
                              setModal({ type: 'rename', kind: 'file', id: primarySelectedFile.id, name: primarySelectedFile.name });
                            } else if (primarySelectedFolder) {
                              setModal({ type: 'rename', kind: 'folder', id: primarySelectedFolder.id, name: primarySelectedFolder.name });
                            }
                          }}
                        >
                          <Edit3 size={17} />
                        </button>
                      )}
                      <button
                        className="gd-icon-btn sm"
                        title="Move to trash"
                        onClick={() => trashItems(Array.from(selectedFileIds), Array.from(selectedFolderIds))}
                      >
                        <Trash2 size={17} />
                      </button>
                    </>
                  )}
                </div>
              ) : (
                <>
                  {/* Type Chip */}
                  <div style={{ position: 'relative' }}>
                    <button
                      className={`gd-chip ${filter.type !== 'all' ? 'active' : ''}`}
                      onClick={() => setOpenChip(openChip === 'type' ? null : 'type')}
                    >
                      {filter.type === 'all'
                        ? 'Type'
                        : FILE_TYPE_FILTERS.find((t) => t.id === filter.type)?.label}
                      <ChevronDown size={14} />
                    </button>
                    {openChip === 'type' && (
                      <div className="gd-menu dropdown">
                        {FILE_TYPE_FILTERS.map((t) => (
                          <button
                            key={t.id}
                            className="gd-menu-item"
                            onClick={() => {
                              setFilter((p) => ({ ...p, type: t.id }));
                              setOpenChip(null);
                            }}
                          >
                            {t.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Modified Chip */}
                  <div style={{ position: 'relative' }}>
                    <button
                      className={`gd-chip ${filter.modified !== 'all' ? 'active' : ''}`}
                      onClick={() => setOpenChip(openChip === 'modified' ? null : 'modified')}
                    >
                      {filter.modified === 'all'
                        ? 'Modified'
                        : MODIFIED_FILTERS.find((m) => m.id === filter.modified)?.label}
                      <ChevronDown size={14} />
                    </button>
                    {openChip === 'modified' && (
                      <div className="gd-menu dropdown">
                        {MODIFIED_FILTERS.map((m) => (
                          <button
                            key={m.id}
                            className="gd-menu-item"
                            onClick={() => {
                              setFilter((p) => ({ ...p, modified: m.id }));
                              setOpenChip(null);
                            }}
                          >
                            {m.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Encryption Chip */}
                  <div style={{ position: 'relative' }}>
                    <button
                      className={`gd-chip ${filter.encryption !== 'all' ? 'active' : ''}`}
                      onClick={() => setOpenChip(openChip === 'encryption' ? null : 'encryption')}
                    >
                      {filter.encryption === 'all'
                        ? 'Encryption'
                        : filter.encryption === 'encrypted'
                          ? 'Encrypted'
                          : 'Unencrypted'}
                      <ChevronDown size={14} />
                    </button>
                    {openChip === 'encryption' && (
                      <div className="gd-menu dropdown">
                        <button className="gd-menu-item" onClick={() => { setFilter((p) => ({ ...p, encryption: 'all' })); setOpenChip(null); }}>
                          All files
                        </button>
                        <button className="gd-menu-item" onClick={() => { setFilter((p) => ({ ...p, encryption: 'encrypted' })); setOpenChip(null); }}>
                          <Lock size={15} /> Encrypted (TDE1)
                        </button>
                        <button className="gd-menu-item" onClick={() => { setFilter((p) => ({ ...p, encryption: 'plain' })); setOpenChip(null); }}>
                          Unencrypted
                        </button>
                      </div>
                    )}
                  </div>

                  {(filter.type !== 'all' || filter.modified !== 'all' || filter.encryption !== 'all' || filter.query) && (
                    <button
                      className="md-btn md-btn-text md-btn-sm"
                      onClick={() => setFilter({ type: 'all', modified: 'all', encryption: 'all', query: '' })}
                    >
                      Clear filters
                    </button>
                  )}
                </>
              )}
            </div>
          )}

          {/* Contextual Banners */}
          {section === 'trash' && (
            <div className="gd-banner warn">
              <span>Items in Trash are deleted permanently after 30 days.</span>
              <button
                className="md-btn md-btn-text md-btn-sm"
                onClick={emptyTrash}
                disabled={visibleFiles.length === 0 && visibleFolders.length === 0}
              >
                Empty trash
              </button>
            </div>
          )}
          {section === 'encrypted' && (
            <div className="gd-banner info">
              <span>
                <Lock size={14} style={{ verticalAlign: -2, marginRight: 6 }} />
                Zero-knowledge AES-256-GCM vault compatible with TeleDrive &amp; Teldra.
              </span>
              <button
                className="md-btn md-btn-text md-btn-sm"
                onClick={() => setModal({ type: 'settings', tab: 'encryption' })}
              >
                Manage keys
              </button>
            </div>
          )}

          {/* Scrollable Body */}
          <div className="gd-content">
            {section === 'storage' ? (
              <StorageView
                files={files}
                mode={mode}
                channelTitle={activeChannel?.title}
                onOpenSettings={() => setModal({ type: 'settings', tab: 'telegram' })}
                onEmptyTrash={emptyTrash}
                onClearLocalCache={async () => {
                  const demoIds = new Set(files.filter((f) => f.isDemo).map((f) => f.id));
                  const keys = await db.blobs.toCollection().primaryKeys();
                  const removable = keys.filter((k) => !demoIds.has(k));
                  if (removable.length) await db.blobs.bulkDelete(removable);
                  pushToast(`Cleared ${removable.length} cached blob(s)`);
                }}
              />
            ) : visibleFolders.length === 0 && visibleFiles.length === 0 ? (
              <div className="gd-empty">
                <div className="gd-empty-circle">
                  {section === 'trash' ? <Trash2 size={40} /> : <Cloud size={40} />}
                </div>
                <h3>
                  {section === 'trash'
                    ? 'Trash is empty'
                    : section === 'starred'
                      ? 'No starred items'
                      : section === 'encrypted'
                        ? 'No encrypted files yet'
                        : filter.query
                          ? 'No matching files found'
                          : 'Drop files here'}
                </h3>
                <p>
                  {section === 'trash'
                    ? 'Items moved to Trash stay here for 30 days before permanent deletion.'
                    : 'Use the “New” button or drag and drop files directly onto this window to store them.'}
                </p>
                {section !== 'trash' && (
                  <button className="md-btn md-btn-filled" onClick={() => fileInputRef.current?.click()}>
                    <Upload size={16} /> Upload files
                  </button>
                )}
              </div>
            ) : viewMode === 'grid' ? (
              <>
                {visibleFolders.length > 0 && (
                  <>
                    <div className="gd-section-title">
                      <span>{section === 'home' ? 'Suggested folders' : 'Folders'}</span>
                    </div>
                    <div className="gd-folder-grid">
                      {visibleFolders.map((fld) => (
                        <div
                          key={fld.id}
                          className={`gd-folder-card ${selectedFolderIds.has(fld.id) ? 'selected' : ''} ${
                            dropTargetFolderId === fld.id ? 'drop-target' : ''
                          }`}
                          draggable={section !== 'trash'}
                          onDragStart={(e) => {
                            const fIds = selectedFolderIds.has(fld.id) ? Array.from(selectedFolderIds) : [fld.id];
                            const flIds = selectedFolderIds.has(fld.id) ? Array.from(selectedFileIds) : [];
                            e.dataTransfer.setData('application/x-gramdrive', JSON.stringify({ fileIds: flIds, folderIds: fIds }));
                          }}
                          onDragOver={(e) => {
                            if (e.dataTransfer.types.includes('application/x-gramdrive')) {
                              e.preventDefault();
                              setDropTargetFolderId(fld.id);
                            }
                          }}
                          onDragLeave={() => setDropTargetFolderId(null)}
                          onDrop={(e) => {
                            e.stopPropagation();
                            setDropTargetFolderId(null);
                            const payload = e.dataTransfer.getData('application/x-gramdrive');
                            if (payload) {
                              const { fileIds, folderIds } = JSON.parse(payload) as { fileIds: string[]; folderIds: string[] };
                              moveItems(fileIds, folderIds, fld.id);
                            }
                          }}
                          onClick={(e) => {
                            if (isTouchLayout() && section !== 'trash') {
                              e.stopPropagation();
                              setSection('my-drive');
                              setCurrentFolderId(fld.id);
                              clearSelection();
                            } else {
                              handleSelectRow('folder', fld.id, e);
                            }
                          }}
                          onDoubleClick={() => {
                            if (section === 'trash') return;
                            setSection('my-drive');
                            setCurrentFolderId(fld.id);
                            clearSelection();
                          }}
                          onContextMenu={(e) => handleContext('folder', fld.id, e)}
                        >
                          <FolderGlyph color={fld.color} size={22} />
                          <span className="gd-folder-card-name">{fld.name}</span>
                          {fld.starred && <Star size={14} fill="#fbbc04" color="#fbbc04" />}
                          <button
                            className="gd-icon-btn sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                              handleContext('folder', fld.id, {
                                preventDefault: () => {},
                                stopPropagation: () => {},
                                clientX: rect.left,
                                clientY: rect.bottom + 4,
                              } as React.MouseEvent);
                            }}
                          >
                            <MoreVertical size={16} />
                          </button>
                        </div>
                      ))}
                    </div>
                  </>
                )}

                {visibleFiles.length > 0 && (
                  <>
                    <div className="gd-section-title">
                      <span>{section === 'home' ? 'Suggested files' : 'Files'}</span>
                    </div>
                    <div className="gd-file-grid">
                      {visibleFiles.map((file) => (
                        <div
                          key={file.id}
                          className={`gd-file-card ${selectedFileIds.has(file.id) ? 'selected' : ''}`}
                          draggable={section !== 'trash'}
                          onDragStart={(e) => {
                            const flIds = selectedFileIds.has(file.id) ? Array.from(selectedFileIds) : [file.id];
                            const fIds = selectedFileIds.has(file.id) ? Array.from(selectedFolderIds) : [];
                            e.dataTransfer.setData('application/x-gramdrive', JSON.stringify({ fileIds: flIds, folderIds: fIds }));
                          }}
                          onClick={(e) => {
                            if (isTouchLayout()) {
                              e.stopPropagation();
                              openFilePreview(file);
                            } else {
                              handleSelectRow('file', file.id, e);
                            }
                          }}
                          onDoubleClick={() => openFilePreview(file)}
                          onContextMenu={(e) => handleContext('file', file.id, e)}
                        >
                          <div className="gd-file-card-head">
                            <FileTypeGlyph mimeType={file.mimeType} fileName={file.name} size={18} />
                            <span className="gd-file-card-name">{file.name}</span>
                            <button
                              className="gd-icon-btn sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                                handleContext('file', file.id, {
                                  preventDefault: () => {},
                                  stopPropagation: () => {},
                                  clientX: rect.left,
                                  clientY: rect.bottom + 4,
                                } as React.MouseEvent);
                              }}
                            >
                              <MoreVertical size={16} />
                            </button>
                          </div>

                          <div className="gd-file-card-thumb">
                            {thumbUrls[file.id] ? (
                              <img src={thumbUrls[file.id]} alt={file.name} loading="lazy" />
                            ) : (
                              <FileTypeGlyph mimeType={file.mimeType} fileName={file.name} size={34} boxed />
                            )}
                            {classifyFile(file.mimeType, file.name) === 'video' && (
                              <span
                                style={{
                                  position: 'absolute',
                                  width: 42,
                                  height: 42,
                                  borderRadius: '50%',
                                  background: 'rgba(0,0,0,0.62)',
                                  display: 'grid',
                                  placeItems: 'center',
                                  color: '#fff',
                                  boxShadow: '0 2px 10px rgba(0,0,0,0.35)',
                                }}
                                aria-hidden="true"
                              >
                                <Play size={18} fill="#fff" style={{ marginLeft: 2 }} />
                              </span>
                            )}
                            {file.encrypted && (
                              <span className="gd-thumb-badge" title="AES-256-GCM Encrypted">
                                <Lock size={11} /> E2EE
                              </span>
                            )}
                          </div>

                          <div className="gd-file-card-foot">
                            <span>{formatRelativeDate(file.modifiedAt)}</span>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                              {file.starred && <Star size={12} fill="#fbbc04" color="#fbbc04" />}
                              {formatBytes(file.sizeBytes)}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </>
            ) : (
              /* ================= LIST VIEW (GOOGLE DRIVE TABLE) ================= */
              <div className="gd-list">
                <div className="gd-list-head">
                  <div>
                    <button className="gd-sort-btn" onClick={() => toggleSort('name')}>
                      Name
                      {sort.field === 'name' &&
                        (sort.direction === 'asc' ? <ArrowUp size={13} /> : <ArrowDown size={13} />)}
                    </button>
                  </div>
                  <div className="gd-col-owner">Owner</div>
                  <div className="gd-col-modified">
                    <button className="gd-sort-btn" onClick={() => toggleSort('modifiedAt')}>
                      Last modified
                      {sort.field === 'modifiedAt' &&
                        (sort.direction === 'asc' ? <ArrowUp size={13} /> : <ArrowDown size={13} />)}
                    </button>
                  </div>
                  <div>
                    <button className="gd-sort-btn" onClick={() => toggleSort('sizeBytes')}>
                      File size
                      {sort.field === 'sizeBytes' &&
                        (sort.direction === 'asc' ? <ArrowUp size={13} /> : <ArrowDown size={13} />)}
                    </button>
                  </div>
                  <div />
                </div>

                {visibleFolders.map((fld) => (
                  <div
                    key={fld.id}
                    className={`gd-row ${selectedFolderIds.has(fld.id) ? 'selected' : ''} ${
                      dropTargetFolderId === fld.id ? 'drop-target' : ''
                    }`}
                    draggable={section !== 'trash'}
                    onDragStart={(e) => {
                      const fIds = selectedFolderIds.has(fld.id) ? Array.from(selectedFolderIds) : [fld.id];
                      const flIds = selectedFolderIds.has(fld.id) ? Array.from(selectedFileIds) : [];
                      e.dataTransfer.setData('application/x-gramdrive', JSON.stringify({ fileIds: flIds, folderIds: fIds }));
                    }}
                    onDragOver={(e) => {
                      if (e.dataTransfer.types.includes('application/x-gramdrive')) {
                        e.preventDefault();
                        setDropTargetFolderId(fld.id);
                      }
                    }}
                    onDragLeave={() => setDropTargetFolderId(null)}
                    onDrop={(e) => {
                      e.stopPropagation();
                      setDropTargetFolderId(null);
                      const payload = e.dataTransfer.getData('application/x-gramdrive');
                      if (payload) {
                        const { fileIds, folderIds } = JSON.parse(payload) as { fileIds: string[]; folderIds: string[] };
                        moveItems(fileIds, folderIds, fld.id);
                      }
                    }}
                    onClick={(e) => {
                      if (isTouchLayout() && section !== 'trash') {
                        e.stopPropagation();
                        setSection('my-drive');
                        setCurrentFolderId(fld.id);
                        clearSelection();
                      } else {
                        handleSelectRow('folder', fld.id, e);
                      }
                    }}
                    onDoubleClick={() => {
                      if (section === 'trash') return;
                      setSection('my-drive');
                      setCurrentFolderId(fld.id);
                      clearSelection();
                    }}
                    onContextMenu={(e) => handleContext('folder', fld.id, e)}
                  >
                    <div className="gd-row-name">
                      <FolderGlyph color={fld.color} size={20} />
                      <span className="gd-row-title">{fld.name}</span>
                      <span className="gd-row-badges">
                        {fld.starred && <Star size={14} fill="#fbbc04" color="#fbbc04" />}
                      </span>
                    </div>
                    <div className="gd-row-meta gd-col-owner">{fld.ownerName}</div>
                    <div className="gd-row-meta gd-col-modified">{formatRelativeDate(fld.modifiedAt)}</div>
                    <div className="gd-row-meta">—</div>
                    <div className="gd-row-actions">
                      <div className="gd-row-hover-actions" onClick={(e) => e.stopPropagation()}>
                        <button
                          className="gd-icon-btn sm"
                          title="Star"
                          onClick={() => toggleStar('folder', fld.id)}
                        >
                          <Star size={15} fill={fld.starred ? '#fbbc04' : 'none'} color={fld.starred ? '#fbbc04' : undefined} />
                        </button>
                        <button
                          className="gd-icon-btn sm"
                          title="Rename"
                          onClick={() => setModal({ type: 'rename', kind: 'folder', id: fld.id, name: fld.name })}
                        >
                          <Edit3 size={15} />
                        </button>
                      </div>
                      <button
                        className="gd-icon-btn sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                          handleContext('folder', fld.id, {
                            preventDefault: () => {},
                            stopPropagation: () => {},
                            clientX: rect.left - 180,
                            clientY: rect.bottom + 4,
                          } as React.MouseEvent);
                        }}
                      >
                        <MoreVertical size={17} />
                      </button>
                    </div>
                  </div>
                ))}

                {visibleFiles.map((file) => (
                  <div
                    key={file.id}
                    className={`gd-row ${selectedFileIds.has(file.id) ? 'selected' : ''}`}
                    draggable={section !== 'trash'}
                    onDragStart={(e) => {
                      const flIds = selectedFileIds.has(file.id) ? Array.from(selectedFileIds) : [file.id];
                      const fIds = selectedFileIds.has(file.id) ? Array.from(selectedFolderIds) : [];
                      e.dataTransfer.setData('application/x-gramdrive', JSON.stringify({ fileIds: flIds, folderIds: fIds }));
                    }}
                    onClick={(e) => {
                      if (isTouchLayout()) {
                        e.stopPropagation();
                        openFilePreview(file);
                      } else {
                        handleSelectRow('file', file.id, e);
                      }
                    }}
                    onDoubleClick={() => openFilePreview(file)}
                    onContextMenu={(e) => handleContext('file', file.id, e)}
                  >
                    <div className="gd-row-name">
                      <FileTypeGlyph mimeType={file.mimeType} fileName={file.name} size={20} />
                      <span className="gd-row-title">{file.name}</span>
                      <span className="gd-row-badges">
                        {file.starred && <Star size={14} fill="#fbbc04" color="#fbbc04" />}
                        {file.encrypted && <Lock size={13} color="#9334e6" />}
                        {file.shareToken && <Share2 size={13} color="var(--md-primary)" />}
                      </span>
                    </div>
                    <div className="gd-row-meta gd-col-owner">{file.ownerName}</div>
                    <div className="gd-row-meta gd-col-modified">{formatRelativeDate(file.modifiedAt)}</div>
                    <div className="gd-row-meta">{formatBytes(file.sizeBytes)}</div>
                    <div className="gd-row-actions">
                      <div className="gd-row-hover-actions" onClick={(e) => e.stopPropagation()}>
                        <button
                          className="gd-icon-btn sm"
                          title={classifyFile(file.mimeType, file.name) === 'video' ? 'Play video' : 'Preview'}
                          onClick={() => openFilePreview(file)}
                        >
                          <Play size={14} />
                        </button>
                        <button
                          className="gd-icon-btn sm"
                          title="Share"
                          onClick={() => setModal({ type: 'share', file })}
                        >
                          <Share2 size={15} />
                        </button>
                        <button
                          className="gd-icon-btn sm"
                          title="Download"
                          onClick={() => handleDownload(file)}
                        >
                          <Download size={15} />
                        </button>
                        <button
                          className="gd-icon-btn sm"
                          title="Star"
                          onClick={() => toggleStar('file', file.id)}
                        >
                          <Star size={15} fill={file.starred ? '#fbbc04' : 'none'} color={file.starred ? '#fbbc04' : undefined} />
                        </button>
                      </div>
                      <button
                        className="gd-icon-btn sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                          handleContext('file', file.id, {
                            preventDefault: () => {},
                            stopPropagation: () => {},
                            clientX: rect.left - 180,
                            clientY: rect.bottom + 4,
                          } as React.MouseEvent);
                        }}
                      >
                        <MoreVertical size={17} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </main>

        {/* Right Details / Activity Panel */}
        <DetailsPanel
          open={detailsOpen}
          tab={detailsTab}
          onTabChange={setDetailsTab}
          onClose={() => setDetailsOpen(false)}
          selectedFile={primarySelectedFile}
          selectedFolder={primarySelectedFolder}
          previewUrl={primarySelectedFile ? thumbUrls[primarySelectedFile.id] ?? null : null}
          activity={activity}
          locationLabel={
            primarySelectedFile
              ? primarySelectedFile.folderPath || 'My Drive'
              : primarySelectedFolder
                ? buildFolderPath(primarySelectedFolder.parentId, folders) || 'My Drive'
                : 'My Drive'
          }
          onUpdateDescription={async (id, kind, description) => {
            if (kind === 'file') {
              const f = files.find((x) => x.id === id);
              if (!f) return;
              const updated = { ...f, description };
              await db.files.put(updated);
              setFiles((prev) => prev.map((x) => (x.id === id ? updated : x)));
            } else {
              const f = folders.find((x) => x.id === id);
              if (!f) return;
              const updated = { ...f, description };
              await db.folders.put(updated);
              setFolders((prev) => prev.map((x) => (x.id === id ? updated : x)));
            }
            pushToast('Description saved');
          }}
        />

        {/* Mini Companion Rail */}
        <aside className="gd-companion-rail" aria-label="Tools">
          <button
            className="gd-icon-btn"
            title="Transfer queue"
            onClick={() => {
              setTransfersOpen((v) => !v);
              setTransfersMinimized(false);
            }}
          >
            <Upload size={19} />
            {transfers.filter((t) => t.status === 'active').length > 0 && (
              <span className="gd-badge-dot">{transfers.filter((t) => t.status === 'active').length}</span>
            )}
          </button>
          <button
            className="gd-icon-btn"
            title="Toggle Light / Dark theme"
            onClick={() => {
              const next: ThemeMode = isDarkEffective ? 'light' : 'dark';
              setThemeMode(next);
              setSetting('theme_mode', next);
            }}
          >
            {isDarkEffective ? <Sun size={19} /> : <Moon size={19} />}
          </button>
          <button
            className="gd-icon-btn"
            title="Keyboard shortcuts (?)"
            onClick={() => setModal({ type: 'shortcuts' })}
          >
            <Keyboard size={19} />
          </button>
        </aside>
      </div>

      {/* ================= MOBILE BOTTOM NAV & FAB ================= */}
      <button
        className="gd-mobile-fab"
        onClick={() => setMobileNewSheetOpen(true)}
        aria-label="Create new"
      >
        <Plus size={24} />
      </button>

      {mobileNewSheetOpen && (
        <div
          className="gd-backdrop"
          style={{ alignItems: 'flex-end', padding: 0 }}
          onClick={() => setMobileNewSheetOpen(false)}
        >
          <div
            style={{
              width: '100%',
              background: 'var(--md-surface)',
              borderRadius: '24px 24px 0 0',
              padding: '12px 12px calc(22px + env(safe-area-inset-bottom))',
              boxShadow: 'var(--md-shadow-3)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ width: 36, height: 4, borderRadius: 999, background: 'var(--md-outline-variant)', margin: '0 auto 14px' }} />
            <div style={{ fontSize: 16, fontWeight: 600, padding: '0 12px 10px' }}>Create new</div>
            <button
              className="gd-menu-item"
              onClick={() => { setMobileNewSheetOpen(false); setModal({ type: 'new-folder' }); }}
            >
              <FolderPlus size={20} /> New folder
            </button>
            <button
              className="gd-menu-item"
              onClick={() => { setMobileNewSheetOpen(false); fileInputRef.current?.click(); }}
            >
              <Upload size={20} /> Upload files
            </button>
            <button
              className="gd-menu-item"
              onClick={() => { setMobileNewSheetOpen(false); setModal({ type: 'new-doc' }); }}
            >
              <FilePlus size={20} color="#1A73E8" /> New Markdown document
            </button>
          </div>
        </div>
      )}

      <nav className="gd-bottom-nav" aria-label="Mobile navigation">
        {([
          { id: 'home', label: 'Home', Icon: Home },
          { id: 'starred', label: 'Starred', Icon: Star },
          { id: 'shared', label: 'Shared', Icon: Users },
          { id: 'my-drive', label: 'Files', Icon: HardDrive },
        ] as Array<{ id: DriveSection; label: string; Icon: React.ComponentType<{ size?: number }> }>).map(({ id, label, Icon }) => (
          <button
            key={id}
            className={`gd-bnav-btn ${section === id ? 'active' : ''}`}
            onClick={() => {
              setSection(id);
              if (id === 'my-drive') setCurrentFolderId(null);
              clearSelection();
            }}
          >
            <span className="gd-bnav-pill">
              <Icon size={20} />
            </span>
            <span>{label}</span>
          </button>
        ))}
      </nav>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <div className="gd-backdrop" style={{ justifyContent: 'flex-start', padding: 0 }} onClick={() => setMobileNavOpen(false)}>
          <div
            style={{
              width: 280,
              height: '100%',
              background: 'var(--md-surface)',
              padding: 18,
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
              <GramDriveLogo size={30} />
              <strong style={{ fontSize: 19 }}>GramDrive</strong>
              <button className="gd-icon-btn sm" style={{ marginLeft: 'auto' }} onClick={() => setMobileNavOpen(false)}>
                <X size={18} />
              </button>
            </div>
            {(Object.keys(SECTION_LABELS) as DriveSection[]).map((id) => (
              <button
                key={id}
                className={`gd-nav-item ${section === id ? 'active' : ''}`}
                onClick={() => {
                  setSection(id);
                  setMobileNavOpen(false);
                }}
              >
                <span className="gd-nav-item-label">{SECTION_LABELS[id]}</span>
              </button>
            ))}
            <div className="gd-nav-divider" />
            <button
              className="md-btn md-btn-tonal"
              onClick={() => {
                setMobileNavOpen(false);
                setModal({ type: 'settings', tab: 'telegram' });
              }}
            >
              <Settings size={16} /> Settings &amp; Telegram
            </button>
          </div>
        </div>
      )}

      {/* ================= CONTEXT MENU ================= */}
      {contextMenu && (ctxFile || ctxFolder) && (
        <div
          className="gd-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          {section === 'trash' ? (
            <>
              <button
                className="gd-menu-item"
                onClick={() => {
                  restoreItems(ctxFile ? [ctxFile.id] : [], ctxFolder ? [ctxFolder.id] : []);
                  setContextMenu(null);
                }}
              >
                <RotateCcw size={17} /> Restore
              </button>
              <button
                className="gd-menu-item danger"
                onClick={() => {
                  deleteForever(ctxFile ? [ctxFile.id] : [], ctxFolder ? [ctxFolder.id] : []);
                  setContextMenu(null);
                }}
              >
                <Trash2 size={17} /> Delete forever
              </button>
            </>
          ) : (
            <>
              {ctxFile ? (
                <>
                  <button
                    className="gd-menu-item"
                    onClick={() => { openFilePreview(ctxFile); setContextMenu(null); }}
                  >
                    <Search size={17} /> Open / Preview
                  </button>
                  <button
                    className="gd-menu-item"
                    onClick={() => { handleDownload(ctxFile); setContextMenu(null); }}
                  >
                    <Download size={17} /> Download
                  </button>
                  <button
                    className="gd-menu-item"
                    onClick={() => { makeCopy(ctxFile); setContextMenu(null); }}
                  >
                    <Copy size={17} /> Make a copy
                  </button>
                  <button
                    className="gd-menu-item"
                    onClick={() => { setModal({ type: 'share', file: ctxFile }); setContextMenu(null); }}
                  >
                    <Share2 size={17} /> Share / Copy link
                  </button>
                </>
              ) : (
                <button
                  className="gd-menu-item"
                  onClick={() => {
                    if (ctxFolder) {
                      setSection('my-drive');
                      setCurrentFolderId(ctxFolder.id);
                    }
                    setContextMenu(null);
                  }}
                >
                  <FolderGlyph color={ctxFolder?.color} size={17} /> Open folder
                </button>
              )}
              <div className="gd-menu-sep" />
              <button
                className="gd-menu-item"
                onClick={() => {
                  const item = ctxFile ?? ctxFolder!;
                  setModal({ type: 'rename', kind: ctxFile ? 'file' : 'folder', id: item.id, name: item.name });
                  setContextMenu(null);
                }}
              >
                <Edit3 size={17} /> Rename
              </button>
              <button
                className="gd-menu-item"
                onClick={() => {
                  setModal({
                    type: 'move',
                    fileIds: ctxFile ? [ctxFile.id] : [],
                    folderIds: ctxFolder ? [ctxFolder.id] : [],
                    label: (ctxFile ?? ctxFolder!).name,
                  });
                  setContextMenu(null);
                }}
              >
                <FolderInput size={17} /> Move
              </button>
              <button
                className="gd-menu-item"
                onClick={() => {
                  const item = ctxFile ?? ctxFolder!;
                  toggleStar(ctxFile ? 'file' : 'folder', item.id);
                  setContextMenu(null);
                }}
              >
                <Star size={17} fill={(ctxFile ?? ctxFolder)?.starred ? '#fbbc04' : 'none'} />
                {(ctxFile ?? ctxFolder)?.starred ? 'Remove from Starred' : 'Add to Starred'}
              </button>
              <button
                className="gd-menu-item"
                onClick={() => { setDetailsOpen(true); setDetailsTab('details'); setContextMenu(null); }}
              >
                <Info size={17} /> File information
              </button>
              {ctxFolder && (
                <>
                  <div className="gd-menu-sep" />
                  <div className="gd-color-row">
                    {FOLDER_COLORS.map((c) => (
                      <button
                        key={c}
                        className={`gd-color-swatch ${ctxFolder.color === c ? 'active' : ''}`}
                        style={{ background: FOLDER_COLOR_HEX[c] }}
                        title={`Folder color: ${c}`}
                        onClick={() => { setFolderColor(ctxFolder.id, c); setContextMenu(null); }}
                      />
                    ))}
                  </div>
                </>
              )}
              <div className="gd-menu-sep" />
              <button
                className="gd-menu-item danger"
                onClick={() => {
                  trashItems(ctxFile ? [ctxFile.id] : [], ctxFolder ? [ctxFolder.id] : []);
                  setContextMenu(null);
                }}
              >
                <Trash2 size={17} /> Move to trash
              </button>
            </>
          )}
        </div>
      )}

      {/* ================= MODALS & VIEWERS ================= */}
      {modal?.type === 'new-folder' && (
        <TextPromptModal
          title="New folder"
          label="Folder name"
          placeholder="Untitled folder"
          confirmLabel="Create"
          onConfirm={(name) => {
            createFolder(name);
            setModal(null);
          }}
          onClose={() => setModal(null)}
        />
      )}

      {modal?.type === 'new-doc' && (
        <TextPromptModal
          title="New Markdown document"
          label="File name"
          placeholder="Meeting Notes.md"
          confirmLabel="Create & edit"
          onConfirm={(name) => {
            createDocument(name);
            setModal(null);
          }}
          onClose={() => setModal(null)}
        />
      )}

      {modal?.type === 'rename' && (
        <TextPromptModal
          title="Rename"
          label="New name"
          initialValue={modal.name}
          confirmLabel="Save"
          onConfirm={(name) => {
            renameItem(modal.kind, modal.id, name);
            setModal(null);
          }}
          onClose={() => setModal(null)}
        />
      )}

      {modal?.type === 'move' && (
        <MoveModal
          folders={folders}
          movingFolderIds={modal.folderIds}
          currentFolderId={currentFolderId}
          itemLabel={modal.label}
          onMove={(targetId) => {
            moveItems(modal.fileIds, modal.folderIds, targetId);
            setModal(null);
          }}
          onClose={() => setModal(null)}
        />
      )}

      {modal?.type === 'share' && (
        <ShareModal
          file={modal.file}
          existingShare={shares.find((s) => s.fileId === modal.file.id) ?? null}
          workerConfigured={Boolean(workerUrl && ownerToken)}
          onCreateShare={(opts) => handleCreateShare(modal.file, opts)}
          onRevokeShare={handleRevokeShare}
          onClose={() => setModal(null)}
        />
      )}

      {modal?.type === 'shortcuts' && <ShortcutsModal onClose={() => setModal(null)} />}

      {modal?.type === 'settings' && (
        <TelegramSettingsModal
          initialTab={modal.tab}
          mode={mode}
          userName={userName}
          userHandle={userHandle}
          activeChannel={activeChannel}
          themeMode={themeMode}
          accent={accent}
          encryptUploads={encryptUploads}
          hasEncryptionKey={Boolean(encryptionKey)}
          workerUrl={workerUrl}
          ownerToken={ownerToken}
          onThemeChange={(m) => { setThemeMode(m); setSetting('theme_mode', m); }}
          onAccentChange={(a) => { setAccent(a); setSetting('accent_theme', a); }}
          onToggleEncryptUploads={(en) => { setEncryptUploads(en); setSetting('encrypt_uploads', en); }}
          onSetEncryptionKey={async (k) => {
            setEncryptionKey(k);
            await setSetting('content_key_b64', k ? bytesToBase64(k) : '');
          }}
          onSaveCloudflare={async (u, t) => {
            setWorkerUrl(u);
            setOwnerToken(t);
            await setSetting('worker_url', u);
            await setSetting('owner_token', t);
          }}
          onConnected={async (ch, name, handle) => {
            setMode('telegram');
            setActiveChannel(ch);
            setUserName(name);
            setUserHandle(handle);
            const creds = await db.credentials.get(1);
            if (creds) {
              await db.credentials.put({
                ...creds,
                channelId: ch.id,
                channelAccessHash: ch.accessHash,
                channelTitle: ch.title,
                userName: name,
                userHandle: handle,
                mode: 'telegram',
                updatedAt: Date.now(),
              });
            }
            await syncTelegram(ch);
          }}
          onDisconnect={async () => {
            await disconnectTelegram();
            await db.credentials.delete(1);
            setMode('demo');
            setActiveChannel(null);
            setUserName('Local Account');
            setUserHandle('Offline workspace');
            pushToast('Signed out from Telegram.');
          }}
          onSyncNow={() => syncTelegram()}
          onToast={pushToast}
          onClose={() => setModal(null)}
        />
      )}

      {/* Lightbox Preview */}
      <PreviewModal
        file={previewFile}
        blob={previewBlob}
        streamUrl={previewStreamUrl}
        loading={previewLoading}
        progress={previewProgress}
        loadError={previewError}
        hasPrev={previewIndex > 0}
        hasNext={previewIndex >= 0 && previewIndex < visibleFiles.length - 1}
        onPrev={() => previewIndex > 0 && openFilePreview(visibleFiles[previewIndex - 1])}
        onNext={() =>
          previewIndex >= 0 &&
          previewIndex < visibleFiles.length - 1 &&
          openFilePreview(visibleFiles[previewIndex + 1])
        }
        onCancelLoad={() => {
          previewAbortRef.current?.abort();
          unregisterTelegramStream(activeStreamIdRef.current);
          activeStreamIdRef.current = null;
          setPreviewLoading(false);
          setPreviewFile(null);
          setPreviewBlob(null);
          setPreviewStreamUrl(null);
          setPreviewProgress(null);
          setPreviewError(null);
        }}
        onRetryLoad={(f) => openFilePreview(f)}
        onClose={() => {
          previewAbortRef.current?.abort();
          unregisterTelegramStream(activeStreamIdRef.current);
          activeStreamIdRef.current = null;
          setPreviewFile(null);
          setPreviewBlob(null);
          setPreviewStreamUrl(null);
          setPreviewProgress(null);
          setPreviewError(null);
        }}
        onDownload={handleDownload}
        onToggleStar={(f) => toggleStar('file', f.id)}
        onShare={(f) => setModal({ type: 'share', file: f })}
        onShowInfo={(f) => {
          setSelectedFileIds(new Set([f.id]));
          setSelectedFolderIds(new Set());
          setDetailsOpen(true);
          setDetailsTab('details');
        }}
        onSaveText={handleSaveText}
      />

      {/* Transfer Queue */}
      <TransferPanel
        items={transfers}
        open={transfersOpen}
        minimized={transfersMinimized}
        onToggleMinimize={() => setTransfersMinimized((v) => !v)}
        onClose={() => setTransfersOpen(false)}
        onClearCompleted={() => setTransfers((prev) => prev.filter((t) => t.status !== 'completed'))}
      />

      {/* Snackbar Toasts */}
      <div className="gd-toast-wrap" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className="gd-toast">
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}
