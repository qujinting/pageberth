import * as React from "react";
import { Navigate, NavLink, useLocation, useNavigate } from "react-router-dom";
import {
  FolderKanban,
  HardDrive,
  LayoutDashboard,
  LogOut,
  MailCheck,
  Menu,
  Moon,
  ScrollText,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  UsersRound,
  X,
} from "lucide-react";
import { api, errorMessage } from "../api";
import { FullScreenLoader, Logo, Spinner } from "../components/ui";
import { useDarkTheme } from "../utils";
import { AdminLogin } from "./AdminLogin";
import { OverviewPage } from "./OverviewPage";
import { UsersPage } from "./UsersPage";
import { ProjectsPage } from "./ProjectsPage";
import { SettingsPage } from "./SettingsPage";
import { AuditPage } from "./AuditPage";
import { StoragePage } from "./StoragePage";
import { RegistrationPage } from "./RegistrationPage";
import type { AdminSession, AdminUser } from "./types";
import "./admin.css";

type SectionId = "overview" | "users" | "projects" | "registration" | "storage" | "settings" | "audit";

const NAV_GROUPS: Array<{ label: string; items: Array<{ id: SectionId; label: string; hint: string; path: string; icon: React.ReactNode }> }> = [
  {
    label: "工作台",
    items: [{ id: "overview", label: "系统概览", hint: "运行状态与内容统计", path: "/admin", icon: <LayoutDashboard size={17} /> }],
  },
  {
    label: "业务管理",
    items: [
      { id: "users", label: "用户管理", hint: "账号、角色与访问权限", path: "/admin/users", icon: <UsersRound size={17} /> },
      { id: "projects", label: "项目管理", hint: "项目元数据与启停", path: "/admin/projects", icon: <FolderKanban size={17} /> },
      { id: "registration", label: "注册管理", hint: "公开注册、验证码与 SMTP", path: "/admin/registration", icon: <MailCheck size={17} /> },
    ],
  },
  {
    label: "系统",
    items: [
      { id: "storage", label: "存储管理", hint: "本地与 OSS 图片存储", path: "/admin/storage", icon: <HardDrive size={17} /> },
      { id: "settings", label: "系统设置", hint: "运行期配置项", path: "/admin/settings", icon: <SlidersHorizontal size={17} /> },
      { id: "audit", label: "操作审计", hint: "管理员操作记录", path: "/admin/audit", icon: <ScrollText size={17} /> },
    ],
  },
];

const TITLES: Record<SectionId, { title: string; subtitle: string }> = {
  overview: { title: "系统概览", subtitle: "掌握服务运行状态、内容规模与最近的管理动态。" },
  users: { title: "用户管理", subtitle: "创建账号、调整角色或移除不再使用的账号。" },
  projects: { title: "项目管理", subtitle: "集中查看全局项目元数据，停用或恢复异常项目。" },
  registration: { title: "注册管理", subtitle: "管理公开注册开关与邮件服务；关闭后立即释放相关连接与后台任务。" },
  storage: { title: "存储管理", subtitle: "配置新图片写入位置，已有图片保持上传时的存储后端。" },
  settings: { title: "系统设置", subtitle: "调整白名单内的运行期配置；基础设施配置仍由部署环境决定。" },
  audit: { title: "操作审计", subtitle: "记录管理员登录、账号、项目和配置相关操作。" },
};

function sectionFromPath(pathname: string): SectionId | null {
  const parts = pathname.split("/").filter(Boolean);
  if (parts[0] !== "admin") return null;
  if (parts.length === 1) return "overview";
  if (parts.length === 2 && ["users", "projects", "registration", "storage", "settings", "audit"].includes(parts[1])) return parts[1] as SectionId;
  return null;
}

function safeAdminNext(raw: string | null | undefined): string | null {
  if (!raw || !raw.startsWith("/admin") || raw.startsWith("/admin/login") || raw.startsWith("//")) return null;
  return raw;
}

export default function AdminApp() {
  const [dark, setDark] = useDarkTheme();
  const location = useLocation();
  const navigate = useNavigate();
  const [session, setSession] = React.useState<AdminSession | null>(null);
  const [sessionError, setSessionError] = React.useState("");
  const [sidebarOpen, setSidebarOpen] = React.useState(false);
  const [loggingOut, setLoggingOut] = React.useState(false);

  const loadSession = React.useCallback(async () => {
    try {
      const data = await api<AdminSession>("/api/admin/session");
      setSession(data);
      setSessionError("");
    } catch (err) {
      setSessionError(errorMessage(err));
      setSession({ enabled: false, needsSetup: false, user: null });
    }
  }, []);

  React.useEffect(() => {
    void loadSession();
  }, [loadSession]);

  React.useEffect(() => {
    setSidebarOpen(false);
  }, [location.pathname]);

  if (!session) return <FullScreenLoader label="正在打开管理后台…" />;

  if (!session.enabled) {
    return (
      <div className="ops-unavailable">
        <span className="ops-unavailable-icon"><ShieldCheck size={28} /></span>
        <h1>管理后台未启用</h1>
        <p>{sessionError || "当前部署已关闭 ADMIN_CONSOLE_ENABLED，管理后台入口与接口均不可用。"}</p>
        <button type="button" className="btn btn-secondary" onClick={() => navigate("/")}>返回站点首页</button>
      </div>
    );
  }

  if (!session.user) {
    if (location.pathname !== "/admin/login") {
      const next = encodeURIComponent(location.pathname + location.search);
      return <Navigate to={`/admin/login?next=${next}`} replace />;
    }
    return (
      <AdminLogin
        session={session}
        onLoggedIn={(user: AdminUser) => {
          setSession((prev) => (prev ? { ...prev, user } : prev));
          const next = safeAdminNext(new URLSearchParams(location.search).get("next"));
          navigate(next || "/admin", { replace: true });
        }}
      />
    );
  }

  if (location.pathname === "/admin/login") {
    const next = safeAdminNext(new URLSearchParams(location.search).get("next"));
    return <Navigate to={next || "/admin"} replace />;
  }
  const section = sectionFromPath(location.pathname);
  if (!section) return <Navigate to="/admin" replace />;
  const meta = TITLES[section];

  function expireSession() {
    setSession((prev) => (prev ? { ...prev, user: null } : prev));
    navigate("/admin/login", { replace: true });
  }

  async function logout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await api("/api/admin/logout", { method: "POST" });
    } catch {
      /* clear local admin state regardless */
    } finally {
      setLoggingOut(false);
      setSession((prev) => (prev ? { ...prev, user: null } : prev));
      navigate("/admin/login", { replace: true });
    }
  }

  return (
    <div className="ops-app">
      {sidebarOpen && <button type="button" className="ops-sidebar-backdrop" aria-label="关闭菜单" onClick={() => setSidebarOpen(false)} />}
      <aside className={`ops-sidebar ${sidebarOpen ? "is-open" : ""}`} aria-label="管理后台导航">
        <div className="ops-brand">
          <Logo size={30} />
          <span className="ops-badge">管理后台</span>
          <button type="button" className="ops-sidebar-close" onClick={() => setSidebarOpen(false)} aria-label="关闭菜单"><X size={18} /></button>
        </div>
        <nav className="ops-nav">
          {NAV_GROUPS.map((group) => (
            <div className="ops-nav-group" key={group.label}>
              <span className="ops-nav-label">{group.label}</span>
              {group.items.map((item) => (
                <NavLink
                  key={item.id}
                  to={item.path}
                  end={item.id === "overview"}
                  className={({ isActive }) => `ops-nav-link ${isActive ? "is-active" : ""}`}
                >
                  <span className="ops-nav-icon">{item.icon}</span>
                  <span className="ops-nav-text"><strong>{item.label}</strong></span>
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="ops-sidebar-foot">
          <div className="ops-signed">
            <span className="ops-avatar">{session.user.name.slice(0, 1).toUpperCase()}</span>
            <div><strong>{session.user.name}</strong><small>{session.user.email}</small></div>
          </div>
          <button type="button" className="ops-logout" onClick={() => void logout()} disabled={loggingOut}>
            {loggingOut ? <Spinner size={15} /> : <LogOut size={15} />} 退出管理后台
          </button>
        </div>
      </aside>

      <div className="ops-shell">
        <header className="ops-topbar">
          <div className="ops-topbar-left">
            <button type="button" className="ops-menu-btn" onClick={() => setSidebarOpen(true)} aria-label="打开菜单"><Menu size={20} /></button>
            <div>
              <span className="ops-crumb">管理后台 <i>/</i> {meta.title}</span>
              <h1>{meta.title}</h1>
            </div>
          </div>
          <div className="ops-topbar-right">
            <button type="button" className="ops-icon-btn" onClick={() => setDark(!dark)} title={dark ? "切换到浅色" : "切换到深色"} aria-label="切换主题">
              {dark ? <Sun size={17} /> : <Moon size={17} />}
            </button>
          </div>
        </header>

        <main className="ops-content">
          {section === "overview" && <OverviewPage onAuthLost={expireSession} />}
          {section === "users" && <UsersPage onAuthLost={expireSession} currentAdminId={session.user.id} />}
          {section === "projects" && <ProjectsPage onAuthLost={expireSession} />}
          {section === "registration" && <RegistrationPage onAuthLost={expireSession} defaultTestTo={session.user.email} />}
          {section === "storage" && <StoragePage onAuthLost={expireSession} />}
          {section === "settings" && <SettingsPage onAuthLost={expireSession} />}
          {section === "audit" && <AuditPage onAuthLost={expireSession} />}
        </main>
      </div>
    </div>
  );
}
