import * as React from "react";
import {
  BlockNoteSchema,
  defaultBlockSpecs,
  filterSuggestionItems,
  insertOrUpdateBlockForSlashMenu,
} from "@blocknote/core";
import { createReactBlockSpec, getDefaultReactSlashMenuItems, type DefaultReactSuggestionItem } from "@blocknote/react";
import {
  BarChart3,
  Check,
  ChartColumnBig,
  ChevronDown,
  CircleCheck,
  Gauge,
  Globe,
  Info,
  LineChart as LineChartIcon,
  ListChecks,
  ListTodo,
  Lock,
  Pencil,
  PieChart as PieChartIcon,
  Plus,
  Trash2,
  TriangleAlert,
  Users,
  X,
} from "lucide-react";
import { useEditorUi } from "./context";

// ───────────────────────────── Poll / vote block ─────────────────────────────

interface PollOption {
  id: string;
  label: string;
}

type VoteMap = Record<string, string[]>;

const DEFAULT_POLL_OPTIONS: PollOption[] = [
  { id: "a", label: "方案 A：先打磨体验" },
  { id: "b", label: "方案 B：先扩充功能" },
  { id: "c", label: "都可以，听大家的" },
];

function newOptionId(): string {
  return "o" + Math.random().toString(36).slice(2, 9);
}

function parseOptions(raw: string): PollOption[] {
  try {
    const arr = JSON.parse(raw);
    if (Array.isArray(arr)) {
      const clean = arr
        .filter((o) => o && typeof o.id === "string" && typeof o.label === "string")
        .map((o) => ({ id: o.id, label: o.label }));
      if (clean.length >= 2) return clean;
    }
  } catch {
    /* fall through */
  }
  return DEFAULT_POLL_OPTIONS;
}

function parseVotes(raw: string): VoteMap {
  try {
    const obj = JSON.parse(raw);
    if (obj && typeof obj === "object" && !Array.isArray(obj)) {
      const out: VoteMap = {};
      for (const [k, v] of Object.entries(obj)) {
        if (Array.isArray(v)) out[k] = v.filter((x): x is string => typeof x === "string");
      }
      return out;
    }
  } catch {
    /* ignore corrupted value */
  }
  return {};
}

function PollView({ block, editor }: { block: any; editor: any }) {
  const ui = useEditorUi();
  const canEdit = ui.canEdit && editor.isEditable !== false;
  // The page owner manages the poll. Editable-share guests may vote on it; they may also
  // change its question/options only when the owner enables the per-poll「公开编辑」policy.
  const isManager = ui.mode === "member" && canEdit;
  const publicEdit: boolean = Boolean(block.props.publicEdit);
  const pollEditable = canEdit && (isManager || publicEdit);
  const canConfigurePublicEdit = isManager;
  const [editing, setEditing] = React.useState(false);
  const [questionDraft, setQuestionDraft] = React.useState("");
  const [multipleDraft, setMultipleDraft] = React.useState(false);
  const [publicEditDraft, setPublicEditDraft] = React.useState(false);
  const [optionsDraft, setOptionsDraft] = React.useState<PollOption[]>([]);

  const question: string = block.props.question || "未命名投票";
  const multiple: boolean = Boolean(block.props.multiple);
  const options = parseOptions(block.props.options || "[]");
  const votes = parseVotes(block.props.votes || "{}");
  const selected: string[] = votes[ui.voterKey] || [];
  const counts = new Map<string, number>();
  for (const option of options) counts.set(option.id, 0);
  let totalVoters = 0;
  for (const picks of Object.values(votes)) {
    if (!Array.isArray(picks) || picks.length === 0) continue;
    totalVoters += 1;
    for (const id of new Set(picks)) {
      if (counts.has(id)) counts.set(id, (counts.get(id) || 0) + 1);
    }
  }
  const maxCount = Math.max(0, ...Array.from(counts.values()));
  const formOpen = editing && pollEditable;

  React.useEffect(() => {
    // Switching back to「仅投票」while an editable guest has the form open closes it live.
    if (!pollEditable && editing) setEditing(false);
  }, [pollEditable, editing]);

  function beginEdit() {
    if (!pollEditable) return;
    setQuestionDraft(question);
    setMultipleDraft(multiple);
    setPublicEditDraft(publicEdit);
    setOptionsDraft(options.map((o) => ({ ...o })));
    setEditing(true);
  }

  function saveEdit() {
    if (!pollEditable) {
      setEditing(false);
      return;
    }
    const cleaned = optionsDraft
      .map((o, i) => ({ id: o.id || newOptionId(), label: o.label.trim() || `选项 ${i + 1}` }))
      .slice(0, 10);
    if (cleaned.length < 2) return;
    const props: Record<string, any> = {
      question: questionDraft.trim() || "未命名投票",
      multiple: multipleDraft,
      options: JSON.stringify(cleaned),
    };
    // Only the owner may change the guest editing policy; guest edits preserve the owner's choice.
    if (canConfigurePublicEdit) props.publicEdit = publicEditDraft;
    editor.updateBlock(block.id, { props });
    setEditing(false);
  }

  function toggleVote(optionId: string) {
    if (!canEdit || formOpen) return;
    const current = votes[ui.voterKey] || [];
    let next: string[];
    if (multiple) {
      next = current.includes(optionId) ? current.filter((x) => x !== optionId) : [...current, optionId];
    } else {
      next = current.includes(optionId) ? [] : [optionId];
    }
    const updated: VoteMap = { ...votes };
    if (next.length) updated[ui.voterKey] = next;
    else delete updated[ui.voterKey];
    editor.updateBlock(block.id, { props: { votes: JSON.stringify(updated) } });
  }

  return (
    <div className={`sd-block poll-block ${formOpen ? "is-editing" : ""}`} contentEditable={false}>
      <div className="block-topline">
        <div className="block-type">
          <span className="block-type-icon poll">
            <ListChecks size={14} />
          </span>
          <span>投票</span>
          <span className="block-dot">·</span>
          <span>{multiple ? "多选" : "单选"}</span>
          <span
            className={`poll-access-badge ${publicEdit ? "open" : "locked"}`}
            title={
              publicEdit
                ? "公开编辑：可编辑分享的访客也可以修改投票的问题、选项和选择方式"
                : "仅投票：可编辑分享的访客只能参与投票，不能修改投票内容；文档所有者始终可编辑"
            }
          >
            {publicEdit ? <Globe size={11} /> : <Lock size={11} />}
            {publicEdit ? "公开编辑" : "仅投票"}
          </span>
        </div>
        {pollEditable && !formOpen && (
          <button type="button" className="block-edit-btn" onClick={beginEdit}>
            <Pencil size={13} /> 编辑
          </button>
        )}
      </div>

      {formOpen ? (
        <div className="block-form">
          <label className="block-field">
            <span>问题</span>
            <input
              className="text-input text-input-sm"
              value={questionDraft}
              maxLength={120}
              autoFocus
              onChange={(e) => setQuestionDraft(e.target.value)}
            />
          </label>
          <div className="block-field-row">
            <div className="block-field">
              <span>选择方式</span>
              <div className="seg-control">
                <button type="button" className={!multipleDraft ? "active" : ""} onClick={() => setMultipleDraft(false)}>
                  单选
                </button>
                <button type="button" className={multipleDraft ? "active" : ""} onClick={() => setMultipleDraft(true)}>
                  多选
                </button>
              </div>
            </div>
          </div>
          {canConfigurePublicEdit ? (
            <div className="block-field poll-access-field">
              <span>公开编辑权限</span>
              <div className="seg-control poll-access-seg" role="group" aria-label="公开编辑权限">
                <button
                  type="button"
                  className={!publicEditDraft ? "active" : ""}
                  aria-pressed={!publicEditDraft}
                  onClick={() => setPublicEditDraft(false)}
                >
                  <Lock size={12} /> 仅投票
                </button>
                <button
                  type="button"
                  className={publicEditDraft ? "active" : ""}
                  aria-pressed={publicEditDraft}
                  onClick={() => setPublicEditDraft(true)}
                >
                  <Globe size={12} /> 公开编辑
                </button>
              </div>
              <p className="poll-access-desc">
                {publicEditDraft
                  ? "可编辑分享链接的访客也能修改问题、选项与选择方式；你作为文档所有者始终可编辑。"
                  : "可编辑分享链接的访客只能参与投票，不能修改问题、选项与选择方式；你作为文档所有者始终可编辑。"}
              </p>
            </div>
          ) : (
            <div className="poll-access-note">
              <Globe size={13} /> 文档所有者已开启「公开编辑」，你可以修改这个问题、选项与选择方式。
            </div>
          )}
          <div className="block-field">
            <span>选项</span>
            <div className="option-edit-list">
              {optionsDraft.map((opt, i) => (
                <div className="option-edit-row" key={opt.id}>
                  <span className="option-edit-index">{i + 1}</span>
                  <input
                    className="text-input text-input-sm"
                    value={opt.label}
                    maxLength={80}
                    placeholder={`选项 ${i + 1}`}
                    onChange={(e) =>
                      setOptionsDraft((list) => list.map((o) => (o.id === opt.id ? { ...o, label: e.target.value } : o)))
                    }
                  />
                  <button
                    type="button"
                    className="icon-btn ghost danger-icon"
                    disabled={optionsDraft.length <= 2}
                    title={optionsDraft.length <= 2 ? "至少保留两个选项" : "删除选项"}
                    onClick={() => setOptionsDraft((list) => list.filter((o) => o.id !== opt.id))}
                  >
                    <X size={15} />
                  </button>
                </div>
              ))}
            </div>
            <button
              type="button"
              className="add-row-btn"
              disabled={optionsDraft.length >= 10}
              onClick={() => setOptionsDraft((list) => [...list, { id: newOptionId(), label: "" }])}
            >
              <Plus size={14} /> 添加选项
            </button>
          </div>
          <div className="block-form-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>
              取消
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={saveEdit}>
              <Check size={15} /> 保存投票设置
            </button>
          </div>
        </div>
      ) : (
        <>
          <h3 className="poll-question">{question}</h3>
          <div className="poll-options" role={multiple ? "group" : "radiogroup"} aria-label={question}>
            {options.map((opt) => {
              const count = counts.get(opt.id) || 0;
              const pct = totalVoters > 0 ? Math.round((count / totalVoters) * 100) : 0;
              const chosen = selected.includes(opt.id);
              const top = count > 0 && count === maxCount;
              return (
                <button
                  key={opt.id}
                  type="button"
                  className={`poll-option ${chosen ? "chosen" : ""} ${top ? "top" : ""}`}
                  disabled={!canEdit}
                  role={multiple ? "checkbox" : "radio"}
                  aria-checked={chosen}
                  onClick={() => toggleVote(opt.id)}
                >
                  <span className="poll-fill" style={{ width: `${pct}%` }} aria-hidden="true" />
                  <span className="poll-marker" aria-hidden="true">
                    {multiple ? (
                      <span className={`poll-check ${chosen ? "on" : ""}`}>{chosen && <Check size={12} strokeWidth={3} />}</span>
                    ) : (
                      <span className={`poll-radio ${chosen ? "on" : ""}`}>
                        <i />
                      </span>
                    )}
                  </span>
                  <span className="poll-label">{opt.label}</span>
                  <span className="poll-count">{count > 0 ? `${count} 票 · ${pct}%` : "0%"}</span>
                </button>
              );
            })}
          </div>
          <div className="poll-foot">
            <span>
              <Users size={13} /> 共 {totalVoters} 人参与{multiple ? " · 可多选" : ""}
            </span>
            {!canEdit ? (
              <span className="poll-hint">
                <Lock size={12} /> 只读模式
              </span>
            ) : selected.length === 0 ? (
              <span className="poll-hint">{!pollEditable ? "点击选项投票 · 投票内容由文档所有者设置" : "点击选项即可投票"}</span>
            ) : (
              <span className="poll-hint voted">已投票 · 再点一次可取消</span>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export const PollBlock = createReactBlockSpec(
  {
    type: "poll",
    propSchema: {
      question: { default: "你更倾向哪个方案？" },
      options: { default: JSON.stringify(DEFAULT_POLL_OPTIONS) },
      multiple: { default: false },
      votes: { default: "{}" },
      publicEdit: { default: false },
    },
    content: "none",
  },
  {
    render: ({ block, editor }) => <PollView block={block} editor={editor} />,
    toExternalHTML: ({ block }) => {
      const options = parseOptions(block.props.options || "[]");
      const votes = parseVotes(block.props.votes || "{}");
      const counts = new Map<string, number>(options.map((o) => [o.id, 0]));
      let totalVoters = 0;
      for (const picks of Object.values(votes)) {
        if (!Array.isArray(picks) || picks.length === 0) continue;
        totalVoters += 1;
        for (const id of new Set(picks)) {
          if (counts.has(id)) counts.set(id, (counts.get(id) || 0) + 1);
        }
      }
      return (
        <div>
          <h3>{block.props.question || "投票"}</h3>
          <ul>
            {options.map((o) => {
              const c = counts.get(o.id) || 0;
              const pct = totalVoters > 0 ? Math.round((c / totalVoters) * 100) : 0;
              return (
                <li key={o.id}>
                  {o.label} — {c} 票（{pct}%）
                </li>
              );
            })}
          </ul>
          <p>
            共 {totalVoters} 人参与 · {block.props.multiple ? "多选" : "单选"}
          </p>
        </div>
      );
    },
  },
);

// ───────────────────────────── Chart block ─────────────────────────────

type ChartKind = "bar" | "line" | "pie";
interface ChartPoint {
  label: string;
  value: number;
}

const DEFAULT_CHART_DATA: ChartPoint[] = [
  { label: "第一周", value: 28 },
  { label: "第二周", value: 42 },
  { label: "第三周", value: 36 },
  { label: "第四周", value: 58 },
];

const CHART_KINDS: { kind: ChartKind; label: string; icon: React.ReactNode }[] = [
  { kind: "bar", label: "柱状图", icon: <BarChart3 size={15} /> },
  { kind: "line", label: "折线图", icon: <LineChartIcon size={15} /> },
  { kind: "pie", label: "饼图", icon: <PieChartIcon size={15} /> },
];

function normalizeKind(v: unknown): ChartKind {
  return v === "line" || v === "pie" ? v : "bar";
}

function parseChartData(raw: string): ChartPoint[] {
  try {
    const arr = JSON.parse(raw);
    if (Array.isArray(arr)) {
      return arr
        .filter((d) => d && typeof d.label === "string" && typeof d.value === "number" && Number.isFinite(d.value))
        .map((d) => ({ label: d.label, value: d.value }));
    }
  } catch {
    /* ignore */
  }
  return DEFAULT_CHART_DATA;
}

const FONT_STACK = '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

/** Plain ECharts gradient descriptor; keeps option building free of a static ECharts import. */
function verticalGradient(colorStops: { offset: number; color: string }[]) {
  return { type: "linear", x: 0, y: 0, x2: 0, y2: 1, colorStops };
}

function buildChartOption(kind: ChartKind, data: ChartPoint[], dark: boolean): any {
  const textColor = dark ? "#a7a095" : "#6f6a63";
  const gridColor = dark ? "rgba(255,255,255,0.08)" : "rgba(47,44,41,0.08)";
  const palette = ["#d97757", "#5b9b84", "#6b7fd7", "#e0a63b", "#c07b9b", "#4f9bb8", "#8b6fc9", "#c9635a", "#86a66a", "#b08934"];
  const labels = data.map((d) => d.label);
  const values = data.map((d) => d.value);

  if (kind === "pie") {
    return {
      color: palette,
      animationDuration: 600,
      animationEasing: "cubicOut",
      tooltip: {
        trigger: "item",
        backgroundColor: dark ? "#34312d" : "#2f2c29",
        borderWidth: 0,
        padding: [8, 12],
        textStyle: { color: "#fff", fontSize: 12, fontFamily: FONT_STACK },
        formatter: "{b}：{c}（{d}%）",
      },
      legend: {
        bottom: 0,
        icon: "circle",
        itemWidth: 8,
        itemHeight: 8,
        itemGap: 18,
        textStyle: { color: textColor, fontSize: 12, fontFamily: FONT_STACK },
      },
      series: [
        {
          type: "pie",
          radius: ["44%", "68%"],
          center: ["50%", "43%"],
          avoidLabelOverlap: true,
          itemStyle: { borderColor: dark ? "#232220" : "#ffffff", borderWidth: 3, borderRadius: 6 },
          label: { show: false },
          emphasis: { scale: true, scaleSize: 6, label: { show: false } },
          labelLine: { show: false },
          data: data.map((d) => ({ name: d.label, value: Math.max(0, d.value) })),
        },
      ],
    };
  }

  const axisCommon = {
    axisLine: { lineStyle: { color: gridColor } },
    axisTick: { show: false },
    axisLabel: { color: textColor, fontSize: 12, fontFamily: FONT_STACK, margin: 12 },
  };
  return {
    color: palette,
    animationDuration: 600,
    animationEasing: "cubicOut",
    tooltip: {
      trigger: "axis",
      backgroundColor: dark ? "#34312d" : "#2f2c29",
      borderWidth: 0,
      padding: [8, 12],
      textStyle: { color: "#fff", fontSize: 12, fontFamily: FONT_STACK },
      axisPointer: { type: kind === "bar" ? "shadow" : "line", lineStyle: { color: "#d97757", opacity: 0.45 } },
    },
    grid: { left: 6, right: 14, top: 20, bottom: 4, containLabel: true },
    xAxis: { type: "category", data: labels, ...axisCommon },
    yAxis: {
      type: "value",
      splitLine: { lineStyle: { color: gridColor, type: "dashed" } },
      axisLabel: { color: textColor, fontSize: 11, fontFamily: FONT_STACK },
    },
    series: [
      kind === "bar"
        ? {
            type: "bar",
            data: values,
            barMaxWidth: 42,
            itemStyle: {
              borderRadius: [7, 7, 0, 0],
              color: verticalGradient([
                { offset: 0, color: "#e89070" },
                { offset: 1, color: "#d97757" },
              ]),
            },
            emphasis: { itemStyle: { color: "#c96546" } },
          }
        : {
            type: "line",
            data: values,
            smooth: 0.4,
            symbol: "circle",
            symbolSize: 8,
            lineStyle: { width: 3, color: "#d97757" },
            itemStyle: { color: "#d97757", borderColor: dark ? "#232220" : "#ffffff", borderWidth: 2 },
            areaStyle: {
              color: verticalGradient([
                { offset: 0, color: "rgba(217,119,87,0.28)" },
                { offset: 1, color: "rgba(217,119,87,0.01)" },
              ]),
            },
          },
    ],
  };
}

function ChartCanvas({ kind, data, dark }: { kind: ChartKind; data: ChartPoint[]; dark: boolean }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const chartRef = React.useRef<any>(null);
  const [state, setState] = React.useState<"loading" | "ready" | "error">("loading");
  const dataKey = JSON.stringify(data);
  const label = `${kind === "bar" ? "柱状图" : kind === "line" ? "折线图" : "饼图"}：${data.map((d) => `${d.label} ${d.value}`).join("，")}`;

  React.useEffect(() => {
    let cancelled = false;
    let observer: ResizeObserver | null = null;
    // ECharts (with only the chart types we use) is split into its own chunk and fetched
    // only when a document actually renders a chart block.
    void import("./chartRuntime")
      .then(({ echarts }) => {
        const el = ref.current;
        if (cancelled || !el) return;
        const chart = echarts.init(el, undefined, { renderer: "canvas" });
        chartRef.current = chart;
        observer = new ResizeObserver(() => chart.resize());
        observer.observe(el);
        setState("ready");
      })
      .catch(() => {
        if (!cancelled) setState("error");
      });
    return () => {
      cancelled = true;
      observer?.disconnect();
      chartRef.current?.dispose();
      chartRef.current = null;
    };
  }, []);

  React.useEffect(() => {
    const chart = chartRef.current;
    if (state !== "ready" || !chart) return;
    chart.setOption(buildChartOption(kind, JSON.parse(dataKey) as ChartPoint[], dark), true);
  }, [state, kind, dataKey, dark]);

  if (state === "error") {
    return <div className="chart-canvas chart-canvas-error" role="img" aria-label={label}>图表组件加载失败，请刷新页面后重试。</div>;
  }
  return <div ref={ref} className="chart-canvas" role="img" aria-label={label} aria-busy={state === "loading"} />;
}

function ChartView({ block, editor }: { block: any; editor: any }) {
  const ui = useEditorUi();
  const canEdit = ui.canEdit && editor.isEditable !== false;
  const [editing, setEditing] = React.useState(false);
  const [titleDraft, setTitleDraft] = React.useState("");
  const [kindDraft, setKindDraft] = React.useState<ChartKind>("bar");
  const [dataDraft, setDataDraft] = React.useState<ChartPoint[]>([]);

  const title: string = block.props.title ?? "数据图表";
  const kind = normalizeKind(block.props.chartType);
  const data = React.useMemo(() => parseChartData(block.props.data || "[]"), [block.props.data]);
  const kindLabel = CHART_KINDS.find((k) => k.kind === kind)?.label || "柱状图";
  const kindIcon = CHART_KINDS.find((k) => k.kind === kind)?.icon;

  function beginEdit() {
    setTitleDraft(title);
    setKindDraft(kind);
    setDataDraft(data.map((d) => ({ ...d })));
    setEditing(true);
  }

  function saveEdit() {
    const cleaned = dataDraft
      .slice(0, 12)
      .map((d, i) => ({
        label: d.label.trim() || `项目 ${i + 1}`,
        value: Number.isFinite(Number(d.value)) ? (kindDraft === "pie" ? Math.max(0, Number(d.value)) : Number(d.value)) : 0,
      }))
      .filter((d) => d.label.length > 0);
    const finalData = cleaned.length ? cleaned : [{ label: "项目一", value: 0 }];
    editor.updateBlock(block.id, {
      props: {
        title: titleDraft.trim() || "数据图表",
        chartType: kindDraft,
        data: JSON.stringify(finalData),
      },
    });
    setEditing(false);
  }

  return (
    <div className={`sd-block chart-block ${editing ? "is-editing" : ""}`} contentEditable={false}>
      <div className="block-topline">
        <div className="block-type">
          <span className="block-type-icon chart">
            <ChartColumnBig size={14} />
          </span>
          <span>图表</span>
          <span className="block-dot">·</span>
          <span>{kindLabel}</span>
        </div>
        {canEdit && !editing && (
          <button type="button" className="block-edit-btn" onClick={beginEdit}>
            <Pencil size={13} /> 编辑
          </button>
        )}
      </div>

      {editing ? (
        <div className="block-form">
          <label className="block-field">
            <span>图表标题</span>
            <input
              className="text-input text-input-sm"
              value={titleDraft}
              maxLength={60}
              autoFocus
              placeholder="给图表起个标题"
              onChange={(e) => setTitleDraft(e.target.value)}
            />
          </label>
          <div className="block-field">
            <span>图表类型</span>
            <div className="seg-control seg-wide">
              {CHART_KINDS.map((k) => (
                <button key={k.kind} type="button" className={kindDraft === k.kind ? "active" : ""} onClick={() => setKindDraft(k.kind)}>
                  {k.icon} {k.label}
                </button>
              ))}
            </div>
          </div>
          <div className="block-field">
            <span>数据（{kindDraft === "pie" ? "饼图只展示非负数值" : "可填写正负数"}）</span>
            <div className="chart-data-list">
              <div className="chart-data-row chart-data-head">
                <span>标签</span>
                <span>数值</span>
                <span />
              </div>
              {dataDraft.map((row, i) => (
                <div className="chart-data-row" key={i}>
                  <input
                    className="text-input text-input-sm"
                    value={row.label}
                    maxLength={24}
                    placeholder={`项目 ${i + 1}`}
                    onChange={(e) => setDataDraft((list) => list.map((d, idx) => (idx === i ? { ...d, label: e.target.value } : d)))}
                  />
                  <input
                    className="text-input text-input-sm"
                    type="number"
                    step="any"
                    value={Number.isFinite(row.value) ? String(row.value) : ""}
                    onChange={(e) =>
                      setDataDraft((list) => list.map((d, idx) => (idx === i ? { ...d, value: e.target.value === "" ? NaN : Number(e.target.value) } : d)))
                    }
                  />
                  <button
                    type="button"
                    className="icon-btn ghost danger-icon"
                    disabled={dataDraft.length <= 1}
                    title={dataDraft.length <= 1 ? "至少保留一行数据" : "删除这行"}
                    onClick={() => setDataDraft((list) => list.filter((_, idx) => idx !== i))}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
            </div>
            <button
              type="button"
              className="add-row-btn"
              disabled={dataDraft.length >= 12}
              onClick={() => setDataDraft((list) => [...list, { label: "", value: 0 }])}
            >
              <Plus size={14} /> 添加一行数据
            </button>
          </div>
          <div className="block-form-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>
              取消
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={saveEdit}>
              <Check size={15} /> 保存图表
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="chart-title-row">
            <h3 className="chart-title">{title}</h3>
            <span className="chart-kind-chip">
              {kindIcon} {kindLabel}
            </span>
          </div>
          {data.length === 0 ? (
            <div className="chart-empty">还没有数据，点击右上角「编辑」添加。</div>
          ) : (
            <ChartCanvas kind={kind} data={data} dark={ui.theme === "dark"} />
          )}
        </>
      )}
    </div>
  );
}

export const ChartBlock = createReactBlockSpec(
  {
    type: "chart",
    propSchema: {
      title: { default: "本月进度" },
      chartType: { default: "bar" },
      data: { default: JSON.stringify(DEFAULT_CHART_DATA) },
    },
    content: "none",
  },
  {
    render: ({ block, editor }) => <ChartView block={block} editor={editor} />,
    toExternalHTML: ({ block }) => {
      const kind = normalizeKind(block.props.chartType);
      const data = parseChartData(block.props.data || "[]");
      const kindLabel = CHART_KINDS.find((k) => k.kind === kind)?.label || "柱状图";
      return (
        <div>
          <h3>{block.props.title || "数据图表"}</h3>
          <p>图表类型：{kindLabel}</p>
          <table>
            <thead>
              <tr>
                <th>标签</th>
                <th>数值</th>
              </tr>
            </thead>
            <tbody>
              {data.map((d, i) => (
                <tr key={i}>
                  <td>{d.label}</td>
                  <td>{d.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    },
  },
);

// ───────────────────────────── Callout block ─────────────────────────────

type CalloutTone = "info" | "warning" | "success" | "todo";

const CALLOUT_TONES: { id: CalloutTone; label: string; icon: React.ReactNode }[] = [
  { id: "info", label: "信息", icon: <Info size={18} /> },
  { id: "warning", label: "注意", icon: <TriangleAlert size={18} /> },
  { id: "success", label: "成功", icon: <CircleCheck size={18} /> },
  { id: "todo", label: "待办", icon: <ListTodo size={18} /> },
];

function normalizeCalloutTone(v: unknown): CalloutTone {
  return v === "warning" || v === "success" || v === "todo" ? v : "info";
}

function calloutToneMeta(tone: CalloutTone) {
  return CALLOUT_TONES.find((t) => t.id === tone) || CALLOUT_TONES[0];
}

function CalloutView({ block, editor, contentRef }: { block: any; editor: any; contentRef: (el: HTMLElement | null) => void }) {
  const ui = useEditorUi();
  const canEdit = ui.canEdit && editor.isEditable !== false;
  const tone = normalizeCalloutTone(block.props.tone);
  const meta = calloutToneMeta(tone);
  const title: string = typeof block.props.title === "string" ? block.props.title : "";
  const syncedCollapsed = Boolean(block.props.collapsed);
  // Collapse state is stored on the block so every collaborator sees the same layout.
  // Read-only members and share visitors cannot write block props, so they get a local override.
  const [localCollapsed, setLocalCollapsed] = React.useState<boolean | null>(null);
  const [titleDraft, setTitleDraft] = React.useState(title);
  const titleFocused = React.useRef(false);

  React.useEffect(() => {
    setLocalCollapsed(null);
  }, [syncedCollapsed]);

  React.useEffect(() => {
    if (!titleFocused.current) setTitleDraft(title);
  }, [title]);

  const collapsed = localCollapsed ?? syncedCollapsed;

  function toggleCollapsed() {
    if (canEdit) editor.updateBlock(block.id, { props: { collapsed: !syncedCollapsed } });
    else setLocalCollapsed(!collapsed);
  }

  function commitTitle() {
    const clean = titleDraft.trim().slice(0, 60);
    if (clean !== title) editor.updateBlock(block.id, { props: { title: clean } });
    setTitleDraft(clean);
  }

  return (
    <div className={`sd-block callout-block tone-${tone} ${collapsed ? "is-collapsed" : ""}`} data-tone={tone}>
      <div className="callout-main">
        <span className="callout-icon" aria-hidden="true">
          {meta.icon}
        </span>
        <div className="callout-body">
          <div className="callout-head" contentEditable={false}>
            {canEdit ? (
              <input
                className="callout-title-input"
                value={titleDraft}
                placeholder={meta.label}
                maxLength={60}
                aria-label="提示框标题"
                onChange={(e) => {
                  const next = e.target.value;
                  setTitleDraft(next);
                  // Commit as you type so a collaborator sees the title live and closing the tab
                  // while the input still has focus never loses the last characters.
                  if (next !== title) editor.updateBlock(block.id, { props: { title: next } });
                }}
                onFocus={() => {
                  titleFocused.current = true;
                }}
                onBlur={() => {
                  titleFocused.current = false;
                  commitTitle();
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    (e.currentTarget as HTMLInputElement).blur();
                  }
                }}
              />
            ) : (
              <span className="callout-title">{title || meta.label}</span>
            )}
            {canEdit && (
              <span className="callout-tones" contentEditable={false} role="group" aria-label="提示框类型">
                {CALLOUT_TONES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={`callout-tone-btn tone-${t.id} ${t.id === tone ? "active" : ""}`}
                    onClick={() => editor.updateBlock(block.id, { props: { tone: t.id } })}
                    title={`切换为${t.label}`}
                    aria-label={`切换为${t.label}`}
                    aria-pressed={t.id === tone}
                  >
                    {t.icon}
                  </button>
                ))}
              </span>
            )}
            <button
              type="button"
              className="callout-toggle"
              onClick={toggleCollapsed}
              aria-expanded={!collapsed}
              title={collapsed ? "展开提示框" : "折叠提示框"}
              aria-label={collapsed ? "展开提示框" : "折叠提示框"}
            >
              <ChevronDown size={15} />
            </button>
          </div>
          <div
            ref={contentRef}
            className={`callout-content ${collapsed ? "is-collapsed" : ""}`}
            data-placeholder={canEdit ? "输入提示内容…" : undefined}
          />
        </div>
      </div>
    </div>
  );
}

export const CalloutBlock = createReactBlockSpec(
  {
    type: "callout",
    propSchema: {
      tone: { default: "info" },
      title: { default: "提示" },
      collapsed: { default: false },
    },
    content: "inline",
  },
  {
    render: ({ block, editor, contentRef }) => <CalloutView block={block} editor={editor} contentRef={contentRef as any} />,
    toExternalHTML: ({ block, contentRef }) => {
      const tone = normalizeCalloutTone(block.props.tone);
      const meta = calloutToneMeta(tone);
      const title: string = typeof block.props.title === "string" ? block.props.title : "";
      return (
        <div className={`callout-export tone-${tone}`}>
          <p className="callout-export-title">
            <strong>
              {meta.label}
              {title ? ` · ${title}` : ""}
            </strong>
          </p>
          <div className="callout-export-body" ref={contentRef as any} />
        </div>
      );
    },
  },
);

// ───────────────────────────── Status badge block ─────────────────────────────

type StatusTone = "gray" | "blue" | "green" | "amber" | "red";

const STATUS_TONES: { id: StatusTone; label: string }[] = [
  { id: "gray", label: "灰色" },
  { id: "blue", label: "蓝色" },
  { id: "green", label: "绿色" },
  { id: "amber", label: "琥珀色" },
  { id: "red", label: "红色" },
];

function normalizeStatusTone(v: unknown): StatusTone {
  return v === "gray" || v === "green" || v === "amber" || v === "red" ? v : "blue";
}

function StatusView({ block, editor, contentRef }: { block: any; editor: any; contentRef: (el: HTMLElement | null) => void }) {
  const ui = useEditorUi();
  const canEdit = ui.canEdit && editor.isEditable !== false;
  const tone = normalizeStatusTone(block.props.tone);
  return (
    <div className={`sd-block status-block tone-${tone}`}>
      <span className="status-pill" data-tone={tone}>
        <span className="status-dot" aria-hidden="true" contentEditable={false} />
        <span ref={contentRef as any} className="status-text" data-placeholder={canEdit ? "状态" : undefined} />
      </span>
      {canEdit && (
        <span className="status-tones" contentEditable={false} role="group" aria-label="徽章颜色">
          {STATUS_TONES.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`status-tone-btn tone-${t.id} ${t.id === tone ? "active" : ""}`}
              onClick={() => editor.updateBlock(block.id, { props: { tone: t.id } })}
              title={t.label}
              aria-label={t.label}
              aria-pressed={t.id === tone}
            >
              <i />
            </button>
          ))}
        </span>
      )}
    </div>
  );
}

export const StatusBlock = createReactBlockSpec(
  {
    type: "status",
    propSchema: {
      tone: { default: "blue" },
    },
    content: "inline",
  },
  {
    render: ({ block, editor, contentRef }) => <StatusView block={block} editor={editor} contentRef={contentRef as any} />,
    toExternalHTML: ({ block, contentRef }) => {
      const tone = normalizeStatusTone(block.props.tone);
      return (
        <div className="status-export">
          <span className="status-pill" data-tone={tone}>
            <span className="status-dot" />
            <span ref={contentRef as any} />
          </span>
        </div>
      );
    },
  },
);

// ───────────────────────────── Checklist block ─────────────────────────────

interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

const MAX_CHECKLIST_ITEMS = 50;
const EMPTY_CHECKLIST_ITEMS: ChecklistItem[] = [{ id: "item-1", text: "", done: false }];

function newChecklistItemId(): string {
  return "i" + Math.random().toString(36).slice(2, 9);
}

function parseChecklistItems(raw: unknown): ChecklistItem[] {
  let arr: unknown = raw;
  if (typeof raw === "string") {
    try {
      arr = JSON.parse(raw);
    } catch {
      arr = [];
    }
  }
  if (!Array.isArray(arr)) return [{ id: "item-1", text: "", done: false }];
  const clean = arr
    .filter((item) => item && typeof item === "object")
    .slice(0, MAX_CHECKLIST_ITEMS)
    .map((item: any, i) => ({
      id: typeof item.id === "string" && item.id ? item.id.slice(0, 40) : `item-${i + 1}`,
      text: typeof item.text === "string" ? item.text.slice(0, 300) : "",
      done: Boolean(item.done),
    }));
  return clean.length ? clean : [{ id: "item-1", text: "", done: false }];
}

function checklistStats(items: ChecklistItem[]): { total: number; done: number; pct: number } {
  let total = 0;
  let done = 0;
  for (const item of items) {
    if (!item.text.trim()) continue;
    total += 1;
    if (item.done) done += 1;
  }
  return { total, done, pct: total > 0 ? Math.round((done / total) * 100) : 0 };
}

function resizeChecklistInput(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = "auto";
  el.style.height = `${Math.max(24, el.scrollHeight)}px`;
}

function ChecklistView({ block, editor }: { block: any; editor: any }) {
  const ui = useEditorUi();
  const canToggle = ui.canEdit && editor.isEditable !== false;
  // The owner manages the checklist and its share policy. Editable-share guests may always
  // tick existing rows; they may edit text/add/remove rows only when「公开编辑」is enabled.
  const isManager = ui.mode === "member" && canToggle;
  const publicEdit = Boolean(block.props.publicEdit);
  const canEditContent = canToggle && (isManager || publicEdit);
  const canConfigurePublicEdit = isManager;
  const title: string = typeof block.props.title === "string" ? block.props.title : "";
  const items = React.useMemo(() => parseChecklistItems(block.props.items || "[]"), [block.props.items]);
  const stats = checklistStats(items);
  const [titleDraft, setTitleDraft] = React.useState(title);
  const [permOpen, setPermOpen] = React.useState(false);
  const [permDraft, setPermDraft] = React.useState(false);
  const titleFocused = React.useRef(false);
  const inputRefs = React.useRef(new Map<string, HTMLTextAreaElement>());
  const inputWidths = React.useRef(new Map<HTMLTextAreaElement, number>());
  const focusNextRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (!titleFocused.current) setTitleDraft(title);
  }, [title]);

  React.useEffect(() => {
    if (!canConfigurePublicEdit) setPermOpen(false);
  }, [canConfigurePublicEdit]);

  // Keep wrapped multi-line items tall enough to show all text.
  React.useLayoutEffect(() => {
    for (const el of inputRefs.current.values()) resizeChecklistInput(el);
  }, [block.props.items, canEditContent]);

  // Re-measure wrapped item rows when their column width changes (viewport rotation/resize,
  // sidebar collapse) or when the self-hosted document font finishes loading.
  React.useEffect(() => {
    if (!canEditContent || typeof ResizeObserver === "undefined") return;
    const widths = inputWidths.current;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const el = entry.target as HTMLTextAreaElement;
        const width = el.clientWidth;
        if (widths.get(el) === width) continue;
        widths.set(el, width);
        resizeChecklistInput(el);
      }
    });
    for (const el of inputRefs.current.values()) {
      widths.set(el, el.clientWidth);
      observer.observe(el);
    }
    const fonts = (document as any).fonts as FontFaceSet | undefined;
    const refit = () => {
      for (const el of inputRefs.current.values()) resizeChecklistInput(el);
    };
    void fonts?.ready?.then(refit).catch(() => undefined);
    fonts?.addEventListener?.("loadingdone", refit);
    return () => {
      observer.disconnect();
      fonts?.removeEventListener?.("loadingdone", refit);
    };
  }, [block.props.items, canEditContent]);

  React.useEffect(() => {
    const id = focusNextRef.current;
    if (!id) return;
    focusNextRef.current = null;
    const el = inputRefs.current.get(id);
    if (!el) return;
    el.focus();
    const len = el.value.length;
    try {
      el.setSelectionRange(len, len);
    } catch {
      /* selection is best-effort */
    }
  }, [block.props.items]);

  function commitItems(next: ChecklistItem[]) {
    if (!canEditContent) return;
    editor.updateBlock(block.id, { props: { items: JSON.stringify(next.slice(0, MAX_CHECKLIST_ITEMS)) } });
  }

  function updateItem(id: string, patch: Partial<ChecklistItem>) {
    commitItems(items.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }

  function toggleItem(id: string) {
    if (!canToggle) return;
    const target = items.find((item) => item.id === id);
    if (!target || !target.text.trim()) return;
    const next = items.map((item) => (item.id === id ? { ...item, done: !target.done } : item));
    editor.updateBlock(block.id, { props: { items: JSON.stringify(next.slice(0, MAX_CHECKLIST_ITEMS)) } });
  }

  function addItem(afterIndex?: number) {
    if (!canEditContent || items.length >= MAX_CHECKLIST_ITEMS) return;
    const fresh: ChecklistItem = { id: newChecklistItemId(), text: "", done: false };
    const next = [...items];
    const at = afterIndex === undefined ? next.length : Math.min(next.length, afterIndex + 1);
    next.splice(at, 0, fresh);
    focusNextRef.current = fresh.id;
    commitItems(next);
  }

  function removeItem(id: string) {
    if (!canEditContent || items.length <= 1) return;
    const idx = items.findIndex((item) => item.id === id);
    if (idx < 0) return;
    const next = items.filter((item) => item.id !== id);
    focusNextRef.current = next[Math.max(0, idx - 1)]?.id ?? null;
    commitItems(next);
  }

  function focusItemAt(index: number) {
    const item = items[Math.max(0, Math.min(items.length - 1, index))];
    if (!item) return;
    const el = inputRefs.current.get(item.id);
    if (!el) return;
    el.focus();
    const len = el.value.length;
    try {
      el.setSelectionRange(len, len);
    } catch {
      /* selection is best-effort */
    }
  }

  function commitTitle() {
    if (!canEditContent) return;
    const clean = titleDraft.trim().slice(0, 80);
    if (clean !== title) editor.updateBlock(block.id, { props: { title: clean } });
    setTitleDraft(clean);
  }

  function togglePermPanel() {
    if (!canConfigurePublicEdit) return;
    if (permOpen) {
      setPermOpen(false);
      return;
    }
    setPermDraft(publicEdit);
    setPermOpen(true);
  }

  function savePublicEdit() {
    if (!canConfigurePublicEdit) {
      setPermOpen(false);
      return;
    }
    editor.updateBlock(block.id, { props: { publicEdit: permDraft } });
    setPermOpen(false);
  }

  const complete = stats.total > 0 && stats.done === stats.total;

  return (
    <div className={`sd-block checklist-block ${complete ? "is-complete" : ""}`} contentEditable={false}>
      <div className="checklist-head">
        <span className="checklist-badge" aria-hidden="true">
          <ListTodo size={15} />
        </span>
        {canEditContent ? (
          <input
            className="checklist-title-input"
            value={titleDraft}
            maxLength={80}
            placeholder="清单标题（可选）"
            aria-label="清单标题"
            onChange={(e) => {
              const next = e.target.value;
              setTitleDraft(next);
              if (next !== title) editor.updateBlock(block.id, { props: { title: next } });
            }}
            onFocus={() => {
              titleFocused.current = true;
            }}
            onBlur={() => {
              titleFocused.current = false;
              commitTitle();
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Enter") {
                e.preventDefault();
                commitTitle();
                focusItemAt(0);
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                focusItemAt(0);
              }
            }}
          />
        ) : title.trim() ? (
          <h3 className="checklist-title">{title}</h3>
        ) : (
          <span className="checklist-title checklist-title-empty">待办清单</span>
        )}
        {canConfigurePublicEdit && (
          <button
            type="button"
            className={`checklist-access-btn ${publicEdit ? "open" : "locked"}`}
            onClick={togglePermPanel}
            aria-expanded={permOpen}
            title="设置可编辑分享链接访客的清单权限"
            aria-label="设置可编辑分享访问权限"
          >
            {publicEdit ? <Globe size={12} /> : <Lock size={12} />}
            <span>{publicEdit ? "公开编辑" : "仅勾选"}</span>
          </button>
        )}
        <span className={`checklist-count ${complete ? "is-complete" : ""}`} aria-live="polite">
          {stats.total > 0 ? `${stats.done}/${stats.total} 已完成` : "待填写"}
        </span>
      </div>
      {permOpen && canConfigurePublicEdit && (
        <div className="block-form checklist-perm-form">
          <div className="block-field poll-access-field">
            <span>可编辑分享权限</span>
            <div className="seg-control poll-access-seg" role="group" aria-label="可编辑分享权限">
              <button
                type="button"
                className={!permDraft ? "active" : ""}
                aria-pressed={!permDraft}
                onClick={() => setPermDraft(false)}
              >
                <Lock size={12} /> 仅勾选
              </button>
              <button
                type="button"
                className={permDraft ? "active" : ""}
                aria-pressed={permDraft}
                onClick={() => setPermDraft(true)}
              >
                <Globe size={12} /> 公开编辑
              </button>
            </div>
            <p className="poll-access-desc">
              {permDraft
                ? "可编辑分享链接的访客可以自由编辑清单：修改标题与条目内容、勾选/取消勾选、增删条目；你作为文档所有者始终可自由编辑。"
                : "可编辑分享链接的访客只能勾选或取消勾选已有清单项，不能修改标题、条目内容，也不能增删条目；你作为文档所有者始终可自由编辑。"}
            </p>
          </div>
          <div className="block-form-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPermOpen(false)}>
              取消
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={savePublicEdit}>
              <Check size={15} /> 保存权限设置
            </button>
          </div>
        </div>
      )}
      {stats.total > 0 && (
        <div className="checklist-progress" aria-hidden="true">
          <i style={{ width: `${stats.pct}%` }} />
        </div>
      )}
      <div className="checklist-items">
        {items.map((item, index) => {
          const empty = !item.text.trim();
          const isDone = item.done && !empty;
          return (
            <div className={`checklist-item ${isDone ? "is-done" : ""}`} key={item.id}>
              <button
                type="button"
                className="checklist-check"
                role="checkbox"
                aria-checked={isDone}
                aria-label={isDone ? `取消完成：${item.text || "待办事项"}` : `标记完成：${item.text || "待办事项"}`}
                disabled={!canToggle || empty}
                title={!canToggle ? "只读" : empty ? "先填写内容" : isDone ? "标记为未完成" : "标记为已完成"}
                onClick={() => toggleItem(item.id)}
              >
                <Check size={13} strokeWidth={3.2} aria-hidden="true" />
              </button>
              {canEditContent ? (
                <textarea
                  ref={(el) => {
                    if (el) {
                      inputRefs.current.set(item.id, el);
                      resizeChecklistInput(el);
                    } else {
                      inputRefs.current.delete(item.id);
                    }
                  }}
                  className="checklist-item-input"
                  rows={1}
                  value={item.text}
                  maxLength={300}
                  placeholder="添加待办事项…"
                  aria-label={`待办事项 ${index + 1}`}
                  onChange={(e) => {
                    const next = e.target.value;
                    resizeChecklistInput(e.currentTarget);
                    updateItem(item.id, { text: next, ...(next.trim() === "" ? { done: false } : {}) });
                  }}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return;
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      addItem(index);
                    } else if (e.key === "Backspace" && item.text === "" && items.length > 1) {
                      e.preventDefault();
                      removeItem(item.id);
                    } else if (e.key === "ArrowUp") {
                      e.preventDefault();
                      focusItemAt(index - 1);
                    } else if (e.key === "ArrowDown") {
                      e.preventDefault();
                      focusItemAt(index + 1);
                    }
                  }}
                />
              ) : (
                <span className="checklist-item-text">{item.text}</span>
              )}
              {canEditContent && items.length > 1 && (
                <button
                  type="button"
                  className="checklist-item-del"
                  title="删除这一项"
                  aria-label={`删除待办事项：${item.text || index + 1}`}
                  onClick={() => removeItem(item.id)}
                >
                  <X size={14} />
                </button>
              )}
            </div>
          );
        })}
      </div>
      {canEditContent && (
        <button type="button" className="checklist-add" onClick={() => addItem()} disabled={items.length >= MAX_CHECKLIST_ITEMS}>
          <Plus size={14} /> 添加待办事项
        </button>
      )}
    </div>
  );
}

export const ChecklistBlock = createReactBlockSpec(
  {
    type: "checklist",
    propSchema: {
      title: { default: "待办清单" },
      items: { default: JSON.stringify(EMPTY_CHECKLIST_ITEMS) },
      publicEdit: { default: false },
    },
    content: "none",
  },
  {
    render: ({ block, editor }) => <ChecklistView block={block} editor={editor} />,
    toExternalHTML: ({ block }) => {
      const title: string = typeof block.props.title === "string" ? block.props.title.trim() : "";
      const items = parseChecklistItems(block.props.items || "[]").filter((item) => item.text.trim());
      return (
        <div className="checklist-export">
          {title && (
            <p className="checklist-export-title">
              <strong>{title}</strong>
            </p>
          )}
          {items.length > 0 && (
            <ul>
              {items.map((item) => (
                <li key={item.id} data-checked={item.done ? "true" : undefined}>
                  <input type="checkbox" checked={item.done} readOnly />
                  <p>{item.text.trim()}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      );
    },
  },
);

// ───────────────────────────── Progress bar block ─────────────────────────────

function clampProgress(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function progressStatusLabel(value: number): string {
  if (value >= 100) return "已完成";
  if (value <= 0) return "未开始";
  return "进行中";
}

function ProgressView({ block, editor }: { block: any; editor: any }) {
  const ui = useEditorUi();
  const canEdit = ui.canEdit && editor.isEditable !== false;
  const [editing, setEditing] = React.useState(false);
  const [labelDraft, setLabelDraft] = React.useState("");
  const [valueDraft, setValueDraft] = React.useState(0);

  const label: string = typeof block.props.label === "string" && block.props.label.trim() ? block.props.label : "项目进度";
  const value = clampProgress(block.props.value);
  const stateLabel = progressStatusLabel(value);

  function beginEdit() {
    if (!canEdit) return;
    setLabelDraft(label);
    setValueDraft(value);
    setEditing(true);
  }

  function saveEdit() {
    if (!canEdit) {
      setEditing(false);
      return;
    }
    editor.updateBlock(block.id, {
      props: {
        label: labelDraft.trim().slice(0, 60) || "项目进度",
        value: clampProgress(valueDraft),
      },
    });
    setEditing(false);
  }

  return (
    <div className={`sd-block chart-block progress-block ${editing ? "is-editing" : ""}`} contentEditable={false}>
      <div className="block-topline">
        <div className="block-type">
          <span className="block-type-icon progress">
            <Gauge size={14} />
          </span>
          <span>进度条</span>
          <span className="block-dot">·</span>
          <span>{progressStatusLabel(value)}</span>
        </div>
        {canEdit && !editing && (
          <button type="button" className="block-edit-btn" onClick={beginEdit}>
            <Pencil size={13} /> 编辑
          </button>
        )}
      </div>

      {editing ? (
        <div className="block-form">
          <label className="block-field">
            <span>进度名称</span>
            <input
              className="text-input text-input-sm"
              value={labelDraft}
              maxLength={60}
              autoFocus
              placeholder="例如：项目进度"
              onChange={(e) => setLabelDraft(e.target.value)}
            />
          </label>
          <label className="block-field">
            <span>完成度：{clampProgress(valueDraft)}%</span>
            <div className="progress-edit-row">
              <input
                className="progress-range"
                type="range"
                min={0}
                max={100}
                step={1}
                value={clampProgress(valueDraft)}
                onChange={(e) => setValueDraft(Number(e.target.value))}
                aria-label="完成百分比"
              />
              <div className="progress-number">
                <input
                  className="text-input text-input-sm"
                  type="number"
                  min={0}
                  max={100}
                  step={1}
                  value={Number.isFinite(valueDraft) ? String(clampProgress(valueDraft)) : "0"}
                  onChange={(e) => setValueDraft(e.target.value === "" ? 0 : Number(e.target.value))}
                  aria-label="完成百分比数值"
                />
                <span>%</span>
              </div>
            </div>
          </label>
          <div className="progress-preview" aria-hidden="true">
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${clampProgress(valueDraft)}%` }} />
            </div>
          </div>
          <div className="block-form-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>
              取消
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={saveEdit}>
              <Check size={15} /> 保存进度
            </button>
          </div>
        </div>
      ) : (
        <div className="progress-view">
          <div className="progress-head">
            <span className="progress-label">{label}</span>
            <span className="progress-value">
              {value}
              <small>%</small>
            </span>
          </div>
          <div
            className={`progress-track ${value >= 100 ? "is-complete" : ""}`}
            role="progressbar"
            aria-label={label}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={value}
            aria-valuetext={`${value}%（${stateLabel}）`}
          >
            <div className="progress-fill" style={{ width: `${value}%` }} />
          </div>
          <div className="progress-foot">
            <span>{stateLabel}</span>
            <span>{value >= 100 ? "已全部完成" : `还剩 ${100 - value}%`}</span>
          </div>
        </div>
      )}
    </div>
  );
}

export const ProgressBlock = createReactBlockSpec(
  {
    type: "progress",
    propSchema: {
      label: { default: "项目进度" },
      value: { default: 35 },
    },
    content: "none",
  },
  {
    render: ({ block, editor }) => <ProgressView block={block} editor={editor} />,
    toExternalHTML: ({ block }) => {
      const label: string = typeof block.props.label === "string" && block.props.label.trim() ? block.props.label : "项目进度";
      const value = clampProgress(block.props.value);
      return (
        <div className="progress-export">
          <p>
            <strong>{label}</strong>：{value}%（{progressStatusLabel(value)}）
          </p>
          <div className="progress-export-track">
            <div className={`progress-export-fill ${value >= 100 ? "is-complete" : ""}`} style={{ width: `${value}%` }} />
          </div>
        </div>
      );
    },
  },
);

// ───────────────────────────── Schema & slash menu ─────────────────────────────

export const docSchema = BlockNoteSchema.create({
  blockSpecs: {
    ...defaultBlockSpecs,
    poll: PollBlock(),
    chart: ChartBlock(),
    callout: CalloutBlock(),
    status: StatusBlock(),
    checklist: ChecklistBlock(),
    progress: ProgressBlock(),
  },
});

export type DocEditorType = typeof docSchema.BlockNoteEditor;

function appendParagraph(editor: any, insertedId: string) {
  try {
    editor.insertBlocks([{ type: "paragraph" }], insertedId, "after");
  } catch {
    /* optional trailing paragraph */
  }
}

export function getSlashItems(editor: any): DefaultReactSuggestionItem[] {
  // Replace BlockNote's bare checklist rows with Pageberth's checklist card (optional built-in
  // title, progress count, Enter-to-add, delete and wrapping items) while keeping the native
  // checkListItem block in the schema for existing documents.
  const checklistItem: DefaultReactSuggestionItem = {
    title: "检查清单",
    subtext: "带可选标题的待办清单，自动统计完成进度",
    aliases: ["checklist", "todo", "todolist", "tasks", "清单", "检查清单", "待办清单", "待办", "任务清单", "清单标题", "qingdan", "jianchaqingdan"],
    group: "基础",
    icon: <ListTodo size={18} />,
    onItemClick: () => {
      const inserted = insertOrUpdateBlockForSlashMenu(editor, {
        type: "checklist",
        props: { title: "待办清单", items: JSON.stringify(EMPTY_CHECKLIST_ITEMS) },
      } as any);
      appendParagraph(editor, inserted.id);
      try {
        window.setTimeout(() => {
          const input = document.querySelector(`[data-id="${inserted.id}"] .checklist-item-input`) as HTMLTextAreaElement | null;
          input?.focus();
        }, 80);
      } catch {
        /* optional initial focus */
      }
    },
  };
  // Keep the replacement item in its original "基础" slot so BlockNote's group ordering and
  // group keys stay unique.
  let replaced = false;
  const defaults: DefaultReactSuggestionItem[] = getDefaultReactSlashMenuItems(editor).map((item) => {
    if (!replaced && /检查清单|checklist|check list/i.test(item.title || "")) {
      replaced = true;
      return checklistItem;
    }
    return item;
  });
  if (!replaced) defaults.push(checklistItem);
  const custom: DefaultReactSuggestionItem[] = [
    {
      title: "提示框",
      subtext: "信息、注意、成功或待办提示，可折叠",
      aliases: [
        "callout",
        "notice",
        "tips",
        "提示框",
        "提示",
        "标注",
        "注意",
        "警告",
        "强调",
        "tis",
        "tishikuang",
      ],
      group: "提示与状态",
      icon: <Info size={18} />,
      onItemClick: () => {
        const inserted = insertOrUpdateBlockForSlashMenu(editor, {
          type: "callout",
          props: { tone: "info", title: "提示", collapsed: false },
          content: [],
        } as any);
        appendParagraph(editor, inserted.id);
        try {
          editor.setTextCursorPosition(inserted.id, "end");
        } catch {
          /* cursor placement is best-effort */
        }
      },
    },
    {
      title: "状态徽章",
      subtext: "彩色小标签：进行中、已完成、阻塞…",
      aliases: ["status", "badge", "tag", "label", "状态", "状态徽章", "徽章", "标签", "进度", "zt", "zhuangtai"],
      group: "提示与状态",
      icon: <CircleCheck size={18} />,
      onItemClick: () => {
        const inserted = insertOrUpdateBlockForSlashMenu(editor, {
          type: "status",
          props: { tone: "blue" },
          content: [{ type: "text", text: "进行中", styles: {} }],
        } as any);
        appendParagraph(editor, inserted.id);
        try {
          editor.setTextCursorPosition(inserted.id, "end");
        } catch {
          /* cursor placement is best-effort */
        }
      },
    },
    {
      title: "进度条",
      subtext: "展示任务或项目的完成百分比",
      aliases: ["progress", "progressbar", "percent", "进度", "进度条", "完成度", "百分比", "jindu", "jindutiao"],
      group: "提示与状态",
      icon: <Gauge size={18} />,
      onItemClick: () => {
        const inserted = insertOrUpdateBlockForSlashMenu(editor, { type: "progress", props: { label: "项目进度", value: 35 } } as any);
        appendParagraph(editor, inserted.id);
      },
    },
    {
      title: "投票",
      subtext: "发起单选或多选投票",
      aliases: ["poll", "vote", "toupiao", "xuanju", "投票", "单选", "多选", "问卷", "选择"],
      group: "互动与数据",
      icon: <ListChecks size={18} />,
      onItemClick: () => {
        const inserted = insertOrUpdateBlockForSlashMenu(editor, { type: "poll" });
        appendParagraph(editor, inserted.id);
      },
    },
    {
      title: "图表",
      subtext: "插入柱状图、折线图或饼图",
      aliases: ["chart", "graph", "tubiao", "图表", "柱状图", "折线图", "饼图", "数据"],
      group: "互动与数据",
      icon: <ChartColumnBig size={18} />,
      onItemClick: () => {
        const inserted = insertOrUpdateBlockForSlashMenu(editor, { type: "chart" });
        appendParagraph(editor, inserted.id);
      },
    },
  ];
  return [...defaults, ...custom];
}

// Markdown export: BlockNote's built-in exporter does not serialize React custom blocks, so
// replace poll/chart blocks with standard heading/list blocks for the Markdown pass only.
function exportText(text: string) {
  return [{ type: "text", text, styles: {} }];
}

// Tiny valid data URLs. During export we temporarily substitute internal image URLs with these
// placeholders: BlockNote's HTML exporter otherwise probes `superdoc-asset://…` in the DOM and
// the browser logs an ERR_UNKNOWN_URL_SCHEME error. Each placeholder is unique per asset, so an
// image referenced twice in the exporter's markup (src + data-url) restores correctly.
export interface ExportImageReplacement {
  placeholder: string;
  original: string;
}

export function prepareExportImages(blocks: any[]): { blocks: any[]; replacements: ExportImageReplacement[] } {
  const replacements: ExportImageReplacement[] = [];
  const walk = (list: any[]): any[] =>
    (list || []).map((block) => {
      let next = block;
      if (block?.type === "image" && typeof block.props?.url === "string" && block.props.url.startsWith("superdoc-asset://")) {
        const index = replacements.length + 1;
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${index}" height="1"></svg>`;
        const placeholder = `data:image/svg+xml,${encodeURIComponent(svg)}`;
        replacements.push({ placeholder, original: block.props.url });
        next = { ...block, props: { ...block.props, url: placeholder } };
      }
      return { ...next, children: walk(block?.children || []) };
    });
  return { blocks: walk(blocks), replacements };
}

export function restoreExportImages(text: string, replacements: ExportImageReplacement[]): string {
  let out = text;
  for (const r of replacements) out = out.replaceAll(r.placeholder, r.original);
  return out;
}

export function blocksForMarkdownExport(blocks: any[]): any[] {
  const out: any[] = [];
  for (const block of blocks || []) {
    if (block.type === "poll") {
      const props = block.props || {};
      const question: string = props.question || "投票";
      const multiple = Boolean(props.multiple);
      const options = parseOptions(props.options || "[]");
      const votes = parseVotes(props.votes || "{}");
      const counts = new Map<string, number>(options.map((o) => [o.id, 0]));
      let totalVoters = 0;
      for (const picks of Object.values(votes)) {
        if (!Array.isArray(picks) || picks.length === 0) continue;
        totalVoters += 1;
        for (const id of new Set(picks)) if (counts.has(id)) counts.set(id, (counts.get(id) || 0) + 1);
      }
      out.push({ type: "heading", props: { level: 3 }, content: exportText(question), children: [] });
      for (const o of options) {
        const c = counts.get(o.id) || 0;
        const pct = totalVoters > 0 ? Math.round((c / totalVoters) * 100) : 0;
        out.push({ type: "bulletListItem", content: exportText(`${o.label} — ${c} 票（${pct}%）`), children: [] });
      }
      out.push({ type: "paragraph", content: exportText(`共 ${totalVoters} 人参与 · ${multiple ? "多选" : "单选"}`), children: [] });
      continue;
    }
    if (block.type === "chart") {
      const props = block.props || {};
      const title: string = props.title || "数据图表";
      const kind = normalizeKind(props.chartType);
      const kindLabel = CHART_KINDS.find((k) => k.kind === kind)?.label || "柱状图";
      const data = parseChartData(props.data || "[]");
      out.push({ type: "heading", props: { level: 3 }, content: exportText(title), children: [] });
      out.push({ type: "paragraph", content: exportText(`图表类型：${kindLabel}`), children: [] });
      for (const d of data) out.push({ type: "bulletListItem", content: exportText(`${d.label}：${d.value}`), children: [] });
      continue;
    }
    if (block.type === "callout") {
      const props = block.props || {};
      const meta = calloutToneMeta(normalizeCalloutTone(props.tone));
      const title: string = typeof props.title === "string" ? props.title.trim() : "";
      const prefix = `【${meta.label}】${title ? `${title}：` : ""}`;
      const original = Array.isArray(block.content) ? block.content : [];
      out.push({
        type: "quote",
        content: [{ type: "text", text: prefix, styles: { bold: true } }, ...original],
        children: blocksForMarkdownExport(block.children || []),
      });
      continue;
    }
    if (block.type === "status") {
      const original = Array.isArray(block.content) ? block.content : [];
      out.push({
        type: "paragraph",
        content: [{ type: "text", text: "● ", styles: {} }, ...original],
        children: blocksForMarkdownExport(block.children || []),
      });
      continue;
    }
    if (block.type === "progress") {
      const props = block.props || {};
      const label: string = typeof props.label === "string" && props.label.trim() ? props.label : "项目进度";
      const value = clampProgress(props.value);
      out.push({
        type: "bulletListItem",
        content: exportText(`${label}：${value}%（${progressStatusLabel(value)}）`),
        children: blocksForMarkdownExport(block.children || []),
      });
      continue;
    }
    if (block.type === "checklist") {
      const props = block.props || {};
      const title: string = typeof props.title === "string" ? props.title.trim() : "";
      const items = parseChecklistItems(props.items || "[]").filter((item) => item.text.trim());
      if (title) out.push({ type: "heading", props: { level: 3 }, content: exportText(title), children: [] });
      for (const item of items) {
        out.push({
          type: "checkListItem",
          props: { checked: item.done },
          content: exportText(item.text.trim()),
          children: [],
        });
      }
      if (!title && items.length === 0) out.push({ type: "paragraph", content: exportText("（空清单）"), children: [] });
      continue;
    }
    out.push({ ...block, children: blocksForMarkdownExport(block.children || []) });
  }
  return out;
}

export { filterSuggestionItems };
