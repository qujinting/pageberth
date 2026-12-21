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

function parseBooleanFlag(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const v = raw.trim().toLowerCase();
  if (["1", "true", "on", "yes"].includes(v)) return true;
  if (["0", "false", "off", "no"].includes(v)) return false;
  throw new Error(`Invalid configuration: ${name} must be a boolean (true/false, 1/0, on/off, yes/no)`);
}

function parseBytesEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw.trim());
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`Invalid configuration: ${name} must be an integer number of bytes between ${min} and ${max}`);
  }
  return value;
}

const storageDriverRaw = (process.env.STORAGE_DRIVER || "local").trim().toLowerCase();
if (storageDriverRaw !== "local" && storageDriverRaw !== "oss") {
  throw new Error("Invalid configuration: STORAGE_DRIVER must be either 'local' or 'oss'");
}
const storageDriver: "local" | "oss" = storageDriverRaw;

const oss = {
  region: process.env.OSS_REGION || "oss-cn-qingdao",
  bucket: (process.env.OSS_BUCKET || "").trim(),
  endpoint: (process.env.OSS_ENDPOINT || "").trim(),
  internalEndpoint: (process.env.OSS_INTERNAL_ENDPOINT || "").trim(),
  accessKeyId: (process.env.OSS_ACCESS_KEY_ID || "").trim(),
  accessKeySecret: (process.env.OSS_ACCESS_KEY_SECRET || "").trim(),
};
if (storageDriver === "oss") {
  const missing = [
    !oss.bucket ? "OSS_BUCKET" : "",
    !oss.accessKeyId ? "OSS_ACCESS_KEY_ID" : "",
    !oss.accessKeySecret ? "OSS_ACCESS_KEY_SECRET" : "",
  ].filter(Boolean);
  if (missing.length) {
    throw new Error(`Invalid configuration: STORAGE_DRIVER=oss requires ${missing.join(", ")} (leave STORAGE_DRIVER=local to use the local data volume)`);
  }
}

function optionalEnv(name: string): string {
  return (process.env[name] || "").trim();
}

const bootstrapAdminEmail = optionalEnv("BOOTSTRAP_ADMIN_EMAIL").toLowerCase();
const bootstrapAdminPassword = process.env.BOOTSTRAP_ADMIN_PASSWORD || "";
if (Boolean(bootstrapAdminEmail) !== Boolean(bootstrapAdminPassword)) {
  throw new Error("Invalid configuration: BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD must be provided together");
}
if (bootstrapAdminEmail) {
  if (bootstrapAdminEmail.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(bootstrapAdminEmail)) {
    throw new Error("Invalid configuration: BOOTSTRAP_ADMIN_EMAIL is not a valid email address");
  }
  if (bootstrapAdminPassword.length < 8 || bootstrapAdminPassword.length > 128) {
    throw new Error("Invalid configuration: BOOTSTRAP_ADMIN_PASSWORD must be 8–128 characters long");
  }
}
const bootstrapAdminName = optionalEnv("BOOTSTRAP_ADMIN_NAME").slice(0, 40) || "管理员";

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
  storageDriver,
  oss,
  /** Deployment hard ceiling for one uploaded image. Runtime settings may only lower the effective limit. */
  maxUploadBytes: parseBytesEnv("MAX_UPLOAD_BYTES", 10 * 1024 * 1024, 256 * 1024, 512 * 1024 * 1024),
  sessionDays: 30,
  bootstrapAdmin: {
    email: bootstrapAdminEmail,
    password: bootstrapAdminPassword,
    name: bootstrapAdminName,
  },
  /** Optional same-process operations console at /admin. When false the UI entry and APIs are hidden. */
  adminConsoleEnabled: parseBooleanFlag("ADMIN_CONSOLE_ENABLED", true),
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
