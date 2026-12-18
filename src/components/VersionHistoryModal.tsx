import * as React from "react";
import * as Y from "yjs";
import { Bookmark, Clock3, History, RotateCcw, Save, ShieldCheck } from "lucide-react";
import { api, errorMessage } from "../api";
import { manualSaveCooldownRemaining, noteManualSaveAttempt } from "../manualSave";
import { useToast } from "../toast";
import type { PageMeta } from "../types";
import { ConfirmDialog, Modal, Spinner } from "./ui";

interface VersionMeta {
  id: string;
  title: string;
  reason: string;
  createdAt: number;
  sizeBytes: number;
  createdBy: string | null;
}

interface VersionDetail extends VersionMeta {
  stateBase64: string;
}

const REASON: Record<string, { label: string; hint: string; cls: string }> = {
  auto: { label: "自动保存", hint: "编辑时定时记录", cls: "auto" },
  manual: { label: "手动快照", hint: "成员手动保存", cls: "manual" },
  before_restore: { label: "恢复前备份", hint: "恢复内容前自动留存", cls: "backup" },
};

function reasonInfo(reason: string) {
  return REASON[reason] || { label: "历史快照", hint: "", cls: "auto" };
}

function formatVersionTime(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  if (sameDay) return `今天 ${time}`;
  const y = d.getFullYear() === now.getFullYear() ? "" : `${d.getFullYear()} 年 `;
  return `${y}${d.getMonth() + 1} 月 ${d.getDate()} 日 ${time}`;
}

// ───────────────────────── lightweight Yjs snapshot preview ─────────────────────────

function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function styledText(text: string, attrs: Record<string, any> | undefined): React.ReactNode {
  if (!attrs) return text;
  let node: React.ReactNode = text;
  if (attrs.code) node = <code>{node}</code>;
  if (attrs.bold) node = <strong>{node}</strong>;
  if (attrs.italic) node = <em>{node}</em>;
  if (attrs.underline) node = <u>{node}</u>;
  if (attrs.strike) node = <s>{node}</s>;
  return node;
}

function renderInline(node: any): React.ReactNode[] {
  if (!node) return [];
  const out: React.ReactNode[] = [];
  if (node instanceof Y.XmlText) {
    const delta = node.toDelta() as { insert: any; attributes?: Record<string, any> }[];
    delta.forEach((op, i) => {
      if (typeof op.insert === "string" && op.insert) out.push(<React.Fragment key={i}>{styledText(op.insert, op.attributes)}</React.Fragment>);
    });
    return out;
  }
  if (node instanceof Y.XmlElement) {
    for (const [i, child] of node.toArray().entries()) {
      if (child instanceof Y.XmlText) {
        const delta = child.toDelta() as { insert: any; attributes?: Record<string, any> }[];
        delta.forEach((op, j) => {
          if (typeof op.insert === "string" && op.insert) out.push(<React.Fragment key={`${i}-${j}`}>{styledText(op.insert, op.attributes)}</React.Fragment>);
        });
      } else if (child instanceof Y.XmlElement) {
        if (child.nodeName === "link") {
          const href = child.getAttribute("href") || "#";
          out.push(
            <a key={`${i}`} href={href} target="_blank" rel="noreferrer noopener">
              {child.toArray().map((t) => (t instanceof Y.XmlText ? t.toString() : "")).join("")}
            </a>,
          );
        } else {
          out.push(<span key={`${i}`}>{renderInline(child)}</span>);
        }
      }
    }
  }
  return out;
}

function collectRawText(node: any): string {
  if (!node) return "";
  if (node instanceof Y.XmlText) return node.toString();
  if (typeof node.toArray !== "function") return "";
  return node
    .toArray()
    .map((c: any) => collectRawText(c))
    .join("");
}

function parseIfJson(raw: any): any[] {
  if (typeof raw !== "string") return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function renderPoll(attrs: Record<string, string>, key: string) {
  const question = attrs.question || "投票";
  const multiple = attrs.multiple === "true";
  const options = parseIfJson(attrs.options).filter((o) => o && typeof o.label === "string");
  const votesRaw = typeof attrs.votes === "string" ? (() => { try { return JSON.parse(attrs.votes) || {}; } catch { return {}; } })() : {};
  const counts = new Map<string, number>(options.map((o: any) => [String(o.id), 0]));
  let voters = 0;
  for (const picks of Object.values(votesRaw) as any[]) {
    if (!Array.isArray(picks) || picks.length === 0) continue;
    voters += 1;
    for (const id of new Set(picks)) if (counts.has(String(id))) counts.set(String(id), (counts.get(String(id)) || 0) + 1);
  }
  const max = Math.max(0, ...Array.from(counts.values()));
  return (
    <div className="vp-poll" key={key}>
      <div className="vp-kicker">投票 · {multiple ? "多选" : "单选"}</div>
      <h3>{question}</h3>
      {options.map((o: any) => {
        const count = counts.get(String(o.id)) || 0;
        const pct = voters > 0 ? Math.round((count / voters) * 100) : 0;
        return (
          <div key={o.id} className={`vp-poll-row ${count > 0 && count === max ? "top" : ""}`}>
            <span className="vp-poll-fill" style={{ width: `${pct}%` }} />
            <span className="vp-poll-label">{o.label}</span>
            <span className="vp-poll-count">{count} 票 · {pct}%</span>
          </div>
        );
      })}
      <div className="vp-poll-foot">共 {voters} 人参与</div>
    </div>
  );
}

function renderChart(attrs: Record<string, string>, key: string) {
  const title = attrs.title || "数据图表";
  const kind = attrs.chartType === "line" ? "折线图" : attrs.chartType === "pie" ? "饼图" : "柱状图";
  const data = parseIfJson(attrs.data).filter((d) => d && typeof d.label === "string" && typeof d.value === "number");
  const max = Math.max(1, ...data.map((d: any) => Math.abs(d.value)));
  return (
    <div className="vp-chart" key={key}>
      <div className="vp-kicker">图表 · {kind}</div>
      <h3>{title}</h3>
      <div className="vp-chart-rows">
        {data.map((d: any, i: number) => (
          <div key={i} className="vp-chart-row">
            <span className="vp-chart-label">{d.label}</span>
            <span className="vp-chart-track">
              <i style={{ width: `${Math.max(2, (Math.abs(d.value) / max) * 100)}%` }} />
            </span>
            <span className="vp-chart-value">{d.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function renderBlockContent(el: Y.XmlElement, key: string): React.ReactNode {
  const name = el.nodeName;
  const attrs = (el.getAttributes?.() || {}) as Record<string, string>;
  switch (name) {
    case "paragraph":
      return <p key={key}>{renderInline(el)}</p>;
    case "heading": {
      const level = Number(attrs.level || 1);
      const Tag = level <= 1 ? "h2" : level === 2 ? "h3" : "h4";
      return <Tag key={key}>{renderInline(el)}</Tag>;
    }
    case "bulletListItem":
    case "numberedListItem":
    case "checkListItem":
    case "toggleListItem": {
      const marker = name === "checkListItem" ? (attrs.checked === "true" ? "☑" : "☐") : name === "numberedListItem" ? "•" : name === "toggleListItem" ? "▸" : "•";
      return (
        <div key={key} className="vp-list-item">
          <span className="vp-marker">{marker}</span>
          <div>{renderInline(el)}</div>
        </div>
      );
    }
    case "quote":
      return <blockquote key={key}>{renderInline(el)}</blockquote>;
    case "codeBlock":
      return (
        <pre key={key}>
          <code>{collectRawText(el)}</code>
        </pre>
      );
    case "divider":
      return <hr key={key} />;
    case "image": {
      const raw = attrs.url || "";
      const src = raw.startsWith("superdoc-asset://")
        ? `/api/assets/${encodeURIComponent(raw.slice("superdoc-asset://".length))}/content`
        : raw;
      return (
        <figure key={key} className="vp-image">
          <img src={src} alt={attrs.name || attrs.caption || "图片"} loading="lazy" />
          {attrs.caption ? <figcaption>{attrs.caption}</figcaption> : null}
        </figure>
      );
    }
    case "poll":
      return renderPoll(attrs, key);
    case "chart":
      return renderChart(attrs, key);
    case "table": {
      const rows: string[] = [];
      const walkRows = (node: any) => {
        if (!(node instanceof Y.XmlElement)) return;
        if (node.nodeName === "tableRow") {
          const cells: string[] = [];
          for (const cell of node.toArray()) {
            if (cell instanceof Y.XmlElement && /cell/i.test(cell.nodeName)) cells.push(collectRawText(cell).trim());
          }
          rows.push(cells.join("  |  "));
        } else {
          for (const child of node.toArray()) walkRows(child);
        }
      };
      walkRows(el);
      return (
        <div key={key} className="vp-table">
          {rows.length ? rows.map((r, i) => <div key={i}>{r}</div>) : <div>{collectRawText(el)}</div>}
        </div>
      );
    }
    case "audio":
    case "video":
    case "file":
      return (
        <div key={key} className="vp-attachment">
          附件：{attrs.name || attrs.caption || name}
        </div>
      );
    default: {
      const kids = typeof el.toArray === "function" ? el.toArray() : [];
      const inline = kids.some((k: any) => k instanceof Y.XmlText);
      if (inline) return <p key={key}>{renderInline(el)}</p>;
      const text = collectRawText(el).trim();
      return text ? <p key={key}>{text}</p> : null;
    }
  }
}

function renderYNode(node: any, key: string): React.ReactNode {
  if (!(node instanceof Y.XmlElement)) return null;
  if (node.nodeName === "blockgroup") {
    return <React.Fragment key={key}>{node.toArray().map((child, i) => renderYNode(child, `${key}-${i}`))}</React.Fragment>;
  }
  if (node.nodeName === "blockcontainer") {
    const kids = node.toArray();
    const contentEl = kids.find((k: any) => k instanceof Y.XmlElement);
    if (!contentEl) return null;
    const others = kids.filter((k: any) => k !== contentEl);
    return (
      <div key={key} className="vp-block">
        {renderBlockContent(contentEl, `${key}-c`)}
        {others.length > 0 && <div className="vp-children">{others.map((c: any, i: number) => renderYNode(c, `${key}-${i}`))}</div>}
      </div>
    );
  }
  return renderBlockContent(node, key);
}

function VersionPreview({ stateBase64 }: { stateBase64: string }) {
  const parsed = React.useMemo(() => {
    try {
      const doc = new Y.Doc();
      Y.applyUpdate(doc, decodeBase64(stateBase64));
      return { doc, frag: doc.getXmlFragment("document-store") };
    } catch {
      return null;
    }
  }, [stateBase64]);
  React.useEffect(() => {
    return () => {
      parsed?.doc.destroy();
    };
  }, [parsed]);
  if (!parsed) return <div className="vp-empty">这个版本的预览内容暂时不可用。</div>;
  const nodes = parsed.frag.toArray();
  if (nodes.length === 0) return <div className="vp-empty">这个版本还是一张白纸，没有任何内容。</div>;
  return <div className="vp-body">{nodes.map((n, i) => renderYNode(n, `n-${i}`))}</div>;
}

// ───────────────────────── history modal ─────────────────────────

export function VersionHistoryModal({
  open,
  onClose,
  pageId,
  pageTitle,
  onRestored,
}: {
  open: boolean;
  onClose: () => void;
  pageId: string;
  pageTitle: string;
  onRestored: (page: PageMeta) => void;
}) {
  const toast = useToast();
  const [versions, setVersions] = React.useState<VersionMeta[]>([]);
  const [listLoading, setListLoading] = React.useState(false);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [detail, setDetail] = React.useState<VersionDetail | null>(null);
  const [detailLoading, setDetailLoading] = React.useState(false);
  const [snapshotBusy, setSnapshotBusy] = React.useState(false);
  const [confirmRestore, setConfirmRestore] = React.useState(false);
  const [restoring, setRestoring] = React.useState(false);
  const [limitInfo, setLimitInfo] = React.useState({ limit: 50, intervalMinutes: 5 });
  const detailSeq = React.useRef(0);

  const loadList = React.useCallback(
    async (preferId?: string) => {
      setListLoading(true);
      try {
        const data = await api<{ versions: VersionMeta[]; limit: number; intervalMinutes: number }>(
          `/api/pages/${encodeURIComponent(pageId)}/versions`,
        );
        setVersions(data.versions || []);
        setLimitInfo({ limit: data.limit, intervalMinutes: data.intervalMinutes });
        const next = preferId && data.versions.some((v) => v.id === preferId) ? preferId : data.versions[0]?.id || null;
        setSelectedId(next);
      } catch (err) {
        toast.error(errorMessage(err));
      } finally {
        setListLoading(false);
      }
    },
    [pageId, toast],
  );

  React.useEffect(() => {
    if (!open) return;
    setVersions([]);
    setSelectedId(null);
    setDetail(null);
    setConfirmRestore(false);
    void loadList();
  }, [open, loadList]);

  React.useEffect(() => {
    if (!open) return;
    if (!selectedId) {
      setDetail(null);
      return;
    }
    const seq = ++detailSeq.current;
    setDetailLoading(true);
    setDetail(null);
    api<{ version: VersionDetail }>(`/api/pages/${encodeURIComponent(pageId)}/versions/${encodeURIComponent(selectedId)}`)
      .then((data) => {
        if (seq === detailSeq.current) setDetail(data.version);
      })
      .catch((err) => {
        if (seq === detailSeq.current) toast.error(errorMessage(err));
      })
      .finally(() => {
        if (seq === detailSeq.current) setDetailLoading(false);
      });
    return () => {
      detailSeq.current += 1;
    };
  }, [open, selectedId, pageId, toast]);

  const saveSnapshot = React.useCallback(async () => {
    if (snapshotBusy) return;
    const remaining = manualSaveCooldownRemaining(pageId);
    if (remaining > 0) {
      toast.info(`保存过于频繁，请 ${Math.max(1, Math.ceil(remaining / 1000))} 秒后再试`);
      return;
    }
    noteManualSaveAttempt(pageId);
    setSnapshotBusy(true);
    try {
      const data = await api<{ version: VersionMeta; created: boolean }>(`/api/pages/${encodeURIComponent(pageId)}/versions`, {
        method: "POST",
      });
      toast.success(data.created ? "已保存当前版本为快照" : "当前内容与最新快照一致");
      await loadList(data.version.id);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSnapshotBusy(false);
    }
  }, [snapshotBusy, pageId, loadList, toast]);

  // Ctrl/Cmd+S while the panel is open saves through the panel so the new snapshot is listed.
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.altKey || e.shiftKey || !(e.ctrlKey || e.metaKey)) return;
      if (e.key.toLowerCase() !== "s" && e.code !== "KeyS") return;
      e.preventDefault();
      if (e.repeat) return;
      void saveSnapshot();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, saveSnapshot]);

  async function restore() {
    if (!detail || restoring) return;
    setRestoring(true);
    try {
      const data = await api<{ ok: boolean; page: PageMeta }>(
        `/api/pages/${encodeURIComponent(pageId)}/versions/${encodeURIComponent(detail.id)}/restore`,
        { method: "POST" },
      );
      toast.success("已恢复到所选版本，恢复前的内容已自动备份");
      setConfirmRestore(false);
      onRestored(data.page);
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setRestoring(false);
    }
  }

  const selectedMeta = versions.find((v) => v.id === selectedId) || null;

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title="历史版本"
        subtitle={
          <>
            页面「<strong className="share-page-name">{pageTitle || "未命名"}</strong>」 · 每 {limitInfo.intervalMinutes} 分钟及离开页面时自动保存，最多保留 {limitInfo.limit} 个版本
          </>
        }
        width={1040}
      >
        <div className="version-layout">
          <aside className="version-side">
            <div className="version-side-head">
              <span>
                <History size={14} /> 版本记录
              </span>
              <button type="button" className="version-save-btn" disabled={snapshotBusy} onClick={() => void saveSnapshot()}>
                <Save size={14} /> {snapshotBusy ? "保存中…" : "保存当前快照"}
              </button>
            </div>
            <div className="version-list" role="listbox" aria-label="历史版本列表">
              {listLoading && versions.length === 0 ? (
                <div className="version-list-state">
                  <Spinner size={18} /> 正在读取版本…
                </div>
              ) : versions.length === 0 ? (
                <div className="version-list-state">
                  <Clock3 size={20} />
                  <span>还没有历史版本。</span>
                  <span>开始编辑后会自动记录，也可以点上方按钮立即保存。</span>
                </div>
              ) : (
                versions.map((v, idx) => {
                  const info = reasonInfo(v.reason);
                  const active = v.id === selectedId;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      className={`version-item ${active ? "active" : ""}`}
                      onClick={() => setSelectedId(v.id)}
                    >
                      <span className={`version-dot ${info.cls}`}>
                        {v.reason === "manual" ? <Bookmark size={13} /> : v.reason === "before_restore" ? <ShieldCheck size={13} /> : <Clock3 size={13} />}
                      </span>
                      <span className="version-item-main">
                        <span className="version-item-top">
                          <strong>{info.label}</strong>
                          {idx === 0 && <em>最新</em>}
                        </span>
                        <span className="version-item-time">{formatVersionTime(v.createdAt)}</span>
                        <span className="version-item-meta">
                          {v.createdBy ? `${v.createdBy} · ` : ""}
                          {Math.max(1, Math.round(v.sizeBytes / 1024))} KB
                        </span>
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          <section className="version-preview-pane">
            {detailLoading ? (
              <div className="version-preview-state">
                <Spinner /> 正在生成预览…
              </div>
            ) : !detail ? (
              <div className="version-preview-state">
                <History size={28} />
                <strong>选择一个版本查看内容</strong>
                <span>左侧列表会显示自动保存、手动快照与恢复前备份。</span>
              </div>
            ) : (
              <>
                <div className="version-preview-head">
                  <div className="version-preview-title">
                    <span className={`version-badge ${reasonInfo(detail.reason).cls}`}>{reasonInfo(detail.reason).label}</span>
                    <div>
                      <strong>{detail.title || "未命名"}</strong>
                      <span>
                        {formatVersionTime(detail.createdAt)}
                        {detail.createdBy ? ` · ${detail.createdBy}` : ""}
                      </span>
                    </div>
                  </div>
                  <button type="button" className="btn btn-primary btn-sm version-restore-btn" onClick={() => setConfirmRestore(true)}>
                    <RotateCcw size={15} /> 恢复此版本
                  </button>
                </div>
                <div className="version-preview-scroll">
                  <VersionPreview stateBase64={detail.stateBase64} />
                </div>
              </>
            )}
          </section>
        </div>
      </Modal>

      <ConfirmDialog
        open={confirmRestore}
        title="恢复到这个历史版本？"
        message={
          <>
            页面内容与标题会恢复到 <strong>{selectedMeta ? formatVersionTime(selectedMeta.createdAt) : "所选版本"}</strong> 的状态，所有在线协作者会实时看到恢复后的内容。
            <br />
            当前内容会先自动保存为一个「恢复前备份」，之后仍可再次恢复回来。
          </>
        }
        confirmLabel={restoring ? "正在恢复…" : "恢复此版本"}
        busy={restoring}
        onCancel={() => setConfirmRestore(false)}
        onConfirm={() => void restore()}
      />
    </>
  );
}
