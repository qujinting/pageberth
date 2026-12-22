import * as React from "react";
import { Ban, ChevronLeft, ChevronRight, FolderKanban, RefreshCw, RotateCcw, Search } from "lucide-react";
import { ApiError, api, errorMessage } from "../api";
import { ConfirmDialog, Spinner } from "../components/ui";
import { useToast } from "../toast";
import { formatBytes, formatTime, type AdminProject, type ProjectListResponse } from "./types";

const STATUS_LABEL: Record<AdminProject["status"], string> = { active: "正常", suspended: "已停用", trashed: "回收站" };

export function ProjectsPage({ onAuthLost }: { onAuthLost: () => void }) {
  const toast = useToast();
  const [data, setData] = React.useState<ProjectListResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [error, setError] = React.useState("");
  const [queryInput, setQueryInput] = React.useState("");
  const [query, setQuery] = React.useState("");
  const [status, setStatus] = React.useState("all");
  const [page, setPage] = React.useState(1);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [suspendTarget, setSuspendTarget] = React.useState<AdminProject | null>(null);

  const load = React.useCallback(
    async (refresh = false) => {
      if (refresh) setRefreshing(true);
      try {
        const params = new URLSearchParams({ status, page: String(page), pageSize: "20" });
        if (query) params.set("query", query);
        const res = await api<ProjectListResponse>(`/api/admin/projects?${params.toString()}`);
        setData(res);
        setError("");
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) onAuthLost();
        else setError(errorMessage(err));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [onAuthLost, page, query, status],
  );

  React.useEffect(() => {
    void load();
  }, [load]);

  async function updateStatus(project: AdminProject, next: "active" | "suspended") {
    if (busyId) return;
    setBusyId(project.id);
    try {
      await api(`/api/admin/projects/${project.id}`, { method: "PATCH", json: { status: next } });
      toast.success(next === "suspended" ? `项目「${project.title}」已停用，所有者与公开链接暂时无法访问` : `项目「${project.title}」已恢复访问`);
      setSuspendTarget(null);
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onAuthLost();
      toast.error(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  function submitSearch(e: React.FormEvent) {
    e.preventDefault();
    setPage(1);
    setQuery(queryInput.trim());
  }

  const tabs: Array<{ key: string; label: string; count: number }> = data
    ? [
        { key: "all", label: "全部", count: data.summary.all },
        { key: "active", label: "正常", count: data.summary.active },
        { key: "suspended", label: "已停用", count: data.summary.suspended },
        { key: "trashed", label: "回收站", count: data.summary.trashed },
      ]
    : [];

  if (loading) return <div className="ops-loading"><Spinner size={24} /> 正在读取项目列表…</div>;

  return (
    <div className="ops-page">
      {error && <div className="ops-inline-error">{error}</div>}
      <section className="ops-card ops-table-card">
        <div className="ops-card-head">
          <div><h3>全部项目 <span className="ops-count">{data?.total ?? 0}</span></h3></div>
          <button type="button" className="btn btn-secondary ops-btn" onClick={() => void load(true)} disabled={refreshing}><RefreshCw size={15} className={refreshing ? "spin" : ""} />刷新</button>
        </div>

        <div className="ops-project-tools">
          <div className="ops-filter-tabs" role="tablist" aria-label="项目状态">
            {tabs.map((tab) => (
              <button key={tab.key} type="button" role="tab" aria-selected={status === tab.key} className={status === tab.key ? "is-active" : ""} onClick={() => { setStatus(tab.key); setPage(1); }}>
                {tab.label}<span>{tab.count}</span>
              </button>
            ))}
          </div>
          <form className="ops-search ops-project-search" onSubmit={submitSearch}>
            <Search size={16} />
            <input value={queryInput} onChange={(e) => setQueryInput(e.target.value)} placeholder="搜索标题、所有者、ID 或分享链接" aria-label="搜索项目" />
            <button type="submit" className="btn btn-secondary ops-btn">搜索</button>
          </form>
        </div>

        <div className="ops-table-wrap">
          <table className="ops-table ops-project-table">
            <thead>
              <tr><th>项目</th><th>所有者</th><th>状态</th><th>内容规模</th><th>分享</th><th>最近更新</th><th className="ops-col-action">操作</th></tr>
            </thead>
            <tbody>
              {data?.projects.length === 0 ? (
                <tr><td colSpan={7}><div className="ops-empty">没有符合条件的项目。</div></td></tr>
              ) : data?.projects.map((p) => (
                <tr key={p.id}>
                  <td>
                    <div className="ops-project-cell">
                      <span className={`ops-project-icon status-${p.status}`}><FolderKanban size={17} /></span>
                      <div><strong>{p.title || "未命名"}</strong><code title={p.id}>{p.id.slice(0, 12)}…</code></div>
                    </div>
                  </td>
                  <td><div className="ops-owner-cell"><strong>{p.ownerName}</strong><span>{p.ownerEmail}</span></div></td>
                  <td><span className={`ops-status-badge status-${p.status}`}><i />{STATUS_LABEL[p.status]}</span></td>
                  <td><div className="ops-metric-cell"><strong>{formatBytes(p.stateBytes)}</strong><span>{p.versions} 个版本 · {p.assets} 张图片</span></div></td>
                  <td><span className={p.activeShares > 0 ? "ops-share-count has-share" : "ops-share-count"}>{p.activeShares} 个只读链接</span></td>
                  <td className="ops-muted">{formatTime(p.updatedAt)}{p.deletedAt && <small className="ops-delete-time">删除于 {formatTime(p.deletedAt)}</small>}</td>
                  <td className="ops-col-action">
                    {p.status === "active" && <button type="button" className="ops-action-btn danger" disabled={busyId === p.id} onClick={() => setSuspendTarget(p)}><Ban size={14} />停用</button>}
                    {p.status === "suspended" && <button type="button" className="ops-action-btn restore" disabled={busyId === p.id} onClick={() => void updateStatus(p, "active")}><RotateCcw size={14} />恢复</button>}
                    {p.status === "trashed" && <span className="ops-muted">—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="ops-pagination">
          <span>共 {data?.total ?? 0} 个项目{data && data.pages > 1 ? ` · 第 ${data.page} / ${data.pages} 页` : ""}</span>
          {data && data.pages > 1 && (
            <div>
              <button type="button" className="ops-icon-btn" disabled={page <= 1} onClick={() => setPage((v) => Math.max(1, v - 1))} aria-label="上一页"><ChevronLeft size={16} /></button>
              <button type="button" className="ops-icon-btn" disabled={page >= data.pages} onClick={() => setPage((v) => v + 1)} aria-label="下一页"><ChevronRight size={16} /></button>
            </div>
          )}
        </div>
      </section>

      <ConfirmDialog
        open={Boolean(suspendTarget)}
        title="停用这个项目？"
        message={suspendTarget ? <>项目 <strong>「{suspendTarget.title}」</strong>（所有者 {suspendTarget.ownerName} / {suspendTarget.ownerEmail}）停用后，所有者与公开链接都将暂时无法访问，在线协作连接会立即断开。项目数据保留，之后可以在此恢复。</> : ""}
        confirmLabel="确认停用"
        danger
        busy={Boolean(suspendTarget && busyId === suspendTarget.id)}
        onCancel={() => setSuspendTarget(null)}
        onConfirm={() => suspendTarget && void updateStatus(suspendTarget, "suspended")}
      />
    </div>
  );
}
