import * as React from "react";
import { Link } from "react-router-dom";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Braces,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Download,
  FileCode,
  FileText,
  History,
  Layers,
  Lock,
  Menu,
  Plus,
  RefreshCw,
  Search,
  Share2,
} from "lucide-react";
import { ApiError, api, errorMessage } from "../api";
import { useAuth } from "../auth";
import { ShareModal } from "../components/ShareModal";
import { Avatar, Spinner } from "../components/ui";
import { VersionHistoryModal } from "../components/VersionHistoryModal";
import { DocEditor, type CollabStatus, type DocEditorApi } from "../editor/DocEditor";
import { buildHtmlExport, buildJsonExport, buildMarkdownExport, downloadText, safeBaseName } from "../exporters";
import { useToast } from "../toast";
import type { PageMeta, PresenceUser } from "../types";
import { colorFor, formatRelative } from "../utils";
import { useWorkspace } from "../workspace-context";

type SaveState = "saved" | "saving" | "error";

const STATUS_LABEL: Record<CollabStatus, string> = {
  synced: "实时协同中",
  connecting: "正在连接…",
  reconnecting: "连接中断，重连中…",
  error: "连接已断开",
};

export default function PageView() {
  const { pageId = "" } = useParams();
  const ws = useWorkspace();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation() as { state?: { isNew?: boolean } };
  const { refresh: refreshAuth, logout } = useAuth();

  const [page, setPage] = React.useState<PageMeta | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [title, setTitle] = React.useState("");
  const [saveState, setSaveState] = React.useState<SaveState>("saved");
  const [shareOpen, setShareOpen] = React.useState(false);
  const [presence, setPresence] = React.useState<PresenceUser[]>([]);
  const [collabStatus, setCollabStatus] = React.useState<CollabStatus>("connecting");
  const [collabError, setCollabError] = React.useState<string | null>(null);
  const [exportOpen, setExportOpen] = React.useState(false);
  const [historyOpen, setHistoryOpen] = React.useState(false);

  const editorApiRef = React.useRef<DocEditorApi | null>(null);
  const exportWrapRef = React.useRef<HTMLDivElement>(null);
  const titleRef = React.useRef<HTMLTextAreaElement>(null);
  const timerRef = React.useRef<number | null>(null);
  const savedRef = React.useRef("");
  const pendingRef = React.useRef<string | null>(null);
  const pageIdRef = React.useRef(pageId);
  pageIdRef.current = pageId;

  const patchPage = ws.patchPage;

  React.useEffect(() => {
    if (!exportOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!exportWrapRef.current?.contains(e.target as Node)) setExportOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExportOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [exportOpen]);

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setPage(null);
    setSaveState("saved");
    setPresence([]);
    setCollabStatus("connecting");
    setCollabError(null);
    pendingRef.current = null;
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    api<{ page: PageMeta }>(`/api/pages/${encodeURIComponent(pageId)}`)
      .then((data) => {
        if (cancelled) return;
        setPage(data.page);
        setTitle(data.page.title);
        savedRef.current = data.page.title;
        pendingRef.current = null;
        setLoading(false);
        patchPage(data.page.id, data.page);
        if (location.state?.isNew) {
          window.setTimeout(() => {
            titleRef.current?.focus();
            titleRef.current?.select();
          }, 80);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setLoading(false);
        if (err instanceof ApiError && err.status === 401) {
          void refreshAuth();
        } else {
          setLoadError(errorMessage(err));
        }
      });

    return () => {
      cancelled = true;
      if (timerRef.current) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      // Flush a pending title edit if the user navigates away quickly.
      const pending = pendingRef.current;
      if (pending !== null && pending.trim() !== savedRef.current && pageId) {
        const clean = pending.trim() || "未命名";
        pendingRef.current = null;
        if (clean !== savedRef.current) {
          void api<{ page: PageMeta }>(`/api/pages/${encodeURIComponent(pageId)}`, { method: "PATCH", json: { title: clean } })
            .then((d) => patchPage(d.page.id, { title: d.page.title, updatedAt: d.page.updatedAt }))
            .catch(() => undefined);
        }
      }
    };
  }, [pageId]);

  // Keep in sync when the title is renamed from the sidebar while the page is open.
  const contextTitle = ws.pages.find((p) => p.id === pageId)?.title;
  React.useEffect(() => {
    if (!page || !contextTitle) return;
    if (document.activeElement === titleRef.current) return;
    if (contextTitle !== savedRef.current) {
      savedRef.current = contextTitle;
      setTitle(contextTitle);
      setPage((p) => (p ? { ...p, title: contextTitle } : p));
    }
  }, [contextTitle, page]);

  // Auto-grow title textarea.
  React.useEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(48, el.scrollHeight)}px`;
  }, [title, loading]);

  const commitTitle = React.useCallback(
    async (value: string) => {
      const clean = value.trim() || "未命名";
      if (clean === savedRef.current) {
        pendingRef.current = null;
        setSaveState("saved");
        return;
      }
      const id = pageIdRef.current;
      setSaveState("saving");
      try {
        const data = await api<{ page: PageMeta }>(`/api/pages/${encodeURIComponent(id)}`, { method: "PATCH", json: { title: clean } });
        if (pageIdRef.current !== id) return;
        savedRef.current = data.page.title;
        pendingRef.current = null;
        setPage((p) => (p ? { ...p, title: data.page.title, updatedAt: data.page.updatedAt } : p));
        patchPage(id, { title: data.page.title, updatedAt: data.page.updatedAt });
        setSaveState("saved");
        if (document.activeElement !== titleRef.current && (value.trim() === "" || clean !== value)) {
          setTitle(data.page.title);
        }
      } catch (err) {
        if (pageIdRef.current !== id) return;
        setSaveState("error");
        toast.error(errorMessage(err));
      }
    },
    [patchPage, toast],
  );

  function onTitleChange(e: React.ChangeEvent<HTMLTextAreaElement>) {
    if (!ws.canEdit) return;
    const value = e.target.value.replace(/\n/g, "");
    setTitle(value);
    pendingRef.current = value;
    setSaveState("saving");
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void commitTitle(value);
    }, 600);
  }

  function onTitleBlur() {
    if (!ws.canEdit) return;
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!title.trim()) setTitle("未命名");
    void commitTitle(title.trim() ? title : "未命名");
  }

  function handleRestored(updated: PageMeta) {
    pendingRef.current = null;
    savedRef.current = updated.title;
    setTitle(updated.title);
    setPage((p) => (p ? { ...p, ...updated } : updated));
    patchPage(updated.id, updated);
    setSaveState("saved");
  }

  async function runExport(kind: "md" | "html" | "json") {
    setExportOpen(false);
    const api = editorApiRef.current;
    if (!api) {
      toast.error("编辑器尚未就绪，请稍后再试");
      return;
    }
    try {
      const base = safeBaseName(displayTitle);
      if (kind === "md") {
        downloadText(`${base}.md`, await buildMarkdownExport(api, displayTitle), "text/markdown");
        toast.success("已导出 Markdown 文档");
      } else if (kind === "html") {
        downloadText(`${base}.html`, await buildHtmlExport(api, displayTitle), "text/html");
        toast.success("已导出独立 HTML 网页");
      } else {
        downloadText(`${base}.json`, buildJsonExport(api, displayTitle), "application/json");
        toast.success("已导出 JSON 数据");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "导出失败，请稍后再试");
    }
  }

  const displayTitle = title || "未命名";
  const saveLabel = saveState === "saving" ? "正在保存…" : saveState === "error" ? "保存失败" : "已保存";
  const otherPresence = React.useMemo(() => {
    const seen = new Set<string>();
    const list: PresenceUser[] = [];
    for (const u of presence) {
      if (u.isSelf) continue;
      const key = u.id || `client:${u.clientId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(u);
    }
    return list;
  }, [presence]);
  const others = otherPresence.slice(0, 4);

  const breadcrumbs = React.useMemo(() => {
    const chain: PageMeta[] = [];
    const byId = new Map(ws.pages.map((p) => [p.id, p]));
    const seen = new Set<string>([pageId]);
    let cur = byId.get(pageId) || page || undefined;
    while (cur?.parentId && !seen.has(cur.parentId)) {
      seen.add(cur.parentId);
      const parent = byId.get(cur.parentId);
      if (!parent) break;
      chain.unshift(parent);
      cur = parent;
    }
    return chain;
  }, [ws.pages, page, pageId]);

  const children = React.useMemo(
    () =>
      ws.pages
        .filter((p) => p.parentId === pageId)
        .sort((a, b) => a.position - b.position || a.createdAt - b.createdAt),
    [ws.pages, pageId],
  );

  return (
    <div className="page-view">
      <header className="page-topbar">
        <div className="topbar-left">
          <button type="button" className="icon-btn ghost mobile-menu-btn" onClick={ws.openSidebar} aria-label="打开页面列表">
            <Menu size={20} />
          </button>
          <button type="button" className="crumb-link" onClick={() => navigate("/app")}>
            工作区
          </button>
          {breadcrumbs.map((b) => (
            <React.Fragment key={b.id}>
              <ChevronRight size={14} className="crumb-sep" />
              <button
                type="button"
                className="crumb-link crumb-ancestor"
                title={b.title || "未命名"}
                onClick={() => navigate(`/app/pages/${b.id}`)}
              >
                {b.title || "未命名"}
              </button>
            </React.Fragment>
          ))}
          <ChevronRight size={14} className="crumb-sep" />
          <span className="crumb-current">{loading ? "正在打开…" : displayTitle}</span>
        </div>
        <div className="topbar-right">
          <button
            type="button"
            className="icon-btn ghost topbar-search-btn"
            title="搜索页面和内容"
            aria-label="搜索页面和内容"
            onClick={ws.openCommandPalette}
          >
            <Search size={18} />
          </button>
          {others.length > 0 && (
    <div className="presence-stack" aria-label={`${otherPresence.length} 位协作者在线`}>
      {others.map((u) => (
        <Avatar
          key={u.id || u.clientId}
          name={u.name}
          color={u.color}
          size={28}
          className="presence-avatar"
          title={`${u.name}${u.device ? ` · ${u.device}` : ""} 在线`}
        />
      ))}
            </div>
          )}
          <div className={`collab-pill status-${collabStatus}`} title={STATUS_LABEL[collabStatus]}>
            <i />
            <span>{STATUS_LABEL[collabStatus]}</span>
          </div>
          {ws.canEdit && page && (
            <button
              type="button"
              className="icon-btn ghost topbar-history-btn"
              title="历史版本"
              aria-label="查看历史版本"
              onClick={() => setHistoryOpen(true)}
            >
              <History size={18} />
            </button>
          )}
          <div className="export-wrap" ref={exportWrapRef}>
            <button
              type="button"
              className={`btn btn-secondary btn-export ${exportOpen ? "open" : ""}`}
              onClick={() => setExportOpen((v) => !v)}
              disabled={!page || loading}
              aria-haspopup="menu"
              aria-expanded={exportOpen}
              title="导出当前页面"
            >
              <Download size={15} />
              <span>导出</span>
              <ChevronDown size={13} className="export-caret" />
            </button>
            {exportOpen && (
              <div className="export-menu" role="menu" aria-label="导出格式">
                <button type="button" role="menuitem" onClick={() => runExport("md")}>
                  <span className="export-menu-icon md">
                    <FileText size={17} />
                  </span>
                  <span className="export-menu-text">
                    <strong>Markdown</strong>
                    <small>.md · 适合粘贴到其他笔记或仓库</small>
                  </span>
                </button>
                <button type="button" role="menuitem" onClick={() => runExport("html")}>
                  <span className="export-menu-icon html">
                    <FileCode size={17} />
                  </span>
                  <span className="export-menu-text">
                    <strong>独立网页</strong>
                    <small>.html · 带排版的单文件，可直接打开或打印</small>
                  </span>
                </button>
                <button type="button" role="menuitem" onClick={() => runExport("json")}>
                  <span className="export-menu-icon json">
                    <Braces size={17} />
                  </span>
                  <span className="export-menu-text">
                    <strong>JSON 数据</strong>
                    <small>.json · 保留完整块结构与投票/图表数据</small>
                  </span>
                </button>
              </div>
            )}
          </div>
          {ws.user.role === "owner" && page && (
            <button type="button" className="btn btn-share" onClick={() => setShareOpen(true)}>
              <Share2 size={15} /> 分享
            </button>
          )}
        </div>
      </header>

      <div className="page-scroll">
        {collabError && (
          <div className="collab-banner" role="alert">
            <CircleAlert size={17} />
            <span>协同连接已断开：你的登录状态可能已过期，请重新登录后继续编辑。</span>
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              onClick={async () => {
                await logout();
                navigate("/login", { replace: true });
              }}
            >
              重新登录
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => window.location.reload()}>
              <RefreshCw size={14} /> 刷新
            </button>
          </div>
        )}

        {loading ? (
          <div className="page-paper page-loading">
            <div className="skeleton title-skeleton" />
            <div className="skeleton meta-skeleton" />
            <div className="skeleton line-skeleton" style={{ width: "86%" }} />
            <div className="skeleton line-skeleton" style={{ width: "72%" }} />
            <div className="skeleton line-skeleton" style={{ width: "80%" }} />
            <div className="page-loading-note">
              <Spinner size={18} /> 正在打开页面…
            </div>
          </div>
        ) : loadError || !page ? (
          <div className="page-error">
            <span className="page-error-icon">
              <CircleAlert size={26} />
            </span>
            <h2>打不开这个页面</h2>
            <p>{loadError || "页面不存在或已被删除。"}</p>
            <button type="button" className="btn btn-primary" onClick={() => navigate("/app")}>
              <ArrowLeft size={16} /> 返回工作区
            </button>
          </div>
        ) : (
          <article className="page-paper">
            <textarea
              ref={titleRef}
              className="page-title-input"
              rows={1}
              value={title}
              placeholder="无标题"
              aria-label="页面标题"
              readOnly={!ws.canEdit}
              spellCheck={false}
              onChange={onTitleChange}
              onBlur={onTitleBlur}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  titleRef.current?.blur();
                }
              }}
            />
            <div className="page-meta-row">
              <span className={`save-state save-${saveState}`}>
                {saveState === "saved" ? <Check size={13} /> : saveState === "saving" ? <span className="mini-spinner" /> : <CircleAlert size={13} />}
                {saveLabel}
              </span>
              <span className="meta-dot">·</span>
              <span>最后更新 {formatRelative(page.updatedAt)}</span>
              {!ws.canEdit && (
                <>
                  <span className="meta-dot">·</span>
                  <span className="readonly-pill">
                    <Lock size={12} /> 只读模式
                  </span>
                </>
              )}
              {!ws.canEdit && <span className="viewer-tip">你可以阅读全部内容，编辑功能已关闭</span>}
            </div>
            {children.length > 0 && (
              <div className="subpages-bar">
                <div className="subpages-head">
                  <span className="subpages-label">
                    <Layers size={14} /> 子页面 · {children.length}
                  </span>
                  {ws.canEdit && (
                    <button type="button" className="subpages-add" onClick={() => void ws.createPage(pageId)}>
                      <Plus size={13} /> 新建子页面
                    </button>
                  )}
                </div>
                <div className="subpage-links">
                  {children.map((child) => (
                    <Link key={child.id} to={`/app/pages/${child.id}`} className="subpage-link">
                      <FileText size={15} />
                      <span>{child.title || "未命名"}</span>
                      <ChevronRight size={14} />
                    </Link>
                  ))}
                </div>
              </div>
            )}
            <div className="page-editor-wrap">
              <DocEditor
                key={pageId}
                pageId={pageId}
                mode="member"
                role={ws.user.role}
                user={{ id: ws.user.id, name: ws.user.name, color: colorFor(ws.user.id) }}
                theme={ws.themeDark ? "dark" : "light"}
                onPresence={setPresence}
                onStatus={(s) => setCollabStatus(s)}
                onAuthError={() => {
                  setCollabError("auth");
                  void refreshAuth();
                }}
                onError={(message) => toast.error(message)}
                apiRef={editorApiRef}
              />
            </div>
          </article>
        )}
      </div>

      {shareOpen && page && (
        <ShareModal open={shareOpen} onClose={() => setShareOpen(false)} pageId={page.id} pageTitle={displayTitle} />
      )}
      {page && (
        <VersionHistoryModal
          open={historyOpen}
          onClose={() => setHistoryOpen(false)}
          pageId={page.id}
          pageTitle={displayTitle}
          onRestored={handleRestored}
        />
      )}
    </div>
  );
}
