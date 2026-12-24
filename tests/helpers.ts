import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import * as Y from "yjs";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export type Db = InstanceType<typeof Database>;

export const TEST_SECRET = "pageberth-reliability-test-secret-0123456789abcdef0123456789";
export const TEST_PASSWORD = "pageberth-test-password-2026";

/** Valid 1x1 transparent PNG used for local upload and restore drills. */
export const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function waitFor(predicate: () => boolean | Promise<boolean>, timeoutMs = 8000, label = "condition"): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return;
    await sleep(30);
  }
  throw new Error(`timed out waiting for ${label}`);
}

export async function freePort(): Promise<number> {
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

export function tempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function removeDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
  } catch {
    // Windows may keep a SQLite handle for a few milliseconds after the child exits.
  }
}

export function isolatedEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) {
    if (
      /^(SMTP_|REGISTRATION_|BACKUP_|BOOTSTRAP_|APP_SECRET|DATA_DIR|PUBLIC_ORIGIN|COOKIE_SECURE|PORT|HOST|COLLAB_|NODE_ENV|ADMIN_CONSOLE_ENABLED|MCP_ENABLED|DIAG_ENABLED|LOG_LEVEL|STORAGE_DRIVER|OSS_|MAX_UPLOAD_BYTES|PAGEBERTH_)/.test(
        key,
      )
    ) {
      delete env[key];
    }
  }
  return { ...env, ...overrides };
}

export interface TestApp {
  proc: ChildProcess;
  port: number;
  collabPort: number;
  baseUrl: string;
  dataDir: string;
  dbPath: string;
  uploadsDir: string;
  origin: string;
  logs: () => string;
  exited: boolean;
  stop: (options?: { keepData?: boolean }) => Promise<void>;
}

export interface StartOptions {
  dataDir?: string;
  /** Runtime directory containing server/ and package.json. Defaults to this checkout. */
  rootDir?: string;
  port?: number;
  collabPort?: number;
  env?: Record<string, string | undefined>;
  expectedVersion?: string;
  waitForHealth?: boolean;
  timeoutMs?: number;
}

/** Start the real Fastify + Hocuspocus server in an isolated DATA_DIR. */
export async function startTestApp(options: StartOptions = {}): Promise<TestApp> {
  const dataDir = options.dataDir ?? tempDir("pageberth-test-");
  fs.mkdirSync(dataDir, { recursive: true });
  const rootDir = options.rootDir ?? ROOT;
  const port = options.port ?? (await freePort());
  const collabPort = options.collabPort ?? (await freePort());
  const baseUrl = `http://127.0.0.1:${port}`;
  const env = isolatedEnv({
    NODE_ENV: "test",
    HOST: "127.0.0.1",
    PORT: String(port),
    COLLAB_PORT: String(collabPort),
    DATA_DIR: dataDir,
    PUBLIC_ORIGIN: baseUrl,
    COOKIE_SECURE: "false",
    APP_SECRET: TEST_SECRET,
    ADMIN_CONSOLE_ENABLED: "true",
    MCP_ENABLED: "false",
    DIAG_ENABLED: "0",
    LOG_LEVEL: "warn",
    STORAGE_DRIVER: "local",
    COLLAB_DEBOUNCE_MS: "100",
    COLLAB_MAX_DEBOUNCE_MS: "250",
    ...options.env,
  });
  const proc = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], {
    cwd: rootDir,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  let logs = "";
  proc.stdout?.on("data", (chunk) => (logs += String(chunk)));
  proc.stderr?.on("data", (chunk) => (logs += String(chunk)));

  let stopped = false;
  const app: TestApp = {
    proc,
    port,
    collabPort,
    baseUrl,
    origin: baseUrl,
    dataDir,
    dbPath: path.join(dataDir, "superdoc.db"),
    uploadsDir: path.join(dataDir, "uploads"),
    logs: () => logs,
    get exited() {
      return proc.exitCode !== null;
    },
    stop: async (stopOptions = {}) => {
      if (stopped) return;
      stopped = true;
      if (proc.exitCode === null) {
        const exited = once(proc, "exit");
        proc.kill();
        await Promise.race([exited, sleep(4000)]);
        if (proc.exitCode === null) {
          proc.kill("SIGKILL");
          await Promise.race([once(proc, "exit"), sleep(1500)]);
        }
      }
      if (!stopOptions.keepData) {
        for (let attempt = 0; attempt < 8; attempt += 1) {
          try {
            fs.rmSync(dataDir, { recursive: true, force: true });
            break;
          } catch {
            await sleep(100);
          }
        }
      }
    },
  };

  if (options.waitForHealth !== false) {
    const deadline = Date.now() + (options.timeoutMs ?? 25_000);
    while (Date.now() < deadline) {
      if (proc.exitCode !== null) throw new Error(`test app exited early (${proc.exitCode}):\n${logs}`);
      try {
        const res = await fetch(`${baseUrl}/api/health`);
        if (res.ok) {
          const health = (await res.json()) as { ok?: boolean; version?: string };
          if (health.ok === true && (!options.expectedVersion || health.version === options.expectedVersion)) return app;
        }
      } catch {
        /* still starting */
      }
      await sleep(80);
    }
    await app.stop({ keepData: Boolean(options.dataDir) });
    throw new Error(`test app did not become healthy:\n${logs}`);
  }
  return app;
}

export interface ApiResult {
  status: number;
  data: any;
  bytes: Buffer;
  text: string;
  headers: Headers;
  cookie?: string;
}

export interface ApiOptions {
  body?: unknown;
  cookie?: string;
  headers?: Record<string, string>;
  form?: FormData;
  rawBody?: BodyInit;
  redirect?: RequestRedirect;
}

export async function api(app: TestApp, method: string, pathname: string, options: ApiOptions = {}): Promise<ApiResult> {
  const headers: Record<string, string> = { Origin: app.baseUrl, ...(options.headers ?? {}) };
  if (options.cookie) headers.Cookie = options.cookie;
  let body: BodyInit | undefined = options.rawBody;
  if (options.form) {
    body = options.form;
  } else if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.body);
  }
  const res = await fetch(`${app.baseUrl}${pathname}`, {
    method,
    headers,
    body,
    redirect: options.redirect ?? "follow",
  });
  const bytes = Buffer.from(await res.arrayBuffer());
  const text = bytes.toString("utf8");
  let data: any = null;
  const contentType = res.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    data = text ? JSON.parse(text) : null;
  } else if (contentType.startsWith("text/")) {
    data = text;
  }
  const setCookie = res.headers.get("set-cookie");
  return { status: res.status, data, bytes, text, headers: res.headers, cookie: setCookie ? setCookie.split(";")[0] : undefined };
}

export function queryDb<T>(app: Pick<TestApp, "dbPath">, fn: (db: Db) => T, readonly = false): T {
  const db = new Database(app.dbPath, { readonly, fileMustExist: true });
  try {
    db.pragma("busy_timeout = 6000");
    return fn(db);
  } finally {
    db.close();
  }
}

export interface Session {
  cookie: string;
  user: { id: string; email: string; name: string; role: "admin" | "member"; createdAt?: number };
  pageId?: string;
}

export async function setupAdmin(app: TestApp, email = "admin@example.test", password = TEST_PASSWORD): Promise<Session> {
  const res = await api(app, "POST", "/api/auth/setup", {
    body: { email, name: "Test Admin", password },
  });
  if (res.status !== 201 || !res.cookie) throw new Error(`admin setup failed (${res.status}): ${res.text}`);
  return { cookie: res.cookie, user: res.data.user, pageId: res.data.pageId };
}

export async function login(app: TestApp, email: string, password = TEST_PASSWORD, adminConsole = false): Promise<Session> {
  const res = await api(app, "POST", adminConsole ? "/api/admin/login" : "/api/auth/login", { body: { email, password } });
  if ((res.status !== 200 && res.status !== 201) || !res.cookie) throw new Error(`login failed (${res.status}): ${res.text}`);
  return { cookie: res.cookie, user: res.data.user };
}

export async function createMember(
  app: TestApp,
  adminCookie: string,
  email: string,
  name = "Test Member",
  password = TEST_PASSWORD,
): Promise<Session> {
  const res = await api(app, "POST", "/api/admin/users", {
    cookie: adminCookie,
    body: { email, name, password, role: "member" },
  });
  if (res.status !== 201) throw new Error(`member creation failed (${res.status}): ${res.text}`);
  const session = await login(app, email, password);
  if (session.user.id !== res.data.member.id) throw new Error("member login returned a different user");
  return session;
}

export async function createPage(app: TestApp, cookie: string, title: string): Promise<any> {
  const res = await api(app, "POST", "/api/pages", { cookie, body: { title } });
  if (res.status !== 201) throw new Error(`page creation failed (${res.status}): ${res.text}`);
  return res.data.page;
}

export async function uploadImage(
  app: TestApp,
  cookie: string,
  pageId: string,
  options: { bytes?: Buffer; filename?: string; shareToken?: string } = {},
): Promise<ApiResult> {
  const form = new FormData();
  const bytes = options.bytes ?? TINY_PNG;
  form.append("file", new Blob([new Uint8Array(bytes)], { type: "image/png" }), options.filename ?? "fixture.png");
  const pathname = options.shareToken ? `/s/${encodeURIComponent(options.shareToken)}/api/assets` : `/api/assets?pageId=${encodeURIComponent(pageId)}`;
  return api(app, "POST", pathname, { cookie, form });
}

export async function resolveShare(app: TestApp, token: string) {
  const res = await api(app, "POST", "/api/shares/resolve", { body: { token } });
  if (res.status !== 200 || !res.cookie) throw new Error(`share resolve failed (${res.status}): ${res.text}`);
  return { cookie: res.cookie, data: res.data };
}

export function runBackupCli(dataDir: string, args: string[] = [], extraEnv: Record<string, string> = {}) {
  const result = spawnSync(process.execPath, ["--import", "tsx", "server/backup-cli.ts", ...args], {
    cwd: ROOT,
    env: isolatedEnv({
      NODE_ENV: "test",
      DATA_DIR: dataDir,
      APP_SECRET: TEST_SECRET,
      STORAGE_DRIVER: "local",
      ...extraEnv,
    }),
    encoding: "utf8",
    windowsHide: true,
    timeout: 30_000,
  });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "", error: result.error };
}

export function encodeXmlTextState(text: string): Buffer {
  // A minimal valid Hocuspocus/Yjs payload in the same "document-store" shape as BlockNote.
  const doc = new Y.Doc();
  try {
    const fragment = doc.getXmlFragment("document-store");
    const paragraph = new Y.XmlElement("paragraph");
    const textNode = new Y.XmlText();
    if (text) textNode.insert(0, text);
    paragraph.insert(0, [textNode]);
    fragment.insert(0, [paragraph]);
    return Buffer.from(Y.encodeStateAsUpdate(doc));
  } finally {
    doc.destroy();
  }
}
