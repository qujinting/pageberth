// Shared front-end cooldown for manual snapshots. Both the page-level Ctrl/Cmd+S shortcut and
// the history panel's "保存当前快照" button go through this so switching entry points cannot
// bypass the throttle or trip the server-side guard.
export const MANUAL_SAVE_COOLDOWN_MS = 3000;

const lastAttemptByPage = new Map<string, number>();

export function manualSaveCooldownRemaining(pageId: string, now = Date.now()): number {
  const last = lastAttemptByPage.get(pageId) ?? 0;
  if (!last) return 0;
  return Math.max(0, last + MANUAL_SAVE_COOLDOWN_MS - now);
}

export function noteManualSaveAttempt(pageId: string, now = Date.now()): void {
  if (lastAttemptByPage.size > 500) lastAttemptByPage.clear();
  lastAttemptByPage.set(pageId, now);
}
