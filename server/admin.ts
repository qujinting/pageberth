import fs from "node:fs";
import path from "node:path";
import { config } from "./config";
import { db } from "./db";
import { listAdminAudit, listSettings, writeAdminAudit, type AdminActor } from "./settings";
import { APP_VERSION } from "./version";
import { sha256Hex } from "./security";
import { getStorageAdminView } from "./storage";

function fileSize(file: string): number | null {
  try {
    return fs.statSync(file).size;
  } catch {
    return null;
  }
}

function dirStats(root: string): { files: number; bytes: number } {
  let files = 0;
  let bytes = 0;
  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        files += 1;
        bytes += fileSize(full) ?? 0;
      }
    }
  };
  walk(root);
  return { files, bytes };
}

function positiveIntEnv(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

/** Read-only operational snapshot for the optional same-process admin console. Never exposes secrets. */
export function getAdminOverview(startedAt: number) {
  const backupsDir = path.join(config.dataDir, "backups");
  let snapshotFiles: { name: string; size: number; createdAt: number }[] = [];
  try {
    snapshotFiles = fs
      .readdirSync(backupsDir)
      .filter((name) => /^pageberth-auto-.*\.sqlite$/.test(name))
      .map((name) => {
        const st = fs.statSync(path.join(backupsDir, name));
        return { name, size: st.size, createdAt: Math.round(st.mtimeMs) };
      })
      .sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    snapshotFiles = [];
  }
  let uploadsArchives = 0;
  let backupBytes = 0;
  try {
    for (const name of fs.readdirSync(backupsDir)) {
      const full = path.join(backupsDir, name);
      try {
        const st = fs.statSync(full);
        if (!st.isFile()) continue;
        backupBytes += st.size;
        if (/^pageberth-auto-.*-uploads\.tar\.gz$/.test(name)) uploadsArchives += 1;
      } catch {
        /* file rotated while reading */
      }
    }
  } catch {
    backupBytes = snapshotFiles.reduce((sum, f) => sum + f.size, 0);
  }

  let dbOk = false;
  let counts = { users: 0, admins: 0, pages: 0, activePages: 0, suspendedPages: 0, trashedPages: 0, versions: 0, assets: 0, publicShares: 0 };
  try {
    db.prepare("SELECT 1 AS ok").get();
    dbOk = true;
    const count = (sql: string) => (db.prepare(sql).get() as { c: number }).c;
    counts = {
      users: count("SELECT COUNT(*) AS c FROM users"),
      admins: count("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'"),
      pages: count("SELECT COUNT(*) AS c FROM pages WHERE deleted_at IS NULL"),
      activePages: count("SELECT COUNT(*) AS c FROM pages WHERE deleted_at IS NULL AND moderation_status = 'active'"),
      suspendedPages: count("SELECT COUNT(*) AS c FROM pages WHERE deleted_at IS NULL AND moderation_status <> 'active'"),
      trashedPages: count("SELECT COUNT(*) AS c FROM pages WHERE deleted_at IS NOT NULL"),
      versions: count("SELECT COUNT(*) AS c FROM page_versions"),
      assets: count("SELECT COUNT(*) AS c FROM assets"),
      publicShares: count(
        `SELECT COUNT(*) AS c FROM page_shares s JOIN pages p ON p.id = s.page_id
         WHERE s.status = 'active' AND s.role = 'view' AND p.deleted_at IS NULL AND p.moderation_status = 'active'`,
      ),
    };
  } catch {
    dbOk = false;
  }

  const memory = process.memoryUsage();
  const localUploads = dirStats(config.uploadsDir);
  const dbFileBytes = fileSize(config.dbPath) ?? 0;
  const walBytes = fileSize(`${config.dbPath}-wal`) ?? 0;
  const storageView = getStorageAdminView();
  const activeOss = storageView.writeKind === "oss" ? storageView.backends.find((b) => b.isWriteTarget) || null : null;

  return {
    generatedAt: Date.now(),
    app: {
      version: APP_VERSION,
      startedAt,
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
      node: process.version,
      production: config.isProd,
      publicOrigin: config.publicOrigin,
      rssBytes: memory.rss,
      heapUsedBytes: memory.heapUsed,
    },
    storage: {
      driver: storageView.writeKind,
      localUploads,
      oss: activeOss ? { region: activeOss.region, bucket: activeOss.bucket, endpoint: activeOss.endpoint || null } : null,
      uploadCeilingBytes: config.maxUploadBytes,
      writeBackendId: storageView.writeBackendId,
      writeBackendName: storageView.writeLabel,
      envLocked: storageView.envLocked,
      backendCount: storageView.backends.length,
    },
    database: {
      ok: dbOk,
      sizeBytes: dbFileBytes + walBytes,
      walBytes,
      counts,
    },
    backups: {
      directory: backupsDir,
      snapshots: snapshotFiles.length,
      uploadsArchives,
      totalBytes: backupBytes,
      latest: snapshotFiles[0] ?? null,
      keep: positiveIntEnv("BACKUP_KEEP", 14),
      intervalSeconds: positiveIntEnv("BACKUP_INTERVAL_SECONDS", 86400),
      coversLocalUploads: true,
    },
    settings: listSettings(),
    audit: listAdminAudit(20),
  };
}

export class AdminProjectError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = "AdminProjectError";
  }
}

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, "\\$&");
}

/** Pull the share token out of a pasted URL, relative path, or bare token. */
export function extractShareToken(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  const match = /(?:^|\/)s\/([A-Za-z0-9_-]{20,128})(?=[/?#]|$)/.exec(raw);
  if (match) return match[1];
  if (/^[A-Za-z0-9_-]{20,128}$/.test(raw)) return raw;
  return null;
}

export interface AdminProjectQuery {
  query?: string;
  status?: string;
  page?: number;
  pageSize?: number;
}

/** Metadata-only project inventory. Admin never receives document text or snapshot contents here. */
export function listAdminProjects(input: AdminProjectQuery) {
  const query = (input.query || "").trim().slice(0, 120);
  const status = input.status === "active" || input.status === "suspended" || input.status === "trashed" ? input.status : "all";
  const pageSize = Math.max(1, Math.min(100, Math.floor(Number(input.pageSize) || 20)));
  const requestedPage = Math.max(1, Math.floor(Number(input.page) || 1));
  const conds: string[] = [];
  const params: unknown[] = [];
  if (status === "active") conds.push("p.deleted_at IS NULL AND p.moderation_status = 'active'");
  if (status === "suspended") conds.push("p.deleted_at IS NULL AND p.moderation_status <> 'active'");
  if (status === "trashed") conds.push("p.deleted_at IS NOT NULL");
  if (query) {
    const pattern = `%${escapeLike(query)}%`;
    const clauses = [
      "p.title LIKE ? ESCAPE '\\'",
      "u.name LIKE ? ESCAPE '\\'",
      "u.email LIKE ? ESCAPE '\\'",
      "p.id LIKE ? ESCAPE '\\'",
    ];
    params.push(pattern, pattern, pattern, pattern);
    const shareToken = extractShareToken(query);
    if (shareToken) {
      clauses.push("EXISTS (SELECT 1 FROM page_shares ps WHERE ps.page_id = p.id AND ps.token_hash = ?)");
      params.push(sha256Hex(shareToken));
    }
    conds.push(`(${clauses.join(" OR ")})`);
  }
  const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
  const total = (
    db.prepare(`SELECT COUNT(*) AS c FROM pages p JOIN users u ON u.id = p.owner_id ${where}`).get(...params) as { c: number }
  ).c;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(requestedPage, pages);
  const rows = db
    .prepare(
      `SELECT p.id, p.title, p.parent_id, p.created_at, p.updated_at, p.deleted_at, p.moderation_status, p.public_expires_at,
              p.owner_id, u.name AS owner_name, u.email AS owner_email,
              COALESCE(length(y.state), 0) AS state_bytes,
              (SELECT COUNT(*) FROM page_versions v WHERE v.page_id = p.id) AS version_count,
              (SELECT COUNT(*) FROM page_assets pa WHERE pa.page_id = p.id) AS asset_count,
              (SELECT COUNT(*) FROM page_shares s WHERE s.page_id = p.id AND s.status = 'active' AND s.role = 'view') AS active_shares
       FROM pages p
       JOIN users u ON u.id = p.owner_id
       LEFT JOIN yjs_docs y ON y.page_id = p.id
       ${where}
       ORDER BY p.updated_at DESC, p.id DESC
       LIMIT ? OFFSET ?`,
    )
    .all(...params, pageSize, (page - 1) * pageSize) as Array<Record<string, any>>;
  const projects = rows.map((r) => ({
    id: r.id as string,
    title: r.title as string,
    parentId: r.parent_id as string | null,
    ownerId: r.owner_id as string,
    ownerName: r.owner_name as string,
    ownerEmail: r.owner_email as string,
    status: (r.deleted_at ? "trashed" : r.moderation_status === "active" ? "active" : "suspended") as "active" | "suspended" | "trashed",
    createdAt: r.created_at as number,
    updatedAt: r.updated_at as number,
    deletedAt: r.deleted_at as number | null,
    publicExpiresAt: r.public_expires_at as number | null,
    stateBytes: Number(r.state_bytes) || 0,
    versions: Number(r.version_count) || 0,
    assets: Number(r.asset_count) || 0,
    activeShares: Number(r.active_shares) || 0,
  }));
  const count = (sql: string) => (db.prepare(sql).get() as { c: number }).c;
  return {
    projects,
    total,
    page,
    pageSize,
    pages,
    query,
    status,
    summary: {
      all: count("SELECT COUNT(*) AS c FROM pages"),
      active: count("SELECT COUNT(*) AS c FROM pages WHERE deleted_at IS NULL AND moderation_status = 'active'"),
      suspended: count("SELECT COUNT(*) AS c FROM pages WHERE deleted_at IS NULL AND moderation_status <> 'active'"),
      trashed: count("SELECT COUNT(*) AS c FROM pages WHERE deleted_at IS NOT NULL"),
    },
  };
}

export function setAdminProjectStatus(id: string, desired: "active" | "suspended", actor: AdminActor) {
  const page = db
    .prepare("SELECT id, title, owner_id, deleted_at, moderation_status FROM pages WHERE id = ?")
    .get(id) as { id: string; title: string; owner_id: string; deleted_at: number | null; moderation_status: string } | undefined;
  if (!page) throw new AdminProjectError(404, "PROJECT_NOT_FOUND", "项目不存在");
  if (page.deleted_at) throw new AdminProjectError(409, "PROJECT_TRASHED", "回收站中的项目不能变更启用状态");
  const current = page.moderation_status === "active" ? "active" : "suspended";
  if (current !== desired) {
    db.prepare("UPDATE pages SET moderation_status = ? WHERE id = ?").run(desired === "active" ? "active" : "banned", id);
    writeAdminAudit(
      actor,
      desired === "suspended" ? "projects.suspend" : "projects.restore",
      id,
      `${desired === "suspended" ? "停用" : "恢复"}项目「${page.title.slice(0, 80)}」（所有者 ${page.owner_id}）`,
    );
  }
  return { id, title: page.title, status: desired };
}
