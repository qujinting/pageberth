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

export type CollabStatus = "connecting" | "synced" | "reconnecting" | "error";

export interface DocEditorApi {
  blocksToMarkdown: () => string;
  blocksToHTML: () => string;
  getBlocks: () => any[];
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
  apiRef?: React.MutableRefObject<DocEditorApi | null>;
}

const ASSET_SCHEME = "superdoc-asset://";
const FONT_STACK = '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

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

export function DocEditor({ pageId, mode, shareToken, role, user, theme, onPresence, onStatus, onAuthError, onError, apiRef }: DocEditorProps) {
  const canEdit = role === "owner" || role === "editor" || role === "edit";
  const voterKey = `${mode === "member" ? "u" : "g"}:${user.id}`;
  const cb = React.useRef({ onPresence, onStatus, onAuthError, onError });
  cb.current = { onPresence, onStatus, onAuthError, onError };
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
    } as any),
    [collab],
  );
  editor.isEditable = canEdit;

  React.useEffect(() => {
    // Parent state updates must happen after commit, not while DocEditor renders
    // (provider construction / initial awareness emission previously ran in useMemo).
    collab.provider.setAwarenessField("user", {
      id: identity.current.id,
      name: identity.current.name,
      color: identity.current.color,
      device: identity.current.device,
    });
    cb.current.onStatus?.("connecting");
    collab.schedulePresence();
    return () => {
      collab.cancelPresence();
      collab.provider.destroy();
      collab.ydoc.destroy();
      cb.current.onPresence?.([]);
    };
  }, [collab]);

  React.useEffect(() => {
    if (!apiRef) return;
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
    };
    apiRef.current = api;
    return () => {
      if (apiRef.current === api) apiRef.current = null;
    };
  }, [editor, apiRef]);

  return (
    <EditorUiContext.Provider value={{ theme, canEdit, voterKey, mode, role }}>
      <div className={`sd-editor ${canEdit ? "" : "is-readonly"}`}>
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
