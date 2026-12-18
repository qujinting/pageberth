import * as React from "react";

const PALETTE = ["#d97757", "#4f8f7b", "#6b7fd7", "#c25d8f", "#b08934", "#3c8fb5", "#8b6fc9", "#c9635a"];

export function colorFor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

export function initialOf(name: string): string {
  const t = name.trim();
  if (!t) return "?";
  // Guest labels look like「访客·安静海风·7C2A」; show the first theme character in the avatar
  // so different guests do not all collapse to the same「访」glyph.
  const guest = /^访客[·\s]+([\s\S]+)$/.exec(t);
  const source = guest ? guest[1] : t;
  return Array.from(source)[0].toUpperCase();
}

export function formatRelative(ts: number, now = Date.now()): string {
  const diff = Math.max(0, now - ts);
  if (diff < 45_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.max(1, Math.floor(diff / 60_000))} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  if (diff < 172_800_000) return "昨天";
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`;
  const d = new Date(ts);
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return sameYear ? `${d.getMonth() + 1} 月 ${d.getDate()} 日` : `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

/** Re-rendering clock for live relative timestamps ("刚刚 / N 分钟前 / N 小时前"). */
export function useNow(intervalMs = 15_000): number {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const tick = () => setNow(Date.now());
    const id = window.setInterval(tick, intervalMs);
    const onVisible = () => {
      if (!document.hidden) tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", tick);
    };
  }, [intervalMs]);
  return now;
}

export const ROLE_LABEL: Record<string, string> = {
  owner: "管理员",
  editor: "编辑者",
  viewer: "只读成员",
  edit: "可编辑",
  view: "仅查看",
};

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to legacy path */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function useDarkTheme(): [boolean, (v: boolean) => void] {
  // tiny external store around <html data-theme> so every component stays in sync.
  const read = () => {
    const saved = localStorage.getItem("superdoc-theme");
    if (saved === "dark") return true;
    if (saved === "light") return false;
    return false; // default: warm paper light theme
  };
  const [dark, setDarkState] = React.useState<boolean>(read);
  React.useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    localStorage.setItem("superdoc-theme", dark ? "dark" : "light");
    window.dispatchEvent(new CustomEvent("superdoc-theme", { detail: dark }));
  }, [dark]);
  React.useEffect(() => {
    const onChange = (e: Event) => setDarkState(Boolean((e as CustomEvent).detail));
    window.addEventListener("superdoc-theme", onChange);
    return () => window.removeEventListener("superdoc-theme", onChange);
  }, []);
  return [dark, setDarkState];
}
