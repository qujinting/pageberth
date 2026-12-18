/**
 * Page templates.
 *
 * Built-in templates are plain BlockNote partial blocks. Custom templates are saved as a sanitized
 * snapshot of a page (see server page_templates table) and instantiated on the client by inserting
 * those blocks into a freshly created, still-empty collaborative document.
 */

export type TemplateIcon = "meeting" | "weekly" | "project" | "retro" | "custom";

export interface PageTemplate {
  id: string;
  name: string;
  description: string;
  /** Suggested page title when the template is applied. */
  title: string;
  icon: TemplateIcon;
  builtin: boolean;
  blocks: any[];
  createdAt?: number;
  updatedAt?: number;
}

export interface CreatePageOptions {
  templateId?: string;
  title?: string;
  blocks?: any[];
}

/** Built-in checklist block with an optional title and initial rows. */
function checklistBlock(title: string, rows: [text: string, done: boolean][]) {
  return {
    type: "checklist",
    props: {
      title,
      items: JSON.stringify(rows.map(([text, done], i) => ({ id: `item-${i + 1}`, text, done }))),
    },
  };
}

export const BUILTIN_TEMPLATES: PageTemplate[] = [
  {
    id: "builtin:meeting",
    name: "会议纪要",
    description: "会议信息、议程、讨论记录与结论待办，一页收齐。",
    title: "会议纪要",
    icon: "meeting",
    builtin: true,
    blocks: [
      {
        type: "callout",
        props: { tone: "info", title: "会议信息", collapsed: false },
        content: "时间：YYYY-MM-DD HH:mm · 地点：待定 · 参与人：@所有人",
      },
      { type: "heading", props: { level: 2 }, content: "会议目标" },
      { type: "paragraph", content: "用一句话写清这次会议要达成的结果。" },
      { type: "heading", props: { level: 2 }, content: "议程" },
      { type: "numberedListItem", content: "议题一：背景与现状" },
      { type: "numberedListItem", content: "议题二：方案与取舍" },
      { type: "numberedListItem", content: "议题三：下一步行动" },
      { type: "heading", props: { level: 2 }, content: "讨论记录" },
      { type: "paragraph", content: "记录关键观点、分歧和依据。" },
      { type: "heading", props: { level: 2 }, content: "结论与待办" },
      {
        type: "callout",
        props: { tone: "success", title: "会议结论", collapsed: false },
        content: "在这里写下最终决定。",
      },
      checklistBlock("待办事项", [
        ["待办事项（负责人 / 截止日期）", false],
        ["补充一条待办", false],
      ]),
    ],
  },
  {
    id: "builtin:weekly",
    name: "周报",
    description: "本周完成、进行中事项、风险求助与下周计划。",
    title: "周报",
    icon: "weekly",
    builtin: true,
    blocks: [
      { type: "status", props: { tone: "blue" }, content: "进行中" },
      { type: "progress", props: { label: "本周重点完成度", value: 60 } },
      { type: "heading", props: { level: 2 }, content: "本周完成" },
      checklistBlock("本周完成事项", [
        ["事项一：结果或交付物", true],
        ["事项二：结果或交付物", true],
      ]),
      { type: "heading", props: { level: 2 }, content: "进行中" },
      checklistBlock("进行中事项", [["事项三：当前进度与预计完成时间", false]]),
      { type: "heading", props: { level: 2 }, content: "风险与求助" },
      {
        type: "callout",
        props: { tone: "warning", title: "需要协助", collapsed: false },
        content: "写清卡点、需要谁支持以及期望时间。",
      },
      { type: "heading", props: { level: 2 }, content: "下周计划" },
      { type: "bulletListItem", content: "重点一" },
      { type: "bulletListItem", content: "重点二" },
    ],
  },
  {
    id: "builtin:project",
    name: "项目方案",
    description: "概述、目标指标、方案设计、里程碑与风险备选。",
    title: "项目方案",
    icon: "project",
    builtin: true,
    blocks: [
      { type: "status", props: { tone: "amber" }, content: "评审中" },
      {
        type: "callout",
        props: { tone: "info", title: "一句话概述", collapsed: false },
        content: "说明要解决什么问题、为谁解决。",
      },
      { type: "progress", props: { label: "方案成熟度", value: 30 } },
      { type: "heading", props: { level: 2 }, content: "背景与问题" },
      { type: "paragraph", content: "现状、痛点，以及不解决会怎样。" },
      { type: "heading", props: { level: 2 }, content: "目标与衡量指标" },
      { type: "bulletListItem", content: "目标：…" },
      { type: "bulletListItem", content: "指标：…" },
      { type: "heading", props: { level: 2 }, content: "方案设计" },
      { type: "paragraph", content: "核心思路、关键流程与边界。" },
      {
        type: "callout",
        props: { tone: "todo", title: "待确认事项", collapsed: false },
        content: "列出还需要拍板的问题。",
      },
      { type: "heading", props: { level: 2 }, content: "里程碑" },
      checklistBlock("里程碑清单", [
        ["阶段一：…", false],
        ["阶段二：…", false],
      ]),
      { type: "heading", props: { level: 2 }, content: "风险与备选" },
      { type: "paragraph", content: "列出主要风险、应对方式和备选方案。" },
    ],
  },
  {
    id: "builtin:retro",
    name: "复盘总结",
    description: "回顾目标与结果，沉淀做得好的、可改进的和行动项。",
    title: "复盘总结",
    icon: "retro",
    builtin: true,
    blocks: [
      {
        type: "callout",
        props: { tone: "success", title: "复盘原则", collapsed: false },
        content: "对事不对人：事实 → 分析 → 结论 → 行动。",
      },
      { type: "heading", props: { level: 2 }, content: "目标回顾" },
      { type: "paragraph", content: "原本想达成什么？实际结果如何？" },
      { type: "heading", props: { level: 2 }, content: "做得好的" },
      { type: "bulletListItem", content: "…" },
      { type: "heading", props: { level: 2 }, content: "可以改进的" },
      { type: "bulletListItem", content: "…" },
      { type: "heading", props: { level: 2 }, content: "经验与行动项" },
      checklistBlock("行动项", [["行动项（负责人 / 截止日期）", false]]),
      {
        type: "callout",
        props: { tone: "todo", title: "下一周期", collapsed: false },
        content: "把最重要的一个改进写下来并持续跟进。",
      },
    ],
  },
];

export function isBuiltinTemplateId(id: string): boolean {
  return id.startsWith("builtin:");
}

/**
 * Turn a live editor snapshot into safe, reusable template blocks:
 * - strips block ids so inserted copies get fresh CRDT identities;
 * - drops image/file blocks (assets are scoped to the source page and are not copied);
 * - clears poll votes and resets callouts to expanded.
 */
export function sanitizeTemplateBlocks(blocks: any[]): any[] {
  const walk = (list: any[]): any[] => {
    const out: any[] = [];
    for (const block of Array.isArray(list) ? list : []) {
      if (!block || typeof block !== "object" || typeof block.type !== "string") continue;
      const children = walk(block.children || []);
      if (block.type === "image" || block.type === "file" || block.type === "audio" || block.type === "video") {
        out.push({ type: "paragraph", content: "（图片或附件不会随模板复制，请在新页面重新添加）", children });
        continue;
      }
      const props = { ...(block.props || {}) };
      if (block.type === "poll") props.votes = "{}";
      if (block.type === "callout") props.collapsed = false;
      const copy: any = { type: block.type, props };
      if (block.content !== undefined) copy.content = block.content;
      copy.children = children;
      out.push(copy);
    }
    return out;
  };
  return walk(blocks);
}

export function templateToBlocks(template: PageTemplate): any[] {
  return sanitizeTemplateBlocks(template.blocks || []);
}
