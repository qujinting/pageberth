import * as React from "react";
import { CircleAlert, KeyRound } from "lucide-react";
import { api, errorMessage } from "../api";
import { useToast } from "../toast";
import { Modal } from "./ui";

export function PasswordModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const [currentPassword, setCurrentPassword] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setCurrentPassword("");
    setPassword("");
    setConfirm("");
    setError("");
    setBusy(false);
  }, [open]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError("");
    if (!currentPassword) return setError("请输入当前密码");
    if (password.length < 8) return setError("新密码至少需要 8 位");
    if (password !== confirm) return setError("两次输入的新密码不一致");
    setBusy(true);
    try {
      await api("/api/auth/me", { method: "PATCH", json: { currentPassword, password } });
      toast.success("密码已修改，其他设备上的登录已退出");
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="修改密码" subtitle="密码只由账号本人管理，系统管理员不能代设或重置。" width={440}>
      <form className="auth-form" onSubmit={submit} noValidate>
        {error && (
          <div className="form-error" role="alert">
            <CircleAlert size={16} />
            <span>{error}</span>
          </div>
        )}
        <label className="field">
          <span className="field-label">当前密码</span>
          <input
            className="text-input"
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
          />
        </label>
        <label className="field">
          <span className="field-label">新密码</span>
          <input
            className="text-input"
            type="password"
            autoComplete="new-password"
            placeholder="至少 8 位"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <label className="field">
          <span className="field-label">确认新密码</span>
          <input
            className="text-input"
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
        </label>
        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            <KeyRound size={15} /> {busy ? "保存中…" : "确认修改"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
