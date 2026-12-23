import type { Role, User } from "../types";

export interface AdminSession {
  enabled: boolean;
  needsSetup: boolean;
  user: User | null;
}

export interface SettingView {
  key: string;
  group: string;
  label: string;
  description: string;
  kind: "boolean" | "integer" | "bytes" | "text" | "icon";
  activation: string;
  value: boolean | number | string;
  defaultValue: boolean | number | string;
  source: "default" | "database" | "env";
  editable: boolean;
  locked: boolean;
  lockedBy?: string;
  min?: number;
  max?: number;
  maxLength?: number;
}

export interface AuditRow {
  id: number;
  actorEmail: string;
  action: string;
  target: string;
  detail: string;
  createdAt: number;
}

export interface Overview {
  generatedAt: number;
  app: {
    version: string;
    startedAt: number;
    uptimeSeconds: number;
    node: string;
    production: boolean;
    publicOrigin: string;
    rssBytes: number;
    heapUsedBytes: number;
  };
  storage: {
    driver: "local" | "oss";
    localUploads: { files: number; bytes: number };
    oss: { region: string; bucket: string; endpoint: string | null } | null;
    uploadCeilingBytes: number;
    writeBackendId?: string;
    writeBackendName?: string;
    envLocked?: "local" | "oss" | null;
    backendCount?: number;
  };
  database: {
    ok: boolean;
    sizeBytes: number;
    walBytes: number;
    counts: {
      users: number;
      admins: number;
      pages: number;
      activePages: number;
      suspendedPages: number;
      trashedPages: number;
      versions: number;
      assets: number;
      publicShares: number;
    };
  };
  backups: {
    directory: string;
    snapshots: number;
    uploadsArchives: number;
    totalBytes: number;
    latest: { name: string; size: number; createdAt: number } | null;
    keep: number;
    intervalSeconds: number;
    coversLocalUploads: boolean;
  };
  settings: SettingView[];
  audit: AuditRow[];
}

export interface AdminProject {
  id: string;
  title: string;
  parentId: string | null;
  ownerId: string;
  ownerName: string;
  ownerEmail: string;
  status: "active" | "suspended" | "trashed";
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
  publicExpiresAt: number | null;
  stateBytes: number;
  versions: number;
  assets: number;
  activeShares: number;
}

export interface ProjectListResponse {
  projects: AdminProject[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
  query: string;
  status: string;
  summary: { all: number; active: number; suspended: number; trashed: number };
}

export type AdminUser = User;
export type AdminRole = Role;

export interface StorageBackend {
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
  writeKind: "local" | "oss";
  writeLabel: string;
  local: { id: "local"; name: string; kind: "local"; assetCount: number; assetBytes: number };
  backends: StorageBackend[];
}

export interface SmtpAdminView {
  lockedByEnv: boolean;
  source: "env" | "database" | "none";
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

export interface RegistrationAdminView {
  registration: {
    available: boolean;
    enabled: boolean;
    setting: SettingView;
    adminInitialized: boolean;
    smtpConfigured: boolean;
  };
  smtp: SmtpAdminView;
  service: {
    cleanupTimerActive: boolean;
    transportOpen: boolean;
  };
}

const MB = 1024 * 1024;

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null) return "—";
  if (bytes >= 1024 * MB) return `${(bytes / (1024 * MB)).toFixed(1)} GB`;
  if (bytes >= MB) return `${(bytes / MB).toFixed(bytes % MB === 0 ? 0 : 1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

export function formatUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d} 天 ${h} 小时`;
  if (h > 0) return `${h} 小时 ${m} 分钟`;
  return `${m} 分钟 ${seconds % 60} 秒`;
}

export function formatTime(t: number): string {
  return new Date(t).toLocaleString("zh-CN", { hour12: false });
}

export const SOURCE_LABEL: Record<SettingView["source"], string> = {
  default: "默认值",
  database: "后台已自定义",
  env: "环境变量锁定",
};

export const ACTION_LABEL: Record<string, string> = {
  "admin.login": "管理员登录后台",
  "settings.update": "修改运行期配置",
  "settings.reset": "恢复默认配置",
  "members.create": "创建账号",
  "members.update": "更新账号",
  "members.delete": "移除账号",
  "projects.suspend": "停用项目",
  "projects.restore": "恢复项目",
  "storage.create": "新增 OSS 配置",
  "storage.test": "测试 OSS 连接",
  "storage.target": "切换图片写入目标",
  "storage.network": "调整 OSS 服务端访问线路",
  "storage.delete": "删除 OSS 配置",
  "bootstrap.admin": "自动引导管理员",
  "auth.register": "邮箱注册账号",
  "registration.smtp_update": "修改 SMTP 配置",
  "registration.smtp_test": "发送 SMTP 测试邮件",
};
