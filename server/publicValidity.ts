import type { PageRow, UserRow } from "./db";

export const PUBLIC_EXPIRED_CODE = "PUBLIC_EXPIRED";
export const PUBLIC_EXPIRED_MESSAGE = "公开链接已到期，仅文档所有者可以继续访问";

/** Whether the page's public-reading window has elapsed. NULL means no expiry. */
export function isPublicExpired(page: Pick<PageRow, "public_expires_at">, at: number = Date.now()): boolean {
  const expiresAt = page.public_expires_at;
  return typeof expiresAt === "number" && expiresAt > 0 && expiresAt <= at;
}

/**
 * Private document access is strictly personal: only the page owner may read or edit it.
 * The system administrator role never grants access to another user's document.
 * This intentionally covers deleted trashed rows as well (the owner may still see/restore them).
 */
export function canAccessPage(
  user: Pick<UserRow, "id">,
  page: Pick<PageRow, "owner_id" | "moderation_status">,
): boolean {
  return page.owner_id === user.id && page.moderation_status === "active";
}

/** Whether a page is visible on its public share path (active moderation + unexpired share). */
export function canReadPublicPage(page: Pick<PageRow, "moderation_status" | "public_expires_at">, at: number = Date.now()): boolean {
  return page.moderation_status === "active" && !isPublicExpired(page, at);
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
