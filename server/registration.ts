import crypto from "node:crypto";
import { config } from "./config";
import { db, now, type UserRow } from "./db";
import {
  closeEmailTransport,
  emailConfigured,
  emailTransportActive,
  getSmtpAdminView,
  sendEmail,
} from "./email";
import { hashPassword, randomId, rateLimit } from "./security";
import { getRuntimeSettings, getSettingView, writeAdminAudit } from "./settings";

export const REGISTRATION_CODE_TTL_SECONDS = 10 * 60;
export const REGISTRATION_RESEND_SECONDS = 60;
export const REGISTRATION_MAX_ATTEMPTS = 5;

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MAX_CODES_PER_EMAIL_HOUR = 5;
const CODE_RETENTION_MS = DAY;
const PURPOSE_REGISTER = "register";
const CLEANUP_INTERVAL_MS = 10 * MINUTE;

let cleanupTimer: ReturnType<typeof setInterval> | null = null;

interface VerificationCodeRow {
  id: number;
  email: string;
  purpose: string;
  code_hash: string;
  created_at: number;
  expires_at: number;
  attempts: number;
  max_attempts: number;
  invalidated_at: number | null;
  consumed_at: number | null;
}

export class RegistrationError extends Error {
  statusCode: number;
  code: string;
  retryAfterSeconds?: number;

  constructor(statusCode: number, code: string, message: string, options: { retryAfterSeconds?: number; cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "RegistrationError";
    this.statusCode = statusCode;
    this.code = code;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

function validEmail(v: string): boolean {
  return v.length <= 160 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function adminExists(): boolean {
  return Boolean(db.prepare("SELECT 1 AS ok FROM users WHERE role = 'admin' LIMIT 1").get());
}

/** Public registration requires at least one initialized administrator plus an enabled SMTP setup. */
export function registrationAvailable(): boolean {
  return getRuntimeSettings().registrationEnabled && emailConfigured() && adminExists();
}

function purgeOldCodes(): void {
  db.prepare("DELETE FROM email_verification_codes WHERE created_at < ?").run(now() - CODE_RETENTION_MS);
}

function invalidateOutstandingCodes(): void {
  db.prepare(
    "UPDATE email_verification_codes SET invalidated_at = ? WHERE purpose = ? AND consumed_at IS NULL AND invalidated_at IS NULL",
  ).run(now(), PURPOSE_REGISTER);
}

/**
 * Start or stop registration-owned background resources. When public registration is off (or the
 * active SMTP profile is incomplete), the cleanup timer is cleared, the pooled SMTP connection is
 * closed and outstanding codes are invalidated. Re-enabling starts lazily; SMTP connects on demand.
 */
export function syncRegistrationRuntime(): void {
  const active = getRuntimeSettings().registrationEnabled && emailConfigured();
  if (active) {
    if (!cleanupTimer) {
      purgeOldCodes();
      cleanupTimer = setInterval(purgeOldCodes, CLEANUP_INTERVAL_MS);
      cleanupTimer.unref?.();
    }
    return;
  }
  if (cleanupTimer) {
    clearInterval(cleanupTimer);
    cleanupTimer = null;
  }
  closeEmailTransport();
  invalidateOutstandingCodes();
}

/** Process shutdown: release the SMTP pool and timer without discarding still-valid codes. */
export function shutdownRegistrationRuntime(): void {
  if (cleanupTimer) {
    clearInterval(cleanupTimer);
    cleanupTimer = null;
  }
  closeEmailTransport();
}

export function getRegistrationAdminView() {
  return {
    registration: {
      available: registrationAvailable(),
      enabled: getRuntimeSettings().registrationEnabled,
      setting: getSettingView("registration.enabled"),
      adminInitialized: adminExists(),
      smtpConfigured: emailConfigured(),
    },
    smtp: getSmtpAdminView(),
    service: {
      cleanupTimerActive: cleanupTimer !== null,
      transportOpen: emailTransportActive(),
    },
  };
}

function assertRegistrationAvailable(): void {
  if (!adminExists()) {
    const users = (db.prepare("SELECT COUNT(*) AS c FROM users").get() as { c: number }).c;
    if (users === 0) throw new RegistrationError(409, "SETUP_REQUIRED", "请先完成管理员初始化");
    throw new RegistrationError(503, "REGISTRATION_UNAVAILABLE", "公开注册暂未开放，请稍后再试");
  }
  if (!getRuntimeSettings().registrationEnabled || !emailConfigured()) {
    throw new RegistrationError(503, "REGISTRATION_UNAVAILABLE", "公开注册暂未开放，请稍后再试");
  }
}

function hashCode(email: string, purpose: string, code: string): string {
  return crypto.createHmac("sha256", config.appSecret).update(`${purpose}:${email}:${code}`).digest("hex");
}

function codeMatches(row: VerificationCodeRow, code: string): boolean {
  const expected = Buffer.from(row.code_hash, "hex");
  const actual = Buffer.from(hashCode(row.email, row.purpose, code), "hex");
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function registrationMail(to: string, brand: string, code: string) {
  const minutes = REGISTRATION_CODE_TTL_SECONDS / 60;
  const safeBrand = escapeHtml(brand);
  return {
    to,
    subject: `【${brand}】邮箱注册验证码`,
    text: [
      "你好，",
      "",
      `你正在注册${brand}账号。本次邮箱验证码为：${code}`,
      "",
      `验证码 ${minutes} 分钟内有效，仅可使用一次。请勿将验证码转发给他人。`,
      "如果这不是你本人操作，请忽略此邮件。",
    ].join("\n"),
    html: [
      '<div style="font-family:Arial,\'Microsoft YaHei\',sans-serif;line-height:1.7;color:#2b211b;max-width:520px">',
      "<p>你好，</p>",
      `<p>你正在注册 <strong>${safeBrand}</strong> 账号。本次邮箱验证码为：</p>`,
      `<p style="margin:18px 0;padding:14px 18px;border-radius:10px;background:#f7f1e9;font-size:28px;font-weight:700;letter-spacing:6px;color:#b4532a">${code}</p>`,
      `<p>验证码 <strong>${minutes} 分钟</strong>内有效，仅可使用一次。请勿将验证码转发给他人。</p>`,
      '<p style="color:#8b7d70;font-size:13px">如果这不是你本人操作，请忽略此邮件。</p>',
      "</div>",
    ].join(""),
  };
}

function existingAccountMail(to: string, brand: string) {
  const loginUrl = `${config.publicOrigin}/login`;
  const safeBrand = escapeHtml(brand);
  const safeUrl = escapeHtml(loginUrl);
  return {
    to,
    subject: `【${brand}】该邮箱已注册`,
    text: [
      "你好，",
      "",
      `你正在尝试注册${brand}账号，但该邮箱已经注册。请直接登录：${loginUrl}`,
      "",
      "如果这不是你本人操作，请忽略此邮件；你的账号仍然安全，无需进行其他操作。",
    ].join("\n"),
    html: [
      '<div style="font-family:Arial,\'Microsoft YaHei\',sans-serif;line-height:1.7;color:#2b211b;max-width:520px">',
      "<p>你好，</p>",
      `<p>你正在尝试注册 <strong>${safeBrand}</strong> 账号，但该邮箱已经注册。请直接登录：</p>`,
      `<p><a href="${safeUrl}" style="color:#b4532a">${safeUrl}</a></p>`,
      '<p style="color:#8b7d70;font-size:13px">如果这不是你本人操作，请忽略此邮件；你的账号仍然安全，无需进行其他操作。</p>',
      "</div>",
    ].join(""),
  };
}

function emailSendLimit(email: string, at: number): { limited: boolean; retryAfterSeconds: number } {
  const stats = db
    .prepare(
      `SELECT COUNT(*) AS c, MIN(created_at) AS first, MAX(created_at) AS last
       FROM email_verification_codes WHERE email = ? AND purpose = ? AND created_at > ?`,
    )
    .get(email, PURPOSE_REGISTER, at - HOUR) as { c: number; first: number | null; last: number | null };
  if (stats.last !== null && at - stats.last < REGISTRATION_RESEND_SECONDS * 1000) {
    return {
      limited: true,
      retryAfterSeconds: Math.max(1, Math.ceil((REGISTRATION_RESEND_SECONDS * 1000 - (at - stats.last)) / 1000)),
    };
  }
  if (stats.c >= MAX_CODES_PER_EMAIL_HOUR && stats.first !== null) {
    return { limited: true, retryAfterSeconds: Math.max(1, Math.ceil((stats.first + HOUR - at) / 1000)) };
  }
  return { limited: false, retryAfterSeconds: 0 };
}

/**
 * Issue and email a 6-digit registration code. Existing accounts receive a login notice instead of a
 * code, and callers always get the same response shape so the endpoint cannot enumerate accounts.
 */
export async function sendRegistrationCode(rawEmail: unknown, ip: string): Promise<{ ok: true; expiresInSeconds: number; resendAfterSeconds: number }> {
  assertRegistrationAvailable();
  const email = typeof rawEmail === "string" ? rawEmail.trim().toLowerCase() : "";
  if (!validEmail(email)) throw new RegistrationError(400, "BAD_EMAIL", "请输入有效的邮箱地址");

  const at = now();
  const limit = emailSendLimit(email, at);
  if (limit.limited) {
    throw new RegistrationError(429, "CODE_TOO_FREQUENT", `验证码发送过于频繁，请 ${limit.retryAfterSeconds} 秒后再试`, {
      retryAfterSeconds: limit.retryAfterSeconds,
    });
  }
  if (!rateLimit(`registration-code:cooldown:${email}`, 1, REGISTRATION_RESEND_SECONDS * 1000)) {
    throw new RegistrationError(429, "CODE_TOO_FREQUENT", "验证码发送过于频繁，请稍后再试", { retryAfterSeconds: REGISTRATION_RESEND_SECONDS });
  }
  if (!rateLimit(`registration-code:hourly:${email}`, MAX_CODES_PER_EMAIL_HOUR, HOUR)) {
    throw new RegistrationError(429, "CODE_TOO_FREQUENT", "该邮箱获取验证码次数过多，请稍后再试", { retryAfterSeconds: 3600 });
  }
  if (!rateLimit("registration-code:global", 300, HOUR)) {
    throw new RegistrationError(429, "TOO_MANY_REQUESTS", "注册邮件请求过于频繁，请稍后再试", { retryAfterSeconds: 300 });
  }
  if (!rateLimit(`registration-code:ip:${ip}`, 10, 10 * MINUTE)) {
    throw new RegistrationError(429, "TOO_MANY_REQUESTS", "请求过于频繁，请稍后再试", { retryAfterSeconds: 300 });
  }

  const brand = getRuntimeSettings().brandNameZh;
  const prepared = db.transaction((): { existing: true } | { existing: false; code: string; rowId: number } => {
    db.prepare("DELETE FROM email_verification_codes WHERE created_at < ?").run(at - CODE_RETENTION_MS);
    if (db.prepare("SELECT 1 AS ok FROM users WHERE email = ?").get(email)) return { existing: true };
    db.prepare(
      "UPDATE email_verification_codes SET invalidated_at = ? WHERE email = ? AND purpose = ? AND consumed_at IS NULL AND invalidated_at IS NULL",
    ).run(at, email, PURPOSE_REGISTER);
    const code = crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
    const inserted = db
      .prepare(
        `INSERT INTO email_verification_codes (email, purpose, code_hash, created_at, expires_at, attempts, max_attempts)
         VALUES (?, ?, ?, ?, ?, 0, ?)`,
      )
      .run(email, PURPOSE_REGISTER, hashCode(email, PURPOSE_REGISTER, code), at, at + REGISTRATION_CODE_TTL_SECONDS * 1000, REGISTRATION_MAX_ATTEMPTS);
    return { existing: false, code, rowId: Number(inserted.lastInsertRowid) };
  })();

  try {
    await sendEmail(prepared.existing ? existingAccountMail(email, brand) : registrationMail(email, brand, prepared.code), brand, { pool: true });
  } catch (err) {
    if (!prepared.existing) {
      db.prepare("UPDATE email_verification_codes SET invalidated_at = COALESCE(invalidated_at, ?) WHERE id = ?").run(now(), prepared.rowId);
    }
    throw new RegistrationError(502, "EMAIL_SEND_FAILED", "验证码邮件发送失败，请稍后重试", { cause: err });
  }

  return { ok: true, expiresInSeconds: REGISTRATION_CODE_TTL_SECONDS, resendAfterSeconds: REGISTRATION_RESEND_SECONDS };
}

type RegisterResult =
  | { kind: "created"; userId: string; pageId: string }
  | { kind: "missing" }
  | { kind: "expired" }
  | { kind: "exhausted" }
  | { kind: "invalid"; remaining: number }
  | { kind: "duplicate" };

/**
 * Verify the emailed code and create a regular member account in one SQLite transaction. Codes are
 * single-use, expire after ten minutes, and are invalidated after too many wrong attempts.
 */
export function registerAccount(input: { name?: unknown; email?: unknown; password?: unknown; code?: unknown }, ip: string): { user: UserRow; pageId: string } {
  assertRegistrationAvailable();
  const name = typeof input.name === "string" ? input.name.trim().slice(0, 40) : "";
  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  const password = typeof input.password === "string" ? input.password : "";
  const code = typeof input.code === "string" ? input.code.trim() : "";
  if (!validEmail(email)) throw new RegistrationError(400, "BAD_EMAIL", "请输入有效的邮箱地址");
  if (!name) throw new RegistrationError(400, "BAD_NAME", "请输入显示名称");
  if (password.length < 8 || password.length > 128) throw new RegistrationError(400, "WEAK_PASSWORD", "密码长度需为 8–128 位");
  if (!/^\d{6}$/.test(code)) throw new RegistrationError(400, "BAD_CODE", "请输入 6 位数字验证码");
  if (!rateLimit(`registration:ip:${ip}`, 30, 10 * MINUTE)) {
    throw new RegistrationError(429, "TOO_MANY_REQUESTS", "请求过于频繁，请稍后再试", { retryAfterSeconds: 300 });
  }

  const result = db.transaction((): RegisterResult => {
    const at = now();
    const row = db
      .prepare(
        `SELECT * FROM email_verification_codes
         WHERE email = ? AND purpose = ? AND consumed_at IS NULL AND invalidated_at IS NULL
         ORDER BY id DESC LIMIT 1`,
      )
      .get(email, PURPOSE_REGISTER) as VerificationCodeRow | undefined;
    if (!row) return { kind: "missing" };
    if (row.expires_at <= at) {
      db.prepare("UPDATE email_verification_codes SET invalidated_at = ? WHERE id = ?").run(at, row.id);
      return { kind: "expired" };
    }
    if (row.attempts >= row.max_attempts) {
      db.prepare("UPDATE email_verification_codes SET invalidated_at = ? WHERE id = ?").run(at, row.id);
      return { kind: "exhausted" };
    }
    if (!codeMatches(row, code)) {
      const attempts = row.attempts + 1;
      const exhausted = attempts >= row.max_attempts;
      db.prepare(
        `UPDATE email_verification_codes
         SET attempts = ?, invalidated_at = CASE WHEN ? = 1 THEN ? ELSE invalidated_at END
         WHERE id = ? AND consumed_at IS NULL`,
      ).run(attempts, exhausted ? 1 : 0, at, row.id);
      return exhausted ? { kind: "exhausted" } : { kind: "invalid", remaining: row.max_attempts - attempts };
    }
    if (db.prepare("SELECT 1 AS ok FROM users WHERE email = ?").get(email)) {
      db.prepare("UPDATE email_verification_codes SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL").run(at, row.id);
      return { kind: "duplicate" };
    }
    const userId = randomId();
    const pageId = randomId();
    db.prepare("INSERT INTO users (id, email, name, password_hash, role, created_at, updated_at) VALUES (?, ?, ?, ?, 'member', ?, ?)").run(
      userId,
      email,
      name,
      hashPassword(password),
      at,
      at,
    );
    db.prepare("INSERT INTO pages (id, title, position, owner_id, created_at, updated_at) VALUES (?, ?, 0, ?, ?, ?)").run(
      pageId,
      `欢迎使用${getRuntimeSettings().brandNameZh}`,
      userId,
      at,
      at,
    );
    const consumed = db.prepare("UPDATE email_verification_codes SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL").run(at, row.id);
    if (consumed.changes !== 1) throw new Error("verification code was consumed concurrently");
    return { kind: "created", userId, pageId };
  })();

  if (result.kind === "missing") throw new RegistrationError(400, "CODE_EXPIRED", "验证码已失效，请重新获取");
  if (result.kind === "expired") throw new RegistrationError(400, "CODE_EXPIRED", "验证码已过期，请重新获取");
  if (result.kind === "exhausted") throw new RegistrationError(429, "CODE_ATTEMPTS_EXCEEDED", "验证码错误次数过多，请重新获取");
  if (result.kind === "invalid") throw new RegistrationError(400, "CODE_INVALID", `验证码不正确，还可尝试 ${result.remaining} 次`);
  if (result.kind === "duplicate") throw new RegistrationError(409, "EMAIL_TAKEN", "该邮箱已注册，请直接登录");

  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(result.userId) as UserRow;
  writeAdminAudit(null, "auth.register", result.userId, `通过邮箱验证码注册账号 ${email}`);
  return { user, pageId: result.pageId };
}
