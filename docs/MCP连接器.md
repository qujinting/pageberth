# AI 连接（MCP）

SuperDoc 首版 MCP 连接能力面向**个人文档**：AI 以授权用户本人的权限搜索、阅读并创建原生 SuperDoc 页面。它不引入团队成员或公司共享空间；团队共享以后再扩展“可读文档”的判定，MCP 工具不需要重写。

## 架构：MCP 跟着自部署实例走

```text
你的宿主（DSH / Claude Code / 其他 MCP 客户端）
        │
        ├─ 远程方式：直接连接 https://<你的域名>/mcp
        │
        └─ 本地方式：superdoc-mcp --url https://<你的域名>
                         │ stdio（本机进程 ↔ 宿主）
                         ▼
                   桥接器 superdoc-mcp
                         │ HTTPS + OAuth 访问令牌
                         ▼
           自部署 SuperDoc 实例的 /mcp 端点
           ├─ 授权服务：/oauth/*、/.well-known/oauth-*
           ├─ MCP 工具与原生块转换
           └─ 该实例自己的 SQLite、Yjs 文档和用户权限
```

演示站只是其中一个实例，自部署实例不依赖演示站，文档不出客户环境。实例对外地址使用已有的 `PUBLIC_ORIGIN`；反向代理需要把 `/.well-known/*`、`/oauth/*`、`/mcp` 一并转发给 SuperDoc 后端。

配置项：

| 变量 | 默认 | 说明 |
|---|---|---|
| `PUBLIC_ORIGIN` | `http://localhost:3100` | 客户浏览器实际访问的地址，也是 OAuth issuer 与 MCP resource 的来源 |
| `MCP_ENABLED` | `true` | 设为 `false` 关闭 `/mcp`；OAuth 管理接口仍保留给已授权应用的撤销列表使用 |

## 默认体验：浏览器点一次允许

1. 用户在连接器里配置本地桥接器命令 `superdoc-mcp --url https://docs.example.com`，或直接填写远程地址 `https://docs.example.com/mcp`。桥接器源码在当前仓库的 `packages/mcp-bridge`，临时包名 `superdoc-selfhost-mcp`；尚未发布到 npm 时用 `node packages/mcp-bridge/bin/superdoc-mcp.js --url …` 或本地打包的 tgz 启动。
2. 首次使用，桥接器发现本机没有该实例的有效授权，打开浏览器并启动 `127.0.0.1` 临时回调端口（标准 Authorization Code + PKCE S256）。
3. SuperDoc 授权页使用当前实例的登录会话；未登录时先登录。页面明确列出：
   - `docs.read`：读取可读文档列表、搜索标题与正文、读取原文、模板和写作规范；
   - `docs.create`：以你的身份创建新的原生页面，不修改、移动或删除已有页面。
4. 用户点“允许”后，浏览器把一次性授权码送回本机回调；桥接器换取访问令牌与刷新令牌并保存，后续启动静默复用。
5. 访问令牌有效期 1 小时，到期自动刷新；每次刷新轮换刷新令牌（30 天有效）。撤销授权或修改密码后令牌立即失效。

也可以走远程 URL：MCP 客户端访问 `/mcp` 得到 `401` 与受保护资源元数据，发现当前实例的授权服务，走同一张授权页。服务端实现了 OAuth 动态客户端注册与远程 MCP 客户端所需的刷新、撤销端点。

在 SuperDoc 左下角打开 **AI 连接**：可查看本实例 MCP 地址、复制本地连接命令、查看已授权的应用名称、权限、授权时间、最近使用时间，并一键“撤销访问”。撤销会同时吊销该应用的访问令牌与刷新令牌；已有页面不受影响。

私有文档没有匿名访问模式。首版所有 MCP 工具都要求有效的用户授权；公开演示内容的匿名只读留待以后单独设计。手动 PAT 页面也未加入首版，CI 等场景可临时用环境变量令牌。

## MCP 工具

所有工具返回文本形式的 JSON；错误带稳定错误码，供模型修正或向用户说明。

| 工具 | 权限 | 说明 |
|---|---|---|
| `docs_search` | `docs.read` | 复用现有 SQLite 关键词搜索，只搜当前用户本人的未删除正常页面；返回 `docId`、标题、片段、更新时间、链接 |
| `docs_read` | `docs.read` | 读取一篇可读文档，返回分页的 BlockNote 原生块（含 props 与行内内容）；`offset`/`limit` 分页，最大每页 50 个顶层块 |
| `docs_list_templates` | `docs.read` | 列出内置模板与本人自定义模板的原生块结构 |
| `docs_authoring_guide` | 授权即可 | 返回当前实例动态生成的 AI 写作目录；传 `block` 查看某个块的完整用法、属性、约束和示例 |
| `docs_create_page` | `docs.create` | 把受限 HTML 转换成原生块并创建一篇新页面；默认根目录，可选 `parentId` |

服务端还会返回一段 MCP `instructions`，告诉模型 SuperDoc 是当前用户的文档与写作规范来源，涉及产品文档或写作时主动调用工具，写作前先取当前目录，不依赖用户提醒。DSH 会把服务器指令加入系统提示词，压缩后仍随连接生效。其他宿主对服务器指令的展示可能不同，可在宿主自己的常驻指令中补充同样的规则。

## 由块的 AI 文档驱动写作

可在 MCP 中生成的块不是写死在工具里的白名单，而是 `server/ai/catalog.ts` 中每个块自带的 AI 文档（`AI_BLOCK_DOCS`）。目录只包含有启用 AI 文档的块；`docs_authoring_guide()` 从目录实时生成摘要列表，`docs_authoring_guide(block)` 返回完整规范，`docs_create_page` 的结构转换器也只接受目录中启用的块类型。新增块的说明或移除某个块的文档，不需要修改 MCP 工具定义。

首版带 AI 文档的块：

| tag | 原生块 | HTML 写法要点 |
|---|---|---|
| `paragraph` | paragraph | `<p>…</p>` |
| `heading` | heading | `<h1>`、`<h2>`、`<h3>` |
| `bullet-list` | bulletListItem | `<ul><li>…</li></ul>`，可嵌套 `ul`/`ol` |
| `numbered-list` | numberedListItem | `<ol><li>…</li></ol>` |
| `quote` | quote | `<blockquote>…</blockquote>` |
| `code` | codeBlock | `<pre><code class="language-ts">…</code></pre>` |
| `divider` | divider | `<hr>` |
| `table` | table | `thead`/`tbody`/`tr`/`th`/`td`；矩形表格，最多 12 列、100 行 |
| `callout` | callout 卡片 | `<callout tone="info|warning|success|todo" title="…">…</callout>` |
| `status` | status 徽章 | `<status tone="gray|blue|green|amber|red">…</status>` |
| `checklist` | checklist 清单卡片 | `<checklist title="…"><item done="true|false">…</item></checklist>` |
| `progress` | progress 进度条 | `<progress label="…" value="0–100"></progress>` |

行内支持 `strong/b`、`em/i`、`u`、`s/del`、`code`、`a`（仅 http/https/mailto）、`br` 和透明 `span`。Markdown、脚本、样式、图片、未知标签、错误属性或超限输入会返回 `AUTHORING_INVALID` 及问题列表，模型可修正后重试。这是**结构检查**，不评价文章质量。

转换结果不是任意 HTML 字符串：服务端用与前端一致的 BlockNote 块定义把受限 HTML 转成 `document-store` Yjs 文档并保存，生成页面可以直接在浏览器中继续编辑、协同、加投票/图表或导出。首版只创建新页面，不更新、不删除，不提供公开的 `docs_validate` 工具。

## 实现位置

| 路径 | 职责 |
|---|---|
| `server/ai/catalog.ts` | 块的 AI 文档目录、目录版本、给模型的目录与详情 |
| `server/ai/html-to-blocks.ts` | 受限 HTML 解析与结构检查（基于 parse5） |
| `server/ai/native.ts` | 服务端 BlockNote schema、原生块 ↔ Yjs `document-store` 转换 |
| `server/ai/service.ts` | 可读文档判定、搜索、分页读取、模板、创建新页面与初始版本 |
| `server/mcp/oauth.ts` | OAuth 元数据、动态注册、登录/同意页、令牌、刷新、撤销、已连接应用接口 |
| `server/mcp/routes.ts` | `/mcp` Streamable HTTP 端点、Bearer 验证、MCP 工具注册 |
| `packages/mcp-bridge/` | npm stdio 桥接器、首次浏览器授权、凭据存储、静默刷新 |
| `src/components/AiConnectionsModal.tsx` | “AI 连接”管理界面 |

服务端使用官方 `@modelcontextprotocol/server` v2（MCP `2026-07-28`），同一处理器同时支持旧版无状态 Streamable HTTP 回退；桥接器使用对应的 `@modelcontextprotocol/client` v2 与 `@modelcontextprotocol/server` v2 stdio。

## 已知边界

- 仍是个人文档模型：当前可读列表就是令牌所属用户自己的正常页面，管理员没有越权查看。公开只读分享链接不自动加入列表。
- 首版检索沿用现有 SQLite 关键词搜索，不是语义检索。
- 首版未提供后台在线编辑 AI 文档的 UI；AI 文档跟随后端版本发布，目录版本是文档内容的哈希。以后可加数据库覆盖文本，schema 仍从块定义生成。
- 匿名只读、手动 PAT 管理页、独立二进制安装包、品牌改名、npm 正式发布及大厂连接器目录上架尚未纳入本次首版。
- 桥接器的临时包名是 `superdoc-selfhost-mcp`（可执行名 `superdoc-mcp`），尚未发布；正式 `npm publish` 前需要确定最终名称、npm scope 与许可证。公共 npm 上的 `@superdoc/mcp` 是另一个处理 `.docx` 的第三方项目，**不要把它当作本仓库的桥接器安装**。
