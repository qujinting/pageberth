<div align="center">
  <img src="public/favicon.svg" width="78" height="78" alt="存念" />
  <h1>存念</h1>
  <p>英文名：<strong>Pageberth</strong></p>
  <p><strong>把想法，安静写成现实。</strong></p>
  <p>为个人而生的纯网页端文档与块编辑器</p>
  <p>
    <a href="https://qujt.cn"><strong>🌐 在线演示</strong></a>
    ·
    <a href="docs/功能特性.md"><strong>✨ 功能特性</strong></a>
    ·
    <a href="docs/界面预览.md"><strong>🖼️ 界面预览</strong></a>
    ·
    <a href="docs/自部署指南.md"><strong>🚀 自托管</strong></a>
  </p>
</div>

[![存念首页](docs/images/readme/landing.png)](https://qujt.cn)

<p align="center"><sub>▲ 在线演示站 <a href="https://qujt.cn">qujt.cn</a>：仅供体验界面与功能，正式使用请选择自托管</sub></p>

---

## 存念是什么

**存念（Pageberth）** 是一个面向个人的纯网页端文档与块编辑器（当前版本 **v0.6.1**）。它把「写下来」这件事做得轻盈、专注：打开浏览器就能写，每一页只属于创建者本人；需要给别人阅读或一起写时，可以把单个页面作为公开只读或公开可编辑链接分享出去，随时可以停用、轮换或设置到期时间。

纯网页，无需安装客户端 · 适配桌面与移动端 · 浅色 / 深色主题 · 数据落在你自己的 SQLite 与磁盘 / OSS

## 为什么选择存念

- **你的文档只属于你。** 私有页面仅创建者可读写，系统管理员只管理账号、项目状态与系统，也看不到别人的正文内容；分享以单个页面为单位，支持有效期、轮换与随时收回。[权限规则 →](docs/权限模型.md)
- **写得顺手，不止纯文本。** BlockNote 驱动的块编辑器，加上提示框、状态徽章、进度条、检查清单、投票和 ECharts 图表等内置块；中文斜杠菜单、电子表格直接粘贴成可编辑表格，认真照顾日常写作。
- **实时同步，保存状态看得见。** Yjs + Hocuspocus 实时同步并自动保存；顶栏明确区分编辑中、保存中、已保存、等待同步等状态。公开访客无需登录即可只读查看同一页，并实时接收所有者更新。
- **部署很轻，数据在自己手里。** 单个 Node.js 进程 + SQLite（WAL）+ 本地磁盘或阿里云 OSS；无需 PostgreSQL、Redis 或 Elasticsearch。Docker Compose 三条命令起步，或原生 systemd + Nginx 部署。
- **完整源码，按需改造。** 前端、服务端、部署脚本、Docker 配置和存储适配层都在这个仓库里，可以自由修改、重新构建，做真正属于自己的文档工具。

## 功能速览

| 模块 | 能做什么 |
|---|---|
| **个人文档空间** | 多级页面树（最多 5 级）、重命名、拖拽排序、面包屑、回收站；页面只对创建者可见 |
| **块编辑器** | 标题、列表、待办、引用、代码块、表格、分隔线；中文 `/` 菜单；Excel / WPS / Google Sheets 区域粘贴为原生表格并支持 TSV 复制回去 |
| **自定义块** | 提示框（四种语气）、五色状态徽章、进度条、检查清单卡片（可设置访客仅勾选或公开编辑）、单选 / 多选投票（可设置访客仅投票或公开编辑）、柱状图 / 折线图 / 饼图 |
| **模板与搜索** | 内置 5 种页面模板与个人自定义模板；`Ctrl / Cmd + K` 搜索自己的标题和正文，多关键词高亮 |
| **AI 连接（MCP）** | 每个自部署实例自带 `/mcp` 端点；浏览器 OAuth 点一次允许，AI 就能搜索、阅读文档并按当前块的写作规范创建原生页面；在“AI 连接”里随时撤销 |
| **同步与分享** | 所有编辑自动实时保存；单页可创建公开只读与公开可编辑两种免登录链接，各自独立支持有效期、轮换、停用；只读访客实时旁观，可编辑访客实时协作并保存，访客不获得所有权或账号权限 |
| **导出与历史** | 导出 Markdown / 独立 HTML / JSON；自动 + 手动历史快照、只读预览、一键恢复并自动留备份 |
| **独立管理后台** | `/admin` 独立布局与独立管理员登录会话；系统概览、用户管理、项目管理（元数据搜索/停用恢复）、注册管理（公开注册开关、SMTP 配置与测试、服务状态）、存储管理（本地/OSS 测试与切换）、系统设置、操作审计；普通用户账号不能登录 |
| **对外注册** | 默认关闭；管理员配置并测试 SMTP 后可开启邮箱验证码注册。6 位验证码 10 分钟有效、单次使用、5 次错误锁定，并对发送与验证限流；关闭开关立即停用注册接口、释放 SMTP 连接池并停止清理任务，所有账号仍保持独立个人空间 |
| **品牌与字体** | 后台可配置项目中文名、英文名与图标（默认 `存念` / `Pageberth` / 内置图标）；自托管 Maple Mono CN 字体用于文档与管理后台 |
| **图片与存储** | PNG / JPEG / WebP / GIF（默认单张 ≤ 10 MB，后台按 MB 调整）；默认本地磁盘，可在后台新增并测试阿里云 OSS 私有桶后切换新图写入；每张图片绑定上传时的后端，切换不影响旧图；凭据 AES-256-GCM 加密且只显示掩码；服务端可走同地域内网 Endpoint，浏览器签名仍走公网 Endpoint |

[查看完整功能说明 →](docs/功能特性.md)

## 界面一览

<table>
  <tr>
    <td width="50%" valign="top"><a href="docs/界面预览.md"><img src="docs/images/readme/workspace-home.png" alt="个人文档首页" /></a><br /><sub><b>个人文档首页</b>：最近编辑、页面树与模板入口，只看得到自己的文档。</sub></td>
    <td width="50%" valign="top"><a href="docs/界面预览.md"><img src="docs/images/readme/editor-overview.png" alt="块编辑器与自定义块" /></a><br /><sub><b>块编辑器</b>：提示框、状态徽章、进度条、检查清单与实时保存状态。</sub></td>
  </tr>
  <tr>
    <td valign="top"><a href="docs/界面预览.md"><img src="docs/images/readme/editor-data-blocks.png" alt="图表与投票块" /></a><br /><sub><b>数据与可视块</b>：正文里的 ECharts 图表与实时统计的单选 / 多选投票。</sub></td>
    <td valign="top"><a href="docs/界面预览.md"><img src="docs/images/readme/public-share.png" alt="公开只读分享页" /></a><br /><sub><b>公开只读分享</b>：无需登录实时查看，没有编辑入口，访问随时可收回。</sub></td>
  </tr>
</table>

<p align="center"><a href="docs/界面预览.md">查看全部界面：模板选择、分享面板、深色模式与移动端 →</a></p>

## 许可证

存念（Pageberth）项目自有代码与文档采用 [MIT License](LICENSE)，你可以在保留版权与许可声明的前提下使用、修改、分发或商用。第三方依赖继续遵循各自许可证；生产依赖清单见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)，随附的完整许可证原文与版权声明见 [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt)。

`packages/mcp-bridge` 发布的 `pageberth-mcp` 同样采用 MIT License，其运行时直接依赖 `@modelcontextprotocol/client` 与 `@modelcontextprotocol/server` 适用 Apache-2.0；通过 npm 安装时依赖包会携带各自的许可证文件。

## 三步自托管

只需要 Docker Engine 24+ 与 Docker Compose v2，无需预装 Node.js、pnpm、PostgreSQL 或 Redis。默认拉取 GitHub Container Registry（GHCR）上的多架构预构建镜像，在自己的机器上不再需要安装依赖或编译：

```bash
cd deploy/docker
cp .env.example .env
docker compose pull
docker compose up -d
```

默认镜像同时提供 `linux/amd64` 与 `linux/arm64`。等待 `docker compose ps` 显示 `app` 为 `healthy` 后，打开 `http://localhost:3100/setup` 创建第一个管理员。首次启动自动生成并持久化会话密钥；应用与自动备份共用一个 `pageberth-data` 数据卷，默认每日生成经完整性校验的 SQLite 在线快照。

改了源码想自己构建时执行 `docker compose up -d --build`，仍可从本地源码重建；生产环境建议在 `.env` 用 `PAGEBERTH_IMAGE` 固定版本标签。

- 想让 AI 连接自己的文档？看 [AI 连接（MCP）](docs/MCP连接器.md)：MCP 跟着自部署实例走，首次在浏览器点一次“允许”，不需要手动复制令牌。
- 不确定选哪种方式（Docker / 原生 systemd / 源码开发）？看 [部署方案对比](docs/部署方案对比.md)
- 完整步骤、域名与 HTTPS、备份恢复、升级回滚、故障排查：[自部署指南（Docker）](docs/自部署指南.md)
- 原生 systemd + Nginx 部署、发布与运维：[生产部署与运维](docs/生产部署与运维.md)

## 技术栈

- **前端**：React 19 · TypeScript · Vite 7 · BlockNote 0.58 · ECharts 6 · Mantine · react-router-dom
- **服务端**：Node.js 22 · Fastify 5 · Yjs · Hocuspocus 4 · better-sqlite3（WAL）· ali-oss · Nodemailer
- **运行**：单 Node 进程同时提供 SPA、REST API 与协同 WebSocket；数据存 SQLite，图片存本地磁盘或 OSS；Docker Compose 或原生 Nginx + systemd

架构取舍、目录结构、本地开发与数据库迁移见 [开发指南](docs/开发指南.md) 与 [技术选型](docs/技术选型.md)。

## 文档导航

| 你想了解 | 文档 |
|---|---|
| 全部功能、界面截图 | [功能特性](docs/功能特性.md) · [界面预览](docs/界面预览.md) |
| 隐私边界与权限规则 | [权限模型](docs/权限模型.md) |
| 选择部署方式、Docker 自托管 | [部署方案对比](docs/部署方案对比.md) · [自部署指南](docs/自部署指南.md) |
| 本地开发、技术栈、目录结构、数据库升级 | [开发指南](docs/开发指南.md) · [环境变量示例](.env.example) |
| 版本号规则、什么时候升版、tag 与发布节奏 | [版本发布规范](docs/版本发布规范.md) |
| AI 连接、MCP 工具、浏览器授权与原生块写作规范 | [MCP 连接器](docs/MCP连接器.md) · [本地桥接器](packages/mcp-bridge/README.md) |
| 原生生产部署、发布、备份与恢复 | [生产部署与运维](docs/生产部署与运维.md) |
| 架构设计与未来演进 | [技术选型](docs/技术选型.md) · [自部署与演进路线图](docs/自部署与演进路线图.md) |
| 排查卡顿、诊断日志 | [诊断日志与卡顿排查](docs/诊断日志与卡顿排查.md) |
| 测试与验收结果 | [验证记录](docs/验证记录.md) |

---

<p align="center"><sub>把想法，一起写成现实。 · <a href="https://qujt.cn">存念 · qujt.cn</a></sub></p>
