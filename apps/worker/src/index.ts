/**
 * GramDrive Cloudflare Worker (Free Tier Ready)
 *
 * Provides:
 * - Shareable links with optional password, expiration, download limits, and brute-force protection
 * - Direct Bot API streaming proxy for shared files <= 20 MB (respects CF Worker 128 MB RAM limit via streams)
 * - Encrypted drive index snapshot sync in Cloudflare D1 (zero-knowledge: server never sees keys/names)
 * - Clean Material 3 Expressive HTML landing page at /s/:token
 */

export interface Env {
  DB: D1Database;
  APP_NAME?: string;
  CORS_ORIGIN?: string;
  TELEGRAM_BOT_TOKEN?: string;
  OWNER_API_SECRET?: string;
}

interface ShareRow {
  token: string;
  owner_hash: string;
  file_id: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  tg_chat_id: string | null;
  tg_message_id: number | null;
  tg_file_id: string | null;
  encrypted: number;
  password_hash: string | null;
  password_salt: string | null;
  expires_at: string | null;
  max_downloads: number | null;
  download_count: number;
  note: string | null;
  created_at: string;
}

const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 15;
const BOT_DOWNLOAD_LIMIT = 20 * 1024 * 1024;
const enc = new TextEncoder();

function corsHeaders(env: Env, origin: string | null): Record<string, string> {
  const allowed = env.CORS_ORIGIN || '*';
  const allowOrigin = allowed === '*' ? '*' : origin && allowed.split(',').map((s) => s.trim()).includes(origin) ? origin : allowed.split(',')[0].trim();
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Share-Password, X-Owner-Token',
    'Access-Control-Max-Age': '86400',
  };
}

function json(data: unknown, status: number, env: Env, origin: string | null): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders(env, origin),
    },
  });
}

function toHex(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i += 1;
  }
  return `${val < 10 && i > 0 ? val.toFixed(1) : Math.round(val)} ${units[i]}`;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(text));
  return toHex(digest);
}

async function hashPassword(password: string, saltHex?: string): Promise<{ hash: string; salt: string }> {
  const saltBytes = saltHex
    ? new Uint8Array(saltHex.match(/.{1,2}/g)!.map((b) => parseInt(b, 16)))
    : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations: 100_000 },
    key,
    256,
  );
  return { hash: toHex(bits), salt: toHex(saltBytes) };
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function generateToken(length = 18): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

async function getOwnerHash(request: Request, env: Env): Promise<string | null> {
  if (env.OWNER_API_SECRET) {
    const auth = request.headers.get('Authorization');
    if (auth !== `Bearer ${env.OWNER_API_SECRET}`) return null;
  }
  const ownerToken = request.headers.get('X-Owner-Token')?.trim();
  if (!ownerToken || ownerToken.length < 8) return null;
  return sha256Hex(`gramdrive-owner:${ownerToken}`);
}

async function checkAndRecordPassword(
  db: D1Database,
  row: ShareRow,
  ip: string,
  supplied: string | null,
): Promise<{ ok: boolean; status: number; error?: string }> {
  if (!row.password_hash || !row.password_salt) return { ok: true, status: 200 };

  const attempt = await db
    .prepare('SELECT attempts, locked_until FROM share_attempts WHERE token = ? AND ip = ?')
    .bind(row.token, ip)
    .first<{ attempts: number; locked_until: string | null }>();

  if (attempt?.locked_until && new Date(attempt.locked_until).getTime() > Date.now()) {
    return { ok: false, status: 429, error: 'Too many failed attempts. Please try again later.' };
  }

  if (!supplied) {
    return { ok: false, status: 401, error: 'Password required.' };
  }

  const derived = await hashPassword(supplied, row.password_salt);
  if (safeEqual(derived.hash, row.password_hash)) {
    await db.prepare('DELETE FROM share_attempts WHERE token = ? AND ip = ?').bind(row.token, ip).run();
    return { ok: true, status: 200 };
  }

  const nextAttempts = (attempt?.attempts ?? 0) + 1;
  const lockedUntil =
    nextAttempts >= MAX_ATTEMPTS ? new Date(Date.now() + LOCK_MINUTES * 60_000).toISOString() : null;

  await db
    .prepare(
      `INSERT INTO share_attempts (token, ip, attempts, locked_until, updated_at)
       VALUES (?, ?, ?, ?, datetime('now'))
       ON CONFLICT(token, ip) DO UPDATE SET attempts = ?, locked_until = ?, updated_at = datetime('now')`,
    )
    .bind(row.token, ip, nextAttempts, lockedUntil, nextAttempts, lockedUntil)
    .run();

  return {
    ok: false,
    status: lockedUntil ? 429 : 403,
    error: lockedUntil ? 'Too many failed attempts. Locked for 15 minutes.' : 'Incorrect password.',
  };
}

function isShareExpiredOrExhausted(row: ShareRow): string | null {
  if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) {
    return 'This share link has expired.';
  }
  if (row.max_downloads !== null && row.download_count >= row.max_downloads) {
    return 'This share link has reached its maximum download limit.';
  }
  return null;
}

function renderSharePage(row: ShareRow, appName: string, origin: string, error?: string): string {
  const safeName = escapeHtml(row.file_name);
  const safeMime = escapeHtml(row.mime_type);
  const safeNote = row.note ? escapeHtml(row.note) : '';
  const sizeLabel = formatBytes(row.size_bytes);
  const hasBotStream = Boolean(row.tg_file_id && row.size_bytes <= BOT_DOWNLOAD_LIMIT);
  const downloadUrl = `${origin}/api/shares/${encodeURIComponent(row.token)}/download`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${safeName} · ${escapeHtml(appName)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Inter', system-ui, -apple-system, sans-serif;
      background: #f0f4f9;
      color: #1f1f1f;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 24px;
    }
    .card {
      background: #ffffff;
      border-radius: 28px;
      padding: 36px;
      width: 100%;
      max-width: 460px;
      box-shadow: 0 2px 12px rgba(0,0,0,0.06), 0 0 1px rgba(0,0,0,0.12);
    }
    .brand { display: flex; align-items: center; gap: 10px; font-weight: 600; color: #0b57d0; margin-bottom: 24px; font-size: 15px; }
    .icon-box {
      width: 56px; height: 56px; border-radius: 16px; background: #c2e7ff; color: #001d35;
      display: grid; place-items: center; font-size: 24px; margin-bottom: 18px;
    }
    h1 { font-size: 20px; font-weight: 600; word-break: break-word; line-height: 1.35; margin-bottom: 8px; }
    .meta { color: #5f6368; font-size: 13px; display: flex; flex-wrap: wrap; gap: 8px 14px; margin-bottom: 20px; }
    .note { background: #f8fafd; border: 1px solid #e0e2ec; border-radius: 14px; padding: 12px 14px; font-size: 13px; color: #444746; margin-bottom: 20px; }
    .badge { display: inline-flex; align-items: center; gap: 4px; background: #e8f0fe; color: #0b57d0; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 500; margin-bottom: 16px; }
    .err { background: #fce8e6; color: #c5221f; padding: 12px 14px; border-radius: 12px; font-size: 13px; margin-bottom: 16px; }
    input {
      width: 100%; border: 1px solid #c4c7c5; border-radius: 12px; padding: 12px 14px;
      font-size: 14px; margin-bottom: 14px; outline: none; transition: border-color 0.15s;
    }
    input:focus { border-color: #0b57d0; box-shadow: 0 0 0 2px rgba(11,87,208,0.16); }
    button, a.btn {
      width: 100%; display: inline-flex; align-items: center; justify-content: center; gap: 8px;
      background: #0b57d0; color: #fff; border: none; border-radius: 999px;
      padding: 13px 20px; font-size: 14px; font-weight: 600; text-decoration: none; cursor: pointer;
    }
    button:hover, a.btn:hover { background: #0842a0; }
    .hint { font-size: 12px; color: #5f6368; margin-top: 16px; line-height: 1.5; text-align: center; }
  </style>
</head>
<body>
  <main class="card">
    <div class="brand">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="M8.5 3h7l5.5 9.5L17.5 19h-11L3 12.5 8.5 3z" fill="#0b57d0" opacity=".18"/><path d="M12 3l6.5 11.2h-5L12 11.4 8.5 17.5H3.5L12 3z" fill="#0b57d0"/><path d="M8.5 17.5h11L21 14.2H10.4L8.5 17.5z" fill="#1a73e8"/></svg>
      <span>${escapeHtml(appName)}</span>
    </div>
    <div class="icon-box">📄</div>
    ${row.encrypted ? '<div class="badge">🔒 End-to-end encrypted</div>' : ''}
    <h1>${safeName}</h1>
    <div class="meta">
      <span>${sizeLabel}</span>
      <span>•</span>
      <span>${safeMime}</span>
      ${row.expires_at ? `<span>• Expires ${escapeHtml(new Date(row.expires_at).toLocaleDateString())}</span>` : ''}
    </div>
    ${safeNote ? `<div class="note">${safeNote}</div>` : ''}
    ${error ? `<div class="err">${escapeHtml(error)}</div>` : ''}
    ${
      !error && row.password_hash
        ? `<form method="GET" action="${downloadUrl}">
             <input type="password" name="p" placeholder="Enter link password" required />
             <button type="submit">Unlock &amp; Download</button>
           </form>`
        : !error && hasBotStream
          ? `<a class="btn" href="${downloadUrl}">Download file</a>`
          : !error
            ? `<div class="note">This file exceeds the Telegram Bot API 20 MB direct-download cap (or no Bot token is configured). Open it directly in GramDrive, TeleDrive, or Teldra via MTProto to download at full speed.</div>`
            : ''
    }
    <p class="hint">Powered by Telegram storage &amp; Cloudflare Workers free tier.</p>
  </main>
</body>
</html>`;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    const appName = env.APP_NAME || 'GramDrive';

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(env, origin) });
    }

    try {
      // Health check
      if (url.pathname === '/api/health' && request.method === 'GET') {
        return json(
          {
            ok: true,
            app: appName,
            botStreamingEnabled: Boolean(env.TELEGRAM_BOT_TOKEN),
            botDownloadLimitBytes: BOT_DOWNLOAD_LIMIT,
            timestamp: new Date().toISOString(),
          },
          200,
          env,
          origin,
        );
      }

      // Create share link
      if (url.pathname === '/api/shares' && request.method === 'POST') {
        const ownerHash = await getOwnerHash(request, env);
        if (!ownerHash) return json({ error: 'Unauthorized: X-Owner-Token required.' }, 401, env, origin);

        const body = (await request.json()) as {
          fileId?: string;
          fileName?: string;
          mimeType?: string;
          sizeBytes?: number;
          tgChatId?: string | null;
          tgMessageId?: number | null;
          tgFileId?: string | null;
          encrypted?: boolean;
          password?: string | null;
          expiresAt?: string | null;
          maxDownloads?: number | null;
          note?: string | null;
        };

        if (!body.fileId || !body.fileName) {
          return json({ error: 'fileId and fileName are required.' }, 400, env, origin);
        }

        const token = generateToken(18);
        let passwordHash: string | null = null;
        let passwordSalt: string | null = null;
        if (body.password && body.password.trim().length > 0) {
          const hashed = await hashPassword(body.password.trim());
          passwordHash = hashed.hash;
          passwordSalt = hashed.salt;
        }

        await env.DB.prepare(
          `INSERT INTO share_links
           (token, owner_hash, file_id, file_name, mime_type, size_bytes, tg_chat_id, tg_message_id, tg_file_id, encrypted, password_hash, password_salt, expires_at, max_downloads, note)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
          .bind(
            token,
            ownerHash,
            body.fileId,
            body.fileName,
            body.mimeType || 'application/octet-stream',
            Math.max(0, Math.floor(body.sizeBytes ?? 0)),
            body.tgChatId ?? null,
            body.tgMessageId ?? null,
            body.tgFileId ?? null,
            body.encrypted ? 1 : 0,
            passwordHash,
            passwordSalt,
            body.expiresAt ?? null,
            body.maxDownloads ?? null,
            body.note?.slice(0, 400) ?? null,
          )
          .run();

        const shareUrl = `${url.origin}/s/${token}`;
        return json(
          {
            token,
            url: shareUrl,
            fileId: body.fileId,
            fileName: body.fileName,
            mimeType: body.mimeType || 'application/octet-stream',
            sizeBytes: body.sizeBytes ?? 0,
            hasPassword: Boolean(passwordHash),
            expiresAt: body.expiresAt ?? null,
            maxDownloads: body.maxDownloads ?? null,
            downloadCount: 0,
            createdAt: new Date().toISOString(),
            note: body.note ?? undefined,
          },
          201,
          env,
          origin,
        );
      }

      // List owner shares
      if (url.pathname === '/api/shares' && request.method === 'GET') {
        const ownerHash = await getOwnerHash(request, env);
        if (!ownerHash) return json({ error: 'Unauthorized' }, 401, env, origin);

        const result = await env.DB.prepare(
          'SELECT * FROM share_links WHERE owner_hash = ? ORDER BY created_at DESC LIMIT 200',
        )
          .bind(ownerHash)
          .all<ShareRow>();

        const shares = (result.results ?? []).map((row) => ({
          token: row.token,
          url: `${url.origin}/s/${row.token}`,
          fileId: row.file_id,
          fileName: row.file_name,
          mimeType: row.mime_type,
          sizeBytes: row.size_bytes,
          hasPassword: Boolean(row.password_hash),
          expiresAt: row.expires_at,
          maxDownloads: row.max_downloads,
          downloadCount: row.download_count,
          createdAt: row.created_at,
          note: row.note ?? undefined,
        }));
        return json({ shares }, 200, env, origin);
      }

      // Single share routes
      const shareMatch = url.pathname.match(/^\/api\/shares\/([A-Za-z0-9_-]+)(\/download)?$/);
      if (shareMatch) {
        const token = shareMatch[1];
        const isDownload = Boolean(shareMatch[2]);

        const row = await env.DB.prepare('SELECT * FROM share_links WHERE token = ?')
          .bind(token)
          .first<ShareRow>();
        if (!row) return json({ error: 'Share link not found.' }, 404, env, origin);

        if (request.method === 'DELETE' && !isDownload) {
          const ownerHash = await getOwnerHash(request, env);
          if (!ownerHash || ownerHash !== row.owner_hash) {
            return json({ error: 'Unauthorized' }, 401, env, origin);
          }
          await env.DB.prepare('DELETE FROM share_links WHERE token = ?').bind(token).run();
          await env.DB.prepare('DELETE FROM share_attempts WHERE token = ?').bind(token).run();
          return json({ ok: true }, 200, env, origin);
        }

        const expiredErr = isShareExpiredOrExhausted(row);
        if (expiredErr) return json({ error: expiredErr }, 410, env, origin);

        const ip = request.headers.get('CF-Connecting-IP') || '0.0.0.0';
        const suppliedPwd =
          request.headers.get('X-Share-Password') || url.searchParams.get('p') || null;

        if (!isDownload && request.method === 'GET') {
          if (row.password_hash && !suppliedPwd) {
            return json(
              {
                token: row.token,
                fileName: row.file_name,
                mimeType: row.mime_type,
                sizeBytes: row.size_bytes,
                encrypted: Boolean(row.encrypted),
                hasPassword: true,
                expiresAt: row.expires_at,
              },
              200,
              env,
              origin,
            );
          }
          const check = await checkAndRecordPassword(env.DB, row, ip, suppliedPwd);
          if (!check.ok) return json({ error: check.error }, check.status, env, origin);

          return json(
            {
              token: row.token,
              fileId: row.file_id,
              fileName: row.file_name,
              mimeType: row.mime_type,
              sizeBytes: row.size_bytes,
              encrypted: Boolean(row.encrypted),
              hasPassword: Boolean(row.password_hash),
              expiresAt: row.expires_at,
              downloadCount: row.download_count,
              maxDownloads: row.max_downloads,
              note: row.note,
              directStreamAvailable: Boolean(env.TELEGRAM_BOT_TOKEN && row.tg_file_id && row.size_bytes <= BOT_DOWNLOAD_LIMIT),
            },
            200,
            env,
            origin,
          );
        }

        if (isDownload && request.method === 'GET') {
          const check = await checkAndRecordPassword(env.DB, row, ip, suppliedPwd);
          if (!check.ok) return json({ error: check.error }, check.status, env, origin);

          if (!env.TELEGRAM_BOT_TOKEN || !row.tg_file_id) {
            return json(
              {
                error: 'Direct Bot API streaming is not configured for this file. Use GramDrive MTProto client to download.',
              },
              400,
              env,
              origin,
            );
          }
          if (row.size_bytes > BOT_DOWNLOAD_LIMIT) {
            return json(
              { error: 'File exceeds Telegram Bot API 20 MB download limit. Use MTProto client.' },
              413,
              env,
              origin,
            );
          }

          const metaRes = await fetch(
            `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/getFile?file_id=${encodeURIComponent(row.tg_file_id)}`,
          );
          const metaJson = (await metaRes.json()) as { ok: boolean; result?: { file_path?: string }; description?: string };
          if (!metaJson.ok || !metaJson.result?.file_path) {
            return json({ error: metaJson.description || 'Telegram getFile failed.' }, 502, env, origin);
          }

          const upstream = await fetch(
            `https://api.telegram.org/file/bot${env.TELEGRAM_BOT_TOKEN}/${metaJson.result.file_path}`,
          );
          if (!upstream.ok || !upstream.body) {
            return json({ error: 'Failed to stream file from Telegram.' }, 502, env, origin);
          }

          await env.DB.prepare('UPDATE share_links SET download_count = download_count + 1 WHERE token = ?')
            .bind(token)
            .run();

          return new Response(upstream.body, {
            status: 200,
            headers: {
              'Content-Type': row.mime_type || 'application/octet-stream',
              'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(row.file_name)}`,
              'Cache-Control': 'private, max-age=300',
              ...corsHeaders(env, origin),
            },
          });
        }
      }

      // Public Material 3 share page
      const pageMatch = url.pathname.match(/^\/s\/([A-Za-z0-9_-]+)$/);
      if (pageMatch && request.method === 'GET') {
        const token = pageMatch[1];
        const row = await env.DB.prepare('SELECT * FROM share_links WHERE token = ?')
          .bind(token)
          .first<ShareRow>();
        if (!row) {
          return new Response('Share link not found.', { status: 404, headers: { 'Content-Type': 'text/plain' } });
        }
        const expiredErr = isShareExpiredOrExhausted(row) ?? undefined;
        return new Response(renderSharePage(row, appName, url.origin, expiredErr), {
          status: expiredErr ? 410 : 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      }

      // Encrypted metadata sync snapshots
      if (url.pathname === '/api/sync/snapshot' && request.method === 'PUT') {
        const ownerHash = await getOwnerHash(request, env);
        if (!ownerHash) return json({ error: 'Unauthorized' }, 401, env, origin);

        const body = (await request.json()) as { driveKey?: string; encryptedBlob?: string };
        if (!body.driveKey || !body.encryptedBlob) {
          return json({ error: 'driveKey and encryptedBlob are required.' }, 400, env, origin);
        }
        if (body.encryptedBlob.length > 512_000) {
          return json({ error: 'Snapshot exceeds 512 KB limit.' }, 413, env, origin);
        }

        const keyHash = await sha256Hex(`${ownerHash}:${body.driveKey}`);
        await env.DB.prepare(
          `INSERT INTO sync_snapshots (drive_key, owner_hash, encrypted_blob, revision, updated_at)
           VALUES (?, ?, ?, 1, datetime('now'))
           ON CONFLICT(drive_key) DO UPDATE SET
             encrypted_blob = excluded.encrypted_blob,
             revision = revision + 1,
             updated_at = datetime('now')`,
        )
          .bind(keyHash, ownerHash, body.encryptedBlob)
          .run();

        return json({ ok: true }, 200, env, origin);
      }

      if (url.pathname === '/api/sync/snapshot' && request.method === 'GET') {
        const ownerHash = await getOwnerHash(request, env);
        if (!ownerHash) return json({ error: 'Unauthorized' }, 401, env, origin);

        const driveKey = url.searchParams.get('driveKey');
        if (!driveKey) return json({ error: 'driveKey query param required.' }, 400, env, origin);

        const keyHash = await sha256Hex(`${ownerHash}:${driveKey}`);
        const row = await env.DB.prepare(
          'SELECT encrypted_blob, revision, updated_at FROM sync_snapshots WHERE drive_key = ? AND owner_hash = ?',
        )
          .bind(keyHash, ownerHash)
          .first<{ encrypted_blob: string; revision: number; updated_at: string }>();

        if (!row) return json({ found: false }, 404, env, origin);
        return json(
          { found: true, encryptedBlob: row.encrypted_blob, revision: row.revision, updatedAt: row.updated_at },
          200,
          env,
          origin,
        );
      }

      return json({ error: 'Not found' }, 404, env, origin);
    } catch (err) {
      console.error('Worker error:', err);
      return json({ error: 'Internal server error' }, 500, env, origin);
    }
  },
};
