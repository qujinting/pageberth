import * as React from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  Blocks,
  ChartColumnBig,
  Check,
  Eye,
  Image as ImageIcon,
  MousePointer2,
  Share2,
  Sparkles,
  Users,
} from "lucide-react";
import { Logo } from "../components/ui";
import { useAuth } from "../auth";

const FEATURES = [
  {
    icon: Users,
    title: "实时协同，像坐在一起",
    text: "光标、选区与在线成员实时可见，每一次修改都瞬间同步。",
    tone: "coral",
  },
  {
    icon: Blocks,
    title: "块编辑器，写作更自由",
    text: "标题、列表、待办、引用、代码块，输入 / 即可唤起全部能力。",
    tone: "green",
  },
  {
    icon: ChartColumnBig,
    title: "图片、投票与图表",
    text: "拖入图片，插入单选多选投票和柱状、折线、饼图，让文档更生动。",
    tone: "blue",
  },
  {
    icon: Share2,
    title: "分享有分寸，链接可随时收回",
    text: "为单个页面开启只读或可编辑链接，无需登录也能一起看、一起写。",
    tone: "amber",
  },
];

export default function Landing() {
  const { user, needsSetup } = useAuth();
  const primaryTo = user ? "/app" : needsSetup ? "/setup" : "/login";
  const primaryLabel = user ? "进入工作区" : needsSetup ? "创建管理员账号" : "开始使用";

  return (
    <div className="landing">
      <header className="landing-nav">
        <div className="landing-nav-inner">
          <Logo size={32} />
          <nav className="landing-links" aria-label="主导航">
            <a href="#features">功能</a>
            <a href="#collab">协同</a>
          </nav>
          <div className="landing-nav-actions">
            {user ? (
              <Link to="/app" className="btn btn-primary btn-sm">
                进入工作区 <ArrowRight size={15} />
              </Link>
            ) : (
              <>
                <Link to="/login" className="landing-login">
                  登录
                </Link>
                <Link to={primaryTo} className="btn btn-primary btn-sm">
                  {needsSetup ? "初始化" : "免费开始"} <ArrowRight size={15} />
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main>
        <section className="hero">
          <div className="hero-copy">
            <div className="hero-eyebrow">
              <Sparkles size={14} />
              <span>为小团队而生的协同文档</span>
            </div>
            <h1 className="hero-title">
              把想法，
              <br />
              <span className="hero-em">一起</span>写成现实。
            </h1>
            <p className="hero-sub">
              SuperDoc 是一个轻盈、专注的多人协同文档空间。像用纸笔一样自然地写，和同伴同时落笔，把每一页都变成团队共同的作品。
            </p>
            <div className="hero-cta">
              <Link to={primaryTo} className="btn btn-primary btn-lg">
                {primaryLabel} <ArrowRight size={18} />
              </Link>
              <a href="#features" className="btn btn-ghost btn-lg">
                看看能做什么
              </a>
            </div>
            <div className="hero-proof">
              <span>
                <Check size={14} /> 实时协同
              </span>
              <span>
                <Check size={14} /> 图片与图表
              </span>
              <span>
                <Check size={14} /> 灵活的分享权限
              </span>
            </div>
          </div>

          <div className="hero-visual" aria-hidden="true">
            <div className="hero-blob blob-a" />
            <div className="hero-blob blob-b" />
            <div className="mock-doc">
              <div className="mock-top">
                <span className="mock-crumb">产品笔记 / 发布计划</span>
                <div className="mock-avatars">
                  <span style={{ background: "#4f8f7b" }}>林</span>
                  <span style={{ background: "#6b7fd7" }}>周</span>
                  <span style={{ background: "#d97757" }}>Y</span>
                </div>
              </div>
              <div className="mock-title">Q2 产品发布计划</div>
              <div className="mock-meta">最后编辑：刚刚 · 3 人正在协作</div>
              <div className="mock-divider" />
              <div className="mock-h2">本周目标</div>
              <div className="mock-line" style={{ width: "92%" }} />
              <div className="mock-line" style={{ width: "77%" }} />
              <div className="mock-check">
                <span className="mock-box done">
                  <Check size={11} />
                </span>
                完成官网改版文案
              </div>
              <div className="mock-check">
                <span className="mock-box done">
                  <Check size={11} />
                </span>
                确认真实用户访谈名单
              </div>
              <div className="mock-check active">
                <span className="mock-box" />
                整理发布当天的节奏
                <span className="mock-caret" />
              </div>
              <div className="mock-chart-card">
                <div className="mock-chart-head">
                  <span>用户增长趋势</span>
                  <span className="mock-pill">折线图</span>
                </div>
                <svg viewBox="0 0 360 112" className="mock-chart-svg">
                  <defs>
                    <linearGradient id="mockArea" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0" stopColor="#d97757" stopOpacity="0.28" />
                      <stop offset="1" stopColor="#d97757" stopOpacity="0" />
                    </linearGradient>
                  </defs>
                  <path d="M0 92 L60 80 L120 84 L180 58 L240 64 L300 34 L360 20 L360 112 L0 112 Z" fill="url(#mockArea)" />
                  <path d="M0 92 L60 80 L120 84 L180 58 L240 64 L300 34 L360 20" fill="none" stroke="#d97757" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
                  <circle cx="300" cy="34" r="4.2" fill="#fff" stroke="#d97757" strokeWidth="2.4" />
                </svg>
              </div>
            </div>
            <div className="mock-cursor cursor-a">
              <MousePointer2 size={15} />
              <span>YG 正在编辑</span>
            </div>
            <div className="mock-cursor cursor-b">
              <MousePointer2 size={15} />
              <span>林 · 校对中</span>
            </div>
            <div className="mock-float float-a">
              <span className="pulse-dot" /> 实时同步中
            </div>
            <div className="mock-float float-b">
              <Eye size={14} /> 只读链接已开启
            </div>
          </div>
        </section>

        <section id="features" className="features">
          <div className="section-head">
            <span className="section-kicker">WHY SUPERDOC</span>
            <h2>少一点工具感，多一点创造感。</h2>
            <p>去掉繁杂配置，只留下写作与协作真正需要的东西。</p>
          </div>
          <div className="feature-grid">
            {FEATURES.map((f) => (
              <article key={f.title} className="feature-card">
                <span className={`feature-icon tone-${f.tone}`}>
                  <f.icon size={21} />
                </span>
                <h3>{f.title}</h3>
                <p>{f.text}</p>
              </article>
            ))}
          </div>
        </section>

        <section id="collab" className="collab-band">
          <div className="collab-inner">
            <div className="collab-copy">
              <span className="section-kicker">BUILT FOR SMALL TEAMS</span>
              <h2>两三个人的团队，也能拥有顺手的工作台。</h2>
              <p>
                管理员邀请成员并分配编辑或只读权限；需要外部伙伴参与时，为单个页面生成分享链接，随时轮换或停用。每条链接只打开这一页，边界清清楚楚。
              </p>
              <ul className="collab-points">
                <li>
                  <Users size={17} /> 成员角色：管理员 / 编辑者 / 只读
                </li>
                <li>
                  <Share2 size={17} /> 每页独立分享：只读查看或免登录协作
                </li>
                <li>
                  <ImageIcon size={17} /> 图片安全存放，链接失效后不再可读
                </li>
              </ul>
              <Link to={primaryTo} className="btn btn-light btn-lg">
                {primaryLabel} <ArrowRight size={18} />
              </Link>
            </div>
            <div className="collab-art" aria-hidden="true">
              <div className="art-card art-link">
                <span className="art-link-icon">
                  <Eye size={18} />
                </span>
                <div>
                  <strong>只读分享链接</strong>
                  <code>qujt.cn/s/••••••••••••</code>
                </div>
                <span className="art-switch on" />
              </div>
              <div className="art-card art-link art-link-2">
                <span className="art-link-icon edit">
                  <MousePointer2 size={18} />
                </span>
                <div>
                  <strong>可编辑分享链接</strong>
                  <code>qujt.cn/s/••••••••••••</code>
                </div>
                <span className="art-switch on" />
              </div>
              <div className="art-card art-note">
                <div className="art-note-top">
                  <span className="art-dot" />
                  <span>来自「发布计划」的实时更新</span>
                </div>
                <div className="art-lines">
                  <i style={{ width: "84%" }} />
                  <i style={{ width: "62%" }} />
                  <i style={{ width: "72%" }} />
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <Logo size={24} />
        <span>把想法，一起写成现实。</span>
        <span className="footer-copy">© {new Date().getFullYear()} SuperDoc</span>
      </footer>
    </div>
  );
}
