import * as React from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import {
  Clock3,
  CornerDownLeft,
  DatabaseBackup,
  FileText,
  FolderOpen,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { api, errorMessage } from "../api";
import { downloadSiteBackup } from "../exporters";
import { useToast } from "../toast";
import type { PageMeta } from "../types";
import { formatRelative } from "../utils";
import { useWorkspace } from "../workspace-context";
import { Spinner } from "./ui";

interface SearchResult {
  id: string;
  title: string;
  parentId: string | null;
  updatedAt: number;
  snippet: string;
  titleMatch: boolean;
  bodyMatch: boolean;
}

interface PaletteItem {
  key: string;
  kind: "page" | "action";
  pageId?: string;
  action?: "new" | "trash" | "backup";
  title: string;
  path?: string;
  snippet?: string;
  icon: React.ReactNode;
  terms?: string[];
  meta?: string;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function Highlight({ text, terms }: { text: string; terms?: string[] }) {
  const clean = (terms || []).map((t) => t.trim()).filter(Boolean);
  if (!clean.length || !text) return <>{text}</>;
  const re = new RegExp(`(${clean.sort((a, b) => b.length - a.length).map(escapeRegExp).join("|")})`, "gi");
  const lower = clean.map((t) => t.toLowerCase());
  const parts = text.split(re);
  return (
    <>
      {parts.map((part, i) =>
        lower.includes(part.toLowerCase()) ? (
          <mark key={i} className="cmdk-mark">
            {part}
          </mark>
        ) : (
          <React.Fragment key={i}>{part}</React.Fragment>
        ),
      )}
    </>
  );
}

function pathOf(pages: PageMeta[], parentId: string | null | undefined): string {
  const byId = new Map(pages.map((p) => [p.id, p]));
  const parts: string[] = [];
  const seen = new Set<string>();
  let cur = parentId ? byId.get(parentId) : undefined;
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    parts.unshift(cur.title || "未命名");
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return parts.join(" / ");
}

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ws = useWorkspace();
  const toast = useToast();
  const navigate = useNavigate();
  const inputRef = React.useRef<HTMLInputElement>(null);
  const listRef = React.useRef<HTMLDivElement>(null);
  const seqRef = React.useRef(0);
  const [query, setQuery] = React.useState("");
  const [results, setResults] = React.useState<SearchResult[]>([]);
  const [terms, setTerms] = React.useState<string[]>([]);
  const [searching, setSearching] = React.useState(false);
  const [searched, setSearched] = React.useState(false);
  const [error, setError] = React.useState("");
  const [selected, setSelected] = React.useState(0);

  const recentPages = React.useMemo(
    () => [...ws.pages].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 6),
    [ws.pages],
  );

  const recentItems: PaletteItem[] = React.useMemo(
    () =>
      recentPages.map((p) => ({
        key: `recent-${p.id}`,
        kind: "page",
        pageId: p.id,
        title: p.title || "未命名",
        path: pathOf(ws.pages, p.parentId) || "顶层页面",
        icon: <FileText size={17} />,
        meta: formatRelative(p.updatedAt),
      })),
    [recentPages, ws.pages],
  );

  const actionItems: PaletteItem[] = React.useMemo(() => {
    if (!ws.canEdit) return [];
    return [
      {
        key: "action-new",
        kind: "action",
        action: "new",
        title: "新建页面",
        path: "创建一张新的空白页面",
        icon: <Plus size={17} />,
      },
      {
        key: "action-trash",
        kind: "action",
        action: "trash",
        title: "打开回收站",
        path: "查看或恢复最近删除的页面",
        icon: <Trash2 size={17} />,
      },
      ...(ws.user.role === "owner"
        ? [
            {
              key: "action-backup",
              kind: "action" as const,
              action: "backup" as const,
              title: "下载完整备份",
              path: "生成并下载整个工作区的 SQLite 备份",
              icon: <DatabaseBackup size={17} />,
            },
          ]
        : []),
    ];
  }, [ws.canEdit, ws.user.role]);

  const resultItems: PaletteItem[] = React.useMemo(
    () =>
      results.map((r) => ({
        key: `result-${r.id}`,
        kind: "page",
        pageId: r.id,
        title: r.title || "未命名",
        path: pathOf(ws.pages, r.parentId) || "顶层页面",
        snippet: r.snippet,
        icon: <FileText size={17} />,
        terms,
        meta: formatRelative(r.updatedAt),
      })),
    [results, terms, ws.pages],
  );

  const items = query.trim() ? resultItems : [...recentItems, ...actionItems];

  React.useEffect(() => {
    if (!open) return;
    setQuery("");
    setResults([]);
    setTerms([]);
    setSearching(false);
    setSearched(false);
    setError("");
    setSelected(0);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusTimer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 30);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  React.useEffect(() => {
    if (!open) return;
    const q = query.trim();
    if (!q) {
      seqRef.current += 1;
      setResults([]);
      setTerms([]);
      setSearching(false);
      setSearched(false);
      setError("");
      setSelected(0);
      return;
    }
    const seq = ++seqRef.current;
    setSearching(true);
    setError("");
    const timer = window.setTimeout(async () => {
      try {
        const data = await api<{ terms: string[]; results: SearchResult[] }>(
          `/api/search?q=${encodeURIComponent(q)}&limit=18`,
        );
        if (seq !== seqRef.current) return;
        setTerms(data.terms || []);
        setResults(data.results || []);
        setSearched(true);
        setSelected(0);
      } catch (err) {
        if (seq !== seqRef.current) return;
        setError(errorMessage(err));
        setResults([]);
        setSearched(true);
      } finally {
        if (seq === seqRef.current) setSearching(false);
      }
    }, 160);
    return () => window.clearTimeout(timer);
  }, [query, open]);

  React.useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${selected}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [selected, open, items.length]);

  if (!open) return null;

  function execute(item: PaletteItem | undefined) {
    if (!item) return;
    if (item.kind === "page" && item.pageId) {
      onClose();
      navigate(`/app/pages/${item.pageId}`);
      return;
    }
    if (item.action === "new") {
      onClose();
      void ws.createPage();
    } else if (item.action === "trash") {
      onClose();
      ws.openTrashModal();
    } else if (item.action === "backup") {
      onClose();
      void downloadSiteBackup()
        .then((filename) => toast.success(`备份已生成并开始下载：${filename}`))
        .catch((err) => toast.error(errorMessage(err)));
    }
  }

  function onInputKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (items.length) setSelected((i) => (i + 1) % items.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (items.length) setSelected((i) => (i - 1 + items.length) % items.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      execute(items[selected]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  }

  const renderItem = (item: PaletteItem, index: number) => (
    <button
      key={item.key}
      type="button"
      role="option"
      aria-selected={index === selected}
      data-idx={index}
      className={`cmdk-item ${index === selected ? "selected" : ""} ${item.kind === "action" ? "is-action" : ""}`}
      onMouseMove={() => {
        if (selected !== index) setSelected(index);
      }}
      onClick={() => execute(item)}
    >
      <span className={`cmdk-item-icon ${item.kind === "action" ? "action" : ""}`}>{item.icon}</span>
      <span className="cmdk-item-main">
        <span className="cmdk-item-title">
          <Highlight text={item.title} terms={item.terms} />
        </span>
        {item.snippet ? (
          <span className="cmdk-item-snippet">
            <Highlight text={item.snippet} terms={item.terms} />
          </span>
        ) : null}
        <span className="cmdk-item-path">{item.path}</span>
      </span>
      <span className="cmdk-item-side">
        {item.meta && (
          <span className="cmdk-item-meta">
            <Clock3 size={12} /> {item.meta}
          </span>
        )}
        {index === selected && <CornerDownLeft size={15} className="cmdk-item-enter" />}
      </span>
    </button>
  );

  const trimmed = query.trim();
  const recentOffset = 0;
  const actionOffset = recentItems.length;

  return createPortal(
    <div
      className="cmdk-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="cmdk-card" role="dialog" aria-modal="true" aria-label="搜索与快捷命令">
        <div className="cmdk-search">
          <Search size={19} className="cmdk-search-icon" />
          <input
            ref={inputRef}
            className="cmdk-input"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelected(0);
            }}
            onKeyDown={onInputKeyDown}
            placeholder="搜索页面标题和正文…"
            aria-label="搜索页面标题和正文"
            autoComplete="off"
            spellCheck={false}
            maxLength={120}
          />
          {searching ? (
            <Spinner size={17} />
          ) : query ? (
            <button
              type="button"
              className="cmdk-clear"
              aria-label="清空搜索"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
            >
              <X size={15} />
            </button>
          ) : (
            <kbd className="cmdk-kbd">Esc</kbd>
          )}
        </div>

        <div className="cmdk-list" role="listbox" ref={listRef}>
          {!trimmed ? (
            <>
              {recentItems.length > 0 && (
                <>
                  <div className="cmdk-section-label">最近编辑</div>
                  {recentItems.map((item, i) => renderItem(item, recentOffset + i))}
                </>
              )}
              {actionItems.length > 0 && (
                <>
                  <div className="cmdk-section-label">快捷操作</div>
                  {actionItems.map((item, i) => renderItem(item, actionOffset + i))}
                </>
              )}
              {recentItems.length === 0 && actionItems.length === 0 && (
                <div className="cmdk-state">
                  <FolderOpen size={20} /> 工作区里还没有页面
                </div>
              )}
            </>
          ) : searching && resultItems.length === 0 ? (
            <div className="cmdk-state">
              <Spinner size={18} /> 正在搜索…
            </div>
          ) : error ? (
            <div className="cmdk-state error">{error}</div>
          ) : searched && resultItems.length === 0 ? (
            <div className="cmdk-empty">
              <span className="cmdk-empty-icon">
                <Search size={21} />
              </span>
              <strong>没有找到「{trimmed}」</strong>
              <p>试试页面标题或正文里的其他关键词，多个词用空格分隔。</p>
            </div>
          ) : (
            <>
              {resultItems.length > 0 && (
                <div className="cmdk-section-label">
                  找到 {resultItems.length} 个页面{ws.pages.length > 0 ? ` · 共 ${ws.pages.length} 个页面` : ""}
                </div>
              )}
              {resultItems.map((item, i) => renderItem(item, i))}
            </>
          )}
        </div>

        <div className="cmdk-foot">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> 选择
          </span>
          <span>
            <kbd>↵</kbd> 打开
          </span>
          <span>
            <kbd>Esc</kbd> 关闭
          </span>
          <span className="cmdk-foot-brand">SuperDoc 搜索</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
