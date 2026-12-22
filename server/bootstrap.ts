import { config } from "./config";
import { db, now } from "./db";
import { hashPassword, randomId } from "./security";
import { getRuntimeSettings, writeAdminAudit } from "./settings";

/**
 * Optional one-shot administrator bootstrap for unattended deployments.
 * Only runs while the users table is empty; once an account exists the
 * environment variables are ignored (and the password is never persisted or logged).
 */
export function bootstrapAdminIfConfigured(): boolean {
  const { email, password, name } = config.bootstrapAdmin;
  if (!email || !password) return false;
  const existing = (db.prepare("SELECT COUNT(*) AS c FROM users").get() as { c: number }).c;
  if (existing > 0) {
    console.log("bootstrap admin: skipped because an account already exists (BOOTSTRAP_ADMIN_* is ignored)");
    return false;
  }
  const id = randomId();
  const pageId = randomId();
  const t = now();
  const created = db.transaction(() => {
    const again = (db.prepare("SELECT COUNT(*) AS c FROM users").get() as { c: number }).c;
    if (again > 0) return false;
    db.prepare("INSERT INTO users (id, email, name, password_hash, role, created_at, updated_at) VALUES (?, ?, ?, ?, 'admin', ?, ?)").run(
      id,
      email,
      name,
      hashPassword(password),
      t,
      t,
    );
    db.prepare("INSERT INTO pages (id, title, position, owner_id, created_at, updated_at) VALUES (?, ?, 0, ?, ?, ?)").run(
      pageId,
      `欢迎使用${getRuntimeSettings().brandNameZh}`,
      id,
      t,
      t,
    );
    return true;
  })();
  if (!created) return false;
  writeAdminAudit({ id, email }, "bootstrap.admin", "users", "根据 BOOTSTRAP_ADMIN_* 创建初始管理员");
  console.log(`bootstrap admin: created initial administrator ${email}`);
  return true;
}
