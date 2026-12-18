# SuperDoc

一个类似 Notion、面向 2–3 人小团队的纯网页端多人协同文档（v2），已部署在 **https://qujt.cn**。

## 已实现功能

- **成员与权限**：无公开注册；首次访问 `/setup` 创建管理员（owner）。管理员可添加/移除成员、调整角色（管理员 / 编辑者 / 只读成员）、重置密码。
- **页面管理**：新建、重命名、删除页面，侧边栏拖拽或菜单上移/下移排序；支持深色模式与移动端布局。
- **块编辑器（BlockNote 0.58）**：标题、段落、列表、待办、引用、代码块、表格、分隔线等；输入 `/` 唤起中文斜杠菜单。支持从 Excel / WPS / Google Sheets 复制单元格区域后直接粘贴为**原生可编辑表格**：自动解析剪贴板中的制表符分隔文本（TSV），兼容 `\r\n` 换行、中间空单元格、末尾空列/空行与带引号的多行单元格；在空白段落粘贴会直接转换为表格，在非空段落粘贴会保留原文并在下方插入表格；普通文本、Markdown、网页表格及图片粘贴仍走 BlockNote 默认逻辑。单次最多粘贴 100 行 × 30 列，超出会提示分批粘贴。**反向复制**同样支持：拖选表格单元格区域（或选中表格块）按 `Ctrl/Cmd+C` 时，剪贴板的 `text/plain` 会同步为按行 `\r\n`、按列 `\t` 分隔的 TSV（同时保留 `text/html` 富表格），粘贴到 Excel / WPS / Google Sheets 即按单元格落位；把复制内容再粘贴回 SuperDoc 也会还原为原生表格。普通段落文本复制保持原有纯文本行为。
- **待办清单样式**：`checkListItem` 重做为现代圆角待办行——18px 圆角勾选框，未勾选为浮起描边方框，悬停出现主题色描边与柔光；勾选后以文档主题强调色（`--accent`，浅色 `#d97757` / 深色 `#e28c6c`）渐变填充并弹出白色对勾，已完成文字转为低饱和并带细删除线；整行悬停有淡强调色底，键盘聚焦有主题色焦点环。仍复用 BlockNote 原生复选框，不受样式影响地支持点击、键盘与协同同步；只读分享页保留勾选展示并关闭悬停/指针反馈；导出的独立 HTML 也带同款主题色勾选框样式，且可在本地点击切换预览。
- **文档默认字体**：文档内容区（页面标题、编辑器正文与标题/列表/待办/引用/代码块/表格、投票与图表卡片文字、只读分享页、**编辑器内斜杠命令选择弹窗**）默认使用自托管的免费等宽字体 **Maple Mono CN**（SIL OFL 1.1），由中文网字计划 `@chinese-fonts/maple-mono-cn@2.0.0` 的 `unicode-range` 分片包整理而来，只保留 **Regular 400 / Bold 700 / ExtraBold 800** 三个字重并统一为同一 `font-family: "Maple Mono CN"`，放在 `public/fonts/maple-mono-cn/{400,700,800}/`（共 671 个 woff2 分片，约 24.3 MB，随构建拷贝进 `dist/fonts/`；浏览器按页面实际字形按需下载，常规页面通常只加载几十个分片、约数百 KB）。字体映射：正文 400、正文内加粗与二/三级标题 700、页面标题与文档一级标题 800。正文关闭编程连字（`font-variant-ligatures: none`），代码块/行内代码保留 Maple Mono 连字；斜杠菜单弹窗内的分组标题、条目标题、说明与快捷键提示统一使用 Maple Mono CN。应用外壳（侧边栏、按钮、弹窗、模板选择器、首页）继续使用原有 Inter/系统无衬线字体，不加载文档字体分片。标题输入框会监听字体加载完成与容器宽度变化自动重算高度，避免等宽字形换行后被裁切。独立 HTML 导出保持单文件离线，使用 `"Maple Mono CN", … , monospace` 回退栈（查看者本机有该字体时直接使用，否则落到系统等宽字体）。字体许可文本位于 `public/fonts/maple-mono-cn/OFL.txt` 与 `PACKAGING-MIT.txt`。
- **图片块**：点击图片项后上传 PNG / JPEG / WebP / GIF（≤ 10 MB）。文档内只保存 `assetId` 引用（`superdoc-asset://<id>`），按访问上下文解析为内部或分享图片地址。生产环境上传至阿里云 OSS 私有桶，读取时经鉴权后 302 到 5 分钟有效的预签名 HTTPS 地址。
- **自定义块**：
  - **投票**：页内单选/多选投票，实时统计票数与百分比；每个投票块由工作区管理员/编辑者设置「公开编辑权限」，分为「仅投票」（默认）与「公开编辑」：仅投票模式下可编辑分享访客只能投票、不能修改投票的问题/选项/选择方式；公开编辑模式下访客也可修改投票内容，但不能更改权限设置。管理者切回仅投票时，访客已打开的投票编辑表单会实时关闭；只读成员与只读访客看到禁用态与实时结果，工作区成员始终可编辑投票并调整权限。投票权限随块属性保存在 Yjs 文档中并实时同步。
  - **图表**：ECharts 柱状图、折线图、饼图；可编辑标题、类型与数据行（最多 12 行），随文档实时同步。
  - **提示框**：信息 / 注意 / 成功 / 待办四种语气，内联富文本正文与可编辑标题（直接键入即同步）；编辑者可在标题栏一键切换语气，折叠/展开状态保存在块属性中随文档同步。只读成员与分享访客看到只读标题、无编辑按钮，且可本地展开或折叠而不写回共享文档。
  - **状态徽章**：彩色胶囊标签（灰 / 蓝 / 绿 / 琥珀 / 红），文字直接在徽章内编辑，编辑者点击右侧色点即可换色；只读与只读分享访客不显示配色控件。
  - **进度条**：名称 + 0–100% 完成度，滑块与数值输入实时联动预览；按数值显示未开始 / 进行中 / 已完成，达到 100% 时进度条变为绿色完成态。可编辑分享访客同样可编辑上述三个新块。
  - **检查清单（待办清单卡片）**：斜杠菜单「检查清单」入口替换为卡片式清单块，带**可选的内置标题**（默认「待办清单」，可直接修改；清空后编辑态显示「清单标题（可选）」占位，只读分享与导出中自动省略标题）。清单项直接键入，单项超长自动换行并随宽度/字体加载重算高度；`Enter` 在当前项后新增并聚焦，空项 `Backspace` 删除并回到上一项，`↑/↓` 切换焦点，右侧按钮可追加或悬停删除。勾选框沿用文档主题强调色渐变与白色对勾，已完成项显示删除线；顶部实时显示 `已完成/总数 已完成` 胶囊与进度条，全部完成时进度条与计数切换为绿色完成态。原有原生 `checkListItem` 块保留在 schema 中继续兼容旧文档，新建入口统一使用新清单块；权限模型与投票块一致：工作区成员（owner/editor，即管理者）始终可自由编辑，并在清单标题栏通过蓝色「仅勾选」/ 绿色「公开编辑」权限胶囊打开设置面板切换（两档说明、取消 / 保存权限设置，保存在块属性 `publicEdit` 中随 Yjs 实时同步，面板仅工作区成员可见）。可编辑分享访客在「仅勾选」（默认）下只能勾选 / 取消勾选条目，看到静态标题与条目文本，没有输入框、增删按钮；管理者切到「公开编辑」后访客实时获得完整编辑能力（改标题、改条目文本、勾选、增删），但看不到也不能修改权限设置；管理者切回「仅勾选」时，访客已打开的编辑控件实时收起为只读文本，已新增/修改的内容保留且仍可勾选。只读分享访客与只读成员始终只能查看，所有勾选框禁用。清单标题与各条目文本均进入全文搜索索引；Markdown 导出为标题 + `* [x] / * [ ]` 任务项，独立 HTML 导出为带可选标题与主题色勾选框的清单卡片，JSON 保留完整 props（含 `publicEdit`）。
  - 新块均随 Yjs 实时同步并进入历史版本；全文搜索索引会收录提示框标题与正文、状态文字、进度名称、清单标题与条目文本；Markdown / HTML / JSON 导出均保留对应内容（Markdown 导出为引用块 / 徽章标识 / 列表项 / 任务清单，独立 HTML 含对应样式）。
- **页面模板**：首页与侧边栏提供「从模板新建」入口。内置**空白页面、会议纪要、周报、项目方案、复盘总结**五个起点，选择后创建新页面并自动填入预设块（标题、待办、列表、提示框、状态徽章、进度条等），随后可自由编辑，内容与其他页面一样实时协同并落库。任意页面可在顶栏「导出」菜单选择「保存为模板…」，填写模板名称、新页面标题与简介后保存为**团队模板**；模板列表显示内容块数量，团队模板可由创建者（或 owner）经二次确认删除，删除模板不影响已用其创建的页面。模板快照在客户端与服务端双重净化：剥离块 id 以便复制时生成全新 CRDT 标识，图片等媒体块替换为提示段落（不复制页面私有资源），投票票数清零，提示框恢复展开，服务端只接受白名单块类型并限制单模板 400 块 / 512 KB、最多 50 个团队模板；使用模板时仅当新页面仍为空文档才写入，已有内容绝不覆盖。
- **实时协同**：Yjs + Hocuspocus v4，每页一个 Y.Doc；多人光标、在线头像与连接状态；刷新/重新打开后内容恢复。
- **分享与公开有效期**：每个页面由**文档管理员（页面创建者，`pages.created_by`）**开启 **只读** 或 **可编辑** 分享链接（`/s/<token>`），免登录访问；仅可访问该页内容及该页引用/上传的图片；随时停用或轮换，活跃访客连接立即断开并显示「分享已失效」。文档管理员可为文档设置统一的**公开有效期**（同时约束只读和可编辑分享），到期后公开链接、访客协同与公开图片全部失效，文档从其他成员（包括系统管理员角色 owner，只要不是创建者）的页面列表、全局搜索、历史/编辑接口和协同连接中隐藏，只有文档管理员能继续查看和编辑；文档管理员可随时重新设置未来日期或关闭有效期，原有链接随恢复而重新生效，到期瞬间已打开的访客与非文档管理员页面会自动收起内容。访客的投票与上传会实时同步回工作区。匿名访客使用**浏览器环境指纹 + 本地标识**生成稳定的访客身份（形如 `访客·沉稳麦穗·7E61`，并显示 `Chrome · Windows` 设备标签）：指纹信号包含 Canvas/WebGL 绘制、离屏音频渲染、UA/平台、语言/时区、屏幕尺寸/像素比、CPU 线程数/touch 等，哈希后用于在线头像、光标标签与投票去重。同一浏览器刷新或打开多个标签保持一致并只计一人，不同浏览器配置各自独立；横幅会显示自己的访客标识，悬停在线头像可查看对方名称与设备环境。该标识仅用于协作展示与投票去重，不参与任何服务端权限判断。

## v2 日常使用能力

- **多级页面树**：最多 5 级嵌套（根为第 1 级）。侧边栏可折叠、拖拽到目标页面前/后/作为子页面，或通过菜单「移动到…」调整层级；页面顶部提供完整面包屑与子页面栏，可直接新建子页面。服务端禁止循环父子关系与超深移动。
- **回收站**：删除页面会把整棵子树移入回收站，默认保留 30 天（`TRASH_RETENTION_DAYS`，0 为不自动清理）；可一键恢复整组页面，若原父页面已删除则自动回到顶层。只有 owner 可彻底删除单组或清空回收站，彻底删除会同时清理页面引用的孤儿图片与对象存储文件。
- **全局搜索与命令面板**：按页面标题和正文全文搜索，支持多个关键词空格分隔的 AND 匹配、特殊字符安全转义、命中高亮与页面路径展示。按 `Ctrl/Cmd + K` 或点击侧边栏/首页/页面顶栏的搜索入口打开；支持 `↑` `↓` 选择、`Enter` 打开、`Esc` 关闭；空查询时显示最近编辑页面与快捷操作（新建页面、回收站、owner 的完整备份）。正文索引由服务端在协作者保存时自动维护，启动时回填历史文档。
- **页面导出**：页面顶栏「导出」菜单支持：
  - **Markdown（.md）**：保留标题、列表、表格、图片以及投票选项/票数、图表标题与数据行；
  - **独立网页（.html）**：带完整排版的单文件，可直接打开、分享或打印；
  - **JSON（.json）**：保留完整 BlockNote 块结构、投票与图表原始属性，图片指向应用内地址。
  Markdown 与 HTML 导出会把图片以 data URL 内嵌到文件中，离线也能正常查看。
- **历史版本**：编辑时自动保存版本快照（首次编辑、每隔 5 分钟、最后一位协作者离开页面时；连续相同内容不重复保存），也可在历史版本面板中「保存当前快照」，或在编辑页面按 `Ctrl/Cmd+S` 手动保存当前版本（覆盖浏览器默认的「网页另存为 HTML」，`Ctrl/Cmd+V` 保持粘贴行为）。历史面板的按钮与页面快捷键共享同一个 3 秒前端冷却，避免切换入口绕过限流；服务端另有 2.5 秒限流兜底。在历史面板打开时按 `Ctrl/Cmd+S` 会经由面板保存并立即刷新列表；有未提交的标题修改时会先保存标题，标题保存失败则中止创建快照；正文处于离线/等待同步或保存失败时，手动快照会被拦截并提示等待同步完成。每页默认保留最近 50 个版本。选择任意版本可只读预览，并一键恢复标题与内容；恢复前会自动生成「恢复前备份」，因此恢复操作本身也可撤销。恢复会实时广播给所有在线协作者并立即持久化。viewer 只读成员不显示也不能访问历史版本。
- **自动保存与保存状态**：正文通过 Yjs 协同实时同步，由 Hocuspocus 自动落库（停止输入约 1 秒后落库；持续输入时以 5 秒为上限周期性落库检查点，可通过 `COLLAB_DEBOUNCE_MS` / `COLLAB_MAX_DEBOUNCE_MS` 调整；实时协同消息仍逐次即时转发），标题输入停止 600ms 后自动提交，均不需要按 `Ctrl/Cmd+S`；手动保存只额外生成一个历史版本快照，不替代自动保存。顶栏保存状态由两个独立通道汇总，并按实际操作阶段区分：本地输入进行中及防抖等待窗口内显示「编辑中…」（此时尚未提交落库）；停顿到落库窗口后才切到「正在保存…」等待服务端确认；收到确认后恢复「已保存」。标题输入同样先显示「编辑中…」，600ms 防抖到期真正发出 PATCH 时才显示「正在保存…」。正文以服务端 SQLite 提交成功后广播的落库回执为准，回执同时带回服务端 `updatedAt`，避免客户端时钟偏差或断线时误报「已保存」；标题以 PATCH 响应为准，较旧的乱序响应不会覆盖较新的标题或让更新时间倒退。标题修改（PATCH）与历史恢复都会向同一页面的在线协作者广播元数据，其他端即时更新标题、最后更新时间与侧栏名称。离线且有未同步正文时显示「等待同步…」并保留原更新时间，重连落库后恢复「已保存」；保存失败保持「保存失败」直到该通道恢复（标题失败不会被正文成功掩盖，并会在浏览器恢复联网时自动重试）；断网或协同连接中断时页面顶部会显示常驻提醒横幅「当前修改仅暂存在本页、尚未保存到服务器，请勿刷新或关闭页面」，恢复连接后自动消失；不做 IndexedDB 离线缓存，断网时刷新或关闭页面导致的未同步修改会丢失。全站启用**统一的未保存离开确认**：页面标题、正文、可编辑分享中的正文或侧边栏就地重命名只要存在尚未确认保存的本地修改（编辑中、保存中、等待同步或保存失败），浏览器刷新、关闭标签页或跳往外部地址时会弹出原生离开确认；服务端确认落库、保存完成或草稿恢复为原值后自动解除，仅他人修改尚未落库不会触发。仅初次打开页面或重连补同步不会误刷新时间；相对时间每 15 秒自动跳动。
- **一键完整备份**：owner 在侧边栏点击「下载完整备份」，或在命令面板执行同名操作，即可通过 `/api/backup` 生成并下载 WAL 一致的 SQLite 单文件备份；服务器同时在 `data/backups` 保留最近 12 份手动/接口备份。备份包含成员、页面、历史版本、Yjs 文档、索引、分享与资产元数据；图片二进制位于 OSS 私有桶，需结合对象存储另行备份（对象键在数据库 `assets.object_key` 中）。

## 技术栈

- 前端：React 19、TypeScript、Vite 7、BlockNote 0.58（Mantine 9 皮肤）、ECharts 6、lucide-react、react-router-dom 7；文档字体为自托管 Maple Mono CN（Regular 400 / Bold 700 / ExtraBold 800，OFL 1.1）
- 服务端：Node.js 22、Fastify 5、`@fastify/multipart`、`@fastify/static`、Hocuspocus 4、Yjs、better-sqlite3（WAL）、ali-oss 6
- 生产：宿主机 Nginx + 现有 Certbot 证书、systemd（专用 `superdoc` 用户，内存上限 560M）、阿里云 OSS（`example-oss-bucket`，`cn-qingdao`）

## 目录结构

```
server/                 TypeScript 服务端（config / db / security / storage / collab / ytext / index / backup-cli）
src/                    React 前端
  editor/               BlockNote 封装、投票块、图表块、导出辅助
  pages/                落地页、登录/初始化、工作区、页面、分享页
  components/           侧边栏、成员/分享/回收站/历史版本/命令面板、通用 UI
  exporters.ts          Markdown / HTML / JSON 导出、整站备份下载
deploy/                 生产部署配置（运行时 package.json、systemd unit/timer、健康检查脚本、一键发布脚本、Nginx vhost）
docs/技术选型.md         选型与设计记录（文首有最终实现差异说明）
```

## 本地开发

```powershell
pnpm install
pnpm dev            # 同时启动 Fastify (3100) 与 Vite (5173)
```

或构建后由 Fastify 单进程提供页面：

```powershell
pnpm build:all      # tsc + vite build + esbuild 服务端（index.js 与 backup.js）到 server-dist/
$env:NODE_ENV='development'; $env:PUBLIC_ORIGIN='http://localhost:3100'; node server-dist/index.js
```

首次打开 `http://localhost:3100/setup` 创建管理员。默认使用本地磁盘存储图片（`data/uploads`）；设置 `STORAGE_DRIVER=oss` 并配置 `.env` 中的 OSS 参数即可切换到对象存储。环境变量见 [.env.example](.env.example)。

## 生产部署

| 项目 | 路径 / 值 |
|---|---|
| 访问地址 | https://qujt.cn （首次使用访问 https://qujt.cn/setup 创建管理员） |
| 应用目录 | `/opt/superdoc`（`dist/`、`server-dist/`、`node_modules/`） |
| 运行配置 | `/opt/superdoc/.env`（root:root 600，由 systemd 读取） |
| 数据目录 | `/opt/superdoc/data`（`superdoc:superdoc` 750，SQLite `superdoc.db`） |
| systemd | `/etc/systemd/system/superdoc.service`，服务名 `superdoc` |
| Nginx | `/etc/nginx/sites-available/superdoc` → `sites-enabled/superdoc` |
| 原博客配置备份 | `/opt/superdoc-backup/example-blog.before-superdoc.bak`（`sites-available/example-blog` 仍保留） |
| 应用监听 | `127.0.0.1:3100`（Fastify）与 `127.0.0.1:3101`（Hocuspocus） |

### 一键发布

在项目根目录执行：

```powershell
powershell -ExecutionPolicy Bypass -File deploy\deploy.ps1              # 构建、上传、替换、启动并做健康检查
powershell -ExecutionPolicy Bypass -File deploy\deploy.ps1 -InstallDeps # 运行时依赖有变化时额外在服务器安装生产依赖
```

脚本默认连接 `admin@203.0.113.10`，使用 `~\.ssh\pageberth_deploy_ed25519`（可用 `-Server`、`-KeyPath` 覆盖）。发布前会把服务器当前 `dist/`、`server-dist/`、`package.json` 打包保存到 `/opt/superdoc-backup/release-<时间>.tgz`；替换后若 `/api/health` 在 10 秒内未返回 `ok:true`，会自动恢复上一版并重启。`.env` 与 `data/` 不进入发布包，不会被覆盖。

手动发布步骤（本地构建后上传，不在服务器上跑 Vite/TS 编译）：

1. 本地 `pnpm build:all`。
2. 打包 `dist/`、`server-dist/`（含 `index.js` 与 `backup.js`）与 `deploy/package.json` 为 `package.json`。
3. 如运行时依赖变化，在 `/opt/superdoc` 执行 `sudo env npm_config_cache=/tmp/superdoc-npm-cache npm install --omit=dev --no-audit --no-fund --registry=https://registry.npmmirror.com`。
4. 替换 `/opt/superdoc/dist`、`/opt/superdoc/server-dist`，保持 root 只读、`/opt/superdoc/data` 归 `superdoc`；执行 `sudo systemctl restart superdoc`。
5. 配置参考 [deploy/superdoc.service](deploy/superdoc.service)、[deploy/superdoc-backup.service](deploy/superdoc-backup.service)、[deploy/superdoc-healthcheck.service](deploy/superdoc-healthcheck.service) 与 [deploy/superdoc.nginx.conf](deploy/superdoc.nginx.conf)；修改 Nginx 后执行 `sudo nginx -t && sudo systemctl reload nginx`。

> 说明：`superdoc.service` 的 `RestrictAddressFamilies` 必须包含 `AF_NETLINK`，否则 `ali-oss` 依赖的 `address` 在加载时调用 `os.networkInterfaces()` 会失败。systemd `EnvironmentFile` 的变量对进程可见，进程用户无需直接读取 `.env`。

常用运维命令：

```bash
sudo systemctl status superdoc
sudo journalctl -u superdoc -n 80 --no-pager
sudo systemctl restart superdoc
curl -sS https://qujt.cn/api/health
systemctl list-timers 'superdoc-*'
sudo journalctl -u superdoc-backup -n 30 --no-pager
sudo certbot renew --dry-run --cert-name qujt.cn --no-random-sleep-on-renew
```

协作卡顿排查：服务端默认输出 `[diag]` 结构化诊断日志（每 15 秒一行样本：CPU、cgroup 内存、事件循环延迟、GC 次数、协作流量/发送队列、房间更新与 SQLite checkpoint 耗时，超阈值即时告警），owner 可通过 `GET /api/diagnostics` 查看上次心跳与最近告警。字段解释、阈值环境变量与排查步骤见 [docs/诊断日志与卡顿排查.md](docs/诊断日志与卡顿排查.md)。

### 自动备份、健康检查与恢复

- **每日自动备份**：`superdoc-backup.timer` 每天 03:30（`Persistent=true`，错过会补跑）触发 `superdoc-backup.service`，以 `superdoc` 用户运行 `server-dist/backup.js`，用 SQLite Online Backup API 生成 WAL 一致的 `data/backups/superdoc-auto-YYYYMMDD-HHmmss.sqlite`，随后执行 `PRAGMA integrity_check`，校验失败会删除坏文件并以非零退出。默认保留最近 14 份自动备份（`BACKUP_KEEP`）。安装/更新 timer：

  ```bash
  sudo install -m 644 deploy/superdoc-backup.service deploy/superdoc-backup.timer /etc/systemd/system/
  sudo systemctl daemon-reload
  sudo systemctl enable --now superdoc-backup.timer
  sudo systemctl start superdoc-backup.service
  sudo journalctl -u superdoc-backup -n 20 --no-pager
  ```

- **健康检查自愈**：`superdoc-healthcheck.timer` 每 2 分钟运行 `deploy/healthcheck.sh`（安装到 `/usr/local/bin/superdoc-healthcheck.sh`，root 拥有、755）。本地 `/api/health` 连续两次失败后重启 `superdoc` 并等待恢复，事件写入 syslog（`journalctl -t superdoc-healthcheck`）。手动验证：`sudo systemctl start superdoc-healthcheck.service && sudo journalctl -u superdoc-healthcheck -n 10 --no-pager`。
- **手动/API 备份**：页面侧边栏 owner「下载完整备份」或命令面板同名动作会调用 `GET /api/backup`，服务器把快照存到 `data/backups/superdoc-backup-*.sqlite`（保留最近 12 份）并作为下载返回。也可在服务器执行 `sudo systemctl start superdoc-backup.service` 立即生成一份自动命名备份。
- **恢复数据库**：先停服务 `sudo systemctl stop superdoc`；把选定的 `.sqlite` 备份复制为 `/opt/superdoc/data/superdoc.db`，并移除旧的 `superdoc.db-wal`、`superdoc.db-shm`；保持 `superdoc:superdoc 640`（或目录默认权限）；`sudo systemctl start superdoc`；确认 `/api/health` 与登录数据。恢复后 OSS 图片仍按数据库中 `assets.object_key` 读取，因此 OSS 对象本身不要清理。

### 数据位置与恢复注意

- 结构化数据与 Yjs 快照都在 `/opt/superdoc/data/superdoc.db`（WAL 模式）。建议用 `sqlite3 .backup` 或停服后复制 `superdoc.db*`；不要只复制主文件而漏掉 `-wal`。
- 图片对象在 OSS 桶 `example-oss-bucket` 的 `assets/` 前缀下；数据库 `assets.object_key` 记录对应关系。生产 RAM 用户仅授予 `PutObject / GetObject / DeleteObject`，未授予列举权限。

## 验证记录

- 本地 API 冒烟：57/57 通过（初始化、登录、成员角色、页面 CRUD 与排序、图片魔法字节校验、分享生命周期与越权访问）。
- 本地浏览器端到端：管理员创建成员 → 只读成员被阻止编辑 → 编辑者双向实时协同 → 投票/三种图表/图片上传与刷新恢复 → 只读分享与可编辑访客（投票、上传、双向同步）→ 停用/轮换后访客立即收到「分享已失效」，新链接可用。
- 深色模式与 390px 移动端：无横向溢出。
- 生产验收（https://qujt.cn）：完成初始化、WSS 协同、OSS 上传回显、刷新后持久化、同源只读分享；测试数据随后已清空，当前为待初始化的全新状态。
- **v2 回归**：
  - 后端专项 `v2-api.mjs`：49/49 通过——多级移动/循环拦截/深度上限、viewer/editor/owner 各接口权限、回收站子树删除/恢复/父页已删回顶层/彻底删除级联与本地资产文件清理、搜索特殊字符与多词匹配、历史版本创建/恢复及恢复前备份、整站 SQLite 备份下载与文件头校验。
  - 浏览器端到端：命令面板（Ctrl+K、最近页面、正文与标题搜索、高亮、↑↓/Enter/Esc、多词 AND、`%` 转义、移动端 390px 无横向溢出）；三种页面导出文件内容校验（Markdown 保留投票选项/票数与图表数据；HTML 离线可显示内嵌图片；JSON 块结构完整）；历史版本自动快照/手动快照/旧版预览/恢复实时收敛到在线编辑器/刷新持久化/用恢复前备份撤销恢复；回收站 UI 恢复与彻底删除。
  - 生产 v2 验收（2026-12-17，https://qujt.cn）：从全新状态完成初始化 → 实时协同写入与 OSS 图片上传 → Ctrl+K 正文搜索命中并高亮 → Markdown/HTML 导出均将 OSS 图片内嵌为 data URL（约 152 KB / 308 KB）且浏览器控制台无报错 → 自动历史快照预览正常 → owner 一键下载 SQLite 备份并通过 `integrity_check`。验收后已清空生产数据库、备份中的测试数据并删除测试 OSS 对象，`/api/auth/status` 恢复 `needsSetup:true`。`superdoc-backup.timer` 与 `superdoc-healthcheck.timer` 均已启用并试跑成功；空库基线自动备份为单文件（无残留 `-shm`/`-wal`），`integrity=ok`、`pages=0 users=0 versions=0`。
  - **P0 新组件与页面模板（2026-12-18，本地 dev + 真实 Chrome CDP）**：
    - 新块端到端：斜杠菜单插入提示框 / 状态徽章 / 进度条 → 提示框输入正文、切换注意语气、修改标题、折叠与展开 → 状态徽章改字并换绿色 → 进度条用滑块/数值改为 72% 与 100% 并出现完成态 → 等待落库回执后整页刷新，类型、语气、标题、正文、颜色、进度全部恢复；`/api/search` 能按提示框标题、正文、状态文字、进度名称命中页面；控制台与页面异常均为 0。
    - 模板端到端：首页与侧边栏入口打开选择器（5 张内置卡片 + 团队模板分区）；使用内置「周报」创建页面，标题为「周报」，12 个块完整渲染（状态徽章、60% 进度条、待办、提示框「需要协助」等），刷新后仍在；在「导出」菜单把该页另存为团队「团队周报模板」，选择器即时可见并再次生成新页面（12 块、块 id 全部唯一、刷新后仍在）；二次确认删除模板后模板列表为空，已创建页面不受影响。服务端净化断言通过：投票票数清零、图片块替换为说明段落、未知块保留可读子块、非法颜色/越界进度归一化、空名称/空块返回 400、未登录访问返回 401。
    - 导出与分享：Markdown 含 `> **【注意】发布提醒：**…`、状态标识与进度摘要；独立 HTML 含 callout/status/progress 导出样式，在全新标签页离线打开渲染正常（注意语气背景、绿色徽章、100% 完成进度条）；JSON 完整保留三个新块 props；只读分享页正常显示三个新块且不出现编辑控件，访客本地折叠不会写回文档；可编辑分享访客切换提示框语气、徽章颜色并修改进度为 50%，owner 端实时收到；深色主题截图核对通过；390px 移动端无横向溢出（文档宽度 390）。
  - **待办清单美化（2026-12-18，本地 dev + 真实 Chrome CDP）**：实测未勾选框 18×18、圆角 6px、描边取自 `--line-strong`、白底 `--bg-elevated`；勾选框边框与渐变填充取自主题 `--accent`（浅色为 `rgb(217,119,87)`、深色切换为 `rgb(226,140,108)`），`:checked` 状态下白色对勾伪元素 `opacity:1` 且旋转缩放到位；原生 `<input type="checkbox">` 以 18×18 透明层覆盖、保持可点击可聚焦；悬停出现淡主题色行底、描边与 3px 柔光；点击未勾选行后 `data-checked=true` 且勾选框变为主题色，再点一次恢复未勾选并落库为「已保存」；已完成文字变低饱和并带 1.25px 删除线；浅色 / 悬停 / 深色 / 390px 移动端截图核对正常且无横向溢出；独立 HTML 导出在全新标签页打开，三个勾选框均 18px 圆角、已勾选项显示主题色渐变与白色对勾，本地点击可即时切换删除线。
  - **Maple Mono CN 文档字体（2026-12-18，本地 dev + 真实 Chrome CDP）**：`document.fonts` 实测 `Maple Mono CN` 的 400 / 700 / 800 三套真实字重均加载成功（周报页首屏 32 个分片、传输约 712.5 KB；671 条 `@font-face` 规则全部本地同源）；页面标题计算样式为 `"Maple Mono CN"` / 800，编辑器正文 400、二级标题 700，待办/投票/进度/提示框均继承文档字体，正文 `font-variant-ligatures: none`；应用外壳 body/首页/侧边栏/导出按钮/模板选择器仍为 Inter 字体栈且首页不请求任何 woff2。发现并修复长混合标题在 390px 下因刷新/字体加载后字宽变化被裁切的问题：标题输入框 55px → 78px 自动换行完整显示；`P0组件验收-1797600099344` 桌面单行、手机两行均无裁切；浅色、深色、390px 移动端、投票/图表/图片混合页截图核对正常且无横向溢出；只读分享页标题 800 与正文/清单字体正确、顶部角色胶囊仍为 UI 字体；独立 HTML 导出的字体栈含 Maple Mono CN 与 monospace 回退，离线打开排版、勾选框与标题字重正常。`pnpm typecheck` / `pnpm build:all` 通过。
  - **斜杠菜单字体 + 清单卡片（2026-12-18，本地 dev + 真实 Chrome CDP）**：斜杠弹窗内所有文本节点计算字体统一为 Maple Mono CN，菜单仅保留一个「检查清单」入口且位于原「基础」分组；插入后标题默认「待办清单」、标题占位「清单标题（可选）」、首项自动聚焦。实测连续键入 3 条事项、`Enter` 新增并聚焦、按钮追加、删除末项后焦点回到上一项、清空标题仍保留清单并显示可选占位、恢复标题、长事项桌面 48px / 手机 72px 自动换行无裁切；勾选 1/3、2/3、3/3 时进度条 33% / 67% / 100% 且全部完成切绿色完成态，取消后回到 2/3 与 67%；刷新后标题、三条文本、完成状态与长项高度全部恢复；`/api/search` 命中清单标题与条目文本。导出 Markdown 含 `### 发布前检查清单` 与 `* [x] / * [ ]` 任务项，HTML 离线打开显示带标题卡片、3 个 18px 主题色勾选框（2 个已勾选、删除线正常），JSON 保留完整 props。内置「周报」模板新建页面直接生成「本周完成事项 2/2」与「进行中事项 0/1」两张清单卡片并落库，服务端模板净化对清单条目类型/上限校验通过。只读分享页标题为 `H3`、无输入框/增删按钮、3 个勾选框全部禁用且显示 2/3 已完成。深色主题与 390px 移动端截图正常、无横向溢出，浏览器控制台零错误。
  - **清单权限：仅勾选 / 公开编辑（2026-12-18，本地 dev + 真实 Chrome CDP）**：管理者默认看到蓝色「仅勾选」权限胶囊，点击展开设置面板（仅工作区成员可见，含两档说明、取消/保存权限设置）。只读分享访客：标题静态、无输入框/增删按钮、3 个勾选框全部禁用。可编辑分享访客在默认「仅勾选」下：静态标题与条目文本、无标题/条目输入框与增删按钮，3 个勾选框可点击；访客勾选第三项后双方实时变为 `3/3 已完成` 并进入绿色完成态，取消勾选回到 `2/3` 且 owner 端同步。owner 保存为「公开编辑」后：访客页面无需刷新实时出现标题输入框、3 个条目输入框、添加按钮与 3 个删除按钮且仍无权限设置按钮；访客修改标题、追加已有条目文字并新增第四条后，owner 端实时看到新标题、新条目文本、4 条事项与 `2/4 已完成`。owner 切回「仅勾选」后：访客编辑控件实时收起为静态文本并保留已保存的新内容，4 个勾选框仍可切换并实时同步 `3/4 → 2/4`。最终设为「公开编辑」并等待落库，owner 整页刷新及全新访客会话重新打开后均恢复「公开编辑」权限、修改后的标题与 4 条事项。服务端模板净化保留 `publicEdit`；390px 移动端在权限胶囊与设置面板展开时均无横向溢出；两端控制台零错误。
