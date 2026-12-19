import * as React from "react";
import { CircleAlert, Trash2, UserPlus } from "lucide-react";
import { api, errorMessage } from "../api";
import { useAuth } from "../auth";
import { useToast } from "../toast";
import type { Role, User } from "../types";
import { colorFor, ROLE_LABEL } from "../utils";
import { useWorkspace } from "../workspace-context";
import { Avatar, ConfirmDialog, Modal, RoleBadge, Spinner } from "./ui";
import { Select, type SelectOption } from "./Select";

const ROLE_OPTIONS: SelectOption<Role>[] = [
  { value: "admin", label: "系统管理员" },
  { value: "member", label: "普通用户" },
];

const ADD_ROLE_OPTIONS: SelectOption<Role>[] = [
  { value: "member", label: "普通用户 · 个人文档空间" },
  { value: "admin", label: "系统管理员 · 仅管理账号与系统" },
];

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
  const [role, setRole] = React.useState<Role>("member");
  const [adding, setAdding] = React.useState(false);
  const [formError, setFormError] = React.useState("");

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
    void load();
  }, [open, load]);

  async function addMember(e: React.FormEvent) {
    e.preventDefault();
    if (adding) return;
    setFormError("");
    if (!name.trim()) return setFormError("请填写用户名称");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setFormError("请输入有效的邮箱地址");
    if (password.length < 8) return setFormError("初始密码至少需要 8 位");
    setAdding(true);
    try {
      await api("/api/members", { method: "POST", json: { name: name.trim(), email: email.trim(), password, role } });
      setName("");
      setEmail("");
      setPassword("");
      setRole("member");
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
      toast.success(`已移除用户 ${confirmTarget.name}，其个人文档与分享已一并清理`);
      setConfirmTarget(null);
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setRemoving(false);
    }
  }

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title="用户管理"
        subtitle="系统管理员只管理账号和系统状态，不查看或修改任何人的文档。每位用户登录后只看到自己创建的文档。"
        width={680}
      >
        {loading && members.length === 0 ? (
          <div className="modal-loading">
            <Spinner /> <span>正在加载用户…</span>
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
                      <Select
                        className="sd-select-role"
                        value={m.role}
                        options={ROLE_OPTIONS}
                        disabled={busyId === m.id}
                        ariaLabel={`${m.name} 的账号类型`}
                        onChange={(next) => void changeRole(m, next)}
                      />
                      {!isSelf && (
                        <button
                          type="button"
                          className="icon-btn ghost danger-icon"
                          title="移除用户"
                          aria-label="移除用户"
                          onClick={() => setConfirmTarget(m)}
                        >
                          <Trash2 size={16} />
                        </button>
                      )}
                    </div>
                  </div>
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
              <h3>添加新用户</h3>
              <p>对外注册暂未开放。你设置登录邮箱和初始密码后，对方登录即可管理自己的个人文档。</p>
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
                <span className="field-label">账号类型</span>
                <Select
                  className="sd-select-full"
                  value={role}
                  options={ADD_ROLE_OPTIONS}
                  ariaLabel="账号类型"
                  onChange={setRole}
                />
              </label>
            </div>
            <div className="member-add-foot">
              <button type="submit" className="btn btn-primary" disabled={adding}>
                <UserPlus size={16} /> {adding ? "正在添加…" : "添加用户"}
              </button>
            </div>
          </form>
        </div>
      </Modal>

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
    </>
  );
}
