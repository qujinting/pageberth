import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import multipart from "@fastify/multipart";
import formbody from "@fastify/formbody";
import fastifyStatic from "@fastify/static";
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { config } from "./config";
import { db, now, type AssetRow, type PageRow, type ShareRow, type TemplateRow, type UserRow, type ShareRole, type Role } from "./db";
import {
  badOrigin,
  adminUserFromRequest,
  createAdminSession,
  createSession,
  destroySession,
  findShareByToken,
  hashPassword,
  parseCookies,
  publicUser,
  randomId,
  rateLimit,
  serializeCookie,
  shareCookie,
  shareTokenFor,
  sha256Hex,
  userFromRequest,
  userFromToken,
  verifyPassword,
} from "./security";
import {
  StorageError,
  createOssBackend,
  deleteObject,
  deleteOssBackend,
  ensureStorageRuntimeInitialized,
  getBackendKind,
  getStorageAdminView,
  getWriteTarget,
  newAssetKey,
  putObject,
  readLocalObject,
  readObject,
  setOssInternalEndpoint,
  setStorageWriteTarget,
  signedObjectUrl,
  sniffImage,
  testOssBackend,
} from "./storage";
import {
  applyRestoredState,
  broadcastToPage,
  disconnectAll,
  disconnectPage,
  getCurrentPageState,
  getCollabLiveRooms,
  insertVersionRecord,
  startCollab,
  stopCollab,
} from "./collab";
import { extractPlainTextFromState } from "./ytext";
import {
  getDiagnostics,
  recordHttpRequest,
  sanitizeDiagPath,
  setDiagnosticsEnabled,
  startDiagnostics,
  stopDiagnostics,
  trackCollabTunnel,
} from "./diagnostics";
import {
  canReadPublicPage,
  isPublicExpired,
  PUBLIC_EXPIRED_CODE,
  PUBLIC_EXPIRED_MESSAGE,
} from "./publicValidity";
import { registerOAuth, revokeAllUserOAuthTokens } from "./mcp/oauth";
import { closeMcp, registerMcp } from "./mcp/routes";
import { APP_VERSION } from "./version";
import {
  SettingError,
  getRuntimeSettings,
  listAdminAudit,
  listSettings,
  resetRuntimeSetting,
  updateRuntimeSetting,
  writeAdminAudit,
} from "./settings";
import { AdminProjectError, getAdminOverview, listAdminProjects, setAdminProjectStatus } from "./admin";
import { bootstrapAdminIfConfigured } from "./bootstrap";
import { EmailAdminError, saveSmtpConfig, testSmtpEmail } from "./email";
import {
  RegistrationError,
  getRegistrationAdminView,
  registerAccount,
  registrationAvailable,
  sendRegistrationCode,
  shutdownRegistrationRuntime,
  syncRegistrationRuntime,
} from "./registration";

ensureStorageRuntimeInitialized();

class HttpError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message?: string,
    public retryAfterSeconds?: number,
  ) {
    super(message || code);
  }
}

const app = Fastify({
  logger: config.isProd
    ? { level: process.env.LOG_LEVEL || "warn", redact: ["req.headers.cookie", "req.headers.authorization"] }
    : { level: process.env.LOG_LEVEL || "warn" },
  trustProxy: true,
  bodyLimit: 2 * 1024 * 1024,
});

await app.register(multipart, {
  limits: { fileSize: config.maxUploadBytes, files: 1, fields: 8, parts: 12 },
});
await app.register(formbody);

function formatBytesLimit(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    const mb = bytes / (1024 * 1024);
    return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function applyRuntimeSettings(): void {
  setDiagnosticsEnabled(getRuntimeSettings().diagnosticsEnabled);
}

app.addHook("preHandler", async (req, reply) => {
  if (req.method !== "GET" && req.method !== "HEAD" && badOrigin(req.raw)) {
    return reply.code(403).send({ error: "BAD_ORIGIN", message: "请求来源不被允许" });
  }
});

app.addHook("onSend", async (_req, reply, payload) => {
  reply.header("X-Content-Type-Options", "nosniff");
  reply.header("Referrer-Policy", "same-origin");
  if (!reply.getHeader("Cache-Control")) reply.header("Cache-Control", "no-store");
  return payload;
});

app.addHook("onResponse", async (req, reply) => {
  recordHttpRequest({
    method: req.method,
    path: sanitizeDiagPath(req.raw.url),
    statusCode: reply.statusCode,
    durationMs: reply.elapsedTime,
  });
});

app.setErrorHandler((err: any, req, reply) => {
  if (err instanceof HttpError) {
    if (err.retryAfterSeconds) reply.header("Retry-After", String(err.retryAfterSeconds));
    return reply.code(err.statusCode).send({ error: err.code, message: err.message });
  }
  const code = String(err?.code || "");
  if (code === "FST_REQ_FILE_TOO_LARGE" || code === "FST_FILES_LIMIT" || /file size limit|too large/i.test(String(err?.message || ""))) {
    return reply.code(413).send({ error: "FILE_TOO_LARGE", message: `图片大小超过 ${formatBytesLimit(config.maxUploadBytes)} 限制` });
  }
  if (err?.statusCode === 400 || code.startsWith("FST_ERR_CTP")) {
    return reply.code(400).send({ error: "BAD_REQUEST", message: "请求格式有误" });
  }
  req.log.error(err);
  return reply.code(500).send({ error: "INTERNAL_ERROR", message: "服务暂时出了点状况，请稍后再试" });
});

registerOAuth(app);
registerMcp(app);

// ───────────────────────── helpers ─────────────────────────

function requireUser(req: FastifyRequest): UserRow {
  const user = userFromRequest(req.raw);
  if (!user) throw new HttpError(401, "UNAUTHENTICATED", "请先登录");
  return user;
}

function requireOwner(req: FastifyRequest): UserRow {
  const user = adminUserFromRequest(req.raw) ?? userFromRequest(req.raw);
  if (!user) throw new HttpError(401, "UNAUTHENTICATED", "请先登录");
  if (user.role !== "admin") throw new HttpError(403, "FORBIDDEN", "仅系统管理员可以执行此操作");
  return user;
}

/** Optional operations console: hidden entirely when ADMIN_CONSOLE_ENABLED is off, otherwise admin-only. */
function requireAdminConsole(req: FastifyRequest): UserRow {
  if (!config.adminConsoleEnabled) throw new HttpError(404, "NOT_FOUND", "接口不存在");
  return requireOwner(req);
}

function livePage(pageId: string): PageRow {
  const page = db
    .prepare("SELECT * FROM pages WHERE id = ? AND deleted_at IS NULL AND moderation_status = 'active'")
    .get(pageId) as PageRow | undefined;
  if (!page) throw new HttpError(404, "PAGE_NOT_FOUND", "页面不存在、已被删除或暂不可用");
  return page;
}

/** Resolve a live, active page that belongs to the signed-in user. Others look like a 404. */
function ownedLivePage(user: UserRow, pageId: string): PageRow {
  const page = livePage(pageId);
  if (page.owner_id !== user.id) throw new HttpError(404, "PAGE_NOT_FOUND", "页面不存在、已被删除或暂不可用");
  return page;
}

function requirePageOwner(req: FastifyRequest, pageId: string): { user: UserRow; page: PageRow } {
  const user = requireUser(req);
  return { user, page: ownedLivePage(user, pageId) };
}

function pageDto(p: PageRow) {
  return {
    id: p.id,
    title: p.title,
    parentId: p.parent_id,
    position: p.position,
    createdAt: p.created_at,
    updatedAt: p.updated_at,
    ownerId: p.owner_id,
    publicExpiresAt: p.public_expires_at ?? null,
  };
}

function shareLink(row: ShareRow) {
  const token = shareTokenFor(row.id);
  return {
    id: row.id,
    role: row.role,
    url: `${config.publicOrigin}/s/${token}`,
    createdAt: row.created_at,
  };
}

function body(req: FastifyRequest): Record<string, any> {
  return (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, any>;
}

function cleanText(v: unknown, max: number): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

function validEmail(v: string): boolean {
  return v.length <= 160 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
}

function validPassword(v: unknown): v is string {
  return typeof v === "string" && v.length >= 8 && v.length <= 128;
}

function isRole(v: unknown): v is Role {
  return v === "admin" || v === "member";
}

function countAdmins(): number {
  return (db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'").get() as { c: number }).c;
}

// ── page tree helpers (v2) ────────────────────────────────────────────────
const MAX_PAGE_DEPTH = 5; // levels including the page itself

function ownedLivePages(ownerId: string): PageRow[] {
  return db
    .prepare("SELECT * FROM pages WHERE owner_id = ? AND deleted_at IS NULL AND moderation_status = 'active' ORDER BY position ASC, created_at ASC")
    .all(ownerId) as PageRow[];
}

/** Private workspace list: a signed-in user only ever sees their own active pages. */
function visibleLivePages(user: UserRow): PageRow[] {
  return ownedLivePages(user.id);
}

// ── public validity timers ─────────────────────────────────────────────────
// Requests are always checked against public_expires_at at read time. These timers additionally
// sever already-open collaboration sockets at the exact deadline so non-admin/guest live sessions
// cannot keep syncing past expiry.
const MAX_TIMER_DELAY = 2_147_483_647;
const publicExpiryTimers = new Map<string, ReturnType<typeof setTimeout>>();

function cancelPublicExpiryTimer(pageId: string): void {
  const timer = publicExpiryTimers.get(pageId);
  if (timer) {
    clearTimeout(timer);
    publicExpiryTimers.delete(pageId);
  }
}

function schedulePublicExpiryTimer(pageId: string): void {
  cancelPublicExpiryTimer(pageId);
  const page = db.prepare("SELECT * FROM pages WHERE id = ? AND deleted_at IS NULL").get(pageId) as PageRow | undefined;
  const expiresAt = page?.public_expires_at;
  if (!page || typeof expiresAt !== "number" || expiresAt <= 0) return;
  const remaining = expiresAt - Date.now();
  if (remaining <= 0) {
    disconnectPage(pageId);
    return;
  }
  const timer = setTimeout(
    () => {
      publicExpiryTimers.delete(pageId);
      const fresh = db.prepare("SELECT * FROM pages WHERE id = ? AND deleted_at IS NULL").get(pageId) as PageRow | undefined;
      if (!fresh) return;
      const freshExpiry = fresh.public_expires_at;
      if (typeof freshExpiry !== "number" || freshExpiry <= 0) return;
      if (freshExpiry > Date.now()) {
        // Long deadlines are scheduled in chunks to stay below Node's maximum timer delay.
        schedulePublicExpiryTimer(pageId);
        return;
      }
      disconnectPage(pageId);
    },
    Math.min(remaining, MAX_TIMER_DELAY),
  );
  timer.unref?.();
  publicExpiryTimers.set(pageId, timer);
}

function scheduleAllPublicExpiryTimers(): void {
  const rows = db
    .prepare("SELECT id FROM pages WHERE deleted_at IS NULL AND public_expires_at IS NOT NULL")
    .all() as { id: string }[];
  for (const row of rows) schedulePublicExpiryTimer(row.id);
}

function pageDepth(pageId: string): number {
  let depth = 0;
  let cur: PageRow | undefined = db.prepare("SELECT * FROM pages WHERE id = ?").get(pageId) as PageRow | undefined;
  const seen = new Set<string>();
  while (cur?.parent_id && !seen.has(cur.parent_id)) {
    seen.add(cur.parent_id);
    const parent: PageRow | undefined = db.prepare("SELECT * FROM pages WHERE id = ?").get(cur.parent_id) as PageRow | undefined;
    if (!parent) break;
    depth += 1;
    cur = parent;
  }
  return depth;
}

function liveDescendants(root: PageRow): PageRow[] {
  const all = ownedLivePages(root.owner_id);
  const out: PageRow[] = [];
  const queue = [root.id];
  const seen = new Set<string>([root.id]);
  while (queue.length) {
    const current = queue.shift()!;
    for (const p of all) {
      if (p.parent_id === current && !seen.has(p.id)) {
        seen.add(p.id);
        out.push(p);
        queue.push(p.id);
      }
    }
  }
  return out;
}

function subtreeHeight(root: PageRow): number {
  const all = ownedLivePages(root.owner_id);
  let max = 0;
  const walk = (id: string, depth: number) => {
    max = Math.max(max, depth);
    for (const p of all) if (p.parent_id === id) walk(p.id, depth + 1);
  };
  walk(root.id, 0);
  return max;
}

function siblingsOf(ownerId: string, parentId: string | null, excludeId?: string): PageRow[] {
  return ownedLivePages(ownerId).filter((p) => (p.parent_id ?? null) === (parentId ?? null) && p.id !== excludeId);
}

function nextSiblingPosition(ownerId: string, parentId: string | null): number {
  const siblings = siblingsOf(ownerId, parentId);
  return siblings.reduce((m, p) => Math.max(m, p.position || 0), 0) + 1;
}

function movePageTo(user: UserRow, page: PageRow, parentId: string | null, index?: number): void {
  const pageId = page.id;
  if (parentId === pageId) throw new HttpError(400, "BAD_PARENT", "页面不能成为自己的子页面");
  if (parentId) {
    ownedLivePage(user, parentId);
    const subtreeIds = new Set([pageId, ...liveDescendants(page).map((p) => p.id)]);
    if (subtreeIds.has(parentId)) throw new HttpError(400, "BAD_PARENT", "页面不能移动到自己的子页面下");
    const newDepth = pageDepth(parentId) + 1;
    if (newDepth + subtreeHeight(page) > MAX_PAGE_DEPTH - 1) {
      throw new HttpError(400, "PAGE_TOO_DEEP", `页面层级最多 ${MAX_PAGE_DEPTH} 级`);
    }
  }
  const oldParent = page.parent_id ?? null;
  const targetSiblings = siblingsOf(user.id, parentId, pageId);
  let at = targetSiblings.length;
  if (index !== undefined && Number.isInteger(index)) at = Math.max(0, Math.min(targetSiblings.length, index));
  const ordered = [...targetSiblings];
  ordered.splice(at, 0, page);
  const oldSiblings = oldParent === parentId ? [] : siblingsOf(user.id, oldParent, pageId);
  const t = now();
  db.transaction(() => {
    db.prepare("UPDATE pages SET parent_id = ?, updated_at = ? WHERE id = ?").run(parentId, t, pageId);
    ordered.forEach((p, i) => db.prepare("UPDATE pages SET position = ? WHERE id = ?").run(i + 1, p.id));
    oldSiblings.forEach((p, i) => db.prepare("UPDATE pages SET position = ? WHERE id = ?").run(i + 1, p.id));
  })();
}

// ── recycle bin helpers (v2) ──────────────────────────────────────────────
const TRASH_ROOT_CONDITION = "deleted_at IS NOT NULL AND (deleted_batch = id OR deleted_batch IS NULL)";

/** Permanently remove one or more trashed page batches (root id = page id). */
async function purgeTrashRoots(rootIds: string[], ownerId?: string): Promise<{ pages: number; assets: number }> {
  let pagesDeleted = 0;
  let assetsDeleted = 0;
  const objectKeys: Array<{ key: string; backendId: string }> = [];
  db.transaction(() => {
    for (const rootId of rootIds) {
      const rows = (
        ownerId
          ? db
              .prepare("SELECT id FROM pages WHERE deleted_at IS NOT NULL AND (id = ? OR deleted_batch = ?) AND owner_id = ?")
              .all(rootId, rootId, ownerId)
          : db.prepare("SELECT id FROM pages WHERE deleted_at IS NOT NULL AND (id = ? OR deleted_batch = ?)").all(rootId, rootId)
      ) as { id: string }[];
      if (!rows.length) continue;
      const ids = rows.map((r) => r.id);
      const ph = ids.map(() => "?").join(",");
      const linked = db
        .prepare(`SELECT DISTINCT a.id FROM assets a JOIN page_assets pa ON pa.asset_id = a.id WHERE pa.page_id IN (${ph})`)
        .all(...ids) as { id: string }[];
      db.prepare(`DELETE FROM pages WHERE id IN (${ph})`).run(...ids);
      pagesDeleted += ids.length;
      for (const a of linked) {
        const stillUsed = db.prepare("SELECT 1 AS ok FROM page_assets WHERE asset_id = ? LIMIT 1").get(a.id);
        if (stillUsed) continue;
        const asset = db.prepare("SELECT object_key, storage_backend_id FROM assets WHERE id = ?").get(a.id) as
          | { object_key: string; storage_backend_id: string }
          | undefined;
        if (!asset) continue;
        db.prepare("DELETE FROM assets WHERE id = ?").run(a.id);
        objectKeys.push({ key: asset.object_key, backendId: asset.storage_backend_id || "local" });
        assetsDeleted += 1;
      }
    }
  })();
  for (const { key, backendId } of objectKeys) {
    try {
      await deleteObject(key, backendId);
    } catch (e) {
      app.log.warn({ err: e }, "failed to remove orphaned asset from object storage");
    }
  }
  return { pages: pagesDeleted, assets: assetsDeleted };
}

/** Permanently remove all pages (live and trashed) owned by a user when the account is removed. */
async function purgeUserContent(userId: string): Promise<{ pages: number; assets: number }> {
  let pagesDeleted = 0;
  let assetsDeleted = 0;
  const objectKeys: Array<{ key: string; backendId: string }> = [];
  db.transaction(() => {
    const rows = db.prepare("SELECT id FROM pages WHERE owner_id = ?").all(userId) as { id: string }[];
    if (!rows.length) return;
    const ids = rows.map((r) => r.id);
    const ph = ids.map(() => "?").join(",");
    const linked = db
      .prepare(`SELECT DISTINCT a.id FROM assets a JOIN page_assets pa ON pa.asset_id = a.id WHERE pa.page_id IN (${ph})`)
      .all(...ids) as { id: string }[];
    db.prepare("DELETE FROM pages WHERE owner_id = ?").run(userId);
    pagesDeleted = ids.length;
    for (const a of linked) {
      const stillUsed = db.prepare("SELECT 1 AS ok FROM page_assets WHERE asset_id = ? LIMIT 1").get(a.id);
      if (stillUsed) continue;
      const asset = db.prepare("SELECT object_key, storage_backend_id FROM assets WHERE id = ?").get(a.id) as
        | { object_key: string; storage_backend_id: string }
        | undefined;
      if (!asset) continue;
      db.prepare("DELETE FROM assets WHERE id = ?").run(a.id);
      objectKeys.push({ key: asset.object_key, backendId: asset.storage_backend_id || "local" });
      assetsDeleted += 1;
    }
  })();
  for (const { key, backendId } of objectKeys) {
    try {
      await deleteObject(key, backendId);
    } catch (e) {
      app.log.warn({ err: e }, "failed to remove orphaned asset from object storage");
    }
  }
  return { pages: pagesDeleted, assets: assetsDeleted };
}

function trashRootIds(ownerId?: string): string[] {
  return (
    ownerId
      ? (db
          .prepare(`SELECT id FROM pages WHERE ${TRASH_ROOT_CONDITION} AND owner_id = ? ORDER BY deleted_at DESC`)
          .all(ownerId) as { id: string }[])
      : (db.prepare(`SELECT id FROM pages WHERE ${TRASH_ROOT_CONDITION} ORDER BY deleted_at DESC`).all() as { id: string }[])
  ).map((r) => r.id);
}

/** Auto-purge pages that stayed in the recycle bin longer than the retention window. */
async function purgeExpiredTrash(): Promise<{ batches: number; pages: number; assets: number }> {
  const days = getRuntimeSettings().trashRetentionDays;
  if (days <= 0) return { batches: 0, pages: 0, assets: 0 };
  const cutoff = now() - days * 24 * 60 * 60 * 1000;
  const roots = db
    .prepare(
      `SELECT id FROM pages WHERE deleted_at IS NOT NULL AND deleted_at < ? AND (deleted_batch = id OR deleted_batch IS NULL)`,
    )
    .all(cutoff) as { id: string }[];
  if (!roots.length) return { batches: 0, pages: 0, assets: 0 };
  const res = await purgeTrashRoots(roots.map((r) => r.id));
  return { batches: roots.length, ...res };
}

// ── full-text search (v2) ─────────────────────────────────────────────────
const LIKE_ESC = " ESCAPE '\\'";

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, "\\$&");
}

function buildSnippet(text: string, terms: string[]): string {
  if (!text) return "";
  const lower = text.toLowerCase();
  let hit = -1;
  for (const t of terms) {
    const i = lower.indexOf(t.toLowerCase());
    if (i >= 0 && (hit < 0 || i < hit)) hit = i;
  }
  const maxLen = 96;
  if (hit < 0) return text.length > 130 ? text.slice(0, 129) + "…" : text;
  const start = Math.max(0, hit - 28);
  const end = Math.min(text.length, start + maxLen);
  return (start > 0 ? "…" : "") + text.slice(start, end) + (end < text.length ? "…" : "");
}

/** Upgrade helper: index any live Yjs documents that predate the search table. */
function backfillSearchIndex(): number {
  const rows = db
    .prepare(
      `SELECT d.page_id, d.state FROM yjs_docs d
       JOIN pages p ON p.id = d.page_id
       LEFT JOIN page_search s ON s.page_id = d.page_id
       WHERE p.deleted_at IS NULL AND s.page_id IS NULL`,
    )
    .all() as { page_id: string; state: Buffer }[];
  if (!rows.length) return 0;
  const upsert = db.prepare(
    `INSERT INTO page_search (page_id, text, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(page_id) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at`,
  );
  const t = now();
  db.transaction(() => {
    for (const r of rows) upsert.run(r.page_id, extractPlainTextFromState(r.state), t);
  })();
  return rows.length;
}

interface ShareAuth {
  share: ShareRow;
  token: string;
  page: PageRow;
}

function requireShare(req: FastifyRequest): ShareAuth {
  const token = String((req.params as any).token || "");
  const cookies = parseCookies(req.headers.cookie);
  if (!token || cookies.sd_share !== token) {
    throw new HttpError(401, "SHARE_SESSION_MISSING", "分享会话已失效，请重新打开分享链接");
  }
  const share = findShareByToken(token);
  if (!share) throw new HttpError(404, "SHARE_INACTIVE", "分享链接已失效");
  const page = livePage(share.page_id);
  if (!canReadPublicPage(page)) throw new HttpError(410, PUBLIC_EXPIRED_CODE, PUBLIC_EXPIRED_MESSAGE);
  return { share, token, page };
}

async function sendAsset(req: FastifyRequest, reply: FastifyReply, asset: AssetRow) {
  const inline = (req.query as any)?.inline === "1" || (req.query as any)?.raw === "1";
  const backendId = asset.storage_backend_id || "local";
  let kind: "local" | "oss";
  try {
    kind = getBackendKind(backendId);
  } catch (e) {
    reply.log.error(e);
    throw new HttpError(502, "STORAGE_ERROR", "图片存储服务暂时不可用");
  }
  if (kind === "oss" && !inline) {
    let url: string;
    try {
      url = signedObjectUrl(asset.object_key, 300, backendId);
    } catch (e) {
      reply.log.error(e);
      throw new HttpError(502, "STORAGE_ERROR", "图片存储服务暂时不可用");
    }
    return reply
      .code(302)
      .header("Location", url)
      .header("Cache-Control", "private, no-store")
      .header("Referrer-Policy", "no-referrer")
      .send();
  }
  let buf: Buffer | null;
  if (kind === "oss") {
    try {
      buf = await readObject(asset.object_key, backendId);
    } catch (e) {
      reply.log.error(e);
      throw new HttpError(502, "STORAGE_ERROR", "图片存储服务暂时不可用");
    }
  } else {
    buf = readLocalObject(asset.object_key);
  }
  if (!buf) throw new HttpError(404, "ASSET_MISSING", "图片文件不存在");
  return reply
    .code(200)
    .header("Content-Type", asset.mime)
    .header("Content-Length", String(buf.length))
    .header("Cache-Control", inline ? "private, no-store" : "private, max-age=300")
    .header("Content-Disposition", "inline")
    .header("X-Content-Type-Options", "nosniff")
    .send(buf);
}

async function handleImageUpload(
  req: FastifyRequest,
  reply: FastifyReply,
  ctx: { pageId: string; userId: string | null; shareId: string | null },
) {
  let file;
  try {
    file = await req.file();
  } catch (e: any) {
    if (e?.code === "FST_REQ_FILE_TOO_LARGE") {
      throw new HttpError(413, "FILE_TOO_LARGE", `图片大小超过 ${formatBytesLimit(config.maxUploadBytes)} 限制`);
    }
    throw e;
  }
  if (!file) throw new HttpError(400, "FILE_REQUIRED", "请选择图片文件");
  let buf: Buffer;
  try {
    buf = await file.toBuffer();
  } catch (e: any) {
    if (e?.code === "FST_REQ_FILE_TOO_LARGE" || /file size limit|too large/i.test(String(e?.message || ""))) {
      throw new HttpError(413, "FILE_TOO_LARGE", `图片大小超过 ${formatBytesLimit(config.maxUploadBytes)} 限制`);
    }
    throw e;
  }
  if (file.file?.truncated) throw new HttpError(413, "FILE_TOO_LARGE", `图片大小超过 ${formatBytesLimit(config.maxUploadBytes)} 限制`);
  const effectiveUploadLimit = getRuntimeSettings().uploadMaxBytes;
  if (buf.length > effectiveUploadLimit) {
    throw new HttpError(413, "FILE_TOO_LARGE", `图片大小超过 ${formatBytesLimit(effectiveUploadLimit)} 限制`);
  }
  if (!buf.length) throw new HttpError(400, "FILE_EMPTY", "图片文件为空");
  const kind = sniffImage(buf);
  if (!kind) throw new HttpError(415, "UNSUPPORTED_IMAGE", "仅支持 PNG、JPEG、WebP、GIF 图片");

  const id = randomId();
  const key = newAssetKey(kind.ext);
  const originalName = (file.filename || "image").slice(0, 180);
  let target: { id: string; kind: "local" | "oss"; name: string };
  try {
    target = getWriteTarget();
    await putObject(key, buf, kind.mime, target.id);
  } catch (e) {
    reply.log.error(e);
    throw new HttpError(502, "STORAGE_WRITE_FAILED", "图片存储服务暂时不可用，请稍后重试或联系管理员");
  }
  try {
    db.transaction(() => {
      db.prepare(
        `INSERT INTO assets (id, object_key, storage_backend_id, original_name, mime, size_bytes, status, created_by, origin_share_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'ready', ?, ?, ?)`,
      ).run(id, key, target.id, originalName, kind.mime, buf.length, ctx.userId, ctx.shareId, now());
      db.prepare("INSERT OR IGNORE INTO page_assets (page_id, asset_id, created_at) VALUES (?, ?, ?)").run(
        ctx.pageId,
        id,
        now(),
      );
    })();
  } catch (e) {
    await deleteObject(key, target.id);
    throw e;
  }
  return reply.code(201).send({ id, assetId: id, mime: kind.mime, size: buf.length, storageBackendId: target.id });
}

// ───────────────────────── health / auth ─────────────────────────

const startedAt = Date.now();

app.get("/api/health", async (_req, reply) => {
  let dbOk = false;
  try {
    db.prepare("SELECT 1 AS ok").get();
    dbOk = true;
  } catch {
    dbOk = false;
  }
  let storageKind: "local" | "oss" = config.storageDriver;
  try {
    storageKind = getWriteTarget().kind;
  } catch {
    /* report the deployment default if runtime storage is unavailable */
  }
  const body = {
    ok: dbOk,
    version: APP_VERSION,
    storage: storageKind,
    db: dbOk ? "ok" : "error",
    uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
  };
  if (!dbOk) reply.code(503);
  return body;
});

app.get("/api/branding", async (_req, reply) => {
  const settings = getRuntimeSettings();
  return reply
    .header("Cache-Control", "no-cache")
    .send({ nameZh: settings.brandNameZh, nameEn: settings.brandNameEn, icon: settings.brandIcon });
});

// Owner-only live diagnostics: CPU/memory/event-loop/network/checkpoint metrics + recent spikes.
app.get("/api/diagnostics", async (req) => {
  requireOwner(req);
  return getDiagnostics();
});

// ───────────────────────── optional operations console (admin only) ─────────────────────────

app.get("/api/admin/session", async (req) => {
  const users = (db.prepare("SELECT COUNT(*) AS c FROM users").get() as { c: number }).c;
  if (!config.adminConsoleEnabled) return { enabled: false, needsSetup: users === 0, user: null };
  const admin = adminUserFromRequest(req.raw);
  return { enabled: true, needsSetup: users === 0, user: admin ? publicUser(admin) : null };
});

app.post("/api/admin/login", async (req, reply) => {
  if (!config.adminConsoleEnabled) throw new HttpError(404, "NOT_FOUND", "管理后台未启用");
  const ip = req.ip || "unknown";
  if (!rateLimit(`admin-login:${ip}`, 12, 5 * 60 * 1000)) {
    throw new HttpError(429, "TOO_MANY_ATTEMPTS", "尝试次数过多，请五分钟后再试");
  }
  const b = body(req);
  const email = cleanText(b.email, 160).toLowerCase();
  const password = typeof b.password === "string" ? b.password : "";
  const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email) as UserRow | undefined;
  if (!user || !verifyPassword(password, user.password_hash)) {
    throw new HttpError(401, "INVALID_CREDENTIALS", "邮箱或密码不正确");
  }
  if (user.role !== "admin") {
    throw new HttpError(403, "ADMIN_ONLY", "仅管理员账号可以登录后台管理");
  }
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now());
  const session = createAdminSession(user.id);
  writeAdminAudit(user, "admin.login", user.id, `管理员登录后台：${user.email}`);
  return reply.header("Set-Cookie", session.cookie).send({ user: publicUser(user) });
});

app.post("/api/admin/logout", async (req, reply) => {
  const cookies = parseCookies(req.headers.cookie);
  if (cookies.sd_admin) destroySession(cookies.sd_admin);
  return reply
    .header("Set-Cookie", serializeCookie("sd_admin", "", { path: "/", maxAge: 0, sameSite: "Strict" }))
    .send({ ok: true });
});

app.get("/api/admin/overview", async (req) => {
  requireAdminConsole(req);
  return getAdminOverview(startedAt);
});

app.get("/api/admin/storage", async (req) => {
  requireAdminConsole(req);
  return { storage: getStorageAdminView() };
});

app.post("/api/admin/storage/oss", async (req, reply) => {
  const actor = requireAdminConsole(req);
  try {
    const backend = createOssBackend(body(req), actor.id);
    writeAdminAudit(actor, "storage.create", `storage:${backend.id}`, `新建 OSS 配置「${backend.name}」（${backend.region} / ${backend.bucket}，AK ${backend.accessKeyHint}）`);
    return reply.code(201).send({ backend, storage: getStorageAdminView() });
  } catch (err) {
    if (err instanceof StorageError) throw new HttpError(err.statusCode, err.code, err.message);
    throw err;
  }
});

app.post("/api/admin/storage/oss/:id/test", async (req) => {
  const actor = requireAdminConsole(req);
  const id = String((req.params as any).id || "");
  try {
    const result = await testOssBackend(id);
    writeAdminAudit(actor, "storage.test", `storage:${id}`, `连接测试成功：${result.backend.name}（临时对象写入、回读校验并清理）`);
    return { ...result, storage: getStorageAdminView() };
  } catch (err) {
    if (err instanceof StorageError) {
      if (err.code === "STORAGE_TEST_FAILED") writeAdminAudit(actor, "storage.test", `storage:${id}`, err.message);
      throw new HttpError(err.statusCode, err.code, err.message);
    }
    throw err;
  }
});

app.put("/api/admin/storage/oss/:id/internal-endpoint", async (req) => {
  const actor = requireAdminConsole(req);
  const id = String((req.params as any).id || "");
  const internalEndpoint = typeof body(req).internalEndpoint === "string" ? body(req).internalEndpoint : "";
  try {
    const storage = setOssInternalEndpoint(id, internalEndpoint, actor.id);
    const backend = storage.backends.find((b) => b.id === id);
    writeAdminAudit(
      actor,
      "storage.network",
      `storage:${id}`,
      backend?.usesInternalEndpoint ? `服务端访问切换为内网 Endpoint：${backend.internalEndpoint}` : "服务端访问切换为公网 Endpoint",
    );
    return { storage };
  } catch (err) {
    if (err instanceof StorageError) throw new HttpError(err.statusCode, err.code, err.message);
    throw err;
  }
});

app.put("/api/admin/storage/write-target", async (req) => {
  const actor = requireAdminConsole(req);
  const targetId = typeof body(req).backendId === "string" ? body(req).backendId : "";
  try {
    const storage = setStorageWriteTarget(targetId, actor.id);
    writeAdminAudit(actor, "storage.target", `storage:${targetId || "unknown"}`, `新图片写入目标切换为「${storage.writeLabel}」；已有图片保持原后端`);
    return { storage };
  } catch (err) {
    if (err instanceof StorageError) throw new HttpError(err.statusCode, err.code, err.message);
    throw err;
  }
});

app.delete("/api/admin/storage/oss/:id", async (req) => {
  const actor = requireAdminConsole(req);
  const id = String((req.params as any).id || "");
  try {
    const storage = deleteOssBackend(id);
    writeAdminAudit(actor, "storage.delete", `storage:${id}`, "删除未被任何图片引用的 OSS 配置");
    return { storage };
  } catch (err) {
    if (err instanceof StorageError) throw new HttpError(err.statusCode, err.code, err.message);
    throw err;
  }
});

app.get("/api/admin/audit", async (req) => {
  requireAdminConsole(req);
  const q = req.query as Record<string, unknown>;
  return { audit: listAdminAudit(Number(q.limit) || 50) };
});

app.get("/api/admin/projects", async (req) => {
  requireAdminConsole(req);
  const q = req.query as Record<string, unknown>;
  return listAdminProjects({
    query: typeof q.query === "string" ? q.query : "",
    status: typeof q.status === "string" ? q.status : "all",
    page: Number(q.page) || 1,
    pageSize: Number(q.pageSize) || 20,
  });
});

app.patch("/api/admin/projects/:id", async (req) => {
  const actor = requireAdminConsole(req);
  const id = String((req.params as any).id || "");
  const desired = body(req).status;
  if (desired !== "active" && desired !== "suspended") {
    throw new HttpError(400, "BAD_PROJECT_STATUS", "项目状态只能是启用或停用");
  }
  let result: ReturnType<typeof setAdminProjectStatus>;
  try {
    result = setAdminProjectStatus(id, desired, actor);
  } catch (err) {
    if (err instanceof AdminProjectError) throw new HttpError(err.statusCode, err.code, err.message);
    throw err;
  }
  if (desired === "suspended") disconnectPage(id);
  return { ok: true, ...result };
});

app.get("/api/admin/registration", async (req) => {
  requireAdminConsole(req);
  return getRegistrationAdminView();
});

app.put("/api/admin/registration/smtp", async (req) => {
  const actor = requireAdminConsole(req);
  try {
    saveSmtpConfig(body(req), actor);
    syncRegistrationRuntime();
    return getRegistrationAdminView();
  } catch (err) {
    if (err instanceof EmailAdminError) throw new HttpError(err.statusCode, err.code, err.message);
    throw err;
  }
});

app.post("/api/admin/registration/smtp/test", async (req) => {
  const actor = requireAdminConsole(req);
  try {
    await testSmtpEmail(body(req).to, actor);
    return { ok: true, ...getRegistrationAdminView() };
  } catch (err) {
    if (err instanceof EmailAdminError) throw new HttpError(err.statusCode, err.code, err.message);
    throw err;
  }
});

app.put("/api/admin/settings/:key", async (req) => {
  const actor = requireAdminConsole(req);
  const key = String((req.params as any).key || "");
  try {
    const setting = updateRuntimeSetting(key, body(req).value, actor);
    applyRuntimeSettings();
    syncRegistrationRuntime();
    return { setting, settings: listSettings() };
  } catch (err) {
    if (err instanceof SettingError) throw new HttpError(err.statusCode, err.code, err.message);
    throw err;
  }
});

app.delete("/api/admin/settings/:key", async (req) => {
  const actor = requireAdminConsole(req);
  const key = String((req.params as any).key || "");
  try {
    const setting = resetRuntimeSetting(key, actor);
    applyRuntimeSettings();
    syncRegistrationRuntime();
    return { setting, settings: listSettings() };
  } catch (err) {
    if (err instanceof SettingError) throw new HttpError(err.statusCode, err.code, err.message);
    throw err;
  }
});

app.get("/api/auth/status", async (req) => {
  const users = (db.prepare("SELECT COUNT(*) AS c FROM users").get() as { c: number }).c;
  const user = userFromRequest(req.raw);
  return {
    needsSetup: users === 0,
    user: user ? publicUser(user) : null,
    features: {
      adminConsole: config.adminConsoleEnabled && user?.role === "admin",
      maxUploadBytes: getRuntimeSettings().uploadMaxBytes,
      registration: registrationAvailable(),
    },
  };
});

app.post("/api/auth/setup", async (req, reply) => {
  const existing = (db.prepare("SELECT COUNT(*) AS c FROM users").get() as { c: number }).c;
  if (existing > 0) throw new HttpError(409, "SETUP_DONE", "管理员已经初始化，请直接登录");
  const b = body(req);
  const email = cleanText(b.email, 160).toLowerCase();
  const name = cleanText(b.name, 40);
  if (!validEmail(email)) throw new HttpError(400, "BAD_EMAIL", "请输入有效的邮箱地址");
  if (!name) throw new HttpError(400, "BAD_NAME", "请输入显示名称");
  if (!validPassword(b.password)) throw new HttpError(400, "WEAK_PASSWORD", "密码至少 8 位");
  const id = randomId();
  const t = now();
  const pageId = randomId();
  db.transaction(() => {
    // Re-check inside the transaction to make setup strictly single-shot.
    const again = (db.prepare("SELECT COUNT(*) AS c FROM users").get() as { c: number }).c;
    if (again > 0) throw new HttpError(409, "SETUP_DONE", "管理员已经初始化，请直接登录");
    db.prepare("INSERT INTO users (id, email, name, password_hash, role, created_at, updated_at) VALUES (?, ?, ?, ?, 'admin', ?, ?)").run(
      id,
      email,
      name,
      hashPassword(b.password),
      t,
      t,
    );
    db.prepare("INSERT INTO pages (id, title, position, owner_id, created_at, updated_at) VALUES (?, ?, 0, ?, ?, ?)").run(
      pageId,
      `欢迎使用${getRuntimeSettings().brandNameZh}`,
      id,
      t,
      t,
    );
  })();
  const session = createSession(id);
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(id) as UserRow;
  return reply.header("Set-Cookie", session.cookie).code(201).send({ user: publicUser(user), pageId });
});

function registrationHttpError(err: RegistrationError, req: FastifyRequest): HttpError {
  if (err.cause) req.log.error({ err: err.cause }, "registration email delivery failed");
  return new HttpError(err.statusCode, err.code, err.message, err.retryAfterSeconds);
}

app.post("/api/auth/register/code", async (req, reply) => {
  try {
    const result = await sendRegistrationCode(body(req).email, req.ip || "unknown");
    return reply.send(result);
  } catch (err) {
    if (err instanceof RegistrationError) throw registrationHttpError(err, req);
    throw err;
  }
});

app.post("/api/auth/register", async (req, reply) => {
  try {
    const result = registerAccount(body(req), req.ip || "unknown");
    db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now());
    const session = createSession(result.user.id);
    return reply.header("Set-Cookie", session.cookie).code(201).send({ user: publicUser(result.user), pageId: result.pageId });
  } catch (err) {
    if (err instanceof RegistrationError) throw registrationHttpError(err, req);
    throw err;
  }
});

app.post("/api/auth/login", async (req, reply) => {
  const ip = req.ip || "unknown";
  if (!rateLimit(`login:${ip}`, 20, 5 * 60 * 1000)) {
    throw new HttpError(429, "TOO_MANY_ATTEMPTS", "尝试次数过多，请五分钟后再试");
  }
  const b = body(req);
  const email = cleanText(b.email, 160).toLowerCase();
  const password = typeof b.password === "string" ? b.password : "";
  const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email) as UserRow | undefined;
  if (!user || !verifyPassword(password, user.password_hash)) {
    throw new HttpError(401, "INVALID_CREDENTIALS", "邮箱或密码不正确");
  }
  // Opportunistic cleanup of expired sessions.
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now());
  const session = createSession(user.id);
  return reply.header("Set-Cookie", session.cookie).send({ user: publicUser(user) });
});

app.post("/api/auth/logout", async (req, reply) => {
  const cookies = parseCookies(req.headers.cookie);
  destroySession(cookies.sd_session);
  return reply
    .header("Set-Cookie", serializeCookie("sd_session", "", { path: "/", maxAge: 0 }))
    .send({ ok: true });
});

app.get("/api/auth/me", async (req) => {
  const user = requireUser(req);
  return { user: publicUser(user) };
});

app.patch("/api/auth/me", async (req, reply) => {
  const user = requireUser(req);
  const b = body(req);
  const name = b.name !== undefined ? cleanText(b.name, 40) : user.name;
  if (!name) throw new HttpError(400, "BAD_NAME", "请输入显示名称");
  let newHash: string | null = null;
  if (b.password !== undefined && b.password !== "") {
    if (!verifyPassword(typeof b.currentPassword === "string" ? b.currentPassword : "", user.password_hash)) {
      throw new HttpError(400, "WRONG_PASSWORD", "当前密码不正确");
    }
    if (!validPassword(b.password)) throw new HttpError(400, "WEAK_PASSWORD", "新密码至少 8 位");
    newHash = hashPassword(b.password);
  }
  if (newHash) {
    db.prepare("UPDATE users SET name = ?, password_hash = ?, updated_at = ? WHERE id = ?").run(name, newHash, now(), user.id);
    const current = parseCookies(req.headers.cookie).sd_session;
    db.prepare("DELETE FROM sessions WHERE user_id = ? AND id != ?").run(user.id, sha256Hex(current || ""));
    revokeAllUserOAuthTokens(user.id);
  } else {
    db.prepare("UPDATE users SET name = ?, updated_at = ? WHERE id = ?").run(name, now(), user.id);
  }
  const updated = db.prepare("SELECT * FROM users WHERE id = ?").get(user.id) as UserRow;
  return reply.send({ user: publicUser(updated) });
});

// ───────────────────────── users / accounts (admin only) ─────────────────────────

const listAdminUsers = async (req: FastifyRequest) => {
  requireOwner(req);
  const rows = db.prepare("SELECT * FROM users ORDER BY created_at ASC").all() as UserRow[];
  return { members: rows.map(publicUser) };
};
app.get("/api/admin/users", listAdminUsers);
app.get("/api/members", listAdminUsers);

const createAdminUser = async (req: FastifyRequest, reply: FastifyReply) => {
  const actor = requireOwner(req);
  const b = body(req);
  const email = cleanText(b.email, 160).toLowerCase();
  const name = cleanText(b.name, 40);
  const role = b.role ?? "member";
  if (!validEmail(email)) throw new HttpError(400, "BAD_EMAIL", "请输入有效的邮箱地址");
  if (!name) throw new HttpError(400, "BAD_NAME", "请输入显示名称");
  if (!isRole(role)) throw new HttpError(400, "BAD_ROLE", "角色无效");
  if (!validPassword(b.password)) throw new HttpError(400, "WEAK_PASSWORD", "初始密码至少 8 位");
  const dup = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
  if (dup) throw new HttpError(409, "EMAIL_TAKEN", "该邮箱已经是成员");
  const id = randomId();
  const t = now();
  db.prepare("INSERT INTO users (id, email, name, password_hash, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
    id,
    email,
    name,
    hashPassword(b.password),
    role,
    t,
    t,
  );
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(id) as UserRow;
  writeAdminAudit(actor, "members.create", id, `创建账号 ${email}（${role}）`);
  return reply.code(201).send({ member: publicUser(user) });
};
app.post("/api/admin/users", createAdminUser);
app.post("/api/members", createAdminUser);

const updateAdminUser = async (req: FastifyRequest, reply: FastifyReply) => {
  const actor = requireOwner(req);
  const id = String((req.params as any).id);
  const target = db.prepare("SELECT * FROM users WHERE id = ?").get(id) as UserRow | undefined;
  if (!target) throw new HttpError(404, "MEMBER_NOT_FOUND", "用户不存在");
  const b = body(req);
  if (b.password !== undefined || b.currentPassword !== undefined) {
    throw new HttpError(403, "PASSWORD_SELF_SERVICE", "密码只能由账号本人修改，系统管理员不能代设或重置密码");
  }
  const name = b.name !== undefined ? cleanText(b.name, 40) : target.name;
  if (!name) throw new HttpError(400, "BAD_NAME", "请输入显示名称");
  const role: Role = b.role !== undefined ? b.role : target.role;
  if (!isRole(role)) throw new HttpError(400, "BAD_ROLE", "角色无效");
  if (target.role === "admin" && role !== "admin" && countAdmins() <= 1) {
    throw new HttpError(409, "LAST_ADMIN", "至少需要保留一位系统管理员");
  }
  db.prepare("UPDATE users SET name = ?, role = ?, updated_at = ? WHERE id = ?").run(name, role, now(), id);
  const roleChanged = role !== target.role;
  if (roleChanged || b.signOutAll === true) {
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
    if (roleChanged) disconnectAll();
  }
  const updated = db.prepare("SELECT * FROM users WHERE id = ?").get(id) as UserRow;
  writeAdminAudit(actor, "members.update", id, `更新账号 ${target.email}：角色 ${target.role} → ${role}${b.signOutAll === true ? "，并强制下线" : ""}`);
  return reply.send({ member: publicUser(updated) });
};
app.patch("/api/admin/users/:id", updateAdminUser);
app.patch("/api/members/:id", updateAdminUser);

const deleteAdminUser = async (req: FastifyRequest, reply: FastifyReply) => {
  const me = requireOwner(req);
  const id = String((req.params as any).id);
  const target = db.prepare("SELECT * FROM users WHERE id = ?").get(id) as UserRow | undefined;
  if (!target) throw new HttpError(404, "MEMBER_NOT_FOUND", "用户不存在");
  if (target.id === me.id) throw new HttpError(409, "CANNOT_DELETE_SELF", "请让另一位管理员来移除当前账号");
  if (target.role === "admin" && countAdmins() <= 1) throw new HttpError(409, "LAST_ADMIN", "至少需要保留一位系统管理员");
  // Personal documents belong to the account; removing the account removes its pages, templates,
  // public links, sessions and exclusively referenced image objects.
  await purgeUserContent(id);
  db.prepare("DELETE FROM users WHERE id = ?").run(id);
  disconnectAll();
  writeAdminAudit(me, "members.delete", id, `移除账号 ${target.email} 及其个人内容`);
  return reply.send({ ok: true, documentsDeleted: true });
};
app.delete("/api/admin/users/:id", deleteAdminUser);
app.delete("/api/members/:id", deleteAdminUser);

// ───────────────────────── pages ─────────────────────────

app.get("/api/pages", async (req) => {
  const user = requireUser(req);
  return { pages: visibleLivePages(user).map(pageDto) };
});

app.post("/api/pages", async (req, reply) => {
  const user = requireUser(req);
  const b = body(req);
  const title = cleanText(b.title, 200) || "未命名";
  const parentId = typeof b.parentId === "string" && b.parentId ? b.parentId : null;
  if (parentId) {
    ownedLivePage(user, parentId);
    if (pageDepth(parentId) + 1 > MAX_PAGE_DEPTH - 1) {
      throw new HttpError(400, "PAGE_TOO_DEEP", `页面层级最多 ${MAX_PAGE_DEPTH} 级`);
    }
  }
  const id = randomId();
  const t = now();
  db.prepare("INSERT INTO pages (id, title, parent_id, position, owner_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
    id,
    title,
    parentId,
    nextSiblingPosition(user.id, parentId),
    user.id,
    t,
    t,
  );
  return reply.code(201).send({ page: pageDto(livePage(id)) });
});

app.post("/api/pages/:id/move", async (req) => {
  const user = requireUser(req);
  const id = String((req.params as any).id);
  const page = ownedLivePage(user, id);
  const b = body(req);
  const parentId = typeof b.parentId === "string" && b.parentId ? b.parentId : null;
  if (parentId) ownedLivePage(user, parentId);
  const index = b.index === undefined || b.index === null ? undefined : Number(b.index);
  movePageTo(user, page, parentId, index);
  return { ok: true, pages: visibleLivePages(user).map(pageDto) };
});

app.post("/api/pages/reorder", async (req) => {
  const user = requireUser(req);
  const ids = body(req).ids;
  if (!Array.isArray(ids) || ids.some((x: unknown) => typeof x !== "string")) {
    throw new HttpError(400, "BAD_ORDER", "排序参数无效");
  }
  const live = visibleLivePages(user);
  const liveIds = new Set(live.map((p) => p.id));
  if (ids.length !== live.length || new Set(ids).size !== ids.length || ids.some((id: string) => !liveIds.has(id))) {
    throw new HttpError(409, "ORDER_CONFLICT", "页面列表已发生变化，请刷新后重试");
  }
  db.transaction(() => {
    ids.forEach((id: string, index: number) => {
      db.prepare("UPDATE pages SET position = ? WHERE id = ? AND owner_id = ?").run(index + 1, id, user.id);
    });
  })();
  return { ok: true };
});

app.get("/api/pages/:id", async (req) => {
  const { page } = requirePageOwner(req, String((req.params as any).id));
  return { page: pageDto(page) };
});

app.patch("/api/pages/:id", async (req) => {
  const id = String((req.params as any).id);
  const { user, page } = requirePageOwner(req, id);
  const b = body(req);
  if (b.parentId !== undefined) {
    const parentId = typeof b.parentId === "string" && b.parentId ? b.parentId : null;
    if (parentId) ownedLivePage(user, parentId);
    const index = b.index === undefined || b.index === null ? undefined : Number(b.index);
    movePageTo(user, page, parentId, index);
  }
  if (b.title !== undefined) {
    const title = cleanText(b.title, 200) || "未命名";
    const updatedAt = now();
    db.prepare("UPDATE pages SET title = ?, updated_at = ? WHERE id = ? AND owner_id = ?").run(title, updatedAt, id, user.id);
    broadcastToPage(id, { type: "pageberth:page", pageId: id, title, updatedAt });
  }
  return { page: pageDto(ownedLivePage(user, id)) };
});

app.delete("/api/pages/:id", async (req, reply) => {
  const id = String((req.params as any).id);
  const { user, page } = requirePageOwner(req, id);
  const t = now();
  const descendants = liveDescendants(page);
  const ids = [id, ...descendants.map((p) => p.id)];
  db.transaction(() => {
    const mark = db.prepare("UPDATE pages SET deleted_at = ?, deleted_batch = ?, updated_at = ? WHERE id = ?");
    const revoke = db.prepare("UPDATE page_shares SET status = 'revoked', revoked_at = ? WHERE page_id = ? AND status = 'active'");
    for (const pageId of ids) {
      mark.run(t, id, t, pageId);
      revoke.run(t, pageId);
    }
  })();
  for (const pageId of ids) {
    cancelPublicExpiryTimer(pageId);
    disconnectPage(pageId);
  }
  return reply.send({ ok: true, deletedIds: ids });
});

// ───────────────────────── page templates ─────────────────────────

const TEMPLATE_BLOCK_LIMIT = 400;
const TEMPLATE_MAX_BYTES = 512 * 1024;
const TEMPLATE_MAX_COUNT = 50;
const TEMPLATE_PLAIN_TYPES = new Set([
  "paragraph",
  "heading",
  "bulletListItem",
  "numberedListItem",
  "checkListItem",
  "quote",
  "codeBlock",
  "divider",
  "table",
  "toggleListItem",
  "callout",
  "status",
  "checklist",
  "progress",
  "poll",
  "chart",
]);

/**
 * Server-side whitelist for custom template snapshots. Keeps only block types this app renders,
 * removes media blocks (asset ids are page-scoped and would not resolve on a new page), clears
 * poll votes and resets transient UI state in callouts.
 */
function sanitizeTemplateBlocks(raw: unknown): any[] {
  let count = 0;
  const walk = (list: unknown, depth: number): any[] => {
    if (!Array.isArray(list) || depth > 12) return [];
    const out: any[] = [];
    for (const item of list) {
      if (count >= TEMPLATE_BLOCK_LIMIT) break;
      if (!item || typeof item !== "object") continue;
      const block = item as Record<string, any>;
      const type = typeof block.type === "string" ? block.type : "";
      if (!type) continue;
      count += 1;
      const rawChildren = Array.isArray(block.children) ? block.children : [];
      if (type === "image" || type === "file" || type === "audio" || type === "video") {
        out.push({
          type: "paragraph",
          content: "（图片或附件不会随模板复制，请在新页面重新添加）",
          children: walk(rawChildren, depth + 1),
        });
        continue;
      }
      if (!TEMPLATE_PLAIN_TYPES.has(type)) {
        // Unknown/custom block from a newer version: keep its readable children instead of crashing.
        const kept = walk(rawChildren, depth + 1);
        if (kept.length) out.push(...kept);
        continue;
      }
      const rawProps = block.props && typeof block.props === "object" && !Array.isArray(block.props) ? block.props : {};
      let props: Record<string, any>;
      if (type === "poll") {
        props = {
          question: typeof rawProps.question === "string" ? rawProps.question.slice(0, 200) : "你更倾向哪个方案？",
          options: typeof rawProps.options === "string" ? rawProps.options.slice(0, 8000) : "[]",
          multiple: Boolean(rawProps.multiple),
          votes: "{}",
          publicEdit: Boolean(rawProps.publicEdit),
        };
      } else if (type === "chart") {
        props = {
          title: typeof rawProps.title === "string" ? rawProps.title.slice(0, 120) : "数据图表",
          chartType: rawProps.chartType === "line" || rawProps.chartType === "pie" ? rawProps.chartType : "bar",
          data: typeof rawProps.data === "string" ? rawProps.data.slice(0, 20000) : "[]",
        };
      } else if (type === "callout") {
        props = {
          tone: rawProps.tone === "warning" || rawProps.tone === "success" || rawProps.tone === "todo" ? rawProps.tone : "info",
          title: typeof rawProps.title === "string" ? rawProps.title.slice(0, 60) : "提示",
          collapsed: false,
        };
      } else if (type === "status") {
        props = {
          tone: rawProps.tone === "gray" || rawProps.tone === "green" || rawProps.tone === "amber" || rawProps.tone === "red" ? rawProps.tone : "blue",
        };
      } else if (type === "checklist") {
        let rawItems: any = [];
        if (Array.isArray(rawProps.items)) rawItems = rawProps.items;
        else if (typeof rawProps.items === "string") {
          try {
            rawItems = JSON.parse(rawProps.items);
          } catch {
            rawItems = [];
          }
        }
        const items = (Array.isArray(rawItems) ? rawItems : [])
          .filter((item: any) => item && typeof item === "object")
          .slice(0, 50)
          .map((item: any, i: number) => ({
            id: typeof item.id === "string" && item.id ? item.id.slice(0, 40) : `item-${i + 1}`,
            text: typeof item.text === "string" ? item.text.slice(0, 300) : "",
            done: Boolean(item.done),
          }));
        props = {
          title: typeof rawProps.title === "string" ? rawProps.title.slice(0, 80) : "",
          items: JSON.stringify(items.length ? items : [{ id: "item-1", text: "", done: false }]),
          publicEdit: Boolean(rawProps.publicEdit),
        };
      } else if (type === "progress") {
        const n = Number(rawProps.value);
        props = {
          label: typeof rawProps.label === "string" ? rawProps.label.slice(0, 60) : "项目进度",
          value: Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : 0,
        };
      } else {
        props = { ...rawProps };
      }
      const copy: Record<string, any> = { type, props, children: walk(rawChildren, depth + 1) };
      if (block.content !== undefined) copy.content = block.content;
      out.push(copy);
    }
    return out;
  };
  return walk(raw, 0);
}

function templateDto(row: TemplateRow) {
  let blocks: any[] = [];
  try {
    const parsed = JSON.parse(row.blocks_json);
    if (Array.isArray(parsed)) blocks = parsed;
  } catch {
    /* corrupted snapshot behaves like an empty template */
  }
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    title: row.title,
    icon: "custom",
    builtin: false,
    blocks,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

app.get("/api/templates", async (req) => {
  const user = requireUser(req);
  const rows = db
    .prepare("SELECT * FROM page_templates WHERE owner_id = ? ORDER BY updated_at DESC, rowid DESC")
    .all(user.id) as TemplateRow[];
  return { templates: rows.map(templateDto) };
});

app.post("/api/templates", async (req, reply) => {
  const user = requireUser(req);
  const b = body(req);
  const name = cleanText(b.name, 40);
  if (!name) throw new HttpError(400, "TEMPLATE_NAME_REQUIRED", "请填写模板名称");
  const title = cleanText(b.title, 200) || name;
  const description = cleanText(b.description, 200);
  const blocks = sanitizeTemplateBlocks(b.blocks);
  if (!blocks.length) throw new HttpError(400, "TEMPLATE_EMPTY", "模板内容为空，无法保存");
  const blocksJson = JSON.stringify(blocks);
  if (Buffer.byteLength(blocksJson, "utf8") > TEMPLATE_MAX_BYTES) {
    throw new HttpError(413, "TEMPLATE_TOO_LARGE", "模板内容过多，请精简后重试");
  }
  const existing = db.prepare("SELECT COUNT(*) AS c FROM page_templates WHERE owner_id = ?").get(user.id) as { c: number };
  if (existing.c >= TEMPLATE_MAX_COUNT) {
    throw new HttpError(409, "TEMPLATE_LIMIT", `模板数量已达上限（${TEMPLATE_MAX_COUNT} 个），请先删除不再使用的模板`);
  }
  const id = randomId();
  const t = now();
  db.prepare(
    "INSERT INTO page_templates (id, name, description, title, blocks_json, owner_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(id, name, description, title, blocksJson, user.id, t, t);
  const row = db.prepare("SELECT * FROM page_templates WHERE id = ? AND owner_id = ?").get(id, user.id) as TemplateRow;
  return reply.code(201).send({ template: templateDto(row) });
});

app.delete("/api/templates/:id", async (req, reply) => {
  const user = requireUser(req);
  const id = String((req.params as any).id);
  const row = db.prepare("SELECT * FROM page_templates WHERE id = ? AND owner_id = ?").get(id, user.id) as TemplateRow | undefined;
  if (!row) throw new HttpError(404, "TEMPLATE_NOT_FOUND", "模板不存在或已被删除");
  db.prepare("DELETE FROM page_templates WHERE id = ? AND owner_id = ?").run(id, user.id);
  return reply.send({ ok: true });
});

// ───────────────────────── global search (v2) ─────────────────────────

app.get("/api/search", async (req) => {
  const user = requireUser(req);
  const rawQ: string = typeof (req.query as any).q === "string" ? (req.query as any).q : "";
  const q: string = rawQ.trim().slice(0, 120);
  if (!q) return { query: "", terms: [], results: [] };
  const terms: string[] = q.split(/\s+/).filter(Boolean).slice(0, 6);
  const limit = Math.max(1, Math.min(30, Number((req.query as any).limit) || 15));
  const where = terms.map(() => `(p.title LIKE ?${LIKE_ESC} OR COALESCE(s.text, '') LIKE ?${LIKE_ESC})`).join(" AND ");
  const params: any[] = [];
  for (const term of terms) {
    const pattern = `%${escapeLike(term)}%`;
    params.push(pattern, pattern);
  }
  // Personal search: only the signed-in owner's active documents are indexed in results.
  const visibilityFilter = " AND p.owner_id = ? AND p.moderation_status = 'active'";
  params.push(user.id);
  params.push(`%${escapeLike(terms[0])}%`);
  params.push(limit);
  const rows = db
    .prepare(
      `SELECT p.*, COALESCE(s.text, '') AS search_text
       FROM pages p LEFT JOIN page_search s ON s.page_id = p.id
       WHERE p.deleted_at IS NULL AND ${where}${visibilityFilter}
       ORDER BY CASE WHEN p.title LIKE ?${LIKE_ESC} THEN 0 ELSE 1 END, p.updated_at DESC
       LIMIT ?`,
    )
    .all(...params) as (PageRow & { search_text: string })[];
  const lowerTerms = terms.map((t) => t.toLowerCase());
  const results = rows.map((row) => {
    const snippet = buildSnippet(row.search_text, terms);
    const titleMatch = lowerTerms.every((t) => row.title.toLowerCase().includes(t));
    const bodyMatch = lowerTerms.every((t) => (row.search_text || "").toLowerCase().includes(t));
    return { ...pageDto(row), snippet, titleMatch, bodyMatch };
  });
  return { query: q, terms, results };
});

// ───────────────────────── page history / versions (v2) ─────────────────────────

interface VersionRow {
  id: string;
  page_id: string;
  title: string;
  state: Buffer;
  reason: string;
  created_by: string | null;
  created_at: number;
  size_bytes: number;
  created_by_name?: string | null;
}

function versionMeta(row: VersionRow) {
  return {
    id: row.id,
    title: row.title,
    reason: row.reason,
    createdAt: row.created_at,
    sizeBytes: row.size_bytes,
    createdBy: row.created_by_name || null,
  };
}

const VERSION_SELECT = `SELECT v.*, u.name AS created_by_name FROM page_versions v LEFT JOIN users u ON u.id = v.created_by`;

app.get("/api/pages/:id/versions", async (req) => {
  const pageId = String((req.params as any).id);
  requirePageOwner(req, pageId);
  const rows = db
    .prepare(`${VERSION_SELECT} WHERE v.page_id = ? ORDER BY v.created_at DESC, v.rowid DESC LIMIT 100`)
    .all(pageId) as VersionRow[];
  return {
    versions: rows.map(versionMeta),
    limit: getRuntimeSettings().versionLimit,
    intervalMinutes: Math.max(1, Math.round(getRuntimeSettings().versionIntervalMs / 60000)),
  };
});

app.get("/api/pages/:id/versions/:versionId", async (req) => {
  const pageId = String((req.params as any).id);
  requirePageOwner(req, pageId);
  const versionId = String((req.params as any).versionId);
  const row = db.prepare(`${VERSION_SELECT} WHERE v.id = ? AND v.page_id = ?`).get(versionId, pageId) as VersionRow | undefined;
  if (!row) throw new HttpError(404, "VERSION_NOT_FOUND", "历史版本不存在或已被清理");
  return { version: { ...versionMeta(row), stateBase64: row.state.toString("base64") } };
});

app.post("/api/pages/:id/versions", async (req, reply) => {
  const pageId = String((req.params as any).id);
  const { user, page } = requirePageOwner(req, pageId);
  // Frontend enforces a 3s cooldown on Ctrl/Cmd+S; keep a server-side guard for direct API bursts.
  if (!rateLimit(`manual-version:${user.id}:${pageId}`, 1, 2500)) {
    throw new HttpError(429, "TOO_MANY_SAVES", "保存过于频繁，请稍后再试");
  }
  const state = getCurrentPageState(pageId);
  const latest = db
    .prepare("SELECT id, state, reason FROM page_versions WHERE page_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1")
    .get(pageId) as { id: string; state: Buffer; reason: string } | undefined;
  if (latest && latest.reason === "manual" && Buffer.compare(Buffer.from(latest.state), state) === 0) {
    const row = db.prepare(`${VERSION_SELECT} WHERE v.id = ?`).get(latest.id) as VersionRow;
    return reply.send({ version: versionMeta(row), created: false });
  }
  const id = insertVersionRecord(pageId, page.title, state, "manual", user.id);
  const row = db.prepare(`${VERSION_SELECT} WHERE v.id = ?`).get(id) as VersionRow;
  return reply.code(201).send({ version: versionMeta(row), created: true });
});

app.post("/api/pages/:id/versions/:versionId/restore", async (req) => {
  const pageId = String((req.params as any).id);
  const { user, page } = requirePageOwner(req, pageId);
  const versionId = String((req.params as any).versionId);
  const row = db.prepare("SELECT * FROM page_versions WHERE id = ? AND page_id = ?").get(versionId, pageId) as VersionRow | undefined;
  if (!row) throw new HttpError(404, "VERSION_NOT_FOUND", "历史版本不存在或已被清理");
  // Always back up the current content first so a restore can itself be undone.
  const currentState = getCurrentPageState(pageId);
  insertVersionRecord(pageId, page.title, currentState, "before_restore", user.id);
  const restoredTitle = row.title || page.title;
  const t = now();
  db.prepare("UPDATE pages SET title = ?, updated_at = ? WHERE id = ? AND owner_id = ?").run(restoredTitle, t, pageId, user.id);
  const applied = applyRestoredState(pageId, new Uint8Array(row.state));
  const restoredPage = pageDto(ownedLivePage(user, pageId));
  broadcastToPage(pageId, {
    type: "pageberth:page",
    pageId,
    title: restoredPage.title,
    updatedAt: restoredPage.updatedAt,
  });
  return { ok: true, page: restoredPage, live: applied.live, restoredFrom: row.id };
});

// ───────────────────────── recycle bin (v2) ─────────────────────────

app.get("/api/trash", async (req) => {
  const user = requireUser(req);
  const rows = db
    .prepare(
      `SELECT p.id, p.title, p.deleted_at, p.created_at,
        (SELECT COUNT(*) FROM pages c WHERE c.deleted_at IS NOT NULL AND c.deleted_batch = p.id AND c.id <> p.id) AS child_count
       FROM pages p
       WHERE p.owner_id = ? AND p.deleted_at IS NOT NULL AND (p.deleted_batch = p.id OR p.deleted_batch IS NULL)
       ORDER BY p.deleted_at DESC`,
    )
    .all(user.id) as { id: string; title: string; deleted_at: number; created_at: number; child_count: number }[];
  return {
    retentionDays: getRuntimeSettings().trashRetentionDays,
    items: rows.map((r) => ({
      id: r.id,
      title: r.title,
      deletedAt: r.deleted_at,
      createdAt: r.created_at,
      childCount: r.child_count,
    })),
  };
});

app.post("/api/trash/:id/restore", async (req) => {
  const user = requireUser(req);
  const id = String((req.params as any).id);
  const root = db
    .prepare("SELECT * FROM pages WHERE id = ? AND owner_id = ? AND deleted_at IS NOT NULL AND (deleted_batch = ? OR deleted_batch IS NULL)")
    .get(id, user.id, id) as PageRow | undefined;
  if (!root) throw new HttpError(404, "TRASH_NOT_FOUND", "回收站中没有这个页面");
  const batch = root.deleted_batch
    ? (db.prepare("SELECT * FROM pages WHERE deleted_batch = ? AND owner_id = ? AND deleted_at IS NOT NULL").all(id, user.id) as PageRow[])
    : [root];
  let parentId: string | null = root.parent_id ?? null;
  if (parentId) {
    const liveParent = db
      .prepare("SELECT id FROM pages WHERE id = ? AND owner_id = ? AND deleted_at IS NULL AND moderation_status = 'active'")
      .get(parentId, user.id);
    if (!liveParent) parentId = null; // former parent is gone or still trashed: bring this batch back at root level
  }
  const position = nextSiblingPosition(user.id, parentId);
  const t = now();
  const ids = batch.map((p) => p.id);
  db.transaction(() => {
    db.prepare("UPDATE pages SET parent_id = ?, position = ?, deleted_at = NULL, deleted_batch = NULL, updated_at = ? WHERE id = ? AND owner_id = ?").run(
      parentId,
      position,
      t,
      id,
      user.id,
    );
    for (const p of batch) {
      if (p.id === id) continue;
      db.prepare("UPDATE pages SET deleted_at = NULL, deleted_batch = NULL, updated_at = ? WHERE id = ? AND owner_id = ?").run(t, p.id, user.id);
    }
  })();
  for (const restoredId of ids) schedulePublicExpiryTimer(restoredId);
  return { ok: true, page: pageDto(ownedLivePage(user, id)), restoredIds: ids };
});

app.delete("/api/trash", async (req) => {
  const user = requireUser(req);
  const roots = trashRootIds(user.id);
  const res = roots.length ? await purgeTrashRoots(roots, user.id) : { pages: 0, assets: 0 };
  return { ok: true, purgedBatches: roots.length, ...res };
});

app.delete("/api/trash/:id", async (req) => {
  const user = requireUser(req);
  const id = String((req.params as any).id);
  const root = db
    .prepare("SELECT id FROM pages WHERE id = ? AND owner_id = ? AND deleted_at IS NOT NULL AND (deleted_batch = ? OR deleted_batch IS NULL)")
    .get(id, user.id, id);
  if (!root) throw new HttpError(404, "TRASH_NOT_FOUND", "回收站中没有这个页面");
  const res = await purgeTrashRoots([id], user.id);
  return { ok: true, ...res };
});

// ───────────────────────── page shares (owner-issued view/edit public links) ─────────────────────────

app.get("/api/pages/:id/shares", async (req) => {
  const id = String((req.params as any).id);
  const { page } = requirePageOwner(req, id);
  const rows = db
    .prepare("SELECT * FROM page_shares WHERE page_id = ? AND status = 'active' ORDER BY created_at DESC")
    .all(id) as ShareRow[];
  const shares: { view: ReturnType<typeof shareLink> | null; edit: ReturnType<typeof shareLink> | null } = { view: null, edit: null };
  for (const row of rows) {
    if ((row.role === "view" || row.role === "edit") && !shares[row.role]) shares[row.role] = shareLink(row);
  }
  return { shares, publicExpiresAt: page.public_expires_at ?? null };
});

app.post("/api/pages/:id/shares", async (req, reply) => {
  const id = String((req.params as any).id);
  const { user, page } = requirePageOwner(req, id);
  const role = body(req).role;
  if (role !== "view" && role !== "edit") throw new HttpError(400, "BAD_SHARE_ROLE", "分享角色只能是只读或可编辑");
  if (isPublicExpired(page)) {
    throw new HttpError(409, PUBLIC_EXPIRED_CODE, "公开有效期已结束，请先重新设置有效期或关闭有效期");
  }
  const existing = db
    .prepare("SELECT * FROM page_shares WHERE page_id = ? AND role = ? AND status = 'active'")
    .get(id, role) as ShareRow | undefined;
  if (existing) return { share: shareLink(existing) };
  const shareId = randomId();
  const token = shareTokenFor(shareId);
  db.prepare(
    "INSERT INTO page_shares (id, page_id, role, token_hash, status, created_by, created_at) VALUES (?, ?, ?, ?, 'active', ?, ?)",
  ).run(shareId, id, role, sha256Hex(token), user.id, now());
  const row = db.prepare("SELECT * FROM page_shares WHERE id = ?").get(shareId) as ShareRow;
  return reply.code(201).send({ share: shareLink(row) });
});

app.delete("/api/pages/:id/shares/:role", async (req, reply) => {
  const id = String((req.params as any).id);
  requirePageOwner(req, id);
  const role = (req.params as any).role;
  if (role !== "view" && role !== "edit") throw new HttpError(400, "BAD_SHARE_ROLE", "分享角色只能是只读或可编辑");
  db.prepare("UPDATE page_shares SET status = 'revoked', revoked_at = ? WHERE page_id = ? AND role = ? AND status = 'active'").run(now(), id, role);
  disconnectPage(id);
  return reply.send({ ok: true });
});

app.post("/api/pages/:id/shares/:role/rotate", async (req, reply) => {
  const id = String((req.params as any).id);
  const { user, page } = requirePageOwner(req, id);
  const role = (req.params as any).role;
  if (role !== "view" && role !== "edit") throw new HttpError(400, "BAD_SHARE_ROLE", "分享角色只能是只读或可编辑");
  if (isPublicExpired(page)) {
    throw new HttpError(409, PUBLIC_EXPIRED_CODE, "公开有效期已结束，请先重新设置有效期或关闭有效期");
  }
  let shareId = "";
  db.transaction(() => {
    const t = now();
    db.prepare("UPDATE page_shares SET status = 'revoked', revoked_at = ? WHERE page_id = ? AND role = ? AND status = 'active'").run(t, id, role);
    shareId = randomId();
    db.prepare(
      "INSERT INTO page_shares (id, page_id, role, token_hash, status, created_by, created_at) VALUES (?, ?, ?, ?, 'active', ?, ?)",
    ).run(shareId, id, role, sha256Hex(shareTokenFor(shareId)), user.id, t);
  })();
  disconnectPage(id);
  const row = db.prepare("SELECT * FROM page_shares WHERE id = ?").get(shareId) as ShareRow;
  return reply.code(201).send({ share: shareLink(row) });
});

// ───────────────────────── public validity (owner only) ─────────────────────────

app.put("/api/pages/:id/public-expiry", async (req) => {
  const id = String((req.params as any).id);
  const { user } = requirePageOwner(req, id);
  const b = body(req);
  if (!Object.prototype.hasOwnProperty.call(b, "expiresAt")) {
    throw new HttpError(400, "BAD_EXPIRY", "缺少有效期设置");
  }
  const raw = b.expiresAt;
  let expiresAt: number | null;
  if (raw === null) {
    expiresAt = null;
  } else if (typeof raw === "number" && Number.isSafeInteger(raw) && raw > now()) {
    expiresAt = raw;
  } else if (typeof raw === "number" && Number.isFinite(raw) && raw <= now()) {
    throw new HttpError(400, "EXPIRY_IN_PAST", "有效期必须晚于当前时间");
  } else {
    throw new HttpError(400, "BAD_EXPIRY", "有效期格式无效");
  }
  db.prepare("UPDATE pages SET public_expires_at = ? WHERE id = ? AND owner_id = ?").run(expiresAt, id, user.id);
  if (expiresAt === null) cancelPublicExpiryTimer(id);
  else schedulePublicExpiryTimer(id);
  const updated = ownedLivePage(user, id);
  broadcastToPage(id, {
    type: "pageberth:page",
    pageId: id,
    title: updated.title,
    updatedAt: updated.updated_at,
    publicExpiresAt: expiresAt,
  });
  return { ok: true, publicExpiresAt: expiresAt, expired: false, page: pageDto(updated) };
});

// ───────────────────────── assets (members) ─────────────────────────

app.post("/api/assets", async (req, reply) => {
  const user = requireUser(req);
  const pageId = String((req.query as any).pageId || "");
  ownedLivePage(user, pageId);
  return handleImageUpload(req, reply, { pageId, userId: user.id, shareId: null });
});

app.get("/api/assets/:id/content", async (req, reply) => {
  const user = requireUser(req);
  const id = String((req.params as any).id);
  const asset = db.prepare("SELECT * FROM assets WHERE id = ?").get(id) as AssetRow | undefined;
  if (!asset) throw new HttpError(404, "ASSET_NOT_FOUND", "图片不存在");
  // Private images are readable only through an active personal page owned by this user.
  const readable = db
    .prepare(
      `SELECT 1 AS ok FROM page_assets pa JOIN pages p ON p.id = pa.page_id
       WHERE pa.asset_id = ? AND p.deleted_at IS NULL AND p.moderation_status = 'active' AND p.owner_id = ? LIMIT 1`,
    )
    .get(id, user.id);
  if (!readable) throw new HttpError(404, "ASSET_NOT_FOUND", "图片不存在");
  return sendAsset(req, reply, asset);
});

// ───────────────────────── public share routes ─────────────────────────

app.post("/api/shares/resolve", async (req, reply) => {
  const ip = req.ip || "unknown";
  if (!rateLimit(`resolve:${ip}`, 120, 60 * 1000)) throw new HttpError(429, "TOO_MANY_ATTEMPTS", "访问过于频繁，请稍后再试");
  const token = typeof body(req).token === "string" ? body(req).token : "";
  const share = findShareByToken(token);
  if (!share) throw new HttpError(404, "SHARE_INACTIVE", "分享链接已失效");
  const page = db
    .prepare("SELECT * FROM pages WHERE id = ? AND deleted_at IS NULL AND moderation_status = 'active'")
    .get(share.page_id) as PageRow | undefined;
  if (!page) throw new HttpError(404, "SHARE_INACTIVE", "分享链接已失效");
  if (!canReadPublicPage(page)) throw new HttpError(410, PUBLIC_EXPIRED_CODE, PUBLIC_EXPIRED_MESSAGE);
  return reply
    .header("Set-Cookie", shareCookie(token))
    .send({ role: share.role, pageId: share.page_id, title: page.title, token, publicExpiresAt: page.public_expires_at ?? null });
});

app.get("/s/:token/api/page", async (req) => {
  const { share, page } = requireShare(req);
  return {
    id: page.id,
    title: page.title,
    role: share.role,
    canEdit: share.role === "edit",
    updatedAt: page.updated_at,
    publicExpiresAt: page.public_expires_at ?? null,
  };
});

app.post("/s/:token/api/assets", async (req, reply) => {
  const { share, page } = requireShare(req);
  if (share.role !== "edit") throw new HttpError(403, "SHARE_READ_ONLY", "该分享链接仅可查看，访客不能上传内容");
  return handleImageUpload(req, reply, { pageId: page.id, userId: null, shareId: share.id });
});

app.get("/s/:token/api/assets/:id/content", async (req, reply) => {
  const { share } = requireShare(req);
  const id = String((req.params as any).id);
  const belongs = db.prepare("SELECT 1 AS ok FROM page_assets WHERE page_id = ? AND asset_id = ?").get(share.page_id, id);
  if (!belongs) throw new HttpError(404, "ASSET_NOT_FOUND", "图片不存在");
  const asset = db.prepare("SELECT * FROM assets WHERE id = ?").get(id) as AssetRow | undefined;
  if (!asset) throw new HttpError(404, "ASSET_NOT_FOUND", "图片不存在");
  return sendAsset(req, reply, asset);
});

// ───────────────────────── WebSocket tunnel → Hocuspocus (127.0.0.1:3101) ─────────────────────────
// Nginx sends both `/collab` and `/s/:token/collab` here; the browser always stays same-origin.

app.server.on("upgrade", (req, socket, head) => {
  const rawUrl = req.url || "";
  const pathname = rawUrl.split("?")[0];
  const isCollab = pathname === "/collab" || pathname === "/collab/" || /^\/s\/[^/]+\/collab\/?$/.test(pathname);
  if (!isCollab) {
    socket.destroy();
    return;
  }
  const upstream = net.connect(config.collabPort, "127.0.0.1");
  const fail = () => {
    try {
      socket.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
    } catch {
      socket.destroy();
    }
  };
  upstream.once("error", fail);
  socket.once("error", () => upstream.destroy());
  upstream.once("connect", () => {
    trackCollabTunnel(socket as net.Socket, upstream);
    let raw = `${req.method || "GET"} ${rawUrl} HTTP/${req.httpVersion}\r\n`;
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      raw += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
    }
    raw += "\r\n";
    upstream.write(raw);
    if (head?.length) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
});

// ───────────────────────── static SPA (production build) ─────────────────────────

const distDir = path.resolve(process.cwd(), "dist");
const indexHtml = path.join(distDir, "index.html");

type PrecompressedEncoding = "br" | "gzip" | "identity";

/** Pick the best available build-time encoding, honoring Accept-Encoding q-values. */
function negotiateEncoding(header: string | undefined, available: { br: boolean; gzip: boolean }): PrecompressedEncoding {
  if (!header) return "identity";
  const weights = new Map<string, number>();
  for (const part of header.split(",")) {
    const [rawName, ...params] = part.trim().split(";");
    const name = rawName.trim().toLowerCase();
    if (!name) continue;
    let q = 1;
    for (const param of params) {
      const m = /^\s*q\s*=\s*([0-9.]+)\s*$/i.exec(param);
      if (m) q = Number(m[1]);
    }
    if (Number.isFinite(q)) weights.set(name, Math.max(weights.get(name) ?? 0, q));
  }
  const wildcard = weights.get("*") ?? 0;
  const weight = (name: string) => (weights.has(name) ? weights.get(name)! : wildcard);
  const brWeight = available.br ? weight("br") : 0;
  const gzipWeight = available.gzip ? weight("gzip") : 0;
  if (brWeight > 0 && brWeight >= gzipWeight) return "br";
  if (gzipWeight > 0) return "gzip";
  return "identity";
}

function readOptional(file: string): Buffer | null {
  try {
    return fs.readFileSync(file);
  } catch {
    return null;
  }
}

if (fs.existsSync(indexHtml)) {
  await app.register(fastifyStatic, {
    root: distDir,
    wildcard: false,
    index: false,
    cacheControl: false,
    // Serve .br/.gz siblings generated by scripts/precompress.mjs based on Accept-Encoding.
    preCompressed: true,
    setHeaders(res, filePath) {
      const immutableFontSlice = filePath.includes(`${path.sep}fonts${path.sep}`) && filePath.endsWith(".woff2");
      const ext = path.extname(filePath).toLowerCase();
      if (ext === ".br" || ext === ".gz" || [".js", ".mjs", ".css", ".html", ".json", ".svg", ".xml", ".txt"].includes(ext)) {
        // The same URL can yield identity, gzip or brotli bytes depending on Accept-Encoding.
        res.setHeader("Vary", "Accept-Encoding");
      }
      if (filePath.includes(`${path.sep}assets${path.sep}`) || immutableFontSlice) {
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      } else {
        res.setHeader("Cache-Control", "no-cache");
      }
    },
  });
  // index.html is served explicitly (for SPA fallback), so negotiate its precompressed siblings here.
  const indexVariants = {
    identity: fs.readFileSync(indexHtml),
    br: readOptional(`${indexHtml}.br`),
    gzip: readOptional(`${indexHtml}.gz`),
  };
  const sendIndexHtml = (req: FastifyRequest, reply: FastifyReply) => {
    const encoding = negotiateEncoding(req.headers["accept-encoding"], {
      br: Boolean(indexVariants.br),
      gzip: Boolean(indexVariants.gzip),
    });
    const payload = encoding === "br" ? indexVariants.br! : encoding === "gzip" ? indexVariants.gzip! : indexVariants.identity;
    reply.header("Vary", "Accept-Encoding");
    if (encoding !== "identity") reply.header("Content-Encoding", encoding);
    return reply.type("text/html; charset=utf-8").header("Cache-Control", "no-cache").send(payload);
  };
  app.get("/", async (req, reply) => {
    return sendIndexHtml(req, reply);
  });
  app.setNotFoundHandler((req, reply) => {
    const pathname = (req.url || "").split("?")[0];
    const isApiLike =
      pathname.startsWith("/api/") ||
      pathname.startsWith("/collab") ||
      /^\/s\/[^/]+\/api(\/|$)/.test(pathname) ||
      /^\/s\/[^/]+\/collab(\/|$)/.test(pathname);
    if (req.method === "GET" && !isApiLike) {
      return sendIndexHtml(req, reply);
    }
    return reply.code(404).send({ error: "NOT_FOUND", message: "接口不存在" });
  });
} else {
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: "NOT_FOUND", message: "接口不存在" }));
  app.log.warn("dist/index.html not found — only API routes are served (use Vite dev server for the UI)");
}

// ───────────────────────── boot ─────────────────────────

async function main() {
  applyRuntimeSettings();
  bootstrapAdminIfConfigured();
  syncRegistrationRuntime();
  // Ensure an existing database always has an owner before serving.
  const backfilled = backfillSearchIndex();
  if (backfilled > 0) console.log(`search index: backfilled ${backfilled} document(s)`);
  await startCollab();
  scheduleAllPublicExpiryTimers();
  await app.listen({ port: config.port, host: config.host });
  startDiagnostics(() => getCollabLiveRooms());
  const effectiveStorage = (() => {
    try {
      return getWriteTarget().kind;
    } catch {
      return config.storageDriver;
    }
  })();
  console.log(
    `Pageberth API on ${config.host}:${config.port}, collaboration on 127.0.0.1:${config.collabPort}, storage=${effectiveStorage}, uploadCeiling=${config.maxUploadBytes}, adminConsole=${config.adminConsoleEnabled ? "on" : "off"}, registration=${registrationAvailable() ? "on" : "off"}, smtp=${config.smtp.configured ? "on" : "off"}`,
  );
  // Recycle-bin retention: sweep on boot and every 6 hours; stale batches are purged with their orphaned assets.
  const sweep = () => {
    void purgeExpiredTrash()
      .then((r) => {
        if (r.pages > 0) console.log(`trash sweep: purged ${r.pages} page(s), ${r.assets} asset(s) from ${r.batches} expired batch(es)`);
      })
      .catch((err) => app.log.error({ err }, "trash sweep failed"));
  };
  sweep();
  setInterval(sweep, 6 * 60 * 60 * 1000).unref();
}

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  stopDiagnostics();
  shutdownRegistrationRuntime();
  app.log.info(`Shutting down (${signal})…`);
  try {
    await closeMcp();
  } catch {
    /* ignore */
  }
  try {
    await app.close();
  } catch {
    /* ignore */
  }
  try {
    await stopCollab();
  } catch {
    /* ignore */
  }
  try {
    db.close();
  } catch {
    /* ignore */
  }
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

main().catch((err) => {
  app.log.error(err);
  process.exit(1);
});
