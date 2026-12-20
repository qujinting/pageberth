import http from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { CLIENT_ID, SCOPES, VERSION, deleteCredential, getCredential, setCredential } from "./config.js";

export class AuthError extends Error {
  constructor(message, { invalidGrant = false } = {}) {
    super(message);
    this.name = "AuthError";
    this.invalidGrant = invalidGrant;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson(url, init, label) {
  let response;
  try {
    response = await fetch(url, init);
  } catch (err) {
    const cause = err && err.cause && err.cause.message ? `：${err.cause.message}` : "";
    throw new Error(`${label}失败，无法访问 ${url}${cause}`);
  }
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON error page */
  }
  return { response, body, text };
}

export async function discover(baseUrl) {
  const metadataUrl = `${baseUrl}/.well-known/oauth-authorization-server`;
  const { response, body, text } = await fetchJson(metadataUrl, { headers: { Accept: "application/json" } }, "发现授权服务");
  if (!response.ok || !body || typeof body.authorization_endpoint !== "string" || typeof body.token_endpoint !== "string") {
    throw new Error(`无法从 ${metadataUrl} 读取 OAuth 元数据（HTTP ${response.status}）。请确认这是 SuperDoc 实例地址且 MCP 已启用。${text && !body ? ` ${text.slice(0, 120)}` : ""}`);
  }
  for (const endpoint of [body.authorization_endpoint, body.token_endpoint]) {
    const u = new URL(endpoint);
    if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("授权服务返回了不支持的端点协议");
  }
  if (body.issuer && new URL(body.issuer).origin !== new URL(baseUrl).origin) {
    throw new Error("OAuth issuer 与 SuperDoc 实例来源不一致，已停止授权");
  }
  return body;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

function callbackPage(ok, title, message) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHtml(title)} · SuperDoc</title><style>body{margin:0;padding:12vh 20px;background:#faf8f4;color:#2f2c29;font:16px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;text-align:center}main{max-width:430px;margin:auto;background:#fff;border:1px solid #e5dfd5;border-radius:16px;padding:30px}h1{font-size:21px;margin:0 0 10px}.dot{width:34px;height:34px;border-radius:50%;background:${ok ? "#3d7a5c" : "#b94a3c"};display:inline-block;margin-bottom:12px}p{color:#777066;font-size:14px}</style></head><body><main><div class="dot"></div><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p></main></body></html>`;
}

function openBrowser(url) {
  try {
    let child;
    if (process.platform === "win32") child = spawn("rundll32", ["url.dll,FileProtocolHandler", url], { detached: true, stdio: "ignore", windowsHide: true });
    else if (process.platform === "darwin") child = spawn("open", [url], { detached: true, stdio: "ignore" });
    else child = spawn("xdg-open", [url], { detached: true, stdio: "ignore" });
    child.on("error", () => process.stderr.write("无法自动打开浏览器，请复制上面的授权链接到浏览器打开。\n"));
    child.unref();
    return true;
  } catch {
    return false;
  }
}

async function tokenRequest(tokenEndpoint, params, label) {
  const { response, body, text } = await fetchJson(
    tokenEndpoint,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams(params),
    },
    label,
  );
  if (!response.ok || !body || typeof body.access_token !== "string") {
    const detail = body?.error_description || body?.error || text.slice(0, 160) || `HTTP ${response.status}`;
    const invalidGrant = response.status === 400 || response.status === 401;
    throw new AuthError(`${label}未成功：${detail}`, { invalidGrant });
  }
  return body;
}

/**
 * Browser authorization using the standard authorization-code + PKCE flow with a loopback
 * callback. The locally generated bearer/refresh tokens are stored per SuperDoc instance.
 */
export async function browserLogin(instance, { noBrowser = false, timeoutMs = 5 * 60 * 1000 } = {}) {
  const metadata = await discover(instance.baseUrl);
  const verifier = randomBytes(48).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const state = randomBytes(24).toString("base64url");

  let resultResolve;
  let resultReject;
  const result = new Promise((resolve, reject) => {
    resultResolve = resolve;
    resultReject = reject;
  });

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      if (url.pathname !== "/callback") {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Not found");
        return;
      }
      const stateOk = url.searchParams.get("state") === state;
      const iss = url.searchParams.get("iss");
      if (!stateOk || (iss && metadata.issuer && iss !== metadata.issuer)) {
        res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
        res.end(callbackPage(false, "授权校验失败", "回调状态与本次登录不匹配，请回到终端重新连接。"));
        resultReject(new AuthError("授权回调 state/issuer 校验失败"));
        return;
      }
      if (url.searchParams.get("error")) {
        const description = url.searchParams.get("error_description") || url.searchParams.get("error");
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(callbackPage(false, "已取消授权", `${description || "未完成授权"}。可以关闭此页面回到终端重新连接。`));
        resultReject(new AuthError(`浏览器授权未完成：${description}`));
        return;
      }
      const code = url.searchParams.get("code");
      if (!code) {
        res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
        res.end(callbackPage(false, "授权回调无效", "没有收到授权码，请重新连接。"));
        resultReject(new AuthError("授权回调缺少 code"));
        return;
      }
      const tokens = await tokenRequest(
        metadata.token_endpoint,
        { grant_type: "authorization_code", client_id: CLIENT_ID, code, redirect_uri: instance.callbackUri, code_verifier: verifier },
        "换取访问令牌",
      );
      const credential = {
        baseUrl: instance.baseUrl,
        mcpUrl: instance.mcpUrl,
        issuer: metadata.issuer || "",
        tokenEndpoint: metadata.token_endpoint,
        authorizationEndpoint: metadata.authorization_endpoint,
        clientId: CLIENT_ID,
        accessToken: tokens.access_token,
        refreshToken: typeof tokens.refresh_token === "string" ? tokens.refresh_token : "",
        scope: typeof tokens.scope === "string" ? tokens.scope : SCOPES,
        expiresAt: Date.now() + (Number(tokens.expires_in) || 3600) * 1000,
      };
      setCredential(instance.mcpUrl, credential);
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      res.end(callbackPage(true, "SuperDoc 已连接", "授权成功，可以关闭此页面并回到对话继续使用。"));
      resultResolve(credential);
    } catch (err) {
      try {
        res.writeHead(500, { "Content-Type": "text/html; charset=utf-8" });
        res.end(callbackPage(false, "授权未完成", err instanceof Error ? err.message : String(err)));
      } catch {
        /* response already sent */
      }
      resultReject(err);
    }
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  if (!port) throw new AuthError("无法启动本机授权回调端口");
  instance.callbackUri = `http://127.0.0.1:${port}/callback`;

  const authorize = new URL(metadata.authorization_endpoint);
  authorize.searchParams.set("response_type", "code");
  authorize.searchParams.set("client_id", CLIENT_ID);
  authorize.searchParams.set("redirect_uri", instance.callbackUri);
  authorize.searchParams.set("scope", SCOPES);
  authorize.searchParams.set("resource", instance.mcpUrl);
  authorize.searchParams.set("state", state);
  authorize.searchParams.set("code_challenge", challenge);
  authorize.searchParams.set("code_challenge_method", "S256");

  process.stderr.write(`\nSuperDoc 首次连接需要在浏览器中授权（${instance.baseUrl}）。\n`);
  process.stderr.write(`授权链接：${authorize.toString()}\n`);
  process.stderr.write("如果浏览器没有自动打开，请复制上面的链接到浏览器；授权完成后这里会自动继续，无需复制令牌。\n\n");
  if (!noBrowser) openBrowser(authorize.toString());

  const timer = setTimeout(() => resultReject(new AuthError("等待浏览器授权超时，请重新启动连接器")), timeoutMs);
  timer.unref?.();
  try {
    return await result;
  } finally {
    clearTimeout(timer);
    await new Promise((resolve) => server.close(() => resolve()));
  }
}

async function refreshCredential(credential, label = "刷新访问令牌") {
  const tokens = await tokenRequest(
    credential.tokenEndpoint,
    { grant_type: "refresh_token", client_id: credential.clientId || CLIENT_ID, refresh_token: credential.refreshToken },
    label,
  );
  const updated = {
    ...credential,
    accessToken: tokens.access_token,
    refreshToken: typeof tokens.refresh_token === "string" ? tokens.refresh_token : credential.refreshToken,
    scope: typeof tokens.scope === "string" ? tokens.scope : credential.scope,
    expiresAt: Date.now() + (Number(tokens.expires_in) || 3600) * 1000,
  };
  setCredential(credential.mcpUrl, updated);
  return updated;
}

export class AuthManager {
  constructor(instance, { noBrowser = false } = {}) {
    this.instance = instance;
    this.noBrowser = noBrowser;
    this.pending = null;
  }

  async getToken({ forceRefresh = false } = {}) {
    if (this.pending) return this.pending;
    const task = this.#ensure(forceRefresh).finally(() => {
      if (this.pending === task) this.pending = null;
    });
    this.pending = task;
    return task;
  }

  async #ensure(forceRefresh) {
    if (process.env.SUPERDOC_TOKEN) return process.env.SUPERDOC_TOKEN;
    let credential = getCredential(this.instance.mcpUrl);
    if (credential && credential.baseUrl !== this.instance.baseUrl) credential = null;
    if (credential && !forceRefresh && credential.accessToken && credential.expiresAt - 60_000 > Date.now()) {
      return credential.accessToken;
    }
    if (credential && credential.refreshToken) {
      try {
        const refreshed = await refreshCredential(credential, forceRefresh ? "续期授权" : "刷新访问令牌");
        return refreshed.accessToken;
      } catch (err) {
        if (!(err instanceof AuthError) || !err.invalidGrant) throw err;
        process.stderr.write("SuperDoc 授权已失效，需要重新在浏览器中允许访问。\n");
        deleteCredential(this.instance.mcpUrl);
      }
    } else if (credential && forceRefresh) {
      deleteCredential(this.instance.mcpUrl);
    }
    const saved = await browserLogin(this.instance, { noBrowser: this.noBrowser });
    return saved.accessToken;
  }

  authProvider() {
    return {
      token: async () => this.getToken(),
      onUnauthorized: async () => {
        if (process.env.SUPERDOC_TOKEN) throw new AuthError("SUPERDOC_TOKEN 被 SuperDoc 拒绝或已过期，请更新该环境变量");
        await this.getToken({ forceRefresh: true }).catch(async (err) => {
          if (!(err instanceof AuthError) || !err.invalidGrant) throw err;
          await sleep(50);
        });
      },
    };
  }
}
