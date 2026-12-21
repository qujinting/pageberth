import * as React from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  Database,
  HardDrive,
  RefreshCw,
  RotateCcw,
  Save,
  Server,
  Settings2,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import { ApiError, api, errorMessage } from "../api";
import { useAuth } from "../auth";
import { ConfirmDialog, Logo, RoleBadge, Spinner } from "../components/ui";
import { useToast } from "../toast";
import type { Role, User } from "../types";
import { useDarkTheme } from "../utils";

interface SettingView {
  key: string;
  group: string;
  label: string;
  description: string;
  kind: "boolean" | "integer" | "bytes";
  activation: string;
  value: boolean | number;
  defaultValue: boolean | number;
  source: "default" | "database" | "env";
  editable: boolean;
  locked: boolean;
  lockedBy?: string;
  min?: number;
  max?: number;
}

interface AuditRow {
  id: number;
  actorEmail: string;
  action: string;
  target: string;
  detail: string;
  createdAt: number;
}

interface Overview {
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
  };
  database: {
    ok: boolean;
    sizeBytes: number;
    walBytes: number;
    counts: { users: number; admins: number; pages: number; versions: number; assets: number };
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

const MB = 1024 * 1024;

function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null) return "—";
  if (bytes >= 1024 * MB) return `${(bytes / (1024 * MB)).toFixed(1)} GB`;
  if (bytes >= MB) return `${(bytes / MB).toFixed(bytes % MB === 0 ? 0 : 1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function formatUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d} 天 ${h} 小时`;
  if (h > 0) return `${h} 小时 ${m} 分钟`;
  return `${m} 分钟 ${seconds % 60} 秒`;
}

function formatTime(t: number): string {
  return new Date(t).toLocaleString("zh-CN", { hour12: false });
}

const SOURCE_LABEL: Record<SettingView["source"], string> = {
  default: "默认值",
  database: "后台已自定义",
  env: "环境变量锁定",
};

const ACTION_LABEL: Record<string, string> = {
  "settings.update": "修改运行期配置",
  "settings.reset": "恢复默认配置",
  "members.create": "创建账号",
  "members.update": "更新账号",
  "members.delete": "移除账号",
  "bootstrap.admin": "自动引导管理员",
};

function SettingRow({
  setting,
  onSave,
  onReset,
}: {
  setting: SettingView;
  onSave: (key: string, value: boolean | number) => Promise<boolean>;
  onReset: (key: string) => Promise<boolean>;
}) {
  const isBytes = setting.kind === "bytes";
  const toInput = (v: boolean | number) => (isBytes ? String(Math.round((Number(v) / MB) * 10) / 10) : String(v));
  const [draft, setDraft] = React.useState<string>(toInput(setting.value));
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    setDraft(toInput(setting.value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setting.value, setting.key]);

  const isBool = setting.kind === "boolean";
  // For booleans draft mirrors the checkbox state ("true"/"false"); compare the actual boolean directly.
  const boolDirty = isBool && (draft === "true") !== Boolean(setting.value);
  const textDirty = !isBool && draft !== toInput(setting.value);
  const canSave = setting.editable && (isBool ? boolDirty : textDirty);

  async function save() {
    if (!canSave || busy) return;
    let value: boolean | number;
    if (isBool) value = draft === "true";
    else {
      const n = Number(draft);
      if (!Number.isFinite(n)) return;
      value = isBytes ? Math.round(n * MB) : Math.round(n);
    }
    setBusy(true);
    try {
      const ok = await onSave(setting.key, value);
      if (!ok) setDraft(toInput(setting.value));
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    if (busy) return;
    setBusy(true);
    try {
      await onReset(setting.key);
    } finally {
      setBusy(false);
    }
  }

  const min = setting.min == null ? undefined : isBytes ? Math.round((setting.min / MB) * 10) / 10 : setting.min;
  const max = setting.max == null ? undefined : isBytes ? Math.round((setting.max / MB) * 10) / 10 : setting.max;

  return (
    <div className={`admin-setting ${setting.locked ? "is-locked" : ""}`}>
      <div className="admin-setting-main">
        <div className="admin-setting-title">
          <strong>{setting.label}</strong>
          <span className={`admin-source source-${setting.source}`}>{SOURCE_LABEL[setting.source]}</span>
          {setting.locked && setting.lockedBy && <code>{setting.lockedBy}</code>}
        </div>
        <p>{setting.description}</p>
        <div className="admin-setting-meta">
          当前有效值：<b>{isBytes ? `${formatBytes(Number(setting.value))}（${Number(setting.value)} 字节）` : String(setting.value)}</b>
          {setting.source === "database" && <> · 默认 {isBytes ? formatBytes(Number(setting.defaultValue)) : String(setting.defaultValue)}</>}
          {" · "}{setting.activation}
        </div>
      </div>
      <div className="admin-setting-control">
        {isBool ? (
          <label className="admin-toggle">
            <input
              type="checkbox"
              checked={draft === "true"}
              disabled={!setting.editable || busy}
              onChange={(e) => setDraft(e.target.checked ? "true" : "false")}
            />
            <span>{draft === "true" ? "已开启" : "已关闭"}</span>
          </label>
        ) : (
          <label className="admin-number">
            <input
              className="text-input text-input-sm"
              type="number"
              inputMode="decimal"
              step={isBytes ? "0.1" : "1"}
              min={min}
              max={max}
              disabled={!setting.editable || busy}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
            <span>
              {isBytes
                ? `MB（范围 ${min}–${max}）`
                : setting.key === "versions.intervalMs"
                  ? `毫秒（范围 ${min}–${max}）`
                  : setting.key === "trash.retentionDays"
                    ? `天（范围 ${min}–${max}，0 表示不自动清理）`
                    : `个（范围 ${min}–${max}）`}
            </span>
          </label>
        )}
        <div className="admin-setting-actions">
          {setting.editable && (
            <button type="button" className="btn btn-primary btn-sm" disabled={!canSave || busy} onClick={() => void save()}>
              <Save size={14} /> {busy ? "保存中…" : "保存"}
            </button>
          )}
          {setting.editable && setting.source === "database" && (
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void reset()}>
              <RotateCcw size={14} /> 恢复默认
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default function Admin() {
  useDarkTheme(); // honor the workspace's persisted light/dark preference on this standalone route
  const navigate = useNavigate();
  const toast = useToast();
  const { user, refresh: refreshAuth } = useAuth();
  const [overview, setOverview] = React.useState<Overview | null>(null);
  const [members, setMembers] = React.useState<User[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [fatal, setFatal] = React.useState("");
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [confirmTarget, setConfirmTarget] = React.useState<User | null>(null);
  const [removing, setRemoving] = React.useState(false);
  const [newName, setNewName] = React.useState("");
  const [newEmail, setNewEmail] = React.useState("");
  const [newPassword, setNewPassword] = React.useState("");
  const [newRole, setNewRole] = React.useState<Role>("member");
  const [adding, setAdding] = React.useState(false);
  const [formError, setFormError] = React.useState("");

  const load = React.useCallback(
    async (manual = false) => {
      if (manual) setRefreshing(true);
      try {
        const [o, m] = await Promise.all([
          api<Overview>("/api/admin/overview"),
          api<{ members: User[] }>("/api/members"),
        ]);
        setOverview(o);
        setMembers(m.members);
        setFatal("");
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 403 || err.status === 404)) {
          setFatal(err.message || "管理后台不可用");
          void refreshAuth();
        } else {
          toast.error(errorMessage(err));
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [refreshAuth, toast],
  );

  React.useEffect(() => {
    void load();
  }, [load]);

  async function saveSetting(key: string, value: boolean | number): Promise<boolean> {
    try {
      const data = await api<{ setting: SettingView; settings: SettingView[] }>(`/api/admin/settings/${encodeURIComponent(key)}`, {
        method: "PUT",
        json: { value },
      });
      setOverview((o) => (o ? { ...o, settings: data.settings } : o));
      toast.success(`${data.setting.label}已保存 · ${data.setting.activation}`);
      void load();
      return true;
    } catch (err) {
      toast.error(errorMessage(err));
      return false;
    }
  }

  async function resetSetting(key: string): Promise<boolean> {
    try {
      const data = await api<{ setting: SettingView; settings: SettingView[] }>(`/api/admin/settings/${encodeURIComponent(key)}`, { method: "DELETE" });
      setOverview((o) => (o ? { ...o, settings: data.settings } : o));
      toast.success(`已恢复默认值 · ${data.setting.activation}`);
      void load();
      return true;
    } catch (err) {
      toast.error(errorMessage(err));
      return false;
    }
  }

  async function addMember(e: React.FormEvent) {
    e.preventDefault();
    if (adding) return;
    setFormError("");
    if (!newName.trim()) return setFormError("请填写用户名称");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail.trim())) return setFormError("请输入有效的邮箱地址");
    if (newPassword.length < 8) return setFormError("初始密码至少需要 8 位");
    setAdding(true);
    try {
      await api("/api/members", { method: "POST", json: { name: newName.trim(), email: newEmail.trim(), password: newPassword, role: newRole } });
      setNewName("");
      setNewEmail("");
      setNewPassword("");
      setNewRole("member");
      toast.success("账号已创建，可以把登录邮箱和初始密码告诉对方了");
      await load();
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setAdding(false);
    }
  }

  async function changeRole(member: User, next: Role) {
    if (next === member.role || busyId) return;
    setBusyId(member.id);
    try {
      await api(`/api/members/${member.id}`, { method: "PATCH", json: { role: next } });
      toast.success(`已将 ${member.name} 设为${next === "admin" ? "系统管理员" : "普通用户"}`);
      if (member.id === user?.id) await refreshAuth();
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
      await load();
    } finally {
      setBusyId(null);
    }
  }

  async function removeMember() {
    if (!confirmTarget || removing) return;
    setRemoving(true);
    try {
      await api(`/api/members/${confirmTarget.id}`, { method: "DELETE" });
      toast.success(`已移除用户 ${confirmTarget.name}，其个人文档与分享已一并清理`);
      setConfirmTarget(null);
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setRemoving(false);
    }
  }

  if (loading) {
    return (
      <div className="admin-page admin-center">
        <Spinner size={26} />
        <span>正在读取系统状态…</span>
      </div>
    );
  }
  if (fatal || !overview) {
    return (
      <div className="admin-page admin-center">
        <ShieldCheck size={30} />
        <strong>{fatal || "管理后台暂时不可用"}</strong>
        <button type="button" className="btn btn-secondary" onClick={() => navigate("/app")}>
          <ArrowLeft size={15} /> 返回我的文档
        </button>
      </div>
    );
  }

  const { app, storage, database, backups, settings, audit } = overview;
  const groups: { id: string; title: string; hint: string }[] = [
    { id: "storage", title: "上传与存储", hint: "存储驱动和 OSS 凭据由部署环境决定；这里只调整运行期业务上限。" },
    { id: "access", title: "连接器", hint: "控制外部 AI 连接器入口。" },
    { id: "content", title: "内容保留策略", hint: "回收站与历史版本的保留范围。" },
    { id: "diagnostics", title: "诊断", hint: "排障日志与采样开关。" },
  ];

  return (
    <div className="admin-page">
      <header className="admin-topbar">
        <div className="admin-topbar-left">
          <button type="button" className="admin-back" onClick={() => navigate("/app")} aria-label="返回我的文档">
            <ArrowLeft size={18} />
          </button>
          <Logo size={28} />
          <span className="admin-crumb">系统管理</span>
        </div>
        <div className="admin-topbar-right">
          <span className="admin-signed-in">
            {user?.name} · {user?.email}
          </span>
          <button type="button" className="btn btn-secondary btn-sm" disabled={refreshing} onClick={() => void load(true)}>
            <RefreshCw size={14} className={refreshing ? "spin" : ""} /> 刷新
          </button>
        </div>
      </header>

      <main className="admin-main">
        <section className="admin-hero">
          <div>
            <span className="admin-eyebrow">ADMIN CONSOLE · 仅系统管理员可见</span>
            <h1>运营概览</h1>
            <p>
              管理账号、查看运行状态与运行期配置。系统管理员仍然看不到、搜不到或修改不了任何人的私有文档；这里也不会显示任何密钥或凭据。
            </p>
          </div>
          <div className="admin-hero-badge">
            <span className={`admin-dot ${database.ok ? "ok" : "bad"}`} />
            Pageberth {app.version} · {database.ok ? "运行正常" : "数据库异常"}
          </div>
        </section>

        <section className="admin-stat-grid" aria-label="运行状态">
          <div className="admin-stat">
            <span className="admin-stat-icon"><Server size={17} /></span>
            <div>
              <span className="admin-stat-label">版本与运行时长</span>
              <strong>v{app.version}</strong>
              <small>{formatUptime(app.uptimeSeconds)} · Node {app.node} · {app.production ? "生产模式" : "开发模式"}</small>
            </div>
          </div>
          <div className="admin-stat">
            <span className="admin-stat-icon"><HardDrive size={17} /></span>
            <div>
              <span className="admin-stat-label">图片存储</span>
              <strong>{storage.driver === "oss" ? "阿里云 OSS 私有桶" : "本地数据卷"}</strong>
              <small>
                {storage.driver === "oss" && storage.oss
                  ? `${storage.oss.bucket} · ${storage.oss.region}`
                  : `${storage.localUploads.files} 个文件 · ${formatBytes(storage.localUploads.bytes)}`}
                {" · "}上传天花板 {formatBytes(storage.uploadCeilingBytes)}
              </small>
            </div>
          </div>
          <div className="admin-stat">
            <span className="admin-stat-icon"><Database size={17} /></span>
            <div>
              <span className="admin-stat-label">SQLite 数据库</span>
              <strong>{formatBytes(database.sizeBytes)}</strong>
              <small>
                {database.counts.users} 个账号（{database.counts.admins} 位管理员）· {database.counts.pages} 篇文档 · {database.counts.versions} 个历史版本 · {database.counts.assets} 张图片
              </small>
            </div>
          </div>
          <div className="admin-stat">
            <span className="admin-stat-icon"><ShieldCheck size={17} /></span>
            <div>
              <span className="admin-stat-label">自动备份</span>
              <strong>{backups.snapshots} 份快照</strong>
              <small>
                {backups.latest ? `最近 ${formatTime(backups.latest.createdAt)} · ${formatBytes(backups.latest.size)}` : "尚未生成自动快照"}
                {" · "}保留 {backups.keep} 份
              </small>
              <small>
                {storage.driver === "local"
                  ? backups.uploadsArchives > 0
                    ? `本地图片归档 ${backups.uploadsArchives} 份，与数据库快照配对`
                    : "下次备份起会同时生成本地图片归档"
                  : "图片在 OSS：对象存储不随 SQLite 快照回滚，请保留桶版本控制或另行备份"}
              </small>
            </div>
          </div>
        </section>

        <section className="admin-panel">
          <div className="admin-panel-head">
            <div>
              <h2><Settings2 size={18} /> 运行期配置</h2>
              <p>优先级：环境变量 &gt; 后台自定义 &gt; 代码默认值。带“环境变量锁定”的项目请修改部署配置后重启服务。</p>
            </div>
            <span className="admin-pill">{settings.filter((s) => s.source === "database").length} 项已自定义</span>
          </div>
          {groups.map((g) => {
            const rows = settings.filter((s) => s.group === g.id);
            if (!rows.length) return null;
            return (
              <div className="admin-group" key={g.id}>
                <div className="admin-group-title">
                  <h3>{g.title}</h3>
                  <span>{g.hint}</span>
                </div>
                {rows.map((s) => (
                  <SettingRow key={s.key} setting={s} onSave={saveSetting} onReset={resetSetting} />
                ))}
              </div>
            );
          })}
          <div className="admin-config-note">
            <b>部署期配置（只读）：</b>公开地址 <code>{app.publicOrigin}</code> · 存储驱动 <code>{storage.driver}</code> · 上传硬天花板{" "}
            <code>{formatBytes(storage.uploadCeilingBytes)}</code> · 内存 {formatBytes(app.rssBytes)}（堆 {formatBytes(app.heapUsedBytes)}）· 备份间隔{" "}
            <code>{backups.intervalSeconds}s</code> · 备份目录 <code>{backups.directory}</code>。运行期调高上传上限不能超过天花板；需要更高时同时调整{" "}
            <code>MAX_UPLOAD_BYTES</code> 和反向代理的请求体上限后重启。
          </div>
        </section>

        <section className="admin-panel">
          <div className="admin-panel-head">
            <div>
              <h2><Users size={18} /> 用户与账号</h2>
              <p>账号只能由系统管理员创建。移除账号会永久删除其个人文档、历史版本、模板、图片与公开链接。</p>
            </div>
            <span className="admin-pill">{members.length} 位用户</span>
          </div>
          <div className="admin-member-list">
            {members.map((m) => (
              <div className="admin-member-row" key={m.id}>
                <div className="admin-member-info">
                  <strong>{m.name}{m.id === user?.id ? "（你）" : ""}</strong>
                  <span>{m.email}</span>
                </div>
                <RoleBadge role={m.role} />
                <select
                  className="text-input text-input-sm admin-role-select"
                  value={m.role}
                  disabled={busyId === m.id}
                  aria-label={`${m.name} 的账号类型`}
                  onChange={(e) => void changeRole(m, e.target.value as Role)}
                >
                  <option value="member">普通用户</option>
                  <option value="admin">系统管理员</option>
                </select>
                <button
                  type="button"
                  className="icon-btn ghost danger-icon"
                  title={m.id === user?.id ? "不能移除当前登录账号" : "移除用户"}
                  aria-label="移除用户"
                  disabled={m.id === user?.id || busyId === m.id}
                  onClick={() => setConfirmTarget(m)}
                >
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
          </div>
          <form className="admin-add-form" onSubmit={addMember} noValidate>
            <div className="admin-add-head">
              <UserPlus size={16} />
              <strong>添加新用户</strong>
              <span>设置登录邮箱与初始密码，对方登录后可自行修改密码。</span>
            </div>
            {formError && <div className="form-error" role="alert">{formError}</div>}
            <div className="admin-add-grid">
              <label className="field">
                <span className="field-label">显示名称</span>
                <input className="text-input text-input-sm" placeholder="例如：小林" maxLength={40} value={newName} onChange={(e) => setNewName(e.target.value)} />
              </label>
              <label className="field">
                <span className="field-label">邮箱</span>
                <input className="text-input text-input-sm" type="email" autoComplete="off" placeholder="name@example.com" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} />
              </label>
              <label className="field">
                <span className="field-label">初始密码</span>
                <input className="text-input text-input-sm" type="password" autoComplete="new-password" placeholder="至少 8 位" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
              </label>
              <label className="field">
                <span className="field-label">账号类型</span>
                <select className="text-input text-input-sm admin-role-select" value={newRole} onChange={(e) => setNewRole(e.target.value as Role)}>
                  <option value="member">普通用户 · 个人文档空间</option>
                  <option value="admin">系统管理员 · 仅管理账号与系统</option>
                </select>
              </label>
            </div>
            <div className="admin-add-actions">
              <button type="submit" className="btn btn-primary btn-sm" disabled={adding}>
                <UserPlus size={15} /> {adding ? "正在添加…" : "添加用户"}
              </button>
            </div>
          </form>
        </section>

        <section className="admin-panel">
          <div className="admin-panel-head">
            <div>
              <h2><ShieldCheck size={18} /> 管理操作记录</h2>
              <p>最近 20 条管理员配置变更与账号操作，仅记录操作者、动作与对象，不记录密码或密钥。</p>
            </div>
          </div>
          {audit.length === 0 ? (
            <div className="admin-empty">还没有管理操作记录。</div>
          ) : (
            <div className="admin-audit-list">
              {audit.map((a) => (
                <div className="admin-audit-row" key={a.id}>
                  <time>{formatTime(a.createdAt)}</time>
                  <span className="admin-audit-actor">{a.actorEmail}</span>
                  <span className="admin-audit-action">{ACTION_LABEL[a.action] || a.action}</span>
                  <span className="admin-audit-detail">{a.detail}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>

      <ConfirmDialog
        open={Boolean(confirmTarget)}
        title="移除这位用户？"
        message={
          <>
            移除 <strong>{confirmTarget?.name}</strong> 后，对方会立即退出登录；其账号下的
            <strong>全部个人文档、历史版本、个人模板、图片和公开只读链接会一并永久删除</strong>，之后无法恢复。
          </>
        }
        confirmLabel="移除用户"
        danger
        busy={removing}
        onCancel={() => setConfirmTarget(null)}
        onConfirm={() => void removeMember()}
      />
    </div>
  );
}
