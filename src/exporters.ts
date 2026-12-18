import type { DocEditorApi } from "./editor/DocEditor";

export function safeBaseName(title: string): string {
  const cleaned = (title || "未命名")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return cleaned || "未命名";
}

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2500);
}

export function downloadText(filename: string, content: string, mime: string): void {
  downloadBlob(filename, new Blob([content], { type: `${mime};charset=utf-8` }));
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Replace internal image references with URLs that resolve in the current access context. */
export function resolveAssetUrls(text: string, mode: "member" | "share" = "member", shareToken?: string): string {
  const prefix = mode === "share" && shareToken ? `/s/${encodeURIComponent(shareToken)}` : "";
  return text.replace(/superdoc-asset:\/\/([A-Za-z0-9_-]+)/g, (_m, id: string) => {
    return `${window.location.origin}${prefix}/api/assets/${encodeURIComponent(id)}/content`;
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("read failed"));
    reader.readAsDataURL(blob);
  });
}

/**
 * For portable Markdown / standalone HTML exports, fetch each referenced image once and inline
 * it as a data: URL. If a fetch fails, fall back to the authenticated app URL for that asset.
 */
export async function embedAssetDataUrls(text: string, mode: "member" | "share" = "member", shareToken?: string): Promise<string> {
  const ids = Array.from(new Set([...text.matchAll(/superdoc-asset:\/\/([A-Za-z0-9_-]+)/g)].map((m) => m[1])));
  if (!ids.length) return text;
  const prefix = mode === "share" && shareToken ? `/s/${encodeURIComponent(shareToken)}` : "";
  const embedded = new Map<string, string>();
  await Promise.all(
    ids.map(async (id) => {
      try {
        // `inline=1` asks our own server to stream the object bytes directly (no cross-origin
        // redirect / OSS CORS dependency), so exports embed images reliably on every deployment.
        const res = await fetch(`${prefix}/api/assets/${encodeURIComponent(id)}/content?inline=1`, { credentials: "same-origin" });
        if (!res.ok) return;
        const blob = await res.blob();
        if (!blob.size || !blob.type.startsWith("image/")) return;
        embedded.set(id, await blobToDataUrl(blob));
      } catch {
        /* keep absolute fallback URL */
      }
    }),
  );
  return text.replace(/superdoc-asset:\/\/([A-Za-z0-9_-]+)/g, (_m, id: string) => {
    return embedded.get(id) || `${window.location.origin}${prefix}/api/assets/${encodeURIComponent(id)}/content`;
  });
}

export async function buildMarkdownExport(api: DocEditorApi, title: string, mode: "member" | "share" = "member", shareToken?: string): Promise<string> {
  const safeTitle = title || "未命名";
  const body = (await embedAssetDataUrls(api.blocksToMarkdown(), mode, shareToken)).trim();
  return `# ${safeTitle}\n\n${body}${body ? "\n" : ""}`;
}

const EXPORT_CSS = `
:root { color-scheme: light; }
* { box-sizing: border-box; }
body { margin: 0; padding: 40px 20px 56px; background: #f6f2ec; color: #2e2a26; font-family: "Maple Mono CN", "LXGW WenKai Mono", "Noto Sans Mono CJK SC", ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", "PingFang SC", "Microsoft YaHei", monospace; line-height: 1.78; font-size: 16px; }
article { max-width: 840px; margin: 0 auto; background: #fffdfa; border: 1px solid #e8e2d8; border-radius: 18px; padding: 56px 68px 64px; box-shadow: 0 18px 50px rgba(56,40,25,.09); }
h1.doc-title { margin: 0 0 26px; font-size: 38px; font-weight: 800; line-height: 1.25; letter-spacing: -.025em; color: #2b2723; }
.doc-body > :first-child { margin-top: 0; }
.doc-body h1, .doc-body h2, .doc-body h3, .doc-body h4 { color: #2b2723; line-height: 1.35; letter-spacing: -.02em; margin: 1.35em 0 .55em; }
.doc-body h1 { font-size: 30px; } .doc-body h2 { font-size: 24px; } .doc-body h3 { font-size: 19px; } .doc-body h4 { font-size: 17px; }
.doc-body p { margin: .65em 0; }
.doc-body a { color: #b4532f; text-decoration-color: rgba(217,119,87,.5); text-underline-offset: 3px; }
.doc-body img { max-width: 100%; height: auto; border-radius: 12px; display: block; margin: 14px 0; }
.doc-body ul, .doc-body ol { padding-left: 1.5em; margin: .6em 0; }
.doc-body li { margin: .25em 0; }
.doc-body blockquote { margin: 1em 0; padding: 8px 18px; border-left: 3px solid #d97757; background: #fdf4ef; border-radius: 0 10px 10px 0; color: #5a5249; }
.doc-body code { font-family: ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace; font-size: .88em; background: #f3efe8; border: 1px solid #e8e2d8; border-radius: 5px; padding: 1px 5px; }
.doc-body pre { background: #2b2723; color: #f8f3ec; border-radius: 12px; padding: 16px 18px; overflow-x: auto; }
.doc-body pre code { background: transparent; border: none; color: inherit; padding: 0; }
.doc-body hr { border: none; border-top: 1px solid #e8e2d8; margin: 26px 0; }
.doc-body table { border-collapse: collapse; width: 100%; margin: 16px 0; font-size: 14px; }
.doc-body th, .doc-body td { border: 1px solid #e3dcd1; padding: 8px 11px; text-align: left; vertical-align: top; }
.doc-body th { background: #f7f2ea; font-weight: 650; }
.doc-body [data-content-type="poll"], .doc-body [data-content-type="chart"], .doc-body .poll-export, .doc-body .chart-export { border: 1px solid #e8e2d8; border-radius: 14px; padding: 16px 20px; margin: 16px 0; background: #fffdfa; }
.doc-body .poll-export h3, .doc-body .chart-export h3 { margin: 0 0 8px; font-size: 16px; }
.doc-body .poll-export ul { margin: 6px 0; }
.doc-body .poll-export p { margin: 6px 0 0; font-size: 12.5px; color: #8a847a; }
.doc-body .chart-export p { margin: 0 0 6px; font-size: 12.5px; color: #8a847a; }
.doc-body .chart-export table { margin-top: 8px; }
.doc-body .callout-export { margin: 16px 0; padding: 15px 19px; border: 1px solid #e3dcd1; border-left: 4px solid #5d78c9; border-radius: 12px; background: #f4f7fd; }
.doc-body .callout-export.tone-warning { border-left-color: #bf8a2e; background: #fdf7ea; }
.doc-body .callout-export.tone-success { border-left-color: #3f8a68; background: #eef7f1; }
.doc-body .callout-export.tone-todo { border-left-color: #d97757; background: #fdf4ef; }
.doc-body .callout-export-title { margin: 0 0 5px; font-size: 14px; color: #2b2723; }
.doc-body .callout-export-body > :first-child { margin-top: 0; }
.doc-body .callout-export-body > :last-child { margin-bottom: 0; }
.doc-body .status-export { margin: 10px 0; }
.doc-body .status-pill { display: inline-flex; align-items: center; gap: 6px; padding: 3px 12px 3px 10px; border-radius: 99px; font-size: 12.5px; font-weight: 650; line-height: 1.5; }
.doc-body .status-pill[data-tone="gray"] { background: #efece6; color: #57524b; }
.doc-body .status-pill[data-tone="blue"] { background: #eaeefb; color: #435fa9; }
.doc-body .status-pill[data-tone="green"] { background: #e6f2ec; color: #35705a; }
.doc-body .status-pill[data-tone="amber"] { background: #fbf1dd; color: #8a5e15; }
.doc-body .status-pill[data-tone="red"] { background: #faeae6; color: #b04434; }
.doc-body .status-dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; opacity: .85; }
.doc-body .progress-export { margin: 16px 0; padding: 15px 19px; border: 1px solid #e8e2d8; border-radius: 14px; background: #fffdfa; }
.doc-body .progress-export p { margin: 0 0 9px; font-size: 14px; }
.doc-body .progress-export-track { height: 10px; border-radius: 99px; background: #efeae1; overflow: hidden; }
.doc-body .progress-export-fill { height: 100%; border-radius: 99px; background: #d97757; }
.doc-body .progress-export-fill.is-complete { background: #4f8f72; }
.doc-body ul:has(> li > input[type="checkbox"]) { list-style: none; padding-left: 0; margin: 10px 0; }
.doc-body li:has(> input[type="checkbox"]) { display: flex; align-items: flex-start; gap: 10px; padding: 3px 0; margin: 2px 0; }
.doc-body li > input[type="checkbox"] { -webkit-appearance: none; appearance: none; flex: none; width: 18px; height: 18px; margin: 4px 0 0; border: 1.5px solid #cfc6b8; border-radius: 6px; background: #fffdfa; box-shadow: inset 0 1px 2px rgba(42,31,21,.06); cursor: pointer; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.doc-body li > input[type="checkbox"]:checked { border-color: #d97757; background-color: #d97757; background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 18 18'%3E%3Cpath d='M4.4 9.3l2.9 2.9 6.3-6.5' fill='none' stroke='%23fffaf6' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E"), linear-gradient(155deg, #e79a80 0%, #d97757 56%, #b85637 100%); background-size: 18px 18px, 100% 100%; background-position: center, center; background-repeat: no-repeat, no-repeat; box-shadow: 0 2px 6px rgba(217,119,87,.34), inset 0 1px 0 rgba(255,255,255,.38); }
.doc-body li:has(> input[type="checkbox"]) > p { margin: 0; line-height: 1.6; }
.doc-body li:has(> input[type="checkbox"]:checked) > p { color: #7d7770; text-decoration: line-through; text-decoration-color: rgba(155,148,137,.75); text-decoration-thickness: 1.25px; }
.doc-body .checklist-export { margin: 16px 0; padding: 14px 19px 12px; border: 1px solid #e8e2d8; border-radius: 14px; background: #fffdfa; }
.doc-body .checklist-export-title { margin: 0 0 8px; font-size: 16px; color: #2b2723; }
.doc-body .checklist-export ul { margin: 6px 0 0; }
.doc-footer { max-width: 840px; margin: 20px auto 0; text-align: center; font-size: 12px; color: #938b80; }
@media (max-width: 680px) { body { padding: 14px 8px 30px; } article { padding: 30px 22px 36px; border-radius: 14px; } h1.doc-title { font-size: 30px; } }
@media print { body { background: #fff; padding: 0; } article { max-width: none; border: none; box-shadow: none; padding: 0; } .doc-footer { display: none; } }
`.trim();

export async function buildHtmlExport(api: DocEditorApi, title: string, mode: "member" | "share" = "member", shareToken?: string): Promise<string> {
  const safeTitle = title || "未命名";
  const body = await embedAssetDataUrls(api.blocksToHTML(), mode, shareToken);
  const exportedAt = new Date().toLocaleString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  return [
    "<!doctype html>",
    '<html lang="zh-CN">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(safeTitle)} · SuperDoc</title>`,
    `<style>${EXPORT_CSS}</style>`,
    "</head>",
    "<body>",
    "<article>",
    `<h1 class="doc-title">${escapeHtml(safeTitle)}</h1>`,
    `<div class="doc-body">${body}</div>`,
    "</article>",
    `<div class="doc-footer">由 SuperDoc 导出 · ${escapeHtml(exportedAt)}</div>`,
    "</body>",
    "</html>",
  ].join("\n");
}

export function buildJsonExport(api: DocEditorApi, title: string, mode: "member" | "share" = "member", shareToken?: string): string {
  const safeTitle = title || "未命名";
  const blocks = JSON.parse(resolveAssetUrls(JSON.stringify(api.getBlocks()), mode, shareToken));
  return JSON.stringify(
    {
      format: "superdoc.blocknote.json",
      version: 1,
      title: safeTitle,
      exportedAt: new Date().toISOString(),
      source: window.location.origin,
      blocks,
    },
    null,
    2,
  );
}

export async function downloadSiteBackup(): Promise<string> {
  const res = await fetch("/api/backup", { credentials: "same-origin", headers: { Accept: "application/vnd.sqlite3, application/json" } });
  if (!res.ok) {
    let msg = "生成备份失败，请稍后再试";
    try {
      const data = await res.json();
      if (data?.message) msg = data.message;
    } catch {
      /* ignore */
    }
    throw new Error(msg);
  }
  const blob = await res.blob();
  const cd = res.headers.get("content-disposition") || "";
  const match = /filename\*?=(?:UTF-8''|")?([^";]+)"?/i.exec(cd);
  const filename = match ? decodeURIComponent(match[1]) : `superdoc-backup-${Date.now()}.sqlite`;
  downloadBlob(filename, blob);
  return filename;
}
