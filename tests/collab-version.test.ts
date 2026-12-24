import assert from "node:assert/strict";
import test from "node:test";
import WebSocket from "ws";
import * as Y from "yjs";
import { HocuspocusProvider } from "@hocuspocus/provider";
import {
  TINY_PNG,
  api,
  createMember,
  createPage,
  queryDb,
  removeDir,
  resolveShare,
  setupAdmin,
  sleep,
  startTestApp,
  tempDir,
  uploadImage,
  waitFor,
  type TestApp,
} from "./helpers";

function nodeText(node: any): string {
  if (node instanceof Y.XmlText) {
    return node
      .toDelta()
      .map((op: any) => (typeof op.insert === "string" ? op.insert : ""))
      .join("");
  }
  if (typeof node?.toArray === "function") return node.toArray().map(nodeText).join("");
  return "";
}

/** Read the visible text from the same "document-store" XmlFragment BlockNote edits. */
function liveText(doc: Y.Doc): string {
  return nodeText(doc.getXmlFragment("document-store"));
}

/** Append to the first paragraph's Y.XmlText, creating the minimal tree on first use. */
function appendToDocument(doc: Y.Doc, addition: string): void {
  doc.transact(() => {
    const fragment = doc.getXmlFragment("document-store");
    let paragraph = fragment.get(0);
    if (!(paragraph instanceof Y.XmlElement)) {
      paragraph = new Y.XmlElement("paragraph");
      fragment.insert(0, [paragraph]);
    }
    const p = paragraph as Y.XmlElement;
    let text = p.get(0);
    if (!(text instanceof Y.XmlText)) {
      text = new Y.XmlText();
      p.insert(0, [text]);
    }
    const t = text as Y.XmlText;
    const length = t
      .toDelta()
      .reduce((sum: number, op: any) => sum + (typeof op.insert === "string" ? op.insert.length : 0), 0);
    t.insert(length, addition);
  });
}

function storedText(app: Pick<TestApp, "dbPath">, pageId: string): string {
  return queryDb(app, (db) => {
    const row = db.prepare("SELECT state FROM yjs_docs WHERE page_id = ?").get(pageId) as { state: Buffer } | undefined;
    if (!row?.state?.length) return "";
    const doc = new Y.Doc();
    try {
      Y.applyUpdate(doc, new Uint8Array(row.state));
      return nodeText(doc.getXmlFragment("document-store"));
    } finally {
      doc.destroy();
    }
  }, true);
}

function searchText(app: Pick<TestApp, "dbPath">, pageId: string): string {
  return queryDb(app, (db) => {
    const row = db.prepare("SELECT text FROM page_search WHERE page_id = ?").get(pageId) as { text: string } | undefined;
    return row?.text ?? "";
  }, true);
}

interface LiveClient {
  doc: Y.Doc;
  provider: HocuspocusProvider;
  events: { authErrors: string[]; statuses: Array<number | string>; stateless: string[]; socket: string[] };
  destroy(): void;
}

/** A real HocuspocusProvider over the app's public WebSocket tunnel, carrying the browser's auth cookie. */
function connectClient(app: TestApp, options: { pageId: string; cookie: string; path?: string; doc?: Y.Doc }): LiveClient {
  const doc = options.doc ?? new Y.Doc();
  const events: LiveClient["events"] = { authErrors: [], statuses: [], stateless: [], socket: [] };
  const cookie = options.cookie;
  class CookieWebSocket extends WebSocket {
    constructor(address: string) {
      super(address, { headers: { Cookie: cookie } });
      this.on("open", () => events.socket.push("open"));
      this.on("error", (err) => events.socket.push(`error:${err.message}`));
      this.on("close", (code, reason) => events.socket.push(`close:${code}:${reason.toString()}`));
      this.on("unexpected-response", (_req, res) => events.socket.push(`unexpected-response:${res.statusCode}`));
    }
  }
  const provider = new HocuspocusProvider({
    url: `ws://127.0.0.1:${app.port}${options.path ?? "/collab"}`,
    name: options.pageId,
    document: doc,
    token: "",
    WebSocketPolyfill: CookieWebSocket,
    delay: 1000,
    minDelay: 1000,
    maxAttempts: 3,
    onMaxAttemptsFailed: ({ error }) => events.socket.push(`maxAttempts:${String(error)}`),
    onAuthenticationFailed: ({ reason }) => events.authErrors.push(reason),
    onStatus: ({ status }) => events.statuses.push(status),
    onStateless: ({ payload }) => events.stateless.push(String(payload)),
  });
  let destroyed = false;
  return {
    doc,
    provider,
    events,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      provider.destroy();
      doc.destroy();
    },
  };
}

async function waitForSync(client: LiveClient, app: TestApp, label: string): Promise<void> {
  const socket = (client.provider as any).configuration.websocketProvider;
  await waitFor(
    () => client.provider.isSynced,
    8000,
    `${label} synced (statuses=${client.events.statuses.join(",")}; authErrors=${client.events.authErrors.join(",")}; socket=${client.events.socket.join("|")}; wsStatus=${socket?.status}; shouldConnect=${socket?.shouldConnect}; raw=${Boolean(socket?.webSocket)}; attached=${client.provider.isAttached}; app=${app.logs().slice(-300)})`,
  );
}

test("two editors sync live, survive a full restart, and merge offline edits after reconnect", async (t) => {
  const dataDir = tempDir("pageberth-collab-");
  let app = await startTestApp({ dataDir });
  const clients: LiveClient[] = [];
  t.after(async () => {
    for (const client of clients) client.destroy();
    await app.stop();
    removeDir(dataDir);
  });
  const admin = await setupAdmin(app);
  const page = await createPage(app, admin.cookie, "Realtime and reconnect drill");
  const pageId = page.id as string;

  const alice = connectClient(app, { pageId, cookie: admin.cookie });
  const bob = connectClient(app, { pageId, cookie: admin.cookie });
  clients.push(alice, bob);
  await waitForSync(alice, app, "alice initial");
  await waitForSync(bob, app, "bob initial");

  appendToDocument(alice.doc, "First sentence from Alice.");
  await waitFor(() => liveText(bob.doc) === "First sentence from Alice.", 5000, `bob live update, got ${liveText(bob.doc)}`);
  appendToDocument(bob.doc, " Bob replies in place.");
  const combined = "First sentence from Alice. Bob replies in place.";
  await waitFor(() => liveText(alice.doc) === combined, 5000, `alice live update, got ${liveText(alice.doc)}`);

  // Debounced SQLite checkpoint and the search projection both contain the converged document.
  await waitFor(() => storedText(app, pageId) === combined, 6000, `stored Yjs state "${storedText(app, pageId)}"`);
  await waitFor(() => searchText(app, pageId) === combined, 5000, `search projection "${searchText(app, pageId)}"`);
  assert.equal(liveText(alice.doc), combined);

  for (const client of [alice, bob]) client.destroy();
  await app.stop({ keepData: true });
  app = await startTestApp({ dataDir });
  assert.equal(storedText(app, pageId), combined, "content survives process shutdown");

  // New process, fresh Y.Doc: the first sync comes entirely from the persisted SQLite state.
  const carol = connectClient(app, { pageId, cookie: admin.cookie });
  clients.push(carol);
  await waitForSync(carol, app, "carol after restart");
  await waitFor(() => liveText(carol.doc) === combined, 4000, `rehydrated text "${liveText(carol.doc)}"`);
  const dave = connectClient(app, { pageId, cookie: admin.cookie });
  clients.push(dave);
  await waitForSync(dave, app, "dave after restart");
  assert.equal(liveText(dave.doc), combined);

  appendToDocument(carol.doc, " Live after restart.");
  const afterRestart = `${combined} Live after restart.`;
  await waitFor(() => liveText(dave.doc) === afterRestart, 5000, `live post-restart delivery "${liveText(dave.doc)}"`);
  await waitFor(() => storedText(app, pageId) === afterRestart, 6000, `post-restart checkpoint "${storedText(app, pageId)}"`);

  // Drop Carol's transport, edit locally while offline, then reconnect the same Y.Doc.
  carol.provider.disconnect();
  await waitFor(() => !carol.provider.isSynced, 4000, "carol socket disconnected");
  const offlineEdit = " Written while offline.";
  appendToDocument(carol.doc, offlineEdit);
  assert.equal(liveText(carol.doc), afterRestart + offlineEdit);
  await sleep(250);
  assert.equal(liveText(dave.doc), afterRestart, "offline edits do not bypass the closed transport");
  await carol.provider.connect();
  await waitForSync(carol, app, "carol reconnected");
  const converged = afterRestart + offlineEdit;
  await waitFor(() => liveText(dave.doc) === converged, 6000, `dave merged offline edit "${liveText(dave.doc)}"`);
  await waitFor(() => liveText(carol.doc) === converged, 6000, `carol merged "${liveText(carol.doc)}"`);
  await waitFor(() => storedText(app, pageId) === converged, 6000, `merged checkpoint "${storedText(app, pageId)}"`);
  assert.equal(searchText(app, pageId), converged);
  const ownerRead = await api(app, "GET", `/api/pages/${pageId}`, { cookie: admin.cookie });
  assert.equal(ownerRead.status, 200);
  assert.equal(ownerRead.data.page.title, "Realtime and reconnect drill");
});

test("manual version restore rebroadcasts to connected editors and before_restore can undo it", async (t) => {
  const app = await startTestApp();
  const clients: LiveClient[] = [];
  t.after(async () => {
    for (const client of clients) client.destroy();
    await app.stop();
  });
  const admin = await setupAdmin(app);
  const page = await createPage(app, admin.cookie, "Original title for version one");
  const pageId = page.id as string;
  const owner = connectClient(app, { pageId, cookie: admin.cookie });
  const editor = connectClient(app, { pageId, cookie: admin.cookie });
  clients.push(owner, editor);
  await waitForSync(owner, app, "owner");
  await waitForSync(editor, app, "editor");

  const v1Text = "Baseline paragraph kept by version one.";
  appendToDocument(owner.doc, v1Text);
  await waitFor(() => liveText(editor.doc) === v1Text, 5000, "baseline visible to both editors");
  await waitFor(() => storedText(app, pageId) === v1Text, 6000, "baseline checkpoint");
  const manual = await api(app, "POST", `/api/pages/${pageId}/versions`, { cookie: admin.cookie });
  assert.equal(manual.status, 201, manual.text);
  assert.equal(manual.data.created, true);
  assert.equal(manual.data.version.reason, "manual");
  assert.equal(manual.data.version.title, "Original title for version one");
  const v1Id = manual.data.version.id as string;

  // Rename and append after the snapshot; both connected editors converge on the newer state.
  const renamed = await api(app, "PATCH", `/api/pages/${pageId}`, { cookie: admin.cookie, body: { title: "Temporary title after snapshot" } });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.data.page.title, "Temporary title after snapshot");
  appendToDocument(editor.doc, " Late addition that version one must replace.");
  const v2Text = `${v1Text} Late addition that version one must replace.`;
  await waitFor(() => liveText(owner.doc) === v2Text, 5000, "owner sees editor's newer content");
  await waitFor(() => liveText(editor.doc) === v2Text, 5000, "editor sees newer content");
  await waitFor(() => storedText(app, pageId) === v2Text, 6000, "newer checkpoint before restore");

  const restoreV1 = await api(app, "POST", `/api/pages/${pageId}/versions/${v1Id}/restore`, { cookie: admin.cookie });
  assert.equal(restoreV1.status, 200, restoreV1.text);
  assert.equal(restoreV1.data.ok, true);
  assert.equal(restoreV1.data.live, true, "the loaded room is restored in place");
  assert.equal(restoreV1.data.restoredFrom, v1Id);
  assert.equal(restoreV1.data.page.title, "Original title for version one");
  await waitFor(() => liveText(owner.doc) === v1Text, 6000, `owner converged to v1 "${liveText(owner.doc)}"`);
  await waitFor(() => liveText(editor.doc) === v1Text, 6000, `editor converged to v1 "${liveText(editor.doc)}"`);
  assert.deepEqual(clients.map((c) => c.events.authErrors), [[], []], "restore does not require a reconnect");
  assert.equal(storedText(app, pageId), v1Text, "live restore is committed immediately, not only after debounce");
  assert.equal(searchText(app, pageId), v1Text);

  const history = await api(app, "GET", `/api/pages/${pageId}/versions`, { cookie: admin.cookie });
  assert.equal(history.status, 200);
  assert.ok(history.data.versions.some((v: any) => v.id === v1Id && v.reason === "manual"));
  const safepoint = history.data.versions.find((v: any) => v.reason === "before_restore");
  assert.ok(safepoint, "restore always records the pre-restore state");
  assert.equal(safepoint.title, "Temporary title after snapshot");
  const safepointDetail = await api(app, "GET", `/api/pages/${pageId}/versions/${safepoint.id}`, { cookie: admin.cookie });
  assert.equal(safepointDetail.status, 200);
  assert.ok(safepointDetail.data.version.stateBase64.length > 0);

  // The automatic safety snapshot reverts both content and title, without another manual-save cooldown.
  const undoRestore = await api(app, "POST", `/api/pages/${pageId}/versions/${safepoint.id}/restore`, { cookie: admin.cookie });
  assert.equal(undoRestore.status, 200, undoRestore.text);
  assert.equal(undoRestore.data.live, true);
  assert.equal(undoRestore.data.page.title, "Temporary title after snapshot");
  await waitFor(() => liveText(owner.doc) === v2Text, 6000, `owner recovered newer text "${liveText(owner.doc)}"`);
  await waitFor(() => liveText(editor.doc) === v2Text, 6000, `editor recovered newer text "${liveText(editor.doc)}"`);
  assert.equal(storedText(app, pageId), v2Text);
  assert.equal(searchText(app, pageId), v2Text);

  const finalVersions = await api(app, "GET", `/api/pages/${pageId}/versions`, { cookie: admin.cookie });
  assert.ok(finalVersions.data.versions.filter((v: any) => v.reason === "before_restore").length >= 2, "each restore leaves its own undo point");
  const rereadV1 = await api(app, "GET", `/api/pages/${pageId}/versions/${v1Id}`, { cookie: admin.cookie });
  assert.equal(rereadV1.status, 200);
  const v1State = Buffer.from(rereadV1.data.version.stateBase64, "base64");
  const decoded = new Y.Doc();
  try {
    Y.applyUpdate(decoded, new Uint8Array(v1State));
    assert.equal(liveText(decoded), v1Text, "the original snapshot itself is immutable");
  } finally {
    decoded.destroy();
  }
});

test("trash revokes public access, restores whole owned subtrees, and respects original parents", async (t) => {
  const app = await startTestApp();
  t.after(() => app.stop());
  const admin = await setupAdmin(app);
  const outsider = await createMember(app, admin.cookie, "trash-outsider@example.test", "Trash Outsider");
  const parent = await createPage(app, admin.cookie, "Trash parent");
  const childResponse = await api(app, "POST", "/api/pages", { cookie: admin.cookie, body: { title: "Trash child", parentId: parent.id } });
  assert.equal(childResponse.status, 201);
  const child = childResponse.data.page;
  const grandchildResponse = await api(app, "POST", "/api/pages", { cookie: admin.cookie, body: { title: "Trash grandchild", parentId: child.id } });
  assert.equal(grandchildResponse.status, 201);
  const grandchild = grandchildResponse.data.page;
  assert.equal(child.parentId, parent.id);
  assert.equal(grandchild.parentId, child.id);

  const share = await api(app, "POST", `/api/pages/${parent.id}/shares`, { cookie: admin.cookie, body: { role: "edit" } });
  assert.equal(share.status, 201);
  const shareToken = new URL(share.data.share.url).pathname.split("/").filter(Boolean)[1];
  const shareSession = await resolveShare(app, shareToken);
  assert.equal((await api(app, "GET", `/s/${shareToken}/api/page`, { cookie: shareSession.cookie })).status, 200);
  const uploaded = await uploadImage(app, admin.cookie, parent.id, { bytes: TINY_PNG });
  assert.equal(uploaded.status, 201);
  const assetId = uploaded.data.id as string;
  assert.equal((await api(app, "GET", `/api/assets/${assetId}/content`, { cookie: admin.cookie })).status, 200);

  const removed = await api(app, "DELETE", `/api/pages/${parent.id}`, { cookie: admin.cookie });
  assert.equal(removed.status, 200, removed.text);
  assert.deepEqual([...removed.data.deletedIds].sort(), [parent.id, child.id, grandchild.id].sort());
  for (const hidden of [parent.id, child.id, grandchild.id]) {
    assert.equal((await api(app, "GET", `/api/pages/${hidden}`, { cookie: admin.cookie })).status, 404);
  }
  const listed = await api(app, "GET", "/api/pages", { cookie: admin.cookie });
  const liveIds = listed.data.pages.map((p: any) => p.id);
  for (const hidden of [parent.id, child.id, grandchild.id]) assert.ok(!liveIds.includes(hidden));
  assert.equal((await api(app, "GET", `/api/assets/${assetId}/content`, { cookie: admin.cookie })).status, 404, "trashed page assets are not readable");
  assert.equal((await api(app, "GET", `/s/${shareToken}/api/page`, { cookie: shareSession.cookie })).status, 404, "trashing revokes the public link");
  assert.equal((await api(app, "POST", "/api/shares/resolve", { body: { token: shareToken } })).status, 404);

  const trash = await api(app, "GET", "/api/trash", { cookie: admin.cookie });
  assert.equal(trash.status, 200);
  assert.equal(trash.data.items.length, 1, "only the deleted subtree root is listed");
  assert.equal(trash.data.items[0].id, parent.id);
  assert.equal(trash.data.items[0].childCount, 2);
  const outsiderTrash = await api(app, "GET", "/api/trash", { cookie: outsider.cookie });
  assert.equal(outsiderTrash.status, 200);
  assert.deepEqual(outsiderTrash.data.items, []);
  assert.equal((await api(app, "POST", `/api/trash/${parent.id}/restore`, { cookie: outsider.cookie })).status, 404);
  assert.equal((await api(app, "DELETE", `/api/trash/${parent.id}`, { cookie: outsider.cookie })).status, 404);
  assert.equal((await api(app, "POST", `/api/trash/${child.id}/restore`, { cookie: admin.cookie })).status, 404, "a child cannot be restored out of its batch on its own");
  assert.equal(queryDb(app, (db) => (db.prepare("SELECT COUNT(*) AS n FROM pages WHERE id IN (?, ?, ?)").get(parent.id, child.id, grandchild.id) as any).n), 3, "failed restore attempts leave the batch intact");

  const restored = await api(app, "POST", `/api/trash/${parent.id}/restore`, { cookie: admin.cookie });
  assert.equal(restored.status, 200, restored.text);
  assert.equal(restored.data.page.id, parent.id);
  assert.equal(restored.data.page.parentId, null);
  assert.deepEqual([...restored.data.restoredIds].sort(), [parent.id, child.id, grandchild.id].sort());
  for (const visible of [parent.id, child.id, grandchild.id]) {
    assert.equal((await api(app, "GET", `/api/pages/${visible}`, { cookie: admin.cookie })).status, 200);
  }
  const links = queryDb(app, (db) => db.prepare("SELECT id, parent_id FROM pages WHERE id IN (?, ?, ?)").all(parent.id, child.id, grandchild.id) as any[]);
  const parentOf = new Map(links.map((row) => [row.id, row.parent_id]));
  assert.equal(parentOf.get(parent.id), null);
  assert.equal(parentOf.get(child.id), parent.id, "descendant parent links survive restore");
  assert.equal(parentOf.get(grandchild.id), child.id);
  assert.equal((await api(app, "GET", "/api/assets/" + assetId + "/content", { cookie: admin.cookie })).status, 200, "restored page regains its image");
  assert.equal((await api(app, "GET", `/s/${shareToken}/api/page`, { cookie: shareSession.cookie })).status, 404, "restoring a page does not silently reactivate revoked links");
  const reissued = await api(app, "POST", `/api/pages/${parent.id}/shares`, { cookie: admin.cookie, body: { role: "edit" } });
  assert.equal(reissued.status, 201);
  const reissuedToken = new URL(reissued.data.share.url).pathname.split("/").filter(Boolean)[1];
  assert.notEqual(reissuedToken, shareToken);
  const reissuedSession = await resolveShare(app, reissuedToken);
  assert.equal((await api(app, "GET", `/s/${reissuedToken}/api/page`, { cookie: reissuedSession.cookie })).status, 200);
  assert.deepEqual((await api(app, "GET", "/api/trash", { cookie: admin.cookie })).data.items, []);

  // Restoring a child whose former parent is still in the bin safely brings it back at root level.
  const otherParent = await createPage(app, admin.cookie, "Independently deleted parent");
  const orphanChildResponse = await api(app, "POST", "/api/pages", { cookie: admin.cookie, body: { title: "Restored without its parent", parentId: otherParent.id } });
  assert.equal(orphanChildResponse.status, 201);
  const orphanChild = orphanChildResponse.data.page;
  assert.equal((await api(app, "DELETE", `/api/pages/${orphanChild.id}`, { cookie: admin.cookie })).status, 200);
  assert.equal((await api(app, "DELETE", `/api/pages/${otherParent.id}`, { cookie: admin.cookie })).status, 200);
  const twoRoots = await api(app, "GET", "/api/trash", { cookie: admin.cookie });
  assert.deepEqual(twoRoots.data.items.map((i: any) => i.id).sort(), [otherParent.id, orphanChild.id].sort());
  const fallback = await api(app, "POST", `/api/trash/${orphanChild.id}/restore`, { cookie: admin.cookie });
  assert.equal(fallback.status, 200, fallback.text);
  assert.equal(fallback.data.page.parentId, null, "a still-trashed parent is not resurrected implicitly");
  const remainingTrash = await api(app, "GET", "/api/trash", { cookie: admin.cookie });
  assert.deepEqual(remainingTrash.data.items.map((i: any) => i.id), [otherParent.id]);

  // Permanent deletion removes only that owned trash batch, leaving its restored child and live parent untouched.
  const retired = await api(app, "DELETE", `/api/pages/${parent.id}`, { cookie: admin.cookie });
  assert.equal(retired.status, 200);
  assert.deepEqual([...retired.data.deletedIds].sort(), [parent.id, child.id, grandchild.id].sort());
  assert.equal((await api(app, "GET", `/api/pages/${child.id}`, { cookie: admin.cookie })).status, 404);
  assert.equal((await api(app, "DELETE", `/api/trash/${parent.id}`, { cookie: admin.cookie })).status, 200);
  const remainingIds = queryDb(app, (db) => db.prepare("SELECT id FROM pages WHERE id IN (?, ?, ?)").all(parent.id, child.id, grandchild.id) as any[]).map((row) => row.id);
  assert.deepEqual(remainingIds, []);
  assert.equal((await api(app, "GET", `/api/assets/${assetId}/content`, { cookie: admin.cookie })).status, 404);
  assert.equal((await api(app, "GET", `/api/pages/${orphanChild.id}`, { cookie: admin.cookie })).status, 200);
  assert.deepEqual((await api(app, "GET", "/api/trash", { cookie: admin.cookie })).data.items.map((i: any) => i.id), [otherParent.id]);
});
