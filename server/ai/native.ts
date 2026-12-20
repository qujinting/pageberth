import * as Y from "yjs";
import { BlockNoteSchema, createBlockSpec, defaultBlockSpecs } from "@blocknote/core";
import { ServerBlockNoteEditor } from "@blocknote/server-util";

/**
 * Server-side mirrors of Pageberth's BlockNote schema. Custom propSchema/defaults must stay in
 * sync with src/editor/blocks.tsx. The AI catalogue intentionally exposes only the subset for
 * which model-facing documentation exists; poll/chart remain in the schema so existing pages
 * can still be read and round-tripped.
 */
function serverOnlySpec(config: any) {
  return createBlockSpec(config, { render: () => null } as any);
}

const DEFAULT_POLL_OPTIONS = [
  { id: "a", label: "方案 A：先打磨体验" },
  { id: "b", label: "方案 B：先扩充功能" },
  { id: "c", label: "都可以，听大家的" },
];

const DEFAULT_CHART_DATA = [
  { label: "第一周", value: 28 },
  { label: "第二周", value: 42 },
  { label: "第三周", value: 36 },
  { label: "第四周", value: 58 },
];

const pollBlock = serverOnlySpec({
  type: "poll",
  propSchema: {
    question: { default: "你更倾向哪个方案？" },
    options: { default: JSON.stringify(DEFAULT_POLL_OPTIONS) },
    multiple: { default: false },
    votes: { default: "{}" },
    publicEdit: { default: false },
  },
  content: "none",
});

const chartBlock = serverOnlySpec({
  type: "chart",
  propSchema: {
    title: { default: "本月进度" },
    chartType: { default: "bar" },
    data: { default: JSON.stringify(DEFAULT_CHART_DATA) },
  },
  content: "none",
});

const calloutBlock = serverOnlySpec({
  type: "callout",
  propSchema: {
    tone: { default: "info" },
    title: { default: "提示" },
    collapsed: { default: false },
  },
  content: "inline",
});

const statusBlock = serverOnlySpec({
  type: "status",
  propSchema: { tone: { default: "blue" } },
  content: "inline",
});

const checklistBlock = serverOnlySpec({
  type: "checklist",
  propSchema: {
    title: { default: "待办清单" },
    items: { default: JSON.stringify([{ id: "item-1", text: "", done: false }]) },
    publicEdit: { default: false },
  },
  content: "none",
});

const progressBlock = serverOnlySpec({
  type: "progress",
  propSchema: {
    label: { default: "项目进度" },
    value: { default: 35 },
  },
  content: "none",
});

export const serverDocSchema = BlockNoteSchema.create({
  blockSpecs: {
    ...defaultBlockSpecs,
    poll: pollBlock(),
    chart: chartBlock(),
    callout: calloutBlock(),
    status: statusBlock(),
    checklist: checklistBlock(),
    progress: progressBlock(),
  },
});

let cachedEditor: ServerBlockNoteEditor<any, any, any> | null = null;

function editor(): ServerBlockNoteEditor<any, any, any> {
  if (!cachedEditor) {
    cachedEditor = ServerBlockNoteEditor.create({ schema: serverDocSchema }) as unknown as ServerBlockNoteEditor<any, any, any>;
  }
  return cachedEditor;
}

export interface NativeBlock {
  id?: string;
  type: string;
  props?: Record<string, unknown>;
  content?: unknown;
  children?: NativeBlock[];
  [key: string]: unknown;
}

/**
 * Convert validated authoring blocks into a brand-new Y.Doc and return its initial update.
 * Used only when creating a page; never applied over an existing collaborative document.
 */
export function authoringBlocksToState(blocks: Record<string, unknown>[]): { state: Buffer; blocks: NativeBlock[] } {
  const ed = editor();
  const ydoc = new Y.Doc();
  try {
    // The editor's collaborative document uses the BlockNote XML fragment "document-store".
    // (blocksToYDoc creates a ProseMirror-root document, which the browser editor does not load.)
    ed.blocksToYXmlFragment(blocks as any, ydoc.getXmlFragment("document-store"));
    const state = Buffer.from(Y.encodeStateAsUpdate(ydoc));
    const native = ed.yXmlFragmentToBlocks(ydoc.getXmlFragment("document-store")) as unknown as NativeBlock[];
    return { state, blocks: native };
  } finally {
    ydoc.destroy();
  }
}

/** Read native BlockNote blocks from a stored or live Yjs state. */
export function stateToNativeBlocks(state: Uint8Array | Buffer): NativeBlock[] {
  const ydoc = new Y.Doc();
  try {
    Y.applyUpdate(ydoc, new Uint8Array(state));
    return editor().yXmlFragmentToBlocks(ydoc.getXmlFragment("document-store")) as unknown as NativeBlock[];
  } finally {
    ydoc.destroy();
  }
}
