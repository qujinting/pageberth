# superdoc-selfhost-mcp

SuperDoc 的本地 stdio MCP 桥接器。它把 DSH、Claude Code、Cursor、Codex 等只能启动本地进程的宿主，连接到**你自己部署的 SuperDoc 实例**。

> 当前包名 `superdoc-selfhost-mcp`、可执行名 `superdoc-mcp` 与版本 `0.1.0` 是仓库内暂定标识，尚未发布到 npm，正式发布前可随产品改名。源码位于 `packages/mcp-bridge`。
>
> **不要安装 npm 上的 `@superdoc/mcp`**：那是另一个处理 `.docx` 文件的同名项目，和本仓库的 SuperDoc 自托管文档服务无关。这个名字在本次实测时已经在公共 registry 上存在，因此本项目没有使用它。

## 它做什么

```text
宿主 ──stdio MCP──▶ superdoc-mcp（本机进程）──HTTPS + OAuth──▶ 你的 SuperDoc /mcp
```

- 它本身不存文档、不做检索，也没有默认指向某个云服务。
- `--url` 指定客户自己的 SuperDoc 访问地址；实例地址决定数据和授权归属。
- 首次运行自动打开该实例的浏览器授权页，只需点一次“允许”，无需复制令牌。
- 访问令牌过期时自动用刷新令牌续期；刷新令牌轮换并保存在本机用户配置目录。
- 工具名、描述、输入 schema 与写作规范都来自远端 SuperDoc 实例。

## 使用

需要 Node.js 20 或更高版本。

当前尚未发布到 npm，在仓库内可以直接运行源码（依赖已安装在仓库根目录）：

```bash
node packages/mcp-bridge/bin/superdoc-mcp.js --url http://127.0.0.1:3100
```

打包后在另一台机器验证（先确认包名仍未被占用；当前暂定名在 npm 上未登记）：

```bash
cd packages/mcp-bridge
npm pack
npx -y ./superdoc-selfhost-mcp-0.1.0.tgz --url https://docs.example.com
```

在 DSH 的“添加 MCP 服务器 → 本地命令”中填写：

```text
名称：superdoc
启动命令：superdoc-mcp
参数：--url  https://docs.example.com
```

正式发布后也可以把启动命令设为 `npx -y superdoc-selfhost-mcp`；在本机源码验收时则使用 `node` 加 `packages/mcp-bridge/bin/superdoc-mcp.js` 的绝对路径。

首次使用会打开浏览器：若尚未登录先登录 SuperDoc；随后看到授权页，确认允许“读取可读文档、搜索与写作规范”和“创建新的原生页面”。授权完成后浏览器提示成功，终端对应的 MCP 工具即可使用。

### 选项

| 选项 | 说明 |
|---|---|
| `--url <url>` | 必填。SuperDoc 实例地址；也可传完整 `https://…/mcp` 形式。`SUPERDOC_URL` 可替代 |
| `--no-browser` | 不自动打开浏览器，只把授权链接输出到 stderr（SSH/无桌面环境） |
| `--logout` | 清除本机为该实例保存的授权 |
| `--help`, `--version` | 帮助与版本 |

高级环境变量：`SUPERDOC_TOKEN` 可直接提供已有访问令牌，适合 CI；它跳过浏览器授权，权限与令牌本人一致。`SUPERDOC_MCP_CONFIG_DIR` 可覆盖凭据目录。

凭据位置：Windows `%APPDATA%\superdoc-mcp\credentials.json`，macOS `~/Library/Application Support/superdoc-mcp/credentials.json`，Linux `~/.config/superdoc-mcp/credentials.json`（遵循 `XDG_CONFIG_HOME`）。文件以当前用户独占权限保存；撤销授权请在 SuperDoc 左下角“AI 连接”里操作，`--logout` 只清除本机副本。

## 故障排查

- **提示未找到 OAuth 元数据**：确认 `--url` 指向 SuperDoc 自身且后端 `MCP_ENABLED` 未关闭；反向代理需要能访问 `/.well-known/oauth-authorization-server`、`/oauth/*` 与 `/mcp`。
- **浏览器打开的是登录页**：首次需要登录当前 SuperDoc 实例；登录后会自动回到授权确认页。
- **授权失效或被撤销**：重启连接器会重新打开浏览器授权。
- **stdout 没有额外输出**：stdout 专用于 MCP stdio 协议，所有日志、诊断和授权链接都在 stderr。
- **实例换域名**：更新 `--url` 为新地址；新地址需要重新授权一次，原实例保存的文档不会迁移或上传到其他服务器。
