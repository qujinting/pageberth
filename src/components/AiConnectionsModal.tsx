import * as React from "react";
import { Bot, Check, Copy, ShieldCheck, Unplug } from "lucide-react";
import { api, errorMessage } from "../api";
import { useToast } from "../toast";
import { Modal, Spinner } from "./ui";

interface AiGrant {
  clientId: string;
  clientName: string;
  scopes: string[];
  connectedAt: number;
  lastUsedAt: number | null;
}

const SCOPE_LABEL: Record<string, string> = {
  "docs.read": "读取可读文档、搜索与写作规范",
  "docs.create": "创建新的原生页面",
};

function formatTime(value: number | null): string {
  if (!value) return "尚未使用";
  try {
    return new Date(value).toLocaleString("zh-CN", { hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  } catch {
    return new Date(value).toISOString();
  }
}

export function AiConnectionsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const [grants, setGrants] = React.useState<AiGrant[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState("");
  const [revoking, setRevoking] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);
  const endpoint = `${window.location.origin}/mcp`;

  const load = React.useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await api<{ grants: AiGrant[] }>("/api/ai/grants");
      setGrants(Array.isArray(data.grants) ? data.grants : []);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (!open) return;
    setCopied(false);
    void load();
  }, [open, load]);

  async function revoke(grant: AiGrant) {
    if (revoking) return;
    setRevoking(grant.clientId);
    try {
      await api(`/api/ai/grants/${encodeURIComponent(grant.clientId)}`, { method: "DELETE" });
      setGrants((list) => list.filter((g) => g.clientId !== grant.clientId));
      toast.success(`已撤销「${grant.clientName}」的访问权限`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setRevoking(null);
    }
  }

  async function copyEndpoint() {
    try {
      await navigator.clipboard.writeText(endpoint);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("复制失败，请手动选择连接地址");
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="AI 连接"
      subtitle="授权 AI 连接器读取你的文档并创建新页面；每个应用只以你的个人权限访问，管理员不会看到你的私有内容。"
      width={560}
    >
      <div className="ai-connect">
        <div className="ai-endpoint">
          <div>
            <span className="ai-label">本实例 MCP 地址</span>
            <code>{endpoint}</code>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void copyEndpoint()}>
            {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? "已复制" : "复制"}
          </button>
        </div>
        <p className="ai-hint">
           在支持 MCP 的连接器中填写上面的远程地址；若使用 stdio 本地连接器，安装本仓库提供的 <code>pageberth-mcp</code> 桥接器后运行 <code>pageberth-mcp --url {window.location.origin}</code>。首次连接会在浏览器打开本实例的授权页，点一次“允许”即可，无需手动复制令牌。
        </p>

        <div className="ai-grants-head">
          <span>已连接的 AI 应用</span>
          <button type="button" className="link-btn" onClick={() => void load()} disabled={loading || !!revoking}>
            刷新
          </button>
        </div>

        {loading && grants.length === 0 ? (
          <div className="modal-loading">
            <Spinner /> <span>正在读取授权列表…</span>
          </div>
        ) : error ? (
          <div className="form-error" role="alert">
            <span>{error}</span>
          </div>
        ) : grants.length === 0 ? (
          <div className="ai-empty">
            <Bot size={26} />
            <strong>还没有 AI 应用获得授权</strong>
            <span>完成一次浏览器授权后，应用名称、权限和最近使用时间会显示在这里，你可以随时撤销。</span>
          </div>
        ) : (
          <div className="ai-grant-list">
            {grants.map((grant) => (
              <div className="ai-grant-card" key={grant.clientId}>
                <div className="ai-grant-main">
                  <div className="ai-grant-name">
                    <span className="ai-grant-icon"><ShieldCheck size={16} /></span>
                    <strong>{grant.clientName}</strong>
                  </div>
                  <div className="ai-grant-scopes">
                    {grant.scopes.map((scope) => (
                      <span className="ai-scope" key={scope}>{SCOPE_LABEL[scope] || scope}</span>
                    ))}
                  </div>
                  <div className="ai-grant-meta">
                    <span>授权于 {formatTime(grant.connectedAt)}</span>
                    <span>最近使用：{formatTime(grant.lastUsedAt)}</span>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => void revoke(grant)}
                  disabled={!!revoking}
                >
                  <Unplug size={14} /> {revoking === grant.clientId ? "撤销中…" : "撤销访问"}
                </button>
              </div>
            ))}
          </div>
        )}
        <p className="ai-footnote">撤销后该应用的访问令牌与刷新令牌立即失效，它无法再读取你的文档或创建页面。已有页面与历史记录不会受到影响。</p>
      </div>
    </Modal>
  );
}
