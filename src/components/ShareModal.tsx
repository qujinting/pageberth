import * as React from "react";
import { CalendarClock, Check, Copy, Eye, Link2, PencilLine, RefreshCw, ShieldAlert, Square } from "lucide-react";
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

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function toLocalInputValue(ts: number | null): string {
  if (ts === null) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function formatExpiryTime(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日 ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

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
  const [publicExpiresAt, setPublicExpiresAt] = React.useState<number | null>(null);
  const [expiryInput, setExpiryInput] = React.useState("");
  const [expiryTouched, setExpiryTouched] = React.useState(false);
  const [expiryBusy, setExpiryBusy] = React.useState(false);
  const [clock, setClock] = React.useState(() => Date.now());
  const copiedTimer = React.useRef<number | null>(null);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setPending(null);
    setCopied(null);
    setClock(Date.now());
    api<{ shares: SharesState; publicExpiresAt?: number | null }>(`/api/pages/${pageId}/shares`)
      .then((data) => {
        if (cancelled) return;
        setShares({ view: data.shares.view ?? null, edit: data.shares.edit ?? null });
        const expiresAt = data.publicExpiresAt ?? null;
        setPublicExpiresAt(expiresAt);
        setExpiryInput(toLocalInputValue(expiresAt));
        setExpiryTouched(false);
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

  React.useEffect(() => {
    if (!open) return;
    const id = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [open]);

  const expiryExpired = publicExpiresAt !== null && publicExpiresAt <= clock;
  const chosenExpiry = expiryInput ? new Date(expiryInput).getTime() : NaN;
  const chosenExpiryValid = Number.isFinite(chosenExpiry) && chosenExpiry > clock;
  const chosenExpiryChanged =
    Number.isFinite(chosenExpiry) &&
    (publicExpiresAt === null || Math.floor(chosenExpiry / 1000) !== Math.floor(publicExpiresAt / 1000));
  const canSaveExpiry = chosenExpiryValid && chosenExpiryChanged && !expiryBusy;

  async function saveExpiry(next: number | null) {
    if (expiryBusy) return;
    setExpiryBusy(true);
    try {
      const data = await api<{ publicExpiresAt: number | null }>(`/api/pages/${encodeURIComponent(pageId)}/public-expiry`, {
        method: "PUT",
        json: { expiresAt: next },
      });
      const saved = data.publicExpiresAt ?? null;
      setPublicExpiresAt(saved);
      setExpiryInput(toLocalInputValue(saved));
      setExpiryTouched(false);
      setClock(Date.now());
      if (saved === null) toast.success("已关闭公开有效期，只读与可编辑分享恢复长期有效");
      else toast.success(`公开有效期已更新为 ${formatExpiryTime(saved)}`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setExpiryBusy(false);
    }
  }

  async function enable(role: ShareRole) {
    if (busy || expiryExpired) return;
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
    if (busy || expiryExpired) return;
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
          <section className={`share-expiry-card ${expiryExpired ? "is-expired" : publicExpiresAt !== null ? "is-set" : ""}`}>
            <div className="share-card-head">
              <span className="share-expiry-icon">
                <CalendarClock size={19} />
              </span>
              <div className="share-card-title">
                <div className="share-title-line">
                  <h3>公开有效期</h3>
                  {publicExpiresAt === null ? (
                    <span className="share-status">未设置</span>
                  ) : expiryExpired ? (
                    <span className="share-status expired">
                      <i /> 已到期
                    </span>
                  ) : (
                    <span className="share-status on">
                      <i /> 生效中
                    </span>
                  )}
                </div>
                <p>同时约束只读与可编辑分享。到期后链接暂停，仅文档管理员（本页创建者）可查看。</p>
              </div>
            </div>

            <div className="share-expiry-current">
              {publicExpiresAt === null ? (
                <>
                  <strong>长期有效</strong>
                  <span>未设置截止时间，文档管理员可随时为公开访问设置有效期。</span>
                </>
              ) : expiryExpired ? (
                <>
                  <strong>已于 {formatExpiryTime(publicExpiresAt)} 到期</strong>
                  <span>目前只有文档管理员能查看。重新设置未来日期或关闭有效期后，原有链接会恢复可用。</span>
                </>
              ) : (
                <>
                  <strong>有效至 {formatExpiryTime(publicExpiresAt)}</strong>
                  <span>到期后自动停止只读和可编辑分享，仅保留文档管理员访问；可随时改期或关闭。</span>
                </>
              )}
            </div>

            <div className="share-expiry-controls">
              <label className="share-expiry-input-wrap">
                <CalendarClock size={15} />
                <input
                  type="datetime-local"
                  step={1}
                  value={expiryInput}
                  min={toLocalInputValue(clock)}
                  onChange={(e) => {
                    setExpiryTouched(true);
                    setExpiryInput(e.target.value);
                  }}
                  disabled={expiryBusy}
                  aria-label="公开有效期截止时间"
                />
              </label>
              <button
                type="button"
                className="btn btn-secondary btn-sm share-expiry-save"
                disabled={!canSaveExpiry}
                onClick={() => void saveExpiry(chosenExpiry)}
              >
                {expiryBusy ? "保存中…" : publicExpiresAt !== null ? "更新日期" : "设置有效期"}
              </button>
              {publicExpiresAt !== null && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm share-expiry-off"
                  disabled={expiryBusy}
                  onClick={() => void saveExpiry(null)}
                >
                  关闭有效期
                </button>
              )}
            </div>
            {!expiryBusy && expiryTouched && Number.isFinite(chosenExpiry) && chosenExpiry <= clock && (
              <div className="share-expiry-tip">截止时间必须晚于当前时间。</div>
            )}
            {expiryExpired && (
              <div className="share-expiry-alert">
                <ShieldAlert size={14} />
                <span>有效期已结束：访客访问已停止。新建或轮换分享链接前，请先重新设置未来日期或关闭有效期。</span>
              </div>
            )}
          </section>

          {(["view", "edit"] as ShareRole[]).map((role) => {
            const cfg = CONFIG[role];
            const link = shares[role];
            const isPending = pending?.role === role;
            return (
              <section key={role} className={`share-card ${link ? "is-active" : ""} ${link && expiryExpired ? "is-expired" : ""}`}>
                <div className="share-card-head">
                  <span className={`share-icon share-icon-${cfg.tone}`}>{cfg.icon}</span>
                  <div className="share-card-title">
                    <div className="share-title-line">
                      <h3>{cfg.title}</h3>
                      {link ? (
                        expiryExpired ? (
                          <span className="share-status expired">
                            <i /> 已到期
                          </span>
                        ) : (
                          <span className="share-status on">
                            <i /> 已开启
                          </span>
                        )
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
                        disabled={expiryExpired}
                        title={expiryExpired ? "公开有效期已结束，暂不可复制分享" : undefined}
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
                          disabled={Boolean(busy) || (pending.action === "rotate" && expiryExpired)}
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
                            disabled={expiryExpired || Boolean(busy)}
                            title={expiryExpired ? "请先重新设置有效期或关闭有效期" : undefined}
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
                    <span>
                      {expiryExpired
                        ? "公开有效期已结束，暂时不能创建新的分享链接"
                        : role === "view"
                          ? "适合发给只需要阅读的伙伴或客户"
                          : "适合需要一起写但不在工作区里的伙伴"}
                    </span>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={Boolean(busy) || expiryBusy || expiryExpired}
                      title={expiryExpired ? "请先重新设置有效期或关闭有效期" : undefined}
                      onClick={() => void enable(role)}
                    >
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
