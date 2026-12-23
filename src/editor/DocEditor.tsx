import * as React from "react";
import { BlockNoteView } from "@blocknote/mantine";
import "@blocknote/mantine/style.css";
import { BlockNoteContext, SuggestionMenuController, useCreateBlockNote } from "@blocknote/react";
import { withCollaboration } from "@blocknote/core/yjs";
import { zh } from "@blocknote/core/locales";
import { HocuspocusProvider } from "@hocuspocus/provider";
import * as Y from "yjs";
import type { PresenceUser, Role, ShareRole } from "../types";
import { EditorUiContext } from "./context";
import {
  blocksForMarkdownExport,
  docSchema,
  filterSuggestionItems,
  getSlashItems,
  prepareExportImages,
  restoreExportImages,
} from "./blocks";
import { htmlTableToTsv, isTableCopySelection } from "./tableCopy";
import { MAX_PASTED_COLS, MAX_PASTED_ROWS, parseSpreadsheetClipboard, spreadsheetToTableBlock } from "./tablePaste";

export type CollabStatus = "connecting" | "synced" | "reconnecting" | "error";

export interface DocEditorApi {
  blocksToMarkdown: () => string;
  blocksToHTML: () => string;
  getBlocks: () => any[];
  /**
   * Populate a freshly created, still-empty page with template blocks.
   * Returns false if the document already has content (never overwrites user edits).
   */
  applyTemplate: (blocks: any[]) => boolean;
}

export interface DocEditorProps {
  pageId: string;
  mode: "member" | "share";
  shareToken?: string;
  role: Role | ShareRole;
  user: { id: string; name: string; color: string; device?: string };
  theme: "light" | "dark";
  onPresence?: (users: PresenceUser[]) => void;
  onStatus?: (status: CollabStatus) => void;
  onAuthError?: (reason: string) => void;
  onError?: (message: string) => void;
  /** Fired when the local user changes document content (remote sync updates are excluded). */
  onLocalChange?: () => void;
  /** Fired when an update from another collaborator has been applied to this document. */
  onRemoteChange?: () => void;
  /** Fired after the collaboration server has committed the document to SQLite. */
  onStored?: (updatedAt: number) => void;
  /** Fired when another collaborator renames the current page or an admin changes its public expiry. */
  onRemotePage?: (meta: { title: string; updatedAt: number; publicExpiresAt?: number | null }) => void;
  apiRef?: React.MutableRefObject<DocEditorApi | null>;
}

const ASSET_SCHEME = "superdoc-asset://";
const FONT_STACK = '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

function blockInlineText(content: any): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part: any) => {
      if (typeof part === "string") return part;
      if (part?.type === "text") return part.text || "";
      if (Array.isArray(part?.content)) return blockInlineText(part.content);
      return "";
    })
    .join("");
}

/**
 * Convert spreadsheet clipboard TSV (Excel / WPS / Google Sheets) into a native BlockNote table.
 * Email/chat tables with normal HTML but no tab-separated plain text, images/files, and pastes
 * inside an existing table cell continue through BlockNote's default paste pipeline.
 */
function handleSpreadsheetPaste(ctx: any, notify?: (message: string) => void): boolean | undefined {
  try {
    const event: ClipboardEvent | undefined = ctx?.event;
    const target: any = ctx?.editor;
    const dt = event?.clipboardData;
    if (!event || !target?.isEditable || !dt) return undefined;
    if (dt.files && dt.files.length > 0) return undefined;
    const plain = dt.getData("text/plain") || "";
    if (!plain) return undefined;
    const grid = parseSpreadsheetClipboard(plain);
    if (!grid) return undefined;
    const block = target.getTextCursorPosition?.()?.block;
    // Inside a table, keep native cell-paste behavior instead of nesting a new table.
    if (!block || block.type === "table") return undefined;
    if (grid.rows.length > MAX_PASTED_ROWS || grid.cols > MAX_PASTED_COLS) {
      notify?.(`一次最多粘贴 ${MAX_PASTED_ROWS} 行 × ${MAX_PASTED_COLS} 列，请缩小复制范围后分批粘贴`);
      event.preventDefault();
      return true;
    }
    const tableBlock = spreadsheetToTableBlock(grid);
    const trailingParagraph = { type: "paragraph", content: [] };
    const isBlankParagraph =
      block.type === "paragraph" &&
      blockInlineText(block.content).trim() === "" &&
      (!block.children || block.children.length === 0);
    let inserted: any[] = [];
    if (isBlankParagraph) {
      const result = target.replaceBlocks([block.id], [tableBlock, trailingParagraph]);
      inserted = result?.insertedBlocks || [];
    } else {
      inserted = target.insertBlocks([tableBlock, trailingParagraph], block.id, "after") || [];
    }
    event.preventDefault();
    const trailing = inserted[inserted.length - 1];
    if (trailing?.id) {
      try {
        target.setTextCursorPosition(trailing.id, "start");
      } catch {
        /* cursor placement is best-effort */
      }
    }
    return true;
  } catch (err) {
    console.error("spreadsheet paste failed", err);
    return undefined;
  }
}

const bnTheme = {
  light: {
    textColor: {
      placeholder: "#b3ada3",
      primary: "#2f2c29",
      menu: "#2f2c29",
      tooltip: "#f8f6f2",
      hovered: "#2f2c29",
      selected: "#ffffff",
      disabled: "#b8b2a8",
      muted: "#8a847a",
      secondary: "#6f6a63",
    },
    backgroundColor: {
      muted: "#f3efe9",
      editor: "transparent",
      menu: "#ffffff",
      tooltip: "#2f2c29",
      hovered: "#f4f0e9",
      selected: "#2f2c29",
      disabled: "#f3efe9",
    },
    border: { color: "#e8e3db", colorStrong: "#d8d1c6" },
    focusRing: { color: "#d97757" },
    fontFamily: { default: FONT_STACK },
    radius: { small: "5px", medium: "9px", large: "13px" },
    shadow: { default: "0 14px 40px rgba(47,44,41,0.15)", subtle: "0 3px 10px rgba(47,44,41,0.07)" },
    accent: { color: "#d97757" },
    success: { background: "#e8f3ec", color: "#3d7a5c" },
    warning: { color: "#b37a1f" },
    error: { color: "#b94a3c", background: "#fbe9e5" },
  },
  dark: {
    textColor: {
      placeholder: "#6f6a62",
      primary: "#ece8e1",
      menu: "#ece8e1",
      tooltip: "#f3efe9",
      hovered: "#ece8e1",
      selected: "#1e1c1a",
      disabled: "#6a655e",
      muted: "#928c83",
      secondary: "#b4aea4",
    },
    backgroundColor: {
      muted: "#2f2c29",
      editor: "transparent",
      menu: "#2a2826",
      tooltip: "#34312d",
      hovered: "#34312d",
      selected: "#ece8e1",
      disabled: "#34312d",
    },
    border: { color: "#34312d", colorStrong: "#4a4540" },
    focusRing: { color: "#e08b6c" },
    fontFamily: { default: FONT_STACK },
    radius: { small: "5px", medium: "9px", large: "13px" },
    shadow: { default: "0 16px 44px rgba(0,0,0,0.45)", subtle: "0 3px 10px rgba(0,0,0,0.25)" },
    accent: { color: "#e08b6c" },
    success: { background: "#24392f", color: "#8ac7a5" },
    warning: { color: "#e0b15f" },
    error: { color: "#f09184", background: "#3d2622" },
  },
};

export function DocEditor({
  pageId,
  mode,
  shareToken,
  role,
  user,
  theme,
  onPresence,
  onStatus,
  onAuthError,
  onError,
  onLocalChange,
  onRemoteChange,
  onStored,
  onRemotePage,
  apiRef,
}: DocEditorProps) {
  // Registered users edit their own pages; public visitors edit only when the owner issued an edit link.
  const canEdit = mode === "member" || role === "edit";
  const voterKey = `${mode === "member" ? "u" : "g"}:${user.id}`;
  const cb = React.useRef({ onPresence, onStatus, onAuthError, onError, onLocalChange, onRemoteChange, onStored, onRemotePage });
  cb.current = { onPresence, onStatus, onAuthError, onError, onLocalChange, onRemoteChange, onStored, onRemotePage };
  const wrapperRef = React.useRef<HTMLDivElement>(null);
  const identity = React.useRef<{ id: string; name: string; color: string; device?: string }>({
    id: user.id,
    name: user.name,
    color: user.color,
    device: user.device,
  });
  identity.current = { id: user.id, name: user.name, color: user.color, device: user.device };

  const collab = React.useMemo(() => {
    const ydoc = new Y.Doc();
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const path = mode === "share" ? `/s/${encodeURIComponent(shareToken || "")}/collab` : "/collab";
    const url = `${proto}//${window.location.host}${path}`;
    let failed = false;
    let presenceTimer: number | null = null;

    const emitPresence = () => {
      const out: PresenceUser[] = [];
      for (const [clientId, state] of provider.awareness!.getStates().entries()) {
        const u = (state as any)?.user;
        if (u && typeof u.name === "string") {
          out.push({
            clientId,
            id: typeof u.id === "string" ? u.id : undefined,
            name: u.name,
            color: typeof u.color === "string" ? u.color : identity.current.color,
            device: typeof u.device === "string" ? u.device : undefined,
            isSelf: clientId === ydoc.clientID,
          });
        }
      }
      // Keep ourselves visible even before the awareness state round-trips.
      if (!out.some((u) => u.isSelf)) {
        out.unshift({
          clientId: ydoc.clientID,
          id: identity.current.id,
          name: identity.current.name,
          color: identity.current.color,
          device: identity.current.device,
          isSelf: true,
        });
      }
      cb.current.onPresence?.(out);
    };
    // Awareness events can fire synchronously while BlockNote is still rendering.
    // Coalesce them onto a macrotask so parent setState always happens after commit.
    const schedulePresence = () => {
      if (presenceTimer !== null) return;
      presenceTimer = window.setTimeout(() => {
        presenceTimer = null;
        emitPresence();
      }, 0);
    };

    const provider = new HocuspocusProvider({
      url,
      name: pageId,
      document: ydoc,
      token: "",
      onSynced: ({ state }) => {
        if (failed) return;
        cb.current.onStatus?.(state ? "synced" : "connecting");
        schedulePresence();
      },
      onAuthenticated: () => {
        failed = false;
      },
      onAuthenticationFailed: ({ reason }) => {
        failed = true;
        cb.current.onStatus?.("error");
        cb.current.onAuthError?.(reason || "authentication failed");
      },
      onDisconnect: () => {
        if (!failed) cb.current.onStatus?.("reconnecting");
      },
      onClose: () => {
        // Hocuspocus v4 closes only the document connection (not the socket) when the
        // server revokes a share, deletes the page or changes a member's role. Ask the
        // still-open socket to authenticate again: an active share/member resumes syncing,
        // a revoked one receives permission-denied → onAuthenticationFailed.
        if (failed) return;
        cb.current.onStatus?.("reconnecting");
        window.setTimeout(() => {
          if (failed) return;
          void provider.authenticate().catch(() => undefined);
        }, 120);
      },
      onAwarenessChange: schedulePresence,
      onStateless: ({ payload }) => {
        try {
          const msg = JSON.parse(payload);
          if (msg?.type === "pageberth:stored" && Number.isFinite(msg.updatedAt)) {
            cb.current.onStored?.(msg.updatedAt);
          } else if (msg?.type === "pageberth:page" && typeof msg.title === "string" && Number.isFinite(msg.updatedAt)) {
            const meta: { title: string; updatedAt: number; publicExpiresAt?: number | null } = {
              title: msg.title,
              updatedAt: msg.updatedAt,
            };
            if (Object.prototype.hasOwnProperty.call(msg, "publicExpiresAt")) {
              if (msg.publicExpiresAt === null) meta.publicExpiresAt = null;
              else if (Number.isFinite(msg.publicExpiresAt)) meta.publicExpiresAt = msg.publicExpiresAt;
            }
            cb.current.onRemotePage?.(meta);
          }
        } catch {
          /* ignore non-JSON / unrelated stateless messages */
        }
      },
    });
    return {
      ydoc,
      provider,
      awareness: provider.awareness!,
      fragment: ydoc.getXmlFragment("document-store"),
      schedulePresence,
      cancelPresence: () => {
        if (presenceTimer !== null) window.clearTimeout(presenceTimer);
        presenceTimer = null;
      },
    };
  }, [pageId, mode, shareToken]);

  async function uploadFile(file: File): Promise<string> {
    const form = new FormData();
    form.append("file", file, file.name || "image");
    const endpoint =
      mode === "share" ? `/s/${encodeURIComponent(shareToken || "")}/api/assets` : `/api/assets?pageId=${encodeURIComponent(pageId)}`;
    let res: Response;
    try {
      res = await fetch(endpoint, { method: "POST", body: form, credentials: "same-origin" });
    } catch {
      const msg = "图片上传失败，请检查网络后重试";
      cb.current.onError?.(msg);
      throw new Error(msg);
    }
    if (!res.ok) {
      let msg = "图片上传失败";
      try {
        const data = await res.json();
        if (data?.message) msg = data.message;
      } catch {
        /* ignore */
      }
      cb.current.onError?.(msg);
      throw new Error(msg);
    }
    const data = (await res.json()) as { id: string };
    return `${ASSET_SCHEME}${data.id}`;
  }

  async function resolveFileUrl(url: string): Promise<string> {
    if (url.startsWith(ASSET_SCHEME)) {
      const id = url.slice(ASSET_SCHEME.length);
      return mode === "share"
        ? `/s/${encodeURIComponent(shareToken || "")}/api/assets/${encodeURIComponent(id)}/content`
        : `/api/assets/${encodeURIComponent(id)}/content`;
    }
    return url;
  }

  const editor: any = useCreateBlockNote(
    withCollaboration({
      schema: docSchema,
      dictionary: zh,
      collaboration: {
        fragment: collab.fragment,
        user: { id: identity.current.id, name: identity.current.name, color: identity.current.color, device: identity.current.device },
        provider: { awareness: collab.awareness },
        showCursorLabels: "activity",
      },
      uploadFile,
      resolveFileUrl,
      // Supplying a custom pasteHandler replaces BlockNote's built-in one, so every non-TSV paste
      // must explicitly fall back to defaultPasteHandler() to keep normal rich-text/HTML/Markdown paste.
      pasteHandler: (ctx: any) => {
        const handled = handleSpreadsheetPaste(ctx, (message) => cb.current.onError?.(message));
        if (handled === true) return true;
        return ctx.defaultPasteHandler();
      },
    } as any),
    [collab],
  );
  editor.isEditable = canEdit;

  React.useEffect(() => {
    if (!editor) return;
    // Remote Yjs sync is applied as editor updates too; exclude it so merely opening a page
    // never looks like a fresh edit. Only local typing/block changes drive the save indicator.
    const unsubscribe = editor.onChange?.(() => cb.current.onLocalChange?.(), false);
    return () => {
      if (typeof unsubscribe === "function") unsubscribe();
    };
  }, [editor]);

  React.useEffect(() => {
    // Parent state updates must happen after commit, not while DocEditor renders
    // (provider construction / initial awareness emission previously ran in useMemo).
    // Remote edits arrive as Y.Doc updates whose origin is the Hocuspocus provider. Ignore the
    // initial handshake / reconnect catch-up (provider not synced yet) so opening an old page
    // never looks like somebody just edited it.
    const onRemoteYUpdate = (_update: Uint8Array, origin: unknown) => {
      if (origin !== collab.provider || !collab.provider.synced) return;
      cb.current.onRemoteChange?.();
    };
    collab.ydoc.on("update", onRemoteYUpdate);
    collab.provider.setAwarenessField("user", {
      id: identity.current.id,
      name: identity.current.name,
      color: identity.current.color,
      device: identity.current.device,
    });
    cb.current.onStatus?.("connecting");
    collab.schedulePresence();
    return () => {
      collab.ydoc.off("update", onRemoteYUpdate);
      collab.cancelPresence();
      collab.provider.destroy();
      collab.ydoc.destroy();
      cb.current.onPresence?.([]);
    };
  }, [collab]);

  React.useEffect(() => {
    if (!apiRef) return;
    const stripIds = (list: any[]): any[] =>
      (Array.isArray(list) ? list : []).map((block) => {
        const { id: _drop, children, ...rest } = block || {};
        return { ...rest, children: stripIds(children || []) };
      });
    const api: DocEditorApi = {
      // Replace React custom blocks with standard blocks for the Markdown pass (lossy exporter).
      blocksToMarkdown: () => {
        const prepared = prepareExportImages(blocksForMarkdownExport(editor.document));
        return restoreExportImages(editor.blocksToMarkdownLossy(prepared.blocks), prepared.replacements);
      },
      blocksToHTML: () => {
        const prepared = prepareExportImages(editor.document);
        return restoreExportImages(editor.blocksToHTMLLossy(prepared.blocks), prepared.replacements);
      },
      getBlocks: () => editor.document,
      applyTemplate: (blocks: any[]) => {
        try {
          const current = editor.document || [];
          const isEmpty =
            current.length === 0 ||
            current.every(
              (b: any) =>
                b.type === "paragraph" &&
                blockInlineText(b.content).trim() === "" &&
                (!b.children || b.children.length === 0),
            );
          if (!isEmpty || !Array.isArray(blocks) || blocks.length === 0) return false;
          const ids = current.map((b: any) => b.id);
          const prepared = stripIds(blocks);
          if (ids.length) editor.replaceBlocks(ids, prepared);
          else editor.insertBlocks(prepared, current[0], "before");
          try {
            const last = editor.document?.[editor.document.length - 1];
            if (last) editor.setTextCursorPosition(last.id, "end");
          } catch {
            /* last block may not hold inline content */
          }
          return true;
        } catch (err) {
          console.error("apply template failed", err);
          return false;
        }
      },
    };
    apiRef.current = api;
    return () => {
      if (apiRef.current === api) apiRef.current = null;
    };
  }, [editor, apiRef]);

  React.useEffect(() => {
    // Runs in the bubble phase after ProseMirror has filled the clipboard with its table HTML.
    // Add TSV to text/plain for copied table cells / table blocks so spreadsheet apps split cells.
    const root = wrapperRef.current;
    if (!root || !editor) return;
    const onCopy = (event: ClipboardEvent) => {
      try {
        const dt = event.clipboardData;
        if (!dt) return;
        const state = (editor as any).prosemirrorState || (editor as any)._tiptapEditor?.state;
        if (!isTableCopySelection(state?.selection)) return;
        const html = dt.getData("text/html");
        if (!html) return;
        const tsv = htmlTableToTsv(html);
        if (tsv) dt.setData("text/plain", tsv);
      } catch (err) {
        console.error("table copy formatting failed", err);
      }
    };
    root.addEventListener("copy", onCopy);
    return () => root.removeEventListener("copy", onCopy);
  }, [editor]);

  return (
    <EditorUiContext.Provider value={{ theme, canEdit, voterKey, mode, role }}>
      <div className={`sd-editor ${canEdit ? "" : "is-readonly"}`} ref={wrapperRef}>
        <BlockNoteContext.Provider value={{ colorSchemePreference: theme }}>
          <BlockNoteView editor={editor} theme={bnTheme as any} editable={canEdit} slashMenu={false}>
            <SuggestionMenuController
              triggerCharacter="/"
              getItems={async (query) => filterSuggestionItems(getSlashItems(editor), query)}
            />
          </BlockNoteView>
        </BlockNoteContext.Provider>
      </div>
    </EditorUiContext.Provider>
  );
}
