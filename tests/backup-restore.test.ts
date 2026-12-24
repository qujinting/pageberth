import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import * as Y from "yjs";
import {
  TEST_PASSWORD,
  TEST_SECRET,
  TINY_PNG,
  api,
  createPage,
  encodeXmlTextState,
  login,
  queryDb,
  removeDir,
  runBackupCli,
  setupAdmin,
  startTestApp,
  tempDir,
  uploadImage,
} from "./helpers";
import { extractPlainTextFromDoc } from "../server/ytext";

interface MockOss {
  endpoint: string;
  objects: Map<string, Buffer>;
  calls: string[];
  close: () => Promise<void>;
}

/** In-memory S3-like PUT/GET/DELETE target for the real Aliyun OSS SDK probe. */
async function startMockOss(): Promise<MockOss> {
  const objects = new Map<string, Buffer>();
  const calls: string[] = [];
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = Buffer.concat(chunks);
    const key = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    calls.push(`${req.method} ${key}`);
    if (req.method === "PUT") {
      objects.set(key, body);
      res.writeHead(200, { ETag: '"pageberth-fixture-etag"' });
      res.end();
    } else if (req.method === "GET" || req.method === "HEAD") {
      const value = objects.get(key);
      if (!value) {
        res.writeHead(404, { "Content-Type": "application/xml" });
        res.end("<Error><Code>NoSuchKey</Code><Message>missing</Message></Error>");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/plain", "Content-Length": String(value.length) });
      res.end(req.method === "HEAD" ? undefined : value);
    } else if (req.method === "DELETE") {
      objects.delete(key);
      res.writeHead(204);
      res.end();
    } else {
      res.writeHead(405);
      res.end();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    endpoint: `http://127.0.0.1:${port}`,
    objects,
    calls,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}

function textOfState(stateBase64: string): string {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, Buffer.from(stateBase64, "base64"));
    return extractPlainTextFromDoc(doc);
  } finally {
    doc.destroy();
  }
}

test("backup and restore drill recovers database, history, local image and OSS credentials", { timeout: 120_000 }, async (t) => {
  const dataDir = tempDir("pageberth-restore-drill-");
  const mockOss = await startMockOss();
  let app = await startTestApp({ dataDir });
  t.after(async () => {
    await app.stop();
    await mockOss.close();
    removeDir(dataDir);
  });

  const admin = await setupAdmin(app, "restore-admin@example.test");
  const adminConsole = await login(app, "restore-admin@example.test", TEST_PASSWORD, true);
  const page = await createPage(app, admin.cookie, "恢复演练页");
  assert.equal(page.ownerId, admin.user.id);

  const upload = await uploadImage(app, admin.cookie, page.id, { filename: "restore-drill.png" });
  assert.equal(upload.status, 201, upload.text);
  const assetId = upload.data.id as string;
  const beforeImage = await api(app, "GET", `/api/assets/${assetId}/content`, { cookie: admin.cookie });
  assert.equal(beforeImage.status, 200);
  assert.deepEqual(beforeImage.bytes, TINY_PNG);

  const historyText = "备份时的历史正文：数据库、图片与历史版本都必须一起回来。";
  const currentText = "备份之后才写入的正文，应在恢复后消失。";
  const historicalState = encodeXmlTextState(historyText);
  const now = Date.now();
  queryDb(app, (db) => {
    db.prepare(
      `INSERT INTO yjs_docs (page_id, state, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(page_id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at`,
    ).run(page.id, historicalState, now);
    db.prepare(
      `INSERT INTO page_search (page_id, text, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(page_id) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at`,
    ).run(page.id, historyText, now);
  });
  const snapshotVersion = await api(app, "POST", `/api/pages/${page.id}/versions`, { cookie: admin.cookie, body: {} });
  assert.equal(snapshotVersion.status, 201, snapshotVersion.text);
  assert.equal(snapshotVersion.data.created, true);
  const versionId = snapshotVersion.data.version.id as string;

  const storageCreate = await api(app, "POST", "/api/admin/storage/oss", {
    cookie: adminConsole.cookie,
    body: {
      name: "恢复演练 OSS",
      region: "oss-cn-hangzhou",
      bucket: "pageberth-restore-fixture",
      endpoint: mockOss.endpoint,
      internalEndpoint: "",
      accessKeyId: "LTAI-FixtureAccessKeyId",
      accessKeySecret: "fixture-secret-never-print",
    },
  });
  assert.equal(storageCreate.status, 201, storageCreate.text);
  const backendId = storageCreate.data.backend.id as string;
  const encryptedBefore = queryDb(
    app,
    (db) => (db.prepare("SELECT credentials_enc FROM storage_backends WHERE id = ?").get(backendId) as { credentials_enc: string }).credentials_enc,
    true,
  );
  assert.ok(encryptedBefore.length > 20);
  assert.ok(!encryptedBefore.includes("fixture-secret-never-print"), "credentials must be stored encrypted");

  t.diagnostic("creating SQLite snapshot and paired uploads archive");
  const backup = runBackupCli(dataDir);
  assert.equal(backup.status, 0, `${backup.stdout}\n${backup.stderr}`);
  assert.match(backup.stdout, /backup ok file=pageberth-auto-.*\.sqlite/);
  assert.match(backup.stdout, /pages=\d+ users=1 versions=\d+ integrity=ok/);
  assert.match(backup.stdout, /uploads=pageberth-auto-.*-uploads\.tar\.gz/);

  const backupDir = path.join(dataDir, "backups");
  const snapshotName = fs.readdirSync(backupDir).find((name) => /^pageberth-auto-.*\.sqlite$/.test(name));
  assert.ok(snapshotName, "SQLite snapshot should exist");
  const snapshotPath = path.join(backupDir, snapshotName);
  const archivePath = path.join(backupDir, snapshotName.replace(/\.sqlite$/, "-uploads.tar.gz"));
  assert.ok(fs.existsSync(archivePath));
  assert.ok(fs.statSync(archivePath).size > 0);

  // Stop the app and simulate a disaster: database gone, uploads replaced with a decoy,
  // and post-backup writes that must disappear after recovery.
  await app.stop({ keepData: true });
  for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(path.join(dataDir, `superdoc.db${suffix}`), { force: true });
  fs.rmSync(path.join(dataDir, "uploads"), { recursive: true, force: true });
  fs.mkdirSync(path.join(dataDir, "uploads"), { recursive: true });
  fs.writeFileSync(path.join(dataDir, "uploads", "decoy-only.txt"), "not part of the snapshot");

  t.diagnostic("restoring snapshot into the stopped isolated data directory");
  const restored = runBackupCli(dataDir, ["--restore", snapshotPath]);
  assert.equal(restored.status, 0, `${restored.stdout}\n${restored.stderr}`);
  assert.match(restored.stdout, /restore ok database=.*integrity=ok uploads=restored/);
  assert.ok(!fs.existsSync(path.join(dataDir, "uploads", "decoy-only.txt")));
  for (const suffix of ["-wal", "-shm"]) {
    assert.ok(!fs.existsSync(snapshotPath + suffix), `snapshot must be self-contained (${suffix})`);
  }

  app = await startTestApp({ dataDir });
  const after = await login(app, "restore-admin@example.test", TEST_PASSWORD);
  assert.equal(after.user.id, admin.user.id);

  const restoredPage = await api(app, "GET", `/api/pages/${page.id}`, { cookie: after.cookie });
  assert.equal(restoredPage.status, 200, restoredPage.text);
  assert.equal(restoredPage.data.page.title, "恢复演练页");

  const versions = await api(app, "GET", `/api/pages/${page.id}/versions`, { cookie: after.cookie });
  assert.equal(versions.status, 200, versions.text);
  assert.ok(versions.data.versions.some((v: any) => v.id === versionId && v.reason === "manual"));
  const version = await api(app, "GET", `/api/pages/${page.id}/versions/${versionId}`, { cookie: after.cookie });
  assert.equal(version.status, 200, version.text);
  assert.match(textOfState(version.data.version.stateBase64), /备份时的历史正文/);

  const restoredImage = await api(app, "GET", `/api/assets/${assetId}/content`, { cookie: after.cookie });
  assert.equal(restoredImage.status, 200, restoredImage.text);
  assert.deepEqual(restoredImage.bytes, TINY_PNG);

  const restoredConsole = await login(app, "restore-admin@example.test", TEST_PASSWORD, true);
  mockOss.calls.length = 0;
  const ossTest = await api(app, "POST", `/api/admin/storage/oss/${backendId}/test`, {
    cookie: restoredConsole.cookie,
    body: {},
  });
  assert.equal(ossTest.status, 200, ossTest.text);
  assert.equal(ossTest.data.ok, true);
  assert.ok(mockOss.calls.some((call) => call.startsWith("PUT /assets/.pageberth-probes/")), mockOss.calls.join("\n"));
  assert.ok(mockOss.calls.some((call) => call.startsWith("GET /assets/.pageberth-probes/")), mockOss.calls.join("\n"));
  assert.ok(mockOss.calls.some((call) => call.startsWith("DELETE /assets/.pageberth-probes/")), mockOss.calls.join("\n"));

  const encryptedAfter = queryDb(
    app,
    (db) => (db.prepare("SELECT credentials_enc FROM storage_backends WHERE id = ?").get(backendId) as { credentials_enc: string }).credentials_enc,
    true,
  );
  assert.equal(encryptedAfter, encryptedBefore);
  assert.equal(queryDb(app, (db) => (db.prepare("PRAGMA integrity_check").get() as { integrity_check: string }).integrity_check, true), "ok");
  assert.equal(TEST_SECRET.length > 20, true);
});

test("restore rejects a corrupted snapshot before replacing live data", { timeout: 60_000 }, async (t) => {
  const dataDir = tempDir("pageberth-restore-reject-");
  const app = await startTestApp({ dataDir });
  t.after(async () => {
    await app.stop();
    removeDir(dataDir);
  });
  const admin = await setupAdmin(app, "restore-reject@example.test");
  const page = await createPage(app, admin.cookie, "不可被损坏快照覆盖");
  const backup = runBackupCli(dataDir);
  assert.equal(backup.status, 0, `${backup.stdout}\n${backup.stderr}`);
  const backupDir = path.join(dataDir, "backups");
  const snapshot = fs.readdirSync(backupDir).find((name) => /^pageberth-auto-.*\.sqlite$/.test(name));
  assert.ok(snapshot);
  const snapshotPath = path.join(backupDir, snapshot);
  const dbBefore = fs.readFileSync(path.join(dataDir, "superdoc.db"));

  // Flip bytes inside the SQLite header/pages while it is not open by the CLI.
  const damaged = Buffer.from(fs.readFileSync(snapshotPath));
  damaged.fill(0x7a, 100, Math.min(damaged.length, 1200));
  fs.writeFileSync(snapshotPath, damaged);
  const result = runBackupCli(dataDir, ["--restore", snapshotPath]);
  assert.notEqual(result.status, 0);
  assert.ok(fs.existsSync(path.join(dataDir, "superdoc.db")));
  assert.equal(fs.readFileSync(path.join(dataDir, "superdoc.db")).length, dbBefore.length);
  const stillThere = await api(app, "GET", `/api/pages/${page.id}`, { cookie: admin.cookie });
  assert.equal(stillThere.status, 200);
});
