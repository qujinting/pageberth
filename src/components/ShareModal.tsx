import * as React from "react";
import { Check, Copy, Eye, Link2, PencilLine, RefreshCw, ShieldAlert, Square } from "lucide-react";
import { api, errorMessage } from "../api";
import { useToast } from "../toast";
import type { ShareLink, ShareRole, SharesState } from "../types";
import { copyText } from "../utils";
import { Modal, Spinner } from "./ui";

const CONFIG: Record<
  ShareRole,
  { title: string; desc: string; warn: string; icon: React.ReactNode; tone: string }
> = {
  view: {
    title: "仅查看",
    desc: "拿到链接的人无需登录就能阅读这一页，内容随团队实时更新。",
    warn: "只读访客不能修改文字、投票或图表，也不能上传图片。",
    icon: <Eye size={19} />,
    tone: "view",
  },
  edit: {
    title: "可编辑",
    desc: "拿到链接的人无需登录就能进入这一页，与成员一起实时编辑。",
    warn: "任何拿到链接的人都可以直接修改内容，请只分享给信任的伙伴。",
    icon: <PencilLine size={19} />,
    tone: "edit",
  },
};

type Pending = { role: ShareRole; action: "rotate" | "revoke" } | null;

export function ShareModal({
  open,
  onClose,
  pageId,
  pageTitle,
}: {
  open: boolean;
  onClose: () => void;
  pageId: string;
  pageTitle: string;
}) {
  const toast = useToast();
  const [shares, setShares] = React.useState<SharesState>({ view: null, edit: null });
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState<Pending>(null);
  const [copied, setCopied] = React.useState<ShareRole | null>(null);
  const copiedTimer = React.useRef<number | null>(null);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setPending(null);
    setCopied(null);
    api<{ shares: SharesState }>(`/api/pages/${pageId}/shares`)
      .then((data) => {
        if (!cancelled) setShares({ view: data.shares.view ?? null, edit: data.shares.edit ?? null });
      })
      .catch((err) => {
        if (!cancelled) toast.error(errorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      if (copiedTimer.current) window.clearTimeout(copiedTimer.current);
    };
  }, [open, pageId, toast]);

  async function enable(role: ShareRole) {
    if (busy) return;
    setBusy(role);
    try {
      const data = await api<{ share: ShareLink }>(`/api/pages/${pageId}/shares`, { method: "POST", json: { role } });
      setShares((s) => ({ ...s, [role]: data.share }));
      toast.success(role === "view" ? "只读分享链接已创建" : "可编辑分享链接已创建");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function rotate(role: ShareRole) {
    if (busy) return;
    setBusy(role);
    try {
      const data = await api<{ share: ShareLink }>(`/api/pages/${pageId}/shares/${role}/rotate`, { method: "POST" });
      setShares((s) => ({ ...s, [role]: data.share }));
      setPending(null);
      toast.success("已生成新链接，旧链接立即失效");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function revoke(role: ShareRole) {
    if (busy) return;
    setBusy(role);
    try {
      await api(`/api/pages/${pageId}/shares/${role}`, { method: "DELETE" });
      setShares((s) => ({ ...s, [role]: null }));
      setPending(null);
      toast.success("分享已停用，旧链接立即失效");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function copy(role: ShareRole, link: ShareLink) {
    const ok = await copyText(link.url);
    if (ok) {
      setCopied(role);
      toast.success("链接已复制");
      if (copiedTimer.current) window.clearTimeout(copiedTimer.current);
      copiedTimer.current = window.setTimeout(() => setCopied(null), 1800);
    } else {
      toast.error("复制未成功，请选中链接后手动复制");
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="分享这个页面"
      subtitle={
        <>
          当前页面：<strong className="share-page-name">{pageTitle || "未命名"}</strong>
        </>
      }
      width={640}
    >
      {loading ? (
        <div className="modal-loading">
          <Spinner /> <span>正在读取分享设置…</span>
        </div>
      ) : (
        <div className="share-list">
          {(["view", "edit"] as ShareRole[]).map((role) => {
            const cfg = CONFIG[role];
            const link = shares[role];
            const isPending = pending?.role === role;
            return (
              <section key={role} className={`share-card ${link ? "is-active" : ""}`}>
                <div className="share-card-head">
                  <span className={`share-icon share-icon-${cfg.tone}`}>{cfg.icon}</span>
                  <div className="share-card-title">
                    <div className="share-title-line">
                      <h3>{cfg.title}</h3>
                      {link ? (
                        <span className="share-status on">
                          <i /> 已开启
                        </span>
                      ) : (
                        <span className="share-status">未开启</span>
                      )}
                    </div>
                    <p>{cfg.desc}</p>
                  </div>
                </div>

                {link ? (
                  <>
                    <div className="share-link-row">
                      <div className="share-url-box">
                        <Link2 size={15} />
                        <input
                          readOnly
                          aria-label={`${cfg.title}分享链接`}
                          value={link.url}
                          onFocus={(e) => e.currentTarget.select()}
                          onClick={(e) => e.currentTarget.select()}
                        />
                      </div>
                      <button
                        type="button"
                        className={`btn ${copied === role ? "btn-copied" : "btn-primary"} btn-copy`}
                        onClick={() => void copy(role, link)}
                      >
                        {copied === role ? <Check size={16} /> : <Copy size={15} />}
                        {copied === role ? "已复制" : "复制链接"}
                      </button>
                    </div>
                    {isPending ? (
                      <div className="share-confirm">
                        <ShieldAlert size={16} />
                        <span>{pending.action === "rotate" ? "轮换后旧链接会立即失效，已打开的访客也会断开。" : "停用后旧链接会立即失效，已打开的访客也会断开。"}</span>
                        <button type="button" className="btn btn-ghost btn-xs" disabled={Boolean(busy)} onClick={() => setPending(null)}>
                          取消
                        </button>
                        <button
                          type="button"
                          className={`btn btn-xs ${pending.action === "revoke" ? "btn-danger-solid" : "btn-dark"}`}
                          disabled={Boolean(busy)}
                          onClick={() => void (pending.action === "rotate" ? rotate(role) : revoke(role))}
                        >
                          {busy === role ? "处理中…" : pending.action === "rotate" ? "确认轮换" : "确认停用"}
                        </button>
                      </div>
                    ) : (
                      <div className="share-card-foot">
                        <span className="share-warn">{cfg.warn}</span>
                        <div className="share-actions">
                          <button
                            type="button"
                            className="text-btn"
                            onClick={() => setPending({ role, action: "rotate" })}
                          >
                            <RefreshCw size={14} /> 轮换
                          </button>
                          <button
                            type="button"
                            className="text-btn danger"
                            onClick={() => setPending({ role, action: "revoke" })}
                          >
                            <Square size={13} /> 停用
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="share-empty-row">
                    <span>{role === "view" ? "适合发给只需要阅读的伙伴或客户" : "适合需要一起写但不在工作区里的伙伴"}</span>
                    <button type="button" className="btn btn-secondary btn-sm" disabled={Boolean(busy)} onClick={() => void enable(role)}>
                      {busy === role ? "正在创建…" : "创建链接"}
                    </button>
                  </div>
                )}
              </section>
            );
          })}
          <div className="share-footnote">
            <ShieldAlert size={15} />
            <span>每条链接只对应这一个页面。访客看不到工作区里的其他页面，也不会获得成员权限。</span>
          </div>
        </div>
      )}
    </Modal>
  );
}
