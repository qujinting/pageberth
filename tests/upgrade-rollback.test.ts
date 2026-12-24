import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  ROOT,
  TINY_PNG,
  api,
  createPage,
  encodeXmlTextState,
  queryDb,
  removeDir,
  resolveShare,
  setupAdmin,
  startTestApp,
  type TestApp,
  uploadImage,
} from "./helpers";

const PREVIOUS_TAG = "v0.6.0";

function run(command: string, args: string[], cwd: string): void {
  const result = spawnSync(command, args, { cwd, encoding: "utf8", windowsHide: true });
  if (result.error || result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed: ${result.error?.message ?? result.stderr ?? result.stdout}`);
  }
}

/** Materialize the previous release source exactly as tagged, using the workspace node_modules. */
function materializePreviousRelease(targetDir: string): void {
  fs.mkdirSync(targetDir, { recursive: true });
  const archive = path.join(path.dirname(targetDir), "previous-release.tar");
  run("git", ["archive", "--format=tar", "-o", archive, PREVIOUS_TAG, "package.json", "tsconfig.json", "server", "src/templates.ts"], ROOT);
  run("tar", ["-xf", archive, "-C", targetDir], path.dirname(targetDir));
  fs.rmSync(archive, { force: true });
  const pkg = JSON.parse(fs.readFileSync(path.join(targetDir, "package.json"), "utf8")) as { version: string };
  assert.equal(pkg.version, PREVIOUS_TAG.slice(1));
}

function activateCandidate(activeRuntime: string): void {
  // Mirrors the release runtime replacement: code and manifest are replaced, DATA_DIR is untouched.
  fs.rmSync(path.join(activeRuntime, "server"), { recursive: true, force: true });
  fs.cpSync(path.join(ROOT, "server"), path.join(activeRuntime, "server"), { recursive: true });
  fs.mkdirSync(path.join(activeRuntime, "src"), { recursive: true });
  fs.copyFileSync(path.join(ROOT, "src", "templates.ts"), path.join(activeRuntime, "src", "templates.ts"));
  fs.copyFileSync(path.join(ROOT, "package.json"), path.join(activeRuntime, "package.json"));
  fs.copyFileSync(path.join(ROOT, "tsconfig.json"), path.join(activeRuntime, "tsconfig.json"));
}

test(
  "real previous release upgrades to candidate, reopens idempotently, and restores previous runtime after failed health",
  { timeout: 180_000 },
  async (t) => {
    const dsh = path.join(ROOT, ".dsh");
    fs.mkdirSync(dsh, { recursive: true });
    const drillRoot = fs.mkdtempSync(path.join(dsh, "upgrade-drill-"));
    const activeRuntime = path.join(drillRoot, "active-runtime");
    const backupRuntime = path.join(drillRoot, "runtime-backup");
    const dataDir = path.join(drillRoot, "data");
    fs.mkdirSync(dataDir, { recursive: true });
    let app: TestApp | undefined;
    t.after(async () => {
      if (app) await app.stop();
      removeDir(drillRoot);
    });

    materializePreviousRelease(activeRuntime);
    const candidateVersion = (JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")) as { version: string }).version;
    assert.notEqual(candidateVersion, "0.6.0");

    t.diagnostic(`starting previous release ${PREVIOUS_TAG}`);
    app = await startTestApp({ rootDir: activeRuntime, dataDir, expectedVersion: "0.6.0" });
    const oldAdmin = await setupAdmin(app, "upgrade-admin@example.test");
    const page = await createPage(app, oldAdmin.cookie, `来自 ${PREVIOUS_TAG} 的文档`);
    const upload = await uploadImage(app, oldAdmin.cookie, page.id, { filename: "previous-release.png" });
    assert.equal(upload.status, 201, upload.text);
    const assetId = upload.data.id as string;

    const historyText = "v0.6.0 中保存的历史版本";
    const state = encodeXmlTextState(historyText);
    queryDb(app, (db) => {
      const t0 = Date.now();
      db.prepare("INSERT INTO yjs_docs (page_id, state, updated_at) VALUES (?, ?, ?)").run(page.id, state, t0);
      db.prepare("INSERT INTO page_search (page_id, text, updated_at) VALUES (?, ?, ?)").run(page.id, historyText, t0);
    });
    const versionRes = await api(app, "POST", `/api/pages/${page.id}/versions`, { cookie: oldAdmin.cookie, body: {} });
    assert.equal(versionRes.status, 201, versionRes.text);
    const versionId = versionRes.data.version.id as string;

    const shareRes = await api(app, "POST", `/api/pages/${page.id}/shares`, {
      cookie: oldAdmin.cookie,
      body: { role: "edit" },
    });
    assert.equal(shareRes.status, 201, shareRes.text);
    const shareToken = String(shareRes.data.share.url).split("/s/")[1];
    assert.ok(shareToken.length > 20);

    const countsBefore = queryDb(app, (db) => ({
      users: (db.prepare("SELECT COUNT(*) AS c FROM users").get() as { c: number }).c,
      pages: (db.prepare("SELECT COUNT(*) AS c FROM pages").get() as { c: number }).c,
      versions: (db.prepare("SELECT COUNT(*) AS c FROM page_versions").get() as { c: number }).c,
      assets: (db.prepare("SELECT COUNT(*) AS c FROM assets").get() as { c: number }).c,
      shares: (db.prepare("SELECT COUNT(*) AS c FROM page_shares").get() as { c: number }).c,
    }));
    assert.deepEqual(countsBefore, { users: 1, pages: 2, versions: 1, assets: 1, shares: 1 });
    await app.stop({ keepData: true });

    // Back up the previous runtime exactly as the native deployment does before replacing code.
    fs.cpSync(activeRuntime, backupRuntime, { recursive: true });

    t.diagnostic(`activating candidate ${candidateVersion}`);
    activateCandidate(activeRuntime);
    app = await startTestApp({ rootDir: activeRuntime, dataDir, expectedVersion: candidateVersion });
    const healthAfterUpgrade = await api(app, "GET", "/api/health");
    assert.equal(healthAfterUpgrade.data.version, candidateVersion);
    assert.equal(healthAfterUpgrade.data.db, "ok");

    // The previous runtime's persisted session, content, image, history and share survive the swap.
    const me = await api(app, "GET", "/api/auth/me", { cookie: oldAdmin.cookie });
    assert.equal(me.status, 200, me.text);
    assert.equal(me.data.user.email, "upgrade-admin@example.test");
    const migratedPage = await api(app, "GET", `/api/pages/${page.id}`, { cookie: oldAdmin.cookie });
    assert.equal(migratedPage.status, 200, migratedPage.text);
    assert.equal(migratedPage.data.page.title, `来自 ${PREVIOUS_TAG} 的文档`);
    const image = await api(app, "GET", `/api/assets/${assetId}/content`, { cookie: oldAdmin.cookie });
    assert.equal(image.status, 200);
    assert.deepEqual(image.bytes, TINY_PNG);
    const versions = await api(app, "GET", `/api/pages/${page.id}/versions`, { cookie: oldAdmin.cookie });
    assert.ok(versions.data.versions.some((v: any) => v.id === versionId));
    const shared = await resolveShare(app, shareToken);
    assert.equal(shared.data.role, "edit");
    assert.equal(shared.data.pageId, page.id);

    const dbHealth = queryDb(app, (db) => ({
      integrity: (db.prepare("PRAGMA integrity_check").get() as { integrity_check: string }).integrity_check,
      foreignKeys: db.prepare("PRAGMA foreign_key_check").all().length,
      counts: {
        users: (db.prepare("SELECT COUNT(*) AS c FROM users").get() as { c: number }).c,
        pages: (db.prepare("SELECT COUNT(*) AS c FROM pages").get() as { c: number }).c,
        versions: (db.prepare("SELECT COUNT(*) AS c FROM page_versions").get() as { c: number }).c,
        assets: (db.prepare("SELECT COUNT(*) AS c FROM assets").get() as { c: number }).c,
        shares: (db.prepare("SELECT COUNT(*) AS c FROM page_shares").get() as { c: number }).c,
      },
    }));
    assert.equal(dbHealth.integrity, "ok");
    assert.equal(dbHealth.foreignKeys, 0);
    assert.deepEqual(dbHealth.counts, countsBefore);
    await app.stop({ keepData: true });

    // Second startup of the same candidate: migrations/initialization are repeatable and data is stable.
    t.diagnostic("reopening upgraded data with candidate a second time");
    app = await startTestApp({ rootDir: activeRuntime, dataDir, expectedVersion: candidateVersion });
    const secondMe = await api(app, "GET", "/api/auth/me", { cookie: oldAdmin.cookie });
    assert.equal(secondMe.status, 200, secondMe.text);
    const reopened = queryDb(app, (db) => ({
      integrity: (db.prepare("PRAGMA integrity_check").get() as { integrity_check: string }).integrity_check,
      foreignKeys: db.prepare("PRAGMA foreign_key_check").all().length,
      users: (db.prepare("SELECT COUNT(*) AS c FROM users").get() as { c: number }).c,
      pages: (db.prepare("SELECT COUNT(*) AS c FROM pages").get() as { c: number }).c,
      versions: (db.prepare("SELECT COUNT(*) AS c FROM page_versions").get() as { c: number }).c,
      assets: (db.prepare("SELECT COUNT(*) AS c FROM assets").get() as { c: number }).c,
      shares: (db.prepare("SELECT COUNT(*) AS c FROM page_shares").get() as { c: number }).c,
    }));
    assert.equal(reopened.integrity, "ok");
    assert.equal(reopened.foreignKeys, 0);
    assert.deepEqual(
      { users: reopened.users, pages: reopened.pages, versions: reopened.versions, assets: reopened.assets, shares: reopened.shares },
      countsBefore,
    );
    await app.stop({ keepData: true });

    // Simulate an activation whose health endpoint never reports the expected new version.
    t.diagnostic("simulating failed candidate activation and restoring previous runtime");
    await assert.rejects(
      startTestApp({ rootDir: activeRuntime, dataDir, expectedVersion: "99.0.0", timeoutMs: 1800 }),
      /did not become healthy/,
    );

    // Roll back only the runtime directory; DATA_DIR is deliberately left in place.
    fs.rmSync(activeRuntime, { recursive: true, force: true });
    fs.cpSync(backupRuntime, activeRuntime, { recursive: true });
    app = await startTestApp({ rootDir: activeRuntime, dataDir, expectedVersion: "0.6.0" });
    const rolledBackHealth = await api(app, "GET", "/api/health");
    assert.equal(rolledBackHealth.data.version, "0.6.0");
    assert.equal(rolledBackHealth.data.ok, true);
    const rolledBackMe = await api(app, "GET", "/api/auth/me", { cookie: oldAdmin.cookie });
    assert.equal(rolledBackMe.status, 200, rolledBackMe.text);
    const rolledBackPage = await api(app, "GET", `/api/pages/${page.id}`, { cookie: oldAdmin.cookie });
    assert.equal(rolledBackPage.status, 200, rolledBackPage.text);
    const rolledBackImage = await api(app, "GET", `/api/assets/${assetId}/content`, { cookie: oldAdmin.cookie });
    assert.equal(rolledBackImage.status, 200);
    assert.deepEqual(rolledBackImage.bytes, TINY_PNG);
    const rolledBackShare = await resolveShare(app, shareToken);
    assert.equal(rolledBackShare.data.pageId, page.id);
    await app.stop({ keepData: true });
  },
);
