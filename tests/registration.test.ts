import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import Database from "better-sqlite3";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

type Db = InstanceType<typeof Database>;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate: () => boolean, timeoutMs = 5000, label = "condition"): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await sleep(25);
  }
  throw new Error(`timed out waiting for ${label}`);
}

async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

interface MockMessage {
  from: string;
  to: string[];
  raw: string;
  authenticated: boolean;
  authUser: string;
}

/** Minimal SMTP server good enough for Nodemailer: EHLO, optional AUTH PLAIN/LOGIN, MAIL, RCPT, DATA, QUIT. */
class MockSmtp {
  messages: MockMessage[] = [];
  sockets = new Set<net.Socket>();
  authAttempts = 0;
  expectedAuth: { user: string; pass: string } | null;
  private server: net.Server | null = null;
  port = 0;

  constructor(expectedAuth: { user: string; pass: string } | null = null) {
    this.expectedAuth = expectedAuth;
  }

  get activeConnections(): number {
    return this.sockets.size;
  }

  async start(): Promise<number> {
    this.server = net.createServer((socket) => this.handle(socket));
    await new Promise<void>((resolve, reject) => {
      this.server!.once("error", reject);
      this.server!.listen(0, "127.0.0.1", resolve);
    });
    const address = this.server.address();
    this.port = typeof address === "object" && address ? address.port : 0;
    return this.port;
  }

  async close(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    this.sockets.clear();
    if (this.server) {
      const server = this.server;
      this.server = null;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  private handle(socket: net.Socket): void {
    this.sockets.add(socket);
    socket.on("close", () => this.sockets.delete(socket));
    socket.on("error", () => {});
    socket.setEncoding("utf8");

    let buffer = "";
    let inData = false;
    let authStep: "none" | "plain" | "user" | "pass" = "none";
    let loginUser = "";
    let authenticated = false;
    let authUser = "";
    let envelope: { from: string; to: string[] } = { from: "", to: [] };
    const reply = (line: string) => socket.write(`${line}\r\n`);
    const acceptAuth = (user: string, pass: string) => {
      this.authAttempts += 1;
      if (this.expectedAuth && user === this.expectedAuth.user && pass === this.expectedAuth.pass) {
        authenticated = true;
        authUser = user;
        authStep = "none";
        reply("235 2.7.0 Authentication successful");
      } else {
        authStep = "none";
        reply("535 5.7.8 Authentication credentials invalid");
      }
    };
    const acceptPlain = (token: string) => {
      const decoded = Buffer.from(token, "base64").toString("utf8");
      const parts = decoded.split("\u0000");
      acceptAuth(parts[1] || "", parts.slice(2).join("\u0000"));
    };
    reply("220 localhost ESMTP PageberthMock");

    socket.on("data", (chunk: string) => {
      buffer += chunk;
      while (true) {
        if (inData) {
          const end = buffer.indexOf("\r\n.\r\n");
          if (end < 0) break;
          const raw = buffer.slice(0, end);
          buffer = buffer.slice(end + 5);
          inData = false;
          this.messages.push({ from: envelope.from, to: [...envelope.to], raw, authenticated, authUser });
          envelope = { from: "", to: [] };
          reply("250 2.0.0 OK queued");
          continue;
        }
        const lineEnd = buffer.indexOf("\r\n");
        if (lineEnd < 0) break;
        const line = buffer.slice(0, lineEnd);
        buffer = buffer.slice(lineEnd + 2);

        if (authStep === "plain") {
          acceptPlain(line.trim());
          continue;
        }
        if (authStep === "user") {
          loginUser = Buffer.from(line.trim(), "base64").toString("utf8");
          authStep = "pass";
          reply("334 UGFzc3dvcmQ6");
          continue;
        }
        if (authStep === "pass") {
          acceptAuth(loginUser, Buffer.from(line.trim(), "base64").toString("utf8"));
          continue;
        }

        const upper = line.toUpperCase();
        if (upper.startsWith("EHLO")) {
          reply("250-localhost");
          if (this.expectedAuth) reply("250-AUTH PLAIN LOGIN");
          reply("250 SIZE 52428800");
        } else if (upper.startsWith("HELO")) {
          reply("250 localhost");
        } else if (upper.startsWith("AUTH PLAIN")) {
          const token = line.slice("AUTH PLAIN".length).trim();
          if (token) acceptPlain(token);
          else {
            authStep = "plain";
            reply("334 ");
          }
        } else if (upper.startsWith("AUTH LOGIN")) {
          authStep = "user";
          reply("334 VXNlcm5hbWU6");
        } else if (upper.startsWith("MAIL FROM:")) {
          envelope.from = line.slice("MAIL FROM:".length).trim();
          reply("250 2.1.0 OK");
        } else if (upper.startsWith("RCPT TO:")) {
          envelope.to.push(line.slice("RCPT TO:".length).trim());
          reply("250 2.1.5 OK");
        } else if (upper === "DATA") {
          inData = true;
          reply("354 End data with <CR><LF>.<CR><LF>");
        } else if (upper === "RSET") {
          envelope = { from: "", to: [] };
          reply("250 OK");
        } else if (upper === "NOOP") {
          reply("250 OK");
        } else if (upper === "QUIT") {
          reply("221 2.0.0 Bye");
          socket.end();
          break;
        } else {
          reply("250 OK");
        }
      }
    });
  }
}

interface TestApp {
  proc: ChildProcess;
  port: number;
  collabPort: number;
  baseUrl: string;
  dataDir: string;
  dbPath: string;
  logs: () => string;
  stop: () => Promise<void>;
}

function isolatedEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(SMTP_|REGISTRATION_ENABLED|APP_SECRET|DATA_DIR|PUBLIC_ORIGIN|COOKIE_SECURE|PORT|HOST|COLLAB_PORT|NODE_ENV|ADMIN_CONSOLE_ENABLED|MCP_ENABLED|DIAG_ENABLED|LOG_LEVEL)/.test(key)) {
      delete env[key];
    }
  }
  return env;
}

async function startTestApp(overrides: Record<string, string> = {}): Promise<TestApp> {
  const port = await freePort();
  const collabPort = await freePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pageberth-reg-"));
  const env: NodeJS.ProcessEnv = {
    ...isolatedEnv(),
    NODE_ENV: "test",
    HOST: "127.0.0.1",
    PORT: String(port),
    COLLAB_PORT: String(collabPort),
    DATA_DIR: dataDir,
    PUBLIC_ORIGIN: `http://127.0.0.1:${port}`,
    COOKIE_SECURE: "false",
    APP_SECRET: "registration-test-secret-0123456789abcdef0123456789abcdef",
    ADMIN_CONSOLE_ENABLED: "true",
    MCP_ENABLED: "false",
    DIAG_ENABLED: "0",
    LOG_LEVEL: "warn",
    ...overrides,
  };
  const proc = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], {
    cwd: ROOT,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  let logs = "";
  proc.stdout?.on("data", (chunk) => (logs += String(chunk)));
  proc.stderr?.on("data", (chunk) => (logs += String(chunk)));
  const baseUrl = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) throw new Error(`test app exited early (${proc.exitCode}):\n${logs}`);
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) {
        const health = (await res.json()) as { ok?: boolean };
        if (health.ok === true) break;
      }
    } catch {
      /* not listening yet */
    }
    await sleep(100);
  }
  if (Date.now() >= deadline) {
    proc.kill();
    throw new Error(`test app did not become healthy:\n${logs}`);
  }
  const dbPath = path.join(dataDir, "superdoc.db");
  return {
    proc,
    port,
    collabPort,
    baseUrl,
    dataDir,
    dbPath,
    logs: () => logs,
    stop: async () => {
      if (proc.exitCode === null) {
        const exited = once(proc, "exit");
        proc.kill();
        await Promise.race([exited, sleep(3000)]);
        if (proc.exitCode === null) proc.kill("SIGKILL");
      }
      for (let attempt = 0; attempt < 10; attempt += 1) {
        try {
          fs.rmSync(dataDir, { recursive: true, force: true });
          break;
        } catch {
          await sleep(100);
        }
      }
    },
  };
}

interface ApiResult {
  status: number;
  data: any;
  headers: Headers;
  cookie?: string;
}

async function call(app: TestApp, method: string, pathname: string, options: { body?: unknown; cookie?: string } = {}): Promise<ApiResult> {
  const headers: Record<string, string> = { Origin: app.baseUrl };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.cookie) headers.Cookie = options.cookie;
  const res = await fetch(`${app.baseUrl}${pathname}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  const setCookie = res.headers.get("set-cookie");
  return { status: res.status, data, headers: res.headers, cookie: setCookie ? setCookie.split(";")[0] : undefined };
}

function queryDb<T>(app: TestApp, fn: (db: Db) => T): T {
  const db = new Database(app.dbPath);
  try {
    db.pragma("busy_timeout = 4000");
    return fn(db);
  } finally {
    db.close();
  }
}

function parseHeaders(block: string): Record<string, string> {
  const headers: Record<string, string> = {};
  let current = "";
  for (const line of block.split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && current) {
      headers[current] += ` ${line.trim()}`;
      continue;
    }
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    current = line.slice(0, idx).trim().toLowerCase();
    headers[current] = line.slice(idx + 1).trim();
  }
  return headers;
}

function decodeQuotedPrintable(text: string): string {
  const joined = text.replace(/=\r?\n/g, "");
  const bytes: number[] = [];
  for (let i = 0; i < joined.length; i += 1) {
    const ch = joined[i];
    if (ch === "=" && /^[0-9A-Fa-f]{2}$/.test(joined.slice(i + 1, i + 3))) {
      bytes.push(Number.parseInt(joined.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(joined.charCodeAt(i) & 0xff);
    }
  }
  return Buffer.from(bytes).toString("utf8");
}

function decodeEncodedWords(text: string): string {
  // RFC 2047: whitespace between adjacent encoded-words is not part of the displayed text.
  return text.replace(/\?=\s+=\?/g, "?==?").replace(/=\?UTF-8\?([BbQq])\?([^?]*)\?=/g, (_match, encoding: string, payload: string) => {
    if (encoding.toUpperCase() === "B") return Buffer.from(payload, "base64").toString("utf8");
    return decodeQuotedPrintable(payload.replace(/_/g, " "));
  });
}

function splitHeadBody(part: string): [string, string] {
  const match = /\r?\n\r?\n/.exec(part);
  if (!match || match.index === undefined) return [part, ""];
  return [part.slice(0, match.index), part.slice(match.index + match[0].length)];
}

function decodeMimePart(part: string): string {
  const [head, body] = splitHeadBody(part);
  const headers = parseHeaders(head);
  const contentType = headers["content-type"] || "text/plain";
  if (contentType.toLowerCase().startsWith("multipart/")) {
    const boundary = /boundary="?([^";]+)"?/i.exec(contentType)?.[1];
    if (!boundary) return "";
    let out = "";
    for (const segment of body.split(`--${boundary}`).slice(1)) {
      if (segment.startsWith("--")) break;
      const cleaned = segment.replace(/^\r?\n/, "").replace(/\r?\n$/, "");
      if (!cleaned.trim()) continue;
      out += `${decodeMimePart(cleaned)}\n`;
    }
    return out;
  }
  let decoded = body;
  const encoding = (headers["content-transfer-encoding"] || "").trim().toLowerCase();
  if (encoding === "base64") decoded = Buffer.from(body.replace(/\s+/g, ""), "base64").toString("utf8");
  else if (encoding === "quoted-printable") decoded = decodeQuotedPrintable(body);
  return decoded;
}

function decodeMessage(message: MockMessage): { subject: string; text: string } {
  const [head, body] = splitHeadBody(message.raw);
  const headers = parseHeaders(head);
  return {
    subject: decodeEncodedWords(headers.subject || ""),
    text: decodeMimePart(`Content-Type: ${headers["content-type"] || "text/plain"}\r\n\r\n${body}`),
  };
}

function extractCode(message: MockMessage): string {
  const { text } = decodeMessage(message);
  const match = /本次邮箱验证码为：(\d{6})/.exec(text);
  assert.ok(match, `verification code not found in decoded mail:\n${text}`);
  return match[1];
}

function wrongFor(code: string): string {
  return code === "000000" ? "111111" : "000000";
}

test("SMTP env configuration fails fast when only partially provided", () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pageberth-config-"));
  const env: NodeJS.ProcessEnv = {
    ...isolatedEnv(),
    DATA_DIR: dataDir,
    SMTP_HOST: "smtp.example.test",
  };
  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", "-e", "import('./server/config.ts').then(() => console.log('LOADED')).catch((err) => { console.error(String(err?.message || err)); process.exit(1); })"],
    { cwd: ROOT, env, encoding: "utf8" },
  );
  fs.rmSync(dataDir, { recursive: true, force: true });
  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}\n${result.stderr}`, /SMTP_HOST and SMTP_FROM/);
});

test("admin-managed SMTP, email-code registration, rate limits, lockout and service shutdown", { timeout: 120_000 }, async (t) => {
  const smtp = new MockSmtp({ user: "mailer@example.test", pass: "s3cret-code" });
  const smtpPort = await smtp.start();
  const app = await startTestApp();
  t.after(async () => {
    await app.stop();
    await smtp.close();
  });

  const mailCount = () => smtp.messages.length;
  const waitMail = async (count: number) => {
    await waitFor(() => smtp.messages.length >= count, 5000, `mail #${count}`);
    return smtp.messages[count - 1];
  };

  // Fresh instance: setup must happen first, and public registration is closed by default.
  let res = await call(app, "GET", "/api/auth/status");
  assert.equal(res.status, 200);
  assert.equal(res.data.needsSetup, true);
  assert.equal(res.data.features.registration, false);
  res = await call(app, "POST", "/api/auth/register/code", { body: { email: "newuser@example.test" } });
  assert.equal(res.status, 409);
  assert.equal(res.data.error, "SETUP_REQUIRED");

  const adminPassword = "admin-pass-12345";
  res = await call(app, "POST", "/api/auth/setup", {
    body: { email: "Admin@Example.Test", name: "Admin", password: adminPassword },
  });
  assert.equal(res.status, 201);
  assert.match(res.cookie || "", /^sd_session=/);

  res = await call(app, "POST", "/api/admin/login", { body: { email: "admin@example.test", password: adminPassword } });
  assert.equal(res.status, 200);
  const adminCookie = res.cookie!;
  assert.match(adminCookie, /^sd_admin=/);

  // Admin routes are protected.
  res = await call(app, "GET", "/api/admin/registration");
  assert.equal(res.status, 401);

  res = await call(app, "GET", "/api/admin/registration", { cookie: adminCookie });
  assert.equal(res.status, 200);
  assert.equal(res.data.registration.enabled, false);
  assert.equal(res.data.registration.available, false);
  assert.equal(res.data.registration.setting.source, "default");
  assert.equal(res.data.smtp.source, "none");
  assert.equal(res.data.smtp.lockedByEnv, false);
  assert.deepEqual(res.data.service, { cleanupTimerActive: false, transportOpen: false });

  // Turn the switch on before SMTP exists: it stays ineffective and does not start background resources.
  res = await call(app, "PUT", "/api/admin/settings/registration.enabled", { cookie: adminCookie, body: { value: true } });
  assert.equal(res.status, 200);
  assert.equal(res.data.setting.value, true);
  res = await call(app, "GET", "/api/admin/registration", { cookie: adminCookie });
  assert.equal(res.data.registration.enabled, true);
  assert.equal(res.data.registration.smtpConfigured, false);
  assert.equal(res.data.registration.available, false);
  assert.deepEqual(res.data.service, { cleanupTimerActive: false, transportOpen: false });
  res = await call(app, "GET", "/api/auth/status");
  assert.equal(res.data.features.registration, false);
  res = await call(app, "POST", "/api/auth/register/code", { body: { email: "newuser@example.test" } });
  assert.equal(res.status, 503);
  assert.equal(res.data.error, "REGISTRATION_UNAVAILABLE");

  // Validation errors on the admin SMTP form.
  res = await call(app, "PUT", "/api/admin/registration/smtp", {
    cookie: adminCookie,
    body: { host: "bad host", port: 587, secure: false, username: "", password: "", fromAddress: "no-reply@example.test", fromName: "存念测试" },
  });
  assert.equal(res.status, 400);
  assert.equal(res.data.error, "SMTP_INVALID");
  res = await call(app, "PUT", "/api/admin/registration/smtp", {
    cookie: adminCookie,
    body: { host: "127.0.0.1", port: smtpPort, secure: false, username: "mailer@example.test", password: "", fromAddress: "no-reply@example.test", fromName: "存念测试" },
  });
  assert.equal(res.status, 400);
  assert.equal(res.data.error, "SMTP_INVALID");

  // Save SMTP config from the admin backend; password is encrypted and never returned.
  const smtpPayload = {
    host: "127.0.0.1",
    port: smtpPort,
    secure: false,
    username: "mailer@example.test",
    password: "s3cret-code",
    fromAddress: "no-reply@example.test",
    fromName: "存念测试",
  };
  res = await call(app, "PUT", "/api/admin/registration/smtp", { cookie: adminCookie, body: smtpPayload });
  assert.equal(res.status, 200);
  assert.equal(res.data.smtp.source, "database");
  assert.equal(res.data.smtp.hasPassword, true);
  assert.equal(JSON.stringify(res.data).includes("s3cret-code"), false);
  const savedEnc = queryDb(app, (db) => {
    const row = db.prepare("SELECT * FROM smtp_settings WHERE id = 1").get() as { password_enc: string };
    assert.match(row.password_enc, /^v1:/);
    assert.equal(row.password_enc.includes("s3cret-code"), false);
    return row.password_enc;
  });
  // Saving SMTP while the switch is already on starts the cleanup timer without opening a connection.
  assert.equal(res.data.registration.available, true);
  assert.equal(res.data.registration.smtpConfigured, true);
  assert.deepEqual(res.data.service, { cleanupTimerActive: true, transportOpen: false });

  // Test mail uses the stored credentials and closes its temporary connection.
  res = await call(app, "POST", "/api/admin/registration/smtp/test", { cookie: adminCookie, body: { to: "admin@example.test" } });
  assert.equal(res.status, 200, JSON.stringify({ response: res.data, logs: app.logs(), messages: smtp.messages.length }));
  assert.equal(res.data.ok, true);
  assert.equal(res.data.smtp.lastTestOk, true);
  assert.equal(res.data.service.transportOpen, false);
  let message = await waitMail(1);
  assert.match(decodeMessage(message).subject, /SMTP 配置测试/);
  assert.match(message.to[0], /admin@example\.test/);
  assert.equal(message.authenticated, true);
  assert.equal(message.authUser, "mailer@example.test");
  await waitFor(() => smtp.activeConnections === 0, 3000, "temporary SMTP socket close");

  // Blank password keeps the existing encrypted secret, and saving resets the last test marker.
  res = await call(app, "PUT", "/api/admin/registration/smtp", {
    cookie: adminCookie,
    body: { ...smtpPayload, password: "", fromName: "存念测试站" },
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.smtp.fromName, "存念测试站");
  assert.equal(res.data.smtp.lastTestAt, null);
  assert.equal(res.data.smtp.hasPassword, true);
  assert.equal(queryDb(app, (db) => (db.prepare("SELECT password_enc FROM smtp_settings WHERE id = 1").get() as { password_enc: string }).password_enc), savedEnc);
  assert.equal(JSON.stringify(res.data).includes("s3cret-code"), false);

  // Public status advertises registration once enabled + SMTP configured + admin initialized.
  res = await call(app, "GET", "/api/auth/status");
  assert.equal(res.data.features.registration, true);
  res = await call(app, "POST", "/api/auth/register/code", { body: { email: "not-an-email" } });
  assert.equal(res.status, 400);
  assert.equal(res.data.error, "BAD_EMAIL");
  assert.equal(mailCount(), 1);

  // Mixed-case email is normalized. The code goes only to the recipient and only a keyed hash is stored.
  res = await call(app, "POST", "/api/auth/register/code", { body: { email: "NewUser@Example.TEST" } });
  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys(res.data).sort(), ["expiresInSeconds", "ok", "resendAfterSeconds"]);
  assert.equal(res.data.expiresInSeconds, 600);
  assert.equal(res.data.resendAfterSeconds, 60);
  message = await waitMail(2);
  const userMail = decodeMessage(message);
  assert.match(userMail.subject, /邮箱注册验证码/);
  assert.match(message.to[0], /newuser@example\.test/);
  const userCode = extractCode(message);
  assert.match(userCode, /^\d{6}$/);
  assert.equal(userMail.text.includes("smoke"), false);
  const stored = queryDb(app, (db) => {
    const row = db.prepare("SELECT * FROM email_verification_codes WHERE email = ? ORDER BY id DESC LIMIT 1").get("newuser@example.test") as {
      code_hash: string;
      attempts: number;
      consumed_at: number | null;
      invalidated_at: number | null;
      max_attempts: number;
    };
    return row;
  });
  assert.match(stored.code_hash, /^[0-9a-f]{64}$/);
  assert.equal(stored.code_hash.includes(userCode), false);
  assert.equal(stored.attempts, 0);
  assert.equal(stored.consumed_at, null);
  assert.equal(stored.invalidated_at, null);
  assert.equal(stored.max_attempts, 5);

  // The pooled SMTP connection is now open while registration is active.
  res = await call(app, "GET", "/api/admin/registration", { cookie: adminCookie });
  assert.equal(res.data.service.cleanupTimerActive, true);
  assert.equal(res.data.service.transportOpen, true);
  await waitFor(() => smtp.activeConnections >= 1, 3000, "pooled SMTP connection");

  // Resend cooldown is enforced with Retry-After and does not send another mail.
  res = await call(app, "POST", "/api/auth/register/code", { body: { email: "newuser@example.test" } });
  assert.equal(res.status, 429);
  assert.equal(res.data.error, "CODE_TOO_FREQUENT");
  assert.ok(Number(res.headers.get("retry-after")) >= 1 && Number(res.headers.get("retry-after")) <= 60);
  assert.equal(mailCount(), 2);

  // Input validation happens before consuming a verification attempt.
  res = await call(app, "POST", "/api/auth/register", {
    body: { name: "新用户", email: "newuser@example.test", password: "short", code: userCode },
  });
  assert.equal(res.status, 400);
  assert.equal(res.data.error, "WEAK_PASSWORD");
  res = await call(app, "POST", "/api/auth/register", {
    body: { name: "新用户", email: "newuser@example.test", password: "user-pass-123", code: "abc" },
  });
  assert.equal(res.status, 400);
  assert.equal(res.data.error, "BAD_CODE");

  // A wrong code increments attempts and leaves the account uncreated.
  res = await call(app, "POST", "/api/auth/register", {
    body: { name: "新用户", email: "newuser@example.test", password: "user-pass-123", code: wrongFor(userCode) },
  });
  assert.equal(res.status, 400);
  assert.equal(res.data.error, "CODE_INVALID");
  assert.match(res.data.message, /还可尝试 4 次/);
  assert.equal(queryDb(app, (db) => (db.prepare("SELECT attempts FROM email_verification_codes WHERE email = ? ORDER BY id DESC LIMIT 1").get("newuser@example.test") as { attempts: number }).attempts), 1);
  assert.equal(queryDb(app, (db) => (db.prepare("SELECT COUNT(*) AS c FROM users WHERE email = ?").get("newuser@example.test") as { c: number }).c), 0);

  // Correct code creates a regular member, a personal welcome page, and signs the user in.
  res = await call(app, "POST", "/api/auth/register", {
    body: { name: " 新用户 ", email: "NEWUSER@example.test", password: "user-pass-123", code: userCode },
  });
  assert.equal(res.status, 201);
  assert.equal(res.data.user.email, "newuser@example.test");
  assert.equal(res.data.user.name, "新用户");
  assert.equal(res.data.user.role, "member");
  assert.match(res.cookie || "", /^sd_session=/);
  const userCookie = res.cookie!;
  const pageId = res.data.pageId as string;
  assert.ok(pageId);
  res = await call(app, "GET", "/api/auth/me", { cookie: userCookie });
  assert.equal(res.status, 200);
  assert.equal(res.data.user.email, "newuser@example.test");
  res = await call(app, "GET", "/api/pages", { cookie: userCookie });
  assert.equal(res.status, 200);
  assert.equal(res.data.pages.length, 1);
  assert.equal(res.data.pages[0].id, pageId);
  assert.match(res.data.pages[0].title, /欢迎使用/);
  const audit = queryDb(app, (db) =>
    db.prepare("SELECT actor_email, action, detail FROM admin_audit_log WHERE action = 'auth.register' ORDER BY id DESC LIMIT 1").get(),
  ) as { actor_email: string; action: string; detail: string };
  assert.equal(audit.actor_email, "system");
  assert.match(audit.detail, /newuser@example\.test/);

  // The code is single-use: replaying it after success fails even if no new code is active.
  res = await call(app, "POST", "/api/auth/register", {
    body: { name: "重复用户", email: "newuser@example.test", password: "user-pass-123", code: userCode },
  });
  assert.equal(res.status, 400);
  assert.equal(res.data.error, "CODE_EXPIRED");
  assert.equal(queryDb(app, (db) => (db.prepare("SELECT COUNT(*) AS c FROM users WHERE email = ?").get("newuser@example.test") as { c: number }).c), 1);

  // Requesting a code for an existing account sends a login notice (no code, no enumeration in the response).
  res = await call(app, "POST", "/api/auth/register/code", { body: { email: "admin@example.test" } });
  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys(res.data).sort(), ["expiresInSeconds", "ok", "resendAfterSeconds"]);
  message = await waitMail(3);
  const notice = decodeMessage(message);
  assert.match(notice.subject, /该邮箱已注册/);
  assert.match(message.to[0], /admin@example\.test/);
  assert.match(notice.text, /\/login/);
  assert.equal(notice.text.includes("本次邮箱验证码为"), false);
  assert.equal(queryDb(app, (db) => (db.prepare("SELECT COUNT(*) AS c FROM email_verification_codes WHERE email = ?").get("admin@example.test") as { c: number }).c), 0);

  // Expired codes are rejected.
  res = await call(app, "POST", "/api/auth/register/code", { body: { email: "expire@example.test" } });
  assert.equal(res.status, 200);
  message = await waitMail(4);
  const expiredCode = extractCode(message);
  queryDb(app, (db) => db.prepare("UPDATE email_verification_codes SET expires_at = ? WHERE email = ?").run(Date.now() - 1, "expire@example.test"));
  res = await call(app, "POST", "/api/auth/register", {
    body: { name: "过期用户", email: "expire@example.test", password: "user-pass-123", code: expiredCode },
  });
  assert.equal(res.status, 400);
  assert.equal(res.data.error, "CODE_EXPIRED");

  // Five wrong attempts lock and invalidate the code; the correct code can no longer be used.
  res = await call(app, "POST", "/api/auth/register/code", { body: { email: "lock@example.test" } });
  assert.equal(res.status, 200);
  message = await waitMail(5);
  const lockedCode = extractCode(message);
  const wrong = wrongFor(lockedCode);
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    res = await call(app, "POST", "/api/auth/register", {
      body: { name: "锁定用户", email: "lock@example.test", password: "user-pass-123", code: wrong },
    });
    assert.equal(res.status, 400);
    assert.equal(res.data.error, "CODE_INVALID");
    assert.match(res.data.message, new RegExp(`还可尝试 ${5 - attempt} 次`));
  }
  res = await call(app, "POST", "/api/auth/register", {
    body: { name: "锁定用户", email: "lock@example.test", password: "user-pass-123", code: wrong },
  });
  assert.equal(res.status, 429);
  assert.equal(res.data.error, "CODE_ATTEMPTS_EXCEEDED");
  res = await call(app, "POST", "/api/auth/register", {
    body: { name: "锁定用户", email: "lock@example.test", password: "user-pass-123", code: lockedCode },
  });
  assert.equal(res.status, 400);
  assert.equal(res.data.error, "CODE_EXPIRED");
  assert.equal(queryDb(app, (db) => (db.prepare("SELECT COUNT(*) AS c FROM users WHERE email = ?").get("lock@example.test") as { c: number }).c), 0);

  // Create an unused code, confirm the pool is active, then turn registration off from the admin switch.
  res = await call(app, "POST", "/api/auth/register/code", { body: { email: "pending@example.test" } });
  assert.equal(res.status, 200);
  message = await waitMail(6);
  const pendingCode = extractCode(message);
  res = await call(app, "GET", "/api/admin/registration", { cookie: adminCookie });
  assert.deepEqual(res.data.service, { cleanupTimerActive: true, transportOpen: true });
  await waitFor(() => smtp.activeConnections >= 1, 3000, "active pooled connection before disable");

  res = await call(app, "PUT", "/api/admin/settings/registration.enabled", { cookie: adminCookie, body: { value: false } });
  assert.equal(res.status, 200);
  assert.equal(res.data.setting.value, false);
  res = await call(app, "GET", "/api/admin/registration", { cookie: adminCookie });
  assert.equal(res.data.registration.enabled, false);
  assert.equal(res.data.registration.available, false);
  assert.deepEqual(res.data.service, { cleanupTimerActive: false, transportOpen: false });
  await waitFor(() => smtp.activeConnections === 0, 3000, "SMTP pool socket closed after disable");
  res = await call(app, "GET", "/api/auth/status");
  assert.equal(res.data.features.registration, false);
  const pendingRow = queryDb(app, (db) =>
    db.prepare("SELECT invalidated_at, consumed_at FROM email_verification_codes WHERE email = ? ORDER BY id DESC LIMIT 1").get("pending@example.test"),
  ) as { invalidated_at: number | null; consumed_at: number | null };
  assert.ok(pendingRow.invalidated_at !== null);
  assert.equal(pendingRow.consumed_at, null);

  // While off, both code issuing and registration endpoints are unavailable and send no mail.
  const mailBeforeDisabled = mailCount();
  res = await call(app, "POST", "/api/auth/register/code", { body: { email: "closed@example.test" } });
  assert.equal(res.status, 503);
  assert.equal(res.data.error, "REGISTRATION_UNAVAILABLE");
  res = await call(app, "POST", "/api/auth/register", {
    body: { name: "关闭期间", email: "pending@example.test", password: "user-pass-123", code: pendingCode },
  });
  assert.equal(res.status, 503);
  assert.equal(res.data.error, "REGISTRATION_UNAVAILABLE");
  assert.equal(mailCount(), mailBeforeDisabled);

  // Re-enabling restarts the cleanup timer lazily (no connection yet); the old pending code stays invalid.
  res = await call(app, "PUT", "/api/admin/settings/registration.enabled", { cookie: adminCookie, body: { value: true } });
  assert.equal(res.status, 200);
  res = await call(app, "GET", "/api/admin/registration", { cookie: adminCookie });
  assert.equal(res.data.registration.available, true);
  assert.deepEqual(res.data.service, { cleanupTimerActive: true, transportOpen: false });
  res = await call(app, "POST", "/api/auth/register", {
    body: { name: "关闭期间", email: "pending@example.test", password: "user-pass-123", code: pendingCode },
  });
  assert.equal(res.status, 400);
  assert.equal(res.data.error, "CODE_EXPIRED");
  assert.equal(queryDb(app, (db) => (db.prepare("SELECT COUNT(*) AS c FROM users WHERE email = ?").get("pending@example.test") as { c: number }).c), 0);
});

test("SMTP and registration environment overrides lock their admin controls", { timeout: 60_000 }, async (t) => {
  const smtp = new MockSmtp({ user: "env-user", pass: "env-pass" });
  const smtpPort = await smtp.start();
  const app = await startTestApp({
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: String(smtpPort),
    SMTP_SECURE: "false",
    SMTP_USER: "env-user",
    SMTP_PASS: "env-pass",
    SMTP_FROM: "env@example.test",
    SMTP_FROM_NAME: "环境发件人",
    REGISTRATION_ENABLED: "true",
  });
  t.after(async () => {
    await app.stop();
    await smtp.close();
  });

  let res = await call(app, "POST", "/api/auth/setup", {
    body: { email: "admin@example.test", name: "Admin", password: "admin-pass-12345" },
  });
  assert.equal(res.status, 201);
  res = await call(app, "POST", "/api/admin/login", { body: { email: "admin@example.test", password: "admin-pass-12345" } });
  const adminCookie = res.cookie!;

  res = await call(app, "GET", "/api/admin/registration", { cookie: adminCookie });
  assert.equal(res.status, 200);
  assert.equal(res.data.registration.enabled, true);
  assert.equal(res.data.registration.available, true);
  assert.equal(res.data.registration.setting.source, "env");
  assert.equal(res.data.registration.setting.editable, false);
  assert.equal(res.data.registration.setting.lockedBy, "REGISTRATION_ENABLED");
  assert.equal(res.data.smtp.lockedByEnv, true);
  assert.equal(res.data.smtp.source, "env");
  assert.equal(res.data.smtp.host, "127.0.0.1");
  assert.equal(res.data.smtp.fromName, "环境发件人");
  assert.equal(res.data.smtp.hasPassword, true);
  assert.equal(JSON.stringify(res.data).includes("env-pass"), false);
  assert.deepEqual(res.data.service, { cleanupTimerActive: true, transportOpen: false });

  res = await call(app, "PUT", "/api/admin/registration/smtp", {
    cookie: adminCookie,
    body: { host: "smtp.other.test", port: 587, secure: false, username: "x", password: "y", fromAddress: "x@example.test", fromName: "" },
  });
  assert.equal(res.status, 409);
  assert.equal(res.data.error, "SMTP_ENV_LOCKED");
  res = await call(app, "PUT", "/api/admin/settings/registration.enabled", { cookie: adminCookie, body: { value: false } });
  assert.equal(res.status, 409);
  assert.equal(res.data.error, "SETTING_LOCKED");

  res = await call(app, "POST", "/api/admin/registration/smtp/test", { cookie: adminCookie, body: { to: "admin@example.test" } });
  assert.equal(res.status, 200, JSON.stringify({ response: res.data, logs: app.logs(), messages: smtp.messages.length }));
  await waitFor(() => smtp.messages.length === 1, 5000, "env SMTP test mail");
  assert.equal(smtp.messages[0].authenticated, true);
  assert.equal(smtp.messages[0].authUser, "env-user");
  assert.match(decodeMessage(smtp.messages[0]).subject, /SMTP 配置测试/);

  res = await call(app, "POST", "/api/auth/register/code", { body: { email: "envuser@example.test" } });
  assert.equal(res.status, 200);
  await waitFor(() => smtp.messages.length === 2, 5000, "env registration code mail");
  assert.match(extractCode(smtp.messages[1]), /^\d{6}$/);
  res = await call(app, "GET", "/api/admin/registration", { cookie: adminCookie });
  assert.equal(res.data.service.transportOpen, true);
});
