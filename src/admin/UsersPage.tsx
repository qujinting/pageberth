import * as React from "react";
import { CirclePlus, RefreshCw, Trash2, UserPlus, X } from "lucide-react";
import { ApiError, api, errorMessage } from "../api";
import { Select, type SelectOption } from "../components/Select";
import { ConfirmDialog, Spinner } from "../components/ui";
import { useToast } from "../toast";
import { initialOf } from "../utils";
import { formatTime, type AdminRole, type AdminUser } from "./types";

const ROLE_OPTIONS: readonly SelectOption<AdminRole>[] = [
  { value: "member", label: "普通用户" },
  { value: "admin", label: "系统管理员" },
];

export function UsersPage({ onAuthLost, currentAdminId }: { onAuthLost: () => void; currentAdminId: string }) {
  const toast = useToast();
  const [members, setMembers] = React.useState<AdminUser[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [error, setError] = React.useState("");
  const [showCreate, setShowCreate] = React.useState(false);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [confirmTarget, setConfirmTarget] = React.useState<AdminUser | null>(null);
  const [removing, setRemoving] = React.useState(false);
  const [newName, setNewName] = React.useState("");
  const [newEmail, setNewEmail] = React.useState("");
  const [newPassword, setNewPassword] = React.useState("");
  const [newRole, setNewRole] = React.useState<AdminRole>("member");
  const [adding, setAdding] = React.useState(false);
  const [formError, setFormError] = React.useState("");

  const load = React.useCallback(
    async (refresh = false) => {
      if (refresh) setRefreshing(true);
      try {
        const data = await api<{ members: AdminUser[] }>("/api/admin/users");
        setMembers(data.members);
        setError("");
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) onAuthLost();
        else setError(errorMessage(err));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [onAuthLost],
  );

  React.useEffect(() => {
    void load();
  }, [load]);

  async function addMember(e: React.FormEvent) {
    e.preventDefault();
    if (adding) return;
    setFormError("");
    if (!newName.trim()) return setFormError("请填写用户名称");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail.trim())) return setFormError("请输入有效的邮箱地址");
    if (newPassword.length < 8) return setFormError("初始密码至少需要 8 位");
    setAdding(true);
    try {
      await api("/api/admin/users", {
        method: "POST",
        json: { name: newName.trim(), email: newEmail.trim(), password: newPassword, role: newRole },
      });
      setNewName("");
      setNewEmail("");
      setNewPassword("");
      setNewRole("member");
      setShowCreate(false);
      toast.success("账号已创建，请把登录邮箱和初始密码告知对方");
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onAuthLost();
      setFormError(errorMessage(err));
    } finally {
      setAdding(false);
    }
  }

  async function changeRole(member: AdminUser, next: AdminRole) {
    if (next === member.role || busyId) return;
    setBusyId(member.id);
    try {
      await api(`/api/admin/users/${member.id}`, { method: "PATCH", json: { role: next } });
      toast.success(`已将 ${member.name} 设为${next === "admin" ? "系统管理员" : "普通用户"}`);
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onAuthLost();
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
      await api(`/api/admin/users/${confirmTarget.id}`, { method: "DELETE" });
      toast.success(`已移除用户 ${confirmTarget.name}，其个人文档与分享已一并清理`);
      setConfirmTarget(null);
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onAuthLost();
      toast.error(errorMessage(err));
    } finally {
      setRemoving(false);
    }
  }

  if (loading) return <div className="ops-loading"><Spinner size={24} /> 正在读取用户列表…</div>;

  return (
    <div className="ops-page">
      {error && <div className="ops-inline-error">{error}</div>}
      <section className="ops-card ops-table-card">
        <div className="ops-card-head ops-toolbar">
          <div><h3>全部用户 <span className="ops-count">{members.length}</span></h3></div>
          <div className="ops-toolbar-actions">
            <button type="button" className="btn btn-secondary ops-btn" onClick={() => void load(true)} disabled={refreshing}><RefreshCw size={15} className={refreshing ? "spin" : ""} />刷新</button>
            <button type="button" className="btn btn-primary ops-btn" onClick={() => setShowCreate((v) => !v)}><CirclePlus size={15} />新建用户</button>
          </div>
        </div>

        {showCreate && (
          <form className="ops-create-panel" onSubmit={addMember} noValidate>
            <div className="ops-create-title"><span><UserPlus size={16} /></span><div><strong>创建新用户</strong></div><button type="button" className="ops-icon-btn" onClick={() => setShowCreate(false)} aria-label="关闭"><X size={16} /></button></div>
            <div className="ops-form-grid">
              <label className="field"><span className="field-label">显示名称</span><input className="text-input" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="例如：林晓" /></label>
              <label className="field"><span className="field-label">邮箱</span><input className="text-input" type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="name@example.com" /></label>
              <label className="field"><span className="field-label">初始密码</span><input className="text-input" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="至少 8 位" /></label>
              <div className="field"><span className="field-label">账号角色</span><Select value={newRole} options={ROLE_OPTIONS} onChange={setNewRole} ariaLabel="账号角色" className="sd-select-full" /></div>
            </div>
            {formError && <div className="form-error" role="alert">{formError}</div>}
            <div className="ops-create-actions"><button type="button" className="btn btn-secondary" onClick={() => setShowCreate(false)}>取消</button><button type="submit" className="btn btn-primary" disabled={adding}>{adding ? "正在创建…" : "创建用户"}</button></div>
          </form>
        )}

        <div className="ops-table-wrap">
          <table className="ops-table">
            <thead><tr><th>用户</th><th>角色</th><th>创建时间</th><th className="ops-col-action">操作</th></tr></thead>
            <tbody>
              {members.map((m) => {
                const self = m.id === currentAdminId;
                return (
                  <tr key={m.id}>
                    <td><div className="ops-user-cell"><span className={`ops-user-avatar role-${m.role}`} aria-hidden="true">{initialOf(m.name)}</span><div><div className="ops-user-name-line"><strong>{m.name}</strong>{self && <span className="ops-self-tag">当前账号</span>}</div><span>{m.email}</span></div></div></td>
                    <td><div className="ops-role-cell"><Select value={m.role} options={ROLE_OPTIONS} onChange={(next) => void changeRole(m, next)} disabled={busyId === m.id || self} ariaLabel={`修改 ${m.name} 的角色`} className="ops-role-select" /></div></td>
                    <td className="ops-muted">{formatTime(m.createdAt)}</td>
                    <td className="ops-col-action"><button type="button" className="ops-icon-btn danger" title={self ? "不能移除当前登录账号" : "移除账号"} aria-label={`移除 ${m.name}`} disabled={self || busyId === m.id} onClick={() => setConfirmTarget(m)}><Trash2 size={16} /></button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <ConfirmDialog
        open={Boolean(confirmTarget)}
        title="移除这个用户？"
        message={confirmTarget ? <>将永久删除 <strong>{confirmTarget.name}（{confirmTarget.email}）</strong> 及其全部个人文档、版本、模板、图片与公开分享。此操作不可恢复。</> : ""}
        confirmLabel="永久移除"
        danger
        busy={removing}
        onCancel={() => setConfirmTarget(null)}
        onConfirm={() => void removeMember()}
      />
    </div>
  );
}
