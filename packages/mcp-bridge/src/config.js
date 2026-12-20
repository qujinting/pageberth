import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
export const VERSION = pkg.version;
export const CLIENT_ID = "superdoc-mcp-bridge";
export const SCOPES = "docs.read docs.create";

export const HELP = `SuperDoc MCP 本地桥接器 ${VERSION}

用法:
  superdoc-mcp --url <SuperDoc 实例地址>
  （仓库内未安装时：node packages/mcp-bridge/bin/superdoc-mcp.js --url <SuperDoc 实例地址>）

选项:
  --url <url>       自部署 SuperDoc 的访问地址，例如 https://docs.example.com
                    如果末尾已经是 /mcp 也可以直接传入完整 MCP 端点
  --no-browser      不自动打开浏览器，只在 stderr 显示授权链接（适合 SSH）
  --logout          清除本机为该实例保存的授权
  -h, --help        显示帮助
  -v, --version     显示版本

环境变量:
  SUPERDOC_URL                --url 的替代写法
  SUPERDOC_TOKEN              高级/CI：直接使用已有的 Bearer 访问令牌，跳过浏览器登录
  SUPERDOC_MCP_CONFIG_DIR     覆盖本机凭据目录（默认位于用户配置目录下的 superdoc-mcp）
  SUPERDOC_MCP_NO_BROWSER=1   等同于 --no-browser

stdout 专用于 MCP stdio 协议；诊断和授权提示全部写入 stderr。
`;

export function parseArgs(argv) {
  const out = {
    url: process.env.SUPERDOC_URL || "",
    noBrowser: process.env.SUPERDOC_MCP_NO_BROWSER === "1" || process.env.SUPERDOC_MCP_NO_BROWSER === "true",
    logout: false,
    help: false,
    version: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg === "--version" || arg === "-v") out.version = true;
    else if (arg === "--logout") out.logout = true;
    else if (arg === "--no-browser") out.noBrowser = true;
    else if (arg === "--url") {
      const next = argv[i + 1];
      if (!next) throw new Error("--url 后面需要 SuperDoc 实例地址");
      out.url = next;
      i += 1;
    } else if (arg.startsWith("--url=")) out.url = arg.slice("--url=".length);
    else throw new Error(`未知参数 ${arg}；使用 --help 查看用法`);
  }
  return out;
}

/**
 * Normalize the instance root supplied by the user. `--url` is the SuperDoc instance address,
 * not the npm package and not a hosted vendor default. The MCP endpoint is always derived from
 * this self-hosted instance.
 */
export function normalizeInstance(input) {
  if (!input || !String(input).trim()) throw new Error("缺少 --url：请填写你的 SuperDoc 实例地址，例如 https://docs.example.com");
  let url;
  try {
    url = new URL(String(input).trim());
  } catch {
    throw new Error(`无效的实例地址：${input}`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("实例地址必须使用 http:// 或 https://");
  if (url.username || url.password) throw new Error("请不要在实例地址中嵌入账号、密码或令牌");
  if (url.search || url.hash) throw new Error("实例地址不应包含查询参数或片段");
  let pathname = url.pathname.replace(/\/+$/, "");
  if (pathname.endsWith("/mcp")) pathname = pathname.slice(0, -4);
  const base = `${url.origin}${pathname}`;
  return {
    baseUrl: base.replace(/\/+$/, ""),
    mcpUrl: `${base.replace(/\/+$/, "")}/mcp`,
    loopback: url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]",
  };
}

export function configDir() {
  if (process.env.SUPERDOC_MCP_CONFIG_DIR) return path.resolve(process.env.SUPERDOC_MCP_CONFIG_DIR);
  if (process.platform === "win32") {
    const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
    return path.join(appData, "superdoc-mcp");
  }
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Application Support", "superdoc-mcp");
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "superdoc-mcp");
}

export function credentialsPath() {
  return path.join(configDir(), "credentials.json");
}

export function loadStore() {
  try {
    const parsed = JSON.parse(fs.readFileSync(credentialsPath(), "utf8"));
    if (parsed && parsed.version === 1 && parsed.instances && typeof parsed.instances === "object") return parsed;
  } catch {
    /* missing or unreadable store behaves as empty; next login rewrites it */
  }
  return { version: 1, instances: {} };
}

export function saveStore(store) {
  const dir = configDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const target = credentialsPath();
  const tmp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, target);
  try {
    fs.chmodSync(target, 0o600);
  } catch {
    /* best effort on platforms without POSIX modes */
  }
}

export function getCredential(mcpUrl) {
  return loadStore().instances[mcpUrl] || null;
}

export function setCredential(mcpUrl, credential) {
  const store = loadStore();
  store.instances[mcpUrl] = credential;
  saveStore(store);
}

export function deleteCredential(mcpUrl) {
  const store = loadStore();
  if (!(mcpUrl in store.instances)) return false;
  delete store.instances[mcpUrl];
  saveStore(store);
  return true;
}
