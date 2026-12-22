# 墨读 GoRead —— 多阶段生产镜像
# 构建：docker compose build（或 docker build -t goread:local .）
# 运行：node dist/server/index.js（需要 Node >= 22.13，因为使用内置 node:sqlite）

# =============================================================================
# 阶段 1：builder —— 安装全部依赖（含 devDependencies）并构建前后端
# =============================================================================
FROM node:24-bookworm-slim AS builder

WORKDIR /app

# 构建阶段（npm ci + Vite + tsup）比运行时更吃内存，放宽 V8 堆上限；
# 目标机可用内存较低时，请先按 docs/DEPLOYMENT.md 增加 swap 或换机器构建。
# 注意：这里不能设置 NODE_ENV=production，否则 npm ci 会跳过 devDependencies。
ENV NODE_OPTIONS=--max-old-space-size=1024

# 先只复制依赖清单，最大化利用 Docker 层缓存：源码变了但依赖没变时不必重新 npm ci
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# 复制构建所需源码；.dockerignore 已排除 node_modules、dist、data、.env、tests 等
COPY . .

# 产出：
#   dist/client —— Vite PWA 前端（含 public/ 下的 pdfjs、sw.js、manifest、icons、offline.html）
#   dist/server/index.js —— tsup 构建的 Node ESM 后端（node:sqlite 的 node: 前缀由 tsup.config.ts 保留）
RUN npm run build

# =============================================================================
# 阶段 2：runtime —— 只保留生产依赖与 dist 产物，不带源码、不带 devDependencies
# =============================================================================
FROM node:24-bookworm-slim AS runtime

WORKDIR /app

# OCI labels: link the GHCR package to this repository and record its source.
LABEL org.opencontainers.image.source="https://github.com/windf1y/goread" \
      org.opencontainers.image.title="GoRead" \
      org.opencontainers.image.description="自托管、多格式、多端同步的私人小说阅读器"

ENV NODE_ENV=production \
    PORT=8787 \
    HOST=0.0.0.0 \
    DATA_DIR=/data \
    MAX_UPLOAD_MB=100 \
    NODE_OPTIONS=--max-old-space-size=384

# package.json 必须保留：其中的 "type": "module" 决定 dist/server/index.js 以 ESM 方式加载。
COPY package.json package-lock.json ./

# 只安装 dependencies。项目没有需要执行安装脚本的运行时依赖，--ignore-scripts 更安全也更快。
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
    && npm cache clean --force

# 只复制构建产物：dist/client（前端 PWA + public 静态资源）与 dist/server（后端 bundle）
COPY --from=builder /app/dist ./dist

# 不带 .map（sourcemap 内嵌 TS 源码，运行时不需要），保持运行时镜像干净
RUN rm -f dist/server/*.map

# 数据目录归 node 用户（UID/GID 1000）所有。
# 首次挂载空的命名卷 goread-data 时，Docker 会把镜像中 /data 的属主复制进卷，
# 因此以 node 用户运行的进程可以直接写入 /data。
# 若改用宿主机目录映射（./data:/data），请先在宿主机执行：chown -R 1000:1000 ./data
RUN mkdir -p /data && chown -R node:node /data

# 以非 root 用户运行（node:24-bookworm-slim 内置 node 用户，UID/GID 1000）
USER node

# 仅作说明；实际端口由 .env 的 GOREAD_PORT 映射到宿主机
EXPOSE 8787

# 健康检查（容器内 node fetch /api/health）定义在 docker-compose.yml；
# init: true 也由 Compose 注入（tini 负责转发 SIGTERM 与回收僵尸进程）。
CMD ["node", "dist/server/index.js"]
