import * as React from "react";
import { LayoutTemplate } from "lucide-react";
import { api, errorMessage } from "../api";
import { sanitizeTemplateBlocks, type PageTemplate } from "../templates";
import { Modal } from "./ui";
import { useToast } from "../toast";

/**
 * Save the current page's blocks as a reusable personal template. The snapshot is sanitized:
 * block ids are dropped, images/attachments become a note, poll votes are cleared.
 */
export function SaveTemplateModal({
  open,
  pageTitle,
  getBlocks,
  onClose,
}: {
  open: boolean;
  pageTitle: string;
  getBlocks: () => any[] | null;
  onClose: () => void;
}) {
  const toast = useToast();
  const [name, setName] = React.useState("");
  const [title, setTitle] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    const base = (pageTitle || "未命名页面").trim();
    setName(base.slice(0, 40));
    setTitle(base.slice(0, 200));
    setDescription("");
    setError(null);
    setSaving(false);
  }, [open, pageTitle]);

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (saving) return;
    const cleanName = name.trim();
    if (!cleanName) {
      setError("请填写模板名称");
      return;
    }
    const blocks = getBlocks();
    if (!Array.isArray(blocks) || blocks.length === 0) {
      setError("当前页面还没有可保存的内容");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api<{ template: PageTemplate }>("/api/templates", {
        method: "POST",
        json: {
          name: cleanName,
          title: title.trim() || cleanName,
          description: description.trim(),
          blocks: sanitizeTemplateBlocks(blocks),
        },
      });
      toast.success(`已保存为个人模板「${cleanName}」`);
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="保存为个人模板" subtitle="保存后，你可以在「从模板新建」里一键复用这个页面的内容；其他用户看不到你的模板。" width={500}>
      <form className="template-save-form" onSubmit={(e) => void submit(e)}>
        <div className="template-save-note">
          <LayoutTemplate size={16} />
          <span>模板会保留文字、标题、待办、列表、提示框、状态徽章、进度条、投票与图表；图片和附件不会复制，投票票数会清零。</span>
        </div>
        <label className="block-field">
          <span>模板名称</span>
          <input
            className="text-input"
            value={name}
            maxLength={40}
            autoFocus
            placeholder="例如：周报（研发）"
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="block-field">
          <span>使用模板时的新页面标题</span>
          <input
            className="text-input"
            value={title}
            maxLength={200}
            placeholder="例如：周报"
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <label className="block-field">
          <span>简介（可选）</span>
          <input
            className="text-input"
            value={description}
            maxLength={200}
            placeholder="告诉同事这个模板适合什么场景"
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}
        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
            取消
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? "保存中…" : "保存模板"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
