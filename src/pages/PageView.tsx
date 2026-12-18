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
  CloudOff,
  Download,
  FileCode,
  FileText,
  History,
  Layers,
  LayoutTemplate,
  Lock,
  Menu,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Share2,
} from "lucide-react";
import { ApiError, api, errorMessage } from "../api";
import { useAuth } from "../auth";
import { ShareModal } from "../components/ShareModal";
import { SaveTemplateModal } from "../components/SaveTemplateModal";
import { Avatar, Spinner } from "../components/ui";
import { VersionHistoryModal } from "../components/VersionHistoryModal";
import { DocEditor, type CollabStatus, type DocEditorApi } from "../editor/DocEditor";
import { buildHtmlExport, buildJsonExport, buildMarkdownExport, downloadText, safeBaseName } from "../exporters";
import { manualSaveCooldownRemaining, noteManualSaveAttempt } from "../manualSave";
import { useToast } from "../toast";
import type { PageMeta, PresenceUser } from "../types";
import { useUnsavedChangesWarning } from "../unsavedChanges";
import { colorFor, formatRelative, useNow } from "../utils";
import { useWorkspace } from "../workspace-context";

type SaveState = "saved" | "editing" | "saving" | "error" | "offline";
type SectionSaveState = "saved" | "editing" | "saving" | "error";

const STATUS_LABEL: Record<CollabStatus, string> = {
  synced: "实时协同中",
  connecting: "正在连接…",
  reconnecting: "连接中断，重连中…",
  error: "连接已断开",
};

const TITLE_SAVE_DEBOUNCE_MS = 600;
// Matches the default server-side collaboration persistence debounce. Local edits stay in the
// "编辑中…" state during this window; only after it elapses do we show "正在保存…" awaiting the
// server's SQLite receipt.
const BODY_SAVE_QUIET_MS = 1000;
const BODY_STORE_ACK_TIMEOUT_MS = 15_000;

function formatExactTime(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export default function PageView() {
  const { pageId = "" } = useParams();
  const ws = useWorkspace();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation() as { state?: { isNew?: boolean; templateBlocks?: any[] } };
  const { refresh: refreshAuth, logout } = useAuth();
  const now = useNow();

  const [page, setPage] = React.useState<PageMeta | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [title, setTitle] = React.useState("");
  const [titleSaveState, setTitleSaveState] = React.useState<SectionSaveState>("saved");
  const [bodySaveState, setBodySaveState] = React.useState<SectionSaveState>("saved");
  const [shareOpen, setShareOpen] = React.useState(false);
  const [presence, setPresence] = React.useState<PresenceUser[]>([]);
  const [collabStatus, setCollabStatus] = React.useState<CollabStatus>("connecting");
  const [syncedPageId, setSyncedPageId] = React.useState<string | null>(null);
  const [collabError, setCollabError] = React.useState<string | null>(null);
  const [exportOpen, setExportOpen] = React.useState(false);
  const [historyOpen, setHistoryOpen] = React.useState(false);
  const [saveTemplateOpen, setSaveTemplateOpen] = React.useState(false);
  const [isOnline, setIsOnline] = React.useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  const [connectionInterrupted, setConnectionInterrupted] = React.useState(false);
  const [accessExpired, setAccessExpired] = React.useState(false);

  const editorApiRef = React.useRef<DocEditorApi | null>(null);
  const templateAppliedRef = React.useRef(false);
  const exportWrapRef = React.useRef<HTMLDivElement>(null);
  const titleRef = React.useRef<HTMLTextAreaElement>(null);
  const timerRef = React.useRef<number | null>(null);
  const titleSeqRef = React.useRef(0);
  const updatedAtRef = React.useRef(0);
  const bodyQuietTimerRef = React.useRef<number | null>(null);
  const bodySettleTimerRef = React.useRef<number | null>(null);
  const bodyDirtyRef = React.useRef(false);
  // Mirror of bodyDirtyRef for the leave-page guard. bodyDirtyRef tracks whether *local* edits
  // are still awaiting a persistence receipt; remote-only changes must not trigger this warning.
  const [bodyPendingSave, setBodyPendingSave] = React.useState(false);
  const lastLocalEditPerfRef = React.useRef(-Infinity);
  const savedRef = React.useRef("");
  const pendingRef = React.useRef<string | null>(null);
  const manualSaveInFlightRef = React.useRef(false);
  const historyOpenRef = React.useRef(false);
  historyOpenRef.current = historyOpen;
  const pageIdRef = React.useRef(pageId);
  pageIdRef.current = pageId;

  // Aggregate title HTTP saves and body Yjs persistence independently:
  // - local typing shows "编辑中…" (nothing is submitted yet);
  // - only when the idle window for the server debounce elapses does it switch to "正在保存…"
  //   while waiting for the SQLite receipt;
  // - errors stay visible until that channel succeeds, and pending edits while disconnected
  //   show "等待同步…" rather than claiming they are saved.
  const saveState: SaveState =
    titleSaveState === "error" || bodySaveState === "error"
      ? "error"
      : (bodySaveState === "editing" || bodySaveState === "saving") && (collabStatus !== "synced" || !isOnline)
        ? "offline"
        : titleSaveState === "saving" || bodySaveState === "saving"
          ? "saving"
          : titleSaveState === "editing" || bodySaveState === "editing"
            ? "editing"
            : "saved";

  // 标题走独立的 HTTP PATCH，正文走 Yjs/SQLite 回执；任一本地修改尚未确认保存就拦截浏览器离开。
  useUnsavedChangesWarning(titleSaveState !== "saved" || bodyPendingSave);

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
    setTitleSaveState("saved");
    setBodySaveState("saved");
    setAccessExpired(false);
    updatedAtRef.current = 0;
    bodyDirtyRef.current = false;
    setBodyPendingSave(false);
    lastLocalEditPerfRef.current = -Infinity;
    titleSeqRef.current += 1;
    setPresence([]);
    setCollabStatus("connecting");
    setSyncedPageId(null);
    setCollabError(null);
    templateAppliedRef.current = false;
    pendingRef.current = null;
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (bodyQuietTimerRef.current) {
      window.clearTimeout(bodyQuietTimerRef.current);
      bodyQuietTimerRef.current = null;
    }
    if (bodySettleTimerRef.current) {
      window.clearTimeout(bodySettleTimerRef.current);
      bodySettleTimerRef.current = null;
    }

    api<{ page: PageMeta }>(`/api/pages/${encodeURIComponent(pageId)}`)
      .then((data) => {
        if (cancelled) return;
        setPage(data.page);
        setTitle(data.page.title);
        savedRef.current = data.page.title;
        pendingRef.current = null;
        updatedAtRef.current = data.page.updatedAt;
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
        } else if (err instanceof ApiError && err.code === "PUBLIC_EXPIRED") {
          setAccessExpired(true);
        } else {
          setLoadError(errorMessage(err));
        }
      });

    return () => {
      cancelled = true;
      titleSeqRef.current += 1;
      if (timerRef.current) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (bodyQuietTimerRef.current) {
        window.clearTimeout(bodyQuietTimerRef.current);
        bodyQuietTimerRef.current = null;
      }
      if (bodySettleTimerRef.current) {
        window.clearTimeout(bodySettleTimerRef.current);
        bodySettleTimerRef.current = null;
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

  // A page created from a template starts empty on the collaboration server. As soon as the
  // editor has synced and is ready, fill it once with the template's blocks. applyTemplate
  // refuses to overwrite a document that already has content, so a refresh or a second tab
  // can never duplicate or clobber edits.
  React.useEffect(() => {
    // Guard against the previous page's stale "synced" status: the new editor mounts while the
    // old state is still in this render, and inserting before its own sync could be overwritten.
    if (collabStatus !== "synced" || syncedPageId !== pageId || loading || !ws.canEdit) return;
    const blocks = location.state?.templateBlocks;
    if (!Array.isArray(blocks) || blocks.length === 0 || templateAppliedRef.current) return;
    const editorApi = editorApiRef.current;
    if (!editorApi) return;
    templateAppliedRef.current = true;
    editorApi.applyTemplate(blocks);
  }, [collabStatus, syncedPageId, loading, ws.canEdit, location.state, pageId]);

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

  // Auto-grow title textarea. Besides text changes, refit when the viewport/column width changes
  // and once the self-hosted document font slices finish loading (monospace glyphs are wider and
  // can turn a previously single-line title into two lines, especially on phones).
  React.useEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    let disposed = false;
    let lastWidth = el.clientWidth;
    const fit = () => {
      if (disposed) return;
      el.style.height = "auto";
      el.style.height = `${Math.max(48, el.scrollHeight)}px`;
      lastWidth = el.clientWidth;
    };
    fit();
    const onResize = () => fit();
    window.addEventListener("resize", onResize);
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => {
        if (el.clientWidth !== lastWidth) fit();
      });
      observer.observe(el);
    }
    const fonts = (document as any).fonts as FontFaceSet | undefined;
    if (fonts?.ready) void fonts.ready.then(() => fit()).catch(() => undefined);
    fonts?.addEventListener?.("loadingdone", fit);
    return () => {
      disposed = true;
      window.removeEventListener("resize", onResize);
      observer?.disconnect();
      fonts?.removeEventListener?.("loadingdone", fit);
    };
  }, [title, loading]);

  const commitTitle = React.useCallback(
    async (value: string): Promise<boolean> => {
      const clean = value.trim() || "未命名";
      const id = pageIdRef.current;
      if (!id) return false;
      // Every title PATCH gets a sequence number. Slow/out-of-order responses from an older
      // request must never overwrite a newer title, clear a newer pending edit, or move
      // "last updated" backwards.
      const seq = ++titleSeqRef.current;
      const pendingTitle = () => {
        const pending = pendingRef.current;
        return pending === null ? null : pending.trim() || "未命名";
      };
      if (clean === savedRef.current) {
        if (pageIdRef.current === id && seq === titleSeqRef.current) {
          const stillDirty = pendingTitle() !== null && pendingTitle() !== clean;
          if (!stillDirty) pendingRef.current = null;
          setTitleSaveState(stillDirty ? "editing" : "saved");
        }
        return true;
      }
      setTitleSaveState("saving");
      try {
        const data = await api<{ page: PageMeta }>(`/api/pages/${encodeURIComponent(id)}`, { method: "PATCH", json: { title: clean } });
        if (pageIdRef.current !== id || seq !== titleSeqRef.current) return true;
        savedRef.current = data.page.title;
        const pendingNow = pendingTitle();
        const hasNewerPending = pendingNow !== null && pendingNow !== data.page.title;
        if (!hasNewerPending) pendingRef.current = null;
        const mergedUpdatedAt = Math.max(updatedAtRef.current, data.page.updatedAt);
        updatedAtRef.current = mergedUpdatedAt;
        setPage((p) => (p ? { ...p, title: data.page.title, updatedAt: mergedUpdatedAt } : p));
        patchPage(id, { title: data.page.title, updatedAt: mergedUpdatedAt });
        setTitleSaveState(hasNewerPending ? "editing" : "saved");
        if (document.activeElement !== titleRef.current && (value.trim() === "" || clean !== value)) {
          setTitle(data.page.title);
        }
        return true;
      } catch (err) {
        if (pageIdRef.current !== id || seq !== titleSeqRef.current) return false;
        setTitleSaveState("error");
        toast.error(errorMessage(err));
        return false;
      }
    },
    [patchPage, toast],
  );

  function onTitleChange(e: React.ChangeEvent<HTMLTextAreaElement>) {
    if (!ws.canEdit) return;
    const value = e.target.value.replace(/\n/g, "");
    setTitle(value);
    pendingRef.current = value;
    setTitleSaveState("editing");
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void commitTitle(value);
    }, TITLE_SAVE_DEBOUNCE_MS);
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
    titleSeqRef.current += 1;
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (bodyQuietTimerRef.current) {
      window.clearTimeout(bodyQuietTimerRef.current);
      bodyQuietTimerRef.current = null;
    }
    if (bodySettleTimerRef.current) {
      window.clearTimeout(bodySettleTimerRef.current);
      bodySettleTimerRef.current = null;
    }
    bodyDirtyRef.current = false;
    setBodyPendingSave(false);
    lastLocalEditPerfRef.current = -Infinity;
    pendingRef.current = null;
    savedRef.current = updated.title;
    const mergedUpdatedAt = Math.max(updatedAtRef.current, updated.updatedAt);
    updatedAtRef.current = mergedUpdatedAt;
    setTitle(updated.title);
    setTitleSaveState("saved");
    setBodySaveState("saved");
    setPage((p) => (p ? { ...p, ...updated, updatedAt: mergedUpdatedAt } : { ...updated, updatedAt: mergedUpdatedAt }));
    patchPage(updated.id, { ...updated, updatedAt: mergedUpdatedAt });
  }

  const handleLocalChange = React.useCallback(() => {
    if (!ws.canEdit || !pageIdRef.current) return;
    // Do not claim to be saving on every keystroke: while the user is actively editing (and
    // during the server's idle debounce window) show "编辑中…". Only after the quiet window
    // elapses do we show "正在保存…" awaiting the server's SQLite receipt.
    lastLocalEditPerfRef.current = performance.now();
    bodyDirtyRef.current = true;
    setBodyPendingSave(true);
    if (bodySettleTimerRef.current) {
      window.clearTimeout(bodySettleTimerRef.current);
      bodySettleTimerRef.current = null;
    }
    setBodySaveState("editing");
    if (bodyQuietTimerRef.current) window.clearTimeout(bodyQuietTimerRef.current);
    bodyQuietTimerRef.current = window.setTimeout(() => {
      bodyQuietTimerRef.current = null;
      if (!bodyDirtyRef.current) return;
      // The server debounce window has elapsed; persistence is now due/in flight.
      setBodySaveState((state) => (state === "editing" ? "saving" : state));
    }, BODY_SAVE_QUIET_MS);
  }, [ws.canEdit]);

  const handleRemoteContentChange = React.useCallback(() => {
    if (!pageIdRef.current) return;
    // A collaborator's update is in the live document and queued for the next Hocuspocus store.
    // If we are not locally mid-edit, show "正在保存…" (or "等待同步…" while offline) until the
    // server confirms the commit; our own "编辑中…" state takes precedence meanwhile.
    if (!bodyDirtyRef.current) setBodySaveState("saving");
  }, []);

  const handleStored = React.useCallback(
    (storedAt: number) => {
      const id = pageIdRef.current;
      if (!id) return;
      if (Number.isFinite(storedAt) && storedAt > 0) {
        const next = Math.max(updatedAtRef.current, storedAt);
        updatedAtRef.current = next;
        setPage((p) => (p && p.id === id ? { ...p, updatedAt: next } : p));
        patchPage(id, { updatedAt: next });
      }
      if (!bodyDirtyRef.current) {
        setBodySaveState("saved");
        return;
      }
      const quietFor = performance.now() - lastLocalEditPerfRef.current;
      if (quietFor >= BODY_SAVE_QUIET_MS) {
        // Receipt arrived after the idle window: the persisted state includes the last edits.
        if (bodyQuietTimerRef.current) {
          window.clearTimeout(bodyQuietTimerRef.current);
          bodyQuietTimerRef.current = null;
        }
        if (bodySettleTimerRef.current) {
          window.clearTimeout(bodySettleTimerRef.current);
          bodySettleTimerRef.current = null;
        }
        bodyDirtyRef.current = false;
        setBodyPendingSave(false);
        setBodySaveState("saved");
      } else if (bodySettleTimerRef.current === null) {
        // A periodic maxDebounce checkpoint can land while the user is still typing. Record its
        // timestamp, keep "编辑中…", and settle only if typing stays quiet for the full window.
        // Any newer keystroke cancels this timer and keeps the dirty state until the next receipt.
        const remaining = Math.max(40, BODY_SAVE_QUIET_MS - quietFor);
        bodySettleTimerRef.current = window.setTimeout(() => {
          bodySettleTimerRef.current = null;
          if (!bodyDirtyRef.current) return;
          if (bodyQuietTimerRef.current) {
            window.clearTimeout(bodyQuietTimerRef.current);
            bodyQuietTimerRef.current = null;
          }
          bodyDirtyRef.current = false;
          setBodyPendingSave(false);
          setBodySaveState("saved");
        }, remaining);
      }
    },
    [patchPage],
  );

  const handleRemotePage = React.useCallback(
    (meta: { title: string; updatedAt: number; publicExpiresAt?: number | null }) => {
      const id = pageIdRef.current;
      if (!id) return;
      const next = Math.max(updatedAtRef.current, meta.updatedAt);
      updatedAtRef.current = next;
      const expiryPatch = meta.publicExpiresAt !== undefined ? { publicExpiresAt: meta.publicExpiresAt } : null;
      // Only an unsaved local title edit wins over the remote rename. Merely having the caret
      // parked in the title field (no pending changes) must not freeze the displayed title.
      const localTitleDirty = pendingRef.current !== null || titleSaveState === "saving" || titleSaveState === "editing";
      if (!localTitleDirty) {
        savedRef.current = meta.title;
        titleSeqRef.current += 1;
        setTitle(meta.title);
        setTitleSaveState("saved");
        setPage((p) => (p && p.id === id ? { ...p, title: meta.title, updatedAt: next, ...(expiryPatch || {}) } : p));
        patchPage(id, { title: meta.title, updatedAt: next, ...(expiryPatch || {}) });
      } else {
        setPage((p) => (p && p.id === id ? { ...p, updatedAt: next, ...(expiryPatch || {}) } : p));
        patchPage(id, { updatedAt: next, ...(expiryPatch || {}) });
      }
    },
    [patchPage, titleSaveState],
  );

  // If the collaboration socket is up and a store receipt still has not arrived, surface a
  // timeout error instead of spinning forever. A late receipt or any new edit clears it.
  React.useEffect(() => {
    if (bodySaveState !== "saving" || collabStatus !== "synced") return;
    const id = pageIdRef.current;
    const timer = window.setTimeout(() => {
      if (pageIdRef.current === id) {
        setBodySaveState((state) => (state === "saving" ? "error" : state));
      }
    }, BODY_STORE_ACK_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [bodySaveState, collabStatus, pageId]);

  const handleManualSave = React.useCallback(async () => {
    if (!ws.canEdit) {
      toast.info("当前为只读模式，无法手动保存版本");
      return;
    }
    const id = pageIdRef.current;
    if (!id) return;
    if (bodySaveState === "error" || ((bodySaveState === "editing" || bodySaveState === "saving") && collabStatus !== "synced")) {
      toast.info("正文尚未同步到服务器，请等待保存完成后再手动创建快照");
      return;
    }
    if (manualSaveInFlightRef.current) {
      toast.info("正在保存当前版本，请稍候…");
      return;
    }
    const remaining = manualSaveCooldownRemaining(id);
    if (remaining > 0) {
      toast.info(`保存过于频繁，请 ${Math.max(1, Math.ceil(remaining / 1000))} 秒后再试`);
      return;
    }
    manualSaveInFlightRef.current = true;
    noteManualSaveAttempt(id);
    try {
      // Flush a pending title edit first so the snapshot's title matches the saved page title.
      if (timerRef.current) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (pendingRef.current !== null) {
        const nextTitle = title.trim() ? title : "未命名";
        if (!title.trim()) setTitle("未命名");
        const titleSaved = await commitTitle(nextTitle);
        if (!titleSaved) return;
      }
      if (pageIdRef.current !== id) return;
      if (pendingRef.current !== null) {
        toast.info("标题仍在保存，请稍后再试");
        return;
      }
      const data = await api<{ version: { id: string; createdAt: number }; created: boolean }>(
        `/api/pages/${encodeURIComponent(id)}/versions`,
        { method: "POST" },
      );
      if (pageIdRef.current !== id) return;
      if (data.created) toast.success("已手动保存当前版本快照，可在历史版本中查看");
      else toast.info("当前内容已是最新快照");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      manualSaveInFlightRef.current = false;
    }
  }, [ws.canEdit, title, commitTitle, toast, bodySaveState, collabStatus]);

  React.useEffect(() => {
    // Override the browser's Save Page (HTML) shortcut with an app-level manual snapshot.
    // Ctrl/Cmd+V stays untouched so normal and spreadsheet paste keep working.
    const onManualSaveKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.altKey || e.shiftKey || !(e.ctrlKey || e.metaKey)) return;
      if (e.key.toLowerCase() !== "s" && e.code !== "KeyS") return;
      e.preventDefault();
      if (e.repeat) return;
      // While the history panel is open, its own shortcut handler saves through the panel so
      // the freshly created snapshot appears in the list immediately.
      if (historyOpenRef.current) return;
      void handleManualSave();
    };
    window.addEventListener("keydown", onManualSaveKey, true);
    return () => window.removeEventListener("keydown", onManualSaveKey, true);
  }, [handleManualSave]);

  React.useEffect(() => {
    // A title PATCH can fail while the network is down. Retry it automatically when the browser
    // comes back online instead of leaving "保存失败" until the user edits the title again.
    if (titleSaveState !== "error") return;
    const onOnline = () => {
      const pending = pendingRef.current;
      if (pending !== null) void commitTitle(pending);
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [titleSaveState, commitTitle]);

  React.useEffect(() => {
    const syncOnline = () => setIsOnline(navigator.onLine);
    const wentOffline = () => setIsOnline(false);
    const cameBackOnline = () => setIsOnline(true);
    window.addEventListener("online", cameBackOnline);
    window.addEventListener("offline", wentOffline);
    window.addEventListener("focus", syncOnline);
    document.addEventListener("visibilitychange", syncOnline);
    return () => {
      window.removeEventListener("online", cameBackOnline);
      window.removeEventListener("offline", wentOffline);
      window.removeEventListener("focus", syncOnline);
      document.removeEventListener("visibilitychange", syncOnline);
    };
  }, []);

  React.useEffect(() => {
    // Browser offline event is immediate; a dropped collaboration socket gets a short grace
    // period so a quick reconnect / re-authentication does not flash a warning needlessly.
    if (isOnline && collabStatus === "synced") {
      setConnectionInterrupted(false);
      return;
    }
    const timer = window.setTimeout(() => setConnectionInterrupted(true), isOnline ? 450 : 0);
    return () => window.clearTimeout(timer);
  }, [isOnline, collabStatus]);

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
  const saveLabel =
    saveState === "editing"
      ? "编辑中…"
      : saveState === "saving"
        ? "正在保存…"
        : saveState === "offline"
          ? "等待同步…"
          : saveState === "error"
            ? "保存失败"
            : "已保存";
  const collabDisplayStatus: CollabStatus = !isOnline ? "reconnecting" : collabStatus;
  const collabDisplayLabel = !isOnline ? "网络已断开" : STATUS_LABEL[collabStatus];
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

  // 非文档管理员打开着即将到期的页面时，本地准时收起正文；文档管理员（页面创建者）不受限制。
  // 这里必须按 createdBy 判断，不能按全局 owner 角色判断：系统管理员也会被到期规则挡在外面。
  React.useEffect(() => {
    if (!page || page.createdBy === ws.user.id) return;
    const deadline = page.publicExpiresAt;
    if (deadline === null || deadline === undefined) {
      setAccessExpired(false);
      return;
    }
    let cancelled = false;
    let timer: number | null = null;
    const check = () => {
      if (cancelled) return;
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        setAccessExpired(true);
        return;
      }
      setAccessExpired(false);
      timer = window.setTimeout(check, Math.min(remaining + 25, 2_147_483_647));
    };
    check();
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [page?.publicExpiresAt, page?.id, ws.user.role]);

  const children = React.useMemo(
    () =>
      ws.pages
        .filter((p) => p.parentId === pageId)
        .sort((a, b) => a.position - b.position || a.createdAt - b.createdAt),
    [ws.pages, pageId],
  );

  if (accessExpired) {
    return (
      <div className="page-view">
        <div className="page-scroll">
          <div className="page-error page-expired" role="alert">
            <span className="page-error-icon">
              <Lock size={28} />
            </span>
            <span className="page-expired-kicker">PUBLIC ACCESS ENDED</span>
            <h2>公开有效期已结束</h2>
            <p>这份文档目前仅文档管理员可以查看。如需继续访问，请联系文档管理员重新设置有效期或关闭有效期。</p>
            <button type="button" className="btn btn-primary" onClick={() => navigate("/app")}>
              <ArrowLeft size={16} /> 返回工作区
            </button>
          </div>
        </div>
      </div>
    );
  }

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
          <div className={`collab-pill status-${collabDisplayStatus}`} title={collabDisplayLabel}>
            <i />
            <span>{collabDisplayLabel}</span>
          </div>
          {page && (
            <div
              className={`topbar-save-meta save-${saveState}`}
              title={`${saveLabel} · 最后更新 ${formatExactTime(page.updatedAt)}`}
              aria-label={`${saveLabel}，最后更新 ${formatRelative(page.updatedAt, now)}`}
            >
              <span className={`save-state save-${saveState}`} aria-live="polite">
                {saveState === "saved" ? (
                  <Check size={13} />
                ) : saveState === "editing" ? (
                  <Pencil size={13} />
                ) : saveState === "saving" ? (
                  <span className="mini-spinner" />
                ) : saveState === "offline" ? (
                  <CloudOff size={13} />
                ) : (
                  <CircleAlert size={13} />
                )}
                <span className="save-state-label">{saveLabel}</span>
              </span>
              <span className="meta-dot topbar-save-dot">·</span>
              <span className="topbar-updated">
                <span className="updated-prefix">最后更新 </span>
                <span className="updated-ago">{formatRelative(page.updatedAt, now)}</span>
              </span>
            </div>
          )}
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
                {ws.canEdit && page && (
                  <>
                    <div className="export-menu-divider" role="separator" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setExportOpen(false);
                        setSaveTemplateOpen(true);
                      }}
                    >
                      <span className="export-menu-icon template">
                        <LayoutTemplate size={17} />
                      </span>
                      <span className="export-menu-text">
                        <strong>保存为模板…</strong>
                        <small>把当前页面存为团队模板，新建页面时一键复用</small>
                      </span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
          {page && page.createdBy === ws.user.id && (
            <button type="button" className="btn btn-share" onClick={() => setShareOpen(true)}>
              <Share2 size={15} /> 分享
            </button>
          )}
        </div>
      </header>

      <div className="page-scroll">
        {connectionInterrupted && !collabError && (
          <div className="collab-banner network-banner" role="alert">
            <CloudOff size={17} />
            <span>
              {!isOnline
                ? "网络已断开：正在编辑的内容仅暂存在本页，尚未保存到服务器。请勿刷新或关闭页面，恢复网络后会自动同步。"
                : "协作连接中断，正在重连…当前修改尚未保存到服务器，请勿刷新或关闭页面。"}
            </span>
          </div>
        )}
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
            {!ws.canEdit && (
              <div className="page-meta-row">
                <span className="readonly-pill">
                  <Lock size={12} /> 只读模式
                </span>
                <span className="viewer-tip">你可以阅读全部内容，编辑功能已关闭</span>
              </div>
            )}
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
                onStatus={(s) => {
                  setCollabStatus(s);
                  if (s === "synced") setSyncedPageId(pageId);
                  else setSyncedPageId((prev) => (prev === pageId ? null : prev));
                }}
                onLocalChange={handleLocalChange}
                onRemoteChange={handleRemoteContentChange}
                onStored={handleStored}
                onRemotePage={handleRemotePage}
                onAuthError={(reason) => {
                  if (String(reason || "").includes("PUBLIC_EXPIRED")) {
                    setAccessExpired(true);
                    return;
                  }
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
        <SaveTemplateModal
          open={saveTemplateOpen}
          pageTitle={displayTitle || page.title}
          getBlocks={() => editorApiRef.current?.getBlocks() ?? null}
          onClose={() => setSaveTemplateOpen(false)}
        />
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
