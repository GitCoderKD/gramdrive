-- GramDrive Cloudflare D1 Schema (Free tier friendly)
-- Stores share links, brute-force protection counters, and optional encrypted drive index snapshots.
-- Zero file bytes are stored here; files live directly in your private Telegram channel.

CREATE TABLE IF NOT EXISTS share_links (
  token          TEXT PRIMARY KEY,
  owner_hash     TEXT NOT NULL,
  file_id        TEXT NOT NULL,
  file_name      TEXT NOT NULL,
  mime_type      TEXT NOT NULL,
  size_bytes     INTEGER NOT NULL DEFAULT 0,
  tg_chat_id     TEXT,
  tg_message_id  INTEGER,
  tg_file_id     TEXT,
  encrypted      INTEGER NOT NULL DEFAULT 0,
  password_hash  TEXT,
  password_salt  TEXT,
  expires_at     TEXT,
  max_downloads  INTEGER,
  download_count INTEGER NOT NULL DEFAULT 0,
  note           TEXT,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_share_links_owner ON share_links (owner_hash, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_share_links_file ON share_links (file_id);
CREATE INDEX IF NOT EXISTS idx_share_links_expires ON share_links (expires_at);

CREATE TABLE IF NOT EXISTS share_attempts (
  token        TEXT NOT NULL,
  ip           TEXT NOT NULL,
  attempts     INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  updated_at   TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (token, ip)
);

CREATE TABLE IF NOT EXISTS sync_snapshots (
  drive_key     TEXT PRIMARY KEY,
  owner_hash    TEXT NOT NULL,
  encrypted_blob TEXT NOT NULL,
  revision      INTEGER NOT NULL DEFAULT 1,
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_sync_owner ON sync_snapshots (owner_hash);
