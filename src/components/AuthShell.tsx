import * as React from "react";
import { Link } from "react-router-dom";
import { LockKeyhole, PenLine, Users } from "lucide-react";
import { Logo } from "./ui";

export function AuthShell({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <div className="auth-page">
      <div className="auth-glow glow-one" />
      <div className="auth-glow glow-two" />
      <div className={`auth-card ${className}`}>
        <aside className="auth-aside">
          <Link to="/" className="auth-brand" aria-label="返回首页">
            <Logo size={31} className="brand-on-dark" />
          </Link>
          <div className="auth-aside-copy">
            <span className="auth-aside-kicker">WRITE TOGETHER</span>
            <h2>
              好的想法，
              <br />
              常常是<span>一起</span>写出来的。
            </h2>
            <p>一个安静、顺手的协同空间，给认真做事的几个人。</p>
          </div>
          <div className="auth-aside-art" aria-hidden="true">
            <div className="aside-paper paper-back">
              <div className="paper-line w70" />
              <div className="paper-line w50" />
            </div>
            <div className="aside-paper paper-front">
              <div className="paper-head">
                <span className="paper-dot" />
                <span>团队周报 · 一起写</span>
              </div>
              <div className="paper-line w85" />
              <div className="paper-line w65" />
              <div className="paper-line w75" />
              <div className="paper-cursor">林 正在输入…</div>
            </div>
          </div>
          <div className="auth-aside-foot">
            <span>
              <Users size={14} /> 实时协同
            </span>
            <span>
              <PenLine size={14} /> 块编辑
            </span>
            <span>
              <LockKeyhole size={14} /> 分享可控
            </span>
          </div>
        </aside>
        <main className="auth-main">{children}</main>
      </div>
    </div>
  );
}
