# 灯下 GoRead

**灯下（GoRead）** 是一个自托管、多格式、多端同步的私人阅读器，界面是一间默认深色的安静阅览室：暖色灯光、墨蓝纸面，把注意力留给文字。它只有一个 Node.js 进程和一个 SQLite 数据库：书籍、封面、阅读进度、书签笔记、阅读偏好和统计全部保存在你自己的服务器上，不依赖任何第三方云服务。

仓库地址：<https://github.com/windf1y/goread>

[![Docker build & smoke test](https://github.com/windf1y/goread/actions/workflows/docker.yml/badge.svg)](https://github.com/windf1y/goread/actions/workflows/docker.yml)
[![Android APK](https://github.com/windf1y/goread/actions/workflows/android.yml/badge.svg)](https://github.com/windf1y/goread/actions/workflows/android.yml)

![灯下书架](docs/screenshots/library.jpg)

## 功能一览

### 多格式书库

- 支持 **TXT、EPUB、PDF、MOBI、AZW3、FB2、HTML、Markdown** 共 8 种常见电子书格式。
- 界面精简为功能优先的短文案：移除了宣传语、诗句、装饰性统计与空状态长说明，只保留必要的数据、操作和短提示。
- 网页拖拽或批量上传，实时显示上传 / 解析进度；同一文件按 SHA-256 自动去重。
- 自动提取书名、作者、简介、出版信息、章节目录与封面；没有封面的书会得到一套编辑风格的生成封面和配色。
- 书库支持搜索、阅读状态筛选、格式筛选、排序、网格 / 列表视图切换；支持在线修改元数据、更换封面和删除书籍。

### 舒服的阅读体验

- 自研排版引擎：左右分页（CSS 多栏）与上下滚动两种模式自由切换；按章加载，章节再长也能顺畅翻阅。
- 默认「夜阑」深色主题，可切换 5 套阅读主题（纸白、羊皮、护眼、夜阑、纯黑）、3 种正文字体、5 档字号，并可细调行间距、段间距、页宽、字间距。旧版本升级后首次启动会继承深色默认，之后仍可自由切回纸白。
- 目录跳转、全书搜索（高亮命中片段并回到原文位置）、书签与笔记；选中正文即可摘录，支持引用原文写想法。
- **EPUB 脚注排版修复**：出版社常把「注」做成行内小图标，过去被统一的块级图片样式撑成大图并打断段落。现在解析器区分行内标记与整段插图，图标按正文大小留在句子里；同文件脚注跳到对应列，跨文件脚注和返回原文链接也能在章节之间往返。**已上传的旧 EPUB 无需删除重传**：启动时会用原文件自动重解析旧章节并原子替换插图资源（保留进度、书签和笔记）；阅读端还会在挂载前补做一次行内标记识别，因此升级瞬间或旧浏览器缓存返回的旧 HTML 也不会再显示成巨幅「注」图标。
- 键盘 / 触屏翻页、全屏、屏幕常亮（Wake Lock）、阅读完成提示。
- PDF 使用 PDF.js 在浏览器端按页渲染：适合页面 / 适合宽度缩放、上下翻页、页码直跳、内嵌目录、PDF 页码书签与笔记，**不把整份 PDF 读入服务器内存**。
- **精确的整书进度**：不再把每一章都当成相同的 1/N，而是按各章实际字数加权，并保留一位小数（例如 24.5%），章节再长再短都不会失真；章节内位置仍是当前页 / 本章页数，滚动模式按实际滚动比例计算。打开旧数据时会自动按新的权重重新计算未读完的书。
- **本地优先的保存与缓存**：翻页或跳章时先同步写入浏览器 `localStorage`，再合并请求同步到服务器；断网或关页后重开仍回到精确的本地位置，联网后自动补传。书架快照与排版偏好也先读本地。封面、插图存入 IndexedDB（封面替换自动淘汰旧版），再次打开书籍或刷新书架时直接用本地 Blob 渲染，不再重复下载，也不用等网络才显示图片。关闭页面时仍用 `keepalive` / `sendBeacon` 兜底，网络异常时自动退避重试。

### 多端实时同步

- Windows 浏览器与华为等手机浏览器打开同一服务器地址，完成一次访问校验即可进入；每台设备自动生成独立 ID 和设备名。
- 基于 SSE（Server-Sent Events）实时广播：书库变化、阅读进度、书签、笔记、排版偏好即时同步；另一台设备翻页 / 跳章时，当前阅读器会自动跟随并提示。
- 事件持久化到 SQLite：断线重连按 `Last-Event-ID` 重放遗漏事件；长时间断线后还会主动与服务器核对一次最新状态。
- 阅读进度写入串行化并只保留最新待发位置，旧请求晚到也不会把进度“拉回去”；多端同时阅读时以服务器最后收到的更新为准。
- 断网或服务暂时不可用时，修改保留在本地并重试，设置面板会显示同步状态。

### 访问校验与 Android App

- **访问校验不是账号系统**：没有用户名、注册、邮箱或用户列表，只有一道共享的校验口令（至少 8 位）。口令只以加盐 `scrypt` 哈希保存在服务端数据库里，不保存明文；首次部署或升级后第一次打开网页时设置口令，设置前所有数据接口返回 `401 SETUP_REQUIRED`。详见 [部署安全说明](docs/DEPLOYMENT.md#8-https-反向代理与安全可选)。
- **手机快捷校验**：在已校验的网页端点击「手机校验」，生成 5 分钟有效、只能使用一次的二维码；Android App 扫码即可获得自己的会话，不用在手机小键盘上反复输入口令。也可以用相机扫码，或手动输入 12 位配对码。
- **轻量 Android App**：原生访问校验页（口令 / 扫码 / 手动配对码）+ 通过校验后的 WebView 书房。书架、阅读进度、书签、笔记、排版和 SSE 实时同步全部复用网页端；安装包约 3.2 MB，支持 Android 8.0+。详见 **[Android 使用与构建说明](docs/ANDROID.md)**。
- **GitHub 编译发布**：推送涉及 `android/**` 的改动到 `main` 后，[Android APK 工作流](.github/workflows/android.yml) 会运行 Android 单元测试与 Lint、构建并验证签名 Release APK，上传 Actions Artifact，并在 GitHub Releases 发布 `android-v<版本>`。也可在 Actions 手动触发。
- **会话与退出**：网页端使用 `HttpOnly`、`SameSite=Lax` 的 Cookie（HTTPS 下带 `Secure`），App 令牌用 Android Keystore AES-GCM 加密保存。退出校验会撤销当前服务端会话并清理本机阅读缓存；各设备会话彼此独立。

### 笔记、足迹与 PWA

- 「书签与笔记」时间线页集中查看所有书的摘录与想法，支持按类型、关键词筛选，点击即可回到原文位置。
- 「阅读足迹」展示累计 / 本周阅读时长、最近 7 天柱状图、藏书格式分布和已连接的浏览器设备，可移除不再使用的设备。
- 可安装为 PWA（主屏幕图标、独立窗口）；Service Worker 缓存应用外壳与静态资源，API 请求不缓存；提供离线提示页。

## 界面预览

<p align="center">
  <img src="docs/screenshots/reader-paper.jpg" width="49%" alt="默认夜阑深色主题分页阅读" />
  <img src="docs/screenshots/reader-night-notes.jpg" width="49%" alt="夜阑主题与书签笔记" />
</p>
<p align="center">
  <img src="docs/screenshots/pdf-reader.jpg" width="49%" alt="PDF 阅读器" />
  <img src="docs/screenshots/mobile-reader-night.jpg" width="24%" alt="手机端夜读" />
  <img src="docs/screenshots/mobile-library.jpg" width="24%" alt="手机端书架" />
</p>

## 快速开始

服务器**只需要拉取 GitHub Actions 构建好的预编译镜像**：不需要安装 Node.js，不在服务器运行 `npm ci`，也不执行 `docker build`。每次推送 `main`，Actions 都会在 `ubuntu-latest` 上构建 `linux/amd64` 镜像、运行容器冒烟测试，然后发布到 GitHub Container Registry（GHCR）：

- `ghcr.io/windf1y/goread:latest`
- `ghcr.io/windf1y/goread:sha-<7 位提交号>`（固定版本，方便回滚）

### 方式 A：`git clone` + Docker Compose（服务器已装 Docker，推荐）

如果服务器已经有 Docker（带 Compose v2），克隆后直接拉取并启动即可，**不需要先复制 `.env`**，默认端口 8787、上传上限 100MB、时区 `Asia/Shanghai` 全部可用：

```bash
git clone https://github.com/windf1y/goread.git
cd goread
docker compose pull goread
docker compose up -d --no-build
```

如果当前用户没有 Docker 权限，在命令前加 `sudo`（例如 `sudo docker compose pull goread`）。这就是给 2 核 2GB 服务器准备的默认路径：服务器只下载 GHCR 上已构建好的镜像，不安装构建依赖、不编译前端，通常不需要为构建增加 swap。

启动后打开 `http://服务器IP:8787`，首次会进入「设置一个校验口令」页面：无需用户名或注册，设置一个至少 8 位的校验口令即可。已有书库不受升级影响。只建议在可信局域网临时设置 `GOREAD_AUTH=off` 关闭访问校验；公网访问请使用 HTTPS。

默认的 [docker-compose.yml](docker-compose.yml) 只有 `image`、没有 `build`。升级时等待新的 `main` 构建成功，再执行 `docker compose pull goread && docker compose up -d --no-build`；`goread-data` 数据卷不受影响。需要回滚或固定版本时，在 `.env` 设置 `GOREAD_IMAGE=ghcr.io/windf1y/goread:sha-<7 位提交号>`。当前 GHCR 包可匿名拉取；如果镜像被设为私有，先在服务器上执行 `docker login ghcr.io`（PAT 需要 `read:packages`）。

> 这条默认路径由 GitHub Actions 实际验证：构建 runner 上先用本地覆盖文件从当前源码构建镜像并通过冒烟测试、发布 GHCR；随后在干净 runner 上换回默认的只拉取 compose 文件并执行 `deploy.sh`，不进行本地 build，验证健康检查通过。

### 方式 B：一键脚本（自动安装 Docker，完全从零）

适合一台干净的 Linux 服务器（Ubuntu / Debian / 常见云主机）。脚本会自动检查并安装 Docker、生成 `.env`、拉取 GHCR 预编译镜像并启动容器，然后等待健康检查通过并打印访问地址；**不会在服务器上构建镜像**。

```bash
git clone https://github.com/windf1y/goread.git
cd goread
bash deploy.sh
```

- 默认访问地址：`http://服务器IP:8787`（手机与电脑在同一局域网可直接用内网 IP）。
- 已装 Docker 也可以用这个脚本：它会生成 `.env`（缺少时才生成，不覆盖已有配置）、执行 `docker compose pull goread` 与 `docker compose up -d --no-build`，自动等待健康检查，最后打印内网 / 本机访问地址。
- 需要公网访问、HTTPS、PWA 安装、反向代理（Caddy / Nginx + Basic Auth）、备份恢复、升级与排错，请直接看 **[部署文档](docs/DEPLOYMENT.md)**，其中每一步都给出了可直接复制的命令。
- 2 核 2GB 小内存机器直接使用默认路径即可，不需要为构建准备 swap；运行时的内存上限仍是 512MB。
- 脚本生成的 `.env` 默认 `GOREAD_PORT=8787`、`MAX_UPLOAD_MB=100`、`TZ=Asia/Shanghai`、`GOREAD_IMAGE=ghcr.io/windf1y/goread:latest`；已有 `.env` 时重复运行不会覆盖。
- 需要在本机从源码构建的开发机或 CI（不推荐低内存服务器）：`docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build`。这条可选路径需要约 1GB 以上内存，见[部署文档的本地构建说明](docs/DEPLOYMENT.md#13-低内存机器服务器只拉取预编译镜像)。

### 方式 C：不用 Docker，直接 Node.js 运行

需要 **Node.js 24（最低 22.13，因为使用内置 `node:sqlite`）**。这种方式必须在目标机 `npm ci && npm run build`，**不适合 2 核 2GB 服务器**；请优先使用上面的 GHCR 预编译镜像。项目无原生编译依赖。

```bash
npm ci
npm run build
export HOST=0.0.0.0 PORT=8787 DATA_DIR=/var/lib/goread
npm start
```

PowerShell：

```powershell
npm ci
npm run build
$env:HOST='0.0.0.0'; $env:PORT='8787'; $env:DATA_DIR='D:\goread-data'
npm start
```

`npm start` 会以 `--max-old-space-size=384` 启动服务，与 Docker 编排的低内存策略一致；如需调整堆上限，可直接运行 `node --max-old-space-size=512 dist/server/index.js`。注意服务端不会自动读取 `.env`（`.env` 供 Docker Compose 使用），直接运行时请通过环境变量传入配置。

### 本地开发

```bash
npm install
npm run dev
```

`npm run dev` 会同时启动后端（`tsx watch server/index.ts`，端口 8787）与 Vite 前端（默认 5173，`/api` 代理到 8787）。手机真机调试可用 `http://电脑局域网IP:5173`。生产环境请使用 `npm run build && npm start` 或 Docker。

## 配置项

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `8787` | 服务监听端口（容器内固定为 8787，由 `GOREAD_PORT` 映射到宿主机） |
| `HOST` | `0.0.0.0` | 监听地址；只允许本机访问可设为 `127.0.0.1` |
| `DATA_DIR` | `./data`（Docker 内为 `/data`） | 全部运行数据：SQLite 数据库、原始书籍、封面、内嵌资源、上传临时文件 |
| `CLIENT_DIR` | `./dist/client` | 构建后的前端静态目录 |
| `MAX_UPLOAD_MB` | `100` | 通用上传上限；默认主要约束 PDF 体积（其他格式另有固定上限，见下表） |
| `TZ` | 容器内 `Asia/Shanghai` | 影响阅读统计的“今天”和日志时区；直接运行 Node 时同样遵循该环境变量 |
| `GOREAD_AUTH` | `on` | 访问校验总开关。默认开启；仅可信局域网或自动化回归可显式设为 `off`，关闭后网页与 API 直接开放 |
| `GOREAD_IMAGE` | `ghcr.io/windf1y/goread:latest` | Docker Compose 默认拉取的预编译镜像；可固定为 GitHub Actions 发布的 `sha-<7 位提交号>` 标签以回滚 |

### 上传大小与内存保护

`MAX_UPLOAD_MB` 默认 **100MB**，上传弹窗展示的“单本最大 XX MB”来自 `/api/health`。为保护 2GB 小内存服务器，解析类格式还设有更低的服务端固定上限（修改 `MAX_UPLOAD_MB` 不会提高它们）：

| 格式 | 扩展名 | 有效上限 | 说明 |
| --- | --- | --- | --- |
| TXT | `.txt` | 30MB | 自动识别 UTF-8 / UTF-16 / GB18030 / Big5 等编码与常见章节标题 |
| EPUB | `.epub` | 40MB | 另有解压后 ≤40MB、条目 ≤4000、单图 ≤12MB 的解析保护 |
| PDF | `.pdf` | 跟随 `MAX_UPLOAD_MB`（100MB） | 服务端只校验并保存原文件，客户端按页渲染 |
| MOBI / AZW3 | `.mobi` `.azw3` | 60MB | 支持 KF8 / AZW3 与旧版 MOBI |
| FB2 | `.fb2` | 40MB | XML 解析，内嵌图片转存为资源 |
| HTML | `.html` `.htm` | 15MB | 自动去广告 / 导航 / 脚本，保留正文与图片 |
| Markdown | `.md` `.markdown` | 10MB | 支持 front matter，按 H1/H2 分章 |

> 这些数值来自源码中的 `FORMAT_MEMORY_LIMITS_MB`（`server/app.ts`）与 EPUB 内部常量（`server/parser/epub.ts`）。完整的内存分析、实测数据与调优建议见 **[部署文档第 7 节](docs/DEPLOYMENT.md#7-上传大小与内存风险max_upload_mb)**。

## 低内存部署说明（2 核 / 2GB）

针对“2 核 2GB、可用内存不足 700MB、带宽 200Mbps、约 40GB 存储”的目标环境，默认配置已经按低内存思路收敛：

- 容器限制 `mem_limit: 512m`、`cpus: 1.5`，Node 堆 `--max-old-space-size=384`；单进程运行，无外部数据库和 Redis。
- 上传流式落盘，不整本进入内存；真正占内存的是解析阶段，因此文本 / EPUB / MOBI 设置了上面的固定上限。
- 实测（Windows + Node 24 开发环境）：空闲生产进程 Working Set 约 55–78MB；极端 600 章、解压后 36MB 重复文本的 EPUB，在 384MB 堆限制下解析后 RSS 约 378MB，用时约 12 秒（无堆上限时 RSS 约 560MB）；普通小说通常远低于此。
- 默认部署只从 GHCR 拉取由 GitHub Actions 构建、冒烟并发布的 `linux/amd64` 镜像，**不在服务器执行 `npm ci`、Vite 或 `docker build`**，2 核 2GB 无需为构建准备 swap。只有可选的本地源码构建（开发机 / CI）才需要约 1GB 以上内存。
- 解析为单进程同步工作；导入一部很大的书时，其他请求会短暂排队，这是个人阅读器场景下为低内存做的取舍。
- 移动端和桌面端都以静态轻量前端为主，PDF 按需加载 PDF.js 分包；大 PDF 的渲染内存主要消耗在客户端浏览器。

更完整的建议（预编译镜像、Caddy/Nginx、HTTPS、PWA、备份恢复、升级）见 **[部署文档](docs/DEPLOYMENT.md)**。

## 项目结构

```
├─ src/                    React 19 + Vite 前端
│  ├─ pages/               书架、书籍详情、阅读器入口、书签与笔记、阅读足迹
│  ├─ components/          上传弹窗、BookCover、布局、弹窗、Toast 等
│  ├─ reader/              FlowReader（TXT/EPUB/MOBI/FB2/HTML/MD）、PdfReader、面板
│  ├─ context/             AppContext：书库、偏好、SSE 同步、Toast
│  ├─ styles/              设计令牌、书架、页面、阅读器主题（按文件拆分）
│  └─ api.ts               REST + SSE 客户端
├─ server/                 Express 5 + node:sqlite 后端
│  ├─ index.ts             入口与静态资源 / SPA 服务
│  ├─ app.ts               REST API、上传、封面、事件路由
│  ├─ db.ts                SQLite 存储层（WAL，外键级联）
│  ├─ sync.ts              SyncHub：SSE 广播、事件持久化与断线重放
│  └─ parser/              TXT / EPUB / PDF / MOBI·AZW3 / FB2 / HTML / Markdown 解析
├─ shared/types.ts         前后端共享类型
├─ public/                 PWA 清单 / 图标 / Service Worker / PDF.js 运行时资源
├─ android/                Android App（Kotlin + Gradle 8.9 + WebView；独立构建，不参与 npm build）
│  ├─ app/src/main/        原生访问校验页、扫码、ApiClient、Keystore 令牌存储、WebView 容器
│  ├─ app/src/test/        地址规范化、配对码、二维码载荷、Cookie 解析的 JVM 单元测试
│  ├─ signing/             公开的侧载社区签名密钥（非机密）
│  └─ gradle/wrapper/      Gradle 8.9 Wrapper
├─ .github/workflows/      docker.yml（镜像构建/冒烟/发布）与 android.yml（APK 构建/测试/Release）
├─ tests/                  Vitest 单元与 API 集成测试；tests/e2e Playwright 端到端测试
├─ scripts/                图标生成、E2E 测试服务器等辅助脚本
├─ docs/DEPLOYMENT.md      从零部署与运维手册（中文）
├─ docs/ANDROID.md         Android 使用、扫码校验、签名与构建说明
├─ Dockerfile / docker-compose.yml / docker-compose.build.yml / deploy.sh / .env.example
└─ playwright.config.ts / vitest.config.ts / tsup.config.ts / vite.config.ts
```

### 技术栈与数据流

- **前端**：React 19、React Router、TypeScript、Vite、lucide 图标；无重型 UI 框架，全部样式为手写 CSS。
- **后端**：Node.js 24、Express 5、TypeScript（tsup 打包）；SQLite 使用 Node 内置 `node:sqlite`（WAL 模式），无需原生编译。
- **访问校验**：单道共享口令（scrypt 哈希）→ 服务端随机会话令牌（数据库只存 SHA-256）；浏览器用 HttpOnly Cookie，App 用 Keystore 加密存储并通过 CookieManager 注入同一套会话。扫码配对另有 `auth_pairings` 一次性码表，过期与限速均由服务端控制。
- **同步**：每个变更先写 SQLite 再发布 SSE 事件（`id/type/bookId/deviceId/payload/createdAt`）；客户端收到后更新本地状态并广播 `goread:sync` 事件给阅读器等子视图。事件保留最近约 3000 条用于重放。
- **解析**：上传文件经 multer 写入临时目录 → 校验扩展名 / 大小 / 文件头 / SHA-256 → 各格式解析器产出元数据、章节 HTML 与正文、封面及资源文件 → 单事务写入 SQLite 并移动到最终文件路径；失败自动清理临时文件。
- **存储**：`DATA_DIR` 下 `goread.db`、`files/`（原始文件）、`covers/`、`assets/`（EPUB/FB2/HTML/MD 内嵌图片）、`tmp/`。删除书籍会级联删除章节、书签、笔记、资源文件和磁盘文件；历史阅读时长按其统计日期保留。

## 测试与质量

```bash
npm run typecheck   # 前端 + 服务端 + 测试 TypeScript 严格检查
npm test            # Vitest：40 个单元 / API 集成测试
npm run test:e2e    # Playwright：17 个桌面与手机视口 E2E 测试（自动先 npm run build）
```

- **Vitest（40 项全部通过）**：除原有编码 / 解析 / API / SSE 覆盖外，新增访问校验的 7 项集成测试（首次设置、口令哈希、Cookie 属性、会话独立性/撤销/过期、口令校验与配对码限速、二维码一次性认领/重放/过期/替换、HTTPS 代理下的 Secure Cookie、显式关闭校验）和 4 项配对辅助函数测试。
- **Playwright E2E（17 项全部通过，测试中真实启动生产构建与独立临时数据目录）**：
  - 桌面 1440×960：8 格式上传与书架管理、TXT 全功能阅读（翻页、夜间模式、滚动、目录、搜索、书签、笔记、编辑、持久化、全局笔记页、回到原文）、双设备实时跟随、EPUB 脚注内链分页定位、保存请求乱序保护、PDF 渲染 / 翻页 / 缩放 / 跳页 / 书签、PDF 加载期间远端页码保护、FB2 / HTML / Markdown / MOBI 打开、排版偏好失败重试、全局笔记 / 足迹 / 设备管理、PWA 清单与 Service Worker 注册；新增出版社式行内「注」图标几何尺寸断言（按正文字号缩小、位于首行、段落仍首行缩进两端对齐、整段插图保持块级居中）、跨章节脚注往返与同文档脚注跳列、无 `goread-*` 标记的旧版已存章节仍能恢复行内小图标、断网时进度即时写入本地并重载恢复、联网后按字数加权补传、插图与封面二次打开零网络请求且由本地 Blob 渲染的断言。
  - 手机 390×844（触控 + 移动视口 + 2x DPR）：手机端上传、书架、阅读翻页、设置底部面板、笔记抽屉、返回详情、无横向溢出、EPUB 图片加载。
  - 访问校验（2 项，独立启动默认开启校验的生产服务）：首次设置校验口令 → 网页校验 → 生成二维码（校验本机地址警告与「手机访问地址」改写）→ 以 Android App 的同一请求格式认领 → 弹窗轮询显示已连接 → 重复认领返回 410 → 退出后旧 Cookie 失效且本机阅读缓存清空 → 错误口令提示 → 正确口令重新进入；手机视口完成口令校验、访问校验面板与扫码弹窗宽度检查。
- **Android 本地构建验证**：`lintDebug`、`testDebugUnitTest`（10 项）、`assembleDebug`、`assembleRelease` 通过，Release APK 通过 `apksigner verify`（v2/v3 签名）及 `aapt2 dump badging`（`com.goread.app`、`1.0.0`、minSdk 26）；Lint 为 0 error、1 warning（保留 minSdk 26 所需的自适应图标 `-v26` 目录）。
- **额外手工验证**：在公版 EPUB2 / EPUB3 样例（*Pride and Prejudice*，Gutenberg）和真实 MOBI / AZW3 样例上运行过解析器兼容性检查。

### 验证范围说明

本仓库当前开发环境为 Windows + Node 24 + Chrome；Docker 镜像在 GitHub Actions 的 Ubuntu Linux runner 上验证，**没有真机 EMUI，也没有实际登录你的 2 核 2GB 服务器**：

- **本次 GitHub Actions（`ubuntu-latest`）实际通过**：提交 [`b03158a`](https://github.com/windf1y/goread/commit/b03158aaf762bfc36af7c338f2e3e548c86747bb) 的 [Android APK 运行](https://github.com/windf1y/goread/actions/runs/51252782568) 完成 `lintDebug`、10 项 JVM 单元测试、`assembleRelease`、签名/包信息校验、Artifact 上传，并更新 [android-v1.0.0 发布页](https://github.com/windf1y/goread/releases/tag/android-v1.0.0)；[Docker build, smoke test & publish 运行](https://github.com/windf1y/goread/actions/runs/51252782423) 在干净 runner 上构建并启动容器，首次设置口令、会话 Cookie、二维码认领/重放、上传 TXT 与章节读取的冒烟测试全部通过。
- **2 核 2GB 服务器的只拉取部署路径已实际通过**：提交 [`59af90e`](https://github.com/windf1y/goread/commit/59af90e) 的 [Docker 工作流运行](https://github.com/windf1y/goread/actions/runs/51256662640) 先在 runner 上用构建覆盖文件从源码构建并冒烟，发布 `ghcr.io/windf1y/goread:sha-59af90e` 与 `:latest`；再把容器停掉、`unset COMPOSE_FILE`，用默认的只拉取 Compose 文件和 `GOREAD_IMAGE=…:sha-59af90e bash deploy.sh` 重新部署，不执行本地 build，健康检查通过。全套步骤（含设置口令、Cookie 会话、二维码配对/重放、上传读取、GHCR 拉取部署）均成功。
- **本次本地已验证（Windows + Node 24 + Chrome + JDK 21 + Android SDK 35）**：`npm run typecheck`、`npm test`（40 项）、`npm run test:e2e`（17 项）、`npm run build`；Android 的 Lint、10 项 JVM 单元测试、Debug 与签名 Release APK 构建和签名/包信息校验。`deploy.sh`、Compose 文件和 Docker 工作流的最新改动已通过 `bash -n` / YAML 解析，并在上面的 GitHub Actions Linux runner 上实际执行；当前 Windows 环境没有 Docker daemon，未在本机运行容器。
- **仍需确认**：真实 Android 手机（尤其无 GMS 的华为设备）上的相机扫码、系统文件选择器和 WebView 表现；2 核 2GB 主机上的实际运行表现；真实华为浏览器 PWA 安装/Wake Lock。当前环境没有 Android 模拟器/真机，原生界面未做设备截图级验证。
- 低内存策略基于本机解析基准测试与代码分析，部署文档给出了保守参数。当前开发环境没有 Docker daemon；默认部署的「只拉取预编译镜像、不本地 build」路径由 GitHub Actions 的 Docker 工作流在 Linux runner 上实际执行验证。

## 使用与安全提醒

- **没有账号系统，但默认有「访问校验」**。它是一道共享口令，不是多用户隔离：知道口令或出示有效会话的人都能访问同一份书库。公网部署仍建议加 HTTPS，并让 8787 只监听本机或置于 VPN / Cloudflare Access 之后。`GOREAD_AUTH=off` 会完全关闭校验，仅用于可信局域网。
- 不要同时暴露反向代理后的地址和源站端口；用 `.env` 的 `GOREAD_PORT=127.0.0.1:8787` 或防火墙只允许本机回代访问。
- **备份**：所有数据在 `goread-data` 卷（Docker）或 `DATA_DIR`。停机后备份整个卷 / 目录即可（SQLite 使用 WAL，最好通过 Docker 停服备份，命令见部署文档）。
- **PWA 安装与屏幕常亮**：浏览器要求安全上下文，局域网 HTTP 基本阅读正常，但安装 PWA、Wake Lock 等功能通常需要 HTTPS（部署文档给 Caddy 自动 HTTPS 配置）。
- **暂不包含**：多用户隔离 / 共享书库、PDF 文本搜索与批注、iOS 客户端、云端存储同步、EPUB 内嵌音频视频播放。Android App 是原生校验页 + WebView 外壳，已由 [Android APK 工作流](.github/workflows/android.yml) 构建并发布 [android-v1.0.0](https://github.com/windf1y/goread/releases/tag/android-v1.0.0)（真机仍待验证）。
- **已知边界**：全书搜索只索引流式文本格式（TXT/EPUB/MOBI/FB2/HTML/MD，不含 PDF）；单次最多返回前 200 个命中章节并在界面提示输入更精确的关键词；EPUB 按 spine 文档切分章节；大文件解析会短暂阻塞单进程。

## 后续发布到 GitHub

远端已配置为 <https://github.com/windf1y/goread>，当前代码在 `main` 分支。日常更新（服务器只拉取镜像，不编译）：

```bash
# 服务器上（以 /opt/goread 为例）
cd /opt/goread
git pull --ff-only
docker compose pull goread
docker compose up -d --no-build
```

数据保存在命名卷 `goread-data`，重建容器不会丢书。推送新的提交后，GitHub Actions 的 **Docker build, smoke test & publish** 流程会在干净 Linux runner 上从源码构建镜像、验证首次设置校验口令 / Cookie 会话 / 一次性二维码配对 / 上传读取，再把镜像发布到 GHCR；随后还会用默认 Compose 文件和 `deploy.sh` 验证「只拉取预编译镜像、不本地 build」的服务器部署路径（见 `.github/workflows/docker.yml`）。涉及 `android/**` 的推送还会触发 **Android APK** 流程，测试、Lint、构建并校验签名 APK，上传 Artifact 并在 Release 发布 APK（见 `.github/workflows/android.yml` 与 [docs/ANDROID.md](docs/ANDROID.md)）。
