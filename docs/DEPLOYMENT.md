# 灯下 GoRead Linux 部署指南

这份文档面向第一次部署的用户：照着一节节复制命令，就能在 Linux 服务器上把「灯下 GoRead」跑起来，并用 Windows 10 电脑和华为手机访问。

- 默认部署方式：**Docker Compose 单容器**。默认使用 GitHub Actions 在 runner 上构建、冒烟并发布到 GitHub Container Registry（GHCR）的预编译镜像；**服务器只拉取镜像，不安装 Node/npm，也不在本地编译**，适合 2 核 2GB 小主机。
- 默认访问方式：`http://<服务器局域网 IP>:8787`。
- 所有数据（书库、原文、封面、笔记、进度、阅读统计）都在 Docker 命名卷 **`goread-data`** 里，升级不会丢。
- 本文命令默认在项目目录（例如 `/opt/goread`）下执行；如果提示 Docker 权限不足，请在命令前加 `sudo`。

> ## ⚠️ 先读：安全提醒
>
> **灯下默认开启「访问校验」，但它不是账号系统。** 没有用户名、注册或用户列表，只有一道共享的校验口令（至少 8 位，加盐 `scrypt` 哈希存储）。首次启动或从旧版本升级后第一次打开网页，需要先设置校验口令；设置前所有数据接口返回 `401 SETUP_REQUIRED`，书库数据不会被改动。
>
> - **访问校验解决“谁能进书房”，HTTPS 解决“传输会不会被窃听”。** 公网使用时请按 [HTTPS 反向代理与安全](#8-https-反向代理与安全可选) 配好 HTTPS，并让 8787 只监听 `127.0.0.1` 或在防火墙/安全组里禁止直接公网访问；也可以再叠加 Caddy/Nginx Basic Auth、VPN 或 Cloudflare Access。
> - 新部署在设置口令前是未初始化状态，请启动后尽快完成首次设置，不要长时间把未初始化实例暴露在公网。
> - 这是单用户/家庭共享口令级别的校验：知道口令或持有有效会话的人都能访问同一份书库，不是多用户隔离系统。
> - Android App（可选）使用同一道校验口令，并支持在已校验网页端生成一次性二维码扫码校验，详见 **[Android 使用与构建说明](ANDROID.md)**。
> - 备份文件里包含全部书籍与笔记，请同样妥善保管。
>
> 另外：**PDF 预览依赖浏览器**（由浏览器里的 PDF.js 渲染，服务器只保存原文件），不兼容的旧浏览器可能无法显示，详见[常见问题](#pdf-预览打不开或很卡)。

---

## 目录

1. [部署前准备](#1-部署前准备)
2. [方式 A：一键脚本（推荐）](#2-方式-a一键脚本推荐)
3. [方式 B：手动 Docker Compose](#3-方式-b手动-docker-compose)
4. [验证部署](#4-验证部署)
5. [Windows 10 与华为手机访问 / 添加到主屏幕](#5-windows-10-与华为手机访问--添加到主屏幕)
6. [配置说明（.env）](#6-配置说明env)
7. [上传大小与内存风险（MAX_UPLOAD_MB）](#7-上传大小与内存风险max_upload_mb)
8. [HTTPS 反向代理与安全（可选）](#8-https-反向代理与安全可选)
9. [数据备份、恢复与迁移](#9-数据备份恢复与迁移)
10. [升级](#10-升级)
11. [常见问题](#11-常见问题)
12. [常用命令速查](#12-常用命令速查)

---

## 1. 部署前准备

### 1.1 环境要求

| 项目 | 要求 / 建议 |
| --- | --- |
| 系统 | Linux x86_64，推荐 Ubuntu 22.04/24.04、Debian 12 等带 **systemd** 的主流发行版 |
| 权限 | `root` 或可用的 `sudo` 账号（用于安装 Docker、启动服务） |
| CPU / 内存 | 2 核 2GB 即可运行；默认部署只拉取预编译镜像，不在服务器构建（运行时容器上限 512MB） |
| 磁盘 | 建议至少 10GB 可用（镜像约 1GB 级，书库和上传另算；40GB 磁盘足够） |
| 网络 | 安装 Docker 需能访问 `get.docker.com`；部署需能访问 `ghcr.io` 拉取预编译镜像。服务器不需要访问 npm registry |
| 端口 | 默认 `8787/tcp`；如加 Caddy/Nginx，再放行 `80/443` |
| 浏览器 | Windows 10 用 Chrome/Edge；华为手机用 EMUI 自带浏览器（Chromium 内核）或 Chrome |

部署完成后，服务器上会多出：

- GHCR 镜像 `ghcr.io/windf1y/goread:latest`（也可固定到某个 `sha-<7 位提交号>` 标签；运行时**不含** devDependencies 与源码）
- 容器 `goread`（单进程 Node，`init: true`，`restart: unless-stopped`，内存上限 512MB，CPU 上限 1.5 核）
- 数据卷 `goread-data`，挂载到容器内 `/data`
- Docker 日志：单文件最大 10MB、最多保留 3 个（自动轮转）

### 1.2 先检查一下服务器

```bash
uname -m                      # 应为 x86_64
free -h                       # 看可用内存与 Swap
df -h /                       # 看根分区剩余空间
sudo ss -ltnp | grep ':8787' || echo '8787 端口空闲'
```

### 1.3 低内存机器：服务器只拉取预编译镜像

2 核 2GB 服务器**不需要构建镜像**。默认的 `docker-compose.yml` 不包含 `build`，`./deploy.sh` 也只执行 `docker compose pull` 与 `docker compose up -d --no-build`：镜像里的 Node.js、后端和前端资源由 GitHub Actions 的 `ubuntu-latest` runner 构建、通过冒烟测试后推送到 GHCR。服务器只需有访问 `ghcr.io` 的网络和放镜像的磁盘空间，不需要安装 Node/npm，也不需要为构建增加 swap。**运行时**容器仍限制为 512MB（Node 堆上限 384MB），不会吃满整机。

以下步骤仅在**开发机/CI 要从源码本地构建**（可选，不推荐 2GB 服务器）时才需要：

1. 使用构建覆盖文件：`docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build`
2. 本地构建（`npm ci` + `npm run build`）不受容器 `mem_limit: 512m` 约束，可能临时需要 1GB 以上内存。内存不足时按需增加 2GB swap：

```bash
free -h
# 如果没有 swap 或 Swap 很小，建议加一个 2GB 的 swapfile（一次性操作）
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
free -h                       # 确认 Swap 已生效
```

> 若 `fallocate` 报错（少数文件系统不支持），可改用：`sudo dd if=/dev/zero of=/swapfile bs=1M count=2048 status=progress`，再执行后面的 `chmod` / `mkswap` / `swapon`。
> 默认部署不需要加 swap；本地构建失败的处理见[镜像拉取失败 / 本地源码构建内存不足](#镜像拉取失败--本地源码构建内存不足)。

---

## 2. 方式 A：一键脚本（推荐）

从 GitHub 公开仓库直接克隆到服务器，例如 `/opt/goread`（也可以 `scp`、SFTP 或云面板上传解压；若当前用户对 `/opt` 没有写权限，可克隆到家目录，并把下文的 `/opt/goread` 换成实际目录）：

```bash
git clone https://github.com/windf1y/goread.git /opt/goread
cd /opt/goread
chmod +x deploy.sh
./deploy.sh
```

脚本会依次做这些事（**不会**删除数据卷，不会在服务器编译，也不会执行任何重置操作）：

1. 检查 `docker` 与 `docker compose`（仅支持 Compose v2）。
2. 如果没装 Docker：检测 root/sudo，缺少 curl/wget 时先装下载工具，然后用官方 `https://get.docker.com` 脚本安装 Docker，启动并 `enable` 开机自启。
3. 如果没有 `.env`，从 `.env.example` 复制生成（已有 `.env` 不会被覆盖）。
4. 执行 `docker compose pull goread` 从 GHCR 拉取 GitHub Actions 构建好的预编译镜像，再 `docker compose up -d --no-build` 启动容器（不在服务器执行 `npm ci`、Vite 或 `docker build`）。
5. 轮询 `/api/health`（curl、wget 或 `docker inspect` 健康状态互为兜底），最多等约 120 秒。
6. 成功后打印**本机 / 局域网访问地址**、数据卷位置和常用命令。

成功后大致会看到：

```text
[完成] 服务已通过健康检查（http://127.0.0.1:8787/api/health）。

════════════ 灯下 GoRead 部署完成 ════════════
访问地址
  本机：    http://127.0.0.1:8787
  局域网：  http://192.168.1.50:8787   （同一 Wi-Fi / 局域网内的电脑、手机用这个地址）
...
```

说明：

- 脚本在需要时可能提示输入 `sudo` 密码（安装 Docker，或当前用户不在 `docker` 组时调用 Docker）。
- 如果当前用户没有 sudo 权限，请改用 `sudo ./deploy.sh`，或让管理员把用户加入 `docker` 组：`sudo usermod -aG docker "$USER"`，重新登录后再运行（脚本本身不需要一直用 root）。
- 脚本只支持 Linux；Windows 请用 WSL2，macOS/其他系统请用手动 Compose。
- 若系统**没有 systemd**（部分 LXC 容器、WSL1 等），脚本会给出手动安装/启动 Docker 的提示后退出，不会乱改系统；这类环境请先自行安装并启动 Docker + Compose v2，或改用普通 Linux 虚拟机/WSL2。
- **可重复执行**：再次 `./deploy.sh` 会拉取最新的预编译镜像并重启容器（如代码和 Compose 文件有更新，建议先 `git pull --ff-only`）；`.env` 与 `goread-data` 卷保持不变，不在服务器上编译。
- 脚本不会执行 `docker compose down -v`、`docker volume rm` 等危险操作。

> 首次运行后，可以按需修改 `.env`（端口、上传上限、时区），再重新运行 `./deploy.sh` 或 `docker compose up -d` 使其生效。详见[配置说明](#6-配置说明env)。

---

## 3. 方式 B：手动 Docker Compose

适合已经装好 Docker 的用户，或想自己掌控每一步的人。需要 Docker Engine 与 **Docker Compose v2**（命令是 `docker compose`，不是旧的 `docker-compose`）。**服务器已有 Docker 时，克隆后最短只需要拉取 GHCR 预构建镜像并启动，不需要先创建 `.env`，也不需要编译**（Compose 内置默认值：端口 8787、上传上限 100MB、时区 Asia/Shanghai）：

```bash
git clone https://github.com/windf1y/goread.git /opt/goread
cd /opt/goread

# 1) 检查 Docker 与 Compose v2
docker --version
docker compose version

# 2) （可选）准备配置：纯默认值可跳过这一步；需要改端口/上传上限/时区时再执行并编辑 .env
cp .env.example .env

# 3) 拉取 GitHub Actions 预构建的镜像并后台启动（服务器不本地 build）
docker compose pull goread
docker compose up -d --no-build

# 4) 查看状态（通常 15~30 秒内变为 healthy）
docker compose ps

# 5) 验证健康接口
curl -s http://127.0.0.1:8787/api/health
```

看到类似下面的 JSON 即表示后端正常：

```json
{"ok":true,"name":"goread","version":"1.0.0","time":"2026-01-01T00:00:00.000Z","maxUploadMb":100}
```

> 响应里的 `maxUploadMb` 是当前生效的通用上传上限，上传弹窗会读取它显示“单本最大 XXX MB”。

- 升级到新的预构建镜像：`docker compose pull goread && docker compose up -d --no-build`。
- 只改了 `.env`（端口、上传上限、时区）：`docker compose up -d`（不需要 `--build`，Compose 会按新配置重建容器）。
- 本地从源码构建（可选的开发/CI 路径，需要约 1GB 以上内存）：`docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build`。
- 如果 `docker` 提示权限不足：`sudo docker compose ...`，或把用户加入 `docker` 组后重新登录。
- 没有 Docker 时，手动安装请参考 Docker 官方文档：<https://docs.docker.com/engine/install/>；装完后还需要按发行版安装 `docker-compose-plugin`。用方式 A 的脚本可以自动完成这些。

---

## 4. 验证部署

1. **健康接口**（在服务器上执行）：

   ```bash
   curl -s http://127.0.0.1:8787/api/health
   ```

   应返回 `{"ok":true,...}`。若改了 `.env` 的 `GOREAD_PORT`，把地址里的 8787 换成新端口。

2. **容器状态**：

   ```bash
   docker compose ps
   ```

   `goread` 应为 `Up ... (healthy)`；刚启动时 `health: starting` 是正常的，健康检查每 15 秒一次，通常 15~30 秒内会变为 `healthy`。

3. **查看启动日志**：

   ```bash
   docker compose logs --tail=100 goread
   ```

4. **在浏览器打开**：`http://<服务器的局域网 IP>:8787`。不知道 IP 时，在服务器执行：

   ```bash
   hostname -I
   # 或
   ip -4 addr show scope global
   ```

   `deploy.sh` 成功时已经自动探测并打印了局域网地址。

5. **手机/电脑访问失败**：多半是防火墙、安全组、不在同一 Wi-Fi 或访客网络隔离，见[常见问题](#局域网--手机打不开)。

---

## 5. Windows 10 与华为手机访问 / 添加到主屏幕

### 5.1 通用前提

- 电脑/手机与服务器处于**同一个局域网**（同一个路由器/Wi-Fi；如果服务器在云上，需要能访问云服务器的公网 IP 并放行安全组）。
- 用 `http://<服务器 IP>:<端口>` 访问，例如 `http://192.168.1.50:8787`。把示例 IP 换成 `deploy.sh` 打印的地址。
- 无需用户名或注册；首次打开需要设置一道至少 8 位的校验口令。之后输入口令即可进入；Android App 还可在已校验的网页端打开「手机校验」，用一次性二维码扫码校验。访问校验仍只是一道共享口令，公网部署请配合 HTTPS 与防火墙/反向代理。

### 5.2 Windows 10 电脑

1. 用最新版 **Chrome** 或 **Edge** 打开 `http://192.168.1.50:8787`。
2. 正常阅读、上传书籍（TXT/EPUB/PDF/MOBI/AZW3/FB2/HTML/Markdown）。
3. **安装为应用（PWA）**：只有在 **HTTPS** 下（或本机 `http://localhost`）浏览器才允许完整安装。
   - Chrome：地址栏右侧通常会出现“安装”图标；或菜单（⋮）→“投放、保存和分享 / 保存并分享”→ 选择“安装页面为应用 / 将页面作为应用安装”。不同版本措辞略有不同。
   - Edge：菜单（⋯）→“应用”→“将此站点作为应用安装”。
   - 纯 `http://局域网IP` 下没有“安装为应用”也没关系，仍可正常阅读；也可以手动创建桌面快捷方式。

### 5.3 华为 EMUI 手机

1. 手机连接**同一个 Wi-Fi**，打开 EMUI 自带浏览器（Chromium 内核；也可以装 Chrome）。
2. 地址栏输入 `http://192.168.1.50:8787`，能打开书架即可。
3. **添加到桌面 / 主屏幕**：
   - 点浏览器菜单（通常是右下角三横 / 三点）→ 找“**添加到桌面**”“**添加到主屏幕**”“**添加书签到桌面**”或“**安装应用**”之类的选项，按提示确认。
   - 不同 EMUI / 浏览器版本文案不完全一样；如果弹出权限请求，允许浏览器“创建桌面快捷方式”。
   - 若菜单里找不到，可先确认地址没有输错；或在 Chrome 里打开后使用 Chrome 菜单的“添加到主屏幕”。
4. **关于 PWA 与屏幕常亮**：
   - 通过 `http://<局域网IP>` 访问时，添加到桌面通常只是**快捷方式**，不是完整的 PWA：可以阅读，但浏览器不会启用 service worker，**屏幕常亮（Wake Lock）也可能不生效**。
   - **PWA 安装、离线外壳、屏幕常亮（Wake Lock）都需要安全上下文（HTTPS）**。给服务加上 HTTPS 后（见[第 8 节](#8-https-反向代理与安全可选)），重新访问 `https://你的域名`，再“安装应用 / 添加到主屏幕”即可获得较完整的 PWA 体验。
   - 华为系统的省电策略可能限制后台或锁屏行为；阅读时请保持页面在前台。
5. **PDF**：PDF 由浏览器现场用 PDF.js 渲染，不依赖服务器转码。大 PDF 或过旧的浏览器内核可能卡顿/打不开；建议升级系统浏览器或安装最新版 Chrome。详见[常见问题](#pdf-预览打不开或很卡)。

> 同一台服务器可以同时被多台设备访问；书架、阅读进度、书签、笔记存在服务端（多端同步）。手机和电脑看到的应该是同一份数据。

---

## 6. 配置说明（.env）

首次运行 `./deploy.sh` 或手动 `cp .env.example .env` 后会得到 `.env`。**`.env` 不纳入版本控制，也不要提交到 Git。**

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `GOREAD_PORT` | `8787` | 宿主机端口（容器内始终是 8787）。访问地址为 `http://<服务器IP>:<GOREAD_PORT>`。也可写成 `127.0.0.1:8787`，表示只监听本机回环地址（配合同机反向代理使用，见第 8 节）。支持改成 `9000` 这类端口。 |
| `MAX_UPLOAD_MB` | `100` | 通用上传大小上限（MB）。**默认 100**：上传本身流式落盘，但 EPUB/MOBI 等解析仍会占内存；TXT/FB2/HTML/Markdown/EPUB/MOBI/AZW3 另有更低的固定格式上限（不受本变量影响）。小内存主机不要随意调大，详见[第 7 节](#7-上传大小与内存风险max_upload_mb)。 |
| `TZ` | `Asia/Shanghai` | 时区。影响阅读统计里“今天”的日期与日志时间；中国用户保持默认即可。 |
| `GOREAD_AUTH` | `on` | 访问校验总开关。保持 `on`（默认）；**仅可信局域网或自动化回归**才可显式设为 `off`，关闭后网页和 API 直接开放，不需要也不会显示校验。 |
| `GOREAD_IMAGE` | `ghcr.io/windf1y/goread:latest` | Docker Compose 拉取的预构建镜像。可设为 GitHub Actions 推送的 `ghcr.io/windf1y/goread:sha-<7 位提交号>` 固定版本或回滚；不需要在服务器 build。 |

修改后如何生效：

```bash
# 编辑 .env（例如改端口或上传上限）
nano .env

# 方式一：端口、上传上限、时区等配置变化（不重新构建镜像）
docker compose up -d
# 若改了 GOREAD_IMAGE：先拉取该标签再重建容器
docker compose pull goread
docker compose up -d --no-build
# 方式二：重新运行脚本（会拉取最新预编译镜像，配置同样生效）
./deploy.sh

# 确认容器里的环境变量（以 MAX_UPLOAD_MB 为例，应输出新值）
docker compose exec goread node -e "console.log(process.env.MAX_UPLOAD_MB, process.env.TZ)"
```

- 改端口后：重新 `up -d` 或 `./deploy.sh`，访问地址的端口随之变化；如果开了防火墙/安全组，记得放行新端口。
- 改 `TZ` 后：重新 `up -d` 或 `./deploy.sh` 即可；可用 `docker compose exec goread node -e "console.log(new Date().toString())"` 验证时间（应显示 `GMT+0800`）。旧统计记录不会回改日期。
- 想恢复默认：把对应变量改回上表默认值再应用即可。

### 固定写在 docker-compose.yml / Dockerfile 里的值（了解即可）

这些是面向 2 核 2GB 小主机调好的默认值，一般不需要改：

| 配置 | 值 | 位置 | 说明 |
| --- | --- | --- | --- |
| 容器内监听 | `HOST=0.0.0.0`、`PORT=8787` | `docker-compose.yml` | 对外只通过 `GOREAD_PORT` 映射暴露 |
| 数据目录 | `DATA_DIR=/data` | `docker-compose.yml` | 挂载命名卷 `goread-data` |
| Node 堆上限 | `NODE_OPTIONS=--max-old-space-size=384` | `docker-compose.yml` | 限制 V8 老生代堆，防内存失控 |
| 容器内存/CPU | `mem_limit: 512m`、`cpus: 1.5` | `docker-compose.yml` | 给系统与 Docker 留余量 |
| 重启策略 | `restart: unless-stopped` | `docker-compose.yml` | 异常退出自动重启；手动 stop 后不会自启 |
| 日志轮转 | `max-size: 10m`、`max-file: 3` | `docker-compose.yml` | 最多约 30MB 日志 |
| 健康检查 | 容器内 `node` fetch `http://127.0.0.1:8787/api/health` | `docker-compose.yml` | 不依赖镜像里是否有 curl |
| 进程管理 | `init: true` | `docker-compose.yml` | tini 转发 SIGTERM、回收僵尸进程 |
| 日志时区 | `TZ: ${TZ:-Asia/Shanghai}` | `docker-compose.yml` | 从 `.env` 读取 |

> 除非你很清楚在做什么，不要同时调大 `MAX_UPLOAD_MB`、`mem_limit`、`NODE_OPTIONS` 中的某一个——它们需要一起评估，见下一节。

---

## 7. 上传大小与内存风险（MAX_UPLOAD_MB）

### 7.1 两个上限：通用上传上限 + 分格式上限

**通用上限 `MAX_UPLOAD_MB` 默认是 `100`**（为适配可用内存不足 700MB 的小主机而采用的低内存默认值）：超过它的文件会在上传阶段被拒绝（HTTP 413，`FILE_TOO_LARGE`，提示“文件超过大小限制（最大 100MB）”）。上传弹窗里的“单本最大 XXX MB”来自 `/api/health` 返回的 `maxUploadMb`，也就是这个值。

此外，当前版本在服务端还内置了**分格式上限**（见 `server/app.ts` 的 `FORMAT_MEMORY_LIMITS_MB`），专门保护小内存容器。**有效单文件上限 = min(`MAX_UPLOAD_MB`, 该格式的固定上限)**：

| 格式 | 单文件上限 | 说明 |
| --- | --- | --- |
| TXT | **30MB** | 整文件读入内存解析；超过返回 413（`FORMAT_SIZE_LIMIT`，提示如“TXT 解析最多支持 30MB，这个文件有 45MB…”） |
| FB2 | **40MB** | 整文件读入内存解析；超过同上，提示 FB2 |
| HTML | **15MB** | 整文件读入内存解析；超过同上 |
| Markdown（.md） | **10MB** | 整文件读入内存解析；超过同上 |
| EPUB | **40MB**（文件本身）；内部另有保护：解压后总体积 ≤ 40MB、条目 ≤ 4000、单张图片 ≤ 12MB | 超过格式上限返回 413 `FORMAT_SIZE_LIMIT`；超过内部保护会报“EPUB 解压后的体积过大 / 条目过多”等解析错误 |
| PDF | 受 `MAX_UPLOAD_MB` 限制（默认 100MB） | 服务端只校验文件头并把原文件存盘，渲染在浏览器，服务器内存压力小 |
| MOBI / AZW3 | **60MB** | 由解析库读取处理，体积大时同样占内存 |

> 以上分格式数值来自当前版本源码（`server/app.ts` 的 `FORMAT_MEMORY_LIMITS_MB`、`server/parser/epub.ts` 的常量）；升级后如代码调整，以代码实际值为准。**调大 `MAX_UPLOAD_MB` 不会提高 TXT/FB2/HTML/Markdown/EPUB/MOBI/AZW3 的固定上限**——这些是代码里的保护值，要改必须改代码并重新构建镜像，不建议普通用户动。默认配置下，实际只有 PDF 的有效上限跟随 `MAX_UPLOAD_MB`（100MB）。

上传流程与内存的关系：

1. **上传阶段**：文件通过 multer 的磁盘存储先写到 `/data/tmp`，不会把整本书读进内存——所以传一个接近上限的文件本身不会直接撑爆 512MB 容器。
2. **解析/导入阶段才是内存大头**：上传完成后，服务端会立刻解析这本书并写库：
   - **TXT / FB2 / HTML / Markdown**：`fs.readFileSync` 整文件进内存，再解码、规范化、拆分章节，过程中可能同时存在多份文本数据；这正是它们被限制在 10~40MB 的原因。即使如此，30MB 的 TXT 在 384MB 堆里展开后仍可能占用可观内存。
   - **EPUB**：用 AdmZip 读取压缩包，并逐章解压、清洗 HTML 后把全部章节留在内存里。高压缩比的重复文本可能由不到 1MB 膨胀到几十 MB；实测一本 600 章、解压后 36MB 的极端 EPUB，在 384MB 堆限制下解析后 RSS 约 378MB（不设堆上限时约 560MB），耗时约 12 秒。因此 EPUB 固定上限为 **40MB 文件 / 解压后 40MB**，依赖容器的 `NODE_OPTIONS=--max-old-space-size=384` 兜底；正常小说通常只有几 MB，可轻松处理。
   - **PDF**：服务端只校验文件头并保存原文件，渲染由浏览器用 PDF.js 完成，因此**服务器内存压力小得多**；但 PDF 体积受浏览器/手机内存限制，见 [PDF 预览问题](#pdf-预览打不开或很卡)。
   - **MOBI / AZW3**：由解析库整本读取处理，体积大时有内存压力，因此固定上限 **60MB**。

因此：**`MAX_UPLOAD_MB=100` 是通用上传上限，不代表 100MB 的书一定能导入成功，也不代表每种格式都能传 100MB**（TXT 30MB、HTML 15MB、MD 10MB、FB2 40MB、EPUB 40MB、MOBI/AZW3 60MB）。实际能稳定导入多大，取决于格式和服务器当时的可用内存。

### 7.2 内存不够时会发生什么

默认容器是 `mem_limit: 512m` + Node 堆 384MB。导入大文件时可能出现：

- 导入阶段返回 413 且提示“TXT 解析最多支持 30MB…”“EPUB 解析最多支持 40MB…”之类：这是上面说的**分格式上限**，不是内存不足；需要精简文件，或（不推荐）改代码上限并重建镜像；调 `MAX_UPLOAD_MB` 对它们无效。
- 上传请求失败 / 返回 500 / 连接被重置，容器日志里有 `JavaScript heap out of memory` 或 `[parser] Failed to parse ...`；
- 容器被系统 OOM 杀掉（退出码 137），随后因 `restart: unless-stopped` 自动重启；正在进行的其他请求会中断；
- 极端情况下整机变慢/卡顿（宿主本身可用内存很少）。

排查命令：

```bash
docker stats --no-stream goread
docker inspect goread --format 'OOMKilled={{.State.OOMKilled}} ExitCode={{.State.ExitCode}}'
docker compose logs --tail=100 goread
```

### 7.3 可调范围与建议

| 目标 | 建议取值 / 做法 |
| --- | --- |
| 默认、推荐（512MB 容器 / 384MB 堆） | `MAX_UPLOAD_MB=100`。分格式上限已对文本与解析类格式做保护；普通网文 TXT 多在 30MB 以内，EPUB 通常几 MB 到几十 MB，MOBI 通常几 MB 到十几 MB。 |
| 更保守（想限制上传体积、减少内存与磁盘占用） | 降到 `50` 或 `30`；这主要收紧 PDF 的通用上限。若设为 `30` 以下，TXT/HTML/MD/FB2/EPUB 等原本次于此值的有效上限也会随之变小。 |
| 需要上传更大的 PDF（如 150~300MB 的扫描书） | PDF 服务端只存盘、由浏览器分块渲染，可上调 `MAX_UPLOAD_MB`（容器内存不用跟着大幅调）；但手机浏览器渲染大 PDF 会更吃客户端内存。默认 100MB 对小说足够。 |
| 想上传更大的 EPUB / MOBI / AZW3 / TXT / FB2 / HTML / Markdown | 改 `MAX_UPLOAD_MB` **无效**；这些格式有代码级固定上限（见 7.1）。请先压缩 EPUB 中的图片、拆分/精简 TXT、用 EPUB 替换 AZW3 等更小的来源文件。不建议为单本书改代码上限；若确有需要，必须同时调大 `mem_limit`、`NODE_OPTIONS` 并确保宿主机余量充足。 |
| 上限 | 在默认 512MB 容器下**不建议把 `MAX_UPLOAD_MB` 调超过 100**；即使加内存，也不建议超过 300。解析类格式始终受固定上限保护，再大请直接升级服务器内存。 |

调大通用上限的示例（仅在确认内存余量后）：

```bash
# 1) .env
MAX_UPLOAD_MB=150

# 2) docker-compose.yml（按需，示例；编辑时保持缩进）
#    mem_limit: 768m
#    NODE_OPTIONS: --max-old-space-size=640

# 3) 应用（Compose 会按新配置重建容器）
docker compose up -d
docker stats --no-stream goread
```

- 如果用了 Nginx，记得把 `client_max_body_size` 一起调大（默认示例 `110m` 对应 100MB 上限；见 [Nginx 示例](#nginx-示例可选)）；Caddy 示例未限制上传体积，若自己加了 `request_body` 限制也要同步放宽。
- **修改 `MAX_UPLOAD_MB` 只需要 `docker compose up -d`（重建容器），不需要重新构建镜像。** 但无论怎么改，TXT/FB2/HTML/Markdown/EPUB/MOBI/AZW3 的固定上限不会变化。
- 上传/导入大书时建议**一次只传一本**，等它解析完再传下一本；避免同时导入多本大书。
- 另外留意 `/data` 所在磁盘的剩余空间：原文件、解压出的图片等都会占用磁盘（`df -h`）；上传前可用 `docker stats` 观察内存。

---

## 8. HTTPS 反向代理与安全（可选）

### 8.1 为什么需要 HTTPS

通过 `http://<局域网IP>:8787` 已经可以正常阅读；但浏览器只在**安全上下文**（HTTPS，或本机的 `http://localhost`）里开放部分能力：

- **PWA 安装**（独立窗口、图标、离线外壳）需要 HTTPS；
- **屏幕常亮（Wake Lock）** 需要 HTTPS 且浏览器支持；
- 公网传输时，HTTP 是明文，校验口令、二维码令牌和书籍内容都可能被窃听；Android App 虽允许局域网 HTTP，但同样建议公网使用 HTTPS。

所以：

- 只在家庭局域网、纯阅读、不介意“只是快捷方式” → 可以继续用 HTTP；
- 想要 PWA / 屏幕常亮，或需要外网访问 → 请加 HTTPS。

### 8.2 方案选择

- **有公网域名 + 80/443 可达**：用 **Caddy** 自动申请/续期 Let's Encrypt 证书（最省心，见 8.3）；或 Nginx + certbot（见下文 [Nginx 示例](#nginx-示例可选)）。
- **没有公网 IP / 不想开放入站端口**：可以考虑 Tailscale（手机和服务器都装，走 tailnet 内 HTTPS 地址）、Cloudflare Tunnel + Cloudflare Access 等；具体安装以其官方文档为准。这些方案同时能在网络层限制“只有自己的设备能访问”。
- **纯局域网、没有域名**：常规的 Caddy 自动 HTTPS 方案需要域名（无法直接为局域网 IP 签发受信任证书）；可以继续 HTTP，或使用 Tailscale 之类的方案获得受信任 HTTPS。不要用来源不明的自签证书在手机上“继续访问”，容易误判安全状态。

> **重要**：加反向代理后，请让应用端口只监听 `127.0.0.1`，并在防火墙/云安全组关闭公网对 8787 的访问；否则别人可以绕过 HTTPS（以及可选的反代 Basic Auth）直接访问 `http://IP:8787`。应用内置的访问校验仍会生效，但反代层的规则可以被绕过。

### 8.3 Caddy 自动 HTTPS（推荐）

前提：

1. 有一个域名（如 `books.example.com`），DNS 的 A/AAAA 记录已指向服务器（或内网可达地址）；云服务器需在安全组放行 **TCP 80 和 443**（家庭宽带需要路由器端口转发或使用其他隧道方案）。
2. 安装 Caddy（官方安装说明：<https://caddyserver.com/docs/install>；用你的发行版对应方式安装并确保 `caddy` 服务在运行）。
3. 让应用只监听本机：

   ```bash
   cd /opt/goread
   # 编辑 .env，将 GOREAD_PORT=8787 改为：
   # GOREAD_PORT=127.0.0.1:8787
   nano .env
   docker compose up -d     # 或 ./deploy.sh；让端口绑定到 127.0.0.1
   curl -s http://127.0.0.1:8787/api/health
   ```

4. 编辑 Caddyfile（常见路径 `/etc/caddy/Caddyfile`；如果 Caddy 是用 Docker 跑的，请把地址改成 Caddy 能访问到的地址，例如宿主机网桥 IP 或让两个容器同网络，本文不展开）：

   ```caddyfile
   books.example.com {
       reverse_proxy 127.0.0.1:8787 {
           # 立刻刷新响应，保证 /api/sync/stream（SSE 实时同步）不被缓冲
           flush_interval -1
       }
   }
   ```

   把 `books.example.com` 换成你的域名。Caddy 会自动申请证书、把 HTTP 跳转到 HTTPS。这个示例没有限制上传请求体大小（如自行添加 `request_body { max_size ... }`，请保证不小于 `MAX_UPLOAD_MB` + 余量）。

5. 检查并重载 Caddy：

   ```bash
   sudo caddy validate --config /etc/caddy/Caddyfile
   sudo systemctl reload caddy      # 或：sudo systemctl restart caddy
   ```

6. 验证：

   ```bash
   curl -s https://books.example.com/api/health
   ```

   浏览器打开 `https://books.example.com`，地址栏应显示有效证书。然后在 Win10 / 华为手机上重新“安装应用 / 添加到主屏幕”，即可获得 HTTPS 下的完整 PWA 体验。

7. 防火墙：只放行 80/443；8787 仅监听 `127.0.0.1`（`GOREAD_PORT=127.0.0.1:8787`），公网不要开放。确认 `docker compose ps` 里端口显示为 `127.0.0.1:8787->8787/tcp` 即正确。

#### 可选：再加一层反代 Basic Auth

应用自带访问校验已能阻止未校验访问；下面这一层是**额外的**边界保护，不是必需的。若你希望浏览器在到达灯下之前先被网关拦住，可以启用：

Caddy 自带 Basic Auth，适合个人使用：

```bash
# 生成密码哈希（把引号里换成你自己的强密码；不要用弱密码）
caddy hash-password --plaintext '换成你的强密码'
# 输出类似 $2a$14$xxxxxxxx... 的一串，复制下来
```

在 Caddyfile 的站点块里加上 `basic_auth`（Caddy v2.8+ 的名称；更老的版本叫 `basicauth`）：

```caddyfile
books.example.com {
    basic_auth {
        reader $2a$14$把上一步生成的哈希粘贴到这里
    }
    reverse_proxy 127.0.0.1:8787 {
        flush_interval -1
    }
}
```

```bash
sudo systemctl reload caddy
```

之后访问 `https://books.example.com` 会先弹出浏览器用户名/密码框（用户名 `reader`，密码是刚才的明文密码）。

- 必须通过 HTTPS 使用 Basic Auth；并确保 8787 没有对外暴露（否则可绕过）。
- 这是反代层的共享密码式保护，和应用内置的访问校验是两道独立的口令；不是多用户账号系统。需要更强的访问控制时，用 Cloudflare Access、Tailscale 之类只允许指定身份/设备访问的方案，或至少加 VPN。
- 若某些 PWA 场景偶尔再次弹出登录框，重新输入即可；如无法接受，可考虑改用 VPN/Cloudflare Access。

### Nginx 示例（可选）

如果更熟悉 Nginx（以 Ubuntu/Debian 为例：`sudo apt-get install -y nginx`；HTTPS 证书可用 `certbot`）。假设已完成与上面相同的两步：`.env` 设置 `GOREAD_PORT=127.0.0.1:8787` 并 `docker compose up -d`。

```nginx
server {
    listen 80;
    server_name books.example.com;

    # Nginx 默认只允许 1MB 请求体，必须调大；默认上传上限 100MB，所以先给 110m 余量。
    # 若调大了 MAX_UPLOAD_MB，这里也要同步调大（不小于上限 + 10m 左右）。
    client_max_body_size 110m;
    client_body_timeout 300s;

    # SSE 实时同步接口：关闭缓冲、拉长超时，否则多端进度同步会延迟/断流
    location = /api/sync/stream {
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header Connection "";
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 3600s;
    }

    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 300s;
        proxy_send_timeout 300s;
    }
}
```

```bash
sudo nginx -t && sudo systemctl reload nginx

# 配置 HTTPS（需要先安装 certbot 及 nginx 插件；会申请证书并修改/续期 Nginx 配置）
sudo certbot --nginx -d books.example.com
```

- 验证：`curl -s https://books.example.com/api/health`；再用浏览器打开 `https://books.example.com`。
- 如果上传时返回 **413**：检查 `client_max_body_size` 是否 ≥ `MAX_UPLOAD_MB`。
- 如果多端同步不动/延迟很大：确认 `/api/sync/stream` 的 `proxy_buffering off` 与超时配置生效，并确认链路中其他代理/CDN 没有缓冲 SSE。
- 加 Basic Auth（可选）：`sudo apt-get install -y apache2-utils && sudo htpasswd -c /etc/nginx/.htpasswd reader`，然后在 `location /` 和 SSE 的 location 里都加上 `auth_basic "GoRead"; auth_basic_user_file /etc/nginx/.htpasswd;`，`sudo nginx -t && sudo systemctl reload nginx`。同样：只放行 80/443，8787 只听本机。
- 如果不想折腾主机上的 Caddy/Nginx，也可以把反代放到 Docker 里，但那时上游地址不能再写 `127.0.0.1`（容器内的 127.0.0.1 是它自己）；需要自行配置同一 Docker 网络或宿主机网关地址，属于进阶用法。

---

## 9. 数据备份、恢复与迁移

### 9.1 数据在哪里

所有持久数据都在 Docker 命名卷 **`goread-data`** 中，容器内挂载为 `/data`：

```text
/data
├── goread.db            SQLite 数据库（另有 goread.db-wal / goread.db-shm）
├── files/               上传的原始书籍文件（EPUB/PDF/TXT 等）
├── covers/              封面缓存
├── assets/              EPUB 等解压出的插图资源
└── tmp/                 上传/导入过程中的临时文件
```

查看卷在宿主机上的实际目录（需要 Docker 权限）：

```bash
docker volume inspect goread-data --format '{{.Mountpoint}}'
# 通常类似 /var/lib/docker/volumes/goread-data/_data
```

> `docker compose down` 只会停止并删除容器/网络，**不会**删除命名卷；但 **`docker compose down -v` 会删除数据卷，清空所有数据**，千万注意。

### 9.2 备份（先停容器再打包）

SQLite 使用 WAL 模式，运行中直接拷贝文件可能拿到不一致的快照。请先停止容器，再把整个卷打包：

```bash
cd /opt/goread
mkdir -p ~/goread-backups

docker compose stop goread

docker run --rm \
  -v goread-data:/data:ro \
  -v "$HOME/goread-backups:/backup" \
  alpine tar czf "/backup/goread-data-$(date +%Y%m%d-%H%M%S).tar.gz" -C /data .

docker compose start goread        # 备份完把服务重新启动
ls -lh ~/goread-backups
```

- 第一次执行 `docker run ... alpine` 会拉取一个很小的 alpine 镜像（需要网络）；之后可复用。
- 备份文件在 `~/goread-backups/`，文件名带时间戳；可以把它 `scp` 到电脑或其他安全位置。
- 备份完记得确认服务已重新启动并恢复健康：`curl -s http://127.0.0.1:8787/api/health`、`docker compose ps`。
- 建议定期备份，至少在大升级、迁移服务器之前备份一次。

### 9.3 恢复（会覆盖现有数据）

先准备好要恢复的备份文件名（下面用 `goread-data-YYYYMMDD-HHMMSS.tar.gz` 代替，请换成实际文件），并确认目标机器上已经部署好同一版本的灯下（已有 `goread-data` 卷）：

```bash
cd /opt/goread

docker compose stop goread

docker run --rm \
  -v goread-data:/data \
  -v "$HOME/goread-backups:/backup:ro" \
  alpine sh -c 'rm -rf /data/* && tar xzf /backup/goread-data-YYYYMMDD-HHMMSS.tar.gz -C /data && chown -R 1000:1000 /data'

docker compose up -d
curl -s http://127.0.0.1:8787/api/health
```

说明：

- 上面的命令会**清空卷内现有文件并替换成备份内容**，请确认文件名无误；恢复前如有重要新数据，先另做一次备份。
- `chown -R 1000:1000 /data` 是为了让容器内 `node` 用户（UID/GID 1000）可写；漏掉可能导致无法上传/写入或启动报错。
- 恢复后如仍异常，看 `docker compose logs --tail=100 goread`。

### 9.4 迁移到新服务器

1. **旧服务器**：按 9.2 备份，得到 `goread-data-YYYYMMDD-HHMMSS.tar.gz`；停止旧服务（`docker compose stop goread` 或 `docker compose down`）。
2. 把**项目目录**（至少包括 `docker-compose.yml`、`deploy.sh`、`.env.example` 和你的 `.env`；也可以直接重新 `git clone`）和备份 tar 传到新服务器，例如都放到 `/opt/goread` 与 `~/goread-backups/`。
3. **新服务器**：先按[方式 A](#2-方式-a一键脚本推荐)或[方式 B](#3-方式-b手动-docker-compose)部署起来（空库也能通过健康检查），然后按 9.3 停容器 → 恢复备份 → `docker compose up -d`。
4. 在新服务器上验证 `http://<新IP>:8787/api/health` 和书架内容；再把手机/电脑的访问地址改成新地址。
5. 确认无误后，旧服务器可以 `docker compose down`（不删卷）作为回退保留；确认不需要后再自行清理。

> 注意：迁移时**不要**把旧的 `.env` 里的 `GOREAD_PORT=127.0.0.1:8787` 和新的访问方式搞混；如果新机还没配反代，先改回 `GOREAD_PORT=8787` 或配好 Caddy/Nginx。

### 9.5 备选：映射本地目录 `./data`（可选）

如果你更想直接看到数据文件、用普通文件备份工具管理，可以把命名卷换成宿主机目录映射。**先备份**，再修改 `docker-compose.yml` 中 `goread` 服务的卷那一行：

```yaml
    volumes:
      # 原来是：- goread-data:/data
      - ./data:/data
```

然后：

```bash
cd /opt/goread
mkdir -p data
sudo chown -R 1000:1000 data    # 必须让容器内 node 用户（UID 1000）可写，否则会报权限/SQLite 错误
./deploy.sh                     # 或 docker compose pull goread && docker compose up -d --no-build
```

之后：

- 数据就在 `/opt/goread/data/` 下（等同原来的卷内容）。
- 备份：`docker compose stop goread`，然后 `tar czf ~/goread-backups/goread-data-$(date +%Y%m%d-%H%M%S).tar.gz -C /opt/goread data`，再 `docker compose start goread`。
- 恢复：先停止容器；把现有 `data` 改名/清空，解压备份到 `/opt/goread`，再 `sudo chown -R 1000:1000 data` 并启动。
- **注意**：不要把 `data` 放在 NFS/SMB 等对 SQLite 文件锁支持不佳的网络盘上；本地磁盘最稳。从命名卷切到 `./data` 时，旧卷里的数据不会自动过去，请先用 9.2/9.3 的方式迁移。两种方式二选一，不要同时启用。

### 9.6 彻底重置（危险，仅在你确实想清空一切时使用）

```bash
cd /opt/goread
docker compose down               # 停容器并删容器/网络；不删数据卷
docker volume rm goread-data      # 删除全部数据（书籍、笔记、进度、设置）—— 不可恢复！
# 可选：删除本地缓存的预编译镜像
docker rmi ghcr.io/windf1y/goread:latest
```

再次部署前请确认已备份。**不要在还有想保留的数据时执行 `docker compose down -v` 或 `docker volume rm`。**

---

## 10. 升级

升级只替换程序镜像，不会清空 `goread-data` 卷；但涉及数据结构变化的大版本仍建议**先备份再升级**（备份方法见 9.2）。

```bash
cd /opt/goread

# 1) 建议先备份（可选但推荐）
#    见 9.2：docker compose stop goread → docker run ... tar ... → docker compose start goread

# 2) 获取新代码（二选一）
git pull                          # 如果项目是用 git 管理的；或手动上传/覆盖新代码
# 注意：不要覆盖服务器上的 .env 和 data（如果用了本地目录映射）

# 3) 重新部署：拉取 GitHub Actions 已发布的预编译镜像并重启，等待健康检查通过
./deploy.sh
# 等价于：docker compose pull goread && docker compose up -d --no-build

# 4) 验证
curl -s http://127.0.0.1:8787/api/health
docker compose ps
```

- `./deploy.sh` 不会覆盖已有的 `.env`；数据卷 `goread-data` 保留。
- 如果 GitHub Actions 构建失败或尚未发布新镜像，旧容器会继续运行；到仓库 Actions 页面修复并等待新镜像发布后再执行 `./deploy.sh`，不要在 2GB 服务器上改成本地构建。
- 浏览器/PWA 可能仍显示旧页面：刷新一两次，或关闭 PWA 再打开；仍不行再清除该站点的浏览器数据（**不是**服务器数据）后重新访问/安装。Service Worker 会按新资源哈希更新静态文件。
- 可选清理旧悬空镜像：`docker image prune -f`（只会清理没有标签的悬空镜像，不动数据卷）。
- 如果改了 `.env` 里的变量，新代码不会改它；按第 6 节确认默认值是否需要更新（例如 `MAX_UPLOAD_MB`）。

---

## 11. 常见问题

### 端口被占用 / 修改端口

**现象**：`docker compose up` 报 `Bind for 0.0.0.0:8787 failed: port is already allocated`，或 `address already in use`。

```bash
sudo ss -ltnp | grep ':8787'      # 看是谁占用了 8787（没有 ss 可用 sudo lsof -i :8787）
nano .env                         # 改 GOREAD_PORT=8788（或其它未占用端口）
docker compose up -d              # 或 ./deploy.sh
curl -s http://127.0.0.1:8788/api/health
```

- 容器内部端口始终是 8787；只需改 `.env` 的 `GOREAD_PORT`。
- 改端口后，如果服务器开了防火墙/安全组，放行新端口；如果用了反向代理，把上游端口同步改掉（默认示例都写 8787）。
- 如果只是临时冲突，停掉占用端口的旧进程也可以；不确定是什么进程时，优先换端口。

### 局域网 / 手机打不开

1. 确认手机/电脑与服务器在**同一个 Wi-Fi/局域网**；访客 Wi-Fi、公司网络或开启 AP 隔离的路由器可能禁止设备互访，可换回主 Wi-Fi 或手机热点测试。
2. 确认访问的是**服务器局域网 IP**（`deploy.sh` 打印的地址，或 `hostname -I` 查看），不是 `127.0.0.1`，端口也对。
3. 在服务器本机验证：`curl -s http://127.0.0.1:8787/api/health`；`docker compose ps` 是否 healthy。
4. **服务器防火墙**放行端口：
   - Ubuntu（UFW）：`sudo ufw status`；`sudo ufw allow 8787/tcp`（如果是 Caddy/Nginx，则放行 80/443，不要对公网放 8787）。
   - firewalld（CentOS/Rocky 等）：`sudo firewall-cmd --permanent --add-port=8787/tcp && sudo firewall-cmd --reload`。
   - 云服务器：到云控制台的**安全组/防火墙**添加入站规则（TCP 8787；或 80/443）。注意：云服务器上“局域网 IP”通常是内网地址，需用**公网 IP** 访问，并放行安全组——但公网访问请先按第 8 节加 HTTPS 和鉴权！
5. 如果服务器开了 VPN，确认客户端是否在 VPN 内以及 VPN 是否允许局域网访问。
6. 确认输入的地址没有多打空格，也没有把 `http://` 误写成 `https://`（默认部署没有 HTTPS）。

### 公网访问 / 反向代理后 502 / 实时同步不动

- **502 Bad Gateway**：反代连不上应用。确认应用只绑定了 `127.0.0.1` 时反代也在同一台主机上（见 8.3 步骤 3）；`curl -s http://127.0.0.1:8787/api/health` 是否正常；`.env` 端口改动后是否已 `docker compose up -d`；Caddy/Nginx 的 `proxy_pass`/`reverse_proxy` 端口是否写对。
- **HTTPS 证书申请失败**：域名是否已解析到服务器、云安全组/路由器是否放行 80/443、Caddy/Nginx 是否在运行。可看 `sudo journalctl -u caddy -n 100 --no-pager` 或 `/var/log/nginx/error.log`。
- **多端进度同步有延迟/不更新**：实时同步走 SSE 接口 `/api/sync/stream`，反代必须关闭缓冲并放宽超时：Caddy 用 `flush_interval -1`；Nginx 用示例中的 `/api/sync/stream` location（`proxy_buffering off`、`proxy_read_timeout 3600s`）。如果前面还有 CDN/其他代理，也需要允许流式响应。
- **HTTP 自动跳 HTTPS**：Caddy 会自动做；Nginx 用 `certbot --nginx` 一般也会配置跳转。
- **上传返回 413**（Nginx）：把 `client_max_body_size` 调到不小于 `MAX_UPLOAD_MB`（默认示例 `110m`）；改完 `sudo nginx -t && sudo systemctl reload nginx`。
- **安全**：反代 + HTTPS（及可选 Basic Auth）生效后，务必确认 `http://服务器IP:8787` 无法从公网直接打开（`GOREAD_PORT=127.0.0.1:8787` 或防火墙封禁）；否则反代层访问控制可被绕过。

### 上传失败 / 413 / 文件太大

HTTP 413 可能来自三种不同的限制，**先看提示文字**：

| 提示 / 错误码 | 含义 | 解决办法 |
| --- | --- | --- |
| “文件超过大小限制（最大 100MB）”（`FILE_TOO_LARGE`） | 超过 `.env` 的通用上限 `MAX_UPLOAD_MB` | 按[第 7 节](#7-上传大小与内存风险max_upload_mb)评估后修改 `MAX_UPLOAD_MB` 并 `docker compose up -d`；或精简文件。 |
| “TXT 解析最多支持 30MB…”“EPUB 解析最多支持 40MB…”（`FORMAT_SIZE_LIMIT`）；FB2 40MB / HTML 15MB / Markdown 10MB / MOBI·AZW3 60MB 同理 | 超过代码里的**分格式上限**；调 `MAX_UPLOAD_MB` 无效 | 精简/拆分文件、压缩 EPUB 图片，或换更小的来源文件。要改这些上限只能改 `server/app.ts` 的 `FORMAT_MEMORY_LIMITS_MB` 并重新构建镜像，不建议普通用户动。 |
| Nginx 返回的 413 页面（通常不是应用的 JSON） | Nginx `client_max_body_size` 太小（默认仅 1MB） | 调到不小于 `MAX_UPLOAD_MB`（默认示例 `110m`），再 `sudo nginx -t && sudo systemctl reload nginx`。 |

- 上传弹窗显示的上限来自 `/api/health` 的 `maxUploadMb`；修改 `.env` 后重新 `docker compose up -d`（或 `./deploy.sh`）并刷新页面；可用 `docker compose exec goread node -e "console.log(process.env.MAX_UPLOAD_MB)"` 确认。
- **EPUB 报“解压后的体积过大 / 条目过多”**：触发了 EPUB 内部保护（解压后 ≤ 40MB、条目 ≤ 4000、单图 ≤ 12MB）。需要换一个更小的 EPUB，或把图片压缩/去掉后再制作。
- 上传成功但导入失败/容器重启：大概率是解析时内存不足，见下一节及[第 7 节](#7-上传大小与内存风险max_upload_mb)。
- 磁盘满（`df -h`）也会导致上传/写入失败；清理无用文件或扩容。

### 内存观察与 OOM

```bash
docker stats goread                 # 实时看 MEM USAGE / LIMIT（Ctrl+C 退出）
docker stats --no-stream goread     # 看一次
docker inspect goread --format 'OOMKilled={{.State.OOMKilled}} ExitCode={{.State.ExitCode}}'
docker compose logs --tail=100 goread
```

- 默认上限：容器 `512m` 内存、`1.5` CPU；Node 堆 `--max-old-space-size=384`。空闲时占用通常不高，导入大书时会明显上升。
- `OOMKilled=true` 或退出码 `137`：容器撞到内存上限被 OOM 杀掉（`restart: unless-stopped` 会自动拉起）。先看是否在导入大书：TXT/FB2/HTML/MD/EPUB/MOBI/AZW3 已有 10~60MB 的固定格式上限，请换更小的来源文件或拆分；若容器在重试/空闲时也被杀，检查宿主余量并降低 `mem_limit` 之外的并发或增加 swap，见[第 7 节](#7-上传大小与内存风险max_upload_mb)。
- 在 2 核 2GB 小主机上，不建议无脑调大 `mem_limit`；如果确实需要，保证宿主机/swap 有富余，并同步调整 `NODE_OPTIONS`。观察 `free -h`、`docker stats` 与 `dmesg | tail`（看系统 OOM 记录）。
- 不要同时运行其他吃内存的服务（数据库、面板、本地构建任务等）。

### 镜像拉取失败 / 本地源码构建内存不足

默认 `./deploy.sh` 与 `docker compose pull goread` 只下载 GHCR 上 GitHub Actions 构建好的镜像，不在服务器编译，2 核 2GB 机器不需要安装 Node/npm，也不需要为构建加 swap。

- 拉取失败时先看报错：`TLS handshake timeout`、`Client.Timeout exceeded`、`no such host` 或 `connection refused` 通常是网络/DNS/代理问题；确认服务器能访问 `https://ghcr.io` 后重试。镜像在 Docker Hub 以外的 GHCR，服务器需要放行 `ghcr.io` 和它返回的 CDN 下载域名。
- `manifest unknown`：`.env` 里的 `GOREAD_IMAGE` 可能固定到了未发布或拼错的标签。改回 `ghcr.io/windf1y/goread:latest`，或使用 GitHub Actions Docker 工作流摘要中列出的 `sha-<7 位提交号>`。
- `unauthorized` / `denied`：如果仓库管理员把 GHCR 包改成了私有，需要先在服务器 `docker login ghcr.io`（PAT 需 `read:packages`）或把包重新设为公开。
- 预编译镜像面向 `linux/amd64`（文档要求 x86_64）；ARM 服务器不能直接运行该镜像。
- **只有开发机/CI 的本地源码构建**才需要更多内存：`docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build`。构建阶段（`npm ci` + `npm run build`）不受容器 `mem_limit: 512m` 约束，可能占用 1GB+；若在内存不足的机器上做开发构建，先按 [1.3](#13-低内存机器服务器只拉取预编译镜像) 增加 2GB swap 并关闭其他占内存服务。`Killed`/`137`/`JavaScript heap out of memory` 表示内存不足，`ETIMEDOUT`/`ECONNRESET`/`TLS` 表示网络问题。
- 线上服务器不要用上面的本地构建命令。GitHub Actions 构建失败时旧容器不受影响，修复并等待新镜像发布后再执行 `./deploy.sh` 即可。

### Docker 安装失败 / 权限不足 / 没有 systemd

- 脚本自动安装依赖 `curl`/`wget`、`systemctl` 与官方 `get.docker.com` 脚本；需要 root 或 sudo。
- **没有 systemd**（部分 LXC/OpenVZ 容器、WSL1、精简系统）：脚本无法自动安装/启动 Docker，会提示后退出。可改用 WSL2（开启 systemd 或 Docker Desktop 的 WSL 集成）、普通 Linux 虚拟机，或手动安装并启动 Docker Engine + Compose v2 后重新运行脚本（只要 `docker info` / `docker compose version` 可用，脚本就能继续）。
- `permission denied while trying to connect to the Docker daemon socket`：把用户加入 `docker` 组并重新登录（`sudo usermod -aG docker "$USER"`），或直接用 `sudo ./deploy.sh`。脚本本身在需要时会自动通过 `sudo docker ...` 执行。
- `docker compose` 不存在：需要 Compose v2 插件。Ubuntu/Debian：`sudo apt-get update && sudo apt-get install -y docker-compose-plugin`；RHEL 系：`sudo dnf install -y docker-compose-plugin`；旧的独立 `docker-compose`（v1）不受支持。
- 安装 Docker 网络慢/失败：重试或检查 DNS/代理；也可按 Docker 官方文档手动安装后再运行本脚本。

### 时区 / 统计日期不对

- 默认 `TZ=Asia/Shanghai`。修改 `.env` 后执行 `docker compose up -d`（或 `./deploy.sh`），让容器用新时区重建。
- 验证：`docker compose exec goread node -e "console.log(new Date().toString())"` 应显示 `GMT+0800 (China Standard Time)` 之类。
- 已有阅读记录按写入时的日期保存，改时区不会改写历史统计。
- 日志时间来自 Node（受 TZ 影响）；Docker 自己的时间戳可能显示 UTC，以应用日志内容为准。

### PWA 安装不了 / 屏幕常亮不生效

- 这些能力都要求 **HTTPS**（本机 `http://localhost` 例外，但手机/其他电脑通过局域网 IP 访问必须 HTTPS）。
- 按[第 8 节](#8-https-反向代理与安全可选)配置 Caddy 自动 HTTPS，用 `https://你的域名` 访问后再“安装应用/添加到主屏幕”。
- 华为手机若菜单里只有“添加到桌面/书签”，那在 HTTP 下就是快捷方式；HTTPS 下再找“安装应用”或“添加到主屏幕”。EMUI 省电策略可能限制 Wake Lock 或后台，请保持页面前台、关闭省电限制试一下。
- 如果以前装过旧 PWA 且页面不更新：关闭并重新打开；或在浏览器设置中清除该站点的数据后重新访问/安装（不会影响服务器数据）。

### PDF 预览打不开或很卡

- **PDF 由浏览器使用 PDF.js 现场渲染**（服务器只保存原文件并做文件头校验），所以能否预览、流不流畅取决于手机/电脑浏览器的内核与可用内存，而不是服务端转码。
- 请使用较新的 Chrome/Edge 或华为自带浏览器（Chromium 内核）；过旧的浏览器/WebView 可能不支持 PDF.js 所需的特性。
- 首次预览 PDF 会加载 `/pdfjs/` 下的 cmaps、字体、wasm 等静态资源，需要能正常访问这些同源文件（反代不要拦截 `/pdfjs/`）。
- 大 PDF/扫描版 PDF 在手机浏览器里会更吃内存，可能变慢或崩溃；可以在电脑上预览，或压缩 PDF 后再上传。
- 如果 PDF 页面完全空白，按 F12/远程调试看 Console 是否有 pdf.js 报错，并确认 `dist/client/pdfjs` 静态资源可访问（例如 `curl -I https://你的域名/pdfjs/wasm/jbig2.wasm` 应返回 200，`curl -I https://你的域名/manifest.webmanifest` 也应正常）；再看 `docker compose logs` 是否有 `/api/books/<id>/file` 的 404/500。

### 上传成功但看不到 / 重复上传提示 / 解析失败

- 重复文件会返回“这本书已经在书架中了”（按文件哈希去重）；换个文件或先删除旧书。
- 解析失败可能是文件损坏、加密/DRM（如受保护的 EPUB/MOBI）、格式特殊或内存不足；看 `docker compose logs --tail=100 goread` 里的 `[parser]` 错误。
- 解析失败后临时文件会被清理；重试即可。若同一本书反复失败且文件较大，考虑换一个来源/更小的文件；对 EPUB/MOBI 等还可按第 7 节降低 `MAX_UPLOAD_MB`（TXT 等文本格式则只能精简文件，见[第 7 节](#7-上传大小与内存风险max_upload_mb)）。

### 首次打开要求设置口令 / 忘记校验口令

- **这是访问校验，不是账号系统。** 更新到带访问校验的版本后默认开启校验；首次打开网页会看到「设置一个校验口令」，输入两次后即可进入，原有书库和进度不会动。只想在可信局域网免校验使用时，在 `.env` 设 `GOREAD_AUTH=off` 后 `docker compose up -d`，再打开网页即可直接进入。
- **忘记校验口令**（无需修改任何书籍数据）：先停止容器，删除校验配置/会话/二维码表，再启动；重新打开网页会回到首次设置页，设置一个新口令。**不要删除 `books` 等书库表**：

  ```bash
  cd /opt/goread
  docker compose stop goread
  docker compose run --rm --no-deps goread node --input-type=module -e "import { DatabaseSync } from 'node:sqlite'; const db = new DatabaseSync('/data/goread.db'); db.exec('DELETE FROM auth_config; DELETE FROM auth_sessions; DELETE FROM auth_pairings;'); db.close();"
  docker compose start goread
  ```

- 操作期间所有已校验的网页与 App 会话都会失效，需要重新校验；书籍、阅读进度、书签、笔记和统计不受影响。仍建议先停服备份数据卷。
- 口令只存在服务端数据库，不会上传到任何云端。修改口令目前需要按上面的步骤清空后重新设置。

### 忘记地址 / 想确认数据还在

```bash
cd /opt/goread
./deploy.sh                       # 幂等，可重复执行；会打印访问地址与数据卷位置
docker compose ps
docker volume inspect goread-data --format '{{.Mountpoint}}'
```

只要没有执行 `docker compose down -v` / `docker volume rm goread-data`，数据就还在卷里；重装容器/镜像不会丢数据。

---

## 12. 常用命令速查

以下命令均在项目目录（如 `/opt/goread`）下执行；提示权限不足时在 `docker` 前加 `sudo`。

```bash
./deploy.sh                               # 一键部署 / 更新（检查环境→拉取预编译镜像→启动→健康检查）
./deploy.sh --help                        # 查看脚本帮助

docker compose pull goread                # 拉取 GitHub Actions 最新发布的预编译镜像（不本地 build）
docker compose up -d --no-build           # 用已拉取的镜像启动或重建容器
docker compose ps                         # 容器状态（healthy / starting / restarting）
docker compose logs -f --tail=100 goread  # 跟踪日志（Ctrl+C 退出）
docker compose logs --tail=100 goread     # 看最近 100 行日志
docker compose restart goread             # 重启容器（不重建）
docker compose stop goread                # 停止（数据保留）
docker compose start goread               # 启动已停止的容器
docker compose up -d                      # 应用 .env / compose 的端口、上传上限等变化（必要时重建容器）
docker compose down                       # 停止并删除容器/网络；数据卷保留
docker compose exec goread sh             # 进容器排查（一般不需要；退出输入 exit）

docker stats goread                       # 实时资源占用（Ctrl+C 退出）
docker stats --no-stream goread           # 看一次资源占用
docker inspect goread --format 'OOMKilled={{.State.OOMKilled}} ExitCode={{.State.ExitCode}}'
docker volume inspect goread-data --format '{{.Mountpoint}}'
curl -s http://127.0.0.1:8787/api/health  # 健康检查（改端口后替换 8787）
```

仅开发机/CI 可选地从源码构建（**不要在生产小内存服务器执行**，需约 1GB 以上内存）：

```bash
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

> ⚠️ 再次提醒：`docker compose down -v`、`docker volume rm goread-data`、恢复备份时的 `rm -rf /data/*` 都会**不可逆地删除数据**。执行前确认已备份、命令和目标无误。
>
> 需要外网访问时，请先完成[第 8 节](#8-https-反向代理与安全可选)：HTTPS + 8787 仅本机/防火墙封禁（可选再加反代 Basic Auth）。访问校验默认开启，但它是一道共享口令，不是多用户系统；**公网不要用明文 HTTP**。
