import type { ActivityEvent, DriveFile, DriveFolder, ShareRecord } from '@gramdrive/core';
import { db, getSetting, setSetting } from './db';

const SAMPLE_SVG_LANDSCAPE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 720">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#0b57d0"/>
      <stop offset="55%" stop-color="#5a9df5"/>
      <stop offset="100%" stop-color="#d3e3fd"/>
    </linearGradient>
    <linearGradient id="sun" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#fff4b8"/>
      <stop offset="100%" stop-color="#fbbc04"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="720" fill="url(#sky)"/>
  <circle cx="880" cy="210" r="88" fill="url(#sun)" opacity="0.95"/>
  <path d="M0 500 L220 340 L440 470 L680 300 L940 460 L1200 350 L1200 720 L0 720 Z" fill="#1a4e8a" opacity="0.65"/>
  <path d="M0 560 L180 430 L420 530 L740 390 L1020 520 L1200 440 L1200 720 L0 720 Z" fill="#0d315c" opacity="0.88"/>
  <path d="M0 640 Q320 590 620 630 T1200 610 L1200 720 L0 720 Z" fill="#07203d"/>
  <text x="64" y="670" fill="#e8f0fe" font-family="Inter, sans-serif" font-size="28" font-weight="600" opacity="0.9">GramDrive Architecture Banner · Material 3</text>
</svg>`;

const SAMPLE_SVG_ARCHITECTURE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1100 620">
  <rect width="1100" height="620" rx="28" fill="#f8fafd"/>
  <text x="56" y="72" fill="#041e49" font-family="Inter, sans-serif" font-size="28" font-weight="700">GramDrive Architecture — Zero-Cost Cloud Stack</text>
  <text x="56" y="102" fill="#5f6368" font-family="Inter, sans-serif" font-size="16">Direct MTProto WSS from client to Telegram (2 GB free / 4 GB Premium / 512 MiB split for unlimited size)</text>

  <rect x="60" y="170" width="250" height="170" rx="20" fill="#d3e3fd"/>
  <text x="86" y="218" fill="#041e49" font-family="Inter, sans-serif" font-size="20" font-weight="700">Web App (M3)</text>
  <text x="86" y="248" fill="#1f3b6e" font-family="Inter, sans-serif" font-size="14">React 19 + Vite PWA</text>
  <text x="86" y="274" fill="#1f3b6e" font-family="Inter, sans-serif" font-size="14">GramJS MTProto (WSS)</text>
  <text x="86" y="300" fill="#1f3b6e" font-family="Inter, sans-serif" font-size="14">IndexedDB + Web Crypto</text>

  <rect x="60" y="385" width="250" height="170" rx="20" fill="#c4eed0"/>
  <text x="86" y="433" fill="#072711" font-family="Inter, sans-serif" font-size="20" font-weight="700">Android App (M3)</text>
  <text x="86" y="463" fill="#144d26" font-family="Inter, sans-serif" font-size="14">Kotlin + Jetpack Compose</text>
  <text x="86" y="489" fill="#144d26" font-family="Inter, sans-serif" font-size="14">TDLib + Material You</text>
  <text x="86" y="515" fill="#144d26" font-family="Inter, sans-serif" font-size="14">Room + Keystore AES-GCM</text>

  <rect x="425" y="170" width="250" height="170" rx="20" fill="#eaddff"/>
  <text x="451" y="218" fill="#21005d" font-family="Inter, sans-serif" font-size="20" font-weight="700">Cloudflare Edge</text>
  <text x="451" y="248" fill="#4f378b" font-family="Inter, sans-serif" font-size="14">Pages (Free Hosting)</text>
  <text x="451" y="274" fill="#4f378b" font-family="Inter, sans-serif" font-size="14">Workers + D1 Share Links</text>
  <text x="451" y="300" fill="#4f378b" font-family="Inter, sans-serif" font-size="14">Encrypted Index Sync</text>

  <rect x="790" y="275" width="250" height="190" rx="20" fill="#c2e7ff"/>
  <text x="816" y="325" fill="#001d35" font-family="Inter, sans-serif" font-size="20" font-weight="700">Telegram Cloud</text>
  <text x="816" y="355" fill="#003d66" font-family="Inter, sans-serif" font-size="14">Private Storage Channel</text>
  <text x="816" y="381" fill="#003d66" font-family="Inter, sans-serif" font-size="14">td1: / tde1: Captions</text>
  <text x="816" y="407" fill="#003d66" font-family="Inter, sans-serif" font-size="14">teledrive.folders.json</text>
  <text x="816" y="433" fill="#003d66" font-family="Inter, sans-serif" font-size="14">TDE1 1MiB AES-GCM Blocks</text>

  <path d="M310 255 L425 255" stroke="#6750a4" stroke-width="3" stroke-dasharray="6 6"/>
  <path d="M310 285 L790 350" stroke="#0b57d0" stroke-width="3.5" stroke-linecap="round"/>
  <path d="M310 470 L790 400" stroke="#146c2e" stroke-width="3.5" stroke-linecap="round"/>
  <path d="M675 255 L790 315" stroke="#6750a4" stroke-width="3" stroke-dasharray="6 6" stroke-linecap="round"/>
</svg>`;

const SAMPLE_README = `# Welcome to GramDrive

GramDrive is a production-ready **Google Drive clone** (Web + Android) built with **Material 3 Expressive** design that uses **Telegram** as an unlimited cloud file server.

## How It Works
- **Zero-cost hosting**: Web UI runs on **Cloudflare Pages**, share links & encrypted index sync run on **Cloudflare Workers + D1**.
- **Full MTProto file limits**: Connects directly from your browser via **GramJS over WebSockets** (2 GB free / 4 GB Premium per message, **512 MiB chunk splitting** for arbitrarily large files).
- **100% TeleDrive & Teldra compatible**: Uses the exact \`td1:\` / \`tde1:\` caption manifests, \`teledrive.folders.json\` (\`TDFS\` sealed when encrypted), and \`TDKB\` passphrase key backups.

## Try Everything Right Now
You are currently in **Instant Sandbox Mode** stored locally in your browser's IndexedDB:
1. Drag and drop real files or folders anywhere onto this window.
2. Create folders, change folder colors, move items, star favorites, or send to Trash.
3. Click any file to preview (Images, PDFs, Video, Audio, Markdown, Code, CSV) or edit text files directly!
4. Click **Sandbox Mode** in the top bar (or open **Settings → Telegram**) to connect your real Telegram account using your own \`api_id\` and \`api_hash\` from \`my.telegram.org\`.

## Keyboard Shortcuts
Press \`?\` anytime to view the full list of Google Drive shortcuts.
`;

const SAMPLE_BUDGET_CSV = `Category,Platform,Monthly Cost,Free Tier Limit,Notes
Web Hosting,Cloudflare Pages,$0.00,Unlimited bandwidth,SPA + PWA static assets
API & Shares,Cloudflare Workers,$0.00,100k requests/day,Password-protected share links
Metadata Sync,Cloudflare D1,$0.00,5 GB / 5M reads/day,Encrypted drive snapshots
File Storage,Telegram MTProto,$0.00,Unlimited (2GB/4GB per msg),512 MiB auto-split for larger files
Client Crypto,Web Crypto AES-GCM,$0.00,Local CPU,Zero-knowledge TDE1 + TDKB
Android Build,GitHub Actions,$0.00,2000 min/month,Automated debug/release APK
`;

const SAMPLE_MANIFEST_JSON = JSON.stringify(
  {
    v: 2,
    id: 'demo-td1-sample',
    n: '4k-trip-highlights.mp4',
    p: 'Media/Travel',
    fid: 'fld-media',
    m: 'video/mp4',
    s: 2726297600,
    fv: true,
    e: false,
    ct: 1735000000000,
    mt: 1735086400000,
    pc: 6,
    pi: 0,
    po: 0,
    ps: 536870912,
  },
  null,
  2,
);

const SAMPLE_KOTLIN_SNIPPET = `package com.gramdrive.core.protocol

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * 100% wire-compatible with TeleDrive (Mahmud0808/TeleDrive), Teldra, and GramDrive Web.
 */
@Serializable
data class RemoteFileManifest(
    @SerialName("v") val version: Int = 1,
    @SerialName("id") val fileId: String,
    @SerialName("n") val name: String,
    @SerialName("p") val folderPath: String = "",
    @SerialName("fid") val folderId: String? = null,
    @SerialName("m") val mimeType: String,
    @SerialName("s") val sizeBytes: Long,
    @SerialName("fv") val favorite: Boolean = false,
    @SerialName("e") val encrypted: Boolean = false,
    @SerialName("tr") val trashedAt: Long? = null,
    @SerialName("ct") val createdAt: Long,
    @SerialName("mt") val modifiedAt: Long,
)
`;

export async function seedDemoDataIfNeeded(): Promise<void> {
  const alreadySeeded = await getSetting<boolean>('demo_seeded_v1', false);
  const existingCount = (await db.files.count()) + (await db.folders.count());
  if (alreadySeeded || existingCount > 0) return;

  const now = Date.now();
  const h = 3600 * 1000;
  const d = 24 * h;

  const folders: DriveFolder[] = [
    { id: 'fld-docs', name: 'Documents', parentId: null, color: 'blue', starred: true, trashedAt: null, createdAt: now - 14 * d, modifiedAt: now - 2 * h, updatedClock: now - 2 * h, ownerName: 'me' },
    { id: 'fld-media', name: 'Media & Photos', parentId: null, color: 'teal', starred: false, trashedAt: null, createdAt: now - 12 * d, modifiedAt: now - 1 * d, updatedClock: now - 1 * d, ownerName: 'me' },
    { id: 'fld-code', name: 'Engineering', parentId: null, color: 'purple', starred: false, trashedAt: null, createdAt: now - 10 * d, modifiedAt: now - 6 * h, updatedClock: now - 6 * h, ownerName: 'me' },
    { id: 'fld-vault', name: 'Private Vault', parentId: null, color: 'orange', starred: true, trashedAt: null, createdAt: now - 8 * d, modifiedAt: now - 3 * d, updatedClock: now - 3 * d, ownerName: 'me' },
    { id: 'fld-sub-specs', name: 'Protocol Specs', parentId: 'fld-docs', color: 'slate', starred: false, trashedAt: null, createdAt: now - 7 * d, modifiedAt: now - 5 * h, updatedClock: now - 5 * h, ownerName: 'me' },
  ];

  const makeFile = (
    id: string,
    name: string,
    folderId: string | null,
    folderPath: string,
    mimeType: string,
    content: string,
    opts: Partial<DriveFile> = {},
  ): { file: DriveFile; blob: Blob } => {
    const blob = new Blob([content], { type: mimeType });
    return {
      file: {
        id,
        name,
        folderId,
        folderPath,
        mimeType,
        sizeBytes: opts.sizeBytes ?? blob.size,
        hidden: false,
        archived: false,
        starred: false,
        encrypted: false,
        trashedAt: null,
        createdAt: now - 5 * d,
        modifiedAt: now - 3 * h,
        lastOpenedAt: now - 1 * h,
        ownerName: 'me',
        parts: [{ partIndex: 0, partOffset: 0, partSize: blob.size }],
        isDemo: true,
        ...opts,
      },
      blob,
    };
  };

  const samples = [
    makeFile('f-readme', 'Welcome to GramDrive.md', null, '', 'text/markdown', SAMPLE_README, {
      starred: true,
      modifiedAt: now - 25 * 60 * 1000,
      lastOpenedAt: now - 10 * 60 * 1000,
      description: 'Quick-start guide for Telegram cloud storage, encryption, and Cloudflare hosting.',
    }),
    makeFile('f-arch', 'GramDrive Architecture.svg', null, '', 'image/svg+xml', SAMPLE_SVG_ARCHITECTURE, {
      starred: true,
      modifiedAt: now - 2 * h,
      lastOpenedAt: now - 45 * 60 * 1000,
      description: 'System diagram showing direct MTProto WSS, Cloudflare Workers/D1, and Android TDLib.',
    }),
    makeFile('f-landscape', 'Material 3 Hero Banner.svg', 'fld-media', 'Media & Photos', 'image/svg+xml', SAMPLE_SVG_LANDSCAPE, {
      modifiedAt: now - 1 * d,
      lastOpenedAt: now - 4 * h,
    }),
    makeFile('f-cost', 'Free Hosting Breakdown.csv', 'fld-docs', 'Documents', 'text/csv', SAMPLE_BUDGET_CSV, {
      modifiedAt: now - 6 * h,
      lastOpenedAt: now - 3 * h,
      shareToken: 'demo-cost-2026',
      shareUrl: `${window.location.origin}/?share=demo-cost-2026`,
    }),
    makeFile('f-manifest', 'td1-sample-manifest.json', 'fld-sub-specs', 'Documents/Protocol Specs', 'application/json', SAMPLE_MANIFEST_JSON, {
      modifiedAt: now - 14 * h,
      description: 'Example TeleDrive v2 split-part caption manifest for a 2.6 GiB video.',
    }),
    makeFile('f-kotlin', 'RemoteFileManifest.kt', 'fld-code', 'Engineering', 'text/x-kotlin', SAMPLE_KOTLIN_SNIPPET, {
      modifiedAt: now - 18 * h,
      starred: true,
    }),
    makeFile('f-vault-note', 'Recovery Checklist.txt', 'fld-vault', 'Private Vault', 'text/plain', '1. Save your api_id and api_hash safely.\n2. Store your encryption passphrase in a password manager.\n3. Never delete your private TeleDrive Telegram channel.\n', {
      encrypted: true,
      modifiedAt: now - 3 * d,
      description: 'Example encrypted vault entry demonstrating TDE1 metadata badges.',
    }),
    makeFile('f-old', 'Old Draft Notes.txt', null, '', 'text/plain', 'Temporary draft moved to trash (30-day retention demo).', {
      trashedAt: now - 2 * d,
      modifiedAt: now - 9 * d,
    }),
  ];

  const activities: ActivityEvent[] = [
    { id: 'act-1', type: 'upload', itemName: 'Welcome to GramDrive.md', itemId: 'f-readme', itemType: 'file', detail: 'Added to My Drive', actor: 'You', timestamp: now - 25 * 60 * 1000 },
    { id: 'act-2', type: 'upload', itemName: 'GramDrive Architecture.svg', itemId: 'f-arch', itemType: 'file', detail: 'Added to My Drive', actor: 'You', timestamp: now - 2 * h },
    { id: 'act-3', type: 'share', itemName: 'Free Hosting Breakdown.csv', itemId: 'f-cost', itemType: 'file', detail: 'Created share link', actor: 'You', timestamp: now - 6 * h },
    { id: 'act-4', type: 'create_folder', itemName: 'Private Vault', itemId: 'fld-vault', itemType: 'folder', detail: 'Created folder', actor: 'You', timestamp: now - 3 * d },
  ];

  const shares: ShareRecord[] = [
    {
      token: 'demo-cost-2026',
      fileId: 'f-cost',
      fileName: 'Free Hosting Breakdown.csv',
      mimeType: 'text/csv',
      sizeBytes: samples[3].blob.size,
      url: `${window.location.origin}/?share=demo-cost-2026`,
      hasPassword: false,
      expiresAt: null,
      maxDownloads: null,
      downloadCount: 4,
      createdAt: new Date(now - 6 * h).toISOString(),
      note: 'Sample shared link demonstrating the Shared view.',
    },
  ];

  await db.folders.bulkPut(folders);
  await db.files.bulkPut(samples.map((s) => s.file));
  await db.blobs.bulkPut(samples.map((s) => ({ id: s.file.id, blob: s.blob, encrypted: false, updatedAt: now })));
  await db.activity.bulkPut(activities);
  await db.shares.bulkPut(shares);
  await setSetting('demo_seeded_v1', true);
}
