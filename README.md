# SuperDoc

一个纯网页端个人文档与块编辑器应用（v3），生产地址 **https://qujt.cn**。

## v3 权限模型

- **个人文档空间**：每个登录账号只能查看和管理自己创建的文档。页面归属由 `pages.owner_id` 决定，私有 API、协同 WebSocket、搜索、历史版本、回收站、模板和图片都按所有者隔离。
- **账号类型只有两种**：`member`（普通用户）与 `admin`（系统管理员）。没有只读成员角色；普通用户和系统管理员都可以创建并管理自己的个人文档。
- **系统管理员只管理账号和系统**：可添加/移除用户、调整账号类型，查看系统诊断；不能列出、搜索、打开、编辑、删除或分享他人的文档，不能代设/重置密码，也不能下载包含所有人文档的全站备份。
- **公开只读分享**：文档所有者可以为单页生成公开链接（`/s/<token>`）。未登录访客无论是否同时登录了其他账号，都只能只读查看该页及该页图片，不能编辑、投票、上传或访问其他文档。链接支持随时停用、轮换和设置有效期；历史可编辑分享已全部撤销。
- **个人资料**：用户可在侧边栏自行修改密码；忘记密码时的邮件找回与对外公开注册暂不实现，账号仍由管理员添加。
- **模板**：系统内置模板 + 每个用户自己的私有自定义模板；不再有全局共享模板。
- **回收站**：页面所有者可在保留期内恢复或永久删除自己的回收站内容；保留期到期后由服务清理。
- **账号移除**：管理员移除账号时，会一并永久删除该账号的个人文档、历史版本、模板、会话、专属图片和公开链接；操作前界面会明确确认。
- **内容治理预留**：`pages.moderation_status` 默认 `active`，可直接在数据库中改为 `banned` 隐藏页面并阻断其所有私有/公开访问（当前版本不提供管理界面；修改后如需立即踢掉已建立的长连接，可重启服务）。未来审核、举报、申诉完成后再补后台能力。

## 主要能力

- **页面管理**：新建、重命名、移动、拖拽排序、多级页面树（最多 5 级）、删除/恢复/回收站。
- **块编辑器（BlockNote 0.58）**：标题、段落、列表、待办、引用、代码、表格、分隔线；`/` 斜杠菜单；支持表格区域复制粘贴与 TSV 导出。
- **自定义块**：投票（仅所有者可编辑和投票）、图表、提示框、状态徽章、进度条、检查清单卡片。公开只读访客看到禁用态结果。
- **图片**：PNG / JPEG / WebP / GIF，单张 ≤ 10 MB；生产使用阿里云 OSS 私有桶，读取经过所有权或公开分享校验后短时签名跳转。
- **个人搜索与命令面板**：`Ctrl/Cmd + K` 搜索自己的标题和正文；支持多关键词 AND、高亮、最近页面、新建与回收站入口。
- **导出**：Markdown、独立 HTML（图片内嵌）、JSON；导出当前页面内容。
- **历史版本**：自动快照、手动快照、只读预览、一键恢复及恢复前备份；仅所有者可访问。
- **实时协同**：Yjs + Hocuspocus v4；个人页面由所有者编辑，公开访客只读观察在线状态与实时更新。
- **安全边界**：同源 Cookie、写请求 Origin 校验、登录限流、分享解析限流、私有资源鉴权；服务端没有全站手动备份下载接口，备份交给服务器定时任务 `backup-cli.ts` 管理。

## 技术栈

- 前端：React 19、TypeScript、Vite 7、BlockNote 0.58、ECharts 6、lucide-react、react-router-dom 7；自托管 Maple Mono CN 文档字体
- 服务端：Node.js 22、Fastify 5、`@fastify/multipart`、`@fastify/static`、Hocuspocus 4、Yjs、better-sqlite3（WAL）、ali-oss 6
- 生产：宿主机 Nginx + Certbot 证书、systemd（`superdoc` 用户，内存上限 560M）、阿里云 OSS 私有桶

## 目录结构

```
server/                 TypeScript 服务端（config / db / security / storage / collab / ytext / index / backup-cli）
src/                    React 前端
  editor/               BlockNote 封装、自定义块、导出辅助
  pages/                落地页、登录/初始化、个人文档首页、页面、只读分享页
  components/           侧边栏、用户管理、修改密码、分享、回收站、历史版本、命令面板
  exporters.ts          Markdown / HTML / JSON 导出
deploy/                 生产部署配置（运行时 package.json、systemd unit/timer、健康检查、发布脚本、Nginx vhost）
docs/                   技术选型与排查文档
```

## 数据库升级（v2 → v3）

服务启动时 [server/db.ts](server/db.ts) 会自动执行幂等迁移：

1. `users.role`：`owner → admin`，`editor/viewer → member`；约束改为 `admin/member`。
2. `pages`：以原 `created_by` 回填 `owner_id` 并设为非空外键；历史上无创建者的页面归给最早的管理员；新增 `moderation_status` 与所有者索引。
3. `page_templates`：新增非空 `owner_id`，继承原 `created_by`，无创建者时归给最早的管理员。
4. 旧的可编辑分享全部标记为 `revoked`；只读分享保留。
5. 启动结束时执行 `PRAGMA foreign_key_check`，有异常会拒绝启动。

迁移前建议先使用服务器定时备份或 `sqlite backup` 保留一份快照。

## 本地开发

```powershell
pnpm install
pnpm dev            # 同时启动 Fastify (3100) 与 Vite (5173)
```

或构建后由 Fastify 提供页面：

```powershell
pnpm build:all
$env:NODE_ENV='development'; $env:PUBLIC_ORIGIN='http://localhost:3100'; node server-dist/index.js
```

首次打开 `http://localhost:3100/setup` 创建系统管理员。默认本地磁盘存储图片；设置 `STORAGE_DRIVER=oss` 并在 `.env` 中给出 OSS 参数可切换对象存储。环境变量见 [.env.example](.env.example)。

## 生产部署

| 项目 | 路径 / 值 |
|---|---|
| 访问地址 | https://qujt.cn （首次使用访问 `/setup` 创建管理员） |
| 应用目录 | `/opt/superdoc`（`dist/`、`server-dist/`、`node_modules/`） |
| 运行配置 | `/opt/superdoc/.env`（root:root 600，由 systemd 读取） |
| 数据目录 | `/opt/superdoc/data`（`superdoc:superdoc` 750，SQLite `superdoc.db`） |
| systemd | `/etc/systemd/system/superdoc.service` |
| Nginx | `/etc/nginx/sites-available/superdoc` → `sites-enabled/superdoc` |
| 应用监听 | `127.0.0.1:3100`（Fastify）与 `127.0.0.1:3101`（Hocuspocus） |

### 一键发布

```powershell
powershell -ExecutionPolicy Bypass -File deploy\deploy.ps1
powershell -ExecutionPolicy Bypass -File deploy\deploy.ps1 -InstallDeps  # 运行时依赖变化时
```

脚本默认连接 `admin@203.0.113.10`，使用 `~\.ssh\pageberth_deploy_ed25519`。发布前会将服务器当前 `dist/`、`server-dist/`、`package.json` 备份到 `/opt/superdoc-backup/release-<时间>.tgz`；替换后若健康检查失败会自动恢复上一版。`.env` 与 `data/` 不进入发布包。

手动发布时，本地 `pnpm build:all` 后上传 `dist/`、`server-dist/` 与 `deploy/package.json` 为 `/opt/superdoc/package.json`，再重启 `superdoc`。修改 Nginx 后执行 `nginx -t && systemctl reload nginx`。

### 备份、健康检查与恢复

- **自动备份**：`superdoc-backup.timer` 默认每日 03:30 运行 `server-dist/backup.js`，生成 WAL 一致的 SQLite 快照并校验 `integrity_check`；保留最近 14 份（`BACKUP_KEEP`）。手动立即执行：`sudo systemctl start superdoc-backup.service`。
- **健康检查**：`superdoc-healthcheck.timer` 每 2 分钟运行，服务连续失败会尝试重启并记录 syslog。
- **恢复数据库**：`sudo systemctl stop superdoc` → 复制选定备份为 `/opt/superdoc/data/superdoc.db` → 删除旧的 `superdoc.db-wal`、`superdoc.db-shm` → 保持属主 `superdoc:superdoc` → 启动服务并检查 `/api/health` 与登录数据。注意：旧备份的数据库结构会在启动时按对应版本数据迁移；OSS 对象不回滚，恢复后只按数据库 `assets.object_key` 读取。

## 验证记录（v3，2026-12-18）

- `pnpm typecheck`、`pnpm build:all` 通过。
- 隔离 API 冒烟 13 组全通过：初始化、账号创建、个人列表隔离、跨用户访问/修改/删除 404、私有搜索与模板隔离、公开只读且拒绝 edit share、私有图片与分享资源隔离、分享轮换/停用、个人回收站、`moderation_status` 改库封禁/恢复、管理员无全站备份/无密码重置、用户自行改密、移除账号仅删除其个人内容。
- 隔离协同鉴权 8 项全通过：所有者可写、其他成员与系统管理员被拒、匿名私有通道被拒、公开分享强制只读、跨页 token 被拒、旧可编辑分享被拒、封禁页面阻断连接。
- v2 开发库副本迁移验证：角色 1 admin + 15 member、82 个页面全部归属非空、15 个只读分享保留、18 个可编辑分享撤销、`foreign_key_check` 空、`integrity_check=ok`，二次启动幂等。
- 真实 Chrome CDP 验收：普通用户首页只显示自己的文档且无备份入口；私有页面 WebSocket 实时协同同步成功；系统管理员首页看不到他人文档、直接打开他人页面显示不存在；用户管理弹窗仅保留账号类型与移除；公开页面以「只读分享」加载、编辑器只读、实时同步成功、无横向溢出。
