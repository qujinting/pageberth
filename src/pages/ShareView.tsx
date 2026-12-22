import * as React from "react";
import { Link, useParams } from "react-router-dom";
import { Clock3, CircleAlert, Eye, Link2Off, Lock, Moon, RefreshCw, Sun, Users } from "lucide-react";
import { ApiError, api, errorMessage } from "../api";
import { useBranding } from "../branding";
import { Avatar, Logo, Spinner } from "../components/ui";
import { DocEditor, type CollabStatus } from "../editor/DocEditor";
import { createGuestIdentity, type GuestIdentity } from "../fingerprint";
import { useToast } from "../toast";
import type { PresenceUser, ShareRole } from "../types";
import { useDarkTheme } from "../utils";

interface SharePageInfo {
  id: string;
  title: string;
  role: ShareRole;
  canEdit: false;
  updatedAt: number;
  publicExpiresAt: number | null;
}

type Phase = "resolving" | "ready" | "invalid" | "expired" | "error";

export default function ShareView() {
  const { token = "" } = useParams();
  const { brand } = useBranding();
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

  // 访客停留在公开有效期内打开的页面时，到点立即收起内容；服务端也会同时断开协同连接。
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
            了解{brand.nameZh}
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
          <p>这份文档的公开访问已到期，目前只有文档所有者可以查看。如需继续访问，请联系分享者重新设置有效期或关闭有效期。</p>
          <Link to="/" className="btn btn-secondary">
            了解{brand.nameZh}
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
        <Link to="/" className="share-brand" aria-label={`${brand.nameZh}首页`}>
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
            <Users size={14} /> {onlineCount} 人正在看
          </span>
          <span className="share-role-pill role-view">
            <Eye size={14} /> 只读分享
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
          <div className="share-banner view">
            <Lock size={14} />
            <span>你正在查看只读分享，内容由文档所有者实时更新。访客只能查看，不能编辑、投票或上传内容。</span>
          </div>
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
              role="view"
              user={guest}
              theme={dark ? "dark" : "light"}
              onPresence={setPresence}
              onStatus={setStatus}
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
          <span>由{brand.nameZh}文档提供支持 · 每一页都值得认真书写</span>
        </footer>
      </div>

      {revoked && (
        <div className="share-revoked-overlay" role="alertdialog" aria-modal="true" aria-label="分享已失效">
          <div className="share-revoked-card">
            <span className="share-state-icon invalid">
              <Link2Off size={26} />
            </span>
            <h2>分享已失效</h2>
            <p>分享者已停用或轮换了这条链接，当前页面不再可访问。</p>
            <Link to="/" className="btn btn-secondary">
              返回{brand.nameZh}
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
