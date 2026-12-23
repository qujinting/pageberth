import * as React from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { ArrowRight, CircleAlert, Eye, EyeOff, Lock, Mail } from "lucide-react";
import { api, errorMessage } from "../api";
import { useAuth } from "../auth";
import { AuthShell } from "../components/AuthShell";
import { FullScreenLoader, Logo } from "../components/ui";
import type { User } from "../types";

export default function Login() {
  const { loading, needsSetup, user, features, setUser, refresh } = useAuth();
  const navigate = useNavigate();
  const location = useLocation() as { state?: { from?: string } };
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [show, setShow] = React.useState(false);
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const emailRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    emailRef.current?.focus();
  }, [loading]);

  if (loading) return <FullScreenLoader />;
  if (needsSetup) return <Navigate to="/setup" replace />;
  if (user) return <Navigate to={location.state?.from || "/app"} replace />;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError("");
    if (!email.trim() || !password) {
      setError("请填写邮箱和密码");
      return;
    }
    setBusy(true);
    try {
      const data = await api<{ user: User }>("/api/auth/login", { method: "POST", json: { email: email.trim(), password } });
      setUser(data.user);
      // Refresh feature flags (admin console availability) together with the signed-in user.
      await refresh();
      navigate(location.state?.from || "/app", { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      void refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell>
      <div className="auth-form-wrap">
        <div className="auth-mobile-brand">
          <Link to="/">
            <Logo size={30} />
          </Link>
        </div>
        <span className="auth-eyebrow">欢迎回来</span>
        <h1 className="auth-title">登录你的文档空间</h1>
        <p className="auth-sub">继续写下只属于你的那一页。</p>

        <form className="auth-form" onSubmit={onSubmit} noValidate>
          {error && (
            <div className="form-error" role="alert">
              <CircleAlert size={16} />
              <span>{error}</span>
            </div>
          )}
          <label className="field">
            <span className="field-label">邮箱</span>
            <div className="input-wrap">
              <Mail size={17} className="input-icon" />
              <input
                ref={emailRef}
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
            <span className="field-label">密码</span>
            <div className="input-wrap">
              <Lock size={17} className="input-icon" />
              <input
                className="text-input has-icon has-suffix"
                type={show ? "text" : "password"}
                autoComplete="current-password"
                placeholder="输入密码"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <button type="button" className="input-suffix" onClick={() => setShow((v) => !v)} aria-label={show ? "隐藏密码" : "显示密码"}>
                {show ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </label>
          <button type="submit" className="btn btn-primary btn-block btn-lg auth-submit" disabled={busy}>
            {busy ? "正在登录…" : "登录"} {!busy && <ArrowRight size={17} />}
          </button>
        </form>
        {features.registration ? (
          <p className="auth-switch">
            还没有账号？<Link to="/register">用邮箱验证码注册</Link>
          </p>
        ) : (
          <p className="auth-note">当前未开放自助注册，账号由管理员创建；登录后可在侧边栏修改密码。</p>
        )}
        <Link to="/" className="auth-back">
          ← 返回首页
        </Link>
      </div>
    </AuthShell>
  );
}
