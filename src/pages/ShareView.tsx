import * as React from "react";
import { Link, useParams } from "react-router-dom";
import {
  Clock3,
  CircleAlert,
  Eye,
  Link2Off,
  Lock,
  Moon,
  PencilLine,
  RefreshCw,
  ShieldCheck,
  Sun,
  Users,
} from "lucide-react";
import { ApiError, api, errorMessage } from "../api";
import { Avatar, Logo, Spinner } from "../components/ui";
import { DocEditor, type CollabStatus } from "../editor/DocEditor";
import { createGuestIdentity, type GuestIdentity } from "../fingerprint";
import { useToast } from "../toast";
import type { PresenceUser, ShareRole } from "../types";
import { useUnsavedChangesWarning } from "../unsavedChanges";
import { useDarkTheme } from "../utils";

interface SharePageInfo {
  id: string;
  title: string;
  role: ShareRole;
  canEdit: boolean;
  updatedAt: number;
  publicExpiresAt: number | null;
}

type Phase = "resolving" | "ready" | "invalid" | "expired" | "error";

// Matches the server's idle persistence debounce: after a store receipt arrives, a fresh local
// edit can still be in flight, so only treat the body as saved once typing has been quiet for
// this long with no newer local change.
const SHARE_BODY_SAVE_QUIET_MS = 1000;

export default function ShareView() {
  const { token = "" } = useParams();
  const toast = useToast();
  const [dark, setDark] = useDarkTheme();
  const [phase, setPhase] = React.useState<Phase>("resolving");
  const [info, setInfo] = React.useState<SharePageInfo | null>(null);
  const [error, setError] = React.useState("");
  const [revoked, setRevoked] = React.useState(false);
  const [expired, setExpired] = React.useState(false);
  const [presence, setPresence] = React.useState<PresenceUser[]>([]);
  const [status, setStatus] = React.useState<CollabStatus>("connecting");
  const [reloadKey, setReloadKey] = React.useState(0);
  const [guest, setGuest] = React.useState<GuestIdentity | null>(null);
  const [localPendingSave, setLocalPendingSave] = React.useState(false);
  const localDirtyRef = React.useRef(false);
  const lastLocalEditPerfRef = React.useRef(-Infinity);
  const localSettleTimerRef = React.useRef<number | null>(null);

  // 可编辑访客的正文同样只在浏览器内存里等待同步/落库；未确认保存前提醒不要直接离开。
  useUnsavedChangesWarning(localPendingSave);

  const handleLocalChange = React.useCallback(() => {
    localDirtyRef.current = true;
    lastLocalEditPerfRef.current = performance.now();
    setLocalPendingSave(true);
    if (localSettleTimerRef.current !== null) {
      window.clearTimeout(localSettleTimerRef.current);
      localSettleTimerRef.current = null;
    }
  }, []);

  const handleStored = React.useCallback(() => {
    if (!localDirtyRef.current) return;
    const quietFor = performance.now() - lastLocalEditPerfRef.current;
    if (quietFor >= SHARE_BODY_SAVE_QUIET_MS) {
      if (localSettleTimerRef.current !== null) {
        window.clearTimeout(localSettleTimerRef.current);
        localSettleTimerRef.current = null;
      }
      localDirtyRef.current = false;
      setLocalPendingSave(false);
    } else if (localSettleTimerRef.current === null) {
      const remaining = Math.max(40, SHARE_BODY_SAVE_QUIET_MS - quietFor);
      localSettleTimerRef.current = window.setTimeout(() => {
        localSettleTimerRef.current = null;
        if (!localDirtyRef.current) return;
        // The receipt arrived after the last local edit and no newer edit followed it.
        localDirtyRef.current = false;
        setLocalPendingSave(false);
      }, remaining);
    }
  }, []);

  // 切换到另一条分享链接时，前一条链接的未保存状态不能延续到新文档。
  React.useEffect(() => {
    localDirtyRef.current = false;
    lastLocalEditPerfRef.current = -Infinity;
    setLocalPendingSave(false);
    if (localSettleTimerRef.current !== null) {
      window.clearTimeout(localSettleTimerRef.current);
      localSettleTimerRef.current = null;
    }
    return () => {
      localDirtyRef.current = false;
      if (localSettleTimerRef.current !== null) {
        window.clearTimeout(localSettleTimerRef.current);
        localSettleTimerRef.current = null;
      }
    };
  }, [token]);

  React.useEffect(() => {
    let cancelled = false;
    void createGuestIdentity().then((identity) => {
      if (!cancelled) setGuest(identity);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    setPhase("resolving");
    setError("");
    setRevoked(false);
    setExpired(false);
    setPresence([]);
    setStatus("connecting");
    (async () => {
      try {
        await api("/api/shares/resolve", { method: "POST", json: { token } });
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 404) {
          setPhase("invalid");
        } else if (err instanceof ApiError && (err.code === "PUBLIC_EXPIRED" || err.status === 410)) {
          setPhase("expired");
        } else {
          setError(errorMessage(err));
          setPhase("error");
        }
        return;
      }
      try {
        const data = await api<SharePageInfo>(`/s/${encodeURIComponent(token)}/api/page`);
        if (cancelled) return;
        setInfo(data);
        setPhase("ready");
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && (err.status === 401 || err.status === 404)) {
          setPhase("invalid");
        } else if (err instanceof ApiError && (err.code === "PUBLIC_EXPIRED" || err.status === 410)) {
          setPhase("expired");
        } else {
          setError(errorMessage(err));
          setPhase("error");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token, reloadKey]);

  // 访客停留在公开有效期内打开的页面时，到点立即由本页收起内容；服务端也会同时断开协同连接。
  React.useEffect(() => {
    if (phase !== "ready" || !info?.publicExpiresAt) return;
    const deadline = info.publicExpiresAt;
    let cancelled = false;
    let timer: number | null = null;
    const check = () => {
      if (cancelled) return;
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        setExpired(true);
        return;
      }
      timer = window.setTimeout(check, Math.min(remaining + 25, 2_147_483_647));
    };
    check();
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [phase, info?.publicExpiresAt]);

  // Multiple tabs of the same browser share one guest identity: count people, not connections.
  const uniquePresence = React.useMemo(() => {
    const seen = new Set<string>();
    const list: PresenceUser[] = [];
    for (const u of presence) {
      const key = u.id || `client:${u.clientId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(u);
    }
    return list;
  }, [presence]);
  const onlineCount = Math.max(1, uniquePresence.length);
  const role: ShareRole = info?.role || "view";

  if (phase === "resolving" || (phase === "ready" && !guest)) {
    return (
      <div className="share-center-page">
        <Logo size={34} />
        <div className="share-loading">
          <Spinner />
          <span>{phase === "resolving" ? "正在打开分享页面…" : "正在识别访客环境…"}</span>
        </div>
      </div>
    );
  }

  if (phase === "invalid") {
    return (
      <div className="share-center-page">
        <div className="share-state-top">
          <Logo size={30} />
        </div>
        <div className="share-state-card">
          <span className="share-state-icon invalid">
            <Link2Off size={28} />
          </span>
          <span className="share-state-kicker">LINK UNAVAILABLE</span>
          <h1>分享链接已失效</h1>
          <p>这条链接可能已被停用、轮换，或者对应的页面已经被删除。请向分享者获取新的链接。</p>
          <Link to="/" className="btn btn-secondary">
            了解 SuperDoc
          </Link>
        </div>
      </div>
    );
  }

  if (phase === "expired" || expired) {
    return (
      <div className="share-center-page">
        <div className="share-state-top">
          <Logo size={30} />
        </div>
        <div className="share-state-card">
          <span className="share-state-icon expired">
            <Clock3 size={28} />
          </span>
          <span className="share-state-kicker">PUBLIC ACCESS ENDED</span>
          <h1>公开有效期已结束</h1>
          <p>这份文档的公开访问已到期，目前只有文档管理员可以查看。如需继续访问，请联系文档管理员重新设置有效期或关闭有效期。</p>
          <Link to="/" className="btn btn-secondary">
            了解 SuperDoc
          </Link>
        </div>
      </div>
    );
  }

  if (phase === "error" || !info) {
    return (
      <div className="share-center-page">
        <div className="share-state-top">
          <Logo size={30} />
        </div>
        <div className="share-state-card">
          <span className="share-state-icon error">
            <CircleAlert size={28} />
          </span>
          <h1>暂时打不开这个页面</h1>
          <p>{error || "网络似乎开了个小差，请稍后再试。"}</p>
          <button type="button" className="btn btn-primary" onClick={() => setReloadKey((k) => k + 1)}>
            <RefreshCw size={15} /> 重新加载
          </button>
        </div>
      </div>
    );
  }
  if (!guest) return null;

  const statusLabel: Record<CollabStatus, string> = {
    synced: "内容已实时同步",
    connecting: "正在连接协同服务…",
    reconnecting: "连接中断，正在重连…",
    error: "协同连接已断开",
  };

  return (
    <div className="share-view">
      <header className="share-topbar">
        <Link to="/" className="share-brand" aria-label="SuperDoc 首页">
          <Logo size={28} />
        </Link>
        <div className="share-topbar-right">
          {uniquePresence.length > 1 && (
            <div className="presence-stack" aria-label={`${uniquePresence.length} 人在线`}>
              {uniquePresence.slice(0, 5).map((u) => (
                <Avatar
                  key={u.id || u.clientId}
                  name={u.name}
                  color={u.color}
                  size={27}
                  className="presence-avatar"
                  title={`${u.name}${u.device ? ` · ${u.device}` : ""}${u.isSelf ? "（你）" : ""}`}
                />
              ))}
            </div>
          )}
          <span className="share-online-count">
            <Users size={14} /> {onlineCount} 人{role === "edit" ? "协作中" : "正在看"}
          </span>
          <span className={`share-role-pill role-${role}`}>
            {role === "edit" ? <PencilLine size={14} /> : <Eye size={14} />}
            {role === "edit" ? "可编辑分享" : "只读分享"}
          </span>
          <button
            type="button"
            className="icon-btn ghost"
            onClick={() => setDark(!dark)}
            title={dark ? "切换到浅色模式" : "切换到深色模式"}
            aria-label="切换主题"
          >
            {dark ? <Sun size={17} /> : <Moon size={17} />}
          </button>
        </div>
      </header>

      <div className="share-scroll">
        <div className="share-banner-row">
          {role === "edit" ? (
            <div className="share-banner edit">
              <ShieldCheck size={16} />
              <div className="share-banner-text">
                <span>你正在通过可编辑分享访问此页面，修改会实时同步给所有协作者，并保存到文档中。请友善协作。</span>
                <span
                  className="share-self-id"
                  title={`访客标识由浏览器环境指纹与本地标识生成（指纹摘要 ${guest.fpCode}），同一浏览器会保持一致；仅用于区分在线协作者与投票身份`}
                >
                  <i style={{ background: guest.color }} />
                  你的访客标识：<strong>{guest.name}</strong>
                  <em>{guest.device}</em>
                </span>
              </div>
            </div>
          ) : (
            <div className="share-banner view">
              <Lock size={14} />
              <span>你正在查看只读分享，内容由创建者实时更新。如需参与编辑，请向分享者获取可编辑链接。</span>
            </div>
          )}
        </div>

        <article className="share-paper">
          <div className="share-paper-kicker">
            <span>SHARED DOCUMENT</span>
            <span className={`share-sync-dot status-${status}`}>
              <i /> {statusLabel[status]}
            </span>
          </div>
          <h1 className="share-title">{info.title || "未命名"}</h1>
          <div className="share-divider" />
          <div className="share-editor">
            <DocEditor
              key={token}
              pageId={info.id}
              mode="share"
              shareToken={token}
              role={role}
              user={guest}
              theme={dark ? "dark" : "light"}
              onPresence={setPresence}
              onStatus={setStatus}
              onLocalChange={handleLocalChange}
              onStored={handleStored}
              onRemotePage={(meta) => {
                if (meta.publicExpiresAt !== undefined) {
                  setInfo((prev) => (prev ? { ...prev, publicExpiresAt: meta.publicExpiresAt ?? null } : prev));
                }
              }}
              onAuthError={(reason) => {
                if (String(reason || "").includes("PUBLIC_EXPIRED")) setExpired(true);
                else setRevoked(true);
              }}
              onError={(message) => toast.error(message)}
            />
          </div>
        </article>
        <footer className="share-footer">
          <Logo size={19} />
          <span>由 SuperDoc 协同文档提供支持 · 每一页都值得认真书写</span>
        </footer>
      </div>

      {revoked && (
        <div className="share-revoked-overlay" role="alertdialog" aria-modal="true" aria-label="分享已失效">
          <div className="share-revoked-card">
            <span className="share-state-icon invalid">
              <Link2Off size={26} />
            </span>
            <h2>分享已失效</h2>
            <p>创建者已停用或轮换了这条分享链接，当前页面无法继续访问或保存修改。</p>
            <Link to="/" className="btn btn-secondary">
              返回 SuperDoc
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
