<div align="center">
  <img src="public/favicon.svg" width="78" height="78" alt="SuperDoc" />
  <h1>SuperDoc</h1>
  <p><strong>把想法，安静写成现实。</strong></p>
  <p>为个人而生的纯网页端文档与块编辑器</p>
  <p>
    <a href="https://qujt.cn"><strong>🌐 在线体验：https://qujt.cn</strong></a>
  </p>
</div>

[![SuperDoc 线上首页](docs/images/readme/landing.png)](https://qujt.cn)

<p align="center"><sub>▲ SuperDoc 线上首页 · <a href="https://qujt.cn">https://qujt.cn</a></sub></p>

---

**目录**：[界面预览](#界面预览) · [核心能力](#核心能力) · [权限模型](#权限模型) · [技术栈](#技术栈) · [目录结构](#目录结构) · [本地开发](#本地开发) · [生产部署](#生产部署) · [数据库升级](#数据库升级) · [验证记录](#验证记录) · [相关文档](#相关文档)

## 项目简介

**SuperDoc** 是一个纯网页端个人文档与块编辑器应用（当前版本 **v3**），已发布在 **[https://qujt.cn](https://qujt.cn)**。

它把「写下来」这件事做得轻盈、专注：打开浏览器就能写，每一页只属于创建者本人；需要给别人看时，再把单个页面作为公开只读链接分享出去，随时可以收回。

| 项目 | 信息 |
|---|---|
| 在线体验 | **[https://qujt.cn](https://qujt.cn)**（线上已初始化，可直接登录） |
| 当前版本 | **v3**（个人文档空间 · 块编辑器 · 公开只读分享） |
| 运行形态 | 纯网页端，无需安装客户端；适配桌面与移动端浏览器，支持浅色 / 深色主题 |
| 数据存储 | SQLite（WAL）+ 本地磁盘或阿里云 OSS 私有桶 |
| 账号方式 | 管理员创建账号，不开放公开注册 |

## 界面预览

> 截图均来自真实运行页面：线上首页直接取自 [qujt.cn](https://qujt.cn)，其余取自同一版本的本地演示环境（示例账号、文档、访客标识与分享链接均为演示数据）。

### 个人文档首页

[![个人文档首页](docs/images/readme/workspace-home.png)](docs/images/readme/workspace-home.png)

> 最近编辑卡片、页面树、模板入口与个人资料一目了然；页面列表仅展示当前账号自己的文档。

### 块编辑器与自定义块

[![块编辑器总览](docs/images/readme/editor-overview.png)](docs/images/readme/editor-overview.png)

> 提示框、状态徽章、进度条、检查清单卡片与子页面栏；顶栏实时显示协同连接与保存状态（已保存 / 编辑中 / 保存中）。

[![图表与投票块](docs/images/readme/editor-data-blocks.png)](docs/images/readme/editor-data-blocks.png)

> 原生块之外，还可以在正文中直接插入 ECharts 图表与单选 / 多选投票：柱状图、折线图、饼图随数据实时渲染，投票结果即时统计票数与百分比。

### 页面模板

[![从模板新建页面](docs/images/readme/template-picker.png)](docs/images/readme/template-picker.png)

> 内置空白页面、会议纪要、周报、项目方案、复盘总结五个起点；任意页面还可在「导出 → 保存为模板…」存为个人模板，仅创建者自己可用。

### 公开只读分享

[![分享面板](docs/images/readme/share-dialog.png)](docs/images/readme/share-dialog.png)

> 所有者视角：为单个页面开启公开只读链接，设置公开有效期，随时复制、轮换或停用。

[![公开只读访客页面](docs/images/readme/public-share.png)](docs/images/readme/public-share.png)

> 访客视角：无需登录，只读查看这一页及其图片并实时接收更新；页面中没有编辑入口，投票与清单控件均为禁用态。

### 深色模式与移动端

<table>
  <tr>
    <td width="68%" valign="top"><a href="docs/images/readme/editor-dark.png"><img src="docs/images/readme/editor-dark.png" alt="深色模式下的编辑器" /></a></td>
    <td width="32%" valign="top"><a href="docs/images/readme/mobile-share.png"><img src="docs/images/readme/mobile-share.png" alt="移动端的公开只读页面" /></a></td>
  </tr>
  <tr>
    <td valign="top"><sub>深色模式：整站统一的暖色调暗色主题，文档字体、图表与自定义块同步适配。</sub></td>
    <td valign="top"><sub>移动端：390px 视口下排版自适应、无横向溢出，只读分享页面同样完整可读。</sub></td>
  </tr>
</table>

## 核心能力

- **页面管理**：新建、重命名、移动、拖拽排序、多级页面树（最多 5 级）、面包屑与子页面栏；删除的页面进入回收站，可在保留期内恢复或彻底删除。
- **块编辑器（BlockNote 0.58）**：标题、段落、有序 / 无序 / 折叠列表、待办、引用、代码块、表格、分隔线等；输入 `/` 唤起中文斜杠菜单。支持从 Excel / WPS / Google Sheets 复制单元格区域后直接粘贴为原生可编辑表格，也支持把表格区域复制回电子表格（TSV）。
- **自托管文档字体**：正文、标题、清单与自定义块统一使用 [Maple Mono CN](public/fonts/maple-mono-cn/OFL.txt)（Regular 400 / Bold 700 / ExtraBold 800），由 `public/fonts/maple-mono-cn/` 本地分片按需加载；应用外壳保持无衬线界面字体。
- **提示框**：信息 / 注意 / 成功 / 待办四种语气，可自定义标题、一键切换语气并折叠或展开。
- **状态徽章**：灰 / 蓝 / 绿 / 琥珀 / 红五色胶囊标签，文字直接在徽章内编辑。
- **进度条**：名称 + 0–100% 完成度，按数值展示未开始 / 进行中 / 已完成，达到 100% 时切换为绿色完成态。
- **检查清单卡片**：可选内置标题的待办清单，支持 `Enter` 新增、空项 `Backspace` 删除、`↑/↓` 切换焦点；顶部实时统计「已完成 / 总数」并显示进度条。
- **投票**：单选 / 多选投票，实时票数与百分比统计；仅文档所有者可编辑与投票，公开访客只读查看结果。
- **图表**：柱状图、折线图、饼图三种 ECharts 图表，可编辑标题、类型与数据行，随文档实时同步。
- **图片**：支持 PNG / JPEG / WebP / GIF，单张 ≤ 10 MB；本地开发默认存入磁盘 `data/uploads`，生产使用阿里云 OSS 私有桶，读取经所有权或公开分享校验后短时签名跳转。
- **个人搜索与命令面板**：`Ctrl / Cmd + K` 搜索自己的页面标题与正文，支持多关键词 AND、命中高亮、最近页面，以及新建页面、回收站等快捷入口。
- **导出**：Markdown、独立 HTML（图片以 data URL 内嵌，单文件离线可读）、JSON；导出当前页面内容，自定义块与清单均保留对应结构。
- **历史版本**：自动快照、手动快照、只读预览、一键恢复，并在恢复前自动生成「恢复前备份」；仅文档所有者可访问。
- **实时协同**：Yjs + Hocuspocus v4，每页一个 `Y.Doc`；个人页面由所有者编辑并自动保存，公开访客只读观察在线状态与实时更新。顶栏区分「编辑中 / 正在保存 / 已保存 / 等待同步 / 保存失败」等状态，并对未确认保存的本地修改提供离开确认。
- **安全边界**：同源 Cookie、写请求 Origin 校验、登录限流、分享解析限流、私有资源鉴权；服务端不提供全站手动备份下载接口，备份由服务器定时任务 `backup-cli.ts` 管理。

## 权限模型

v3 的核心原则是：**文档属于创建者，系统管理员只管理账号与系统，不触碰个人内容。**

| 身份 | 个人文档空间 | 可访问的私有文档 | 账号与系统管理 |
|---|---|---|---|
| 普通用户 `member` | 可创建并管理自己的文档 | 仅自己创建的文档 | 仅可修改自己的资料与密码 |
| 系统管理员 `admin` | 可创建并管理自己的文档 | 仅自己创建的文档；对其他人的文档无任何访问入口 | 添加 / 移除用户、调整账号类型、查看系统诊断 |

- **个人文档空间**：页面归属由 `pages.owner_id` 决定，私有 API、协同 WebSocket、搜索、历史版本、回收站、模板和图片都按所有者隔离。
- **系统管理员边界**：不可列出、搜索、打开、编辑、删除或分享他人的文档，不可代设或重置密码，也不可下载包含所有人文档的全站备份；同时系统至少保留一位管理员。
- **公开只读分享**：文档所有者可以为单页生成公开链接（`/s/<token>`）。未登录访客无论是否同时登录了其他账号，都只能只读查看该页及该页图片，不可编辑、投票、上传或访问其他文档。链接支持随时停用、轮换和设置有效期；历史遗留的可编辑分享已全部撤销。
- **个人资料**：用户可在侧边栏自行修改密码；忘记密码时的邮件找回与对外公开注册暂未实现，账号仍由管理员添加。
- **模板**：系统内置模板 + 每个用户自己的私有自定义模板，没有全局共享模板。
- **回收站**：页面所有者可在保留期内恢复或永久删除自己的回收站内容；保留期到期后由服务清理。
- **账号移除**：管理员移除账号时，会一并永久删除该账号的个人文档、历史版本、模板、会话、专属图片和公开链接；操作前界面会明确确认。
- **内容治理预留**：`pages.moderation_status` 默认 `active`，可直接在数据库中改为 `banned` 隐藏页面并阻断其所有私有 / 公开访问（当前版本不提供管理界面；修改后如需立即断开已建立的长连接，可重启服务）。后续审核、举报、申诉能力待补齐。

## 技术栈

| 层 | 技术 |
|---|---|
| 前端 | React 19 · TypeScript · Vite 7 · BlockNote 0.58 · ECharts 6 · lucide-react · react-router-dom 7 · 自托管 Maple Mono CN 文档字体 |
| 服务端 | Node.js 22 · Fastify 5 · `@fastify/multipart` · `@fastify/static` · Hocuspocus 4 · Yjs · better-sqlite3（WAL）· ali-oss 6 |
| 生产 | 宿主机 Nginx + Certbot 证书 · systemd（`superdoc` 用户，内存上限 560M）· 阿里云 OSS 私有桶 |

## 目录结构

```text
server/                 TypeScript 服务端（config / db / security / storage / collab / ytext / diagnostics / index / backup-cli 等）
src/                    React 前端
  editor/               BlockNote 封装、自定义块、表格复制粘贴辅助
  pages/                落地页、登录 / 初始化、个人文档首页、页面、只读分享页
  components/           侧边栏、用户管理、修改密码、分享、回收站、历史版本、命令面板等
  exporters.ts          Markdown / HTML / JSON 导出
public/                 站点图标与自托管字体（Maple Mono CN）
deploy/                 生产部署配置（运行时 package.json、systemd unit/timer、健康检查、发布脚本、Nginx vhost）
docs/                   技术选型与排查文档
  images/readme/        README 使用的界面截图（静态资源随仓库保存，不依赖外链图床）
```

## 本地开发

环境要求：Node.js 22+、pnpm。

```powershell
pnpm install
pnpm dev            # 同时启动 Fastify (3100) 与 Vite (5173)
```

或构建后由 Fastify 单进程提供页面：

```powershell
pnpm build:all      # tsc + vite build + esbuild 服务端，生成 dist/ 与 server-dist/
$env:NODE_ENV='development'; $env:PUBLIC_ORIGIN='http://localhost:3100'; node server-dist/index.js
```

首次打开 `http://localhost:3100/setup` 创建系统管理员。默认使用本地磁盘存储图片；设置 `STORAGE_DRIVER=oss` 并在 `.env` 中给出 OSS 参数即可切换对象存储，全部环境变量见 [.env.example](.env.example)。

其他常用脚本：`pnpm typecheck`（类型检查）、`pnpm build`（仅前端）、`pnpm build:server`（仅服务端）。

## 生产部署

| 项目 | 路径 / 值 |
|---|---|
| 访问地址 | **[https://qujt.cn](https://qujt.cn)**（线上已初始化，可直接登录；全新部署首次访问 `/setup` 创建管理员） |
| 应用目录 | `/opt/superdoc`（`dist/`、`server-dist/`、`node_modules/`） |
| 运行配置 | `/opt/superdoc/.env`（root:root 600，由 systemd 读取） |
| 数据目录 | `/opt/superdoc/data`（`superdoc:superdoc` 750，SQLite `superdoc.db`） |
| systemd | `/etc/systemd/system/superdoc.service`（服务名 `superdoc`） |
| Nginx | `/etc/nginx/sites-available/superdoc` → `sites-enabled/superdoc` |
| 应用监听 | `127.0.0.1:3100`（Fastify）与 `127.0.0.1:3101`（Hocuspocus） |
| 图片存储 | 阿里云 OSS 私有桶（生产 `/api/health` 返回 `storage: "oss"`） |

### 一键发布

```powershell
powershell -ExecutionPolicy Bypass -File deploy\deploy.ps1
powershell -ExecutionPolicy Bypass -File deploy\deploy.ps1 -InstallDeps  # 运行时依赖变化时
```

脚本按 [deploy/deploy.ps1](deploy/deploy.ps1) 中的默认连接参数与私钥路径执行，可用 `-Server`、`-KeyPath` 覆盖。发布前会将服务器当前 `dist/`、`server-dist/`、`package.json` 备份到 `/opt/superdoc-backup/release-<时间>.tgz`；替换后若 `/api/health` 健康检查失败会自动恢复上一版。`.env` 与 `data/` 不进入发布包，不会被覆盖。

手动发布时，本地执行 `pnpm build:all` 后上传 `dist/`、`server-dist/` 与 `deploy/package.json` 为 `/opt/superdoc/package.json`，再重启 `superdoc`。修改 Nginx 后执行 `sudo nginx -t && sudo systemctl reload nginx`。

### 备份、健康检查与恢复

- **自动备份**：`superdoc-backup.timer` 默认每日 03:30 运行 `server-dist/backup.js`，生成 WAL 一致的 SQLite 快照并校验 `integrity_check`；保留最近 14 份（`BACKUP_KEEP`）。手动立即执行：`sudo systemctl start superdoc-backup.service`。
- **健康检查**：`superdoc-healthcheck.timer` 每 2 分钟运行，服务连续失败会尝试重启并记录 syslog。
- **恢复数据库**：`sudo systemctl stop superdoc` → 复制选定备份为 `/opt/superdoc/data/superdoc.db` → 删除旧的 `superdoc.db-wal`、`superdoc.db-shm` → 保持属主 `superdoc:superdoc` → 启动服务并检查 `/api/health` 与登录数据。
- **恢复注意**：旧备份的数据库结构会在启动时按对应版本执行迁移；OSS 对象不回滚，恢复后按数据库 `assets.object_key` 读取，因此 OSS 中的原对象需要保留。结构化数据与 Yjs 快照都在 SQLite 中（WAL 模式），直接用 `sqlite3 .backup` 或停服后完整复制 `superdoc.db*` 均可。

## 数据库升级

v2 → v3 时，服务启动时 [server/db.ts](server/db.ts) 会自动执行幂等迁移：

1. `users.role`：`owner → admin`，`editor / viewer → member`；约束改为 `admin / member`。
2. `pages`：以原 `created_by` 回填 `owner_id` 并设为非空外键；历史上无创建者的页面归给最早的管理员；新增 `moderation_status` 与所有者索引。
3. `page_templates`：新增非空 `owner_id`，继承原 `created_by`，无创建者时归给最早的管理员。
4. 旧的可编辑分享全部标记为 `revoked`；只读分享保留。
5. 启动结束时执行 `PRAGMA foreign_key_check`，有异常会拒绝启动。

迁移前建议先使用服务器定时备份或 `sqlite3 .backup` 保留一份快照。迁移是幂等的，重复启动不会重复改写数据。

## 验证记录

### v3 功能验收（2026-12-18）

- `pnpm typecheck`、`pnpm build:all` 通过。
- 隔离 API 冒烟 13 组全通过：初始化、账号创建、个人列表隔离、跨用户访问 / 修改 / 删除 404、私有搜索与模板隔离、公开只读且拒绝 edit share、私有图片与分享资源隔离、分享轮换 / 停用、个人回收站、`moderation_status` 改库封禁 / 恢复、管理员无全站备份 / 无密码重置、用户自行改密、移除账号仅删除其个人内容。
- 隔离协同鉴权 8 项全通过：所有者可写、其他成员与系统管理员被拒、匿名私有通道被拒、公开分享强制只读、跨页 token 被拒、旧可编辑分享被拒、封禁页面阻断连接。
- v2 开发库副本迁移验证：角色 1 admin + 15 member、82 个页面全部归属非空、15 个只读分享保留、18 个可编辑分享撤销、`foreign_key_check` 空、`integrity_check=ok`，二次启动幂等。
- 真实 Chrome CDP 验收：普通用户首页只显示自己的文档且无备份入口；私有页面 WebSocket 实时协同同步成功；系统管理员首页看不到他人文档、直接打开他人页面显示不存在；用户管理弹窗仅保留账号类型与移除；公开页面以「只读分享」加载、编辑器只读、实时同步成功、无横向溢出。

### 界面与线上检查（2026-12-19）

- 线上 [https://qujt.cn](https://qujt.cn) 首页可正常访问；`/api/health` 返回 `ok: true`、`version: "3.0.0"`、`storage: "oss"`、`db: "ok"`。
- README 配图由真实 Chrome 捕获：线上首页直接截取自生产站点；编辑器、模板、分享面板、深色模式与移动端截图截取自隔离的本地演示实例（独立数据目录、本地磁盘存储）。访客截图中编辑器为只读态、投票选项与清单勾选均处于禁用态，图表、投票与检查清单正常渲染，浏览器控制台无报错。

## 相关文档

- [技术选型与设计记录](docs/技术选型.md)
- [诊断日志与卡顿排查](docs/诊断日志与卡顿排查.md)
- [环境变量示例](.env.example)
- [部署脚本](deploy/deploy.ps1) · [Nginx 配置](deploy/superdoc.nginx.conf) · [systemd 服务](deploy/superdoc.service)
- README 静态资源目录：[docs/images/readme](docs/images/readme)

---

<p align="center"><sub>把想法，一起写成现实。 · <a href="https://qujt.cn">SuperDoc · qujt.cn</a></sub></p>
