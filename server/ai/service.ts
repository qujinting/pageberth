import { config } from "../config";
import { db, now, type PageRow, type TemplateRow, type UserRow } from "../db";
import { getCurrentPageState, insertVersionRecord } from "../collab";
import { randomId } from "../security";
import { extractPlainTextFromState } from "../ytext";
import { BUILTIN_TEMPLATES } from "../../src/templates";
import { parseAuthoringHtml } from "./html-to-blocks";
import { authoringBlocksToState, stateToNativeBlocks, type NativeBlock } from "./native";

export class DocsError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = "DocsError";
  }
}

const LIKE_ESC = " ESCAPE '\\'";
function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, "\\$&");
}

function buildSnippet(text: string, terms: string[]): string {
  if (!text) return "";
  const lower = text.toLowerCase();
  let hit = -1;
  for (const t of terms) {
    const i = lower.indexOf(t.toLowerCase());
    if (i >= 0 && (hit < 0 || i < hit)) hit = i;
  }
  const maxLen = 120;
  if (hit < 0) return text.length > 160 ? text.slice(0, 159) + "…" : text;
  const start = Math.max(0, hit - 32);
  const end = Math.min(text.length, start + maxLen);
  return (start > 0 ? "…" : "") + text.slice(start, end) + (end < text.length ? "…" : "");
}

function pageUrl(pageId: string): string {
  return `${config.publicOrigin}/app/pages/${encodeURIComponent(pageId)}`;
}

/** The one authorization seam used by every MCP tool. Today it resolves the caller's own live pages. */
export function listReadablePages(user: Pick<UserRow, "id">): PageRow[] {
  return db
    .prepare("SELECT * FROM pages WHERE owner_id = ? AND deleted_at IS NULL AND moderation_status = 'active' ORDER BY position ASC, created_at ASC")
    .all(user.id) as PageRow[];
}

function readablePage(user: Pick<UserRow, "id">, pageId: string): PageRow {
  const page = listReadablePages(user).find((p) => p.id === pageId);
  if (!page) throw new DocsError("DOC_NOT_FOUND", "文档不存在、已被删除，或不在当前用户可读的文档列表中。");
  return page;
}

export function searchDocs(user: Pick<UserRow, "id">, rawQuery: string, rawLimit?: number) {
  const query = rawQuery.trim().slice(0, 120);
  const limit = Math.max(1, Math.min(20, Number.isFinite(rawLimit) ? Math.floor(rawLimit!) : 8));
  if (!query) return { query: "", results: [] };
  const terms = query.split(/\s+/).filter(Boolean).slice(0, 6);
  const where = terms.map(() => `(p.title LIKE ?${LIKE_ESC} OR COALESCE(s.text, '') LIKE ?${LIKE_ESC})`).join(" AND ");
  const params: unknown[] = [];
  for (const term of terms) {
    const pattern = `%${escapeLike(term)}%`;
    params.push(pattern, pattern);
  }
  params.push(user.id, `%${escapeLike(terms[0])}%`, limit);
  const rows = db
    .prepare(
      `SELECT p.*, COALESCE(s.text, '') AS search_text
       FROM pages p LEFT JOIN page_search s ON s.page_id = p.id
       WHERE p.deleted_at IS NULL AND ${where}
         AND p.owner_id = ? AND p.moderation_status = 'active'
       ORDER BY CASE WHEN p.title LIKE ?${LIKE_ESC} THEN 0 ELSE 1 END, p.updated_at DESC
       LIMIT ?`,
    )
    .all(...params) as (PageRow & { search_text: string })[];
  return {
    query,
    results: rows.map((row) => ({
      docId: row.id,
      title: row.title,
      snippet: buildSnippet(row.search_text || "", terms),
      updatedAt: row.updated_at,
      url: pageUrl(row.id),
    })),
  };
}

export function readDoc(user: Pick<UserRow, "id">, docId: string, rawOffset = 0, rawLimit = 20) {
  const page = readablePage(user, docId);
  const offset = Math.max(0, Number.isFinite(rawOffset) ? Math.floor(rawOffset) : 0);
  const limit = Math.max(1, Math.min(50, Number.isFinite(rawLimit) ? Math.floor(rawLimit) : 20));
  let blocks: NativeBlock[] = [];
  let readError: string | null = null;
  try {
    const state = getCurrentPageState(page.id);
    blocks = stateToNativeBlocks(state);
  } catch (err) {
    readError = err instanceof Error ? err.message : String(err);
  }
  if (readError) throw new DocsError("DOC_READ_FAILED", `读取文档原生块失败：${readError}`);
  const slice = blocks.slice(offset, offset + limit);
  return {
    document: {
      docId: page.id,
      title: page.title,
      parentId: page.parent_id,
      createdAt: page.created_at,
      updatedAt: page.updated_at,
      url: pageUrl(page.id),
    },
    format: "BlockNote native blocks",
    totalBlocks: blocks.length,
    offset,
    nextOffset: offset + slice.length < blocks.length ? offset + slice.length : null,
    blocks: slice,
  };
}

export function listTemplates(user: Pick<UserRow, "id">) {
  const rows = db
    .prepare("SELECT * FROM page_templates WHERE owner_id = ? ORDER BY updated_at DESC, rowid DESC")
    .all(user.id) as TemplateRow[];
  const custom = rows.map((row) => {
    let blocks: unknown[] = [];
    try {
      const parsed = JSON.parse(row.blocks_json);
      if (Array.isArray(parsed)) blocks = parsed;
    } catch {
      /* ignore corrupted custom template */
    }
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      title: row.title,
      builtin: false,
      blocks,
      updatedAt: row.updated_at,
    };
  });
  return {
    templates: [
      ...BUILTIN_TEMPLATES.map((t) => ({
        id: t.id,
        name: t.name,
        description: t.description,
        title: t.title,
        builtin: true,
        blocks: t.blocks,
      })),
      ...custom,
    ],
  };
}

function pageDepth(pageId: string): number {
  let depth = 0;
  let cur = db.prepare("SELECT * FROM pages WHERE id = ?").get(pageId) as PageRow | undefined;
  const seen = new Set<string>();
  while (cur?.parent_id && !seen.has(cur.parent_id)) {
    seen.add(cur.parent_id);
    const parent = db.prepare("SELECT * FROM pages WHERE id = ?").get(cur.parent_id) as PageRow | undefined;
    if (!parent) break;
    depth += 1;
    cur = parent;
  }
  return depth;
}

function nextSiblingPosition(ownerId: string, parentId: string | null): number {
  const row = db
    .prepare(
      `SELECT COALESCE(MAX(position), 0) AS maxPos FROM pages
       WHERE owner_id = ? AND deleted_at IS NULL AND moderation_status = 'active' AND ${parentId ? "parent_id = ?" : "parent_id IS NULL"}`,
    )
    .get(...(parentId ? [ownerId, parentId] : [ownerId])) as { maxPos: number };
  return (row?.maxPos || 0) + 1;
}

export function createDocPage(user: Pick<UserRow, "id">, input: { title: string; html: string; parentId?: string }) {
  const title = input.title.trim().slice(0, 200);
  if (!title) throw new DocsError("TITLE_REQUIRED", "title 不能为空。");

  let parentId: string | null = null;
  if (input.parentId !== undefined && input.parentId !== null && String(input.parentId).trim()) {
    parentId = String(input.parentId).trim();
    readablePage(user, parentId);
    // Same maximum depth as POST /api/pages: a root page has depth 0 and five levels fit in total.
    if (pageDepth(parentId) + 1 > 4) throw new DocsError("PAGE_TOO_DEEP", "页面层级最多 5 级，不能在更深的位置创建子页面。");
  }

  // Parse and structurally convert before touching SQLite. AuthoringError is surfaced to the model.
  const authoringBlocks = parseAuthoringHtml(input.html);
  const { state, blocks } = authoringBlocksToState(authoringBlocks);
  const text = extractPlainTextFromState(state);
  const id = randomId();
  const t = now();
  const position = nextSiblingPosition(user.id, parentId);

  db.transaction(() => {
    db.prepare(
      "INSERT INTO pages (id, title, parent_id, position, owner_id, created_at, updated_at, deleted_at, deleted_batch, public_expires_at, moderation_status) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, 'active')",
    ).run(id, title, parentId, position, user.id, t, t);
    db.prepare("INSERT INTO yjs_docs (page_id, state, updated_at) VALUES (?, ?, ?)").run(id, state, t);
    db.prepare("INSERT INTO page_search (page_id, text, updated_at) VALUES (?, ?, ?)").run(id, text, t);
  })();
  try {
    insertVersionRecord(id, title, state, "manual", user.id);
  } catch {
    // A history snapshot is useful but the page itself is already durably stored.
  }

  const live = db.prepare("SELECT * FROM pages WHERE id = ?").get(id) as PageRow;
  return {
    page: {
      docId: live.id,
      title: live.title,
      parentId: live.parent_id,
      createdAt: live.created_at,
      updatedAt: live.updated_at,
      url: pageUrl(live.id),
      blockCount: blocks.length,
      textLength: text.length,
    },
  };
}
