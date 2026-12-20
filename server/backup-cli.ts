import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { config } from "./config";

/**
 * Standalone online backup command, run by the native backup timer:
 *   node server-dist/backup.js
 * Creates a WAL-safe snapshot via SQLite's backup API, verifies integrity and prunes old auto snapshots.
 */
function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

async function main() {
  const backupsDir = path.join(config.dataDir, "backups");
  fs.mkdirSync(backupsDir, { recursive: true });
  const base = `pageberth-auto-${stamp()}`;
  let filename = `${base}.sqlite`;
  let dest = path.join(backupsDir, filename);
  let n = 1;
  while (fs.existsSync(dest)) {
    filename = `${base}-${n++}.sqlite`;
    dest = path.join(backupsDir, filename);
  }
  const db = new Database(config.dbPath, { fileMustExist: true });
  try {
    await db.backup(dest);
  } finally {
    db.close();
  }
  const check = new Database(dest, { readonly: true, fileMustExist: true });
  let integrity: unknown;
  let counts = { pages: 0, users: 0, versions: 0 };
  try {
    integrity = check.pragma("integrity_check", { simple: true });
    counts = {
      pages: (check.prepare("SELECT COUNT(*) AS c FROM pages WHERE deleted_at IS NULL").get() as { c: number }).c,
      users: (check.prepare("SELECT COUNT(*) AS c FROM users").get() as { c: number }).c,
      versions: (check.prepare("SELECT COUNT(*) AS c FROM page_versions").get() as { c: number }).c,
    };
  } finally {
    check.close();
  }
  // Opening a WAL-mode snapshot even read-only can leave empty -shm/-wal companions; remove them
  // so each backup is a single self-contained .sqlite file.
  for (const suffix of ["-shm", "-wal"]) {
    try {
      fs.unlinkSync(dest + suffix);
    } catch {
      /* not present */
    }
  }
  if (integrity !== "ok") {
    try {
      fs.unlinkSync(dest);
    } catch {
      /* ignore */
    }
    throw new Error(`backup integrity check failed: ${String(integrity)}`);
  }
  const keep = Math.max(2, Number(process.env.BACKUP_KEEP) || 14);
  const autoFiles = fs
    .readdirSync(backupsDir)
    // Keep recognizing legacy snapshots after the product rename.
    .filter((f) => /^(?:pageberth|superdoc)-auto-.*\.sqlite$/.test(f))
    .sort()
    .reverse();
  for (const old of autoFiles.slice(keep)) {
    try {
      fs.unlinkSync(path.join(backupsDir, old));
      for (const suffix of ["-shm", "-wal"]) {
        try {
          fs.unlinkSync(path.join(backupsDir, old + suffix));
        } catch {
          /* not present */
        }
      }
    } catch {
      /* best-effort retention */
    }
  }
  console.log(
    `backup ok file=${filename} bytes=${fs.statSync(dest).size} pages=${counts.pages} users=${counts.users} versions=${counts.versions} integrity=${String(integrity)} kept=${Math.min(autoFiles.length, keep)}`,
  );
}

main().catch((err) => {
  console.error("backup failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
