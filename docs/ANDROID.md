# 灯下 Android App

灯下 Android 客户端是一个轻量原生外壳 + 现有网页书房的组合：

- **原生部分**：访问校验页（校验口令、相机扫码、手动配对码）、Android Keystore 加密的令牌存储、WebView 容器、错误重试、文件选择器。
- **通过校验后的页面**：直接加载你部署的灯下网页端，因此书架、阅读进度、书签、笔记、排版偏好、阅读统计与 SSE 实时同步沿用同一套实现。
- **没有账号体系**：没有用户名、注册、邮箱或用户列表。自托管服务只有一道共享的「访问校验口令」。手机可以扫描已验证网页端生成的一次性二维码，免输口令进入。

安装包约 **3.2 MB**，支持 **Android 8.0+（API 26+）**。这不是应用商店版本，也不是把网页打包成第二个阅读器；它的目标是用尽量少的原生代码把手机上的打开、校验和继续阅读做好。

## 下载与安装

推送到 `main` 后，[Android APK 工作流](../.github/workflows/android.yml) 会自动：

1. 运行 Android 单元测试和 Lint；
2. 构建签名的 Release APK；
3. 校验 APK 签名、包名、版本号和压缩包完整性；
4. 上传 Actions Artifact（保留 30 天）；
5. 在 GitHub Releases 创建/更新 `android-v<版本>` 发布页。

发布页：<https://github.com/windf1y/goread/releases>（查找 `android-v1.0.0`）。

也可以在 GitHub 仓库的 **Actions → Android APK → Run workflow** 手动触发。浮动标签 `main` 的 Artifact 名称形如 `goread-android-v1.0.0`，其中包含：

- `goread-android-v1.0.0.apk`
- `goread-android-v1.0.0.apk.sha256`

Android 安装步骤：

1. 在手机浏览器打开 Release 里的 APK 下载链接，允许浏览器「安装未知来源应用」。
2. 安装并打开「灯下」。
3. 若首次从旧版本升级且签名不一致，先卸载旧 App 再安装；**服务端书库、进度和笔记不受影响**，重新校验后会从服务器同步。

> 发布包使用仓库内的**社区自签名密钥**（`android/signing/goread-community.jks`，别名和口令均为 `goread-community`）。它是公开的，只用于让 sideload 的后续版本保持签名一致，方便覆盖安装；它不代表应用商店或官方信任背书。只从你信任的仓库 Release 或自己构建的 Artifact 安装。想用自己的私钥签名时，替换该 keystore（以及 `android/app/build.gradle.kts` 中的签名配置）；换签名后需要卸载旧版再安装。

## 首次使用与扫码校验

### 1. 先在网页端设置校验口令

升级到带访问校验的版本（或全新部署）后，**首次打开网页**会看到「设置一个校验口令」页面。口令至少 8 位，确认后即进入书架。这里没有用户名，也不需要注册。

在校验口令设置之前，所有书库、进度、笔记等数据接口都会返回 `401 SETUP_REQUIRED`；`/api/health` 仍然公开用于容器健康检查。

### 2. 在 Android App 中校验

首次打开 App 是原生校验页，有两个标签：

- **口令校验**：填写服务器根地址（如 `http://192.168.1.8:8787` 或 `https://read.example.com`）和校验口令，点击「校验并进入」。
- **扫码校验**：
  1. 在已经通过校验的网页端，点击侧栏底部的二维码按钮（「手机校验」），或手机网页端「阅读足迹」页最下方的「访问校验 → 用手机扫码校验」。
  2. 网页会显示二维码与等价的手动配对码。用 App 的「扫描网页二维码」扫描；如果相机权限不可用，也可以输入配对码。
  3. 配对成功后 App 自动进入书架，不需要再输口令。

网页端弹窗会提示二维码 5 分钟后失效、只能使用一次。每次刷新会生成新码，并使同一网页会话之前未使用的二维码失效。

### 3. 手机访问地址

二维码里同时包含服务器地址，App 扫码后不需要预先填写服务器。网页弹窗里的「手机访问地址」默认取当前网页地址，可以手动修改：

- 如果你在电脑上通过 `http://localhost:8787` 或 `http://127.0.0.1:8787` 打开网页，弹窗会提示这是本机地址、手机无法连接；请改为电脑的**局域网 IP**（如 `http://192.168.1.8:8787`）或公网 HTTPS 域名。
- 公网访问建议在前面加 HTTPS 反向代理（Caddy / Nginx），二维码里填 `https://你的域名`。
- App 允许 HTTP 仅用于自托管局域网场景；`WebView` 禁止混合内容（HTTPS 页面不会加载 HTTP 子资源）。

### 4. 退出校验与会话

- 网页侧栏底部或手机网页「阅读足迹 → 访问校验」中可以点击「退出校验」。服务端会撤销本设备的会话，同时网页会清除本机书架/进度/笔记缓存与图片缓存（保留设备 ID，方便设备列表一致）。
- 在 App 的 WebView 中退出校验时，网页会通过 JS bridge 通知原生层：清掉 Android Keystore 中的令牌与 WebView Cookie，然后回到 App 的原生校验页。
- 网页会话默认 30 天；每次打开或回到前台会检查状态。会话过期/被撤销时，App 会回到校验页并提示重新校验。
- 不同设备的会话互相独立：退出网页端不会撤销已经扫码配对的手机端会话，反之亦然。

## 安全设计

| 项目 | 实现 |
| --- | --- |
| 校验口令 | 使用 Node 内置 `scrypt`（N=16384、r=8、p=1），每个口令 16 字节随机盐，以 `scrypt$…$salt$hash` 形式存入 SQLite；比较使用 `timingSafeEqual`。不会保存或记录明文口令。 |
| 会话 | 32 字节随机令牌；数据库只保存 SHA-256 哈希；浏览器用 `goread_session` Cookie（`HttpOnly`、`SameSite=Lax`、`Path=/`，HTTPS 或 `X-Forwarded-Proto: https` 时加 `Secure`）。App 的令牌用 Android Keystore AES-256-GCM 加密后存入应用私有 SharedPreferences。 |
| 二维码配对码 | 12 位、32 字符字母表（去掉易混淆的 `0/O/1/I`），约 60 位熵；数据库只保存哈希；5 分钟 TTL、一次性使用、只能由已通过校验的网页会话生成。 |
| 暴力尝试 | 口令校验按来源 IP 限速：10 分钟内最多 8 次失败，锁定期内即使口令正确也返回 429；配对码认领按来源 IP 限速：10 分钟内 12 次失败。 |
| Android 容器 | WebView 只允许当前服务器同源导航；其他 http(s)/mailto/tel 链接交给系统浏览器；禁止文件/内容访问与混合内容；关闭多窗口与 JS 自动弹窗；JS bridge 只暴露 `onAuthInvalidated(reason)`，不暴露任何令牌。 |
| 本机缓存 | 退出校验或会话失效时清除 WebView Cookie、WebStorage、HTTP 缓存、前端 localStorage 书架/偏好与 IndexedDB 图片缓存；清单禁用 Android 自动备份和换机迁移。 |
| 默认值 | 访问校验默认开启（`GOREAD_AUTH=on`）。仅当显式设置 `GOREAD_AUTH=off` 才关闭（可信局域网/自动化回归用）；关闭后网页与 API 直接开放，原生校验页在口令校验时也能识别开放模式并直接进入 WebView。 |

补充说明：

- 这是**单用户/家庭共享口令**级别的访问校验，不是多用户隔离系统。任何知道口令的人都可以访问同一份书库。
- 校验口令和 QR 可防止陌生访问，但公网部署仍应使用 HTTPS，并尽量把 8787 只绑定 `127.0.0.1` 由反向代理访问，或放在 VPN/Cloudflare Access 后。
- 全新部署在设置口令之前，第一个完成设置的人会成为口令持有者；请启动后尽快完成首次设置，不要长时间在公网暴露未初始化的实例。
- 会话与失败计数存于服务端 SQLite / 进程内存。重启 Node 进程会清空内存中的失败计数，但不会恢复已退出的会话。

## 本机开发与构建

需要 JDK 17 或更高版本、Android SDK（compileSdk 35、build-tools 35.0.0）。仓库自带 Gradle Wrapper。

```bash
cd android
./gradlew lintDebug testDebugUnitTest assembleRelease
```

Windows：

```powershell
cd android
.\gradlew.bat lintDebug testDebugUnitTest assembleRelease
```

产物：

- Debug（后缀 `.debug`，可与 Release 并存）：`android/app/build/outputs/apk/debug/app-debug.apk`
- Release：`android/app/build/outputs/apk/release/app-release.apk`

在 Android Studio 中直接打开 `android/` 目录也可以。修改版本号时同时更新 `android/app/build.gradle.kts` 里的 `versionCode`（递增）和 `versionName`；工作流从 `versionName` 读取发布标签。

### 目录

```
android/
├─ app/src/main/java/com/goread/app/
│  ├─ MainActivity.kt          原生校验页 + 扫码 + WebView 容器 + JS bridge
│  ├─ ApiClient.kt             /api/auth/login 与 /api/auth/pair/claim 客户端
│  ├─ SecureTokenStore.kt      Android Keystore AES-GCM 令牌存储
│  ├─ ServerAddress.kt         服务器根地址规范化
│  ├─ PairingCode.kt           配对码规范化/输入格式化
│  ├─ PairingPayload.kt        goread://pair?... 二维码载荷解析
│  ├─ SessionCookie.kt         Set-Cookie 读取与 Cookie 值生成
│  └─ MaxWidthLinearLayout.kt  平板上的内容宽度上限
├─ app/src/main/res/           原生校验页布局、矢量图标、启动图标
├─ app/src/test/               JVM 单元测试（地址、配对码、二维码载荷、Cookie）
├─ signing/goread-community.jks  公开的侧载自签名密钥（非机密）
├─ gradle/wrapper/             Gradle 8.9 Wrapper
└─ build.gradle.kts / app/build.gradle.kts
```

`scripts/gen-android-icons.py` 从 `public/icons/` 重新生成 Android 启动图标和校验页 logo；生成结果已提交，正常构建不需要 Python。

### 已完成的验证（1.0.0）

- `lintDebug`、`testDebugUnitTest`、`assembleDebug`、`assembleRelease` 通过；10 个 Android JVM 单元测试覆盖地址规范化、配对码、二维码载荷与 Cookie 解析。Lint 为 0 error、1 warning：minSdk 已是 26 时提示自适应图标可不带 `-v26`，但移到默认目录会导致 AAPT 找不到 manifest 引用的图标，因此保留 `mipmap-anydpi-v26`。
- Release APK（约 3.17 MB）通过 `apksigner verify`（APK Signature Scheme v2/v3）与 `aapt2 dump badging`，包名 `com.goread.app`、版本 `1.0.0`、minSdk 26。
- 后端访问校验测试覆盖：首次设置、口令哈希、Cookie 属性、会话撤销/过期、口令尝试限速、二维码生成/认领/重放/过期/替换/限速；Playwright 在真实 Chrome 中覆盖首次设置、口令校验、二维码弹窗（含手机访问地址修改与轮询连接成功）、手机视口无横向溢出和退出后缓存清理。
- 网页端与后端在 Windows + Node 24 + Chrome 下本地验证通过。提交 [`b03158a`](https://github.com/windf1y/goread/commit/b03158aaf762bfc36af7c338f2e3e548c86747bb) 的 [Android APK 工作流运行](https://github.com/windf1y/goread/actions/runs/51252782568) 已在 GitHub 的 `ubuntu-latest` runner 上实际通过：Lint、10 项 JVM 单元测试、签名 Release 构建、`apksigner`/`aapt2`/压缩包校验、Artifact 上传，并更新 [android-v1.0.0](https://github.com/windf1y/goread/releases/tag/android-v1.0.0) 发布页（含 `goread-android-v1.0.0.apk` 与 `.sha256`）。同一提交的 [Docker 冒烟运行](https://github.com/windf1y/goread/actions/runs/51252782423) 也通过了首次设置口令、会话 Cookie、二维码配对与上传/读取回归。

### 已知边界

- 应用不内嵌独立阅读器；所有阅读界面来自你部署的网页端。网页端改了功能后，App 下次打开同一服务器就会获得更新（静态资源缓存由网页端 Service Worker 管理）。
- WebView 的文件选择器使用系统文档选择器，支持在 App 内上传书籍；封面更换、笔记编辑等现有网页功能照常使用。
- 目前没有原生离线下载、推送通知、桌面小组件或 iOS 客户端；离线依赖 WebView/PWA 的已有缓存（HTTPS 下 Service Worker 可用）。局域网纯 HTTP 下页面可访问，但 PWA 离线外壳和 Wake Lock 等安全上下文能力仍然受限。
- 没有多用户隔离，也没有找回校验口令的邮件流程；忘记口令时需要在服务器上重置（删除 `auth_config` 行或删除数据目录中的对应表后重新设置，见部署文档）。
- 公网自建请务必配置 HTTPS。Android 客户端为支持局域网 HTTP 使用了 `usesCleartextTraffic="true"`，不要在不可信网络上用 HTTP 传输口令。
