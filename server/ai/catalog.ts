import { createHash } from "node:crypto";

/**
 * SuperDoc's AI authoring catalogue. Each entry is the model-facing documentation for one
 * native block family. The catalogue is the single source used by:
 *   - docs_authoring_guide (what the model can discover and how to use it);
 *   - the constrained HTML -> native block converter (which tags are accepted);
 *   - the native BlockNote schema used to persist newly authored pages.
 *
 * Adding a block to AI authoring is therefore a matter of adding its AI documentation and
 * conversion support; there is no second allow-list in the MCP tool implementation.
 */
export interface AiBlockDoc {
  /** Stable identifier accepted by docs_authoring_guide(block). */
  tag: string;
  /** Native SuperDoc / BlockNote block family this documentation produces. */
  nativeType: string;
  title: string;
  summary: string;
  whenToUse: string[];
  avoid: string[];
  htmlTags: string[];
  syntax: string;
  props: Record<string, unknown>;
  content: string;
  examples: string[];
  notes?: string[];
  version: number;
  /** Runtime conversion kinds that the authoring parser implements. */
  kinds: string[];
}

export const AI_BLOCK_DOCS: readonly AiBlockDoc[] = [
  {
    tag: "paragraph",
    nativeType: "paragraph",
    title: "段落",
    summary: "普通的正文段落，适合连续叙述、解释和补充说明。",
    whenToUse: ["正文、解释、背景、步骤说明"],
    avoid: ["章节标题（用 heading）", "并列要点（用列表）", "需要强调的独立提示（用 callout）"],
    htmlTags: ["p"],
    syntax: "<p>段落正文，可使用行内加粗、斜体等标签。</p>",
    props: {},
    content: "只能包含行内内容；连续段落请写多个 <p>。",
    examples: [
      "<p>SuperDoc 是一款把想法安静写成现实的文档工具。</p>",
      "<p>文档默认只对<strong>创建者本人</strong>可见。</p>",
    ],
    version: 1,
    kinds: ["paragraph"],
  },
  {
    tag: "heading",
    nativeType: "heading",
    title: "标题",
    summary: "文档内的章节标题，按层级组织内容。",
    whenToUse: ["划分章节", "标示小节"],
    avoid: ["页面标题本身（页面标题由 title 参数提供）", "强调一句话（用加粗或 callout）"],
    htmlTags: ["h1", "h2", "h3"],
    syntax: "<h2>章节标题</h2>",
    props: {
      tag: { enum: ["h1", "h2", "h3"], mapsTo: "level 1 / 2 / 3" },
    },
    content: "行内内容；通常保持简短、不要换行。",
    examples: ["<h2>目标与范围</h2>", "<h3>具体步骤</h3>"],
    notes: ["正文中优先使用 h2、h3；h1 留给需要特别强调的主标题。"],
    version: 1,
    kinds: ["heading"],
  },
  {
    tag: "bullet-list",
    nativeType: "bulletListItem",
    title: "无序列表",
    summary: "并列要点、特征清单或选项，使用圆点标记。",
    whenToUse: ["并列要点", "功能清单", "注意事项"],
    avoid: ["有先后顺序的操作步骤（用 numbered-list）"],
    htmlTags: ["ul", "li"],
    syntax: "<ul><li>要点一</li><li>要点二</li></ul>",
    props: {},
    content: "li 内是行内内容；可在 li 内嵌套 ul 或 ol 形成子列表。",
    examples: [
      "<ul><li>私有页面只有创建者可读写</li><li>公开链接可按页随时收回</li></ul>",
      "<ul><li>支持嵌套<ul><li>子要点</li></ul></li></ul>",
    ],
    version: 1,
    kinds: ["bulletList"],
  },
  {
    tag: "numbered-list",
    nativeType: "numberedListItem",
    title: "有序列表",
    summary: "按先后顺序排列的步骤或排名。",
    whenToUse: ["操作步骤", "流程", "优先级排序"],
    avoid: ["无顺序的并列要点（用 bullet-list）"],
    htmlTags: ["ol", "li"],
    syntax: "<ol><li>第一步</li><li>第二步</li></ol>",
    props: {},
    content: "li 内是行内内容；可嵌套 ul 或 ol。",
    examples: ["<ol><li>复制部署配置</li><li>启动服务</li><li>创建管理员账号</li></ol>"],
    version: 1,
    kinds: ["numberedList"],
  },
  {
    tag: "quote",
    nativeType: "quote",
    title: "引用",
    summary: "引用一段原文、原则或他人观点。",
    whenToUse: ["引用原文", "强调一段原则或结论"],
    avoid: ["自己撰写的普通正文（用 paragraph）"],
    htmlTags: ["blockquote"],
    syntax: "<blockquote>被引用的内容</blockquote>",
    props: {},
    content: "行内内容，可包含加粗、斜体等样式。",
    examples: ["<blockquote>把想法，安静写成现实。</blockquote>"],
    version: 1,
    kinds: ["quote"],
  },
  {
    tag: "code",
    nativeType: "codeBlock",
    title: "代码块",
    summary: "保留空白和换行的等宽代码或命令。",
    whenToUse: ["代码示例", "配置片段", "命令行"],
    avoid: ["普通段落中的短术语（用行内 <code>）"],
    htmlTags: ["pre", "code"],
    syntax: '<pre><code class="language-ts">const x = 1;</code></pre>',
    props: {
      language: { type: "string", default: "text", note: "来自 code 的 language-* 类名" },
    },
    content: "纯文本；内部的 < 和 & 必须写成 HTML 实体（&lt;、&amp;）。",
    examples: [
      '<pre><code class="language-bash">docker compose up -d --build</code></pre>',
      '<pre><code class="language-json">{&quot;ok&quot;: true}</code></pre>',
    ],
    notes: ["不要用 Markdown 的三反引号围栏；请使用 pre/code 标签。"],
    version: 1,
    kinds: ["code"],
  },
  {
    tag: "divider",
    nativeType: "divider",
    title: "分隔线",
    summary: "在内容块之间画一条水平分隔线。",
    whenToUse: ["分隔差异较大的章节内容"],
    avoid: ["每个段落之间都添加"],
    htmlTags: ["hr"],
    syntax: "<hr>",
    props: {},
    content: "无内容，空元素。",
    examples: ["<p>上一部分</p><hr><p>下一部分</p>"],
    version: 1,
    kinds: ["divider"],
  },
  {
    tag: "table",
    nativeType: "table",
    title: "表格",
    summary: "按行列组织对比信息、参数或结构化数据。",
    whenToUse: ["优缺点对比", "参数说明", "多列结构化信息"],
    avoid: ["只有单一列表的信息（用列表）", "复杂合并单元格（当前不自动生成）"],
    htmlTags: ["table", "thead", "tbody", "tr", "th", "td"],
    syntax: "<table><thead><tr><th>列一</th><th>列二</th></tr></thead><tbody><tr><td>值一</td><td>值二</td></tr></tbody></table>",
    props: { headerRows: { type: "number", note: "首行为表头时自动设为 1" } },
    content: "每行单元格数量保持一致；单元格内为行内内容。最多 12 列、100 行。",
    examples: [
      "<table><thead><tr><th>功能</th><th>说明</th></tr></thead><tbody><tr><td>搜索</td><td>按标题和正文查找</td></tr></tbody></table>",
    ],
    notes: ["不要使用 colspan 或 rowspan；需要合并表达时拆成多行。"],
    version: 1,
    kinds: ["table"],
  },
  {
    tag: "callout",
    nativeType: "callout",
    title: "提示框",
    summary: "带语气图标和标题的强调卡片，用于信息、注意、成功结论或待办。",
    whenToUse: ["重要说明", "风险提醒", "结论摘要", "待确认事项"],
    avoid: ["大段章节正文", "普通段落"],
    htmlTags: ["callout"],
    syntax: '<callout tone="info" title="说明">提示内容</callout>',
    props: {
      tone: { enum: ["info", "warning", "success", "todo"], default: "info", note: "信息 / 注意 / 成功 / 待办" },
      title: { type: "string", maxLength: 60, default: "提示" },
    },
    content: "行内内容；不要嵌套段落、列表或其他块。",
    examples: [
      '<callout tone="warning" title="数据安全">请不要在公开页面写入密码。</callout>',
      '<callout tone="success" title="结论">采用 MCP 作为统一接入协议。</callout>',
    ],
    version: 1,
    kinds: ["callout"],
  },
  {
    tag: "status",
    nativeType: "status",
    title: "状态徽章",
    summary: "用彩色胶囊突出一个简短状态。",
    whenToUse: ["文档状态", "任务阶段", "结论标签"],
    avoid: ["长句或段落", "需要标题的强调（用 callout）"],
    htmlTags: ["status"],
    syntax: '<status tone="blue">进行中</status>',
    props: {
      tone: { enum: ["gray", "blue", "green", "amber", "red"], default: "blue" },
    },
    content: "简短的行内文字，建议不超过 12 个字。",
    examples: ['<status tone="amber">评审中</status>', '<status tone="green">已完成</status>'],
    version: 1,
    kinds: ["status"],
  },
  {
    tag: "checklist",
    nativeType: "checklist",
    title: "待办清单卡片",
    summary: "带标题和自动完成度统计的清单卡片，每项可标记已完成或未完成。",
    whenToUse: ["待办事项", "行动项", "验收清单"],
    avoid: ["普通无序列表（用 bullet-list）", "无法逐项勾选的段落"],
    htmlTags: ["checklist", "item"],
    syntax: '<checklist title="待办事项"><item done="false">第一项</item><item done="true">第二项</item></checklist>',
    props: {
      title: { type: "string", maxLength: 80, default: "待办清单" },
      items: { type: "array", item: { text: "string ≤ 300 字", done: "boolean" }, maxItems: 50 },
    },
    content: "子元素只能是 item；item 内写纯文本，只根据实际已知情况设置 done。",
    examples: [
      '<checklist title="发布前检查"><item done="true">完成文档</item><item done="false">通知团队</item></checklist>',
    ],
    version: 1,
    kinds: ["checklist"],
  },
  {
    tag: "progress",
    nativeType: "progress",
    title: "进度条",
    summary: "显示一个带名称的完成百分比。",
    whenToUse: ["有明确数值的项目完成度", "阶段进度"],
    avoid: ["没有依据的估计值", "流量、收入等其他数值（用普通文字或表格）"],
    htmlTags: ["progress"],
    syntax: '<progress label="本周重点完成度" value="60"></progress>',
    props: {
      label: { type: "string", maxLength: 60, default: "项目进度" },
      value: { type: "number", minimum: 0, maximum: 100, note: "必填；整数百分比" },
    },
    content: "无内容；请使用完整的开始和结束标签。",
    examples: ['<progress label="方案成熟度" value="30"></progress>'],
    notes: ["value 表示 0–100 的百分比。资料没有给出数字时不要编造。"],
    version: 1,
    kinds: ["progress"],
  },
];

export const AI_AUTHORING_FORMAT = [
  "docs_create_page 的 html 参数使用受限的 SuperDoc HTML 方言。",
  "只用 docs_authoring_guide 返回的标签；不要输出 Markdown、脚本、样式、图片或未知标签。",
  "块级元素直接并列书写，例如 <h2>…</h2><p>…</p><ul>…</ul>。",
  "行内可用 strong/b、em/i、u、s/del、code、a、br；链接只支持 http、https、mailto。",
  "标签中的文本内容按 HTML 规则转义：< 写 &lt;，& 写 &amp;。",
].join("\n");

export const AI_BLOCK_BY_TAG: ReadonlyMap<string, AiBlockDoc> = new Map(
  AI_BLOCK_DOCS.map((entry) => [entry.tag, entry]),
);

/** Changes whenever any model-facing block documentation changes. */
export const AI_CATALOG_VERSION = createHash("sha256")
  .update(JSON.stringify(AI_BLOCK_DOCS))
  .digest("hex")
  .slice(0, 12);

export function catalogueSummary() {
  return {
    catalogVersion: AI_CATALOG_VERSION,
    format: AI_AUTHORING_FORMAT,
    blocks: AI_BLOCK_DOCS.map((entry) => ({
      tag: entry.tag,
      title: entry.title,
      summary: entry.summary,
      version: entry.version,
    })),
  };
}

export function blockGuide(block: string) {
  const entry = AI_BLOCK_BY_TAG.get(block);
  if (!entry) return null;
  return {
    catalogVersion: AI_CATALOG_VERSION,
    ...entry,
  };
}
