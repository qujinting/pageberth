import Database from "better-sqlite3";
import { config } from "./config";

export const db = new Database(config.dbPath);
db.pragma("journal_mode = WAL");
db.pragma("synchronous = NORMAL");
db.pragma("foreign_keys = ON");
db.pragma("busy_timeout = 4000");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','editor','viewer')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS pages (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '未命名',
  parent_id TEXT NULL,
  position REAL NOT NULL DEFAULT 0,
  created_by TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER NULL
);
CREATE INDEX IF NOT EXISTS idx_pages_list ON pages(deleted_at, position);

CREATE TABLE IF NOT EXISTS assets (
  id TEXT PRIMARY KEY,
  object_key TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  width INTEGER NULL,
  height INTEGER NULL,
  status TEXT NOT NULL DEFAULT 'ready',
  created_by TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
  origin_share_id TEXT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS page_assets (
  page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (page_id, asset_id)
);

CREATE TABLE IF NOT EXISTS page_shares (
  id TEXT PRIMARY KEY,
  page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('view','edit')),
  token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  created_by TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER NULL
);
CREATE INDEX IF NOT EXISTS idx_shares_page ON page_shares(page_id, role, status);

CREATE TABLE IF NOT EXISTS yjs_docs (
  page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,
  state BLOB NOT NULL,
  updated_at INTEGER NOT NULL
);
`);

// v2 migrations (idempotent): recycle-bin deletion batch + content text index + version snapshots.
try {
  db.exec("ALTER TABLE pages ADD COLUMN deleted_batch TEXT NULL");
} catch {
  /* column already exists */
}
try {
  // Public sharing validity: NULL = never expires. When passed, only workspace administrators
  // (role = owner) may read or edit the page; public links remain stored so an admin can extend
  // the date or disable expiry again.
  db.exec("ALTER TABLE pages ADD COLUMN public_expires_at INTEGER NULL");
} catch {
  /* column already exists */
}
db.exec(`
CREATE TABLE IF NOT EXISTS page_search (
  page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,
  text TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS page_versions (
  id TEXT PRIMARY KEY,
  page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT '',
  state BLOB NOT NULL,
  reason TEXT NOT NULL DEFAULT 'auto',
  created_by TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_versions_page ON page_versions(page_id, created_at DESC);
CREATE TABLE IF NOT EXISTS page_templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '未命名',
  blocks_json TEXT NOT NULL,
  created_by TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
`);

export type Role = "owner" | "editor" | "viewer";
export type ShareRole = "view" | "edit";

export interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  role: Role;
  created_at: number;
  updated_at: number;
}

export interface PageRow {
  id: string;
  title: string;
  parent_id: string | null;
  position: number;
  created_by: string | null;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
  deleted_batch: string | null;
  public_expires_at: number | null;
}

export interface ShareRow {
  id: string;
  page_id: string;
  role: ShareRole;
  token_hash: string;
  status: "active" | "revoked";
  created_by: string | null;
  created_at: number;
  revoked_at: number | null;
}

export interface AssetRow {
  id: string;
  object_key: string;
  original_name: string;
  mime: string;
  size_bytes: number;
  width: number | null;
  height: number | null;
  status: string;
  created_by: string | null;
  origin_share_id: string | null;
  created_at: number;
}

export interface TemplateRow {
  id: string;
  name: string;
  description: string;
  title: string;
  blocks_json: string;
  created_by: string | null;
  created_at: number;
  updated_at: number;
}

export const now = () => Date.now();
