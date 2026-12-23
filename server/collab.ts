import { Server } from "@hocuspocus/server";
import * as Y from "yjs";
import { createHash } from "node:crypto";
import { config } from "./config";
import { db, now, type PageRow, type Role } from "./db";
import { getRuntimeSettings } from "./settings";
import { findShareByToken, parseCookies, randomId, userFromToken } from "./security";
import { extractPlainTextFromDoc, extractPlainTextFromState, replaceDocFromState } from "./ytext";
import {
  recordCollabAwareness,
  recordCollabChange,
  recordCollabLoad,
  recordCollabStore,
} from "./diagnostics";
import { canReadPublicPage, publicExpiredCollabError } from "./publicValidity";

export type VersionReason = "auto" | "manual" | "before_restore";

function hashVersionState(state: Uint8Array | Buffer): string {
  return createHash("sha256").update(state).digest("hex");
}

export function insertVersionRecord(
  pageId: string,
  title: string,
  state: Buffer | Uint8Array,
  reason: VersionReason,
  createdBy: string | null,
  precomputedHash?: string,
): string {
  const id = randomId();
  const buf = Buffer.from(state);
  const stateHash = precomputedHash ?? hashVersionState(buf);
  const t = now();
  db.transaction(() => {
    db.prepare(
      "INSERT INTO page_versions (id, page_id, title, state, reason, created_by, created_at, size_bytes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(id, pageId, title || "未命名", buf, reason, createdBy, t, buf.length);
    db.prepare("INSERT INTO page_version_hashes (version_id, page_id, state_hash, created_at) VALUES (?, ?, ?, ?)").run(id, pageId, stateHash, t);
    const old = db
      .prepare("SELECT id FROM page_versions WHERE page_id = ? ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?")
      .all(pageId, getRuntimeSettings().versionLimit) as { id: string }[];
    const del = db.prepare("DELETE FROM page_versions WHERE id = ?");
    for (const row of old) del.run(row.id);
  })();
  return id;
}

function upsertStoredState(pageId: string, state: Buffer, text: string, t: number) {
  db.prepare(
    `INSERT INTO yjs_docs (page_id, state, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(page_id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at`,
  ).run(pageId, state, t);
  db.prepare("UPDATE pages SET updated_at = ? WHERE id = ? AND deleted_at IS NULL").run(t, pageId);
  db.prepare(
    `INSERT INTO page_search (page_id, text, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(page_id) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at`,
  ).run(pageId, text, t);
}

/** Latest content for a page, preferring the live in-memory Y.Doc over the debounced DB copy. */
export function getCurrentPageState(pageId: string): Buffer {
  try {
    const doc = (collabServer.hocuspocus as any).documents?.get?.(pageId);
    if (doc) return Buffer.from(Y.encodeStateAsUpdate(doc));
  } catch {
    /* fall through to database */
  }
  const row = db.prepare("SELECT state FROM yjs_docs WHERE page_id = ?").get(pageId) as { state: Buffer } | undefined;
  if (row?.state?.length) return Buffer.from(row.state);
  const empty = new Y.Doc();
  const buf = Buffer.from(Y.encodeStateAsUpdate(empty));
  empty.destroy();
  return buf;
}

/**
 * Apply a historical snapshot to the live document (broadcast to all connected clients) or,
 * if the page is not loaded, persist it directly. Returns whether a live doc was updated.
 */
export function applyRestoredState(pageId: string, snapshotState: Uint8Array | Buffer): { live: boolean } {
  const t = now();
  let doc: any = null;
  try {
    doc = (collabServer.hocuspocus as any).documents?.get?.(pageId) || null;
  } catch {
    doc = null;
  }
  if (doc) {
    replaceDocFromState(doc, snapshotState);
    const state = Buffer.from(Y.encodeStateAsUpdate(doc));
    db.transaction(() => upsertStoredState(pageId, state, extractPlainTextFromDoc(doc), t))();
    // The restore is already committed to SQLite here; tell connected clients it is persisted.
    try {
      doc.broadcastStateless?.(JSON.stringify({ type: "pageberth:stored", pageId, updatedAt: t }));
    } catch {
      /* best-effort notification */
    }
    return { live: true };
  }
  const state = Buffer.from(snapshotState);
  db.transaction(() => upsertStoredState(pageId, state, extractPlainTextFromState(state), t))();
  return { live: false };
}

/** Broadcast a small JSON metadata message to everyone currently connected to a page. */
export function broadcastToPage(pageId: string, message: Record<string, unknown>): void {
  try {
    const doc = (collabServer.hocuspocus as any).documents?.get?.(pageId);
    doc?.broadcastStateless?.(JSON.stringify(message));
  } catch {
    /* not started or no live document */
  }
}

export interface CollabContext {
  kind: "member" | "share";
  pageId: string;
  role: Role | "view" | "edit";
  name: string;
  color: string;
  userId?: string;
  shareId?: string;
}

const COLORS = ["#d97757", "#4f8f7b", "#6b7fd7", "#c25d8f", "#b08934", "#3c8fb5"];
function pickColor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return COLORS[h % COLORS.length];
}

function livePage(pageId: string): PageRow | null {
  const p = db
    .prepare("SELECT * FROM pages WHERE id = ? AND deleted_at IS NULL AND moderation_status = 'active'")
    .get(pageId) as PageRow | undefined;
  return p ?? null;
}

function sharePathToken(pathname: string): string | null {
  const m = /^\/s\/([^/]+)\/collab\/?$/.exec(pathname);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return m[1];
  }
}

export const collabServer = new Server<CollabContext>({
  port: config.collabPort,
  address: "127.0.0.1",
  quiet: true,
  // Trailing debounce saves once typing pauses; maxDebounce is the hard upper bound between
  // SQLite checkpoints during continuous typing (relay to collaborators stays real-time).
  debounce: config.collabDebounceMs,
  maxDebounce: Math.max(config.collabDebounceMs, config.collabMaxDebounceMs),
  unloadImmediately: true,
  async onAuthenticate({ request, documentName, requestHeaders, connectionConfig }) {
    const url = new URL(request.url, "http://internal.local");
    const cookies = parseCookies(requestHeaders.get("cookie") ?? undefined);
    const pathToken = sharePathToken(url.pathname);

    if (pathToken !== null) {
      // Share rooms trust only the share cookie bound to the token in the URL path.
      if (cookies.sd_share !== pathToken) throw new Error("Share session missing");
      const share = findShareByToken(pathToken);
      if (!share) throw new Error("Share link is inactive");
      if (documentName !== share.page_id) throw new Error("Document mismatch");
      const sharedPage = livePage(share.page_id);
      if (!sharedPage) throw new Error("Page unavailable");
      if (!canReadPublicPage(sharedPage)) throw publicExpiredCollabError();
      // View links are read-only; edit links are an owner-issued capability to write this page.
      connectionConfig.readOnly = share.role === "view";
      return {
        kind: "share",
        pageId: share.page_id,
        shareId: share.id,
        role: share.role,
        name: share.role === "view" ? "只读访客" : "协作访客",
        color: pickColor(share.id),
      } satisfies CollabContext;
    }

    if (url.pathname === "/collab" || url.pathname === "/collab/") {
      const user = userFromToken(cookies.sd_session);
      if (!user) throw new Error("Not signed in");
      const memberPage = livePage(documentName);
      // Private pages are accessible only to their owner. System administrators get no bypass.
      if (documentName !== memberPage?.id || memberPage.owner_id !== user.id) throw new Error("Page unavailable");
      connectionConfig.readOnly = false;
      return {
        kind: "member",
        pageId: documentName,
        userId: user.id,
        role: user.role,
        name: user.name,
        color: pickColor(user.id),
      } satisfies CollabContext;
    }

    throw new Error("Unknown collaboration endpoint");
  },
  async onLoadDocument({ document, documentName }) {
    const startedAt = performance.now();
    const row = db.prepare("SELECT state FROM yjs_docs WHERE page_id = ?").get(documentName) as
      | { state: Buffer }
      | undefined;
    const stateBytes = row?.state?.length ?? 0;
    let ok = false;
    try {
      if (row?.state?.length) {
        Y.applyUpdate(document, new Uint8Array(row.state));
      }
      ok = true;
      return document;
    } finally {
      recordCollabLoad({ documentName, ok, totalMs: performance.now() - startedAt, stateBytes });
    }
  },
  async onChange({ documentName, update, connection }) {
    recordCollabChange(documentName, update?.byteLength ?? 0, Boolean(connection));
  },
  async onAwarenessUpdate({ documentName }) {
    recordCollabAwareness(documentName);
  },
  async onStoreDocument({ document, documentName, clientsCount, lastContext }) {
    // Never resurrect a page that was deleted while its document was still loaded.
    const page = livePage(documentName);
    if (!page) return;
    const startedAt = performance.now();
    let encodedAt = startedAt;
    let extractedAt = startedAt;
    let dbWrittenAt = startedAt;
    let versionMs = 0;
    let stateBytes = 0;
    let ok = false;
    try {
      const state = Buffer.from(Y.encodeStateAsUpdate(document));
      stateBytes = state.length;
      encodedAt = performance.now();
      const t = now();
      // Keep the full-text index warm for the command palette / search API.
      const text = extractPlainTextFromDoc(document);
      extractedAt = performance.now();
      db.transaction(() => upsertStoredState(documentName, state, text, t))();
      dbWrittenAt = performance.now();
      ok = true;
      // History snapshots: first edit, every N minutes of active editing, and whenever the last
      // collaborator leaves (clientsCount === 0). Identical consecutive states are skipped.
      const versionStartedAt = performance.now();
      try {
        let latest = db
          .prepare("SELECT version_id, state_hash, created_at FROM page_version_hashes WHERE page_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1")
          .get(documentName) as { version_id: string; state_hash: string; created_at: number } | undefined;
        if (!latest) {
          // Older versions predate the side table: read the latest BLOB once, hash it, and cache
          // the hash so subsequent autosaves only touch these small index rows.
          const legacy = db
            .prepare("SELECT id, state, created_at FROM page_versions WHERE page_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1")
            .get(documentName) as { id: string; state: Buffer; created_at: number } | undefined;
          if (legacy?.state) {
            const hash = hashVersionState(legacy.state);
            db.prepare("INSERT INTO page_version_hashes (version_id, page_id, state_hash, created_at) VALUES (?, ?, ?, ?)").run(
              legacy.id,
              documentName,
              hash,
              legacy.created_at,
            );
            latest = { version_id: legacy.id, state_hash: hash, created_at: legacy.created_at };
          }
        }
        const currentHash = hashVersionState(state);
        const same = latest ? latest.state_hash === currentHash : false;
        const versionIntervalMs = getRuntimeSettings().versionIntervalMs;
        const due =
          !latest ||
          versionIntervalMs === 0 ||
          clientsCount === 0 ||
          t - latest.created_at >= versionIntervalMs;
        if (!same && due) {
          const createdBy = (lastContext as any)?.userId ?? null;
          insertVersionRecord(documentName, page.title, state, "auto", createdBy, currentHash);
        }
      } catch (e) {
        console.error("snapshot failed", e);
      } finally {
        versionMs = performance.now() - versionStartedAt;
      }
      // Authoritative persistence receipt: only after SQLite has committed do connected clients
      // switch from "正在保存…" to "已保存", using the server timestamp for "最后更新".
      try {
        document.broadcastStateless(JSON.stringify({ type: "pageberth:stored", pageId: documentName, updatedAt: t }));
      } catch (e) {
        console.error("store receipt broadcast failed", e);
      }
    } finally {
      const finishedAt = performance.now();
      recordCollabStore({
        documentName,
        clientsCount,
        ok,
        totalMs: finishedAt - startedAt,
        encodeMs: Math.max(0, encodedAt - startedAt),
        extractMs: Math.max(0, extractedAt - encodedAt),
        dbWriteMs: Math.max(0, dbWrittenAt - extractedAt),
        versionMs,
        stateBytes,
      });
    }
  },
});

/** Live connection counts and outgoing WebSocket buffering, sampled by diagnostics. */
export function getCollabLiveRooms(): Array<{
  name: string;
  connections: number;
  editors: number;
  readers: number;
  wsBufferedBytes: number;
}> {
  const out: Array<{ name: string; connections: number; editors: number; readers: number; wsBufferedBytes: number }> = [];
  try {
    for (const [name, doc] of collabServer.hocuspocus.documents) {
      let connections = 0;
      let editors = 0;
      let readers = 0;
      let wsBufferedBytes = 0;
      const conns = (doc as any).getConnections?.() ?? [];
      for (const conn of conns as any[]) {
        connections += 1;
        if (conn?.readOnly) readers += 1;
        else editors += 1;
        try {
          const buffered = Number(conn?.webSocket?.bufferedAmount ?? 0);
          if (Number.isFinite(buffered) && buffered > 0) wsBufferedBytes += buffered;
        } catch {
          /* a closing socket may reject the getter */
        }
      }
      out.push({ name, connections, editors, readers, wsBufferedBytes });
    }
  } catch {
    /* diagnostics must never affect collaboration */
  }
  return out;
}

let started = false;

export async function startCollab(): Promise<void> {
  if (started) return;
  started = true;
  await collabServer.listen(config.collabPort);
}

export async function stopCollab(): Promise<void> {
  if (!started) return;
  started = false;
  await collabServer.destroy();
}

/** Close every live socket on a page (share revoked/rotated, page deleted, role changed). */
export function disconnectPage(pageId: string): void {
  try {
    collabServer.hocuspocus.closeConnections(pageId);
  } catch {
    /* not started or nothing to close */
  }
}

/** Close every live document connection (used when a member's role or password changes). */
export function disconnectAll(): void {
  try {
    collabServer.hocuspocus.closeConnections();
  } catch {
    /* not started or nothing to close */
  }
}
