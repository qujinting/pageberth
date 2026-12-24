import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import Database from "better-sqlite3";
import { config } from "./config";

/**
 * Standalone backup command, run by the native backup timer and Docker backup guard:
 *   node server-dist/backup.js
 * Creates a WAL-safe SQLite snapshot via SQLite's backup API, verifies integrity and prunes
 * old auto snapshots. It also writes a matching tar.gz archive of data/uploads/ because local
 * images may coexist with OSS-backed images in runtime-configurable storage. OSS objects stay
 * in their buckets (versioning / bucket backup is the operator's responsibility).
 *
 * Restore (stop the app first):
 *   node server-dist/backup.js --restore <snapshot.sqlite | snapshot-basename>
 */

function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function backupsDir(): string {
  return path.join(config.dataDir, "backups");
}

function uploadsArchiveName(sqliteName: string): string {
  return sqliteName.replace(/\.sqlite$/, "-uploads.tar.gz");
}

function countFiles(root: string): number {
  let count = 0;
  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) walk(path.join(dir, entry.name));
      else if (entry.isFile()) count += 1;
    }
  };
  walk(root);
  return count;
}

function runTar(args: string[], label: string): string {
  const result = spawnSync("tar", args, { encoding: "utf8", windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  if (result.error || result.status !== 0) {
    const reason = result.error ? result.error.message : (result.stderr || `exit ${result.status}`).trim().slice(0, 400);
    throw new Error(`${label} failed: ${reason}`);
  }
  return result.stdout || "";
}

function createUploadsArchive(sqliteName: string): { name: string; bytes: number; files: number } {
  const name = uploadsArchiveName(sqliteName);
  const dest = path.join(backupsDir(), name);
  fs.mkdirSync(config.uploadsDir, { recursive: true });
  const files = countFiles(config.uploadsDir);
  try {
    runTar(["-czf", dest, "-C", config.uploadsDir, "."], "archive local uploads");
    return { name, bytes: fs.statSync(dest).size, files };
  } catch (err) {
    try {
      fs.unlinkSync(dest);
    } catch {
      /* archive was not created */
    }
    throw err;
  }
}

async function createBackup(): Promise<void> {
  const backupRoot = backupsDir();
  fs.mkdirSync(backupRoot, { recursive: true });
  const base = `pageberth-auto-${stamp()}`;
  let filename = `${base}.sqlite`;
  let dest = path.join(backupRoot, filename);
  let n = 1;
  while (fs.existsSync(dest)) {
    filename = `${base}-${n++}.sqlite`;
    dest = path.join(backupRoot, filename);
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

  let uploads: { name: string; bytes: number; files: number } | null = null;
  try {
    uploads = createUploadsArchive(filename);
  } catch (err) {
    // Never report a successful backup when local images may exist but their archive is missing.
    try {
      fs.unlinkSync(dest);
    } catch {
      /* ignore */
    }
    throw err;
  }

  const keep = Math.max(2, Number(process.env.BACKUP_KEEP) || 14);
  const autoFiles = fs
    .readdirSync(backupRoot)
    // Keep recognizing legacy snapshots after the product rename.
    .filter((f) => /^(?:pageberth|superdoc)-auto-.*\.sqlite$/.test(f))
    .sort()
    .reverse();
  const kept = new Set(autoFiles.slice(0, keep));
  for (const old of autoFiles.slice(keep)) {
    try {
      fs.unlinkSync(path.join(backupRoot, old));
      for (const suffix of ["-shm", "-wal"]) {
        try {
          fs.unlinkSync(path.join(backupRoot, old + suffix));
        } catch {
          /* not present */
        }
      }
      const paired = uploadsArchiveName(old);
      try {
        fs.unlinkSync(path.join(backupRoot, paired));
      } catch {
        /* OSS-mode snapshot or legacy backup without an uploads archive */
      }
    } catch {
      /* best-effort retention */
    }
  }
  // Remove orphaned/old upload archives whose SQLite snapshot is no longer retained.
  for (const name of fs.readdirSync(backupRoot)) {
    if (!/^(?:pageberth|superdoc)-auto-.*-uploads\.tar\.gz$/.test(name)) continue;
    const sqliteName = name.replace(/-uploads\.tar\.gz$/, ".sqlite");
    if (kept.has(sqliteName) || fs.existsSync(path.join(backupRoot, sqliteName))) continue;
    try {
      fs.unlinkSync(path.join(backupRoot, name));
    } catch {
      /* best-effort retention */
    }
  }

  const uploadsSummary = uploads
    ? `uploads=${uploads.name} uploadsBytes=${uploads.bytes} uploadsFiles=${uploads.files}`
    : "uploads=archive-failed";
  console.log(
    `backup ok file=${filename} bytes=${fs.statSync(dest).size} pages=${counts.pages} users=${counts.users} versions=${counts.versions} integrity=${String(integrity)} kept=${Math.min(autoFiles.length, keep)} ${uploadsSummary}`,
  );
}

function resolveSnapshot(arg: string | undefined): string {
  if (!arg) throw new Error("usage: node server-dist/backup.js --restore <snapshot.sqlite | basename>");
  const candidates = path.isAbsolute(arg) ? [arg] : [path.resolve(backupsDir(), arg), path.resolve(process.cwd(), arg)];
  const found = candidates.find((p) => fs.existsSync(p) && fs.statSync(p).isFile());
  if (!found) throw new Error(`snapshot not found: ${arg}`);
  if (!found.endsWith(".sqlite")) throw new Error("restore expects a .sqlite snapshot file");
  return found;
}

function verifySnapshot(file: string): void {
  // Opening a WAL-mode snapshot read-only can create empty -shm/-wal companions. Remember which
  // sidecars already existed so verification does not pollute a self-contained backup directory.
  const sidecars = ["-shm", "-wal"];
  const preexisting = new Set(sidecars.filter((suffix) => fs.existsSync(file + suffix)));
  const snapshot = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const integrity = snapshot.pragma("integrity_check", { simple: true });
    if (integrity !== "ok") throw new Error(`snapshot integrity_check failed: ${String(integrity)}`);
    const required = ["users", "pages", "yjs_docs", "assets"];
    const present = new Set(
      (snapshot.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name),
    );
    for (const table of required) {
      if (!present.has(table)) throw new Error(`snapshot is missing required table: ${table}`);
    }
  } finally {
    snapshot.close();
    for (const suffix of sidecars) {
      if (preexisting.has(suffix)) continue;
      try {
        fs.unlinkSync(file + suffix);
      } catch {
        /* not created by verification */
      }
    }
  }
}

function extractUploads(archive: string, targetDir: string): number {
  const listing = runTar(["-tzf", archive], "inspect uploads archive");
  for (const raw of listing.split(/\r?\n/)) {
    const entry = raw.trim();
    if (!entry || entry === "." || entry === "./") continue;
    if (entry.startsWith("/") || entry.split("/").includes("..")) {
      throw new Error(`refusing unsafe archive entry: ${entry.slice(0, 160)}`);
    }
  }
  runTar(["-xzf", archive, "-C", targetDir], "extract uploads archive");
  return countFiles(targetDir);
}

/** Restore a SQLite snapshot and, when present, its paired local uploads archive. Stop the app first. */
function restoreBackup(arg: string | undefined): void {
  const snapshot = resolveSnapshot(arg);
  verifySnapshot(snapshot);

  const backupRoot = backupsDir();
  const archive = path.join(path.dirname(snapshot), uploadsArchiveName(path.basename(snapshot)));
  const hasArchive = fs.existsSync(archive);
  const restoreStamp = `${stamp()}-${process.pid}`;
  const stagedUploads = path.join(config.dataDir, `.uploads-restore-${restoreStamp}`);
  let extractedFiles = 0;
  if (hasArchive) {
    fs.mkdirSync(stagedUploads, { recursive: false });
    try {
      extractedFiles = extractUploads(archive, stagedUploads);
    } catch (err) {
      fs.rmSync(stagedUploads, { recursive: true, force: true });
      throw err;
    }
  }

  const stagedDb = `${config.dbPath}.restore-${restoreStamp}.tmp`;
  fs.copyFileSync(snapshot, stagedDb);
  try {
    fs.renameSync(stagedDb, config.dbPath);
  } catch (err) {
    try {
      fs.unlinkSync(stagedDb);
    } catch {
      /* ignore */
    }
    if (hasArchive) fs.rmSync(stagedUploads, { recursive: true, force: true });
    throw err;
  }
  for (const suffix of ["-wal", "-shm"]) {
    try {
      fs.unlinkSync(config.dbPath + suffix);
    } catch {
      /* not present */
    }
  }

  let previousUploads: string | null = null;
  if (hasArchive) {
    if (fs.existsSync(config.uploadsDir)) {
      previousUploads = `${config.uploadsDir}.pre-restore-${restoreStamp}`;
      fs.renameSync(config.uploadsDir, previousUploads);
    }
    try {
      fs.renameSync(stagedUploads, config.uploadsDir);
    } catch (err) {
      if (previousUploads) fs.renameSync(previousUploads, config.uploadsDir);
      throw err;
    }
  }

  const archiveSummary = hasArchive
    ? `uploads=restored uploadsFiles=${extractedFiles} archive=${path.basename(archive)}${previousUploads ? ` previousUploads=${path.basename(previousUploads)}` : ""}`
    : "uploads=not-in-backup";
  console.log(
    `restore ok database=${path.basename(snapshot)} bytes=${fs.statSync(config.dbPath).size} integrity=ok ${archiveSummary} backupDir=${backupRoot}`,
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args[0] === "--restore") {
    restoreBackup(args[1]);
    return;
  }
  await createBackup();
}

main().catch((err) => {
  console.error("backup failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
