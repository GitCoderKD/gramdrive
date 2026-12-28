# Deploying GramDrive for Free

All components run cleanly on free tiers (Cloudflare Pages + Workers + D1 + GitHub Actions).

---

## 1. Deploy the Web App on Cloudflare Pages

1. Push this repository to GitHub.
2. Open **Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git**.
3. Select the repository and configure:
   - **Framework preset**: None (Custom)
   - **Build command**: `pnpm install && pnpm --filter @gramdrive/web build`
   - **Build output directory**: `apps/web/dist`
   - **Environment variable**: `NODE_VERSION = 22`
4. Click **Save and Deploy**. SPA routing is already configured via `apps/web/public/_redirects`.

---

## 2. Deploy the Share Links & Sync Worker (Cloudflare Workers + D1)

```bash
cd apps/worker
npx wrangler login
npx wrangler d1 create gramdrive-db
```

Copy the returned `database_id` into `apps/worker/wrangler.toml`, then initialize the schema and deploy:

```bash
pnpm --filter @gramdrive/worker db:init:remote
pnpm --filter @gramdrive/worker deploy
```

Optional secrets:
```bash
# Enable direct HTTP streaming for shared files <= 20 MB via Telegram Bot API
npx wrangler secret put TELEGRAM_BOT_TOKEN

# Optional extra bearer token protecting write endpoints
npx wrangler secret put OWNER_API_SECRET
```

Then in the GramDrive Web App:
1. Open **Settings → Cloudflare**.
2. Paste your Worker URL (e.g., `https://gramdrive-worker.<subdomain>.workers.dev`).
3. Enter any personal **Owner Token** (min 8 characters) to scope your share links and encrypted index snapshots.
4. Click **Test connection** → **Save Worker config**.

---

## 3. Build the Android App APK

### Option A: Automated via GitHub Actions (No local SDK required)
Push to `main` (or trigger **Actions → Android CI (Build APK) → Run workflow**). Download `GramDrive-debug-apk` from the workflow artifacts.

### Option B: Local Android Studio
1. Open `apps/android` in **Android Studio Ladybug** or newer.
2. Let Gradle sync (downloads Compose BOM, Material 3, and `tdlibx/td` AAR from JitPack).
3. Run on a device/emulator (Android 8.0 / API 26+) or choose **Build → Build APK(s)**.

---

## 4. Connect Your Telegram Account

1. Visit [https://my.telegram.org](https://my.telegram.org) and sign in.
2. Open **API development tools** and create an app (avoid putting the word "Telegram" in the app title).
3. Copy your `api_id` and `api_hash`.
4. Open **GramDrive → Settings → Telegram**, enter your credentials and phone number, confirm the code (and 2FA password if enabled).
5. GramDrive automatically creates or attaches to your private **`TeleDrive` (`#teledrive-storage`)** channel.
6. *(Recommended)* Open **Settings → Encryption**, set a strong recovery passphrase, and save the downloaded `teledrive.keybackup` file in a safe place.
