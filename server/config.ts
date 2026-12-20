import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

/** Minimal .env loader (no dependency). Existing process env wins. */
function loadDotEnv(file: string) {
  let content: string;
  try {
    if (!fs.existsSync(file)) return;
    content = fs.readFileSync(file, "utf8");
  } catch {
    // e.g. production EnvironmentFile owned by root and unreadable by the service user
    return;
  }
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

const root = process.cwd();
loadDotEnv(path.join(root, ".env"));
loadDotEnv(path.join(root, ".env.local"));

const isProd = process.env.NODE_ENV === "production";
const dataDir = path.resolve(root, process.env.DATA_DIR || "./data");
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(path.join(dataDir, "uploads"), { recursive: true });

let appSecret = process.env.APP_SECRET || "";
if (!appSecret) {
  // Dev-only fallback, persisted so sessions survive restarts.
  const secretFile = path.join(dataDir, ".dev-secret");
  if (fs.existsSync(secretFile)) appSecret = fs.readFileSync(secretFile, "utf8").trim();
  else {
    appSecret = crypto.randomBytes(32).toString("hex");
    fs.writeFileSync(secretFile, appSecret, { mode: 0o600 });
  }
}

export const config = {
  isProd,
  port: Number(process.env.PORT || 3100),
  host: process.env.HOST || "0.0.0.0",
  collabPort: Number(process.env.COLLAB_PORT || 3101),
  publicOrigin: (process.env.PUBLIC_ORIGIN || "http://localhost:3100").replace(/\/+$/, ""),
  appSecret,
  dataDir,
  dbPath: path.join(dataDir, "superdoc.db"),
  uploadsDir: path.join(dataDir, "uploads"),
  cookieSecure: process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === "true" : isProd,
  storageDriver: (process.env.STORAGE_DRIVER || "local") as "local" | "oss",
  oss: {
    region: process.env.OSS_REGION || "oss-cn-qingdao",
    bucket: process.env.OSS_BUCKET || "",
    endpoint: process.env.OSS_ENDPOINT || "",
    internalEndpoint: process.env.OSS_INTERNAL_ENDPOINT || "",
    accessKeyId: process.env.OSS_ACCESS_KEY_ID || "",
    accessKeySecret: process.env.OSS_ACCESS_KEY_SECRET || "",
  },
  maxUploadBytes: 10 * 1024 * 1024,
  sessionDays: 30,
  // OAuth-protected MCP endpoint. Enabled by default because every tool call still requires
  // a user-authorized bearer token; operators can turn the endpoint off for hardened installs.
  mcpEnabled: process.env.MCP_ENABLED !== "false" && process.env.MCP_ENABLED !== "0",
  trashRetentionDays: Math.max(0, Number(process.env.TRASH_RETENTION_DAYS ?? 30) || 0),
  versionIntervalMs:
    process.env.VERSION_INTERVAL_MS !== undefined ? Math.max(0, Number(process.env.VERSION_INTERVAL_MS) || 0) : 5 * 60 * 1000,
  versionLimit: Math.max(5, Number(process.env.VERSION_LIMIT) || 50),
  // Yjs updates are still relayed to collaborators immediately; these only pace SQLite snapshots.
  collabDebounceMs: Math.max(100, Number(process.env.COLLAB_DEBOUNCE_MS || 1000) || 1000),
  collabMaxDebounceMs: Math.max(100, Number(process.env.COLLAB_MAX_DEBOUNCE_MS || 5000) || 5000),
};

export const allowedOrigins = new Set(
  [
    config.publicOrigin,
    "http://localhost:3100",
    "http://127.0.0.1:3100",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
  ].filter(Boolean),
);
