import * as React from "react";
import {
  CheckCircle2,
  CircleDashed,
  LockKeyhole,
  MailCheck,
  Power,
  RefreshCw,
  Save,
  Send,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { ApiError, api, errorMessage } from "../api";
import { Spinner } from "../components/ui";
import { useToast } from "../toast";
import { formatTime, type RegistrationAdminView, type SmtpAdminView } from "./types";

interface SmtpFormState {
  host: string;
  port: string;
  secure: boolean;
  username: string;
  password: string;
  fromAddress: string;
  fromName: string;
}

function formFromView(smtp: SmtpAdminView): SmtpFormState {
  return {
    host: smtp.host,
    port: String(smtp.port || 587),
    secure: smtp.secure,
    username: smtp.username,
    password: "",
    fromAddress: smtp.fromAddress,
    fromName: smtp.fromName,
  };
}

export function RegistrationPage({ onAuthLost, defaultTestTo = "" }: { onAuthLost: () => void; defaultTestTo?: string }) {
  const toast = useToast();
  const [view, setView] = React.useState<RegistrationAdminView | null>(null);
  const [form, setForm] = React.useState<SmtpFormState>({
    host: "",
    port: "587",
    secure: false,
    username: "",
    password: "",
    fromAddress: "",
    fromName: "",
  });
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [error, setError] = React.useState("");
  const [toggling, setToggling] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [testing, setTesting] = React.useState(false);
  const [testTo, setTestTo] = React.useState(defaultTestTo);

  const load = React.useCallback(
    async (refresh = false) => {
      if (refresh) setRefreshing(true);
      try {
        const data = await api<RegistrationAdminView>("/api/admin/registration");
        setView(data);
        setForm(formFromView(data.smtp));
        setTestTo((prev) => (prev.trim() ? prev : defaultTestTo || data.smtp.fromAddress || ""));
        setError("");
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) onAuthLost();
        else setError(errorMessage(err));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [defaultTestTo, onAuthLost],
  );

  React.useEffect(() => {
    void load();
  }, [load]);

  function patchForm<K extends keyof SmtpFormState>(key: K, value: SmtpFormState[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  async function refreshView() {
    const data = await api<RegistrationAdminView>("/api/admin/registration");
    setView(data);
    return data;
  }

  async function toggleRegistration() {
    if (!view || toggling || !view.registration.setting.editable) return;
    const next = !view.registration.enabled;
    setToggling(true);
    setError("");
    try {
      await api<{ setting: unknown }>("/api/admin/settings/registration.enabled", { method: "PUT", json: { value: next } });
      const data = await refreshView();
      toast.success(
        next
          ? data.registration.available
            ? "公开注册已开启，验证码清理任务已启动"
            : "公开注册开关已开启，但还需配置可用的 SMTP 后才会生效"
          : "公开注册已关闭，SMTP 连接池与验证码清理任务已停止，未使用验证码已失效",
      );
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) onAuthLost();
      toast.error(errorMessage(err));
    } finally {
      setToggling(false);
    }
  }

  async function saveSmtp(e: React.FormEvent) {
    e.preventDefault();
    if (!view || view.smtp.lockedByEnv || saving) return;
    const port = Number(form.port);
    if (!form.host.trim()) return toast.error("请填写 SMTP 主机");
    if (!Number.isInteger(port) || port < 1 || port > 65535) return toast.error("SMTP 端口需为 1–65535 的整数");
    if (!form.fromAddress.trim()) return toast.error("请填写发件人邮箱");
    if (form.username.trim() && !form.password && !view.smtp.hasPassword) return toast.error("请填写 SMTP 密码或授权码");
    setSaving(true);
    setError("");
    try {
      const data = await api<RegistrationAdminView>("/api/admin/registration/smtp", {
        method: "PUT",
        json: { ...form, port },
      });
      setView(data);
      setForm(formFromView(data.smtp));
      setTestTo((prev) => (prev.trim() ? prev : defaultTestTo || data.smtp.fromAddress || ""));
      toast.success("SMTP 配置已加密保存，请发送测试邮件确认可用");
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) onAuthLost();
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function sendTest(e: React.FormEvent) {
    e.preventDefault();
    if (!view || testing) return;
    const to = testTo.trim();
    if (!to) return toast.error("请输入接收测试邮件的邮箱");
    setTesting(true);
    setError("");
    try {
      const data = await api<RegistrationAdminView>("/api/admin/registration/smtp/test", {
        method: "POST",
        json: { to },
      });
      setView(data);
      toast.success(`测试邮件已发送至 ${to}，请查收`);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) onAuthLost();
      toast.error(errorMessage(err));
      try {
        const data = await refreshView();
        setView(data);
        setForm((prev) => ({ ...formFromView(data.smtp), password: prev.password }));
      } catch {
        /* keep the original toast */
      }
    } finally {
      setTesting(false);
    }
  }

  if (loading) return <div className="ops-loading"><Spinner size={24} /> 正在读取注册与邮件配置…</div>;
  if (!view) {
    return (
      <div className="ops-error-box">
        {error || "暂时无法读取注册配置"}
        <button type="button" className="btn btn-secondary" onClick={() => void load()}>重试</button>
      </div>
    );
  }

  const reg = view.registration;
  const smtp = view.smtp;
  const locked = smtp.lockedByEnv;
  const statusTitle = reg.available
    ? "对外注册已开放"
    : !reg.adminInitialized
      ? "等待初始化管理员"
      : !reg.enabled
        ? "公开注册已关闭"
        : !reg.smtpConfigured
          ? "等待配置 SMTP"
          : "对外注册暂不可用";
  const statusHint = reg.available
    ? "访客可凭邮箱验证码注册普通账号；验证码 10 分钟内有效、仅可使用一次，连续 5 次错误后失效。"
    : !reg.adminInitialized
      ? "完成管理员初始化后才能开放对外注册。"
      : !reg.enabled
        ? "注册入口与验证码接口均已停止；SMTP 连接池已释放，验证码清理任务已关闭，未使用的验证码已失效。"
        : !reg.smtpConfigured
          ? "公开注册开关已打开，但 SMTP 尚未配置或凭据不可读；保存可用配置后立即生效。"
          : "当前状态不可用，请检查管理员与 SMTP 配置。";
  const canTest = smtp.source !== "none" && !smtp.credentialError;

  return (
    <div className="ops-page ops-registration-page">
      {error && <div className="ops-inline-error">{error}</div>}

      <section className={`ops-reg-hero ${reg.available ? "is-on" : "is-off"}`}>
        <div className="ops-reg-hero-main">
          <span className="ops-reg-hero-icon"><MailCheck size={23} /></span>
          <div>
            <span className="ops-reg-caption">公开注册服务</span>
            <strong>{statusTitle}</strong>
            <p>{statusHint}</p>
          </div>
        </div>
        <div className="ops-reg-hero-side">
          <div className="ops-reg-pills">
            <span className={`ops-reg-pill ${reg.available ? "is-on" : "is-off"}`}><Power size={12} />对外注册 {reg.available ? "开放" : "未开放"}</span>
            <span className={`ops-reg-pill ${reg.smtpConfigured ? "is-ok" : "is-muted"}`}><ShieldCheck size={12} />SMTP {reg.smtpConfigured ? "已配置" : "未配置"}</span>
            <span className={`ops-reg-pill ${view.service.cleanupTimerActive ? "is-ok" : "is-muted"}`}><CircleDashed size={12} />清理任务 {view.service.cleanupTimerActive ? "运行中" : "已停止"}</span>
            <span className={`ops-reg-pill ${view.service.transportOpen ? "is-ok" : "is-muted"}`}><CircleDashed size={12} />SMTP 连接池 {view.service.transportOpen ? "已建立" : "未占用"}</span>
          </div>
          <button type="button" className="btn btn-secondary ops-btn" onClick={() => void load(true)} disabled={refreshing || saving || testing}>
            <RefreshCw size={14} className={refreshing ? "spin" : ""} />刷新
          </button>
        </div>
      </section>

      <section className={`ops-card ops-reg-switch-card ${reg.enabled ? "is-on" : ""}`}>
        <div className="ops-reg-switch-copy">
          <span className="ops-reg-card-icon"><Power size={19} /></span>
          <div>
            <div className="ops-reg-switch-title">
              <h3>公开注册开关</h3>
              <span className={`ops-source source-${reg.setting.source}`}>
                {reg.setting.source === "env" ? "环境变量锁定" : reg.setting.source === "database" ? "后台已自定义" : "默认关闭"}
              </span>
            </div>
            <p>
              {reg.setting.editable
                ? "开启后接受邮箱验证码注册；关闭后立即停止注册与验证码服务、释放 SMTP 连接池、停止验证码清理任务，并使未使用的验证码失效。"
                : `该项由环境变量 ${reg.setting.lockedBy || "REGISTRATION_ENABLED"} 锁定；修改部署环境变量并重启服务后生效。`}
            </p>
          </div>
        </div>
        <label className="ops-switch ops-reg-master-switch">
          <input
            type="checkbox"
            checked={reg.enabled}
            disabled={toggling || !reg.setting.editable}
            onChange={() => void toggleRegistration()}
          />
          <span className="ops-switch-track"><i /></span>
          <span>{toggling ? "正在切换…" : reg.enabled ? "已开启" : "已关闭"}</span>
        </label>
      </section>

      <section className="ops-card ops-reg-smtp-card">
        <div className="ops-card-head">
          <div>
            <h3>SMTP 邮件服务</h3>
            <p>用于发送注册验证码。密码使用 APP_SECRET 派生密钥进行 AES-256-GCM 加密保存，接口与页面只返回掩码状态，绝不回显明文。</p>
          </div>
          <span className="ops-soft-pill">{locked ? "环境变量锁定" : smtp.source === "database" ? "后台加密配置" : "尚未配置"}</span>
        </div>

        {locked && (
          <div className="ops-storage-lock">
            <LockKeyhole size={16} />
            <span>当前 SMTP 配置由部署环境变量 <code>SMTP_*</code> 提供并锁定；移除这些变量并重启后可在后台修改。公开注册开关仍可在此处独立控制。</span>
          </div>
        )}
        {smtp.credentialError && <div className="ops-inline-error ops-reg-credential-error">{smtp.credentialError}</div>}

        <form className="ops-reg-form" onSubmit={(e) => void saveSmtp(e)} noValidate>
          <div className="ops-storage-fields">
            <label>
              <span>SMTP 主机</span>
              <input
                className="text-input"
                value={form.host}
                disabled={locked || saving}
                maxLength={255}
                placeholder="smtp.example.com"
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => patchForm("host", e.target.value)}
              />
            </label>
            <label>
              <span>端口</span>
              <input
                className="text-input"
                type="number"
                min={1}
                max={65535}
                value={form.port}
                disabled={locked || saving}
                placeholder="587"
                onChange={(e) => patchForm("port", e.target.value)}
              />
            </label>
            <label>
              <span>用户名（可选）</span>
              <input
                className="text-input"
                value={form.username}
                disabled={locked || saving}
                maxLength={255}
                placeholder="SMTP 用户名或完整邮箱"
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => patchForm("username", e.target.value)}
              />
            </label>
            <label>
              <span>密码 / 授权码</span>
              <input
                className="text-input"
                type="password"
                value={form.password}
                disabled={locked || saving}
                maxLength={1024}
                placeholder={locked ? "由环境变量 SMTP_PASS 提供" : smtp.hasPassword ? "已加密保存，留空则保持不变" : "SMTP 密码或授权码"}
                autoComplete="new-password"
                spellCheck={false}
                onChange={(e) => patchForm("password", e.target.value)}
              />
            </label>
            <label>
              <span>发件人邮箱</span>
              <input
                className="text-input"
                type="email"
                value={form.fromAddress}
                disabled={locked || saving}
                maxLength={160}
                placeholder="no-reply@example.com"
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => patchForm("fromAddress", e.target.value)}
              />
            </label>
            <label>
              <span>发件人显示名称（可选）</span>
              <input
                className="text-input"
                value={form.fromName}
                disabled={locked || saving}
                maxLength={60}
                placeholder="默认使用站点中文名称"
                autoComplete="off"
                onChange={(e) => patchForm("fromName", e.target.value)}
              />
            </label>
            <label className="ops-reg-check-field">
              <span className="ops-reg-check">
                <input
                  type="checkbox"
                  checked={form.secure}
                  disabled={locked || saving}
                  onChange={(e) => patchForm("secure", e.target.checked)}
                />
                使用 SSL/TLS 直连
              </span>
              <small>常用：465 端口开启；587 端口关闭并自动协商 STARTTLS。</small>
            </label>
          </div>
          <div className="ops-storage-form-foot">
            <span><ShieldCheck size={14} />关闭公开注册开关后，服务端会立即关闭并清空可复用的 SMTP 连接池，不保留空闲连接。</span>
            <div>
              <button type="submit" className="btn btn-primary ops-btn" disabled={locked || saving}>
                {saving ? "正在保存…" : <><Save size={14} />保存 SMTP 配置</>}
              </button>
            </div>
          </div>
        </form>

        <div className="ops-reg-test">
          <div className="ops-reg-test-copy">
            <MailCheck size={18} />
            <div>
              <strong>发送测试邮件</strong>
              <span>使用当前生效的 SMTP 配置发送一封测试邮件；临时连接发送完毕后立即关闭。</span>
            </div>
          </div>
          <form className="ops-reg-test-form" onSubmit={(e) => void sendTest(e)} noValidate>
            <input
              className="text-input"
              type="email"
              value={testTo}
              maxLength={160}
              placeholder="接收测试邮件的邮箱"
              aria-label="测试收件邮箱"
              onChange={(e) => setTestTo(e.target.value)}
            />
            <button type="submit" className="btn btn-secondary ops-btn" disabled={!canTest || testing || saving}>
              {testing ? "正在发送…" : <><Send size={14} />发送测试</>}
            </button>
          </form>
          {!canTest && smtp.source === "none" && <p className="ops-reg-test-hint">保存 SMTP 配置后即可发送测试邮件。</p>}
          {smtp.lastTestAt !== null && (
            <div className={`ops-reg-test-result ${smtp.lastTestOk ? "is-ok" : "is-failed"}`}>
              {smtp.lastTestOk ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
              <span>
                上次测试：{smtp.lastTestOk ? "发送成功" : "发送失败"} · {formatTime(smtp.lastTestAt)}
                {!smtp.lastTestOk && smtp.lastTestError ? ` · ${smtp.lastTestError}` : ""}
              </span>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
