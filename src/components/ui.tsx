import * as React from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { colorFor, initialOf, ROLE_LABEL } from "../utils";
import { useBranding } from "../branding";

export function DefaultBrandMark({ size = 30, className = "" }: { size?: number; className?: string }) {
  const id = React.useId().replace(/[:]/g, "");
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className={`brand-mark ${className}`}>
      <defs>
        <linearGradient id={`g-${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#e58a68" />
          <stop offset="1" stopColor="#c45f40" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="19" fill={`url(#g-${id})`} />
      <path d="M15 20 H37" stroke="#fff" strokeWidth="4.2" strokeLinecap="round" />
      <circle cx="45" cy="20" r="3.6" fill="#fff" />
      <path d="M15 31.5 H49" stroke="#fff" strokeWidth="4.2" strokeLinecap="round" />
      <path d="M15 43 H28 Q38.5 36.6 49 43" fill="none" stroke="#fff" strokeWidth="4.2" strokeLinecap="round" />
    </svg>
  );
}

export function Logo({ size = 30, wordmark = true, className = "" }: { size?: number; wordmark?: boolean; className?: string }) {
  const { brand } = useBranding();
  const chars = Array.from(brand.nameZh || "存念");
  const head = chars.length > 1 ? chars.slice(0, -1).join("") : "";
  const tail = chars[chars.length - 1] || "";
  return (
    <span className={`brand ${className}`} aria-label={`${brand.nameZh} ${brand.nameEn}`}>
      {brand.icon ? (
        <img src={brand.icon} width={size} height={size} alt="" className="brand-mark brand-mark-image" />
      ) : (
        <DefaultBrandMark size={size} />
      )}
      {wordmark && (
        <span className="brand-word">
          {head}
          <span className="brand-word-accent">{tail}</span>
        </span>
      )}
    </span>
  );
}

export function Avatar({
  name,
  color,
  size = 32,
  className = "",
  title,
}: {
  name: string;
  color?: string;
  size?: number;
  className?: string;
  title?: string;
}) {
  const bg = color || colorFor(name);
  return (
    <span
      className={`sd-avatar ${className}`}
      title={title || name}
      style={{ width: size, height: size, background: bg, fontSize: Math.max(11, Math.round(size * 0.42)) }}
      aria-label={name}
    >
      {initialOf(name)}
    </span>
  );
}

export function RoleBadge({ role }: { role: string }) {
  return <span className={`role-badge role-${role}`}>{ROLE_LABEL[role] || role}</span>;
}

export function Spinner({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className="spinner" aria-label="加载中">
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2.6" />
      <path d="M21 12a9 9 0 0 0-9-9" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  );
}

export function FullScreenLoader({ label = "正在加载…" }: { label?: string }) {
  return (
    <div className="full-loader">
      <Logo size={34} wordmark={false} />
      <Spinner />
      <span>{label}</span>
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  width = 560,
}: {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  width?: number;
}) {
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  if (!open) return null;
  return createPortal(
    <div
      className="sd-modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sd-modal-card" style={{ width }} role="dialog" aria-modal="true">
        <div className="sd-modal-head">
          <div>
            <h2 className="sd-modal-title">{title}</h2>
            {subtitle && <p className="sd-modal-subtitle">{subtitle}</p>}
          </div>
          <button type="button" className="icon-btn ghost" onClick={onClose} aria-label="关闭">
            <X size={19} />
          </button>
        </div>
        <div className="sd-modal-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = "确认",
  danger = false,
  busy = false,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  message: React.ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal open={open} onClose={onCancel} title={title} width={430}>
      <p className="confirm-message">{message}</p>
      <div className="modal-actions">
        <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>
          取消
        </button>
        <button type="button" className={`btn ${danger ? "btn-danger" : "btn-primary"}`} onClick={onConfirm} disabled={busy}>
          {busy ? "处理中…" : confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
