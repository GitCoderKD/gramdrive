# GramDrive Architecture & Telegram Research Notes

This document summarizes the engineering tradeoffs learned from studying:
- **Telegram Bot API vs MTProto docs**
- **[Mahmud0808/TeleDrive](https://github.com/Mahmud0808/TeleDrive)** (Kotlin Multiplatform + TDLib + Material 3 Expressive)
- **[brunoricardobento/Teldra](https://github.com/brunoricardobento/Teldra)** (Dual Google Drive / Telegram client with TeleDrive wire compatibility)
- **[gps949/tg-s3](https://github.com/gps949/tg-s3)** (Cloudflare Workers + D1 schema patterns)
- **[fbpatel003/tgdrive](https://github.com/fbpatel003/tgdrive)** (Browser GramJS over WSS with persistent per-DC auth keys)

---

## Why Direct Client MTProto + Edge Worker (Instead of Bot API Proxy)?

| Layer | Upload Limit | Download Limit | Why It Matters |
| --- | --- | --- | --- |
| Public Telegram Bot API (`api.telegram.org`) | **50 MB** | **20 MB** | Too small for videos, archives, or real Drive workloads. |
| Cloudflare Worker Free/Pro | **100 MB request** | **128 MB RAM** | Cannot buffer multi-GB files in memory. |
| **MTProto (GramJS WSS / TDLib)** | **2 GB Free / 4 GB Premium** | **2 GB / 4 GB** | Direct client ↔ Telegram transport, zero server bandwidth, unlimited via **512 MiB chunk splitting**. |

### Resulting Hybrid Design
1. **File Bytes**: Travel directly between the user's Web/Android client and Telegram's data centers via MTProto.
2. **Metadata Tree & Manifests**: Stored directly inside the user's private Telegram channel using TeleDrive's `td1:` / `tde1:` captions and `teledrive.folders.json` (`TDFS` sealed when encrypted) — so a fresh device can rebuild the entire Drive from Telegram alone.
3. **Cloudflare Worker + D1**: Handles only tiny JSON/metadata operations (password-protected share links, brute-force lockouts, encrypted cold-start index snapshots, and optional Bot API streaming for shared files ≤ 20 MB).

---

## Interoperable Binary & Wire Formats (`@gramdrive/core` & `apps/android`)

- **`td1:` Manifest Caption** (plaintext JSON, shortened keys, `encodeDefaults = false`):
  - `v`: `1` (single message) or `2` (split part)
  - `id`, `n` (name), `p` (folder path), `fid` (folder id), `m` (MIME), `s` (size)
  - `fv` (favorite), `tr` (trashed timestamp), `e` (encrypted), `ct`, `mt`
  - `pc`, `pi`, `po`, `ps` (part count, index, byte offset, byte size for 512 MiB splits)
- **`TDE1` Encrypted File Body**:
  - `"TDE1" (4B) || version 0x01 (1B) || salt (8B)`
  - Sequence of 1 MiB AES-256-GCM blocks: `[u32BE (len | (isLast ? 0x80000000 : 0))] || ciphertext || tag (16B)`
  - Nonce = `salt (8B) || u32BE(blockIndex)`
  - AAD = `u32BE(1) || u32BE(blockIndex) || u8(isLast ? 1 : 0)`
- **`tde1:` / `tdk1:` Encrypted Caption**:
  - Prefix + Base64(`nonce (12B) || AES-256-GCM(utf8 json) || tag (16B)`)
- **`TDFS` Sealed Folder State (`teledrive.folders.json`)**:
  - `"TDFS" (4B) || nonce (12B) || AES-256-GCM(utf8 json) || tag (16B)`
- **`TDKB` Recovery Key Backup (`teledrive.keybackup`)**:
  - `"TDKB" (4B) || 0x01 || iterations (u32BE) || salt (16B) || hintLen (u16BE) || hint (UTF-8) || nonce (12B) || AES-256-GCM(PBKDF2-SHA256, contentKey) || tag (16B)`

---

## Preventing `AUTH_KEY_DUPLICATED` in Browser GramJS

GramJS's default `StringSession` stores only the main DC auth key in memory. Secondary DC connections (used for media uploads/downloads) regenerate keys on reload, causing `AUTH_KEY_DUPLICATED` errors. `PersistentSession` in `apps/web/src/lib/telegramClient.ts` persists both the primary session string and the per-DC auth key map to IndexedDB immediately upon update.
