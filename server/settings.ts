import { config } from "./config";
import { db, now, type UserRow } from "./db";
import { sniffImage } from "./storage";

/**
 * Runtime application settings.
 *
 * Precedence: explicit environment variable > database override > code default.
 * Only the allowlisted settings below are editable at runtime. Bootstrap/infra
 * configuration (ports, PUBLIC_ORIGIN, APP_SECRET, storage driver and OSS keys)
 * stays in the environment on purpose: it is needed before the database or UI exists.
 */

export const SETTING_KEYS = [
  "brand.nameZh",
  "brand.nameEn",
  "brand.icon",
  "upload.maxBytes",
  "mcp.enabled",
  "registration.enabled",
  "trash.retentionDays",
  "versions.intervalMs",
  "versions.limit",
  "diagnostics.enabled",
] as const;

export type SettingKey = (typeof SETTING_KEYS)[number];
export type SettingValue = boolean | number | string;
export type SettingSource = "default" | "database" | "env";
export type SettingKind = "boolean" | "integer" | "bytes" | "text" | "icon";

export interface SettingDefinition {
  key: SettingKey;
  group: "branding" | "storage" | "access" | "content" | "diagnostics";
  label: string;
  description: string;
  kind: SettingKind;
  /** Human-readable activation note shown next to the save button. */
  activation: string;
  /** Hard-coded fallback, or a function for defaults derived from deployment config. */
  defaultValue: SettingValue | (() => SettingValue);
  min?: number;
  max?: number;
  maxLength?: number;
  /** Existing environment variable that locks this setting when explicitly set. */
  envVar?: string;
}

export interface SettingView {
  key: SettingKey;
  group: SettingDefinition["group"];
  label: string;
  description: string;
  kind: SettingKind;
  activation: string;
  value: SettingValue;
  defaultValue: SettingValue;
  source: SettingSource;
  editable: boolean;
  locked: boolean;
  lockedBy?: string;
  min?: number;
  max?: number;
  maxLength?: number;
}

export interface RuntimeSettings {
  brandNameZh: string;
  brandNameEn: string;
  brandIcon: string;
  uploadMaxBytes: number;
  mcpEnabled: boolean;
  registrationEnabled: boolean;
  trashRetentionDays: number;
  versionIntervalMs: number;
  versionLimit: number;
  diagnosticsEnabled: boolean;
}

export class SettingError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = "SettingError";
  }
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const DEFINITIONS: SettingDefinition[] = [
  {
    key: "brand.nameZh",
    group: "branding",
    label: "中文名称",
    description: "",
    kind: "text",
    activation: "保存后立即生效",
    defaultValue: "存念",
    maxLength: 20,
  },
  {
    key: "brand.nameEn",
    group: "branding",
    label: "英文名称",
    description: "",
    kind: "text",
    activation: "保存后立即生效",
    defaultValue: "Pageberth",
    maxLength: 40,
  },
  {
    key: "brand.icon",
    group: "branding",
    label: "项目图标",
    description: "",
    kind: "icon",
    activation: "保存后立即生效",
    defaultValue: "",
  },
  {
    key: "upload.maxBytes",
    group: "storage",
    label: "单张图片上传上限",
    description:
      "运行期可调的业务上限，单位字节；只能调到不高于部署配置 MAX_UPLOAD_BYTES 的硬天花板。提高天花板需要同时调整环境变量和反向代理的请求体上限并重启服务。",
    kind: "bytes",
    activation: "立即生效",
    defaultValue: () => config.maxUploadBytes,
    min: 256 * 1024,
    max: config.maxUploadBytes,
  },
  {
    key: "mcp.enabled",
    group: "access",
    label: "MCP 连接器端点",
    description: "是否允许已授权的 AI 连接器通过 /mcp 读写当前用户自己的文档；关闭后不影响已有文档和登录。",
    kind: "boolean",
    activation: "立即生效",
    defaultValue: true,
    envVar: "MCP_ENABLED",
  },
  {
    key: "registration.enabled",
    group: "access",
    label: "公开注册",
    description:
      "允许访客通过邮箱验证码自助注册普通账号。需先在后台「注册管理」配置并测试 SMTP 邮件服务；关闭后会立即停止注册与验证码接口、释放 SMTP 连接池并停止验证码清理任务。",
    kind: "boolean",
    activation: "保存后立即生效",
    defaultValue: false,
    envVar: "REGISTRATION_ENABLED",
  },
  {
    key: "trash.retentionDays",
    group: "content",
    label: "回收站保留天数",
    description: "页面进入回收站后自动清理前的保留天数；0 表示不自动清理。下次定时巡检或重启后完全生效。",
    kind: "integer",
    activation: "下一轮巡检生效（最长约 6 小时，重启立即生效）",
    defaultValue: 30,
    min: 0,
    max: 3650,
    envVar: "TRASH_RETENTION_DAYS",
  },
  {
    key: "versions.intervalMs",
    group: "content",
    label: "自动历史版本间隔（毫秒）",
    description: "协同编辑期间自动生成历史快照的最小间隔；0 表示每次落库都保留版本（仍受版本数量上限约束）。",
    kind: "integer",
    activation: "立即生效（影响后续自动快照）",
    defaultValue: 5 * MINUTE,
    min: 0,
    max: 30 * DAY,
    envVar: "VERSION_INTERVAL_MS",
  },
  {
    key: "versions.limit",
    group: "content",
    label: "单页历史版本保留数",
    description: "每篇文档最多保留的历史版本数量，超出后自动删除最旧的版本。",
    kind: "integer",
    activation: "立即生效（影响后续版本写入）",
    defaultValue: 50,
    min: 5,
    max: 1000,
    envVar: "VERSION_LIMIT",
  },
  {
    key: "diagnostics.enabled",
    group: "diagnostics",
    label: "结构化诊断日志",
    description: "是否采样并输出 [diag] 诊断日志与慢请求/卡顿信号；关闭后仅保留普通错误日志，诊断接口仍可读取基础信息。",
    kind: "boolean",
    activation: "立即生效",
    defaultValue: true,
    envVar: "DIAG_ENABLED",
  },
];

const DEFINITION_BY_KEY = new Map<SettingKey, SettingDefinition>(DEFINITIONS.map((d) => [d.key, d]));

function envRaw(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return undefined;
  return raw.trim();
}

function parseBooleanEnv(name: string, raw: string): boolean {
  const v = raw.toLowerCase();
  if (["1", "true", "on", "yes"].includes(v)) return true;
  if (["0", "false", "off", "no"].includes(v)) return false;
  throw new Error(`Invalid configuration: ${name} must be a boolean (true/false, 1/0, on/off, yes/no)`);
}

function resolveDefault(def: SettingDefinition): SettingValue {
  return typeof def.defaultValue === "function" ? def.defaultValue() : def.defaultValue;
}

function validateValue(def: SettingDefinition, value: unknown): SettingValue {
  if (def.kind === "text") {
    if (typeof value !== "string") throw new SettingError(400, "SETTING_INVALID", `${def.label}必须是文本`);
    const text = value.trim();
    if (!text) throw new SettingError(400, "SETTING_INVALID", `${def.label}不能为空`);
    if (Array.from(text).length > (def.maxLength ?? 40) || /[\u0000-\u001f\u007f]/.test(text)) {
      throw new SettingError(400, "SETTING_INVALID", `${def.label}长度或字符不符合要求`);
    }
    return text;
  }
  if (def.kind === "icon") {
    if (typeof value !== "string") throw new SettingError(400, "SETTING_INVALID", "项目图标格式无效");
    if (value === "") return "";
    const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(value);
    if (!match) throw new SettingError(400, "SETTING_INVALID", "项目图标仅支持 PNG、JPEG、WebP 或 GIF");
    const bytes = Buffer.from(match[2], "base64");
    if (!bytes.length || bytes.length > 256 * 1024) throw new SettingError(400, "SETTING_INVALID", "项目图标不能超过 256 KiB");
    const kind = sniffImage(bytes);
    if (!kind || kind.mime !== match[1]) throw new SettingError(400, "SETTING_INVALID", "项目图标内容与格式不匹配");
    return `data:${kind.mime};base64,${bytes.toString("base64")}`;
  }
  if (def.kind === "boolean") {
    if (typeof value !== "boolean") throw new SettingError(400, "SETTING_INVALID", `${def.label}必须是布尔值`);
    return value;
  }
  if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value)) {
    throw new SettingError(400, "SETTING_INVALID", `${def.label}必须是整数`);
  }
  const min = def.min ?? Number.MIN_SAFE_INTEGER;
  const max = def.max ?? Number.MAX_SAFE_INTEGER;
  if (value < min || value > max) {
    throw new SettingError(400, "SETTING_OUT_OF_RANGE", `${def.label}超出允许范围（${min}–${max}）`);
  }
  return value;
}

const envOverrides = new Map<SettingKey, SettingValue>();
for (const def of DEFINITIONS) {
  const raw = envRaw(def.envVar);
  if (raw === undefined) continue;
  const parsed = def.kind === "boolean" ? parseBooleanEnv(def.envVar!, raw) : Number(raw);
  try {
    envOverrides.set(def.key, validateValue(def, parsed));
  } catch (err) {
    if (err instanceof SettingError) {
      throw new Error(`Invalid configuration: ${def.envVar} ${err.message}`);
    }
    throw err;
  }
}

type StoredMap = Map<SettingKey, SettingValue>;
let storedCache: StoredMap | null = null;

function loadStored(): StoredMap {
  if (storedCache) return storedCache;
  const map: StoredMap = new Map();
  const rows = db.prepare("SELECT key, value FROM app_settings").all() as { key: string; value: string }[];
  for (const row of rows) {
    if (!SETTING_KEYS.includes(row.key as SettingKey)) continue; // ignore settings from newer/older versions
    const def = DEFINITION_BY_KEY.get(row.key as SettingKey)!;
    try {
      const parsed = JSON.parse(row.value);
      map.set(def.key, validateValue(def, parsed));
    } catch {
      // A malformed or now-out-of-range row falls back to default instead of breaking boot.
    }
  }
  storedCache = map;
  return map;
}

function resolve(def: SettingDefinition): { value: SettingValue; defaultValue: SettingValue; source: SettingSource; lockedBy?: string } {
  const defaultValue = resolveDefault(def);
  if (envOverrides.has(def.key)) {
    return { value: envOverrides.get(def.key)!, defaultValue, source: "env", lockedBy: def.envVar };
  }
  const stored = loadStored().get(def.key);
  if (stored !== undefined) return { value: stored, defaultValue, source: "database" };
  return { value: defaultValue, defaultValue, source: "default" };
}

export function getRuntimeSettings(): RuntimeSettings {
  const v = (key: SettingKey) => resolve(DEFINITION_BY_KEY.get(key)!).value;
  return {
    brandNameZh: String(v("brand.nameZh")),
    brandNameEn: String(v("brand.nameEn")),
    brandIcon: String(v("brand.icon")),
    uploadMaxBytes: Number(v("upload.maxBytes")),
    mcpEnabled: Boolean(v("mcp.enabled")),
    registrationEnabled: Boolean(v("registration.enabled")),
    trashRetentionDays: Number(v("trash.retentionDays")),
    versionIntervalMs: Number(v("versions.intervalMs")),
    versionLimit: Number(v("versions.limit")),
    diagnosticsEnabled: Boolean(v("diagnostics.enabled")),
  };
}

export function listSettings(): SettingView[] {
  return DEFINITIONS.map((def) => {
    const r = resolve(def);
    const locked = r.source === "env";
    return {
      key: def.key,
      group: def.group,
      label: def.label,
      description: def.description,
      kind: def.kind,
      activation: def.activation,
      value: r.value,
      defaultValue: r.defaultValue,
      source: r.source,
      editable: !locked,
      locked,
      ...(r.lockedBy ? { lockedBy: r.lockedBy } : {}),
      ...(def.min !== undefined ? { min: def.min } : {}),
      ...(def.max !== undefined ? { max: def.max } : {}),
      ...(def.maxLength !== undefined ? { maxLength: def.maxLength } : {}),
    };
  });
}

export function getSettingView(key: SettingKey): SettingView {
  return listSettings().find((s) => s.key === key)!;
}

function requireDefinition(key: string): SettingDefinition {
  const def = DEFINITION_BY_KEY.get(key as SettingKey);
  if (!def) throw new SettingError(404, "SETTING_NOT_FOUND", "配置项不存在");
  return def;
}

function requireEditable(def: SettingDefinition): void {
  if (envOverrides.has(def.key)) {
    throw new SettingError(409, "SETTING_LOCKED", `「${def.label}」由环境变量 ${def.envVar} 锁定，请修改部署配置后重启服务`);
  }
}

export type AdminActor = Pick<UserRow, "id" | "email">;

export function writeAdminAudit(actor: AdminActor | null, action: string, target: string, detail: string): void {
  try {
    db.prepare("INSERT INTO admin_audit_log (actor_id, actor_email, action, target, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(
      actor?.id ?? null,
      actor?.email ?? "system",
      action,
      target,
      detail,
      now(),
    );
  } catch {
    /* audit must never break the primary operation */
  }
}

export function updateRuntimeSetting(key: string, rawValue: unknown, actor: AdminActor): SettingView {
  const def = requireDefinition(key);
  requireEditable(def);
  const value = validateValue(def, rawValue);
  db.prepare(
    `INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
  ).run(def.key, JSON.stringify(value), actor.id, now());
  storedCache = null;
  const detail =
    def.kind === "icon"
      ? `${def.label}: ${value ? "更新自定义图标" : "使用默认图标"}`
      : `${def.label}: ${typeof value === "string" ? value : JSON.stringify(value)}`;
  writeAdminAudit(actor, "settings.update", def.key, detail);
  return getSettingView(def.key);
}

export function resetRuntimeSetting(key: string, actor: AdminActor): SettingView {
  const def = requireDefinition(key);
  requireEditable(def);
  db.prepare("DELETE FROM app_settings WHERE key = ?").run(def.key);
  storedCache = null;
  writeAdminAudit(actor, "settings.reset", def.key, `${def.label}: 恢复默认值`);
  return getSettingView(def.key);
}

export interface AdminAuditRow {
  id: number;
  actorEmail: string;
  action: string;
  target: string;
  detail: string;
  createdAt: number;
}

export function listAdminAudit(limit = 20): AdminAuditRow[] {
  const n = Math.max(1, Math.min(100, Math.floor(limit) || 20));
  const rows = db
    .prepare("SELECT id, actor_email, action, target, detail, created_at FROM admin_audit_log ORDER BY id DESC LIMIT ?")
    .all(n) as { id: number; actor_email: string; action: string; target: string; detail: string; created_at: number }[];
  return rows.map((r) => ({
    id: r.id,
    actorEmail: r.actor_email,
    action: r.action,
    target: r.target,
    detail: r.detail,
    createdAt: r.created_at,
  }));
}
