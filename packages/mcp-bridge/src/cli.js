import { HELP, VERSION, deleteCredential, normalizeInstance, parseArgs } from "./config.js";
import { AuthManager } from "./auth.js";
import { runProxy } from "./proxy.js";

export async function main(argv) {
  const args = parseArgs(argv);
  if (args.help) {
    process.stdout.write(HELP);
    return;
  }
  if (args.version) {
    process.stdout.write(`${VERSION}\n`);
    return;
  }
  const instance = normalizeInstance(args.url);
  if (args.logout) {
    const removed = deleteCredential(instance.mcpUrl);
    process.stderr.write(removed ? `已清除 ${instance.baseUrl} 的本机授权。\n` : `本机没有保存 ${instance.baseUrl} 的授权。\n`);
    return;
  }
  if (!instance.loopback && instance.baseUrl.startsWith("http://")) {
    process.stderr.write("提示：当前使用明文 HTTP 连接非本机地址，生产部署建议为 SuperDoc 配置 HTTPS。\n");
  }
  const auth = new AuthManager(instance, { noBrowser: args.noBrowser });
  // Complete login/refresh before connecting. stdout stays reserved for MCP stdio frames.
  await auth.getToken();
  await runProxy(instance, auth.authProvider());
}
