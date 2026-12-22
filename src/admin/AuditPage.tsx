import * as React from "react";
import { RefreshCw, Search } from "lucide-react";
import { ApiError, api, errorMessage } from "../api";
import { Spinner } from "../components/ui";
import { ACTION_LABEL, formatTime, type AuditRow } from "./types";

export function AuditPage({ onAuthLost }: { onAuthLost: () => void }) {
  const [audit, setAudit] = React.useState<AuditRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [error, setError] = React.useState("");
  const [search, setSearch] = React.useState("");

  const load = React.useCallback(
    async (refresh = false) => {
      if (refresh) setRefreshing(true);
      try {
        const data = await api<{ audit: AuditRow[] }>("/api/admin/audit?limit=100");
        setAudit(data.audit);
        setError("");
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) onAuthLost();
        else setError(errorMessage(err));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [onAuthLost],
  );

  React.useEffect(() => {
    void load();
  }, [load]);

  const keyword = search.trim().toLowerCase();
  const rows = keyword
    ? audit.filter((a) => [a.actorEmail, ACTION_LABEL[a.action] || a.action, a.action, a.target, a.detail].some((v) => v.toLowerCase().includes(keyword)))
    : audit;

  if (loading) return <div className="ops-loading"><Spinner size={24} /> 正在读取审计记录…</div>;

  return (
    <div className="ops-page">
      {error && <div className="ops-inline-error">{error}</div>}
      <section className="ops-card ops-table-card">
        <div className="ops-card-head">
          <div><h3>审计记录 <span className="ops-count">{rows.length}</span></h3></div>
          <div className="ops-toolbar-actions">
            <div className="ops-search ops-search-sm"><Search size={16} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="筛选操作人、动作或详情" aria-label="筛选审计记录" /></div>
            <button type="button" className="btn btn-secondary ops-btn" onClick={() => void load(true)} disabled={refreshing}><RefreshCw size={15} className={refreshing ? "spin" : ""} />刷新</button>
          </div>
        </div>
        <div className="ops-table-wrap">
          <table className="ops-table ops-audit-table">
            <thead><tr><th>时间</th><th>操作人</th><th>动作</th><th>详情</th><th>对象</th></tr></thead>
            <tbody>
              {rows.length === 0 ? <tr><td colSpan={5}><div className="ops-empty">没有符合条件的审计记录。</div></td></tr> : rows.map((a) => (
                <tr key={a.id}>
                  <td className="ops-muted ops-nowrap">{formatTime(a.createdAt)}</td>
                  <td><span className="ops-actor">{a.actorEmail}</span></td>
                  <td><span className="ops-action-tag">{ACTION_LABEL[a.action] || a.action}</span></td>
                  <td className="ops-audit-detail">{a.detail}</td>
                  <td><code className="ops-target-id" title={a.target}>{a.target.length > 18 ? `${a.target.slice(0, 18)}…` : a.target || "—"}</code></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
