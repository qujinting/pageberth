import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import {
  TINY_PNG,
  api,
  createMember,
  createPage,
  login,
  queryDb,
  resolveShare,
  setupAdmin,
  startTestApp,
  uploadImage,
} from "./helpers";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const shareTokenOf = (url: string) => {
  const parts = new URL(url).pathname.split("/").filter(Boolean);
  assert.equal(parts[0], "s");
  return parts[1];
};

test("private documents and administrative surfaces enforce role boundaries", async (t) => {
  const app = await startTestApp();
  t.after(() => app.stop());
  const admin = await setupAdmin(app);
  const alice = await createMember(app, admin.cookie, "alice@example.test", "Alice");
  const bob = await createMember(app, admin.cookie, "bob@example.test", "Bob");
  const alicePage = await createPage(app, alice.cookie, "Alice private notes");
  const uploaded = await uploadImage(app, alice.cookie, alicePage.id);
  assert.equal(uploaded.status, 201);
  const assetId = uploaded.data.id as string;

  for (const pathname of ["/api/auth/me", "/api/pages", "/api/members", "/api/admin/users", "/api/admin/overview"]) {
    const res = await api(app, "GET", pathname);
    assert.equal(res.status, 401, `anonymous GET ${pathname}`);
  }
  assert.equal((await api(app, "PUT", "/api/admin/settings/mcp.enabled", { body: { value: false } })).status, 401);
  assert.equal((await uploadImage(app, "", alicePage.id)).status, 401);
  const mcpDisabled = await api(app, "POST", "/mcp", { headers: { Authorization: "Bearer ignored-while-disabled" }, body: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} } });
  assert.equal(mcpDisabled.status, 404);
  assert.equal(mcpDisabled.data.error, "MCP_DISABLED");

  // Personal content is owner-only: another member and the system administrator both see 404.
  for (const intruder of [bob, admin]) {
    assert.equal((await api(app, "GET", `/api/pages/${alicePage.id}`, { cookie: intruder.cookie })).status, 404);
    assert.equal((await api(app, "PATCH", `/api/pages/${alicePage.id}`, { cookie: intruder.cookie, body: { title: "tampered" } })).status, 404);
    assert.equal((await api(app, "DELETE", `/api/pages/${alicePage.id}`, { cookie: intruder.cookie })).status, 404);
    assert.equal((await api(app, "GET", `/api/assets/${assetId}/content`, { cookie: intruder.cookie })).status, 404);
    assert.equal((await api(app, "GET", `/api/pages/${alicePage.id}/shares`, { cookie: intruder.cookie })).status, 404);
    assert.equal((await api(app, "POST", `/api/pages/${alicePage.id}/shares`, { cookie: intruder.cookie, body: { role: "view" } })).status, 404);
    assert.equal((await api(app, "POST", `/api/pages/${alicePage.id}/shares/edit/rotate`, { cookie: intruder.cookie })).status, 404);
    const list = await api(app, "GET", "/api/pages", { cookie: intruder.cookie });
    assert.equal(list.status, 200);
    assert.ok(!list.data.pages.some((p: any) => p.id === alicePage.id), "page ids stay scoped to their owner");
    assert.ok(!JSON.stringify(list.data).includes("Alice private notes"));
  }
  assert.equal((await uploadImage(app, bob.cookie, alicePage.id)).status, 404);
  assert.equal((await api(app, "GET", `/api/pages/${alicePage.id}`, { cookie: alice.cookie })).status, 200);
  const ownAsset = await api(app, "GET", `/api/assets/${assetId}/content`, { cookie: alice.cookie });
  assert.equal(ownAsset.status, 200);
  assert.deepEqual(Buffer.from(ownAsset.bytes), TINY_PNG);
  assert.equal((await api(app, "GET", `/api/pages/${alicePage.id}`, { cookie: alice.cookie })).data.page.title, "Alice private notes");

  // Member sessions are rejected on every administrative surface, including the legacy /api/members alias.
  for (const pathname of ["/api/admin/users", "/api/members", "/api/admin/overview", "/api/admin/registration"]) {
    assert.equal((await api(app, "GET", pathname, { cookie: alice.cookie })).status, 403, `member GET ${pathname}`);
  }
  assert.equal((await api(app, "POST", "/api/admin/users", { cookie: alice.cookie, body: { email: "mallory@example.test", name: "Mallory", password: "another-password-123" } })).status, 403);
  assert.equal((await api(app, "POST", "/api/members", { cookie: alice.cookie, body: { email: "mallory2@example.test", name: "Mallory", password: "another-password-123" } })).status, 403);
  assert.equal((await api(app, "PUT", "/api/admin/settings/mcp.enabled", { cookie: alice.cookie, body: { value: true } })).status, 403);
  assert.equal((await api(app, "DELETE", `/api/admin/users/${bob.user.id}`, { cookie: alice.cookie })).status, 403);
  const memberAdminLogin = await api(app, "POST", "/api/admin/login", { body: { email: alice.user.email, password: "pageberth-test-password-2026" } });
  assert.equal(memberAdminLogin.status, 403);
  assert.equal(memberAdminLogin.data.error, "ADMIN_ONLY");

  // A successful member login does not gain a console session; the admin console cookie does.
  const adminConsole = await login(app, admin.user.email, "pageberth-test-password-2026", true);
  assert.equal((await api(app, "GET", "/api/admin/overview", { cookie: adminConsole.cookie })).status, 200);
  const adminUsers = await api(app, "GET", "/api/admin/users", { cookie: adminConsole.cookie });
  assert.equal(adminUsers.status, 200);
  assert.equal(adminUsers.data.members.length, 3);
  for (const member of adminUsers.data.members) assert.ok(!("password_hash" in member), "credential hashes never leave the database");
  const duplicate = await api(app, "POST", "/api/admin/users", {
    cookie: admin.cookie,
    body: { email: "ALICE@example.test", name: "Duplicate", password: "another-password-123" },
  });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.data.error, "EMAIL_TAKEN");

  // Administrators manage accounts but never set another user's password or remove the last administrator.
  const passwordEdit = await api(app, "PATCH", `/api/admin/users/${alice.user.id}`, {
    cookie: admin.cookie,
    body: { password: "replacement-password-456" },
  });
  assert.equal(passwordEdit.status, 403);
  assert.equal(passwordEdit.data.error, "PASSWORD_SELF_SERVICE");
  assert.equal((await login(app, alice.user.email, "pageberth-test-password-2026")).user.id, alice.user.id, "original password still works");
  const demote = await api(app, "PATCH", `/api/admin/users/${admin.user.id}`, { cookie: admin.cookie, body: { role: "member" } });
  assert.equal(demote.status, 409);
  assert.equal(demote.data.error, "LAST_ADMIN");
  const selfDelete = await api(app, "DELETE", `/api/admin/users/${admin.user.id}`, { cookie: admin.cookie });
  assert.equal(selfDelete.status, 409);
  assert.equal(selfDelete.data.error, "CANNOT_DELETE_SELF");
  assert.equal((await api(app, "GET", `/api/pages/${alicePage.id}/shares`, { cookie: alice.cookie })).status, 200);
});

test("view and edit links enforce token binding, capability limits, rotation, revocation, and expiry", async (t) => {
  const app = await startTestApp();
  t.after(() => app.stop());
  const admin = await setupAdmin(app);
  const outsider = await createMember(app, admin.cookie, "outsider@example.test", "Outsider");
  const page = await createPage(app, admin.cookie, "Shared release checklist");
  const pageId = page.id as string;
  const sharesUrl = `/api/pages/${pageId}/shares`;

  const invalidRole = await api(app, "POST", sharesUrl, { cookie: admin.cookie, body: { role: "owner" } });
  assert.equal(invalidRole.status, 400);
  assert.equal(invalidRole.data.error, "BAD_SHARE_ROLE");
  const viewCreate = await api(app, "POST", sharesUrl, { cookie: admin.cookie, body: { role: "view" } });
  const editCreate = await api(app, "POST", sharesUrl, { cookie: admin.cookie, body: { role: "edit" } });
  assert.equal(viewCreate.status, 201);
  assert.equal(editCreate.status, 201);
  const viewToken = shareTokenOf(viewCreate.data.share.url);
  const editToken = shareTokenOf(editCreate.data.share.url);
  assert.notEqual(viewToken, editToken);
  assert.equal(new URL(viewCreate.data.share.url).pathname, `/s/${viewToken}`);
  assert.equal(new URL(editCreate.data.share.url).pathname, `/s/${editToken}`);
  const listed = await api(app, "GET", sharesUrl, { cookie: admin.cookie });
  assert.equal(listed.status, 200);
  assert.equal(shareTokenOf(listed.data.shares.view.url), viewToken);
  assert.equal(shareTokenOf(listed.data.shares.edit.url), editToken);
  assert.equal((await api(app, "GET", sharesUrl, { cookie: outsider.cookie })).status, 404);
  assert.equal((await api(app, "DELETE", `${sharesUrl}/view`, { cookie: outsider.cookie })).status, 404);
  assert.equal((await api(app, "POST", `${sharesUrl}/view/rotate`, { cookie: outsider.cookie })).status, 404);
  assert.equal((await api(app, "PUT", `/api/pages/${pageId}/public-expiry`, { cookie: outsider.cookie, body: { expiresAt: null } })).status, 404);

  // A share token only opens its own /s/<token> subtree; an unrelated cookie or another link's cookie is rejected.
  assert.equal((await api(app, "GET", `/s/${viewToken}/api/page`)).status, 401);
  const viewSession = await resolveShare(app, viewToken);
  const editSession = await resolveShare(app, editToken);
  const mismatched = await api(app, "GET", `/s/${viewToken}/api/page`, { cookie: editSession.cookie });
  assert.equal(mismatched.status, 401);
  assert.equal(mismatched.data.error, "SHARE_SESSION_MISSING");
  assert.equal((await api(app, "GET", `/s/${encodeURIComponent("not-a-real-token")}/api/page`, { cookie: viewSession.cookie })).status, 401);
  const invalidResolve = await api(app, "POST", "/api/shares/resolve", { body: { token: "not-a-real-token" } });
  assert.equal(invalidResolve.status, 404);
  assert.equal(invalidResolve.data.error, "SHARE_INACTIVE");

  const viewPage = await api(app, "GET", `/s/${viewToken}/api/page`, { cookie: viewSession.cookie });
  const editPage = await api(app, "GET", `/s/${editToken}/api/page`, { cookie: editSession.cookie });
  assert.equal(viewPage.status, 200);
  assert.equal(viewPage.data.id, pageId);
  assert.equal(viewPage.data.role, "view");
  assert.equal(viewPage.data.canEdit, false);
  assert.equal(editPage.status, 200);
  assert.equal(editPage.data.role, "edit");
  assert.equal(editPage.data.canEdit, true);
  for (const pathname of ["/api/pages", "/api/auth/me", `/api/pages/${pageId}`, `/api/pages/${pageId}/shares`]) {
    assert.equal((await api(app, "GET", pathname, { cookie: editSession.cookie })).status, 401, `share cookie must not authenticate ${pathname}`);
  }

  // Uploads are capability-checked by share role and remain bound to that shared page.
  const viewUpload = await uploadImage(app, viewSession.cookie, pageId, { shareToken: viewToken });
  assert.equal(viewUpload.status, 403);
  assert.equal(viewUpload.data.error, "SHARE_READ_ONLY");
  const editUpload = await uploadImage(app, editSession.cookie, pageId, { shareToken: editToken, bytes: TINY_PNG });
  assert.equal(editUpload.status, 201);
  const guestAssetId = editUpload.data.id as string;
  const binding = queryDb(app, (db) => db.prepare("SELECT a.created_by, a.origin_share_id, p.owner_id AS page_owner, p.deleted_at FROM assets a JOIN page_assets pa ON pa.asset_id = a.id JOIN pages p ON p.id = pa.page_id WHERE a.id = ?").get(guestAssetId) as any);
  assert.equal(binding.created_by, null);
  assert.equal(binding.origin_share_id, editCreate.data.share.id);
  assert.equal(binding.page_owner, admin.user.id);
  assert.equal(binding.deleted_at, null);
  const guestRead = await api(app, "GET", `/s/${editToken}/api/assets/${guestAssetId}/content`, { cookie: editSession.cookie });
  assert.equal(guestRead.status, 200);
  assert.deepEqual(Buffer.from(guestRead.bytes), TINY_PNG);
  const viewRead = await api(app, "GET", `/s/${viewToken}/api/assets/${guestAssetId}/content`, { cookie: viewSession.cookie });
  assert.equal(viewRead.status, 200);
  assert.deepEqual(Buffer.from(viewRead.bytes), TINY_PNG);
  assert.equal((await api(app, "GET", `/s/${viewToken}/api/assets/${guestAssetId}/content`, { cookie: editSession.cookie })).status, 401);

  // Rotating one role invalidates its old token and cookie without disturbing the other role.
  const rotate = await api(app, "POST", `${sharesUrl}/edit/rotate`, { cookie: admin.cookie });
  assert.equal(rotate.status, 201);
  const rotatedToken = shareTokenOf(rotate.data.share.url);
  assert.notEqual(rotatedToken, editToken);
  assert.equal((await api(app, "GET", `/s/${editToken}/api/page`, { cookie: editSession.cookie })).status, 404);
  assert.equal((await api(app, "POST", "/api/shares/resolve", { body: { token: editToken } })).data.error, "SHARE_INACTIVE");
  const rotatedSession = await resolveShare(app, rotatedToken);
  assert.equal((await api(app, "GET", `/s/${rotatedToken}/api/page`, { cookie: rotatedSession.cookie })).status, 200);
  assert.equal((await api(app, "GET", `/s/${viewToken}/api/page`, { cookie: viewSession.cookie })).status, 200);
  const rotatedGuest = await uploadImage(app, rotatedSession.cookie, pageId, { shareToken: rotatedToken });
  assert.equal(rotatedGuest.status, 201);

  // Revoking removes only that role.
  assert.equal((await api(app, "DELETE", `${sharesUrl}/view`, { cookie: admin.cookie })).status, 200);
  assert.equal((await api(app, "GET", `/s/${viewToken}/api/page`, { cookie: viewSession.cookie })).status, 404);
  assert.equal((await api(app, "POST", "/api/shares/resolve", { body: { token: viewToken } })).status, 404);
  assert.equal((await api(app, "GET", `/s/${rotatedToken}/api/page`, { cookie: rotatedSession.cookie })).status, 200);
  const afterRevoke = await api(app, "GET", sharesUrl, { cookie: admin.cookie });
  assert.equal(afterRevoke.data.shares.view, null);
  assert.equal(shareTokenOf(afterRevoke.data.shares.edit.url), rotatedToken);
  const ownerWithoutShareCookie = await api(app, "GET", `/s/${viewToken}/api/page`, { cookie: admin.cookie });
  assert.ok([401, 404].includes(ownerWithoutShareCookie.status), "the owner's member cookie does not revive a revoked link");

  // Expiry is owner-controlled; a past timestamp is rejected, elapsed time closes all public access, and clearing it reopens new links.
  const past = await api(app, "PUT", `/api/pages/${pageId}/public-expiry`, { cookie: admin.cookie, body: { expiresAt: Date.now() - 60_000 } });
  assert.equal(past.status, 400);
  assert.equal(past.data.error, "EXPIRY_IN_PAST");
  const expiresAt = Date.now() + 1500;
  const expiring = await api(app, "PUT", `/api/pages/${pageId}/public-expiry`, { cookie: admin.cookie, body: { expiresAt } });
  assert.equal(expiring.status, 200);
  assert.equal(expiring.data.publicExpiresAt, expiresAt);
  assert.equal((await api(app, "GET", `/s/${rotatedToken}/api/page`, { cookie: rotatedSession.cookie })).status, 200);
  let expiredStatus = 0;
  let expiredBody: any = null;
  for (let i = 0; i < 35; i++) {
    const probe = await api(app, "GET", `/s/${rotatedToken}/api/page`, { cookie: rotatedSession.cookie });
    if (probe.status === 410) {
      expiredStatus = probe.status;
      expiredBody = probe.data;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(expiredStatus, 410);
  assert.equal(expiredBody.error, "PUBLIC_EXPIRED");
  assert.equal((await api(app, "POST", "/api/shares/resolve", { body: { token: rotatedToken } })).status, 410);
  assert.equal((await uploadImage(app, rotatedSession.cookie, pageId, { shareToken: rotatedToken })).status, 410);
  const blockedRotate = await api(app, "POST", `${sharesUrl}/edit/rotate`, { cookie: admin.cookie });
  assert.equal(blockedRotate.status, 409);
  assert.equal(blockedRotate.data.error, "PUBLIC_EXPIRED");
  assert.equal((await api(app, "GET", `/api/pages/${pageId}`, { cookie: admin.cookie })).status, 200, "the owner keeps private access after public expiry");
  assert.equal((await api(app, "PUT", `/api/pages/${pageId}/public-expiry`, { cookie: admin.cookie, body: { expiresAt: null } })).status, 200);
  assert.equal((await api(app, "GET", `/s/${rotatedToken}/api/page`, { cookie: rotatedSession.cookie })).status, 200);
});

test("MCP rejects invalid credentials and confines tools by OAuth scope and document owner", async (t) => {
  const app = await startTestApp({ env: { MCP_ENABLED: "true" } });
  t.after(() => app.stop());
  const admin = await setupAdmin(app);
  const alice = await createMember(app, admin.cookie, "mcp-alice@example.test", "MCP Alice");
  const bob = await createMember(app, admin.cookie, "mcp-bob@example.test", "MCP Bob");
  const alicePrivate = await createPage(app, alice.cookie, "Alice MCP private root");
  const resource = `${app.baseUrl}/mcp`;
  const clientId = `cli_${randomUUID()}`;
  const now = Date.now();
  queryDb(app, (db) => {
    db.prepare("INSERT INTO oauth_clients (client_id, client_name, redirect_uris, token_endpoint_auth_method, grant_types, response_types, created_at) VALUES (?, ?, ?, 'none', ?, ?, ?)").run(
      clientId,
      "Authorization contract test client",
      JSON.stringify(["http://127.0.0.1/callback"]),
      JSON.stringify(["authorization_code"]),
      JSON.stringify(["code"]),
      now,
    );
    const insert = db.prepare("INSERT INTO oauth_tokens (id, token_hash, kind, grant_id, client_id, user_id, scope, resource, expires_at, created_at, last_used_at, revoked_at) VALUES (?, ?, 'access', ?, ?, ?, ?, ?, ?, ?, NULL, ?)");
    const issue = (token: string, userId: string, scope: string, expiresAt: number, revokedAt: number | null = null) => {
      insert.run(randomUUID(), sha256(token), randomUUID(), clientId, userId, scope, resource, expiresAt, now, revokedAt);
    };
    issue("pat_readonly_alice", alice.user.id, "docs.read", now + 3_600_000);
    issue("pat_create_bob", bob.user.id, "docs.read docs.create", now + 3_600_000);
    issue("pat_expired_alice", alice.user.id, "docs.read", now - 1);
    issue("pat_revoked_alice", alice.user.id, "docs.read docs.create", now + 3_600_000, now - 1);
    issue("pat_wrong_audience", bob.user.id, "docs.read docs.create", now + 3_600_000);
    db.prepare("UPDATE oauth_tokens SET resource = ? WHERE token_hash = ?").run("https://other-instance.invalid/mcp", sha256("pat_wrong_audience"));
  });

  const rpc = async (token: string | null, method: string, params: Record<string, unknown> = {}) => {
    const headers: Record<string, string> = { Accept: "application/json, text/event-stream" };
    if (token !== null) headers.Authorization = `Bearer ${token}`;
    const res = await api(app, "POST", "/mcp", { headers, body: { jsonrpc: "2.0", id: 1, method, params } });
    let payload: any = res.data;
    if (!payload || typeof payload === "string") {
      const dataLine = res.text.split(/\r?\n/).find((line) => line.startsWith("data:"));
      payload = dataLine ? JSON.parse(dataLine.slice(5).trim()) : undefined;
    }
    return { res, payload };
  };
  const tool = (name: string, args: Record<string, unknown> = {}) => rpc("pat_readonly_alice", "tools/call", { name, arguments: args });

  const missing = await api(app, "POST", "/mcp", { body: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} } });
  assert.equal(missing.status, 401);
  assert.equal(missing.data.error, "unauthorized");
  const challenge = missing.headers.get("www-authenticate") || "";
  assert.ok(challenge.startsWith("Bearer "), "401 advertises the Bearer challenge");
  assert.ok(challenge.includes('resource_metadata="'));
  for (const token of ["not-a-real-pat", "pat_expired_alice", "pat_revoked_alice", "pat_wrong_audience"]) {
    const rejected = await rpc(token, "tools/list");
    assert.equal(rejected.res.status, 401, token);
    assert.equal(rejected.res.data.error, "invalid_token", token);
    assert.ok((rejected.res.headers.get("www-authenticate") || "").includes('error="invalid_token"'), token);
  }

  const listed = await rpc("pat_readonly_alice", "tools/list");
  assert.equal(listed.res.status, 200, listed.res.text.slice(0, 300));
  assert.ok(listed.payload?.result?.tools?.some((entry: any) => entry.name === "docs_search"), `valid scoped bearer lists MCP tools: ${listed.res.text.slice(0, 1200)}`);

  // Bob uses his own token to create a private document. Alice's token must neither see it nor bypass her read-only scope.
  const aliceTools = await tool("docs_list_templates");
  assert.equal(aliceTools.res.status, 200);
  assert.notEqual(aliceTools.payload?.result?.isError, true, JSON.stringify(aliceTools.payload).slice(0, 400));
  const createDenied = await tool("docs_create_page", { title: "Should not exist", html: "<p>read-only token write attempt</p>" });
  assert.equal(createDenied.payload?.result?.isError, true);
  assert.ok(JSON.stringify(createDenied.payload?.result).includes("INSUFFICIENT_SCOPE"));
  assert.equal(queryDb(app, (db) => (db.prepare("SELECT COUNT(*) AS n FROM pages WHERE title = ?").get("Should not exist") as any).n), 0);

  const secretTitle = "MCP Bob confidential dossier 7f2a";
  const created = await rpc("pat_create_bob", "tools/call", { name: "docs_create_page", arguments: { title: secretTitle, html: "<p>Bob private body zebra-932</p>" } });
  assert.equal(created.res.status, 200, created.res.text.slice(0, 500));
  assert.notEqual(created.payload?.result?.isError, true, JSON.stringify(created.payload).slice(0, 500));
  const createdText = created.payload.result.content[0].text as string;
  const createdDoc = JSON.parse(createdText).page;
  assert.ok(createdDoc.docId);
  const bobRow = queryDb(app, (db) => db.prepare("SELECT owner_id FROM pages WHERE id = ?").get(createdDoc.docId) as any);
  assert.equal(bobRow.owner_id, bob.user.id, "MCP creation is attributed to the token's user");
  const ownRead = await rpc("pat_create_bob", "tools/call", { name: "docs_read", arguments: { docId: createdDoc.docId } });
  assert.notEqual(ownRead.payload?.result?.isError, true, "token owner can read the created document");
  assert.ok(ownRead.payload.result.content[0].text.includes("zebra-932"));

  const search = await tool("docs_search", { query: "zebra-932" });
  assert.notEqual(search.payload?.result?.isError, true);
  const searchData = JSON.parse(search.payload.result.content[0].text);
  assert.deepEqual(searchData.results, [], "another user's document never appears in search");
  const readOther = await tool("docs_read", { docId: createdDoc.docId });
  assert.equal(readOther.payload?.result?.isError, true);
  assert.ok(readOther.payload.result.content[0].text.includes("DOC_NOT_FOUND"));
  assert.ok(!readOther.payload.result.content[0].text.includes("zebra-932"), "cross-user reads do not leak document content");
  const createUnderOther = await rpc("pat_create_bob", "tools/call", { name: "docs_create_page", arguments: { title: "Hijacked child", html: "<p>child of another user's doc</p>", parentId: alicePrivate.id } });
  assert.equal(createUnderOther.payload?.result?.isError, true);
  assert.ok(createUnderOther.payload.result.content[0].text.includes("DOC_NOT_FOUND"));
  assert.equal(queryDb(app, (db) => (db.prepare("SELECT COUNT(*) AS n FROM pages WHERE title = ?").get("Hijacked child") as any).n), 0);
  const bobViaHttp = await api(app, "GET", `/api/pages/${createdDoc.docId}`, { cookie: bob.cookie });
  assert.equal(bobViaHttp.status, 200);
  const aliceViaHttp = await api(app, "GET", `/api/pages/${createdDoc.docId}`, { cookie: alice.cookie });
  assert.equal(aliceViaHttp.status, 404);
});
