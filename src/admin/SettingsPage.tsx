import * as React from "react";
import { RefreshCw, RotateCcw, Save, SlidersHorizontal, Undo2, Upload } from "lucide-react";
import { ApiError, api, errorMessage } from "../api";
import { useBranding } from "../branding";
import { DefaultBrandMark, Spinner } from "../components/ui";
import { useToast } from "../toast";
import { SOURCE_LABEL, type Overview, type SettingView } from "./types";

type Draft = string | boolean;
const MB = 1024 * 1024;

function draftOf(setting: SettingView): Draft {
  if (typeof setting.value === "boolean") return setting.value;
  if (setting.kind === "bytes") return String(Number(setting.value) / MB);
  return String(setting.value);
}

function sameAsCurrent(setting: SettingView, draft: Draft | undefined): boolean {
  if (draft === undefined) return true;
  if (setting.kind === "boolean") return Boolean(draft) === Boolean(setting.value);
  if (setting.kind === "text" || setting.kind === "icon") return String(draft) === String(setting.value);
  const raw = String(draft).trim();
  if (!raw) return false;
  if (setting.kind === "bytes") return Math.round(Number(raw) * MB) === Number(setting.value);
  return Number(raw) === Number(setting.value);
}

function invalidDraft(setting: SettingView, draft: Draft | undefined): boolean {
  if (!setting.editable || setting.kind === "boolean" || setting.kind === "icon" || draft === undefined) return false;
  if (setting.kind === "text") {
    const text = String(draft).trim();
    return !text || Array.from(text).length > (setting.maxLength ?? 40) || /[\u0000-\u001f\u007f]/.test(text);
  }
  const raw = String(draft).trim();
  if (!raw) return true;
  const n = Number(raw);
  if (setting.kind === "bytes") {
    if (!Number.isFinite(n) || n <= 0) return true;
    const bytes = Math.round(n * MB);
    return (setting.min !== undefined && bytes < setting.min) || (setting.max !== undefined && bytes > setting.max);
  }
  return !Number.isFinite(n) || !Number.isInteger(n);
}

function SettingRow({
  setting,
  draft,
  dirty,
  invalid,
  onChange,
}: {
  setting: SettingView;
  draft: Draft;
  dirty: boolean;
  invalid: boolean;
  onChange: (value: Draft) => void;
}) {
  const [iconError, setIconError] = React.useState("");
  const isBool = setting.kind === "boolean";
  const isBytes = setting.kind === "bytes";
  const isText = setting.kind === "text";
  const isIcon = setting.kind === "icon";
  const iconValue = isIcon ? String(draft ?? "") : "";

  function chooseIcon(file: File | undefined) {
    setIconError("");
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(file.type)) {
      setIconError("仅支持 PNG、JPEG、WebP 或 GIF");
      return;
    }
    if (file.size > 256 * 1024) {
      setIconError("图标不能超过 256 KiB");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => onChange(String(reader.result || ""));
    reader.onerror = () => setIconError("图标读取失败");
    reader.readAsDataURL(file);
  }
  return (
    <div className={`ops-setting ${setting.locked ? "is-locked" : ""} ${dirty ? "is-dirty" : ""}`}>
      <div className="ops-setting-main">
        <div className="ops-setting-title">
          <strong>{setting.label}</strong>
          <code>{setting.key}</code>
          <span className={`ops-source source-${setting.source}`}>{SOURCE_LABEL[setting.source]}</span>
          {dirty && <span className="ops-dirty-pill">待保存</span>}
        </div>
      </div>
      <div className="ops-setting-control">
        {isIcon ? (
          <div className="ops-icon-control">
            <span className="ops-icon-preview">
              {iconValue ? <img src={iconValue} alt="图标预览" /> : <DefaultBrandMark size={40} />}
            </span>
            <label className="btn btn-secondary ops-btn ops-icon-upload">
              <Upload size={14} />选择图标
              <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden disabled={!setting.editable} onChange={(e) => { chooseIcon(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
            {iconValue && <button type="button" className="ops-text-btn" onClick={() => onChange("")}><RotateCcw size={13} />默认图标</button>}
            {iconError && <span className="ops-icon-error">{iconError}</span>}
          </div>
        ) : isText ? (
          <input className={`text-input ops-text-input ${invalid ? "is-invalid" : ""}`} type="text" maxLength={setting.maxLength} value={String(draft)} disabled={!setting.editable} aria-invalid={invalid} onChange={(e) => onChange(e.target.value)} />
        ) : isBool ? (
          <label className="ops-switch">
            <input type="checkbox" checked={Boolean(draft)} disabled={!setting.editable} onChange={(e) => onChange(e.target.checked)} />
            <span className="ops-switch-track"><i /></span>
            <span>{Boolean(draft) ? "已开启" : "已关闭"}</span>
          </label>
        ) : (
          <label className="ops-number-input">
            <input
              className={`text-input ${invalid ? "is-invalid" : ""}`}
              type="number"
              min={isBytes && setting.min !== undefined ? Number((setting.min / MB).toFixed(4)) : setting.min}
              max={isBytes && setting.max !== undefined ? Number((setting.max / MB).toFixed(4)) : setting.max}
              step={1}
              value={String(draft)}
              disabled={!setting.editable}
              aria-invalid={invalid}
              onChange={(e) => onChange(e.target.value)}
            />
            <span>{isBytes ? "MB" : setting.key === "versions.intervalMs" ? "毫秒" : setting.key === "trash.retentionDays" ? "天" : "条"}</span>
          </label>
        )}
      </div>
    </div>
  );
}

export function SettingsPage({ onAuthLost }: { onAuthLost: () => void }) {
  const toast = useToast();
  const { refresh: refreshBranding } = useBranding();
  const [settings, setSettings] = React.useState<SettingView[]>([]);
  const [drafts, setDrafts] = React.useState<Record<string, Draft>>({});
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState("");

  const syncDrafts = React.useCallback((list: SettingView[]) => {
    setDrafts(Object.fromEntries(list.map((s) => [s.key, draftOf(s)])));
  }, []);

  const load = React.useCallback(
    async (refresh = false) => {
      if (refresh) setRefreshing(true);
      try {
        const data = await api<Overview>("/api/admin/overview");
        setSettings(data.settings);
        syncDrafts(data.settings);
        setError("");
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) onAuthLost();
        else setError(errorMessage(err));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [onAuthLost, syncDrafts],
  );

  React.useEffect(() => {
    void load();
  }, [load]);

  const dirtyKeys = settings.filter((s) => s.editable && !sameAsCurrent(s, drafts[s.key])).map((s) => s.key);
  const invalidKeys = settings.filter((s) => dirtyKeys.includes(s.key) && invalidDraft(s, drafts[s.key])).map((s) => s.key);
  const canSave = dirtyKeys.length > 0 && invalidKeys.length === 0 && !saving;

  function changeDraft(key: string, value: Draft) {
    setDrafts((prev) => ({ ...prev, [key]: value }));
  }

  function undoChanges() {
    syncDrafts(settings);
  }

  function fillDefaults() {
    const next: Record<string, Draft> = { ...drafts };
    for (const setting of settings) {
      if (!setting.editable) continue;
      next[setting.key] =
        typeof setting.defaultValue === "boolean"
          ? setting.defaultValue
          : setting.kind === "bytes"
            ? String(Number(setting.defaultValue) / MB)
            : String(setting.defaultValue);
    }
    setDrafts(next);
    toast.info("已填入各项默认值，点击「保存更改」后生效");
  }

  async function saveChanges() {
    if (!canSave) return;
    setSaving(true);
    let latest: SettingView[] | null = null;
    let savedCount = 0;
    try {
      for (const key of dirtyKeys) {
        const setting = settings.find((s) => s.key === key)!;
        const draft = drafts[key];
        const value =
          setting.kind === "boolean"
            ? Boolean(draft)
            : setting.kind === "text" || setting.kind === "icon"
              ? String(draft)
              : setting.kind === "bytes"
                ? Math.round(Number(draft) * MB)
                : Number(draft);
        const restoreDefault = setting.source === "database" && String(value) === String(setting.defaultValue);
        const data = restoreDefault
          ? await api<{ setting: SettingView; settings: SettingView[] }>(`/api/admin/settings/${encodeURIComponent(key)}`, { method: "DELETE" })
          : await api<{ setting: SettingView; settings: SettingView[] }>(`/api/admin/settings/${encodeURIComponent(key)}`, { method: "PUT", json: { value } });
        latest = data.settings;
        savedCount += 1;
      }
      if (latest) {
        setSettings(latest);
        syncDrafts(latest);
        await refreshBranding();
      }
      toast.success(`已统一保存 ${savedCount} 项设置，均已按各项说明生效`);
    } catch (err) {
      if (latest) {
        setSettings(latest);
        const savedKeys = new Set(dirtyKeys.slice(0, savedCount));
        setDrafts((prev) => Object.fromEntries(settings.map((s) => [s.key, savedKeys.has(s.key) ? draftOf(latest!.find((x) => x.key === s.key)!) : prev[s.key] ?? draftOf(s)])));
      }
      if (err instanceof ApiError && err.status === 401) onAuthLost();
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <div className="ops-loading"><Spinner size={24} /> 正在读取系统设置…</div>;

  const groups = [
    { id: "branding", title: "品牌设置" },
    { id: "storage", title: "上传与存储" },
    { id: "access", title: "访问与注册" },
    { id: "content", title: "内容保留策略" },
    { id: "diagnostics", title: "诊断" },
  ];

  return (
    <div className="ops-page ops-settings-page">
      {error && <div className="ops-inline-error">{error}</div>}
      <div className="ops-settings-top">
        <div>
          <span className="ops-soft-pill"><SlidersHorizontal size={13} /> {settings.filter((s) => s.source === "database").length} 项已自定义</span>
        </div>
        <button type="button" className="btn btn-secondary ops-btn" onClick={() => void load(true)} disabled={refreshing || saving}><RefreshCw size={15} className={refreshing ? "spin" : ""} />刷新</button>
      </div>

      {groups.map((group) => {
        const items = settings.filter((s) => s.group === group.id);
        if (!items.length) return null;
        return (
          <section className="ops-card ops-settings-group" key={group.id}>
            <div className="ops-group-head"><div><h3>{group.title}</h3></div></div>
            {items.map((setting) => (
              <SettingRow
                key={setting.key}
                setting={setting}
                draft={drafts[setting.key] ?? draftOf(setting)}
                dirty={dirtyKeys.includes(setting.key)}
                invalid={invalidKeys.includes(setting.key)}
                onChange={(value) => changeDraft(setting.key, value)}
              />
            ))}
          </section>
        );
      })}

      <footer className="ops-savebar" aria-label="统一保存设置">
        <div className="ops-savebar-status">
          <span className={`ops-savebar-dot ${dirtyKeys.length ? "is-dirty" : "is-clean"}`} />
          <div>
            <strong>{invalidKeys.length ? "部分配置格式不正确" : dirtyKeys.length ? `有 ${dirtyKeys.length} 项更改尚未保存` : "所有配置已保存"}</strong>
          </div>
        </div>
        <div className="ops-savebar-actions">
          <button type="button" className="ops-text-btn" onClick={fillDefaults} disabled={saving || !settings.some((s) => s.editable)} title="把所有可编辑项填为默认值，尚未保存"><RotateCcw size={14} />填入默认值</button>
          <button type="button" className="btn btn-secondary ops-btn" onClick={undoChanges} disabled={!dirtyKeys.length || saving}><Undo2 size={14} />撤销更改</button>
          <button type="button" className="btn btn-primary ops-btn ops-save-all" onClick={() => void saveChanges()} disabled={!canSave}><Save size={14} />{saving ? "正在保存…" : "保存更改"}</button>
        </div>
      </footer>
    </div>
  );
}
