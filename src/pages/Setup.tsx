import * as React from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { ArrowRight, CircleAlert, Eye, EyeOff, Lock, Mail, UserRound } from "lucide-react";
import { api, errorMessage } from "../api";
import { useAuth } from "../auth";
import { AuthShell } from "../components/AuthShell";
import { FullScreenLoader } from "../components/ui";
import type { User } from "../types";

export default function Setup() {
  const { loading, needsSetup, user, setUser, refresh } = useAuth();
  const navigate = useNavigate();
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [show, setShow] = React.useState(false);
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const nameRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (needsSetup) nameRef.current?.focus();
  }, [needsSetup]);

  if (loading) return <FullScreenLoader />;
  // While the setup request is in flight, refresh() may flip needsSetup/user
  // before our own navigate() runs — don't redirect away mid-submit.
  if (!busy && !needsSetup) return <Navigate to={user ? "/app" : "/login"} replace />;
  if (!busy && user) return <Navigate to="/app" replace />;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError("");
    if (!name.trim()) return setError("请填写显示名称");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setError("请输入有效的邮箱地址");
    if (password.length < 8) return setError("密码至少需要 8 位");
    if (password !== confirm) return setError("两次输入的密码不一致");
    setBusy(true);
    let success = false;
    try {
      const data = await api<{ user: User; pageId: string }>("/api/auth/setup", {
        method: "POST",
        json: { name: name.trim(), email: email.trim(), password },
      });
      setUser(data.user);
      await refresh();
      success = true;
      // busy stays true on success so the redirect guards below can't race our navigate().
      navigate(`/app/pages/${data.pageId}`, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      void refresh();
    } finally {
      if (!success) setBusy(false);
    }
  }

  return (
    <AuthShell>
      <div className="auth-form-wrap">
        <div className="auth-mobile-brand">
          <Link to="/">
            <span className="brand">
              <span className="brand-word">
                Super<span className="brand-word-accent">Doc</span>
              </span>
            </span>
          </Link>
        </div>
        <span className="auth-eyebrow">首次使用 · 只需一分钟</span>
        <h1 className="auth-title">创建你的文档空间</h1>
        <p className="auth-sub">这个账号将成为系统管理员，之后可以添加普通用户；文档始终只对创建者本人可见。</p>

        <form className="auth-form" onSubmit={onSubmit} noValidate>
          {error && (
            <div className="form-error" role="alert">
              <CircleAlert size={16} />
              <span>{error}</span>
            </div>
          )}
          <label className="field">
            <span className="field-label">显示名称</span>
            <div className="input-wrap">
              <UserRound size={17} className="input-icon" />
              <input
                ref={nameRef}
                className="text-input has-icon"
                type="text"
                autoComplete="name"
                placeholder="大家怎么称呼你"
                maxLength={40}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
          </label>
          <label className="field">
            <span className="field-label">管理员邮箱</span>
            <div className="input-wrap">
              <Mail size={17} className="input-icon" />
              <input
                className="text-input has-icon"
                type="email"
                autoComplete="username"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
          </label>
          <label className="field">
            <span className="field-label">设置密码</span>
            <div className="input-wrap">
              <Lock size={17} className="input-icon" />
              <input
                className="text-input has-icon has-suffix"
                type={show ? "text" : "password"}
                autoComplete="new-password"
                placeholder="至少 8 位"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <button type="button" className="input-suffix" onClick={() => setShow((v) => !v)} aria-label={show ? "隐藏密码" : "显示密码"}>
                {show ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </label>
          <label className="field">
            <span className="field-label">确认密码</span>
            <div className="input-wrap">
              <Lock size={17} className="input-icon" />
              <input
                className="text-input has-icon"
                type={show ? "text" : "password"}
                autoComplete="new-password"
                placeholder="再输入一次密码"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
              />
            </div>
          </label>
          <button type="submit" className="btn btn-primary btn-block btn-lg auth-submit" disabled={busy}>
            {busy ? "正在创建…" : "创建文档空间"} {!busy && <ArrowRight size={17} />}
          </button>
        </form>
        <p className="auth-note">对外注册暂未开放，账号由管理员添加。每位用户登录后只看到自己创建的文档；未登录访客只能通过公开只读链接查看单个页面。</p>
        <Link to="/" className="auth-back">
          ← 返回首页
        </Link>
      </div>
    </AuthShell>
  );
}
