import crypto from "node:crypto";
import nodemailer, { type Transporter } from "nodemailer";
import { config } from "./config";
import { db, now } from "./db";
import { rateLimit } from "./security";
import { getRuntimeSettings, writeAdminAudit, type AdminActor } from "./settings";

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export type SmtpSource = "env" | "database" | "none";

export interface SmtpRuntimeConfig {
  source: SmtpSource;
  configured: boolean;
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
  fromName: string;
  credentialError?: string;
}

interface SmtpSettingRow {
  id: number;
  host: string;
  port: number;
  secure: number;
  username: string;
  password_enc: string;
  from_address: string;
  from_name: string;
  updated_by: string | null;
  updated_at: number;
  last_test_at: number | null;
  last_test_ok: number | null;
  last_test_error: string | null;
}

export interface SmtpAdminView {
  lockedByEnv: boolean;
  source: SmtpSource;
  host: string;
  port: number;
  secure: boolean;
  username: string;
  fromAddress: string;
  fromName: string;
  hasPassword: boolean;
  updatedAt: number | null;
  lastTestAt: number | null;
  lastTestOk: boolean | null;
  lastTestError: string | null;
  credentialError?: string;
}

export class EmailAdminError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, code: string, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "EmailAdminError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

const secretKey = crypto.createHash("sha256").update(`pageberth-smtp-credentials-v1:${config.appSecret}`).digest();

function encryptSecret(value: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", secretKey, iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return `v1:${iv.toString("base64")}:${cipher.getAuthTag().toString("base64")}:${ciphertext.toString("base64")}`;
}

function decryptSecret(envelope: string): string {
  const [version, ivRaw, tagRaw, dataRaw] = envelope.split(":");
  if (version !== "v1" || !ivRaw || !tagRaw || !dataRaw) throw new Error("bad envelope");
  const decipher = crypto.createDecipheriv("aes-256-gcm", secretKey, Buffer.from(ivRaw, "base64"));
  decipher.setAuthTag(Buffer.from(tagRaw, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(dataRaw, "base64")), decipher.final()]).toString("utf8");
}

function emptySmtpConfig(source: "none"): SmtpRuntimeConfig {
  return { source, configured: false, host: "", port: 587, secure: false, user: "", pass: "", from: "", fromName: "" };
}

function readSmtpRow(): SmtpSettingRow | undefined {
  try {
    return db.prepare("SELECT * FROM smtp_settings WHERE id = 1").get() as SmtpSettingRow | undefined;
  } catch {
    return undefined;
  }
}

/**
 * Resolve the active SMTP transport. Explicit deployment environment variables win and lock the
 * admin-managed profile; otherwise the encrypted database profile saved from /admin/registration is used.
 */
export function resolveSmtpConfig(): SmtpRuntimeConfig {
  if (config.smtp.configured) {
    return {
      source: "env",
      configured: true,
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.secure,
      user: config.smtp.user,
      pass: config.smtp.pass,
      from: config.smtp.from,
      fromName: config.smtp.fromName,
    };
  }
  const row = readSmtpRow();
  if (!row) return emptySmtpConfig("none");
  let pass = "";
  let credentialError: string | undefined;
  if (row.password_enc) {
    try {
      pass = decryptSecret(row.password_enc);
    } catch {
      credentialError = "SMTP 密码无法解密，请检查 APP_SECRET 是否发生变更，并在后台重新保存 SMTP 密码";
    }
  }
  return {
    source: "database",
    configured: !credentialError && Boolean(row.host && row.from_address),
    host: row.host,
    port: Number(row.port),
    secure: Boolean(row.secure),
    user: row.username,
    pass,
    from: row.from_address,
    fromName: row.from_name,
    ...(credentialError ? { credentialError } : {}),
  };
}

/** Whether an active, complete and decryptable SMTP configuration exists. */
export function emailConfigured(): boolean {
  return resolveSmtpConfig().configured;
}

export function getSmtpAdminView(): SmtpAdminView {
  if (config.smtp.configured) {
    return {
      lockedByEnv: true,
      source: "env",
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.secure,
      username: config.smtp.user,
      fromAddress: config.smtp.from,
      fromName: config.smtp.fromName,
      hasPassword: Boolean(config.smtp.user && config.smtp.pass),
      updatedAt: null,
      lastTestAt: null,
      lastTestOk: null,
      lastTestError: null,
    };
  }
  const row = readSmtpRow();
  if (!row) {
    return {
      lockedByEnv: false,
      source: "none",
      host: "",
      port: 587,
      secure: false,
      username: "",
      fromAddress: "",
      fromName: "",
      hasPassword: false,
      updatedAt: null,
      lastTestAt: null,
      lastTestOk: null,
      lastTestError: null,
    };
  }
  let credentialError: string | undefined;
  if (row.password_enc) {
    try {
      decryptSecret(row.password_enc);
    } catch {
      credentialError = "SMTP 密码无法解密，请检查 APP_SECRET 是否发生变更，并重新填写 SMTP 密码后保存";
    }
  }
  return {
    lockedByEnv: false,
    source: "database",
    host: row.host,
    port: Number(row.port),
    secure: Boolean(row.secure),
    username: row.username,
    fromAddress: row.from_address,
    fromName: row.from_name,
    hasPassword: Boolean(row.password_enc),
    updatedAt: row.updated_at,
    lastTestAt: row.last_test_at,
    lastTestOk: row.last_test_ok === null ? null : Boolean(row.last_test_ok),
    lastTestError: row.last_test_error,
    ...(credentialError ? { credentialError } : {}),
  };
}

function isValidEmail(value: string): boolean {
  return value.length > 0 && value.length <= 160 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function invalidSmtp(message: string): EmailAdminError {
  return new EmailAdminError(400, "SMTP_INVALID", message);
}

/** Validate and persist the admin-managed SMTP profile. Existing passwords can be kept by leaving the field blank. */
export function saveSmtpConfig(input: Record<string, unknown>, actor: AdminActor): SmtpAdminView {
  if (config.smtp.configured) {
    throw new EmailAdminError(409, "SMTP_ENV_LOCKED", "SMTP 配置由部署环境变量 SMTP_* 锁定；移除这些变量并重启后可在后台修改");
  }
  const host = typeof input.host === "string" ? input.host.trim() : "";
  const portRaw = typeof input.port === "number" ? input.port : Number(typeof input.port === "string" ? input.port.trim() : NaN);
  const secure = input.secure === true;
  const username = typeof input.username === "string" ? input.username.trim() : "";
  const password = typeof input.password === "string" ? input.password : "";
  const fromAddress = typeof input.fromAddress === "string" ? input.fromAddress.trim().toLowerCase() : "";
  const fromName = typeof input.fromName === "string" ? input.fromName.trim() : "";

  if (!host || host.length > 255 || /[\s\u0000-\u001f\u007f]/.test(host)) throw invalidSmtp("请填写有效的 SMTP 主机名或 IP 地址");
  if (!Number.isInteger(portRaw) || portRaw < 1 || portRaw > 65535) throw invalidSmtp("SMTP 端口需为 1–65535 的整数");
  if (username.length > 255 || /[\u0000-\u001f\u007f]/.test(username)) throw invalidSmtp("SMTP 用户名不符合要求");
  if (password.length > 1024 || /[\r\n\u0000]/.test(password)) throw invalidSmtp("SMTP 密码或授权码不符合要求");
  if (!isValidEmail(fromAddress)) throw invalidSmtp("请填写有效的发件人邮箱地址");
  if (fromName.length > 60 || /[\u0000-\u001f\u007f]/.test(fromName)) throw invalidSmtp("发件人显示名称最多 60 个字符，且不能包含控制字符");

  const existing = readSmtpRow();
  let passwordEnc = "";
  if (username) {
    if (password) passwordEnc = encryptSecret(password);
    else if (existing && existing.username === username && existing.password_enc) passwordEnc = existing.password_enc;
    else throw invalidSmtp("请填写 SMTP 密码或授权码");
  }

  const t = now();
  db.prepare(
    `INSERT INTO smtp_settings
       (id, host, port, secure, username, password_enc, from_address, from_name, updated_by, updated_at, last_test_at, last_test_ok, last_test_error)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL)
     ON CONFLICT(id) DO UPDATE SET
       host = excluded.host, port = excluded.port, secure = excluded.secure,
       username = excluded.username, password_enc = excluded.password_enc,
       from_address = excluded.from_address, from_name = excluded.from_name,
       updated_by = excluded.updated_by, updated_at = excluded.updated_at,
       last_test_at = NULL, last_test_ok = NULL, last_test_error = NULL`,
  ).run(host, portRaw, secure ? 1 : 0, username, passwordEnc, fromAddress, fromName, actor.id, t);

  closeEmailTransport();
  writeAdminAudit(
    actor,
    "registration.smtp_update",
    "smtp:1",
    `更新 SMTP 配置：${host}:${portRaw}（${secure ? "SSL/TLS" : "STARTTLS/明文协商"}，发件人 ${fromAddress}，账号 ${username || "无认证"}）`,
  );
  return getSmtpAdminView();
}

function cleanErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || "发送失败");
  return raw.replace(/\s+/g, " ").trim().slice(0, 300) || "发送失败";
}

/** Send a one-off test message using the saved transport, closing temporary connections immediately. */
export async function testSmtpEmail(rawTo: unknown, actor: AdminActor): Promise<void> {
  const to = typeof rawTo === "string" ? rawTo.trim().toLowerCase() : "";
  if (!isValidEmail(to)) throw new EmailAdminError(400, "BAD_EMAIL", "请输入有效的测试收件邮箱");
  if (!rateLimit(`admin-smtp-test:${actor.id}`, 10, 10 * 60 * 1000)) {
    throw new EmailAdminError(429, "TOO_MANY_REQUESTS", "测试邮件发送过于频繁，请稍后再试");
  }
  const smtp = resolveSmtpConfig();
  if (!smtp.configured) {
    throw new EmailAdminError(409, "SMTP_NOT_CONFIGURED", smtp.credentialError || "请先保存完整可用的 SMTP 配置");
  }
  const brand = getRuntimeSettings().brandNameZh;
  const t = now();
  let failure: string | null = null;
  try {
    await sendEmail(
      {
        to,
        subject: `【${brand}】SMTP 配置测试`,
        text: ["你好，", "", `这是一封来自${brand}的 SMTP 配置测试邮件。收到此邮件说明邮件服务可以正常发信。`].join("\n"),
        html: [
          '<div style="font-family:Arial,\'Microsoft YaHei\',sans-serif;line-height:1.7;color:#2b211b;max-width:520px">',
          "<p>你好，</p>",
          `<p>这是一封来自 <strong>${brand.replace(/[<>&"']/g, "")}</strong> 的 SMTP 配置测试邮件。</p>`,
          "<p>收到此邮件说明邮件服务可以正常发信。</p>",
          "</div>",
        ].join(""),
      },
      brand,
      { pool: false },
    );
  } catch (err) {
    failure = cleanErrorMessage(err);
  }
  if (smtp.source === "database") {
    db.prepare("UPDATE smtp_settings SET last_test_at = ?, last_test_ok = ?, last_test_error = ? WHERE id = 1").run(
      t,
      failure ? 0 : 1,
      failure,
    );
  }
  writeAdminAudit(
    actor,
    "registration.smtp_test",
    `smtp:${smtp.source}`,
    failure ? `SMTP 测试邮件发送失败（${to}）：${failure}` : `SMTP 测试邮件发送成功（${to}）`,
  );
  if (failure) throw new EmailAdminError(502, "SMTP_TEST_FAILED", `测试邮件发送失败：${failure}`);
}

let pooledTransport: Transporter | null = null;
let pooledStamp = "";

function createTransport(smtp: SmtpRuntimeConfig, pool: boolean): Transporter {
  return nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    ...(smtp.user ? { auth: { user: smtp.user, pass: smtp.pass } } : {}),
    ...(pool ? { pool: true, maxConnections: 1, maxMessages: 100 } : {}),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    tls: { minVersion: "TLSv1.2" },
  });
}

function closeTransport(transport: Transporter | null): void {
  if (!transport) return;
  try {
    transport.close();
  } catch {
    /* already closed */
  }
}

/** Close the reusable registration mail pool and release its sockets. */
export function closeEmailTransport(): void {
  const current = pooledTransport;
  pooledTransport = null;
  pooledStamp = "";
  closeTransport(current);
}

export function emailTransportActive(): boolean {
  return pooledTransport !== null;
}

function smtpStamp(smtp: SmtpRuntimeConfig): string {
  return crypto
    .createHash("sha256")
    .update(`${smtp.source}\u0000${smtp.host}\u0000${smtp.port}\u0000${smtp.secure ? 1 : 0}\u0000${smtp.user}\u0000${smtp.pass}\u0000${smtp.from}`)
    .digest("hex");
}

/**
 * Send a transactional email. Registration traffic reuses a one-connection SMTP pool; caller shutdown
 * closes it when registration is turned off. One-off sends (such as admin tests) always close their socket.
 */
export async function sendEmail(message: OutgoingEmail, senderName: string, options: { pool?: boolean } = {}): Promise<void> {
  const smtp = resolveSmtpConfig();
  if (!smtp.configured) throw new Error(smtp.credentialError || "SMTP transport is not configured");
  let transport: Transporter;
  let ephemeral = false;
  if (options.pool === true) {
    const stamp = smtpStamp(smtp);
    if (!pooledTransport || pooledStamp !== stamp) {
      closeEmailTransport();
      pooledTransport = createTransport(smtp, true);
      pooledStamp = stamp;
    }
    transport = pooledTransport;
  } else {
    transport = createTransport(smtp, false);
    ephemeral = true;
  }
  try {
    const info = await transport.sendMail({
      from: { name: smtp.fromName || senderName || "Pageberth", address: smtp.from },
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
    if (Array.isArray(info.rejected) && info.rejected.length > 0) {
      throw new Error("SMTP server rejected the recipient");
    }
  } finally {
    if (ephemeral) closeTransport(transport);
  }
}
