import type { PageRow, UserRow } from "./db";

export const PUBLIC_EXPIRED_CODE = "PUBLIC_EXPIRED";
export const PUBLIC_EXPIRED_MESSAGE = "公开有效期已结束，该文档仅文档管理员可以查看";

/** Whether the page's public validity has elapsed. NULL means no expiry. */
export function isPublicExpired(page: Pick<PageRow, "public_expires_at">, at: number = Date.now()): boolean {
  const expiresAt = page.public_expires_at;
  return typeof expiresAt === "number" && expiresAt > 0 && expiresAt <= at;
}

/**
 * The document administrator is the member who created the page (pages.created_by). It is NOT the
 * workspace/system owner role: a system owner has no implicit right to another member's page,
 * especially after that page's public validity has ended.
 */
export function isDocumentAdmin(user: Pick<UserRow, "id">, page: Pick<PageRow, "created_by">): boolean {
  return typeof page.created_by === "string" && page.created_by === user.id;
}

/** After public expiry only the document administrator keeps access. */
export function canAccessPage(
  user: Pick<UserRow, "id">,
  page: Pick<PageRow, "public_expires_at" | "created_by">,
  at: number = Date.now(),
): boolean {
  return isDocumentAdmin(user, page) || !isPublicExpired(page, at);
}

/**
 * Hocuspocus sends `error.reason` (not `error.message`) in its permission-denied frame, so tagged
 * errors let clients distinguish expiry from revoked links / expired login sessions.
 */
export function publicExpiredCollabError(): Error & { reason: string } {
  const error = new Error(PUBLIC_EXPIRED_MESSAGE) as Error & { reason: string };
  error.reason = PUBLIC_EXPIRED_CODE;
  return error;
}
