import * as React from "react";
import {
  CheckCircle2,
  CircleDashed,
  Cloud,
  HardDrive,
  LockKeyhole,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  XCircle,
} from "lucide-react";
import { ApiError, api, errorMessage } from "../api";
import { ConfirmDialog, Modal, Spinner } from "../components/ui";
import { useToast } from "../toast";
import { formatBytes, formatTime, type StorageAdminView, type StorageBackend } from "./types";

const EMPTY_FORM = {
  name: "",
  region: "oss-cn-qingdao",
  bucket: "",
  endpoint: "",
  internalEndpoint: "",
  accessKeyId: "",
  accessKeySecret: "",
};

export function StoragePage({ onAuthLost }: { onAuthLost: () => void }) {
  const toast = useToast();
  const [storage, setStorage] = React.useState<StorageAdminView | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [error, setError] = React.useState("");
  const [showForm, setShowForm] = React.useState(false);
  const [form, setForm] = React.useState({ ...EMPTY_FORM });
  const [creating, setCreating] = React.useState(false);
  const [testingId, setTestingId] = React.useState<string | null>(null);
  const [switchingId, setSwitchingId] = React.useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<StorageBackend | null>(null);
  const [deleting, setDeleting] = React.useState(false);
  const [networkTarget, setNetworkTarget] = React.useState<StorageBackend | null>(null);
  const [networkDraft, setNetworkDraft] = React.useState("");
  const [savingNetwork, setSavingNetwork] = React.useState(false);

  const load = React.useCallback(
    async (refresh = false) => {
      if (refresh) setRefreshing(true);
      try {
        const data = await api<{ storage: StorageAdminView }>("/api/admin/storage");
        setStorage(data.storage);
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

  function patchForm(key: keyof typeof EMPTY_FORM, value: string) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  async function createBackend(e: React.FormEvent) {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    try {
      const data = await api<{ storage: StorageAdminView }>("/api/admin/storage/oss", { method: "POST", json: form });
      setStorage(data.storage);
      setForm({ ...EMPTY_FORM });
      setShowForm(false);
      toast.success("OSS 配置已保存，请先完成连接测试");
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onAuthLost();
      toast.error(errorMessage(err));
    } finally {
      setCreating(false);
    }
  }

  async function testBackend(backend: StorageBackend) {
    if (testingId) return;
    setTestingId(backend.id);
    try {
      const data = await api<{ storage: StorageAdminView }>(`/api/admin/storage/oss/${encodeURIComponent(backend.id)}/test`, { method: "POST" });
      setStorage(data.storage);
      toast.success(`「${backend.name}」连接测试通过，可设为新图片写入目标`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onAuthLost();
      toast.error(errorMessage(err));
      await load();
    } finally {
      setTestingId(null);
    }
  }

  async function switchTarget(backendId: string, label: string) {
    if (switchingId) return;
    setSwitchingId(backendId);
    try {
      const data = await api<{ storage: StorageAdminView }>("/api/admin/storage/write-target", { method: "PUT", json: { backendId } });
      setStorage(data.storage);
      toast.success(`新图片将写入「${label}」，已有图片保持原存储位置`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onAuthLost();
      toast.error(errorMessage(err));
    } finally {
      setSwitchingId(null);
    }
  }

  async function removeBackend() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      const data = await api<{ storage: StorageAdminView }>(`/api/admin/storage/oss/${encodeURIComponent(deleteTarget.id)}`, { method: "DELETE" });
      setStorage(data.storage);
      toast.success("OSS 配置已删除");
      setDeleteTarget(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onAuthLost();
      toast.error(errorMessage(err));
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  async function saveNetwork(e: React.FormEvent) {
    e.preventDefault();
    if (!networkTarget || savingNetwork) return;
    setSavingNetwork(true);
    const next = networkDraft.trim();
    try {
      const data = await api<{ storage: StorageAdminView }>(`/api/admin/storage/oss/${encodeURIComponent(networkTarget.id)}/internal-endpoint`, {
        method: "PUT",
        json: { internalEndpoint: next },
      });
      setStorage(data.storage);
      setNetworkTarget(null);
      toast.success(next ? "服务端访问已切换为内网 Endpoint，请重新测试连接" : "服务端访问已切回公网 Endpoint");
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onAuthLost();
      toast.error(errorMessage(err));
    } finally {
      setSavingNetwork(false);
    }
  }

  if (loading) return <div className="ops-loading"><Spinner size={24} /> 正在读取存储配置…</div>;
  if (!storage) return <div className="ops-error-box">{error || "暂时无法读取存储配置"}<button type="button" className="btn btn-secondary" onClick={() => void load()}>重试</button></div>;

  const locked = Boolean(storage.envLocked);
  const totalAssets = storage.local.assetCount + storage.backends.reduce((sum, b) => sum + b.assetCount, 0);
  const totalBytes = storage.local.assetBytes + storage.backends.reduce((sum, b) => sum + b.assetBytes, 0);

  return (
    <div className="ops-page ops-storage-page">
      {error && <div className="ops-inline-error">{error}</div>}
      <section className={`ops-storage-current ${storage.writeKind === "oss" ? "is-oss" : "is-local"}`}>
        <div className="ops-storage-current-main">
          <span className="ops-storage-current-icon">{storage.writeKind === "oss" ? <Cloud size={23} /> : <HardDrive size={23} />}</span>
          <div><span className="ops-storage-caption">新图片写入目标</span><strong>{storage.writeLabel}</strong></div>
        </div>
        <div className="ops-storage-current-meta">
          <span><b>{totalAssets}</b> 张图片</span>
          <i />
          <span><b>{formatBytes(totalBytes)}</b> 总容量</span>
          <i />
          <span><b>{storage.backends.length}</b> 份 OSS 配置</span>
        </div>
        <button type="button" className="btn btn-secondary ops-btn ops-storage-refresh" onClick={() => void load(true)} disabled={refreshing}><RefreshCw size={14} className={refreshing ? "spin" : ""} />刷新</button>
      </section>

      {storage.envLocked && (
        <div className="ops-storage-lock"><LockKeyhole size={16} /><span>写入目标由部署环境变量 <code>STORAGE_DRIVER={storage.envLocked}</code> 锁定；移除该变量并重启后可在后台切换，现有图片始终保持原后端。</span></div>
      )}

      <section className="ops-card ops-storage-card">
        <div className="ops-card-head">
          <div><h3>存储后端 <span className="ops-count">{1 + storage.backends.length}</span></h3></div>
          <button type="button" className="btn btn-primary ops-btn" onClick={() => setShowForm((v) => !v)} disabled={showForm}><Plus size={15} />新增 OSS 配置</button>
        </div>

        {showForm && (
          <form className="ops-storage-form" onSubmit={(e) => void createBackend(e)}>
            <div className="ops-storage-form-head"><div><Cloud size={17} /><strong>新增 OSS 配置</strong></div><span>保存后需通过连接测试才能设为写入目标</span></div>
            <div className="ops-storage-fields">
              <label><span>配置名称</span><input className="text-input" value={form.name} maxLength={40} onChange={(e) => patchForm("name", e.target.value)} placeholder="可选，默认使用 Bucket 名" autoComplete="off" /></label>
              <label><span>Region</span><input className="text-input" value={form.region} maxLength={64} required onChange={(e) => patchForm("region", e.target.value)} placeholder="oss-cn-qingdao" autoComplete="off" /></label>
              <label><span>Bucket</span><input className="text-input" value={form.bucket} maxLength={63} required onChange={(e) => patchForm("bucket", e.target.value)} placeholder="your-private-bucket" autoComplete="off" /></label>
              <label><span>公网 Endpoint</span><input className="text-input" value={form.endpoint} maxLength={300} onChange={(e) => patchForm("endpoint", e.target.value)} placeholder="可选，浏览器签名使用，默认按 Region 推导" autoComplete="off" /></label>
              <label><span>内网 Endpoint</span><input className="text-input" value={form.internalEndpoint} maxLength={300} onChange={(e) => patchForm("internalEndpoint", e.target.value)} placeholder="同地域 ECS 填 https://oss-cn-qingdao-internal.aliyuncs.com" autoComplete="off" /></label>
              <label><span>AccessKey ID</span><input className="text-input" value={form.accessKeyId} maxLength={128} required onChange={(e) => patchForm("accessKeyId", e.target.value)} placeholder="只写入加密凭据，不回显" autoComplete="off" spellCheck={false} /></label>
              <label><span>AccessKey Secret</span><input className="text-input" type="password" value={form.accessKeySecret} maxLength={256} required onChange={(e) => patchForm("accessKeySecret", e.target.value)} placeholder="加密保存" autoComplete="new-password" spellCheck={false} /></label>
            </div>
            <div className="ops-storage-form-foot">
              <span><ShieldCheck size={14} />凭据使用 APP_SECRET 派生密钥进行 AES-256-GCM 加密，仅用于服务端访问 OSS。</span>
              <div>
                <button type="button" className="btn btn-secondary ops-btn" onClick={() => { setShowForm(false); setForm({ ...EMPTY_FORM }); }} disabled={creating}>取消</button>
                <button type="submit" className="btn btn-primary ops-btn" disabled={creating}>{creating ? "正在保存…" : "保存配置"}</button>
              </div>
            </div>
          </form>
        )}

        <div className="ops-storage-list">
          <article className={`ops-storage-item ${storage.local.id === storage.writeBackendId ? "is-target" : ""}`}>
            <span className="ops-storage-item-icon local"><HardDrive size={21} /></span>
            <div className="ops-storage-item-main">
              <div className="ops-storage-item-title"><strong>{storage.local.name}</strong>{storage.local.id === storage.writeBackendId && <span className="ops-target-badge">当前写入</span>}</div>
              <div className="ops-storage-item-meta"><span>{storage.local.assetCount} 张图片</span><i /><span>{formatBytes(storage.local.assetBytes)}</span><i /><span>数据卷 uploads/</span></div>
            </div>
            <div className="ops-storage-item-actions">
              {storage.local.id !== storage.writeBackendId && (
                <button type="button" className="btn btn-secondary ops-btn" disabled={locked || Boolean(switchingId)} onClick={() => void switchTarget(storage.local.id, storage.local.name)}>{switchingId === storage.local.id ? "切换中…" : "设为写入目标"}</button>
              )}
            </div>
          </article>

          {storage.backends.map((backend) => {
            const testState = backend.lastTestOk === true ? "ok" : backend.lastTestOk === false ? "failed" : "untested";
            const cannotDelete = backend.isWriteTarget || backend.assetCount > 0 || (storage.envLocked === "oss" && backend.origin === "env");
            const deleteTitle = backend.isWriteTarget
              ? "当前仍是写入目标，不能删除"
              : backend.assetCount > 0
                ? `仍有 ${backend.assetCount} 张图片引用该配置，不能删除`
                : storage.envLocked === "oss" && backend.origin === "env"
                  ? "该配置来自部署环境变量"
                  : "删除这份未使用的 OSS 配置";
            return (
              <article className={`ops-storage-item ${backend.isWriteTarget ? "is-target" : ""}`} key={backend.id}>
                <span className="ops-storage-item-icon oss"><Cloud size={21} /></span>
                <div className="ops-storage-item-main">
                  <div className="ops-storage-item-title">
                    <strong>{backend.name}</strong>
                    {backend.isWriteTarget && <span className="ops-target-badge">当前写入</span>}
                    {backend.origin === "env" && <span className="ops-source source-env">环境变量导入</span>}
                    {backend.usesInternalEndpoint ? <span className="ops-route-badge is-internal">服务端走内网</span> : <span className="ops-route-badge is-public">服务端走公网</span>}
                  </div>
                  <div className="ops-storage-item-meta">
                    <span>{backend.region}</span><i /><span>{backend.bucket}</span><i /><span>AK {backend.accessKeyHint}</span>
                  </div>
                  <div className="ops-storage-item-meta ops-storage-route">
                    <span>服务端</span><span title={backend.serverEndpoint || "按 Region 推导的默认 Endpoint"}>{backend.serverEndpoint || "默认 Endpoint"}</span><i />
                    <span>浏览器签名</span><span title={backend.endpoint || "按 Region 推导的默认 Endpoint"}>{backend.endpoint || "默认 Endpoint"}</span>
                  </div>
                  <div className="ops-storage-item-meta">
                    <span>{backend.assetCount} 张图片</span><i /><span>{formatBytes(backend.assetBytes)}</span><i />
                    <span className={`ops-storage-test is-${testState}`} title={backend.lastTestError || ""}>
                      {testState === "ok" ? <CheckCircle2 size={13} /> : testState === "failed" ? <XCircle size={13} /> : <CircleDashed size={13} />}
                      {testState === "ok" ? `测试通过 · ${backend.lastTestAt ? formatTime(backend.lastTestAt) : ""}` : testState === "failed" ? `测试失败${backend.lastTestAt ? ` · ${formatTime(backend.lastTestAt)}` : ""}` : "尚未测试"}
                    </span>
                  </div>
                  {backend.lastTestOk === false && backend.lastTestError && <div className="ops-storage-error" title={backend.lastTestError}>{backend.lastTestError}</div>}
                </div>
                <div className="ops-storage-item-actions">
                  <button type="button" className="btn btn-secondary ops-btn" onClick={() => { setNetworkTarget(backend); setNetworkDraft(backend.internalEndpoint); }} disabled={testingId !== null || switchingId !== null}>{backend.usesInternalEndpoint ? "修改内网" : "配置内网"}</button>
                  <button type="button" className="btn btn-secondary ops-btn" onClick={() => void testBackend(backend)} disabled={testingId !== null || switchingId !== null}>{testingId === backend.id ? "测试中…" : backend.lastTestOk === null ? "测试连接" : "重新测试"}</button>
                  {!backend.isWriteTarget && (
                    <button type="button" className="btn btn-primary ops-btn" onClick={() => void switchTarget(backend.id, backend.name)} disabled={locked || backend.lastTestOk !== true || Boolean(switchingId)} title={backend.lastTestOk !== true ? "请先通过连接测试" : locked ? "写入目标由环境变量锁定" : "切换新图片写入目标"}>{switchingId === backend.id ? "切换中…" : "设为写入目标"}</button>
                  )}
                  <button type="button" className="ops-icon-btn ops-storage-delete" onClick={() => setDeleteTarget(backend)} disabled={cannotDelete} title={deleteTitle} aria-label={`删除 ${backend.name}`}><Trash2 size={15} /></button>
                </div>
              </article>
            );
          })}
          {storage.backends.length === 0 && (
            <div className="ops-storage-empty"><Cloud size={22} /><span>尚未配置 OSS，当前所有图片都保存在本地数据卷。</span></div>
          )}
        </div>
      </section>

      <Modal open={Boolean(networkTarget)} onClose={() => { if (!savingNetwork) setNetworkTarget(null); }} title="配置 OSS 服务端访问线路" width={540}>
        <form className="ops-storage-network-form" onSubmit={(e) => void saveNetwork(e)}>
          <label>
            <span>内网 Endpoint</span>
            <input className="text-input" value={networkDraft} maxLength={300} onChange={(e) => setNetworkDraft(e.target.value)} placeholder="https://oss-cn-qingdao-internal.aliyuncs.com" autoComplete="off" spellCheck={false} />
          </label>
          <p>服务端上传、读取、测试与删除走内网 Endpoint；浏览器签名 URL 仍使用公网 Endpoint。留空则服务端也走公网 Endpoint。</p>
          <div className="ops-storage-form-foot">
            <span><ShieldCheck size={14} />修改线路后会清空旧测试结果，需要重新测试。</span>
            <div>
              <button type="button" className="btn btn-secondary ops-btn" onClick={() => setNetworkTarget(null)} disabled={savingNetwork}>取消</button>
              <button type="submit" className="btn btn-primary ops-btn" disabled={savingNetwork}>{savingNetwork ? "正在保存…" : "保存线路"}</button>
            </div>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="删除这份 OSS 配置？"
        message={deleteTarget ? <>配置 <strong>「{deleteTarget.name}」</strong>（{deleteTarget.bucket}）没有引用图片，也不是当前写入目标。删除后仅移除本地保存的连接信息，不会访问或删除 OSS 桶内对象。</> : ""}
        confirmLabel="删除配置"
        danger
        busy={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void removeBackend()}
      />
    </div>
  );
}
