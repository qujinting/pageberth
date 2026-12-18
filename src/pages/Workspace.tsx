import * as React from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { ApiError, api, errorMessage } from "../api";
import { useAuth } from "../auth";
import { CommandPalette } from "../components/CommandPalette";
import { MemberModal } from "../components/MemberModal";
import { Sidebar } from "../components/Sidebar";
import { TemplatePickerModal } from "../components/TemplatePickerModal";
import { TrashModal } from "../components/TrashModal";
import { ConfirmDialog } from "../components/ui";
import { useToast } from "../toast";
import type { PageMeta, User } from "../types";
import { useDarkTheme } from "../utils";
import { WorkspaceContext, type WorkspaceCtx } from "../workspace-context";
import type { CreatePageOptions } from "../templates";

export default function Workspace() {
  const { user, refresh: refreshAuth } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [pages, setPages] = React.useState<PageMeta[]>([]);
  const [pagesLoading, setPagesLoading] = React.useState(true);
  const [memberOpen, setMemberOpen] = React.useState(false);
  const [trashOpen, setTrashOpen] = React.useState(false);
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const [templateParentId, setTemplateParentId] = React.useState<string | null | undefined>(undefined);
  const [sidebarOpen, setSidebarOpen] = React.useState(false);
  const [deleteTarget, setDeleteTarget] = React.useState<PageMeta | null>(null);
  const [deleting, setDeleting] = React.useState(false);
  const [themeDark, setThemeDark] = useDarkTheme();
  const [expiryClock, setExpiryClock] = React.useState(() => Date.now());

  const refreshPages = React.useCallback(async () => {
    try {
      const data = await api<{ pages: PageMeta[] }>("/api/pages");
      setPages(data.pages);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        void refreshAuth();
      } else {
        toast.error(errorMessage(err));
      }
    } finally {
      setPagesLoading(false);
    }
  }, [refreshAuth, toast]);

  React.useEffect(() => {
    void refreshPages();
  }, [refreshPages]);

  // 非文档管理员侧：公开到期的页面要从侧边栏/首页/搜索入口同时消失，而不是只等下一次刷新。
  // 系统管理员角色没有特权：只有页面创建者（文档管理员）在到期后仍能看到自己的页面。
  React.useEffect(() => {
    setExpiryClock(Date.now());
  }, [pages, user]);

  React.useEffect(() => {
    if (!user) return;
    const current = Date.now();
    const upcoming = pages
      .filter((p) => p.createdBy !== user.id)
      .map((p) => p.publicExpiresAt)
      .filter((t): t is number => typeof t === "number" && t > current);
    if (!upcoming.length) return;
    const next = Math.min(...upcoming);
    const delay = Math.min(Math.max(0, next - Date.now()) + 25, 2_147_483_647);
    const timer = window.setTimeout(() => setExpiryClock(Date.now()), delay);
    return () => window.clearTimeout(timer);
  }, [pages, user, expiryClock]);

  const visiblePages = React.useMemo(() => {
    if (!user) return pages;
    return pages.filter(
      (p) =>
        p.createdBy === user.id ||
        p.publicExpiresAt === null ||
        p.publicExpiresAt === undefined ||
        p.publicExpiresAt > expiryClock,
    );
  }, [pages, user, expiryClock]);

  React.useEffect(() => {
    setSidebarOpen(false);
  }, [location.pathname]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const patchPage = React.useCallback((id: string, patch: Partial<PageMeta>) => {
    setPages((list) => list.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  }, []);
  const openPalette = React.useCallback(() => setPaletteOpen(true), []);
  const closePalette = React.useCallback(() => setPaletteOpen(false), []);

  const createPage = React.useCallback(async (parentId: string | null = null, options?: CreatePageOptions) => {
    try {
      const payload: Record<string, unknown> = { parentId };
      if (options?.title) payload.title = options.title;
      const data = await api<{ page: PageMeta }>("/api/pages", { method: "POST", json: payload });
      setPages((list) => [...list, data.page]);
      setSidebarOpen(false);
      const templateBlocks = options?.templateId && Array.isArray(options.blocks) && options.blocks.length ? options.blocks : undefined;
      navigate(`/app/pages/${data.page.id}`, { state: { isNew: !templateBlocks, templateBlocks } });
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }, [navigate, toast]);

  const openTemplatePicker = React.useCallback((parentId: string | null = null) => setTemplateParentId(parentId), []);

  const renamePage = React.useCallback(
    async (id: string, title: string): Promise<boolean> => {
      const prev = pages.find((p) => p.id === id)?.title;
      if (prev === title) return true;
      patchPage(id, { title });
      try {
        const data = await api<{ page: PageMeta }>(`/api/pages/${id}`, { method: "PATCH", json: { title } });
        patchPage(id, { title: data.page.title, updatedAt: data.page.updatedAt });
        return true;
      } catch (err) {
        if (typeof prev === "string") patchPage(id, { title: prev });
        toast.error(errorMessage(err));
        return false;
      }
    },
    [pages, patchPage, toast],
  );

  const deletePage = React.useCallback(
    async (id: string): Promise<void> => {
      const data = await api<{ ok: boolean; deletedIds: string[] }>(`/api/pages/${id}`, { method: "DELETE" });
      const removed = new Set(data.deletedIds?.length ? data.deletedIds : [id]);
      setPages((list) => list.filter((p) => !removed.has(p.id)));
      const currentId = location.pathname.match(/^\/app\/pages\/([^/]+)$/)?.[1];
      if (currentId && removed.has(currentId)) navigate("/app", { replace: true });
    },
    [location.pathname, navigate],
  );

  const movePage = React.useCallback(
    async (id: string, parentId: string | null, index?: number): Promise<boolean> => {
      try {
        const data = await api<{ ok: boolean; pages: PageMeta[] }>(`/api/pages/${id}/move`, {
          method: "POST",
          json: { parentId, ...(index === undefined ? {} : { index }) },
        });
        if (data.pages) setPages(data.pages);
        return true;
      } catch (err) {
        toast.error(errorMessage(err));
        return false;
      }
    },
    [toast],
  );

  const reorderPages = React.useCallback(
    async (ids: string[]): Promise<void> => {
      const map = new Map(pages.map((p) => [p.id, p]));
      const previous = pages;
      const optimistic = ids.map((id, index) => ({ ...(map.get(id) as PageMeta), position: index + 1 })).filter(Boolean);
      setPages(optimistic);
      try {
        await api("/api/pages/reorder", { method: "POST", json: { ids } });
      } catch (err) {
        setPages(previous);
        toast.error(errorMessage(err));
      }
    },
    [pages, toast],
  );

  async function confirmDelete() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await deletePage(deleteTarget.id);
      toast.success(`已将「${deleteTarget.title || "未命名"}」移入回收站`);
      setDeleteTarget(null);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setDeleting(false);
    }
  }

  if (!user) return null;
  const currentUser = user as User;
  const deleteDescendants = (() => {
    if (!deleteTarget) return 0;
    const ids = new Set<string>([deleteTarget.id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const p of pages) {
        if (p.parentId && ids.has(p.parentId) && !ids.has(p.id)) {
          ids.add(p.id);
          changed = true;
        }
      }
    }
    return ids.size - 1;
  })();
  const ctx: WorkspaceCtx = {
    user: currentUser,
    pages: visiblePages,
    pagesLoading,
    canEdit: currentUser.role !== "viewer",
    refreshPages,
    patchPage,
    createPage,
    openTemplatePicker,
    movePage,
    renamePage,
    deletePage,
    reorderPages,
    openMemberModal: () => setMemberOpen(true),
    openTrashModal: () => setTrashOpen(true),
    openCommandPalette: openPalette,
    sidebarOpen,
    openSidebar: () => setSidebarOpen(true),
    closeSidebar: () => setSidebarOpen(false),
    themeDark,
    setThemeDark,
  };

  return (
    <WorkspaceContext.Provider value={ctx}>
      <div className="workspace">
        <Sidebar onRequestDelete={(page) => setDeleteTarget(page)} onOpenMembers={() => setMemberOpen(true)} />
        {sidebarOpen && <div className="sidebar-backdrop" onClick={() => setSidebarOpen(false)} />}
        <div className="workspace-main">
        <Outlet />
        </div>
        <MemberModal open={memberOpen} onClose={() => setMemberOpen(false)} />
        <TrashModal open={trashOpen} onClose={() => setTrashOpen(false)} />
        <CommandPalette open={paletteOpen} onClose={closePalette} />
        <TemplatePickerModal
          open={templateParentId !== undefined}
          parentId={templateParentId ?? null}
          onClose={() => setTemplateParentId(undefined)}
        />
        <ConfirmDialog
          open={Boolean(deleteTarget)}
          title="把页面移入回收站？"
          message={
            <>
              「<strong>{deleteTarget?.title || "未命名"}</strong>」
              {deleteDescendants > 0 ? `及其 ${deleteDescendants} 个子页面` : "及其中的全部内容"}会移入回收站，相关分享链接立即失效。
              30 天内可以在回收站恢复。
            </>
          }
          confirmLabel="移入回收站"
          danger
          busy={deleting}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => void confirmDelete()}
        />
      </div>
    </WorkspaceContext.Provider>
  );
}
