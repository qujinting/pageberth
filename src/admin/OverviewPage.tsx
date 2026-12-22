import * as React from "react";
import { Link } from "react-router-dom";
import { Activity, ArrowUpRight, Database, FolderKanban, HardDrive, RefreshCw, Server, UsersRound } from "lucide-react";
import { ApiError, api, errorMessage } from "../api";
import { Spinner } from "../components/ui";
import { ACTION_LABEL, formatBytes, formatTime, formatUptime, type AuditRow, type Overview } from "./types";

export function OverviewPage({ onAuthLost }: { onAuthLost: () => void }) {
  const [overview, setOverview] = React.useState<Overview | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [error, setError] = React.useState("");

  const load = React.useCallback(
    async (refresh = false) => {
      if (refresh) setRefreshing(true);
      try {
        const data = await api<Overview>("/api/admin/overview");
        setOverview(data);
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

  if (loading) return <div className="ops-loading"><Spinner size={24} /> 正在读取系统状态…</div>;
  if (!overview) return <div className="ops-error-box">{error || "暂时无法读取系统状态"}<button type="button" className="btn btn-secondary" onClick={() => void load()}>重试</button></div>;
  const { app, database, storage, backups } = overview;
  const counts = database.counts;

  return (
    <div className="ops-page">
      {error && <div className="ops-inline-error">{error}</div>}
      <section className="ops-hero-card">
        <div>
          <span className="ops-eyebrow">SYSTEM OVERVIEW</span>
          <h2>{app.version} · {database.ok ? "服务运行正常" : "数据库状态异常"}</h2>
        </div>
        <div className="ops-hero-side">
          <span className={`ops-status-pill ${database.ok ? "is-ok" : "is-bad"}`}><i />{database.ok ? "运行正常" : "需要关注"}</span>
          <button type="button" className="ops-btn btn btn-secondary" onClick={() => void load(true)} disabled={refreshing}>
            <RefreshCw size={15} className={refreshing ? "spin" : ""} /> 刷新状态
          </button>
        </div>
      </section>

      <section className="ops-stats-grid" aria-label="关键指标">
        <div className="ops-stat-card">
          <span className="ops-stat-icon tone-green"><FolderKanban size={19} /></span>
          <span className="ops-stat-label">活跃项目</span>
          <strong>{counts.activePages}</strong>
          <small>已停用 {counts.suspendedPages} · 回收站 {counts.trashedPages}</small>
        </div>
        <div className="ops-stat-card">
          <span className="ops-stat-icon tone-blue"><UsersRound size={19} /></span>
          <span className="ops-stat-label">用户账号</span>
          <strong>{counts.users}</strong>
          <small>{counts.admins} 位系统管理员</small>
        </div>
        <div className="ops-stat-card">
          <span className="ops-stat-icon tone-coral"><Database size={19} /></span>
          <span className="ops-stat-label">SQLite 数据</span>
          <strong>{formatBytes(database.sizeBytes)}</strong>
          <small>{counts.versions} 个历史版本 · {counts.assets} 个图片资源</small>
        </div>
        <div className="ops-stat-card">
          <span className="ops-stat-icon tone-amber"><HardDrive size={19} /></span>
          <span className="ops-stat-label">图片存储</span>
          <strong>{storage.driver === "oss" ? "对象存储" : "本地存储"}</strong>
          <small>{storage.driver === "oss" ? `${storage.oss?.bucket || "已配置"}` : `${storage.localUploads.files} 个文件 · ${formatBytes(storage.localUploads.bytes)}`}</small>
        </div>
      </section>

      <div className="ops-two-col">
        <section className="ops-card">
          <div className="ops-card-head"><div><h3>服务运行</h3></div><span className="ops-soft-pill"><Activity size={13} /> 实时进程</span></div>
          <dl className="ops-kv">
            <div><dt>应用版本</dt><dd>{app.version}</dd></div>
            <div><dt>运行时长</dt><dd>{formatUptime(app.uptimeSeconds)}</dd></div>
            <div><dt>Node.js</dt><dd>{app.node}</dd></div>
            <div><dt>进程内存</dt><dd>RSS {formatBytes(app.rssBytes)} · Heap {formatBytes(app.heapUsedBytes)}</dd></div>
            <div><dt>数据库</dt><dd>{database.ok ? "正常" : "异常"} · {formatBytes(database.sizeBytes)}（WAL {formatBytes(database.walBytes)}）</dd></div>
            <div><dt>公开入口</dt><dd className="ops-break">{app.publicOrigin}</dd></div>
          </dl>
        </section>

        <section className="ops-card">
          <div className="ops-card-head"><div><h3>内容与存储</h3></div><span className="ops-soft-pill"><Server size={13} /> {app.production ? "生产模式" : "开发模式"}</span></div>
          <dl className="ops-kv">
            <div><dt>项目状态</dt><dd>正常 {counts.activePages} · 停用 {counts.suspendedPages} · 回收站 {counts.trashedPages}</dd></div>
            <div><dt>有效公开分享</dt><dd>{counts.publicShares} 个只读链接</dd></div>
            <div><dt>历史版本</dt><dd>{counts.versions} 个快照</dd></div>
            <div><dt>图片存储</dt><dd>{storage.driver === "oss" ? `OSS · ${storage.oss?.region || "—"} / ${storage.oss?.bucket || "—"}` : `本地 · ${storage.localUploads.files} 个文件`}</dd></div>
            <div><dt>单图上传上限</dt><dd>{formatBytes(storage.uploadCeilingBytes)}</dd></div>
            <div><dt>备份</dt><dd>{backups.snapshots} 份快照 · 共 {formatBytes(backups.totalBytes)} · 保留 {backups.keep} 份</dd></div>
            <div><dt>最近备份</dt><dd>{backups.latest ? `${backups.latest.name}（${formatBytes(backups.latest.size)}）` : "暂无快照"}</dd></div>
          </dl>
        </section>
      </div>

      <section className="ops-card">
        <div className="ops-card-head">
          <div><h3>最近管理动态</h3></div>
          <Link to="/admin/audit" className="ops-link">查看全部 <ArrowUpRight size={14} /></Link>
        </div>
        {overview.audit.length === 0 ? <div className="ops-empty">还没有管理操作记录。</div> : (
          <div className="ops-activity-list">
            {overview.audit.slice(0, 6).map((a: AuditRow) => (
              <div className="ops-activity-row" key={a.id}>
                <span className="ops-avatar small">{a.actorEmail.slice(0, 1).toUpperCase()}</span>
                <div><p><strong>{a.actorEmail}</strong> · {ACTION_LABEL[a.action] || a.action}</p><small>{a.detail}</small></div>
                <time>{formatTime(a.createdAt)}</time>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
