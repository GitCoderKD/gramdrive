# GramDrive

A ready-to-use **Google Drive clone** for **Web (PWA)** and **Android (Kotlin + Jetpack Compose)** using **Telegram as an unlimited file server**, styled with Google's latest **Material 3 Expressive** design, and deployable **100% free on Cloudflare**.

> **Interoperable Wire Format**: GramDrive uses the exact `td1:` / `tde1:` caption manifests, `teledrive.folders.json` (`TDFS` sealed when encrypted), 512 MiB split parts, and `TDKB` passphrase key backups documented by [Mahmud0808/TeleDrive](https://github.com/Mahmud0808/TeleDrive) and [brunoricardobento/Teldra](https://github.com/brunoricardobento/Teldra). Files uploaded from GramDrive open in TeleDrive and Teldra, and vice versa.

---

## Features

- **1:1 Google Drive UI (Material 3 Expressive)**
  - Light & Dark themes + 6 dynamic Material You accent palettes (Google Blue, Teal, Violet, Emerald, Rose, Amber)
  - Home (suggested folders & files), My Drive (nested folder tree + breadcrumbs), Shared links, Recent, Starred, Encrypted Vault, Trash (30-day retention), and Storage Analytics
  - List & Grid views, sortable columns, filter chips (`Type`, `Modified`, `Encryption`), live search dropdown
  - Multi-select action bar, right-click context menu, folder color swatches, drag-and-drop OS file uploads, drag-to-folder moves
  - Full-screen preview lightbox (images with zoom/rotate, video, audio, PDF, code/markdown **live editor**), Details & Activity drawer, floating Transfer Queue, keyboard shortcuts (`?`)
  - Responsive tablet & mobile layout with bottom navigation bar, drawer, FAB, and installable PWA manifest
- **Telegram File Server (MTProto + Bot API)**
  - **Direct browser MTProto over WSS** (`telegram` / GramJS) with per-DC session persistence in IndexedDB to prevent `AUTH_KEY_DUPLICATED`
  - **Full file limits**: 2 GB free / 4 GB Premium per Telegram message, automatic **512 MiB part splitting** for arbitrarily large files
  - **FloodWait backoff** protection and multi-drive channel switching
  - **Instant Sandbox Mode** (IndexedDB) so you can explore every Drive feature immediately before connecting Telegram
- **Optional Zero-Knowledge Encryption (AES-256-GCM)**
  - `TDE1` 1 MiB chunked authenticated streaming encryption (per-block nonce & AAD)
  - `tde1:` encrypted caption manifests and `TDFS` sealed folder tree
  - `TDKB` PBKDF2-HMAC-SHA256 (310k iterations) passphrase recovery backup (`teledrive.keybackup`)
- **Cloudflare Free-Tier Edge Backend (`apps/worker`)**
  - Password-protected share links with expiration, max downloads, and brute-force lockout in **Cloudflare D1**
  - Direct Telegram Bot API streaming proxy for shared files ≤ 20 MB
  - Encrypted drive index snapshot sync for fast multi-device cold starts
  - Server-rendered Material 3 public share landing page at `/s/:token`
- **Native Android App (`apps/android`)**
  - Kotlin + Jetpack Compose + Material 3 dynamic colors (Android 12+)
  - Clean Architecture isolating TDLib behind `core/telegram`, matching TeleDrive
  - Exact Kotlin ports of `td1:`, `TDE1`, `tde1:`, `TDFS`, `TDKB`, and 512 MiB part planning
  - GitHub Actions workflow (`.github/workflows/android.yml`) to build APKs automatically

---

## Monorepo Structure

```text
gramdrive/
├── packages/
│   └── core/          # Shared TypeScript protocol, crypto (Web Crypto), file helpers & unit tests
├── apps/
│   ├── web/           # React 19 + Vite + Material 3 Expressive PWA (Cloudflare Pages)
│   ├── worker/        # Cloudflare Worker + D1 share links & encrypted sync API
│   └── android/       # Native Kotlin + Jetpack Compose + Material 3 Android app (TDLib seam)
├── docs/
│   ├── ARCHITECTURE.md
│   └── DEPLOYMENT.md
└── .github/workflows/ # Automated Web/Worker CI & Android APK build
```

---

## Quick Start (Local)

```bash
pnpm install
pnpm test        # Runs @gramdrive/core unit tests (protocol, crypto, merge, helpers)
pnpm typecheck   # Typechecks core, web, and worker
pnpm build       # Builds core + production web bundle (apps/web/dist)
pnpm dev         # Starts web dev server at http://localhost:5173
```

---

## Free Production Hosting

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for step-by-step instructions to deploy:
1. **Web PWA** → Cloudflare Pages (free, unlimited bandwidth)
2. **Share Links & Sync API** → Cloudflare Workers + D1 (free tier)
3. **Android APK** → GitHub Actions CI or Android Studio

---

## Important Limitations & Safety Notes

- **Use your own Telegram credentials**: Register free at [my.telegram.org](https://my.telegram.org) (*API development tools*). GramDrive never embeds shared API keys.
- **Not a sole backup**: If your Telegram account or storage channel is deleted, the files are permanently lost. Keep copies of irreplaceable data elsewhere.
- **Educational Project**: GramDrive is an independent open-source project and is not affiliated with Google, Telegram, TeleDrive, or Teldra.

## License

MIT
