import crypto from "node:crypto";
import type { IncomingMessage } from "node:http";
import { config, allowedOrigins } from "./config";
import { db, now, type UserRow, type ShareRow, type ShareRole } from "./db";

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    const raw = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(raw);
    } catch {
      out[key] = raw;
    }
  }
  return out;
}

export function serializeCookie(
  name: string,
  value: string,
  opts: { path?: string; maxAge?: number; httpOnly?: boolean; secure?: boolean; sameSite?: "Lax" | "Strict" | "None" } = {},
): string {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${opts.path ?? "/"}`);
  if (opts.maxAge !== undefined) parts.push(`Max-Age=${Math.floor(opts.maxAge)}`);
  if (opts.httpOnly !== false) parts.push("HttpOnly");
  if (opts.secure ?? config.cookieSecure) parts.push("Secure");
  parts.push(`SameSite=${opts.sameSite ?? "Lax"}`);
  return parts.join("; ");
}

export function sha256Hex(input: string): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

export function randomId(): string {
  return crypto.randomUUID().replace(/-/g, "");
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  try {
    const [scheme, n, r, p, saltB64, hashB64] = stored.split("$");
    if (scheme !== "scrypt") return false;
    const salt = Buffer.from(saltB64, "base64");
    const expected = Buffer.from(hashB64, "base64");
    const actual = crypto.scryptSync(password, salt, expected.length, { N: Number(n), r: Number(r), p: Number(p) });
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function publicUser(u: UserRow) {
  return { id: u.id, email: u.email, name: u.name, role: u.role, createdAt: u.created_at };
}

export function createSession(userId: string): { token: string; cookie: string } {
  const token = randomToken(32);
  const expiresAt = now() + config.sessionDays * 24 * 60 * 60 * 1000;
  db.prepare("INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)").run(
    sha256Hex(token),
    userId,
    now(),
    expiresAt,
  );
  return {
    token,
    cookie: serializeCookie("sd_session", token, { path: "/", maxAge: config.sessionDays * 24 * 60 * 60 }),
  };
}

/** Independent admin-console session: a dedicated cookie that cannot be created by a non-admin login. */
export function createAdminSession(userId: string): { token: string; cookie: string } {
  const token = randomToken(32);
  const expiresAt = now() + config.sessionDays * 24 * 60 * 60 * 1000;
  db.prepare("INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)").run(
    sha256Hex(token),
    userId,
    now(),
    expiresAt,
  );
  return {
    token,
    cookie: serializeCookie("sd_admin", token, { path: "/", maxAge: config.sessionDays * 24 * 60 * 60, sameSite: "Strict" }),
  };
}

export function destroySession(token: string | undefined) {
  if (!token) return;
  db.prepare("DELETE FROM sessions WHERE id = ?").run(sha256Hex(token));
}

export function userFromToken(token: string | undefined): UserRow | null {
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND s.expires_at > ?`,
    )
    .get(sha256Hex(token), now()) as UserRow | undefined;
  return row ?? null;
}

export function userFromRequest(req: IncomingMessage): UserRow | null {
  const cookies = parseCookies(req.headers.cookie);
  return userFromToken(cookies.sd_session);
}

/** Resolve the dedicated admin cookie; a demoted/deleted account loses access immediately. */
export function adminUserFromRequest(req: IncomingMessage): UserRow | null {
  const cookies = parseCookies(req.headers.cookie);
  const user = userFromToken(cookies.sd_admin);
  return user?.role === "admin" ? user : null;
}

/** Deterministic, high-entropy share token derived from the share row id. */
export function shareTokenFor(shareId: string): string {
  return crypto.createHmac("sha256", config.appSecret).update(`superdoc-share:${shareId}`).digest("base64url");
}

export function findShareByToken(token: string | undefined): ShareRow | null {
  if (!token || token.length < 20) return null;
  const row = db
    .prepare("SELECT * FROM page_shares WHERE token_hash = ? AND status = 'active' AND role = 'view'")
    .get(sha256Hex(token)) as ShareRow | undefined;
  if (!row) return null;
  if (row.role !== "view") return null;
  if (shareTokenFor(row.id) !== token) return null;
  return row;
}

export function shareCookie(token: string): string {
  return serializeCookie("sd_share", token, { path: `/s/${token}`, maxAge: undefined, httpOnly: true });
}

export function originAllowed(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // non-browser clients (curl, tests) carry no Origin header
  return allowedOrigins.has(origin);
}

/** Origin check for browser-originated writes. */
export function badOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return false;
  if (allowedOrigins.has(origin)) return false;
  try {
    return new URL(origin).host !== req.headers.host;
  } catch {
    return true;
  }
}

interface Bucket {
  count: number;
  reset: number;
}
const buckets = new Map<string, Bucket>();

export function rateLimit(key: string, max: number, windowMs: number): boolean {
  const t = Date.now();
  const b = buckets.get(key);
  if (!b || b.reset <= t) {
    buckets.set(key, { count: 1, reset: t + windowMs });
    if (buckets.size > 5000) {
      for (const [k, v] of buckets) if (v.reset <= t) buckets.delete(k);
    }
    return true;
  }
  if (b.count >= max) return false;
  b.count += 1;
  return true;
}

export function isShareRole(v: unknown): v is ShareRole {
  return v === "view";
}
