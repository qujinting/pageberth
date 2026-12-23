import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import OSS from "ali-oss";
import { config } from "./config";
import { db, now } from "./db";

export interface UploadedImage {
  ext: string;
  mime: string;
}

/** Detect real image type from magic bytes. SVG and arbitrary files are not accepted. */
export function sniffImage(buf: Buffer): UploadedImage | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { ext: "png", mime: "image/png" };
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: "jpg", mime: "image/jpeg" };
  }
  if (buf.length >= 6) {
    const sig = buf.subarray(0, 6).toString("ascii");
    if (sig === "GIF87a" || sig === "GIF89a") return { ext: "gif", mime: "image/gif" };
  }
  if (buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") {
    return { ext: "webp", mime: "image/webp" };
  }
  return null;
}

export function newAssetKey(ext: string): string {
  const d = new Date();
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const rand = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  return `assets/${y}/${m}/${rand}.${ext}`;
}

export type StorageKind = "local" | "oss";

export class StorageError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = "StorageError";
  }
}

interface StorageBackendRow {
  id: string;
  name: string;
  kind: "oss";
  region: string;
  bucket: string;
  endpoint: string;
  internal_endpoint: string;
  credentials_enc: string;
  access_key_hint: string;
  origin: "admin" | "env";
  created_by: string | null;
  created_at: number;
  updated_at: number;
  last_test_at: number | null;
  last_test_ok: number | null;
  last_test_error: string | null;
}

interface StorageStateRow {
  id: number;
  write_backend_id: string;
  updated_by: string | null;
  updated_at: number;
}

interface OssCredentials {
  accessKeyId: string;
  accessKeySecret: string;
}

export interface StorageBackendView {
  id: string;
  name: string;
  kind: "oss";
  region: string;
  bucket: string;
  endpoint: string;
  internalEndpoint: string;
  serverEndpoint: string;
  usesInternalEndpoint: boolean;
  accessKeyHint: string;
  origin: "admin" | "env";
  assetCount: number;
  assetBytes: number;
  isWriteTarget: boolean;
  lastTestAt: number | null;
  lastTestOk: boolean | null;
  lastTestError: string | null;
  createdAt: number;
}

export interface StorageAdminView {
  envLocked: "local" | "oss" | null;
  writeBackendId: string;
  writeKind: StorageKind;
  writeLabel: string;
  local: { id: "local"; name: "本地存储"; kind: "local"; assetCount: number; assetBytes: number };
  backends: StorageBackendView[];
}

const ENV_PROFILE_ID = "env-oss";
const LOCAL_ID = "local";
const credentialKey = crypto.createHash("sha256").update(`pageberth-storage-credentials-v1:${config.appSecret}`).digest();
const clients = new Map<string, { stamp: string; client: OSS }>();
let initialized = false;

function encryptCredentials(creds: OssCredentials): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", credentialKey, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(creds), "utf8"), cipher.final()]);
  return `v1:${iv.toString("base64")}:${cipher.getAuthTag().toString("base64")}:${ciphertext.toString("base64")}`;
}

function decryptCredentials(enc: string): OssCredentials {
  try {
    const [version, ivRaw, tagRaw, dataRaw] = enc.split(":");
    if (version !== "v1" || !ivRaw || !tagRaw || !dataRaw) throw new Error("bad envelope");
    const decipher = crypto.createDecipheriv("aes-256-gcm", credentialKey, Buffer.from(ivRaw, "base64"));
    decipher.setAuthTag(Buffer.from(tagRaw, "base64"));
    const plain = Buffer.concat([decipher.update(Buffer.from(dataRaw, "base64")), decipher.final()]).toString("utf8");
    const parsed = JSON.parse(plain) as Partial<OssCredentials>;
    if (!parsed.accessKeyId || !parsed.accessKeySecret) throw new Error("bad credentials");
    return { accessKeyId: parsed.accessKeyId, accessKeySecret: parsed.accessKeySecret };
  } catch {
    throw new StorageError(500, "STORAGE_CREDENTIALS_UNREADABLE", "存储配置凭据无法解密，请检查 APP_SECRET 是否发生变更");
  }
}

function maskAccessKey(id: string): string {
  if (id.length <= 8) return `${id.slice(0, 2)}****`;
  return `${id.slice(0, 4)}****${id.slice(-4)}`;
}

function envLock(): "local" | "oss" | null {
  const raw = (process.env.STORAGE_DRIVER || "").trim().toLowerCase();
  return raw === "local" || raw === "oss" ? raw : null;
}

function backendById(id: string): StorageBackendRow | undefined {
  return db.prepare("SELECT * FROM storage_backends WHERE id = ?").get(id) as StorageBackendRow | undefined;
}

function stateRow(): StorageStateRow | undefined {
  return db.prepare("SELECT * FROM storage_state WHERE id = 1").get() as StorageStateRow | undefined;
}

function ensureEnvProfile(): string {
  const t = now();
  const creds = encryptCredentials({ accessKeyId: config.oss.accessKeyId, accessKeySecret: config.oss.accessKeySecret });
  db.prepare(
    `INSERT INTO storage_backends
       (id, name, kind, region, bucket, endpoint, internal_endpoint, credentials_enc, access_key_hint, origin, created_by, created_at, updated_at)
     VALUES (?, '环境变量 OSS', 'oss', ?, ?, ?, ?, ?, ?, 'env', NULL, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       region = excluded.region, bucket = excluded.bucket, endpoint = excluded.endpoint,
       internal_endpoint = excluded.internal_endpoint, credentials_enc = excluded.credentials_enc,
       access_key_hint = excluded.access_key_hint, updated_at = excluded.updated_at`,
  ).run(
    ENV_PROFILE_ID,
    config.oss.region,
    config.oss.bucket,
    config.oss.endpoint,
    config.oss.internalEndpoint,
    creds,
    maskAccessKey(config.oss.accessKeyId),
    t,
    t,
  );
  return ENV_PROFILE_ID;
}

/**
 * Initialize runtime storage exactly once. A pre-v0.4 database had a single deployment-wide
 * driver: when legacy STORAGE_DRIVER=oss is present, import that config and bind every old row
 * to the imported backend before any new uploads can be routed elsewhere.
 */
export function ensureStorageRuntimeInitialized(): void {
  if (initialized) return;
  const locked = envLock();
  const existingState = stateRow();
  const envProfile = locked === "oss" ? ensureEnvProfile() : null;
  if (!existingState) {
    db.transaction(() => {
      if (envProfile) {
        db.prepare("UPDATE assets SET storage_backend_id = ? WHERE storage_backend_id = ?").run(envProfile, LOCAL_ID);
        db.prepare("INSERT OR IGNORE INTO storage_state (id, write_backend_id, updated_by, updated_at) VALUES (1, ?, NULL, ?)").run(envProfile, now());
      } else {
        db.prepare("INSERT OR IGNORE INTO storage_state (id, write_backend_id, updated_by, updated_at) VALUES (1, ?, NULL, ?)").run(LOCAL_ID, now());
      }
    })();
  }
  initialized = true;
}

export function getStorageEnvLock(): "local" | "oss" | null {
  return envLock();
}

export function getWriteTarget(): { id: string; kind: StorageKind; name: string } {
  ensureStorageRuntimeInitialized();
  const locked = envLock();
  if (locked === "local") return { id: LOCAL_ID, kind: "local", name: "本地存储" };
  if (locked === "oss") {
    const row = backendById(ENV_PROFILE_ID);
    if (!row) throw new StorageError(500, "STORAGE_BACKEND_MISSING", "环境变量指定的 OSS 配置不可用");
    return { id: row.id, kind: "oss", name: row.name };
  }
  const state = stateRow();
  if (state && state.write_backend_id !== LOCAL_ID) {
    const row = backendById(state.write_backend_id);
    if (row) return { id: row.id, kind: "oss", name: row.name };
  }
  return { id: LOCAL_ID, kind: "local", name: "本地存储" };
}

function backendStats(): Map<string, { count: number; bytes: number }> {
  const rows = db
    .prepare("SELECT storage_backend_id AS id, COUNT(*) AS count, COALESCE(SUM(size_bytes), 0) AS bytes FROM assets GROUP BY storage_backend_id")
    .all() as Array<{ id: string; count: number; bytes: number }>;
  return new Map(rows.map((r) => [r.id, { count: Number(r.count), bytes: Number(r.bytes) }]));
}

function serializeBackend(row: StorageBackendRow, targetId: string, stats: Map<string, { count: number; bytes: number }>): StorageBackendView {
  const stat = stats.get(row.id) || { count: 0, bytes: 0 };
  return {
    id: row.id,
    name: row.name,
    kind: "oss",
    region: row.region,
    bucket: row.bucket,
    endpoint: row.endpoint,
    internalEndpoint: row.internal_endpoint || "",
    serverEndpoint: row.internal_endpoint || row.endpoint || "",
    usesInternalEndpoint: Boolean(row.internal_endpoint),
    accessKeyHint: row.access_key_hint,
    origin: row.origin,
    assetCount: stat.count,
    assetBytes: stat.bytes,
    isWriteTarget: targetId === row.id,
    lastTestAt: row.last_test_at,
    lastTestOk: row.last_test_ok === null ? null : Boolean(row.last_test_ok),
    lastTestError: row.last_test_error,
    createdAt: row.created_at,
  };
}

export function getStorageAdminView(): StorageAdminView {
  ensureStorageRuntimeInitialized();
  const target = getWriteTarget();
  const stats = backendStats();
  const localStat = stats.get(LOCAL_ID) || { count: 0, bytes: 0 };
  const rows = db.prepare("SELECT * FROM storage_backends ORDER BY created_at ASC, id ASC").all() as StorageBackendRow[];
  return {
    envLocked: envLock(),
    writeBackendId: target.id,
    writeKind: target.kind,
    writeLabel: target.name,
    local: { id: LOCAL_ID, name: "本地存储", kind: "local", assetCount: localStat.count, assetBytes: localStat.bytes },
    backends: rows.map((row) => serializeBackend(row, target.id, stats)),
  };
}

function parseOssText(input: Record<string, unknown>, key: string, label: string, max: number): string {
  const raw = typeof input[key] === "string" ? (input[key] as string).trim() : "";
  if (!raw) throw new StorageError(400, "STORAGE_CONFIG_INVALID", `${label}不能为空`);
  if (raw.length > max || /[\u0000-\u001f\u007f]/.test(raw)) throw new StorageError(400, "STORAGE_CONFIG_INVALID", `${label}格式不正确`);
  return raw;
}

function parseEndpoint(rawValue: unknown, label: string): string {
  const raw = typeof rawValue === "string" ? rawValue.trim() : "";
  if (!raw) return "";
  if (raw.length > 300) throw new StorageError(400, "STORAGE_CONFIG_INVALID", `${label}过长`);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new StorageError(400, "STORAGE_CONFIG_INVALID", `${label}必须是完整的 URL`);
  }
  const loopbackHttp = url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost");
  if (url.protocol !== "https:" && !loopbackHttp) {
    throw new StorageError(400, "STORAGE_CONFIG_INVALID", `${label}必须使用 HTTPS（本机回环调试地址可用 HTTP）`);
  }
  if (url.username || url.password || url.search || url.hash || (url.pathname && url.pathname !== "/")) {
    throw new StorageError(400, "STORAGE_CONFIG_INVALID", `${label}不能包含路径、参数或账号信息`);
  }
  return url.toString().replace(/\/+$/, "");
}

export function createOssBackend(input: Record<string, unknown>, createdBy: string | null): StorageBackendView {
  ensureStorageRuntimeInitialized();
  const region = parseOssText(input, "region", "Region", 64).toLowerCase();
  if (!/^oss-[a-z0-9-]+$/.test(region)) throw new StorageError(400, "STORAGE_CONFIG_INVALID", "Region 格式不正确，例如 oss-cn-qingdao");
  const bucket = parseOssText(input, "bucket", "Bucket", 63).toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) throw new StorageError(400, "STORAGE_CONFIG_INVALID", "Bucket 名称格式不正确");
  const endpoint = parseEndpoint(input.endpoint, "Endpoint");
  const internalEndpoint = parseEndpoint(input.internalEndpoint, "内网 Endpoint");
  const accessKeyId = parseOssText(input, "accessKeyId", "AccessKey ID", 128);
  const accessKeySecret = parseOssText(input, "accessKeySecret", "AccessKey Secret", 256);
  const nameRaw = typeof input.name === "string" ? input.name.trim() : "";
  const name = nameRaw ? nameRaw.slice(0, 40) : bucket;
  if (/[\u0000-\u001f\u007f]/.test(name)) throw new StorageError(400, "STORAGE_CONFIG_INVALID", "配置名称格式不正确");
  const id = crypto.randomUUID().replace(/-/g, "");
  const t = now();
  const encrypted = encryptCredentials({ accessKeyId, accessKeySecret });
  db.prepare(
    `INSERT INTO storage_backends
       (id, name, kind, region, bucket, endpoint, internal_endpoint, credentials_enc, access_key_hint, origin, created_by, created_at, updated_at)
     VALUES (?, ?, 'oss', ?, ?, ?, ?, ?, ?, 'admin', ?, ?, ?)`,
  ).run(id, name, region, bucket, endpoint, internalEndpoint, encrypted, maskAccessKey(accessKeyId), createdBy, t, t);
  return serializeBackend(backendById(id)!, getWriteTarget().id, backendStats());
}

/** Server operations use the internal endpoint when configured; browser signing must stay public. */
function clientFor(row: StorageBackendRow, mode: "server" | "public" = "server"): OSS {
  const endpoint = mode === "server" ? row.internal_endpoint || row.endpoint : row.endpoint;
  const stamp = `${mode}:${row.updated_at}:${row.credentials_enc}:${endpoint}`;
  const cacheKey = `${row.id}:${mode}`;
  const cached = clients.get(cacheKey);
  if (cached && cached.stamp === stamp) return cached.client;
  const creds = decryptCredentials(row.credentials_enc);
  let loopback = false;
  try {
    const u = new URL(endpoint);
    loopback = u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost");
  } catch {
    loopback = false;
  }
  const client = new OSS({
    region: row.region,
    endpoint: endpoint || undefined,
    bucket: row.bucket,
    accessKeyId: creds.accessKeyId,
    accessKeySecret: creds.accessKeySecret,
    secure: !loopback,
    ...(loopback ? { cname: true } : {}),
  });
  clients.set(cacheKey, { stamp, client });
  return client;
}

export function setOssInternalEndpoint(id: string, rawInternalEndpoint: unknown, _updatedBy: string | null): StorageAdminView {
  ensureStorageRuntimeInitialized();
  const row = backendById(id);
  if (!row) throw new StorageError(404, "STORAGE_BACKEND_NOT_FOUND", "OSS 配置不存在");
  const internalEndpoint = parseEndpoint(rawInternalEndpoint, "内网 Endpoint");
  db.prepare(
    "UPDATE storage_backends SET internal_endpoint = ?, updated_at = ?, last_test_at = NULL, last_test_ok = NULL, last_test_error = NULL WHERE id = ?",
  ).run(internalEndpoint, now(), id);
  clients.delete(`${id}:server`);
  return getStorageAdminView();
}

function safeOssError(err: unknown, creds?: OssCredentials): string {
  const e = err as { code?: string; name?: string; message?: string };
  let text = [e?.code || e?.name || "", e?.message || String(err || "")].filter(Boolean).join(" ");
  if (creds) {
    text = text.split(creds.accessKeySecret).join("***").split(creds.accessKeyId).join("***");
  }
  text = text.replace(/[\r\n\t]+/g, " ").replace(/[\u0000-\u001f]/g, " ").trim();
  return text.slice(0, 240) || "对象存储请求失败";
}

export async function testOssBackend(id: string): Promise<{ ok: true; testedAt: number; backend: StorageBackendView }> {
  ensureStorageRuntimeInitialized();
  const row = backendById(id);
  if (!row) throw new StorageError(404, "STORAGE_BACKEND_NOT_FOUND", "OSS 配置不存在");
  let creds: OssCredentials | undefined;
  let client: OSS | undefined;
  // Keep probes under the same assets/ prefix as real objects: least-privilege RAM policies
  // commonly grant Put/Get/Delete only on assets/* and reject a separate hidden prefix.
  const probeKey = `assets/.pageberth-probes/${crypto.randomUUID()}.txt`;
  const payload = Buffer.from(`pageberth-storage-probe:${Date.now()}`, "utf8");
  let stage = "写入测试";
  try {
    creds = decryptCredentials(row.credentials_enc);
    client = clientFor(row, "server");
    await client.put(probeKey, payload, { mime: "text/plain", headers: { "Cache-Control": "no-store" } });
    stage = "读取测试";
    const got: any = await client.get(probeKey);
    const content = got?.content;
    const body = Buffer.isBuffer(content) ? content : content instanceof Uint8Array ? Buffer.from(content) : content ? Buffer.from(content) : null;
    if (!body || !body.equals(payload)) throw new Error("probe read-back mismatch");
    stage = "删除测试";
    await client.delete(probeKey);
  } catch (err) {
    if (client) {
      try {
        await client.delete(probeKey);
      } catch {
        /* probe cleanup is best effort */
      }
    }
    const detail = `${stage}失败：${safeOssError(err, creds)}`;
    const testedAt = now();
    db.prepare("UPDATE storage_backends SET last_test_at = ?, last_test_ok = 0, last_test_error = ? WHERE id = ?").run(testedAt, detail, id);
    throw new StorageError(400, "STORAGE_TEST_FAILED", `连接测试失败：${detail}`);
  }
  const testedAt = now();
  db.prepare("UPDATE storage_backends SET last_test_at = ?, last_test_ok = 1, last_test_error = NULL WHERE id = ?").run(testedAt, id);
  return { ok: true, testedAt, backend: serializeBackend(backendById(id)!, getWriteTarget().id, backendStats()) };
}

export function setStorageWriteTarget(targetId: string, updatedBy: string | null): StorageAdminView {
  ensureStorageRuntimeInitialized();
  const locked = envLock();
  if (locked) {
    throw new StorageError(409, "STORAGE_ENV_LOCKED", "当前写入目标由部署环境变量 STORAGE_DRIVER 锁定，移除该变量并重启后可在后台管理");
  }
  if (targetId !== LOCAL_ID) {
    const row = backendById(targetId);
    if (!row) throw new StorageError(404, "STORAGE_BACKEND_NOT_FOUND", "OSS 配置不存在");
    if (row.last_test_ok !== 1) {
      throw new StorageError(409, "STORAGE_NOT_VERIFIED", "请先对该 OSS 配置完成连接测试并确认成功，再设为新图片写入目标");
    }
  }
  db.prepare(
    `INSERT INTO storage_state (id, write_backend_id, updated_by, updated_at) VALUES (1, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET write_backend_id = excluded.write_backend_id, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
  ).run(targetId, updatedBy, now());
  return getStorageAdminView();
}

export function deleteOssBackend(id: string): StorageAdminView {
  ensureStorageRuntimeInitialized();
  const row = backendById(id);
  if (!row) throw new StorageError(404, "STORAGE_BACKEND_NOT_FOUND", "OSS 配置不存在");
  const locked = envLock();
  if (locked === "oss" && row.origin === "env") {
    throw new StorageError(409, "STORAGE_ENV_LOCKED", "该配置来自部署环境变量，移除 STORAGE_DRIVER 与 OSS_* 变量并重启后再删除");
  }
  const state = stateRow();
  if (state?.write_backend_id === id || getWriteTarget().id === id) {
    throw new StorageError(409, "STORAGE_BACKEND_ACTIVE", "这份配置仍是新图片的写入目标，请先切换到本地或其他 OSS 配置");
  }
  const inUse = (db.prepare("SELECT COUNT(*) AS c FROM assets WHERE storage_backend_id = ?").get(id) as { c: number }).c;
  if (inUse > 0) {
    throw new StorageError(409, "STORAGE_BACKEND_IN_USE", `仍有 ${inUse} 张图片引用这份 OSS 配置，为保证旧图片可读，不能删除`);
  }
  db.prepare("DELETE FROM storage_backends WHERE id = ?").run(id);
  clients.delete(`${id}:server`);
  clients.delete(`${id}:public`);
  return getStorageAdminView();
}

function resolveBackendId(backendId?: string): string {
  return backendId || getWriteTarget().id;
}

export function getBackendKind(backendId: string): StorageKind {
  ensureStorageRuntimeInitialized();
  if (backendId === LOCAL_ID) return "local";
  const row = backendById(backendId);
  if (!row) throw new StorageError(502, "STORAGE_BACKEND_MISSING", "图片所属的存储配置不存在");
  return row.kind;
}

export async function putObject(key: string, data: Buffer, mime: string, backendId?: string): Promise<string> {
  ensureStorageRuntimeInitialized();
  const id = resolveBackendId(backendId);
  if (id !== LOCAL_ID) {
    const row = backendById(id);
    if (!row) throw new StorageError(502, "STORAGE_BACKEND_MISSING", "目标存储配置不存在");
    await clientFor(row, "server").put(key, data, {
      mime,
      headers: { "Cache-Control": "public, max-age=31536000, immutable" },
    });
    return id;
  }
  const dest = path.join(config.uploadsDir, key);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  await fs.promises.writeFile(dest, data);
  return id;
}

export function signedObjectUrl(key: string, expiresSeconds = 300, backendId?: string): string {
  const id = resolveBackendId(backendId);
  if (id === LOCAL_ID) return "";
  const row = backendById(id);
  if (!row) throw new StorageError(502, "STORAGE_BACKEND_MISSING", "图片所属的存储配置不存在");
  return clientFor(row, "public").signatureUrl(key, { expires: expiresSeconds });
}

export function readLocalObject(key: string): Buffer | null {
  const root = path.resolve(config.uploadsDir);
  const dest = path.resolve(root, key);
  if (!dest.startsWith(root + path.sep)) return null;
  try {
    return fs.readFileSync(dest);
  } catch {
    return null;
  }
}

/** Read bytes directly from the asset's immutable backend (used for same-origin export inlining). */
export async function readObject(key: string, backendId?: string): Promise<Buffer | null> {
  ensureStorageRuntimeInitialized();
  const id = resolveBackendId(backendId);
  if (id === LOCAL_ID) return readLocalObject(key);
  try {
    const row = backendById(id);
    if (!row) return null;
    const result: any = await clientFor(row, "server").get(key);
    const content = result?.content;
    if (Buffer.isBuffer(content)) return content;
    if (content instanceof Uint8Array) return Buffer.from(content);
    return content ? Buffer.from(content) : null;
  } catch {
    return null;
  }
}

export async function deleteObject(key: string, backendId?: string): Promise<void> {
  const id = resolveBackendId(backendId);
  if (id === LOCAL_ID) {
    try {
      fs.unlinkSync(path.join(config.uploadsDir, key));
    } catch {
      /* best-effort cleanup */
    }
    return;
  }
  try {
    const row = backendById(id);
    if (row) await clientFor(row, "server").delete(key);
  } catch {
    /* best-effort cleanup */
  }
}
