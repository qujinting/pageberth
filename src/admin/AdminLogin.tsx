import * as React from "react";
import { Link } from "react-router-dom";
import { ArrowRight, CircleAlert, Eye, EyeOff, FolderKanban, Lock, Mail, ShieldCheck, SlidersHorizontal, Users } from "lucide-react";
import { api, errorMessage } from "../api";
import { useBranding } from "../branding";
import { Logo } from "../components/ui";
import type { AdminSession, AdminUser } from "./types";

export function AdminLogin({ session, onLoggedIn }: { session: AdminSession; onLoggedIn: (user: AdminUser) => void }) {
  const { brand } = useBranding();
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [show, setShow] = React.useState(false);
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const emailRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    emailRef.current?.focus();
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError("");
    if (!email.trim() || !password) {
      setError("请填写管理员邮箱和密码");
      return;
    }
    setBusy(true);
    try {
      const data = await api<{ user: AdminUser }>("/api/admin/login", {
        method: "POST",
        json: { email: email.trim(), password },
      });
      onLoggedIn(data.user);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ops-login-page">
      <div className="ops-login-art">
        <div className="ops-login-brand">
          <Logo size={34} />
          <span className="ops-badge">管理后台</span>
        </div>
        <div className="ops-login-copy">
          <span className="ops-eyebrow">{brand.nameEn.toUpperCase()} ADMINISTRATION</span>
          <h1>把系统管理，从文档空间里独立出来。</h1>
          <div className="ops-login-features">
            <div><span><Users size={17} /></span><div><strong>用户管理</strong></div></div>
            <div><span><FolderKanban size={17} /></span><div><strong>项目管理</strong></div></div>
            <div><span><SlidersHorizontal size={17} /></span><div><strong>系统设置与审计</strong></div></div>
          </div>
        </div>
        <div className="ops-login-foot"><ShieldCheck size={15} /> 仅系统管理员账号可进入</div>
      </div>

      <div className="ops-login-panel">
        <form className="ops-login-card" onSubmit={submit} noValidate>
          <div className="ops-login-mobile-brand"><Logo size={30} /><span className="ops-badge">管理后台</span></div>
          <span className="ops-login-eyebrow">管理员登录</span>
          <h2>登录管理后台</h2>

          {session.needsSetup && (
            <div className="ops-notice">
              系统还没有初始化管理员账号。<Link to="/setup">前往初始化</Link>
            </div>
          )}

          {error && (
            <div className="form-error" role="alert">
              <CircleAlert size={16} />
              <span>{error}</span>
            </div>
          )}
          <label className="field">
            <span className="field-label">管理员邮箱</span>
            <div className="input-wrap">
              <Mail size={17} className="input-icon" />
              <input
                ref={emailRef}
                className="text-input has-icon"
                type="email"
                autoComplete="username"
                placeholder="admin@example.com"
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
                placeholder="输入管理员密码"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <button type="button" className="input-suffix" onClick={() => setShow((v) => !v)} aria-label={show ? "隐藏密码" : "显示密码"}>
                {show ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </label>
          <button type="submit" className="btn btn-primary btn-block btn-lg ops-login-submit" disabled={busy}>
            {busy ? "正在验证…" : "进入管理后台"} {!busy && <ArrowRight size={17} />}
          </button>
          <div className="ops-login-links">
            <Link to="/">← 返回站点首页</Link>
            <Link to="/app">用户文档空间</Link>
          </div>
        </form>
      </div>
    </div>
  );
}
