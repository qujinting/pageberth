import * as React from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import {
  ArrowRight,
  CircleAlert,
  CircleCheck,
  Eye,
  EyeOff,
  Lock,
  Mail,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { api, errorMessage } from "../api";
import { useAuth } from "../auth";
import { AuthShell } from "../components/AuthShell";
import { FullScreenLoader, Logo } from "../components/ui";
import type { User } from "../types";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function Register() {
  const { loading, needsSetup, user, features, setUser, refresh } = useAuth();
  const navigate = useNavigate();
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [code, setCode] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [show, setShow] = React.useState(false);
  const [error, setError] = React.useState("");
  const [notice, setNotice] = React.useState<{ email: string; text: string } | null>(null);
  const [sentTo, setSentTo] = React.useState("");
  const [cooldown, setCooldown] = React.useState(0);
  const [sendingCode, setSendingCode] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const nameRef = React.useRef<HTMLInputElement>(null);
  const emailRef = React.useRef<HTMLInputElement>(null);
  const codeRef = React.useRef<HTMLInputElement>(null);

  const normalizedEmail = email.trim().toLowerCase();
  const activeCooldown = sentTo === normalizedEmail ? cooldown : 0;
  const visibleNotice = notice && notice.email === normalizedEmail ? notice.text : "";

  React.useEffect(() => {
    if (loading) return;
    if (needsSetup) nameRef.current?.focus();
  }, [loading, needsSetup]);

  React.useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown((seconds) => Math.max(0, seconds - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  if (loading) return <FullScreenLoader />;
  if (needsSetup) return <Navigate to="/setup" replace />;
  // Once registration succeeds keep busy=true so the auth redirect cannot race the welcome-page navigation.
  if (!busy && user) return <Navigate to="/app" replace />;

  if (!features.registration) {
    return (
      <AuthShell>
        <div className="auth-form-wrap">
          <div className="auth-mobile-brand">
            <Link to="/">
              <Logo size={30} />
            </Link>
          </div>
          <span className="auth-eyebrow">自助注册</span>
          <h1 className="auth-title">公开注册暂未开放</h1>
          <p className="auth-sub">当前实例尚未开启邮箱验证码注册。已有账号可直接登录；如需新账号，请联系站点管理员。</p>
          <div className="auth-form">
            <Link to="/login" className="btn btn-primary btn-block btn-lg auth-submit">
              返回登录 <ArrowRight size={17} />
            </Link>
          </div>
          <Link to="/" className="auth-back">
            ← 返回首页
          </Link>
        </div>
      </AuthShell>
    );
  }

  function onEmailChange(value: string) {
    setEmail(value);
    setCode("");
    if (notice) setNotice(null);
  }

  async function onSendCode() {
    if (sendingCode || busy || activeCooldown > 0) return;
    setError("");
    setNotice(null);
    const target = normalizedEmail;
    if (!EMAIL_RE.test(target)) {
      setError("请先填写有效的邮箱地址");
      emailRef.current?.focus();
      return;
    }
    setSendingCode(true);
    try {
      const data = await api<{ ok: true; expiresInSeconds: number; resendAfterSeconds: number }>("/api/auth/register/code", {
        method: "POST",
        json: { email: target },
      });
      const seconds = data.resendAfterSeconds || 60;
      setSentTo(target);
      setCooldown(seconds);
      setNotice({
        email: target,
        text: `验证邮件已发送至 ${target}，验证码 ${Math.round((data.expiresInSeconds || 600) / 60)} 分钟内有效。若该邮箱已注册，邮件会提示直接登录。`,
      });
      codeRef.current?.focus();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSendingCode(false);
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError("");
    if (!name.trim()) {
      setError("请填写显示名称");
      nameRef.current?.focus();
      return;
    }
    if (!EMAIL_RE.test(normalizedEmail)) {
      setError("请输入有效的邮箱地址");
      emailRef.current?.focus();
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      setError("请输入 6 位邮箱验证码");
      codeRef.current?.focus();
      return;
    }
    if (password.length < 8) {
      setError("密码至少需要 8 位");
      return;
    }
    if (password.length > 128) {
      setError("密码最多 128 位");
      return;
    }
    if (password !== confirm) {
      setError("两次输入的密码不一致");
      return;
    }
    setBusy(true);
    let success = false;
    try {
      const data = await api<{ user: User; pageId: string }>("/api/auth/register", {
        method: "POST",
        json: { name: name.trim(), email: normalizedEmail, code, password },
      });
      setUser(data.user);
      await refresh();
      success = true;
      navigate(`/app/pages/${data.pageId}`, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      void refresh();
    } finally {
      if (!success) setBusy(false);
    }
  }

  return (
    <AuthShell className="auth-card-register">
      <div className="auth-form-wrap">
        <div className="auth-mobile-brand">
          <Link to="/">
            <Logo size={30} />
          </Link>
        </div>
        <span className="auth-eyebrow">创建账号</span>
        <h1 className="auth-title">开始你的文档空间</h1>
        <p className="auth-sub">验证邮箱后即可创建自己的空间，文档只属于创建者本人。</p>

        <form className="auth-form" onSubmit={onSubmit} noValidate>
          {error && (
            <div className="form-error" role="alert">
              <CircleAlert size={16} />
              <span>{error}</span>
            </div>
          )}
          {visibleNotice && (
            <div className="form-success" role="status">
              <CircleCheck size={16} />
              <span>{visibleNotice}</span>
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
            <span className="field-label">邮箱</span>
            <div className="input-wrap">
              <Mail size={17} className="input-icon" />
              <input
                ref={emailRef}
                className="text-input has-icon"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                maxLength={160}
                value={email}
                onChange={(e) => onEmailChange(e.target.value)}
              />
            </div>
          </label>
          <div className="field">
            <label className="field-label" htmlFor="register-code">
              邮箱验证码
            </label>
            <div className="auth-code-row">
              <div className="input-wrap auth-code-input-wrap">
                <ShieldCheck size={17} className="input-icon" />
                <input
                  ref={codeRef}
                  id="register-code"
                  className="text-input has-icon auth-code-input"
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  autoComplete="one-time-code"
                  placeholder="6 位数字验证码"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                />
              </div>
              <button
                type="button"
                className="btn btn-secondary auth-code-btn"
                disabled={sendingCode || busy || activeCooldown > 0}
                onClick={() => void onSendCode()}
              >
                {sendingCode ? "发送中…" : activeCooldown > 0 ? `${activeCooldown} 秒后重发` : sentTo === normalizedEmail && normalizedEmail ? "重新发送" : "获取验证码"}
              </button>
            </div>
          </div>
          <label className="field">
            <span className="field-label">设置密码</span>
            <div className="input-wrap">
              <Lock size={17} className="input-icon" />
              <input
                className="text-input has-icon has-suffix"
                type={show ? "text" : "password"}
                autoComplete="new-password"
                placeholder="至少 8 位"
                maxLength={128}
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
                maxLength={128}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
              />
            </div>
          </label>
          <button type="submit" className="btn btn-primary btn-block btn-lg auth-submit" disabled={busy}>
            {busy ? "正在创建账号…" : "注册并开始使用"} {!busy && <ArrowRight size={17} />}
          </button>
        </form>
        <p className="auth-switch">
          已有账号？<Link to="/login">直接登录</Link>
        </p>
        <p className="auth-note">验证码 10 分钟内有效且仅可使用一次；每位用户只看到自己创建的文档。</p>
        <Link to="/" className="auth-back">
          ← 返回首页
        </Link>
      </div>
    </AuthShell>
  );
}
