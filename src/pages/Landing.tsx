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
import { useBranding } from "../branding";

const FEATURES = [
  {
    icon: Users,
    title: "个人文档空间，边界清清楚楚",
    text: "每个账号只能看到和管理自己创建的文档；系统管理员也不查看或修改别人的内容。",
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
    text: "为单个页面开启公开只读链接，无需登录即可阅读，随时轮换、设置有效期或停用。",
    tone: "amber",
  },
];

export default function Landing() {
  const { user, needsSetup, features } = useAuth();
  const { brand } = useBranding();
  const primaryTo = user ? "/app" : needsSetup ? "/setup" : features.registration ? "/register" : "/login";
  const primaryLabel = user ? "进入我的文档" : needsSetup ? "创建管理员账号" : features.registration ? "免费注册" : "登录";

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
                进入我的文档 <ArrowRight size={15} />
              </Link>
            ) : (
              <>
                <Link to="/login" className="landing-login">
                  登录
                </Link>
                <Link to={primaryTo} className="btn btn-primary btn-sm">
                  {needsSetup ? "初始化" : features.registration ? "免费注册" : "开始使用"} <ArrowRight size={15} />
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
              <span>为个人而生的云端文档</span>
            </div>
            <h1 className="hero-title">
              把想法，
              <br />
              <span className="hero-em">安静</span>写成现实。
            </h1>
            <p className="hero-sub">
              {brand.nameZh}是一个轻盈、专注的个人文档空间。像用纸笔一样自然地写，每一页只属于你自己；需要分享时，再把单页作为只读内容发给别人。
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
                <Check size={14} /> 独立个人空间
              </span>
              <span>
                <Check size={14} /> 图片与图表
              </span>
              <span>
                <Check size={14} /> 公开只读可控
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
            <span className="section-kicker">WHY {brand.nameEn.toUpperCase()}</span>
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
              <span className="section-kicker">YOUR SPACE, YOUR RULES</span>
              <h2>每个人都有自己的文档空间。</h2>
              <p>
                {features.registration ? "新用户可用邮箱验证码自助注册普通账号，" : "账号由管理员邀请创建，"}但文档只属于创建者本人：管理员看不到、搜不到，也不能转交或重置密码。需要给别人看时，为单个页面生成只读链接，随时轮换、设置有效期或停用。
              </p>
              <ul className="collab-points">
                <li>
                  <Users size={17} /> 账号类型：普通用户 / 系统管理员
                </li>
                <li>
                  <Share2 size={17} /> 每页独立分享：匿名访客只能只读查看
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
                  <strong>公开只读 · 禁止修改</strong>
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
        <span className="footer-copy">© {new Date().getFullYear()} {brand.nameZh} · {brand.nameEn}</span>
      </footer>
    </div>
  );
}
