/**
 * Guest identity for public share links.
 *
 * A browser-environment fingerprint (canvas / WebGL / audio-offline render + navigator, screen and
 * locale signals) is combined with a persistent per-browser local id and hashed. The result is a
 * stable, human-friendly visitor label that distinguishes concurrent guests in presence avatars,
 * cursor labels and poll votes. This is a UX identity only — server-side permissions never trust it.
 */
export interface GuestIdentity {
  id: string;
  name: string;
  color: string;
  /** Short, visible code that disambiguates guests with similar theme names/colors. */
  code: string;
  /** Human-readable browser · OS label shown in tooltips and the guest's own banner. */
  device: string;
  /** Short digest of the raw browser-environment fingerprint (for diagnostics/display only). */
  fpCode: string;
}

const LOCAL_KEY = "superdoc-visitor-local-v2";
const GUEST_ADJ = [
  "安静",
  "认真",
  "早起",
  "好奇",
  "温柔",
  "勇敢",
  "慢热",
  "机灵",
  "清爽",
  "踏实",
  "从容",
  "明亮",
  "随和",
  "专注",
  "轻快",
  "沉稳",
];
const GUEST_NOUN = [
  "海风",
  "橘子",
  "松果",
  "纸鹤",
  "月光",
  "云朵",
  "山茶",
  "小溪",
  "青柠",
  "麦穗",
  "星辰",
  "竹影",
  "晚霞",
  "白桦",
  "银杏",
  "溪石",
];
// Slightly larger palette than member colors so concurrent guests rarely collide visually.
const GUEST_COLORS = [
  "#d97757",
  "#4f8f7b",
  "#6b7fd7",
  "#c25d8f",
  "#b08934",
  "#3c8fb5",
  "#8b6fc9",
  "#c9635a",
  "#2f9e8f",
  "#d08a2e",
  "#5677c9",
  "#b3589a",
  "#5f8f3f",
  "#a56a43",
];

function bytesToHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, "0")).join("");
}

function fallbackHash(input: string): string {
  // Four independent 32-bit mixing streams (cyrb53-style) for a non-crypto fallback when SubtleCrypto is unavailable.
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  let h3 = 0x9e3779b9 ^ input.length;
  let h4 = 0x85ebca6b ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
    h3 = Math.imul(h3 ^ ch, 2246822519);
    h4 = Math.imul(h4 ^ ch, 3266489917);
  }
  const mix = (n: number) => {
    n = Math.imul(n ^ (n >>> 16), 2246822507);
    n = Math.imul(n ^ (n >>> 13), 3266489909);
    return (n ^ (n >>> 16)) >>> 0;
  };
  return [mix(h1), mix(h2 ^ h1), mix(h3 ^ h2), mix(h4 ^ h3)].map((n) => n.toString(16).padStart(8, "0")).join("");
}

async function sha256Hex(input: string): Promise<string> {
  try {
    if (globalThis.crypto?.subtle) {
      const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
      return bytesToHex(digest);
    }
  } catch {
    /* fall through to deterministic JS hash */
  }
  return fallbackHash(input);
}

function randomHex(bytes = 16): string {
  try {
    const data = new Uint8Array(bytes);
    globalThis.crypto.getRandomValues(data);
    return Array.from(data, (b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return fallbackHash(`${Date.now()}:${Math.random()}:${Date.now()}`).slice(0, bytes * 2);
  }
}

function getLocalId(): string {
  const valid = (v: string | null): v is string => !!v && /^[a-f0-9]{24,64}$/i.test(v);
  try {
    const existing = window.localStorage.getItem(LOCAL_KEY);
    if (valid(existing)) return existing;
    const created = randomHex(16);
    window.localStorage.setItem(LOCAL_KEY, created);
    return created;
  } catch {
    /* localStorage blocked (privacy mode / sandboxed iframe) — try sessionStorage. */
  }
  try {
    const existing = window.sessionStorage.getItem(LOCAL_KEY);
    if (valid(existing)) return existing;
    const created = randomHex(16);
    window.sessionStorage.setItem(LOCAL_KEY, created);
    return created;
  } catch {
    return "";
  }
}

function canvasFingerprint(): string {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 300;
    canvas.height = 72;
    const ctx = canvas.getContext("2d");
    if (!ctx) return "no-2d-context";
    const bg = ctx.createLinearGradient(0, 0, 300, 72);
    bg.addColorStop(0, "#f60");
    bg.addColorStop(0.5, "#12a594");
    bg.addColorStop(1, "#6b7fd7");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 300, 72);
    ctx.textBaseline = "top";
    ctx.fillStyle = "#102030";
    ctx.font = "15px Arial";
    ctx.fillText("SuperDoc 访客指纹 0123456789", 4, 4);
    ctx.font = "16px 'Times New Roman'";
    ctx.fillStyle = "rgba(255, 255, 255, 0.72)";
    ctx.fillText("Browser fingerprint 指纹 · text metrics", 7, 26);
    const grad = ctx.createRadialGradient(250, 36, 2, 250, 36, 30);
    grad.addColorStop(0, "rgba(255, 0, 180, 0.7)");
    grad.addColorStop(1, "rgba(0, 40, 255, 0.25)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(250, 36, 27, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = "multiply";
    ctx.fillStyle = "rgba(0, 170, 255, 0.65)";
    ctx.beginPath();
    ctx.arc(266, 40, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = "source-over";
    ctx.strokeStyle = "rgba(255, 255, 255, 0.8)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(2, 52);
    ctx.quadraticCurveTo(150, 76, 298, 54);
    ctx.stroke();
    return canvas.toDataURL("image/png");
  } catch {
    return "canvas-error";
  }
}

function webglFingerprint(): string {
  try {
    const canvas = document.createElement("canvas");
    const gl = (canvas.getContext("webgl") || canvas.getContext("experimental-webgl")) as WebGLRenderingContext | null;
    if (!gl) return "no-webgl";
    const debug = gl.getExtension("WEBGL_debug_renderer_info");
    const params: any[] = [];
    const safe = (key: number) => {
      try {
        return gl.getParameter(key);
      } catch {
        return "";
      }
    };
    params.push(
      safe(gl.VERSION),
      safe(gl.SHADING_LANGUAGE_VERSION),
      safe(gl.VENDOR),
      safe(gl.RENDERER),
      debug ? safe(debug.UNMASKED_VENDOR_WEBGL) : "",
      debug ? safe(debug.UNMASKED_RENDERER_WEBGL) : "",
      safe(gl.MAX_TEXTURE_SIZE),
      safe(gl.MAX_RENDERBUFFER_SIZE),
      safe(gl.MAX_VERTEX_ATTRIBS),
      safe(gl.MAX_TEXTURE_IMAGE_UNITS),
      safe(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS),
    );
    for (const v of [safe(gl.MAX_VIEWPORT_DIMS), safe(gl.ALIASED_LINE_WIDTH_RANGE), safe(gl.ALIASED_POINT_SIZE_RANGE)]) {
      if (v && typeof v.length === "number") params.push(`${v[0]}-${v[1]}`);
    }
    try {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {
      /* ignore */
    }
    return params.map((v) => String(v ?? "")).join("|");
  } catch {
    return "webgl-error";
  }
}

async function audioFingerprint(): Promise<string> {
  try {
    const OfflineCtor: any =
      (window as any).OfflineAudioContext || (window as any).webkitOfflineAudioContext || (window as any).OfflineAudioContext;
    if (!OfflineCtor) return "no-offline-audio";
    const ctx = new OfflineCtor(1, 5000, 44100);
    const oscillator = ctx.createOscillator();
    oscillator.type = "triangle";
    oscillator.frequency.value = 10000;
    const compressor = ctx.createDynamicsCompressor();
    oscillator.connect(compressor);
    compressor.connect(ctx.destination);
    oscillator.start(0);
    const rendered = await Promise.race([
      ctx.startRendering() as Promise<AudioBuffer>,
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 450)),
    ]);
    if (!rendered) return "audio-timeout";
    const samples = rendered.getChannelData(0);
    let sum = 0;
    for (let i = 4500; i < 5000 && i < samples.length; i++) sum += Math.abs(samples[i]);
    return sum.toFixed(8);
  } catch {
    return "audio-error";
  }
}

function describeEnvironment(ua: string): string {
  const nav = navigator as any;
  let browser = "浏览器";
  if (/Edg\//.test(ua)) browser = "Edge";
  else if (/OPR\//.test(ua)) browser = "Opera";
  else if (/Firefox\//.test(ua)) browser = "Firefox";
  else if (/Chrome\//.test(ua)) browser = "Chrome";
  else if (/Safari\//.test(ua)) browser = "Safari";
  let os = "其他系统";
  const platform = String(nav.userAgentData?.platform || nav.platform || "");
  if (/Windows|Win32|Win64/i.test(ua) || /Win/i.test(platform)) os = "Windows";
  else if (/Android/i.test(ua)) os = "Android";
  else if (/iPhone|iPad|iPod/i.test(ua)) os = "iOS";
  else if (/Mac OS X|MacIntel|Macintosh/i.test(ua) || /Mac/i.test(platform)) os = "macOS";
  else if (/CrOS/i.test(ua)) os = "ChromeOS";
  else if (/Linux/i.test(ua) || /Linux/i.test(platform)) os = "Linux";
  const touch = Number(nav.maxTouchPoints || 0) > 1;
  const mobile = /Android.*Mobile|iPhone|iPod|Windows Phone/i.test(ua) || (touch && /iPad|Macintosh/.test(ua));
  return `${browser} · ${os}${mobile ? " · 移动端" : ""}`;
}

function parseIntSafe(hex: string): number {
  const n = parseInt(hex, 16);
  return Number.isFinite(n) ? n >>> 0 : 0;
}

function makeIdentity(fullHash: string, fpHash: string, device: string): GuestIdentity {
  const a = parseIntSafe(fullHash.slice(0, 8));
  const b = parseIntSafe(fullHash.slice(8, 16));
  const c = parseIntSafe(fullHash.slice(16, 24));
  const code = fullHash.slice(0, 4).toUpperCase();
  const id = `fp-${fullHash.slice(0, 40)}`;
  const name = `访客·${GUEST_ADJ[a % GUEST_ADJ.length]}${GUEST_NOUN[b % GUEST_NOUN.length]}·${code}`;
  const color = GUEST_COLORS[c % GUEST_COLORS.length];
  return { id, name, color, code, device, fpCode: fpHash.slice(0, 4).toUpperCase() };
}

export function fallbackGuestIdentity(): GuestIdentity {
  const localId = getLocalId();
  const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
  const base = `${ua}|${localId || "no-local"}`;
  const fullHash = fallbackHash(base);
  const fpHash = fallbackHash(ua);
  return makeIdentity(fullHash, fpHash, describeEnvironment(ua));
}

export async function createGuestIdentity(): Promise<GuestIdentity> {
  try {
    const nav = navigator as any;
    const ua = nav.userAgent || "";
    const intl = Intl.DateTimeFormat().resolvedOptions();
    const c = document.createElement("canvas");
    c.width = 220;
    c.height = 40;
    const cx = c.getContext("2d");
    let fontMetrics = "";
    if (cx) {
      cx.font = "16px Arial";
      const m = cx.measureText("SuperDoc 指纹 MmWi 12345");
      fontMetrics = `${m.width.toFixed(2)}:${m.actualBoundingBoxAscent?.toFixed?.(2) || ""}:${m.actualBoundingBoxDescent?.toFixed?.(2) || ""}`;
    }
    const mq = (query: string): boolean => {
      try {
        return typeof window.matchMedia === "function" && window.matchMedia(query).matches;
      } catch {
        return false;
      }
    };
    const audio = await audioFingerprint();
    const signals = {
      v: 2,
      ua,
      platform: nav.platform || "",
      vendor: nav.vendor || "",
      languages: Array.isArray(nav.languages) ? nav.languages.join(",") : nav.language || "",
      locale: intl.locale || "",
      calendar: intl.calendar || "",
      numberingSystem: intl.numberingSystem || "",
      timezone: intl.timeZone || "",
      offsetJan: new Date(2020, 0, 1).getTimezoneOffset(),
      offsetJul: new Date(2020, 6, 1).getTimezoneOffset(),
      hardwareConcurrency: nav.hardwareConcurrency ?? 0,
      deviceMemory: nav.deviceMemory ?? 0,
      maxTouchPoints: nav.maxTouchPoints ?? 0,
      touch: "ontouchstart" in window,
      screen: [screen.width, screen.height, screen.availWidth, screen.availHeight, screen.colorDepth, screen.pixelDepth].join("x"),
      dpr: Math.round((window.devicePixelRatio || 1) * 100) / 100,
      colorGamut: mq("(color-gamut: p3)") ? "p3" : mq("(color-gamut: srgb)") ? "srgb" : "none",
      prefersContrast: mq("(prefers-contrast: more)") ? "more" : "less",
      reducedMotion: mq("(prefers-reduced-motion: reduce)") ? "reduce" : "no-preference",
      fontMetrics,
      canvas: canvasFingerprint(),
      webgl: webglFingerprint(),
      audio,
    };
    const payload = JSON.stringify(signals);
    const fpHash = await sha256Hex(payload);
    const localId = getLocalId();
    const fullHash = await sha256Hex(localId ? `${fpHash}:${localId}` : `fp-only:${fpHash}`);
    return makeIdentity(fullHash, fpHash, describeEnvironment(ua));
  } catch {
    return fallbackGuestIdentity();
  }
}
