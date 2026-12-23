import Database from "better-sqlite3";
import { config } from "./config";

export const db = new Database(config.dbPath);
db.pragma("journal_mode = WAL");
db.pragma("synchronous = NORMAL");
db.pragma("busy_timeout = 4000");
// Table rebuild migrations temporarily recreate tables that are referenced by foreign keys.
// Integrity is checked explicitly below before the database is exposed to the rest of the app.
db.pragma("foreign_keys = OFF");

const INITIAL_SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin','member')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS pages (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '未命名',
  parent_id TEXT NULL,
  position REAL NOT NULL DEFAULT 0,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER NULL,
  deleted_batch TEXT NULL,
  public_expires_at INTEGER NULL,
  moderation_status TEXT NOT NULL DEFAULT 'active' CHECK (moderation_status IN ('active','banned'))
);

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

CREATE TABLE IF NOT EXISTS yjs_docs (
  page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,
  state BLOB NOT NULL,
  updated_at INTEGER NOT NULL
);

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

-- Side table keeps the latest-snapshot hash out of page_versions' large BLOB rows. Reading a
-- column stored after state in that table would still walk the BLOB's overflow pages.
CREATE TABLE IF NOT EXISTS page_version_hashes (
  version_id TEXT PRIMARY KEY REFERENCES page_versions(id) ON DELETE CASCADE,
  page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  state_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS page_templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '未命名',
  blocks_json TEXT NOT NULL,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS oauth_clients (
  client_id TEXT PRIMARY KEY,
  client_name TEXT NOT NULL,
  redirect_uris TEXT NOT NULL,
  token_endpoint_auth_method TEXT NOT NULL DEFAULT 'none',
  grant_types TEXT NOT NULL DEFAULT '["authorization_code","refresh_token"]',
  response_types TEXT NOT NULL DEFAULT '["code"]',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS oauth_codes (
  code_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  redirect_uri TEXT NOT NULL,
  scope TEXT NOT NULL,
  resource TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS oauth_tokens (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('access','refresh')),
  grant_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  resource TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER NULL,
  revoked_at INTEGER NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_by TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS email_verification_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL COLLATE NOCASE,
  purpose TEXT NOT NULL DEFAULT 'register' CHECK (purpose IN ('register')),
  code_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  invalidated_at INTEGER NULL,
  consumed_at INTEGER NULL
);

CREATE TABLE IF NOT EXISTS smtp_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  host TEXT NOT NULL,
  port INTEGER NOT NULL,
  secure INTEGER NOT NULL DEFAULT 0,
  username TEXT NOT NULL DEFAULT '',
  password_enc TEXT NOT NULL DEFAULT '',
  from_address TEXT NOT NULL,
  from_name TEXT NOT NULL DEFAULT '',
  updated_by TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
  updated_at INTEGER NOT NULL,
  last_test_at INTEGER NULL,
  last_test_ok INTEGER NULL,
  last_test_error TEXT NULL
);

CREATE TABLE IF NOT EXISTS admin_audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
  actor_email TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS storage_backends (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'oss' CHECK (kind IN ('oss')),
  region TEXT NOT NULL,
  bucket TEXT NOT NULL,
  endpoint TEXT NOT NULL DEFAULT '',
  internal_endpoint TEXT NOT NULL DEFAULT '',
  credentials_enc TEXT NOT NULL,
  access_key_hint TEXT NOT NULL,
  origin TEXT NOT NULL DEFAULT 'admin' CHECK (origin IN ('admin','env')),
  created_by TEXT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_test_at INTEGER NULL,
  last_test_ok INTEGER NULL,
  last_test_error TEXT NULL
);

CREATE TABLE IF NOT EXISTS storage_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  write_backend_id TEXT NOT NULL DEFAULT 'local',
  updated_by TEXT NULL,
  updated_at INTEGER NOT NULL
);
`;

db.exec(INITIAL_SCHEMA);

function tableSql(name: string): string {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) as { sql?: string } | undefined;
  return row?.sql || "";
}

function tableColumns(name: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${name})`).all() as { name: string }[];
  return new Set(rows.map((r) => r.name));
}

function fallbackOwnerId(): string | null {
  const row = db
    .prepare("SELECT id FROM users ORDER BY CASE role WHEN 'admin' THEN 0 ELSE 1 END, created_at ASC LIMIT 1")
    .get() as { id: string } | undefined;
  return row?.id ?? null;
}

// v4 migration: each asset records the storage backend that received its bytes. Existing rows
// default to local here; the storage runtime reassigns them to the imported env OSS profile when
// upgrading an instance that previously ran with STORAGE_DRIVER=oss.
if (!tableColumns("assets").has("storage_backend_id")) {
  db.exec("ALTER TABLE assets ADD COLUMN storage_backend_id TEXT NOT NULL DEFAULT 'local'");
}

// v3 migration: collapse owner/editor/viewer into admin/member. Existing editors and viewers
// become ordinary members with their own personal document space.
if (!tableSql("users").includes("'admin'")) {
  db.transaction(() => {
    db.exec(`
      CREATE TABLE users_v3 (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin','member')),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      INSERT INTO users_v3 (id, email, name, password_hash, role, created_at, updated_at)
      SELECT id, email, name, password_hash,
             CASE role WHEN 'owner' THEN 'admin' ELSE 'member' END,
             created_at, updated_at
      FROM users;
      DROP TABLE users;
      ALTER TABLE users_v3 RENAME TO users;
    `);
  })();
}

// v3 migration: pages belong to exactly one owner. Legacy pages with a missing created_by are
// assigned to the oldest administrator so no existing content becomes orphaned.
{
  const cols = tableColumns("pages");
  if (!cols.has("owner_id") || cols.has("created_by") || !cols.has("moderation_status")) {
    const hasDeletedBatch = cols.has("deleted_batch");
    const hasPublicExpiresAt = cols.has("public_expires_at");
    const pageCount = (db.prepare("SELECT COUNT(*) AS c FROM pages").get() as { c: number }).c;
    const fallback = fallbackOwnerId();
    if (pageCount > 0 && !fallback) throw new Error("cannot migrate pages: no user exists to own legacy pages");
    db.transaction(() => {
      db.exec(`
        CREATE TABLE pages_v3 (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL DEFAULT '未命名',
          parent_id TEXT NULL,
          position REAL NOT NULL DEFAULT 0,
          owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          deleted_at INTEGER NULL,
          deleted_batch TEXT NULL,
          public_expires_at INTEGER NULL,
          moderation_status TEXT NOT NULL DEFAULT 'active' CHECK (moderation_status IN ('active','banned'))
        );
      `);
      const deletedBatchExpr = hasDeletedBatch ? "deleted_batch" : "NULL";
      const expiresExpr = hasPublicExpiresAt ? "public_expires_at" : "NULL";
      db.prepare(
        `INSERT INTO pages_v3
           (id, title, parent_id, position, owner_id, created_at, updated_at, deleted_at, deleted_batch, public_expires_at, moderation_status)
         SELECT id, title, parent_id, position, COALESCE(created_by, ?), created_at, updated_at, deleted_at,
                ${deletedBatchExpr}, ${expiresExpr}, 'active'
         FROM pages`,
      ).run(fallback);
      db.exec("DROP TABLE pages; ALTER TABLE pages_v3 RENAME TO pages;");
    })();
  }
}

// v3 migration: custom templates become private to their owner instead of being workspace-wide.
{
  const cols = tableColumns("page_templates");
  if (!cols.has("owner_id") || cols.has("created_by")) {
    const templateCount = (db.prepare("SELECT COUNT(*) AS c FROM page_templates").get() as { c: number }).c;
    const fallback = fallbackOwnerId();
    if (templateCount > 0 && !fallback) throw new Error("cannot migrate templates: no user exists to own legacy templates");
    db.transaction(() => {
      db.exec(`
        CREATE TABLE page_templates_v3 (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          title TEXT NOT NULL DEFAULT '未命名',
          blocks_json TEXT NOT NULL,
          owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
      `);
      db.prepare(
        `INSERT INTO page_templates_v3 (id, name, description, title, blocks_json, owner_id, created_at, updated_at)
         SELECT id, name, description, title, blocks_json, COALESCE(created_by, ?), created_at, updated_at
         FROM page_templates`,
      ).run(fallback);
      db.exec("DROP TABLE page_templates; ALTER TABLE page_templates_v3 RENAME TO page_templates;");
    })();
  }
}

// Legacy editable links were already revoked by the v3 migration. From v0.5.0 owners may
// explicitly create new edit-role links again; active edit shares must survive restarts.

db.exec(`
DROP INDEX IF EXISTS idx_pages_list;
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_shares_page ON page_shares(page_id, role, status);
CREATE INDEX IF NOT EXISTS idx_versions_page ON page_versions(page_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_version_hashes_page ON page_version_hashes(page_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pages_owner_list ON pages(owner_id, deleted_at, position);
CREATE INDEX IF NOT EXISTS idx_pages_owner_updated ON pages(owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_templates_owner ON page_templates(owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_oauth_codes_expires ON oauth_codes(expires_at);
CREATE INDEX IF NOT EXISTS idx_oauth_tokens_hash ON oauth_tokens(token_hash);
CREATE INDEX IF NOT EXISTS idx_oauth_tokens_grant ON oauth_tokens(grant_id);
CREATE INDEX IF NOT EXISTS idx_oauth_tokens_user_client ON oauth_tokens(user_id, client_id);
CREATE INDEX IF NOT EXISTS idx_admin_audit_created ON admin_audit_log(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_assets_backend ON assets(storage_backend_id);
CREATE INDEX IF NOT EXISTS idx_email_codes_lookup ON email_verification_codes(email, purpose, id DESC);
CREATE INDEX IF NOT EXISTS idx_email_codes_created ON email_verification_codes(created_at);
`);

db.pragma("foreign_keys = ON");
const fkViolations = db.pragma("foreign_key_check") as Array<Record<string, unknown>>;
if (fkViolations.length > 0) {
  throw new Error(`SQLite foreign key check failed after migration: ${JSON.stringify(fkViolations)}`);
}

export type Role = "admin" | "member";
export type ShareRole = "view" | "edit";
export type PageModerationStatus = "active" | "banned";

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
  owner_id: string;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
  deleted_batch: string | null;
  public_expires_at: number | null;
  moderation_status: PageModerationStatus;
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
  storage_backend_id: string;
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
  owner_id: string;
  created_at: number;
  updated_at: number;
}

export const now = () => Date.now();
