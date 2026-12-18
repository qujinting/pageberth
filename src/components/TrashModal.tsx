import * as React from "react";
import { FileText, RotateCcw, Trash2 } from "lucide-react";
import { api, errorMessage } from "../api";
import { useToast } from "../toast";
import { useWorkspace } from "../workspace-context";
import { ConfirmDialog, Modal, Spinner } from "./ui";

interface TrashItem {
  id: string;
  title: string;
  deletedAt: number;
  createdAt: number;
  childCount: number;
}

function formatDeletedAt(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function TrashModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ws = useWorkspace();
  const toast = useToast();
  const isOwner = ws.user.role === "owner";
  const [items, setItems] = React.useState<TrashItem[]>([]);
  const [retentionDays, setRetentionDays] = React.useState(30);
  const [loading, setLoading] = React.useState(false);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [purgeTarget, setPurgeTarget] = React.useState<TrashItem | null>(null);
  const [confirmEmpty, setConfirmEmpty] = React.useState(false);
  const [purging, setPurging] = React.useState(false);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const data = await api<{ items: TrashItem[]; retentionDays: number }>("/api/trash");
      setItems(data.items);
      setRetentionDays(data.retentionDays);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [toast]);

  React.useEffect(() => {
    if (!open) return;
    setPurgeTarget(null);
    setConfirmEmpty(false);
    void load();
  }, [open, load]);

  async function restore(item: TrashItem) {
    if (busyId) return;
    setBusyId(item.id);
    try {
      const data = await api<{ ok: boolean; restoredIds: string[] }>(`/api/trash/${item.id}/restore`, { method: "POST" });
      const restoredCount = data.restoredIds?.length || 1;
      toast.success(restoredCount > 1 ? `已恢复「${item.title}」及其 ${restoredCount - 1} 个子页面` : `已恢复「${item.title}」`);
      setItems((list) => list.filter((x) => x.id !== item.id));
      await ws.refreshPages();
    } catch (err) {
      toast.error(errorMessage(err));
      void load();
    } finally {
      setBusyId(null);
    }
  }

  async function purgeOne() {
    if (!purgeTarget || purging) return;
    setPurging(true);
    try {
      const data = await api<{ ok: boolean; pages: number; assets: number }>(`/api/trash/${purgeTarget.id}`, { method: "DELETE" });
      toast.success(data.assets > 0 ? `已彻底删除并清理 ${data.assets} 张关联图片` : "已彻底删除");
      setItems((list) => list.filter((x) => x.id !== purgeTarget.id));
      setPurgeTarget(null);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setPurging(false);
    }
  }

  async function emptyTrash() {
    if (purging) return;
    setPurging(true);
    try {
      const data = await api<{ ok: boolean; pages: number; assets: number }>("/api/trash", { method: "DELETE" });
      toast.success(`回收站已清空（${data.pages} 个页面${data.assets ? `、${data.assets} 张图片` : ""}）`);
      setItems([]);
      setConfirmEmpty(false);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setPurging(false);
    }
  }

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title="回收站"
        subtitle={
          retentionDays > 0
            ? `删除的页面会在这里保留 ${retentionDays} 天，到期自动彻底清除；期间可以随时恢复。`
            : "删除的页面会保留在这里，直到管理员彻底删除。"
        }
        width={620}
      >
        {loading && items.length === 0 ? (
          <div className="modal-loading">
            <Spinner /> <span>正在查看回收站…</span>
          </div>
        ) : items.length === 0 ? (
          <div className="trash-empty">
            <span className="trash-empty-icon">
              <Trash2 size={26} />
            </span>
            <h3>回收站是空的</h3>
            <p>删除页面后，它们会先来到这里，等待彻底清除。</p>
          </div>
        ) : (
          <div className="trash-list">
            {items.map((item) => (
              <div key={item.id} className="trash-row">
                <span className="trash-icon">
                  <FileText size={18} />
                </span>
                <div className="trash-info">
                  <strong>{item.title || "未命名"}</strong>
                  <span>
                    删除于 {formatDeletedAt(item.deletedAt)}
                    {item.childCount > 0 ? ` · 含 ${item.childCount} 个子页面` : ""}
                  </span>
                </div>
                <div className="trash-actions">
                  <button type="button" className="btn btn-secondary btn-sm" disabled={busyId === item.id} onClick={() => void restore(item)}>
                    <RotateCcw size={14} /> {busyId === item.id ? "恢复中…" : "恢复"}
                  </button>
                  {isOwner && (
                    <button
                      type="button"
                      className="icon-btn ghost danger-icon"
                      title="彻底删除"
                      aria-label="彻底删除"
                      onClick={() => setPurgeTarget(item)}
                    >
                      <Trash2 size={16} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
        {isOwner && items.length > 0 && (
          <div className="trash-foot">
            <span>彻底删除后，页面内容、历史版本和仅由这些页面使用的图片将永久移除。</span>
            <button type="button" className="text-btn danger" onClick={() => setConfirmEmpty(true)}>
              <Trash2 size={14} /> 清空回收站
            </button>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(purgeTarget)}
        title="彻底删除这个页面？"
        message={
          <>
            「<strong>{purgeTarget?.title || "未命名"}</strong>」
            {purgeTarget && purgeTarget.childCount > 0 ? `及其 ${purgeTarget.childCount} 个子页面` : ""}
            将从回收站中永久移除，内容、历史版本与仅属于这些页面的图片会一起清除，之后无法恢复。
          </>
        }
        confirmLabel="彻底删除"
        danger
        busy={purging}
        onCancel={() => setPurgeTarget(null)}
        onConfirm={() => void purgeOne()}
      />
      <ConfirmDialog
        open={confirmEmpty}
        title="清空回收站？"
        message={<>回收站中的 {items.length} 项内容及其子页面、历史版本和关联图片将被永久删除，之后无法恢复。</>}
        confirmLabel="全部彻底删除"
        danger
        busy={purging}
        onCancel={() => setConfirmEmpty(false)}
        onConfirm={() => void emptyTrash()}
      />
    </>
  );
}
