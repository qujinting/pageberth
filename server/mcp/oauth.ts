import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { config } from "../config";
import { db, now, type UserRow } from "../db";
import {
  createSession,
  randomId,
  randomToken,
  rateLimit,
  sha256Hex,
  userFromRequest,
  verifyPassword,
} from "../security";

export const MCP_SCOPES = ["docs.read", "docs.create"] as const;
export const DEFAULT_MCP_SCOPE = MCP_SCOPES.join(" ");
export const BUILTIN_BRIDGE_CLIENT_ID = "superdoc-mcp-bridge";

const ACCESS_TTL_MS = 60 * 60 * 1000;
const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const CODE_TTL_MS = 5 * 60 * 1000;

export function mcpResourceUrl(): string {
  return `${config.publicOrigin}/mcp`;
}

interface OAuthClient {
  client_id: string;
  client_name: string;
  redirect_uris: string[];
  token_endpoint_auth_method: "none";
  grant_types: string[];
  response_types: string[];
}

const VIRTUAL_BRIDGE_CLIENT: OAuthClient = {
  client_id: BUILTIN_BRIDGE_CLIENT_ID,
  client_name: "SuperDoc 本地 MCP 连接器",
  redirect_uris: [],
  token_endpoint_auth_method: "none",
  grant_types: ["authorization_code", "refresh_token"],
  response_types: ["code"],
};

function getClient(clientId: string): OAuthClient | null {
  if (clientId === BUILTIN_BRIDGE_CLIENT_ID) return VIRTUAL_BRIDGE_CLIENT;
  const row = db.prepare("SELECT * FROM oauth_clients WHERE client_id = ?").get(clientId) as
    | { client_id: string; client_name: string; redirect_uris: string }
    | undefined;
  if (!row) return null;
  let redirectUris: string[] = [];
  try {
    const parsed = JSON.parse(row.redirect_uris);
    if (Array.isArray(parsed)) redirectUris = parsed.filter((x): x is string => typeof x === "string");
  } catch {
    return null;
  }
  return {
    client_id: row.client_id,
    client_name: row.client_name,
    redirect_uris: redirectUris,
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
  };
}

function isLoopbackHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]" || hostname === "::1";
}

function validRedirectUri(client: OAuthClient, raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.hash || url.username || url.password) return false;
  if (url.protocol === "https:") return client.redirect_uris.includes(raw);
  if (url.protocol === "http:" && isLoopbackHost(url.hostname)) {
    // Desktop/CLI OAuth uses an ephemeral loopback port. The bundled bridge is a public native
    // client and only accepts callbacks on its dedicated /callback path; dynamically registered
    // clients must match one of their registered URIs exactly.
    if (client.client_id === BUILTIN_BRIDGE_CLIENT_ID) return url.pathname === "/callback";
    return client.redirect_uris.includes(raw);
  }
  return false;
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const PAGE_STYLE = `
  :root { color-scheme: light dark; --accent:#d97757; --border:#e5dfd5; --muted:#777066; --bg:#faf8f4; --card:#fff; --text:#2f2c29; }
  @media (prefers-color-scheme: dark) { :root { --border:#3b3732; --muted:#a69f94; --bg:#1d1c1a; --card:#282623; --text:#efebe4; } }
  * { box-sizing:border-box; }
  body { margin:0; padding:32px 16px; background:var(--bg); color:var(--text); font:15px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif; }
  main { max-width:480px; margin:6vh auto 0; background:var(--card); border:1px solid var(--border); border-radius:16px; padding:28px; box-shadow:0 14px 40px rgba(47,44,41,.08); }
  .brand { display:flex; align-items:center; gap:10px; font-weight:700; font-size:18px; margin-bottom:18px; }
  .brand i { width:26px; height:26px; border-radius:8px; background:var(--accent); display:inline-block; }
  h1 { font-size:21px; margin:0 0 6px; }
  p { margin:8px 0; }
  .muted { color:var(--muted); font-size:13px; }
  .app { padding:12px 14px; border:1px solid var(--border); border-radius:10px; margin:16px 0; font-weight:600; }
  ul.scopes { padding:0; margin:12px 0 18px; list-style:none; }
  ul.scopes li { padding:9px 12px; background:rgba(217,119,87,.09); border-radius:9px; margin:7px 0; }
  label { display:block; margin:12px 0 5px; font-size:13px; color:var(--muted); }
  input { width:100%; padding:10px 12px; border:1px solid var(--border); border-radius:9px; background:transparent; color:inherit; font:inherit; }
  .actions { display:flex; gap:10px; justify-content:flex-end; margin-top:20px; }
  button, a.button { padding:10px 18px; border-radius:9px; border:1px solid var(--border); background:transparent; color:inherit; font:inherit; cursor:pointer; text-decoration:none; display:inline-block; }
  button.primary { background:#2f2c29; color:#fff; border-color:#2f2c29; }
  @media (prefers-color-scheme: dark) { button.primary { background:#efebe4; color:#1d1c1a; border-color:#efebe4; } }
  .error { color:#b94a3c; background:rgba(185,74,60,.1); border-radius:9px; padding:10px 12px; margin:12px 0; }
  code { background:rgba(127,127,127,.12); padding:1px 5px; border-radius:5px; word-break:break-all; }
`;

function page(title: string, body: string): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} · SuperDoc</title><style>${PAGE_STYLE}</style></head><body><main><div class="brand"><i></i>SuperDoc</div>${body}</main></body></html>`;
}

function htmlError(reply: FastifyReply, status: number, title: string, message: string) {
  return reply
    .code(status)
    .type("text/html; charset=utf-8")
    .header("Cache-Control", "no-store")
    .send(page(title, `<h1>${escapeHtml(title)}</h1><div class="error">${escapeHtml(message)}</div><p class="muted">你可以关闭此页面。</p>`));
}

interface AuthorizeParams {
  response_type: string;
  client_id: string;
  redirect_uri: string;
  scope: string;
  resource: string;
  state?: string;
  code_challenge: string;
  code_challenge_method: string;
}

function param(source: Record<string, unknown>, name: string): string {
  const value = source[name];
  return typeof value === "string" ? value : "";
}

function parseAuthorizeParams(source: Record<string, unknown>): AuthorizeParams {
  return {
    response_type: param(source, "response_type"),
    client_id: param(source, "client_id"),
    redirect_uri: param(source, "redirect_uri"),
    scope: param(source, "scope") || DEFAULT_MCP_SCOPE,
    resource: param(source, "resource") || mcpResourceUrl(),
    state: typeof source.state === "string" && source.state ? source.state : undefined,
    code_challenge: param(source, "code_challenge"),
    code_challenge_method: param(source, "code_challenge_method"),
  };
}

function authorizeError(p: AuthorizeParams): { status: number; title: string; message: string } | null {
  if (!p.client_id) return { status: 400, title: "授权请求无效", message: "缺少 client_id。" };
  const client = getClient(p.client_id);
  if (!client) return { status: 400, title: "应用未注册", message: "client_id 对应的应用不存在，请重新发起连接。" };
  if (!p.redirect_uri) return { status: 400, title: "授权请求无效", message: "缺少 redirect_uri。" };
  if (!validRedirectUri(client, p.redirect_uri)) {
    return { status: 400, title: "回调地址无效", message: "redirect_uri 与该应用登记的回调地址不一致。" };
  }
  if (p.response_type !== "code") return { status: 400, title: "授权请求无效", message: "仅支持 response_type=code。" };
  const scopes = p.scope.split(/\s+/).filter(Boolean);
  if (!scopes.length || scopes.some((s) => !(MCP_SCOPES as readonly string[]).includes(s))) {
    return { status: 400, title: "权限范围无效", message: `支持的权限范围为：${MCP_SCOPES.join("、")}。` };
  }
  if (p.code_challenge_method !== "S256" || !/^[A-Za-z0-9_-]{43,128}$/.test(p.code_challenge)) {
    return { status: 400, title: "授权请求无效", message: "需要有效的 PKCE code_challenge，且 code_challenge_method 必须为 S256。" };
  }
  if (p.resource !== mcpResourceUrl()) {
    return { status: 400, title: "资源地址不匹配", message: "授权请求中的 resource 与当前 SuperDoc 实例不一致。" };
  }
  if (p.state !== undefined && p.state.length > 1024) return { status: 400, title: "授权请求无效", message: "state 过长。" };
  return null;
}

function originalAuthorizeUrl(req: FastifyRequest): string {
  const raw = req.raw.url || "/oauth/authorize";
  return raw.startsWith("/oauth/authorize") ? raw : `/oauth/authorize${raw.includes("?") ? raw.slice(raw.indexOf("?")) : ""}`;
}

function hiddenParams(p: AuthorizeParams): string {
  const fields: [string, string | undefined][] = [
    ["response_type", p.response_type],
    ["client_id", p.client_id],
    ["redirect_uri", p.redirect_uri],
    ["scope", p.scope],
    ["resource", p.resource],
    ["state", p.state],
    ["code_challenge", p.code_challenge],
    ["code_challenge_method", p.code_challenge_method],
  ];
  return fields
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => `<input type="hidden" name="${name}" value="${escapeHtml(value)}">`)
    .join("");
}

function loginPage(returnTo: string, error = "", email = ""): string {
  return page(
    "登录后继续授权",
    `<h1>登录 SuperDoc</h1><p class="muted">授权前需要确认你的账号。登录只发生在当前 SuperDoc 实例。</p>
     ${error ? `<div class="error">${escapeHtml(error)}</div>` : ""}
     <form method="post" action="/oauth/login">
       <input type="hidden" name="return_to" value="${escapeHtml(returnTo)}">
       <label for="email">邮箱</label><input id="email" name="email" type="email" autocomplete="username" required value="${escapeHtml(email)}">
       <label for="password">密码</label><input id="password" name="password" type="password" autocomplete="current-password" required>
       <div class="actions"><button class="primary" type="submit">登录并继续</button></div>
     </form>`,
  );
}

function scopeDescription(scope: string): string {
  switch (scope) {
    case "docs.read":
      return "读取你可读的文档列表、搜索标题与正文、读取文档内容，以及读取模板和写作规范。";
    case "docs.create":
      return "以你的身份创建新的 SuperDoc 原生页面。不会修改、移动或删除已有页面。";
    default:
      return scope;
  }
}

function consentPage(client: OAuthClient, user: UserRow, p: AuthorizeParams): string {
  const scopes = p.scope.split(/\s+/).filter(Boolean);
  return page(
    "授权访问 SuperDoc",
    `<h1>允许「${escapeHtml(client.client_name)}」访问你的 SuperDoc？</h1>
     <p class="muted">当前账号：${escapeHtml(user.name)}（${escapeHtml(user.email)}）</p>
     <div class="app">${escapeHtml(client.client_name)}</div>
     <p>允许后，它将能够：</p>
     <ul class="scopes">${scopes.map((s) => `<li>${escapeHtml(scopeDescription(s))}</li>`).join("")}</ul>
     <p class="muted">授权绑定到当前 SuperDoc 实例。你可以随时在 SuperDoc 的「AI 连接」中查看并撤销。管理员也无法看到其他用户的私有文档。</p>
     <form method="post" action="/oauth/authorize/decision">
       ${hiddenParams(p)}
       <div class="actions">
         <button type="submit" name="decision" value="deny">取消</button>
         <button class="primary" type="submit" name="decision" value="allow">允许访问</button>
       </div>
     </form>`,
  );
}

export interface McpPrincipal {
  userId: string;
  email: string;
  name: string;
  role: string;
  clientId: string;
  clientName: string;
  grantId: string;
  scopes: string[];
  resource: string;
}

/** Validate an OAuth access token presented as an MCP bearer token. */
export function authenticateMcpBearer(header: string | string[] | undefined): McpPrincipal | null {
  const raw = Array.isArray(header) ? header[0] : header;
  if (!raw || !/^Bearer\s+/i.test(raw)) return null;
  const token = raw.replace(/^Bearer\s+/i, "").trim();
  return authenticateMcpAccessToken(token);
}

export function authenticateMcpAccessToken(token: string): McpPrincipal | null {
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT t.id, t.grant_id, t.client_id, t.user_id, t.scope, t.resource, t.expires_at, t.revoked_at,
              u.email, u.name, u.role
       FROM oauth_tokens t JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = ? AND t.kind = 'access'`,
    )
    .get(sha256Hex(token)) as
    | {
        id: string;
        grant_id: string;
        client_id: string;
        user_id: string;
        scope: string;
        resource: string;
        expires_at: number;
        revoked_at: number | null;
        email: string;
        name: string;
        role: string;
      }
    | undefined;
  const t = now();
  if (!row || row.revoked_at || row.expires_at <= t || row.resource !== mcpResourceUrl()) return null;
  // Keep the connected-app list useful without writing on every MCP message.
  db.prepare("UPDATE oauth_tokens SET last_used_at = ? WHERE id = ?").run(t, row.id);
  const client = getClient(row.client_id);
  return {
    userId: row.user_id,
    email: row.email,
    name: row.name,
    role: row.role,
    clientId: row.client_id,
    clientName: client?.client_name || row.client_id,
    grantId: row.grant_id,
    scopes: row.scope.split(/\s+/).filter(Boolean),
    resource: row.resource,
  };
}

function tokenExpiryCleanup(t: number): void {
  db.prepare("DELETE FROM oauth_codes WHERE expires_at < ?").run(t - 24 * 60 * 60 * 1000);
  db.prepare("DELETE FROM oauth_tokens WHERE expires_at < ?").run(t - 24 * 60 * 60 * 1000);
}

function issueTokenPair(clientId: string, userId: string, scope: string, resource: string, grantId: string, t: number) {
  const insert = db.prepare(
    `INSERT INTO oauth_tokens
       (id, token_hash, kind, grant_id, client_id, user_id, scope, resource, expires_at, created_at, last_used_at, revoked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)`,
  );
  const accessToken = randomToken(32);
  const refreshToken = randomToken(48);
  insert.run(randomId(), sha256Hex(accessToken), "access", grantId, clientId, userId, scope, resource, t + ACCESS_TTL_MS, t);
  insert.run(randomId(), sha256Hex(refreshToken), "refresh", grantId, clientId, userId, scope, resource, t + REFRESH_TTL_MS, t);
  return {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: Math.floor(ACCESS_TTL_MS / 1000),
    refresh_token: refreshToken,
    scope,
  };
}

function oauthJson(reply: FastifyReply, status: number, body: unknown) {
  return reply
    .code(status)
    .header("Cache-Control", "no-store")
    .header("Pragma", "no-cache")
    .type("application/json; charset=utf-8")
    .send(JSON.stringify(body));
}

function oauthError(reply: FastifyReply, status: number, error: string, description: string) {
  return oauthJson(reply, status, { error, error_description: description });
}

function verifyPkce(verifier: string, challenge: string): boolean {
  if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) return false;
  const expected = Buffer.from(createHash("sha256").update(verifier).digest("base64url"));
  const actual = Buffer.from(challenge);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** Register OAuth discovery, dynamic registration, browser consent, token and grant APIs. */
export function registerOAuth(app: FastifyInstance): void {
  const metadata = () => ({
    issuer: config.publicOrigin,
    authorization_endpoint: `${config.publicOrigin}/oauth/authorize`,
    token_endpoint: `${config.publicOrigin}/oauth/token`,
    registration_endpoint: `${config.publicOrigin}/oauth/register`,
    revocation_endpoint: `${config.publicOrigin}/oauth/revoke`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    scopes_supported: [...MCP_SCOPES],
    authorization_response_iss_parameter_supported: true,
  });
  const resourceMetadata = () => ({
    resource: mcpResourceUrl(),
    authorization_servers: [config.publicOrigin],
    scopes_supported: [...MCP_SCOPES],
    bearer_methods_supported: ["header"],
    resource_name: "SuperDoc MCP",
  });

  for (const path of [
    "/.well-known/oauth-authorization-server",
    "/.well-known/oauth-authorization-server/oauth",
    "/.well-known/openid-configuration",
  ]) {
    app.get(path, async (_req, reply) => oauthJson(reply, 200, metadata()));
  }
  for (const path of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) {
    app.get(path, async (_req, reply) => oauthJson(reply, 200, resourceMetadata()));
  }

  app.post("/oauth/register", async (req, reply) => {
    const b = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    if (b.token_endpoint_auth_method !== undefined && b.token_endpoint_auth_method !== "none") {
      return oauthError(reply, 400, "invalid_client_metadata", "仅支持公共客户端（token_endpoint_auth_method=none）。");
    }
    const redirectUris = Array.isArray(b.redirect_uris) ? b.redirect_uris : [];
    if (!redirectUris.length || redirectUris.length > 10 || redirectUris.some((u) => typeof u !== "string" || u.length > 2000)) {
      return oauthError(reply, 400, "invalid_redirect_uri", "redirect_uris 需要包含 1–10 个回调地址。");
    }
    for (const raw of redirectUris as string[]) {
      let url: URL;
      try {
        url = new URL(raw);
      } catch {
        return oauthError(reply, 400, "invalid_redirect_uri", `无效的回调地址：${raw}`);
      }
      if (url.hash || url.username || url.password) return oauthError(reply, 400, "invalid_redirect_uri", "回调地址不能包含片段或用户信息。");
      const https = url.protocol === "https:";
      const loopbackHttp = url.protocol === "http:" && isLoopbackHost(url.hostname);
      if (!https && !loopbackHttp) return oauthError(reply, 400, "invalid_redirect_uri", "回调地址必须使用 HTTPS，本机回环地址可使用 HTTP。");
    }
    const clientName = (typeof b.client_name === "string" ? b.client_name.trim() : "").slice(0, 100) || "MCP 客户端";
    const clientId = `sdoc_${randomToken(18)}`;
    const t = now();
    db.prepare(
      "INSERT INTO oauth_clients (client_id, client_name, redirect_uris, token_endpoint_auth_method, grant_types, response_types, created_at) VALUES (?, ?, ?, 'none', ?, ?, ?)",
    ).run(
      clientId,
      clientName,
      JSON.stringify(redirectUris),
      JSON.stringify(["authorization_code", "refresh_token"]),
      JSON.stringify(["code"]),
      t,
    );
    return oauthJson(reply, 201, {
      client_id: clientId,
      client_name: clientName,
      redirect_uris: redirectUris,
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      client_id_issued_at: Math.floor(t / 1000),
    });
  });

  app.get("/oauth/authorize", async (req, reply) => {
    const params = parseAuthorizeParams((req.query || {}) as Record<string, unknown>);
    const invalid = authorizeError(params);
    if (invalid) return htmlError(reply, invalid.status, invalid.title, invalid.message);
    const user = userFromRequest(req.raw);
    if (!user) {
      return reply.type("text/html; charset=utf-8").header("Cache-Control", "no-store").send(loginPage(originalAuthorizeUrl(req)));
    }
    const client = getClient(params.client_id)!;
    return reply.type("text/html; charset=utf-8").header("Cache-Control", "no-store").send(consentPage(client, user, params));
  });

  app.post("/oauth/login", async (req, reply) => {
    const b = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const email = typeof b.email === "string" ? b.email.trim().toLowerCase().slice(0, 160) : "";
    const password = typeof b.password === "string" ? b.password : "";
    const returnTo = typeof b.return_to === "string" ? b.return_to : "";
    let safeReturn = "/";
    try {
      const parsed = new URL(returnTo, "http://local.invalid");
      if (returnTo.startsWith("/oauth/authorize?") && parsed.origin === "http://local.invalid") safeReturn = parsed.pathname + parsed.search;
    } catch {
      /* fall back */
    }
    if (!rateLimit(`oauth-login:${req.ip}`, 20, 10 * 60 * 1000) || (email && !rateLimit(`oauth-login-email:${email}`, 10, 10 * 60 * 1000))) {
      return htmlError(reply, 429, "尝试次数过多", "请稍后再登录。");
    }
    const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email) as UserRow | undefined;
    if (!user || !password || !verifyPassword(password, user.password_hash)) {
      return reply
        .code(401)
        .type("text/html; charset=utf-8")
        .header("Cache-Control", "no-store")
        .send(loginPage(safeReturn, "邮箱或密码不正确。", email));
    }
    const session = createSession(user.id);
    return reply
      .code(303)
      .header("Set-Cookie", session.cookie)
      .header("Location", safeReturn)
      .send();
  });

  app.post("/oauth/authorize/decision", async (req, reply) => {
    const b = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const params = parseAuthorizeParams(b);
    const invalid = authorizeError(params);
    if (invalid) return htmlError(reply, invalid.status, invalid.title, invalid.message);
    const user = userFromRequest(req.raw);
    if (!user) return htmlError(reply, 401, "需要登录", "登录状态已失效，请从连接器重新发起授权。");
    if (!rateLimit(`oauth-decision:${user.id}`, 30, 10 * 60 * 1000)) return htmlError(reply, 429, "操作过于频繁", "请稍后再试。");
    const redirect = new URL(params.redirect_uri);
    if (params.state !== undefined) redirect.searchParams.set("state", params.state);
    if (b.decision !== "allow") {
      redirect.searchParams.set("error", "access_denied");
      redirect.searchParams.set("error_description", "用户取消了授权");
      redirect.searchParams.set("iss", config.publicOrigin);
      return reply.code(303).header("Location", redirect.toString()).send();
    }
    const code = randomToken(32);
    const t = now();
    const scopes = Array.from(new Set(params.scope.split(/\s+/).filter(Boolean))).join(" ");
    db.prepare(
      "INSERT INTO oauth_codes (code_hash, client_id, user_id, redirect_uri, scope, resource, code_challenge, expires_at, used_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)",
    ).run(sha256Hex(code), params.client_id, user.id, params.redirect_uri, scopes, params.resource, params.code_challenge, t + CODE_TTL_MS, t);
    redirect.searchParams.set("code", code);
    redirect.searchParams.set("iss", config.publicOrigin);
    return reply.code(303).header("Location", redirect.toString()).send();
  });

  app.post("/oauth/token", async (req, reply) => {
    const b = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const grantType = typeof b.grant_type === "string" ? b.grant_type : "";
    const clientId = typeof b.client_id === "string" ? b.client_id : "";
    const client = getClient(clientId);
    if (!client) return oauthError(reply, 401, "invalid_client", "未知的 client_id。");
    const t = now();
    tokenExpiryCleanup(t);

    if (grantType === "authorization_code") {
      const code = typeof b.code === "string" ? b.code : "";
      const redirectUri = typeof b.redirect_uri === "string" ? b.redirect_uri : "";
      const verifier = typeof b.code_verifier === "string" ? b.code_verifier : "";
      if (!code || !verifier) return oauthError(reply, 400, "invalid_request", "缺少 code 或 code_verifier。");
      const row = db.prepare("SELECT * FROM oauth_codes WHERE code_hash = ?").get(sha256Hex(code)) as
        | {
            code_hash: string;
            client_id: string;
            user_id: string;
            redirect_uri: string;
            scope: string;
            resource: string;
            code_challenge: string;
            expires_at: number;
            used_at: number | null;
          }
        | undefined;
      if (!row || row.used_at || row.expires_at <= t || row.client_id !== clientId || row.redirect_uri !== redirectUri || row.resource !== mcpResourceUrl() || !verifyPkce(verifier, row.code_challenge)) {
        return oauthError(reply, 400, "invalid_grant", "授权码无效、已使用、已过期，或 PKCE/回调地址不匹配。");
      }
      const claimed = db.prepare("UPDATE oauth_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL").run(t, row.code_hash);
      if (claimed.changes !== 1) return oauthError(reply, 400, "invalid_grant", "授权码已被使用。");
      const tokens = issueTokenPair(clientId, row.user_id, row.scope, row.resource, randomId(), t);
      return oauthJson(reply, 200, tokens);
    }

    if (grantType === "refresh_token") {
      const refreshToken = typeof b.refresh_token === "string" ? b.refresh_token : "";
      if (!refreshToken) return oauthError(reply, 400, "invalid_request", "缺少 refresh_token。");
      const row = db.prepare("SELECT * FROM oauth_tokens WHERE token_hash = ? AND kind = 'refresh'").get(sha256Hex(refreshToken)) as
        | {
            id: string;
            grant_id: string;
            client_id: string;
            user_id: string;
            scope: string;
            resource: string;
            expires_at: number;
            revoked_at: number | null;
          }
        | undefined;
      if (!row || row.client_id !== clientId) return oauthError(reply, 400, "invalid_grant", "刷新令牌无效。");
      if (row.revoked_at) {
        // Reuse of a rotated/revoked refresh token invalidates the whole grant family.
        db.prepare("UPDATE oauth_tokens SET revoked_at = COALESCE(revoked_at, ?) WHERE grant_id = ?").run(t, row.grant_id);
        return oauthError(reply, 400, "invalid_grant", "刷新令牌已失效，请重新连接。");
      }
      if (row.expires_at <= t || row.resource !== mcpResourceUrl()) {
        db.prepare("UPDATE oauth_tokens SET revoked_at = COALESCE(revoked_at, ?) WHERE grant_id = ?").run(t, row.grant_id);
        return oauthError(reply, 400, "invalid_grant", "刷新令牌已过期或绑定的实例已变化，请重新连接。");
      }
      const requestScope = typeof b.scope === "string" && b.scope.trim() ? b.scope.trim() : row.scope;
      const original = new Set(row.scope.split(/\s+/));
      if (requestScope.split(/\s+/).some((s) => !original.has(s))) {
        return oauthError(reply, 400, "invalid_scope", "刷新令牌时不能扩大权限范围。");
      }
      const rotated = db.prepare("UPDATE oauth_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").run(t, row.id);
      if (rotated.changes !== 1) return oauthError(reply, 400, "invalid_grant", "刷新令牌已失效，请重新连接。");
      const tokens = issueTokenPair(clientId, row.user_id, row.scope, row.resource, row.grant_id, t);
      return oauthJson(reply, 200, tokens);
    }

    return oauthError(reply, 400, "unsupported_grant_type", "仅支持 authorization_code 与 refresh_token。");
  });

  app.post("/oauth/revoke", async (req, reply) => {
    const b = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const token = typeof b.token === "string" ? b.token : "";
    const clientId = typeof b.client_id === "string" ? b.client_id : "";
    if (!token) return reply.code(200).send();
    const row = db.prepare("SELECT id, grant_id, client_id FROM oauth_tokens WHERE token_hash = ?").get(sha256Hex(token)) as
      | { id: string; grant_id: string; client_id: string }
      | undefined;
    if (row && (!clientId || row.client_id === clientId)) {
      db.prepare("UPDATE oauth_tokens SET revoked_at = COALESCE(revoked_at, ?) WHERE grant_id = ?").run(now(), row.grant_id);
    }
    return reply.code(200).send();
  });

  app.get("/api/ai/grants", async (req, reply) => {
    const user = userFromRequest(req.raw);
    if (!user) return reply.code(401).send({ error: "UNAUTHENTICATED", message: "请先登录" });
    const t = now();
    const rows = db
      .prepare(
        `SELECT t.client_id, t.scope, t.created_at, t.last_used_at, t.grant_id,
                COALESCE(c.client_name, CASE WHEN t.client_id = ? THEN 'SuperDoc 本地 MCP 连接器' ELSE t.client_id END) AS client_name
         FROM oauth_tokens t LEFT JOIN oauth_clients c ON c.client_id = t.client_id
         WHERE t.user_id = ? AND t.kind = 'refresh' AND t.revoked_at IS NULL AND t.expires_at > ?
         ORDER BY t.created_at ASC`,
      )
      .all(BUILTIN_BRIDGE_CLIENT_ID, user.id, t) as { client_id: string; scope: string; created_at: number; last_used_at: number | null; grant_id: string; client_name: string }[];
    const grouped = new Map<string, { clientId: string; clientName: string; scopes: string[]; connectedAt: number; lastUsedAt: number | null }>();
    const firstSeen = db.prepare("SELECT MIN(created_at) AS firstAt FROM oauth_tokens WHERE grant_id = ?");
    const lastUsed = db.prepare("SELECT MAX(last_used_at) AS lastAt FROM oauth_tokens WHERE grant_id = ?");
    for (const row of rows) {
      const existing = grouped.get(row.client_id);
      const firstAt = (firstSeen.get(row.grant_id) as { firstAt: number | null } | undefined)?.firstAt ?? row.created_at;
      const lastAt = (lastUsed.get(row.grant_id) as { lastAt: number | null } | undefined)?.lastAt ?? null;
      if (!existing) {
        grouped.set(row.client_id, {
          clientId: row.client_id,
          clientName: row.client_name,
          scopes: row.scope.split(/\s+/).filter(Boolean),
          connectedAt: firstAt,
          lastUsedAt: lastAt,
        });
      } else {
        existing.connectedAt = Math.min(existing.connectedAt, firstAt);
        for (const s of row.scope.split(/\s+/).filter(Boolean)) if (!existing.scopes.includes(s)) existing.scopes.push(s);
        if (lastAt !== null) existing.lastUsedAt = Math.max(existing.lastUsedAt ?? 0, lastAt);
      }
    }
    return { grants: Array.from(grouped.values()) };
  });

  app.delete("/api/ai/grants/:clientId", async (req, reply) => {
    const user = userFromRequest(req.raw);
    if (!user) return reply.code(401).send({ error: "UNAUTHENTICATED", message: "请先登录" });
    const clientId = String((req.params as any).clientId || "");
    const t = now();
    const result = db.prepare("UPDATE oauth_tokens SET revoked_at = ? WHERE user_id = ? AND client_id = ? AND revoked_at IS NULL").run(t, user.id, clientId);
    db.prepare("DELETE FROM oauth_codes WHERE user_id = ? AND client_id = ?").run(user.id, clientId);
    return { ok: true, revoked: result.changes };
  });
}

/** Revoke every AI grant for a user, e.g. after a password change or account removal. */
export function revokeAllUserOAuthTokens(userId: string): void {
  const t = now();
  db.prepare("UPDATE oauth_tokens SET revoked_at = COALESCE(revoked_at, ?) WHERE user_id = ?").run(t, userId);
  db.prepare("DELETE FROM oauth_codes WHERE user_id = ?").run(userId);
}
