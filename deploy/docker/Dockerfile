# SuperDoc 自托管镜像。
# 注意：这里刻意不写 `# syntax=docker/dockerfile:1`。该指令会让 BuildKit 在构建前额外联网拉取
# docker/dockerfile 前端镜像；在离线内网或仅能访问镜像加速器的环境里，这一步会先于基础镜像失败。
# 本文件只用到 Docker 内置的稳定语法，去掉后构建只依赖基础镜像与依赖源，可复现性更好。
# 构建上下文是仓库根目录：docker build -f deploy/docker/Dockerfile -t superdoc:local .
# 一般不需要直接调用，交给 deploy/docker/compose.yaml 即可。

ARG NODE_IMAGE=node:22-bookworm-slim

# ───────────────────────── 构建阶段：安装依赖、编译前端与服务端 ─────────────────────────
FROM ${NODE_IMAGE} AS build

ARG PNPM_VERSION=12.4.1
# 镜像内全局安装 pnpm 使用的 npm registry。网络受限时可在构建参数里换成可达的镜像源
# （例如 https://registry.npmmirror.com）；项目依赖安装仍遵守仓库 .npmrc。
ARG NPM_REGISTRY=https://registry.npmjs.org/
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true

# 安装与仓库版本一致的 pnpm。镜像不需要 C++ 工具链：
# pnpm-workspace.yaml 已允许 esbuild 的安装脚本，并跳过 better-sqlite3 的 node-gyp 重建——
# 后者随包自带 N-API 预编译二进制（prebuilds/linux-{x64,arm64}.node），可直接在 Debian glibc 上加载。
RUN npm install -g pnpm@${PNPM_VERSION} --registry=${NPM_REGISTRY} --no-audit --no-fund

WORKDIR /app

# 先只拷贝依赖清单，让 Docker 层缓存命中：只改业务代码时不会重新安装依赖。
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm install --frozen-lockfile

COPY . .
# dist/（前端静态资源）与 server-dist/（index.js + backup.js）都在这里生成；
# 随后剔除构建期依赖，只保留运行期依赖。
RUN pnpm build:all && pnpm prune --prod

# ───────────────────────── 运行阶段：只带运行所需文件 ─────────────────────────
FROM ${NODE_IMAGE} AS runtime

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3100 \
    COLLAB_PORT=3101 \
    DATA_DIR=/app/data \
    NODE_OPTIONS=--max-old-space-size=384

WORKDIR /app

# 运行期只需要四样东西：package.json（type: module）、node_modules、server-dist、dist。
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/server-dist ./server-dist
COPY --from=build --chown=node:node /app/dist ./dist
COPY deploy/docker/entrypoint.sh /usr/local/bin/superdoc-entrypoint

RUN chmod 0755 /usr/local/bin/superdoc-entrypoint \
 && mkdir -p /app/data/uploads /app/data/backups \
 && chown -R node:node /app/data

# 非 root 运行。Hocuspocus 只监听容器内 127.0.0.1:3101，对外只需要暴露 3100。
USER node
EXPOSE 3100
VOLUME ["/app/data"]

# 不依赖 curl/wget：用 Node 22 自带的 fetch 探测 /api/health。
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3100) + '/api/health').then(r => r.json()).then(j => process.exit(j && j.ok ? 0 : 1)).catch(() => process.exit(1))"]

ENTRYPOINT ["/usr/local/bin/superdoc-entrypoint"]
CMD ["node", "server-dist/index.js"]
