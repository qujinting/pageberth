import * as React from "react";
import { Link } from "react-router-dom";
import {
  ArrowUpRight,
  Clock3,
  FilePlus2,
  FileText,
  Image as ImageIcon,
  LayoutTemplate,
  Lock,
  Menu,
  Plus,
  Search,
  Sparkles,
  Users,
  ChartColumnBig,
} from "lucide-react";
import { Avatar } from "../components/ui";
import { colorFor, formatRelative } from "../utils";
import { useWorkspace } from "../workspace-context";

function greeting(hour: number): string {
  if (hour < 6) return "夜深了";
  if (hour < 12) return "上午好";
  if (hour < 18) return "下午好";
  return "晚上好";
}

export default function WorkspaceHome() {
  const ws = useWorkspace();
  const hour = new Date().getHours();
  const recent = React.useMemo(() => [...ws.pages].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 6), [ws.pages]);
  const modKey = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘K" : "Ctrl K";

  return (
    <div className="home-page">
      <div className="home-topbar">
        <div className="home-topbar-left">
          <button type="button" className="icon-btn ghost mobile-menu-btn" onClick={ws.openSidebar} aria-label="打开页面列表">
            <Menu size={20} />
          </button>
          <span className="home-crumb">工作区</span>
        </div>
        <button type="button" className="home-search-trigger" onClick={ws.openCommandPalette} aria-label="搜索页面标题和正文">
          <Search size={15} />
          <span>搜索页面和内容</span>
          <kbd>{modKey}</kbd>
        </button>
      </div>
      <div className="home-scroll">
        <div className="home-wrap">
          <section className="home-hero">
            <div>
              <span className="home-kicker">OVERVIEW · 今天也写点好的</span>
              <h1>
                {greeting(hour)}，{ws.user.name}
              </h1>
              <p>
                {ws.canEdit
                  ? "新的一页已经为你备好。写下一个想法，或者继续上次没写完的内容。"
                  : "这里是团队共同书写的地方。你可以浏览并阅读工作区里的所有页面。"}
              </p>
              {ws.canEdit ? (
                <div className="home-hero-actions">
                  <button type="button" className="btn btn-primary btn-lg" onClick={() => void ws.createPage()}>
                    <Plus size={18} /> 新建一页
                  </button>
                  <button type="button" className="btn btn-secondary btn-lg" onClick={() => ws.openTemplatePicker()}>
                    <LayoutTemplate size={18} /> 从模板新建
                  </button>
                </div>
              ) : (
                <div className="viewer-note">
                  <Lock size={15} /> 你当前是只读成员，如需编辑页面，请联系管理员调整角色。
                </div>
              )}
            </div>
            <div className="home-user-card">
              <Avatar name={ws.user.name} color={colorFor(ws.user.id)} size={44} />
              <div>
                <strong>{ws.user.name}</strong>
                <span>{ws.user.email}</span>
              </div>
              <span className={`home-user-dot ${ws.canEdit ? "online" : ""}`} />
            </div>
          </section>

          <section className="home-section">
            <div className="home-section-head">
              <h2>最近编辑</h2>
              <span>{ws.pages.length} 个页面</span>
            </div>
            {ws.pagesLoading && ws.pages.length === 0 ? (
              <div className="home-cards">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="home-card home-card-skeleton">
                    <i />
                    <i />
                  </div>
                ))}
              </div>
            ) : ws.pages.length === 0 ? (
              <div className="home-empty">
                <div className="home-empty-art">
                  <FileText size={30} />
                </div>
                <h3>这里还是一张白纸</h3>
                <p>{ws.canEdit ? "创建第一页，把脑海里的想法落下来。" : "管理员还没有创建页面，稍后再来看看。"}</p>
                {ws.canEdit && (
                  <div className="home-empty-actions">
                    <button type="button" className="btn btn-primary" onClick={() => void ws.createPage()}>
                      <Plus size={16} /> 新建页面
                    </button>
                    <button type="button" className="btn btn-secondary" onClick={() => ws.openTemplatePicker()}>
                      <LayoutTemplate size={16} /> 从模板新建
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="home-cards">
                {recent.map((page) => (
                  <Link key={page.id} to={`/app/pages/${page.id}`} className="home-card">
                    <div className="home-card-top">
                      <span className="home-card-icon">
                        <FileText size={19} />
                      </span>
                      <ArrowUpRight size={18} className="home-card-arrow" />
                    </div>
                    <h3>{page.title || "未命名"}</h3>
                    <div className="home-card-meta">
                      <Clock3 size={13} /> {formatRelative(page.updatedAt)}
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </section>

          <section className="home-tips">
            <div className="home-tip">
              <span className="home-tip-icon tip-coral">
                <Sparkles size={18} />
              </span>
              <div>
                <strong>输入 / 唤起菜单</strong>
                <p>标题、待办、提示框、状态徽章、进度条、投票和图表，都在这里。</p>
              </div>
            </div>
            <div className="home-tip">
              <span className="home-tip-icon tip-green">
                <Users size={18} />
              </span>
              <div>
                <strong>一起写，实时可见</strong>
                <p>光标和在线伙伴会出现在页面上，修改即时同步。</p>
              </div>
            </div>
            <div className="home-tip">
              <span className="home-tip-icon tip-blue">
                <ChartColumnBig size={18} />
              </span>
              <div>
                <strong>用图表说话</strong>
                <p>插入柱状图、折线图或饼图，让数据一眼就能读懂。</p>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
