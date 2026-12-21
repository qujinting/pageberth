import * as React from "react";
import { createPortal } from "react-dom";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  ArrowDown,
  ArrowUp,
  Bot,
  ChevronRight,
  FilePlus2,
  FileText,
  FolderInput,
  GripVertical,
  KeyRound,
  LayoutTemplate,
  LogOut,
  Moon,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Settings2,
  Sun,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { useAuth } from "../auth";
import { useToast } from "../toast";
import type { PageMeta } from "../types";
import { useUnsavedChangesWarning } from "../unsavedChanges";
import { useWorkspace } from "../workspace-context";
import { Avatar, Logo, Modal } from "./ui";
import { PasswordModal } from "./PasswordModal";
import { AiConnectionsModal } from "./AiConnectionsModal";
import { Select, type SelectOption } from "./Select";
import { colorFor, ROLE_LABEL } from "../utils";

interface MenuState {
  id: string;
  top: number;
  left: number;
}

interface TreeNode {
  page: PageMeta;
  children: TreeNode[];
}

type DropPos = "before" | "after" | "inside";
interface DropTarget {
  id: string;
  pos: DropPos;
}

const COLLAPSE_KEY = "pageberth-collapsed-pages-v2";

function loadCollapsed(): Set<string> {
  try {
    const raw = localStorage.getItem(COLLAPSE_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

function sortPages<T extends PageMeta>(list: T[]): T[] {
  return [...list].sort((a, b) => a.position - b.position || a.createdAt - b.createdAt);
}

function buildTree(pages: PageMeta[]): TreeNode[] {
  const nodes = new Map<string, TreeNode>();
  for (const page of pages) nodes.set(page.id, { page, children: [] });
  const roots: TreeNode[] = [];
  for (const node of nodes.values()) {
    const parentId = node.page.parentId;
    const parent = parentId ? nodes.get(parentId) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  const sortNodes = (list: TreeNode[]) => {
    list.sort((a, b) => a.page.position - b.page.position || a.page.createdAt - b.page.createdAt);
    for (const n of list) sortNodes(n.children);
  };
  sortNodes(roots);
  return roots;
}

function descendantIds(pages: PageMeta[], rootId: string): Set<string> {
  const out = new Set<string>();
  const queue = [rootId];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const p of pages) {
      if (p.parentId === cur && !out.has(p.id)) {
        out.add(p.id);
        queue.push(p.id);
      }
    }
  }
  return out;
}

function MovePageDialog({
  target,
  onClose,
}: {
  target: PageMeta | null;
  onClose: () => void;
}) {
  const ws = useWorkspace();
  const toast = useToast();
  const [parentId, setParentId] = React.useState<string>("__root__");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (target) setParentId(target.parentId || "__root__");
  }, [target]);

  const blocked = React.useMemo(() => {
    if (!target) return new Set<string>();
    return new Set([target.id, ...descendantIds(ws.pages, target.id)]);
  }, [target, ws.pages]);

  const options = React.useMemo(() => {
    const out: { id: string; label: string; indent: number }[] = [];
    const walk = (nodes: TreeNode[], depth: number) => {
      for (const n of nodes) {
        if (blocked.has(n.page.id)) continue;
        out.push({ id: n.page.id, label: `${depth > 0 ? "↳ " : ""}${n.page.title || "未命名"}`, indent: depth });
        walk(n.children, depth + 1);
      }
    };
    walk(buildTree(ws.pages), 0);
    return out;
  }, [ws.pages, blocked]);

  const selectOptions = React.useMemo<SelectOption<string>[]>(
    () => [{ value: "__root__", label: "个人空间（顶层）" }, ...options.map((o) => ({ value: o.id, label: o.label, indent: o.indent }))],
    [options],
  );

  async function submit() {
    if (!target || busy) return;
    setBusy(true);
    const nextParent = parentId === "__root__" ? null : parentId;
    const ok = await ws.movePage(target.id, nextParent);
    setBusy(false);
    if (ok) {
      toast.success("页面已移动");
      onClose();
    }
  }

  return (
    <Modal
      open={Boolean(target)}
      onClose={onClose}
      title="移动页面"
      subtitle={
        <>
          将「<strong>{target?.title || "未命名"}</strong>」移动到新的位置，它的子页面会一起移动。
        </>
      }
      width={460}
    >
      <div className="move-dialog">
        <label className="field">
          <span className="field-label">新位置</span>
          <Select
            className="sd-select-full sd-select-move"
            value={parentId}
            options={selectOptions}
            ariaLabel="新位置"
            onChange={setParentId}
          />
        </label>
        <p className="move-hint">页面会排在新位置的末尾。也可以直接在侧边栏拖动页面：拖到行的中间成为子页面，拖到上沿或下沿调整顺序。</p>
        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void submit()} disabled={busy}>
            <FolderInput size={15} /> {busy ? "正在移动…" : "移动到这里"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function Sidebar({
  onRequestDelete,
  onOpenMembers,
}: {
  onRequestDelete: (page: PageMeta) => void;
  onOpenMembers: () => void;
}) {
  const ws = useWorkspace();
  const { logout, features } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [menu, setMenu] = React.useState<MenuState | null>(null);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [passwordOpen, setPasswordOpen] = React.useState(false);
  const [aiConnectionsOpen, setAiConnectionsOpen] = React.useState(false);
  const [draft, setDraft] = React.useState("");
  const [collapsed, setCollapsed] = React.useState<Set<string>>(loadCollapsed);
  const [dragId, setDragId] = React.useState<string | null>(null);
  const [dropTarget, setDropTarget] = React.useState<DropTarget | null>(null);
  const [moveTarget, setMoveTarget] = React.useState<PageMeta | null>(null);
  const [renamesInFlight, setRenamesInFlight] = React.useState(0);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const skipBlurRef = React.useRef(false);

  const editingPageTitle = editingId ? ws.pages.find((p) => p.id === editingId)?.title : undefined;
  const renameDraftDirty =
    editingId !== null &&
    editingPageTitle !== undefined &&
    (draft.trim() || "未命名") !== (editingPageTitle || "未命名");
  // 侧边栏就地重命名在失焦/回车前只是本地草稿，重命名请求在途时同样尚未确认保存。
  useUnsavedChangesWarning(renameDraftDirty || renamesInFlight > 0);

  const tree = React.useMemo(() => buildTree(ws.pages), [ws.pages]);
  const modKey = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘K" : "Ctrl K";

  React.useEffect(() => {
    if (editingId) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editingId]);

  React.useEffect(() => {
    try {
      localStorage.setItem(COLLAPSE_KEY, JSON.stringify([...collapsed]));
    } catch {
      /* storage may be unavailable */
    }
  }, [collapsed]);

  React.useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener("mousedown", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [menu]);

  // Make sure ancestors of the page being opened are expanded.
  const pagesReady = !ws.pagesLoading && ws.pages.length > 0;
  React.useEffect(() => {
    const activeId = location.pathname.match(/^\/app\/pages\/([^/]+)$/)?.[1];
    if (!activeId || ws.pages.length === 0) return;
    const ancestors: string[] = [];
    const byId = new Map(ws.pages.map((p) => [p.id, p]));
    let cur = byId.get(activeId);
    const seen = new Set<string>();
    while (cur?.parentId && !seen.has(cur.parentId)) {
      seen.add(cur.parentId);
      ancestors.push(cur.parentId);
      cur = byId.get(cur.parentId);
    }
    if (!ancestors.length) return;
    setCollapsed((prev) => {
      if (!ancestors.some((id) => prev.has(id))) return prev;
      const next = new Set(prev);
      for (const id of ancestors) next.delete(id);
      return next;
    });
  }, [location.pathname, pagesReady, ws.pages.length]);

  const startRename = (page: PageMeta) => {
    setMenu(null);
    setDraft(page.title);
    skipBlurRef.current = false;
    setEditingId(page.id);
  };

  const finishRename = async (id: string, cancel = false) => {
    if (editingId !== id) return;
    if (cancel) {
      skipBlurRef.current = true;
      setEditingId(null);
      return;
    }
    const next = draft.trim() || "未命名";
    setEditingId(null);
    setRenamesInFlight((count) => count + 1);
    try {
      await ws.renamePage(id, next);
    } finally {
      setRenamesInFlight((count) => Math.max(0, count - 1));
    }
  };

  const handleLogout = async () => {
    await logout();
    toast.info("已退出登录");
    navigate("/login", { replace: true });
  };

  const toggleCollapse = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const expand = (id: string) => {
    setCollapsed((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  };

  function dropPosition(e: React.DragEvent<HTMLDivElement>): DropPos {
    const r = e.currentTarget.getBoundingClientRect();
    const ratio = (e.clientY - r.top) / Math.max(1, r.height);
    if (ratio < 0.3) return "before";
    if (ratio > 0.7) return "after";
    return "inside";
  }

  function onRowDragOver(e: React.DragEvent<HTMLDivElement>, page: PageMeta) {
    if (!dragId || dragId === page.id) return;
    const blocked = descendantIds(ws.pages, dragId);
    if (blocked.has(page.id)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const pos = dropPosition(e);
    if (dropTarget?.id !== page.id || dropTarget.pos !== pos) setDropTarget({ id: page.id, pos });
  }

  async function onRowDrop(e: React.DragEvent<HTMLDivElement>, page: PageMeta) {
    e.preventDefault();
    const sourceId = dragId;
    const pos = dropPosition(e);
    setDragId(null);
    setDropTarget(null);
    if (!sourceId || sourceId === page.id) return;
    const blocked = descendantIds(ws.pages, sourceId);
    if (blocked.has(page.id)) return;

    if (pos === "inside") {
      const ok = await ws.movePage(sourceId, page.id);
      if (ok) expand(page.id);
      return;
    }
    const parentId = page.parentId ?? null;
    const siblings = sortPages(ws.pages.filter((p) => (p.parentId ?? null) === parentId && p.id !== sourceId));
    const targetIndex = siblings.findIndex((p) => p.id === page.id);
    if (targetIndex < 0) return;
    const index = pos === "after" ? targetIndex + 1 : targetIndex;
    await ws.movePage(sourceId, parentId, index);
    if (parentId) expand(parentId);
  }

  const moveBy = (id: string, delta: number) => {
    setMenu(null);
    const page = ws.pages.find((p) => p.id === id);
    if (!page) return;
    const parentId = page.parentId ?? null;
    const siblings = sortPages(ws.pages.filter((p) => (p.parentId ?? null) === parentId));
    const i = siblings.findIndex((p) => p.id === id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= siblings.length) return;
    const ids = siblings.map((p) => p.id);
    ids.splice(i, 1);
    ids.splice(j, 0, id);
    void ws.movePage(id, parentId, j);
  };

  const menuPage = menu ? ws.pages.find((p) => p.id === menu.id) : null;
  const menuSiblings = menuPage ? sortPages(ws.pages.filter((p) => (p.parentId ?? null) === (menuPage.parentId ?? null))) : [];
  const menuIndex = menuPage ? menuSiblings.findIndex((p) => p.id === menuPage.id) : -1;

  const renderNodes = (nodes: TreeNode[], depth: number): React.ReactNode =>
    nodes.map(({ page, children }) => {
      const active = location.pathname === `/app/pages/${page.id}`;
      const editing = editingId === page.id;
      const hasChildren = children.length > 0;
      const expanded = hasChildren && !collapsed.has(page.id);
      const dropCls = dropTarget?.id === page.id ? `drop-${dropTarget.pos}` : "";
      return (
        <div key={page.id} className="page-tree-node">
          <div
            role="treeitem"
            aria-expanded={hasChildren ? expanded : undefined}
            className={`page-row ${active ? "active" : ""} ${dragId === page.id ? "dragging" : ""} ${dropCls}`}
            style={{ paddingLeft: 2 + depth * 15 }}
            draggable={ws.canEdit && !editing}
            onDragStart={(e) => {
              if (!ws.canEdit || editing) return;
              setDragId(page.id);
              setMenu(null);
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", page.id);
            }}
            onDragOver={(e) => onRowDragOver(e, page)}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                setDropTarget((cur) => (cur?.id === page.id ? null : cur));
              }
            }}
            onDrop={(e) => void onRowDrop(e, page)}
            onDragEnd={() => {
              setDragId(null);
              setDropTarget(null);
            }}
          >
            {ws.canEdit && <GripVertical size={12} className="row-grip" aria-hidden="true" />}
            {hasChildren ? (
              <button
                type="button"
                className={`row-caret ${expanded ? "open" : ""}`}
                aria-label={expanded ? "收起子页面" : "展开子页面"}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleCollapse(page.id);
                }}
              >
                <ChevronRight size={14} />
              </button>
            ) : (
              <span className="row-caret-spacer" aria-hidden="true" />
            )}
            {editing ? (
              <input
                ref={inputRef}
                className="row-rename-input"
                value={draft}
                maxLength={200}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={() => {
                  if (skipBlurRef.current) {
                    skipBlurRef.current = false;
                    return;
                  }
                  void finishRename(page.id);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void finishRename(page.id);
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    void finishRename(page.id, true);
                  }
                }}
              />
            ) : (
              <Link
                to={`/app/pages/${page.id}`}
                className="page-link"
                onClick={ws.closeSidebar}
                onDoubleClick={(e) => {
                  if (!ws.canEdit) return;
                  e.preventDefault();
                  startRename(page);
                }}
              >
                <FileText size={16} className="page-icon" />
                <span className="page-name">{page.title || "未命名"}</span>
              </Link>
            )}
            {ws.canEdit && !editing && (
              <button
                type="button"
                className="icon-btn row-more"
                aria-label="页面操作"
                onClick={(e) => {
                  e.stopPropagation();
                  const r = e.currentTarget.getBoundingClientRect();
                  setMenu({
                    id: page.id,
                    top: Math.max(8, Math.min(r.bottom + 6, window.innerHeight - 276)),
                    left: Math.max(10, Math.min(r.right - 180, window.innerWidth - 190)),
                  });
                }}
                onMouseDown={(e) => e.stopPropagation()}
              >
                <MoreHorizontal size={16} />
              </button>
            )}
          </div>
          {hasChildren && expanded && <div className="page-children" role="group">{renderNodes(children, depth + 1)}</div>}
        </div>
      );
    });

  return (
    <aside className={`sidebar ${ws.sidebarOpen ? "open" : ""}`}>
      <div className="sidebar-head">
        <Link to="/app" className="side-brand" onClick={ws.closeSidebar} aria-label="存念个人文档首页">
          <Logo size={29} />
        </Link>
        <div className="side-head-actions">
          <button
            type="button"
            className="icon-btn ghost"
            title={ws.themeDark ? "切换到浅色模式" : "切换到深色模式"}
            onClick={() => ws.setThemeDark(!ws.themeDark)}
          >
            {ws.themeDark ? <Sun size={17} /> : <Moon size={17} />}
          </button>
          <button type="button" className="icon-btn ghost side-close" onClick={ws.closeSidebar} aria-label="关闭侧边栏">
            <X size={18} />
          </button>
        </div>
      </div>

      <div className="workspace-chip">
        <div className="workspace-avatar">W</div>
        <div className="workspace-chip-text">
          <strong>我的文档</strong>
          <span>{ws.pages.length} 个页面 · 仅自己可见</span>
        </div>
      </div>

      <button type="button" className="side-search-btn" onClick={ws.openCommandPalette} aria-label="搜索页面标题和正文">
        <Search size={15} />
        <span>搜索页面和内容</span>
        <kbd>{modKey}</kbd>
      </button>

      <div className="side-section-head">
        <span>页面</span>
        {ws.canEdit && (
          <button type="button" className="icon-btn subtle" title="新建页面" onClick={() => void ws.createPage()}>
            <Plus size={17} />
          </button>
        )}
      </div>

      <div className="sidebar-scroll">
        {ws.pagesLoading && ws.pages.length === 0 ? (
          <div className="page-list-skeleton">
            <i />
            <i />
            <i />
          </div>
        ) : ws.pages.length === 0 ? (
          <div className="side-empty">
            <p>还没有页面</p>
            <span>点击右上角的 + 开始写第一页</span>
          </div>
        ) : (
          <div className="page-list page-tree" role="tree">
            {renderNodes(tree, 0)}
          </div>
        )}
      </div>

      {ws.canEdit && (
        <>
          <button type="button" className="side-new-btn" onClick={() => void ws.createPage()}>
            <Plus size={16} /> 新建页面
          </button>
          <button type="button" className="side-new-btn side-template-btn" onClick={() => ws.openTemplatePicker()}>
            <LayoutTemplate size={16} /> 从模板新建
          </button>
        </>
      )}

      <div className="sidebar-foot">
        {ws.user.role === "admin" && features.adminConsole && (
          <button type="button" className="side-tool-btn" onClick={() => navigate("/admin")}>
            <Settings2 size={16} />
            <span>系统管理</span>
          </button>
        )}
        {ws.user.role === "admin" && (
          <button type="button" className="side-tool-btn" onClick={onOpenMembers}>
            <Users size={16} />
            <span>用户管理</span>
          </button>
        )}
        {ws.canEdit && (
          <button type="button" className="side-tool-btn" onClick={ws.openTrashModal}>
            <Trash2 size={16} />
            <span>回收站</span>
          </button>
        )}
        <button type="button" className="side-tool-btn" onClick={() => setAiConnectionsOpen(true)}>
          <Bot size={16} />
          <span>AI 连接</span>
        </button>
        <div className="side-user">
          <Avatar name={ws.user.name} color={colorFor(ws.user.id)} size={32} />
          <div className="side-user-text">
            <strong>{ws.user.name}</strong>
            <span className={`side-user-role role-${ws.user.role}`}>{ROLE_LABEL[ws.user.role] || ws.user.role}</span>
          </div>
          <button
            type="button"
            className="icon-btn ghost"
            title="修改密码"
            aria-label="修改密码"
            onClick={() => setPasswordOpen(true)}
          >
            <KeyRound size={15} />
          </button>
          <button type="button" className="icon-btn ghost" title="退出登录" aria-label="退出登录" onClick={() => void handleLogout()}>
            <LogOut size={16} />
          </button>
        </div>
      </div>

      {menu &&
        menuPage &&
        createPortal(
          <div className="page-menu" style={{ top: menu.top, left: menu.left }} onMouseDown={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => {
                setMenu(null);
                void ws.createPage(menuPage.id);
              }}
            >
              <FilePlus2 size={14} /> 新建子页面
            </button>
            <button type="button" onClick={() => startRename(menuPage)}>
              <Pencil size={14} /> 重命名
            </button>
            <button
              type="button"
              onClick={() => {
                setMenu(null);
                setMoveTarget(menuPage);
              }}
            >
              <FolderInput size={14} /> 移动到…
            </button>
            <button type="button" disabled={menuIndex <= 0} onClick={() => moveBy(menuPage.id, -1)}>
              <ArrowUp size={14} /> 上移
            </button>
            <button type="button" disabled={menuIndex < 0 || menuIndex >= menuSiblings.length - 1} onClick={() => moveBy(menuPage.id, 1)}>
              <ArrowDown size={14} /> 下移
            </button>
            <div className="menu-sep" />
            <button
              type="button"
              className="danger"
              onClick={() => {
                setMenu(null);
                onRequestDelete(menuPage);
              }}
            >
              <Trash2 size={14} /> 删除页面
            </button>
          </div>,
          document.body,
        )}
      <MovePageDialog target={moveTarget} onClose={() => setMoveTarget(null)} />
      <PasswordModal open={passwordOpen} onClose={() => setPasswordOpen(false)} />
      <AiConnectionsModal open={aiConnectionsOpen} onClose={() => setAiConnectionsOpen(false)} />
    </aside>
  );
}
