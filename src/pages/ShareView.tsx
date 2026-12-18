import * as React from "react";
import { Link, useParams } from "react-router-dom";
import {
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
import { useToast } from "../toast";
import type { PresenceUser, ShareRole } from "../types";
import { colorFor, useDarkTheme } from "../utils";

interface SharePageInfo {
  id: string;
  title: string;
  role: ShareRole;
  canEdit: boolean;
  updatedAt: number;
}

type Phase = "resolving" | "ready" | "invalid" | "error";

const GUEST_ADJ = ["安静", "认真", "早起", "好奇", "温柔", "勇敢", "慢热", "机灵", "清爽", "踏实"];
const GUEST_NOUN = ["海风", "橘子", "松果", "纸鹤", "月光", "云朵", "山茶", "小溪", "青柠", "麦穗"];

function makeGuest(token: string): { id: string; name: string; color: string } {
  const key = `superdoc-guest-${token.slice(0, 20)}`;
  try {
    const saved = sessionStorage.getItem(key);
    if (saved) {
      const g = JSON.parse(saved);
      if (g?.id && g?.name && g?.color) return g;
    }
  } catch {
    /* ignore */
  }
  let id = "";
  try {
    id = crypto.randomUUID();
  } catch {
    id = Math.random().toString(36).slice(2) + Date.now().toString(36);
  }
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 33 + id.charCodeAt(i)) >>> 0;
  const name = `访客·${GUEST_ADJ[h % GUEST_ADJ.length]}${GUEST_NOUN[Math.floor(h / 7) % GUEST_NOUN.length]}`;
  const guest = { id, name, color: colorFor(id) };
  try {
    sessionStorage.setItem(key, JSON.stringify(guest));
  } catch {
    /* ignore */
  }
  return guest;
}

export default function ShareView() {
  const { token = "" } = useParams();
  const toast = useToast();
  const [dark, setDark] = useDarkTheme();
  const [phase, setPhase] = React.useState<Phase>("resolving");
  const [info, setInfo] = React.useState<SharePageInfo | null>(null);
  const [error, setError] = React.useState("");
  const [revoked, setRevoked] = React.useState(false);
  const [presence, setPresence] = React.useState<PresenceUser[]>([]);
  const [status, setStatus] = React.useState<CollabStatus>("connecting");
  const [reloadKey, setReloadKey] = React.useState(0);
  const guest = React.useMemo(() => makeGuest(token), [token]);

  React.useEffect(() => {
    let cancelled = false;
    setPhase("resolving");
    setError("");
    setRevoked(false);
    setPresence([]);
    setStatus("connecting");
    (async () => {
      try {
        await api("/api/shares/resolve", { method: "POST", json: { token } });
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 404) {
          setPhase("invalid");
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

  const onlineCount = Math.max(1, presence.length);
  const role: ShareRole = info?.role || "view";

  if (phase === "resolving") {
    return (
      <div className="share-center-page">
        <Logo size={34} />
        <div className="share-loading">
          <Spinner />
          <span>正在打开分享页面…</span>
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
          {presence.length > 1 && (
            <div className="presence-stack" aria-label={`${presence.length} 人在线`}>
              {presence.slice(0, 5).map((u) => (
                <Avatar key={u.clientId} name={u.name} color={u.color} size={27} className="presence-avatar" title={`${u.name}${u.isSelf ? "（你）" : ""}`} />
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
              <span>
                你正在通过可编辑分享访问此页面，修改会实时同步给所有协作者，并保存到文档中。请友善协作。
              </span>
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
              onAuthError={() => setRevoked(true)}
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
