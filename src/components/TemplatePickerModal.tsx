import * as React from "react";
import { BookOpenCheck, CalendarDays, ClipboardList, FolderKanban, Layers, Plus, Sparkles, Trash2 } from "lucide-react";
import { api, errorMessage } from "../api";
import { Modal } from "./ui";
import { useToast } from "../toast";
import { BUILTIN_TEMPLATES, templateToBlocks, type PageTemplate, type TemplateIcon } from "../templates";
import { useWorkspace } from "../workspace-context";

const ICONS: Record<TemplateIcon, React.ReactNode> = {
  meeting: <CalendarDays size={20} />,
  weekly: <ClipboardList size={20} />,
  project: <FolderKanban size={20} />,
  retro: <BookOpenCheck size={20} />,
  custom: <Layers size={20} />,
};

function templateSummary(t: PageTemplate): string {
  const count = t.blocks?.length || 0;
  return `${count} 个内容块`;
}

export function TemplatePickerModal({
  open,
  parentId,
  onClose,
}: {
  open: boolean;
  parentId: string | null;
  onClose: () => void;
}) {
  const ws = useWorkspace();
  const toast = useToast();
  const [custom, setCustom] = React.useState<PageTemplate[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [creatingId, setCreatingId] = React.useState<string | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = React.useState<string | null>(null);
  const [deletingId, setDeletingId] = React.useState<string | null>(null);
  const busyRef = React.useRef(false);

  const loadCustom = React.useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await api<{ templates: PageTemplate[] }>("/api/templates");
      setCustom(Array.isArray(data.templates) ? data.templates : []);
    } catch (err) {
      setLoadError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (!open) {
      setPendingDeleteId(null);
      return;
    }
    void loadCustom();
  }, [open, loadCustom]);

  async function useTemplate(template: PageTemplate | null) {
    if (busyRef.current) return;
    busyRef.current = true;
    const key = template ? template.id : "blank";
    setCreatingId(key);
    try {
      onClose();
      if (!template) {
        await ws.createPage(parentId);
      } else {
        await ws.createPage(parentId, {
          templateId: template.id,
          title: template.title || template.name || "未命名",
          blocks: templateToBlocks(template),
        });
      }
    } finally {
      busyRef.current = false;
      setCreatingId(null);
    }
  }

  async function confirmDelete(id: string) {
    if (deletingId) return;
    setDeletingId(id);
    try {
      await api(`/api/templates/${encodeURIComponent(id)}`, { method: "DELETE" });
      setCustom((list) => list.filter((t) => t.id !== id));
      setPendingDeleteId(null);
      toast.success("模板已删除");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setDeletingId(null);
    }
  }

  function renderCard(template: PageTemplate) {
    const busy = creatingId !== null;
    const isCustom = !template.builtin;
    return (
      <div className="template-item" key={template.id}>
        <button
          type="button"
          className={`template-card ${isCustom ? "has-delete" : ""}`}
          onClick={() => void useTemplate(template)}
          disabled={busy}
          aria-label={`使用模板：${template.name}`}
        >
          <span className={`template-icon icon-${template.icon}`}>{ICONS[template.icon] || ICONS.custom}</span>
          <span className="template-card-body">
            <strong className="template-name">{template.name}</strong>
            <span className="template-desc">{template.description || "团队自定义模板"}</span>
            <span className="template-meta">
              {isCustom ? "团队模板" : "内置模板"} · {templateSummary(template)}
              {creatingId === template.id ? " · 正在创建…" : ""}
            </span>
          </span>
        </button>
        {isCustom && (
          <button
            type="button"
            className="template-delete-btn"
            title="删除模板"
            aria-label={`删除模板：${template.name}`}
            onClick={() => setPendingDeleteId(template.id)}
            disabled={Boolean(deletingId)}
          >
            <Trash2 size={14} />
          </button>
        )}
        {isCustom && pendingDeleteId === template.id && (
          <div className="template-confirm" role="alertdialog" aria-label={`确认删除模板 ${template.name}`}>
            <span>删除模板「{template.name}」？</span>
            <small>已用该模板创建的页面不受影响。</small>
            <div className="template-confirm-actions">
              <button type="button" className="btn btn-sm btn-secondary" onClick={() => setPendingDeleteId(null)} disabled={deletingId === template.id}>
                取消
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={() => void confirmDelete(template.id)}
                disabled={deletingId === template.id}
              >
                {deletingId === template.id ? "删除中…" : "删除"}
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="从模板新建页面"
      subtitle={parentId ? "模板会创建为当前页面的子页面，内容可随意修改。" : "选一个起点，内容会自动填入新页面，之后可随意修改。"}
      width={840}
    >
      <div className="template-picker">
        <div className="template-section-head">
          <h3>
            <Sparkles size={15} /> 内置模板
          </h3>
          <span>适合会议、周报、方案与复盘</span>
        </div>
        <div className="template-grid">
          <div className="template-item">
            <button
              type="button"
              className="template-card template-card-blank"
              onClick={() => void useTemplate(null)}
              disabled={creatingId !== null}
              aria-label="新建空白页面"
            >
              <span className="template-icon icon-blank">
                <Plus size={20} />
              </span>
              <span className="template-card-body">
                <strong className="template-name">空白页面</strong>
                <span className="template-desc">不套用任何预设内容，从零开始写。</span>
                <span className="template-meta">{creatingId === "blank" ? "正在创建…" : "从空白开始"}</span>
              </span>
            </button>
          </div>
          {BUILTIN_TEMPLATES.map(renderCard)}
        </div>

        <div className="template-section-head template-custom-head">
          <h3>
            <Layers size={15} /> 团队模板
          </h3>
          <span>在任意页面顶部的「导出」菜单里可以把当前页面另存为模板</span>
        </div>
        {loading ? (
          <div className="template-grid">
            {[0, 1].map((i) => (
              <div key={i} className="template-card template-card-skeleton" aria-hidden="true">
                <i />
                <i />
              </div>
            ))}
          </div>
        ) : loadError ? (
          <div className="template-empty template-error">
            <span>加载团队模板失败：{loadError}</span>
            <button type="button" className="btn btn-sm btn-secondary" onClick={() => void loadCustom()}>
              重试
            </button>
          </div>
        ) : custom.length === 0 ? (
          <div className="template-empty">
            <Layers size={18} />
            <span>还没有团队模板。打开一个整理好的页面，在顶部「导出」菜单选择「保存为模板…」，就能在这里一键复用。</span>
          </div>
        ) : (
          <div className="template-grid">{custom.map(renderCard)}</div>
        )}
      </div>
    </Modal>
  );
}
