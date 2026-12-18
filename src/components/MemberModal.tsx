import * as React from "react";
import { CircleAlert, KeyRound, Trash2, UserPlus } from "lucide-react";
import { api, errorMessage } from "../api";
import { useAuth } from "../auth";
import { useToast } from "../toast";
import type { Role, User } from "../types";
import { colorFor, ROLE_LABEL } from "../utils";
import { useWorkspace } from "../workspace-context";
import { Avatar, ConfirmDialog, Modal, RoleBadge, Spinner } from "./ui";

const ROLE_HINT: Record<Role, string> = {
  owner: "管理成员、分享和全部页面",
  editor: "可以新建、编辑、排序和删除页面",
  viewer: "只能阅读工作区里的页面",
};

export function MemberModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ws = useWorkspace();
  const { refresh: refreshAuth } = useAuth();
  const toast = useToast();
  const [members, setMembers] = React.useState<User[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [confirmTarget, setConfirmTarget] = React.useState<User | null>(null);
  const [removing, setRemoving] = React.useState(false);

  // add form
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [role, setRole] = React.useState<Role>("editor");
  const [adding, setAdding] = React.useState(false);
  const [formError, setFormError] = React.useState("");

  // reset password inline panel
  const [resetFor, setResetFor] = React.useState<string | null>(null);
  const [resetPwd, setResetPwd] = React.useState("");
  const [resetting, setResetting] = React.useState(false);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const data = await api<{ members: User[] }>("/api/members");
      setMembers(data.members);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [toast]);

  React.useEffect(() => {
    if (!open) return;
    setFormError("");
    setResetFor(null);
    void load();
  }, [open, load]);

  async function addMember(e: React.FormEvent) {
    e.preventDefault();
    if (adding) return;
    setFormError("");
    if (!name.trim()) return setFormError("请填写成员名称");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setFormError("请输入有效的邮箱地址");
    if (password.length < 8) return setFormError("初始密码至少需要 8 位");
    setAdding(true);
    try {
      await api("/api/members", { method: "POST", json: { name: name.trim(), email: email.trim(), password, role } });
      setName("");
      setEmail("");
      setPassword("");
      setRole("editor");
      toast.success("成员已添加，可以把账号和初始密码告诉对方了");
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
      toast.success(`已将 ${member.name} 设为${ROLE_LABEL[next]}`);
      if (member.id === ws.user.id) await refreshAuth();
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
      toast.success(`已移除成员 ${confirmTarget.name}`);
      setConfirmTarget(null);
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setRemoving(false);
    }
  }

  async function resetPassword(member: User) {
    if (resetting) return;
    if (resetPwd.length < 8) {
      toast.error("新密码至少需要 8 位");
      return;
    }
    setResetting(true);
    try {
      await api(`/api/members/${member.id}`, { method: "PATCH", json: { password: resetPwd } });
      toast.success(`已重置 ${member.name} 的密码，对方需要用新密码重新登录`);
      setResetFor(null);
      setResetPwd("");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setResetting(false);
    }
  }

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title="成员管理"
        subtitle="邀请伙伴加入工作区，并为每个人设置合适的权限。"
        width={680}
      >
        {loading && members.length === 0 ? (
          <div className="modal-loading">
            <Spinner /> <span>正在加载成员…</span>
          </div>
        ) : (
          <div className="member-list">
            {members.map((m) => {
              const isSelf = m.id === ws.user.id;
              return (
                <div key={m.id} className="member-block">
                  <div className="member-row">
                    <Avatar name={m.name} color={colorFor(m.id)} size={36} />
                    <div className="member-info">
                      <div className="member-name-line">
                        <strong>{m.name}</strong>
                        {isSelf && <span className="you-tag">你</span>}
                        <RoleBadge role={m.role} />
                      </div>
                      <span className="member-email">{m.email}</span>
                    </div>
                    <div className="member-actions">
                      <select
                        className="select-input role-select"
                        value={m.role}
                        disabled={busyId === m.id}
                        aria-label={`${m.name} 的角色`}
                        onChange={(e) => void changeRole(m, e.target.value as Role)}
                      >
                        <option value="owner">管理员</option>
                        <option value="editor">编辑者</option>
                        <option value="viewer">只读成员</option>
                      </select>
                      {!isSelf && (
                        <>
                          <button
                            type="button"
                            className="icon-btn ghost"
                            title="重置密码"
                            aria-label="重置密码"
                            onClick={() => {
                              setResetFor(resetFor === m.id ? null : m.id);
                              setResetPwd("");
                            }}
                          >
                            <KeyRound size={16} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn ghost danger-icon"
                            title="移除成员"
                            aria-label="移除成员"
                            onClick={() => setConfirmTarget(m)}
                          >
                            <Trash2 size={16} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                  {isSelf && <div className="member-self-hint">角色说明：{ROLE_HINT[m.role]}</div>}
                  {resetFor === m.id && (
                    <div className="reset-row">
                      <input
                        className="text-input text-input-sm"
                        type="password"
                        autoComplete="new-password"
                        placeholder="输入新密码（至少 8 位）"
                        value={resetPwd}
                        onChange={(e) => setResetPwd(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") void resetPassword(m);
                        }}
                      />
                      <button type="button" className="btn btn-primary btn-sm" disabled={resetting} onClick={() => void resetPassword(m)}>
                        {resetting ? "保存中…" : "确认重置"}
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setResetFor(null)}>
                        取消
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <div className="member-add">
          <div className="member-add-head">
            <span className="member-add-icon">
              <UserPlus size={17} />
            </span>
            <div>
              <h3>添加新成员</h3>
              <p>对方使用你设置的邮箱和初始密码登录，加入后可自行修改密码。</p>
            </div>
          </div>
          <form className="member-add-form" onSubmit={addMember} noValidate>
            {formError && (
              <div className="form-error" role="alert">
                <CircleAlert size={15} />
                <span>{formError}</span>
              </div>
            )}
            <div className="form-grid-2">
              <label className="field">
                <span className="field-label">显示名称</span>
                <input
                  className="text-input text-input-sm"
                  placeholder="例如：小林"
                  maxLength={40}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label className="field">
                <span className="field-label">邮箱</span>
                <input
                  className="text-input text-input-sm"
                  type="email"
                  autoComplete="off"
                  placeholder="name@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
              <label className="field">
                <span className="field-label">初始密码</span>
                <input
                  className="text-input text-input-sm"
                  type="password"
                  autoComplete="new-password"
                  placeholder="至少 8 位"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
              <label className="field">
                <span className="field-label">角色</span>
                <select className="select-input select-input-sm" value={role} onChange={(e) => setRole(e.target.value as Role)}>
                  <option value="editor">编辑者 · 可编辑所有页面</option>
                  <option value="viewer">只读成员 · 仅可阅读</option>
                  <option value="owner">管理员 · 可管理成员与分享</option>
                </select>
              </label>
            </div>
            <div className="member-add-foot">
              <span className="member-add-hint">{ROLE_HINT[role]}</span>
              <button type="submit" className="btn btn-primary" disabled={adding}>
                <UserPlus size={16} /> {adding ? "正在添加…" : "添加成员"}
              </button>
            </div>
          </form>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmTarget)}
        title="移除这位成员？"
        message={
          <>
            移除 <strong>{confirmTarget?.name}</strong> 后，对方会立即退出登录，并失去工作区的全部访问权限。已创建的页面会保留。
          </>
        }
        confirmLabel="移除成员"
        danger
        busy={removing}
        onCancel={() => setConfirmTarget(null)}
        onConfirm={() => void removeMember()}
      />
    </>
  );
}
