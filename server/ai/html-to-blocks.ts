import { parseFragment } from "parse5";
import { AI_BLOCK_DOCS } from "./catalog";

export class AuthoringError extends Error {
  constructor(public issues: string[]) {
    super(issues.join("；"));
    this.name = "AuthoringError";
  }
}

const MAX_HTML_BYTES = 256 * 1024;
const MAX_BLOCKS = 400;
const MAX_TABLE_ROWS = 100;
const MAX_TABLE_COLS = 12;
const MAX_CHECKLIST_ITEMS = 50;

/** A conversion is available only while its block kind is documented/enabled in the AI catalogue. */
const ENABLED_KINDS = new Set(AI_BLOCK_DOCS.flatMap((entry) => entry.kinds));

function enabled(kind: string, issues: string[]): boolean {
  if (ENABLED_KINDS.has(kind)) return true;
  issues.push(`块能力 ${kind} 当前没有启用的 AI 文档`);
  return false;
}

type InlineStyle = Record<string, unknown>;

function attr(node: any, name: string): string | undefined {
  const found = (node.attrs || []).find((a: any) => a.name === name);
  return found?.value;
}

function rejectUnknownAttrs(node: any, allowed: string[], issues: string[]): void {
  for (const a of node.attrs || []) {
    if (!allowed.includes(a.name)) {
      issues.push(`<${node.tagName}> 不支持属性 ${a.name}`);
    }
  }
}

function tagOf(node: any): string {
  return typeof node?.tagName === "string" ? node.tagName : "";
}

function checkUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol === "http:" || url.protocol === "https:" || url.protocol === "mailto:") return url.href;
  } catch {
    /* invalid */
  }
  return null;
}

function mergeAdjacent(nodes: any[]): any[] {
  const out: any[] = [];
  for (const node of nodes) {
    const prev = out[out.length - 1];
    if (
      prev &&
      prev.type === "text" &&
      node.type === "text" &&
      JSON.stringify(prev.styles || {}) === JSON.stringify(node.styles || {})
    ) {
      prev.text += node.text;
    } else if (node.type === "text" && !node.text) {
      continue;
    } else {
      out.push(node);
    }
  }
  return out;
}

function inlineFromNodes(nodes: any[], style: InlineStyle, issues: string[]): any[] {
  const out: any[] = [];
  for (const node of nodes || []) {
    if (node.nodeName === "#text") {
      const text = String(node.value || "").replace(/\u00a0/g, " ");
      if (text) out.push({ type: "text", text, styles: { ...style } });
      continue;
    }
    if (node.nodeName === "#comment") continue;
    const tag = tagOf(node);
    if (!tag) continue;
    if (tag === "br") {
      out.push({ type: "text", text: "\n", styles: { ...style } });
      continue;
    }
    if (tag === "strong" || tag === "b") {
      out.push(...inlineFromNodes(node.childNodes, { ...style, bold: true }, issues));
    } else if (tag === "em" || tag === "i") {
      out.push(...inlineFromNodes(node.childNodes, { ...style, italic: true }, issues));
    } else if (tag === "u") {
      out.push(...inlineFromNodes(node.childNodes, { ...style, underline: true }, issues));
    } else if (tag === "s" || tag === "del" || tag === "strike") {
      out.push(...inlineFromNodes(node.childNodes, { ...style, strike: true }, issues));
    } else if (tag === "code") {
      out.push(...inlineFromNodes(node.childNodes, { ...style, code: true }, issues));
    } else if (tag === "a") {
      rejectUnknownAttrs(node, ["href"], issues);
      const href = attr(node, "href");
      const checked = href ? checkUrl(href) : null;
      if (!checked) {
        issues.push("行内 <a> 需要合法的 http、https 或 mailto 链接");
        continue;
      }
      const nested = inlineFromNodes(node.childNodes, style, issues);
      if (nested.length) out.push({ type: "link", href: checked, content: nested });
    } else if (tag === "span") {
      // Harmless generated wrapper; transparent to the native editor.
      out.push(...inlineFromNodes(node.childNodes, style, issues));
    } else {
      issues.push(`行内内容中不支持标签 <${tag}>`);
    }
  }
  return mergeAdjacent(out);
}

function plainText(nodes: any[]): string {
  let text = "";
  for (const node of nodes || []) {
    if (node.nodeName === "#text") text += String(node.value || "");
    else if (node.childNodes) text += plainText(node.childNodes);
  }
  return text.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

function contentText(nodes: any[]): string {
  let text = "";
  for (const node of nodes || []) {
    if (node.type === "text") text += String(node.text || "");
    else if (node.type === "link") text += contentText(node.content || []);
  }
  return text;
}

function requireInlineText(nodes: any[], issues: string[], what: string): any[] {
  const content = inlineFromNodes(nodes, {}, issues);
  const text = contentText(content).trim();
  if (!text) issues.push(`${what}的内容为空`);
  return content;
}

function elementChildren(node: any): any[] {
  return (node.childNodes || []).filter((n: any) => typeof n.tagName === "string");
}

function checkLimit(value: string, max: number, label: string, issues: string[]): string {
  if (Array.from(value).length > max) {
    issues.push(`${label}超过 ${max} 个字符`);
    return Array.from(value).slice(0, max).join("");
  }
  return value;
}

function convertList(node: any, kind: "bulletList" | "numberedList", issues: string[], depth: number): any[] {
  if (!enabled(kind, issues)) return [];
  rejectUnknownAttrs(node, [], issues);
  const nativeType = kind === "bulletList" ? "bulletListItem" : "numberedListItem";
  const out: any[] = [];
  for (const child of node.childNodes || []) {
    if (child.nodeName === "#text") {
      if (String(child.value || "").trim()) issues.push(`<${node.tagName}> 内只能直接包含 <li>`);
      continue;
    }
    if (child.nodeName === "#comment") continue;
    if (tagOf(child) !== "li") {
      issues.push(`<${node.tagName}> 内只能直接包含 <li>`);
      continue;
    }
    rejectUnknownAttrs(child, [], issues);
    const inlineNodes: any[] = [];
    const nestedLists: any[] = [];
    for (const liChild of child.childNodes || []) {
      const t = tagOf(liChild);
      if (t === "ul" || t === "ol") {
        const nestedKind = t === "ul" ? "bulletList" : "numberedList";
        nestedLists.push(...convertList(liChild, nestedKind, issues, depth + 1));
      } else if (liChild.nodeName === "#comment") {
        continue;
      } else {
        inlineNodes.push(liChild);
      }
    }
    const content = inlineFromNodes(inlineNodes, {}, issues);
    const hasText = contentText(content).trim().length > 0;
    if (!hasText && !nestedLists.length) {
      issues.push("<li> 内容为空");
      continue;
    }
    out.push({
      type: nativeType,
      content,
      ...(nestedLists.length ? { children: nestedLists } : {}),
    });
  }
  if (!out.length) issues.push(`<${node.tagName}> 至少需要一个 <li>`);
  return out;
}

function convertTable(node: any, issues: string[]): any {
  if (!enabled("table", issues)) return null;
  rejectUnknownAttrs(node, [], issues);
  const rows: { cells: any[]; allHeader: boolean }[] = [];
  let headerRows = 0;
  let sawExplicitHead = false;

  const readRows = (container: any, inHead: boolean) => {
    for (const row of container.childNodes || []) {
      if (row.nodeName === "#text") {
        if (String(row.value || "").trim()) issues.push("<table> 中包含无法识别的文本");
        continue;
      }
      if (row.nodeName === "#comment") continue;
      if (tagOf(row) === "tr") {
        rejectUnknownAttrs(row, [], issues);
        const cells: any[] = [];
        let allHeader = true;
        for (const cell of row.childNodes || []) {
          if (cell.nodeName === "#text") {
            if (String(cell.value || "").trim()) issues.push("<tr> 内只能直接包含 <th> 或 <td>");
            continue;
          }
          if (cell.nodeName === "#comment") continue;
          const ct = tagOf(cell);
          if (ct !== "th" && ct !== "td") {
            issues.push("<tr> 内只能直接包含 <th> 或 <td>");
            continue;
          }
          rejectUnknownAttrs(cell, [], issues);
          if (ct !== "th") allHeader = false;
          const content = inlineFromNodes(cell.childNodes || [], {}, issues);
          cells.push({
            type: "tableCell",
            content,
            props: {
              colspan: 1,
              rowspan: 1,
              backgroundColor: "default",
              textColor: "default",
              textAlignment: "left",
            },
          });
        }
        if (!cells.length) issues.push("表格行没有单元格");
        else {
          rows.push({ cells, allHeader });
          if (inHead) headerRows += 1;
        }
      } else {
        issues.push("<table> 内只支持 thead、tbody、tfoot 与 tr");
      }
    }
  };

  for (const child of node.childNodes || []) {
    if (child.nodeName === "#text") {
      if (String(child.value || "").trim()) issues.push("<table> 中包含无法识别的文本");
      continue;
    }
    if (child.nodeName === "#comment") continue;
    const t = tagOf(child);
    if (t === "tr") readRows({ childNodes: [child] }, false);
    else if (t === "thead") {
      sawExplicitHead = true;
      rejectUnknownAttrs(child, [], issues);
      readRows(child, true);
    } else if (t === "tbody" || t === "tfoot") {
      rejectUnknownAttrs(child, [], issues);
      readRows(child, false);
    } else {
      issues.push("<table> 内只支持 thead、tbody、tfoot 与 tr");
    }
  }
  if (!rows.length) {
    issues.push("表格至少需要一行");
    return null;
  }
  if (rows.length > MAX_TABLE_ROWS) {
    issues.push(`表格最多 ${MAX_TABLE_ROWS} 行`);
    return null;
  }
  const width = rows[0].cells.length;
  if (width > MAX_TABLE_COLS) {
    issues.push(`表格最多 ${MAX_TABLE_COLS} 列`);
    return null;
  }
  if (rows.some((r) => r.cells.length !== width)) {
    issues.push("表格每行的单元格数量必须一致（不支持合并单元格）");
    return null;
  }
  // A header row is explicit thead, or a first row written entirely with <th> when no thead was used.
  if (!sawExplicitHead && rows[0].allHeader) headerRows = 1;
  return {
    type: "table",
    props: { textColor: "default" },
    content: {
      type: "tableContent",
      columnWidths: Array.from({ length: width }, () => null),
      headerRows,
      rows: rows.map((row) => ({ cells: row.cells })),
    },
  };
}

/**
 * Parse a constrained Pageberth HTML fragment into validated BlockNote partial blocks.
 * Throws AuthoringError with every structural problem found, so the model can correct its input.
 */
export function parseAuthoringHtml(html: string): Record<string, unknown>[] {
  if (typeof html !== "string" || !html.trim()) throw new AuthoringError(["html 不能为空"]);
  if (Buffer.byteLength(html, "utf8") > MAX_HTML_BYTES) {
    throw new AuthoringError([`html 超过 ${MAX_HTML_BYTES} 字节上限`]);
  }
  const fragment: any = parseFragment(html);
  const issues: string[] = [];
  const blocks: any[] = [];
  let count = 0;

  const addBlocks = (items: any[]) => {
    for (const item of items) {
      if (!item) continue;
      count += 1;
      if (count > MAX_BLOCKS) throw new AuthoringError([`单篇页面最多生成 ${MAX_BLOCKS} 个顶层块`]);
      blocks.push(item);
    }
  };

  for (const node of fragment.childNodes || []) {
    if (node.nodeName === "#comment") continue;
    if (node.nodeName === "#text") {
      if (String(node.value || "").trim()) {
        issues.push("顶层文字必须包在块标签内，例如 <p>正文</p>");
      }
      continue;
    }
    const tag = tagOf(node);
    if (!tag) continue;

    if (tag === "p") {
      if (!enabled("paragraph", issues)) continue;
      rejectUnknownAttrs(node, [], issues);
      const content = requireInlineText(node.childNodes || [], issues, "段落");
      addBlocks([{ type: "paragraph", content }]);
    } else if (tag === "h1" || tag === "h2" || tag === "h3") {
      if (!enabled("heading", issues)) continue;
      rejectUnknownAttrs(node, [], issues);
      const content = requireInlineText(node.childNodes || [], issues, "标题");
      addBlocks([{ type: "heading", props: { level: Number(tag.slice(1)) }, content }]);
    } else if (tag === "ul") {
      addBlocks(convertList(node, "bulletList", issues, 0));
    } else if (tag === "ol") {
      addBlocks(convertList(node, "numberedList", issues, 0));
    } else if (tag === "blockquote") {
      if (!enabled("quote", issues)) continue;
      rejectUnknownAttrs(node, [], issues);
      const content = requireInlineText(node.childNodes || [], issues, "引用");
      addBlocks([{ type: "quote", content }]);
    } else if (tag === "pre") {
      if (!enabled("code", issues)) continue;
      rejectUnknownAttrs(node, [], issues);
      const kids = elementChildren(node);
      let codeNode: any = null;
      if (kids.length === 1 && tagOf(kids[0]) === "code") codeNode = kids[0];
      else if (kids.length === 0) codeNode = node;
      else {
        issues.push("<pre> 内只能包含一个 <code> 元素（或直接写纯文本）");
        continue;
      }
      let language = "text";
      if (codeNode !== node) {
        const cls = attr(codeNode, "class") || "";
        const unknownCodeAttrs = (codeNode.attrs || []).filter((a: any) => a.name !== "class");
        if (unknownCodeAttrs.length) issues.push("<code> 只支持 language-* 的 class 属性");
        const match = /(?:^|\s)language-([a-zA-Z0-9_+#.-]+)(?:\s|$)/.exec(cls);
        if (match) language = match[1].slice(0, 30);
      }
      let raw = "";
      for (const child of codeNode.childNodes || []) {
        if (child.nodeName === "#text") raw += String(child.value || "");
        else if (child.nodeName === "#comment") continue;
        // parse5 decodes character references inside code; nested markup is treated literally.
        else raw += child.nodeName === "#text" ? child.value : "";
      }
      if (raw.startsWith("\n")) raw = raw.slice(1);
      if (!raw.trim()) {
        issues.push("代码块内容为空");
        continue;
      }
      if (raw.length > 100_000) {
        issues.push("代码块内容超过 100000 字符");
        continue;
      }
      addBlocks([{ type: "codeBlock", props: { language }, content: [{ type: "text", text: raw, styles: {} }] }]);
    } else if (tag === "hr") {
      if (!enabled("divider", issues)) continue;
      rejectUnknownAttrs(node, [], issues);
      addBlocks([{ type: "divider" }]);
    } else if (tag === "table") {
      addBlocks([convertTable(node, issues)]);
    } else if (tag === "callout") {
      if (!enabled("callout", issues)) continue;
      rejectUnknownAttrs(node, ["tone", "title"], issues);
      const tone = attr(node, "tone") ?? "info";
      if (!["info", "warning", "success", "todo"].includes(tone)) {
        issues.push('callout 的 tone 只能是 "info"、"warning"、"success" 或 "todo"');
      }
      const title = checkLimit(attr(node, "title") ?? "提示", 60, "提示框标题", issues);
      const content = requireInlineText(node.childNodes || [], issues, "提示框");
      addBlocks([{ type: "callout", props: { tone, title, collapsed: false }, content }]);
    } else if (tag === "status") {
      if (!enabled("status", issues)) continue;
      rejectUnknownAttrs(node, ["tone"], issues);
      const tone = attr(node, "tone") ?? "blue";
      if (!["gray", "blue", "green", "amber", "red"].includes(tone)) {
        issues.push('status 的 tone 只能是 "gray"、"blue"、"green"、"amber" 或 "red"');
      }
      const content = requireInlineText(node.childNodes || [], issues, "状态徽章");
      addBlocks([{ type: "status", props: { tone }, content }]);
    } else if (tag === "checklist") {
      if (!enabled("checklist", issues)) continue;
      rejectUnknownAttrs(node, ["title"], issues);
      const title = checkLimit(attr(node, "title") ?? "待办清单", 80, "清单标题", issues);
      const items: { id: string; text: string; done: boolean }[] = [];
      for (const child of node.childNodes || []) {
        if (child.nodeName === "#text") {
          if (String(child.value || "").trim()) issues.push("<checklist> 内只能直接包含 <item>");
          continue;
        }
        if (child.nodeName === "#comment") continue;
        if (tagOf(child) !== "item") {
          issues.push("<checklist> 内只能直接包含 <item>");
          continue;
        }
        rejectUnknownAttrs(child, ["done"], issues);
        const doneRaw = attr(child, "done") ?? "false";
        if (doneRaw !== "true" && doneRaw !== "false") issues.push('checklist 的 <item done="..."> 只能是 "true" 或 "false"');
        const text = checkLimit(plainText(child.childNodes || []), 300, "清单项", issues);
        if (!text) {
          issues.push("待办清单项内容为空");
          continue;
        }
        items.push({ id: `item-${items.length + 1}`, text, done: doneRaw === "true" });
      }
      if (!items.length) issues.push("<checklist> 至少需要一个非空 <item>");
      if (items.length > MAX_CHECKLIST_ITEMS) issues.push(`待办清单最多 ${MAX_CHECKLIST_ITEMS} 项`);
      addBlocks([
        {
          type: "checklist",
          props: { title, items: JSON.stringify(items.slice(0, MAX_CHECKLIST_ITEMS)), publicEdit: false },
        },
      ]);
    } else if (tag === "progress") {
      if (!enabled("progress", issues)) continue;
      rejectUnknownAttrs(node, ["label", "value"], issues);
      const label = checkLimit(attr(node, "label") ?? "项目进度", 60, "进度名称", issues);
      const rawValue = attr(node, "value");
      const value = rawValue === undefined || rawValue.trim() === "" ? NaN : Number(rawValue);
      if (!Number.isFinite(value) || value < 0 || value > 100) {
        issues.push('progress 需要 value 属性，取 0–100 的百分比，例如 <progress label="完成度" value="60"></progress>');
      }
      if (plainText(node.childNodes || [])) issues.push("<progress> 不包含正文内容");
      addBlocks([{ type: "progress", props: { label, value: Number.isFinite(value) ? Math.round(value) : 0 } }]);
    } else if (tag === "item") {
      issues.push("<item> 只能出现在 <checklist> 内");
    } else {
      issues.push(`不支持的标签 <${tag}>；请先调用 docs_authoring_guide 查看可用标签`);
    }
  }

  if (issues.length) throw new AuthoringError(Array.from(new Set(issues)).slice(0, 20));
  if (!blocks.length) throw new AuthoringError(["html 中没有生成任何受支持的块"]);
  return blocks;
}
