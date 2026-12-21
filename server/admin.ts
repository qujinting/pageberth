import fs from "node:fs";
import path from "node:path";
import { config } from "./config";
import { db } from "./db";
import { listAdminAudit, listSettings } from "./settings";
import { APP_VERSION } from "./version";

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
  let counts = { users: 0, admins: 0, pages: 0, versions: 0, assets: 0 };
  try {
    db.prepare("SELECT 1 AS ok").get();
    dbOk = true;
    const count = (sql: string) => (db.prepare(sql).get() as { c: number }).c;
    counts = {
      users: count("SELECT COUNT(*) AS c FROM users"),
      admins: count("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'"),
      pages: count("SELECT COUNT(*) AS c FROM pages WHERE deleted_at IS NULL"),
      versions: count("SELECT COUNT(*) AS c FROM page_versions"),
      assets: count("SELECT COUNT(*) AS c FROM assets"),
    };
  } catch {
    dbOk = false;
  }

  const memory = process.memoryUsage();
  const localUploads = dirStats(config.uploadsDir);
  const dbFileBytes = fileSize(config.dbPath) ?? 0;
  const walBytes = fileSize(`${config.dbPath}-wal`) ?? 0;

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
      driver: config.storageDriver,
      localUploads,
      oss: config.storageDriver === "oss" ? { region: config.oss.region, bucket: config.oss.bucket, endpoint: config.oss.endpoint || null } : null,
      uploadCeilingBytes: config.maxUploadBytes,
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
      coversLocalUploads: config.storageDriver === "local",
    },
    settings: listSettings(),
    audit: listAdminAudit(20),
  };
}
