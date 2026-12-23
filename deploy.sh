#!/usr/bin/env bash
# 灯下 GoRead 一键部署脚本（Linux）
#
# 用法：chmod +x deploy.sh && ./deploy.sh
# 流程：检查/安装 Docker 与 Compose v2 → 生成 .env → 拉取 GitHub Actions 构建并发布的 GHCR 镜像
#       → 启动容器 → 轮询健康检查（最多约 120 秒）→ 打印访问地址、数据目录与常用命令
# 可重复执行：再次运行会拉取最新预编译镜像并重启容器；不会在服务器上编译，命名卷 goread-data 中的数据不会丢失。
# 不会执行任何删除数据卷、重置数据或清理镜像的危险操作。
#
# 说明：本脚本只支持 Linux（Windows 请用 WSL2；macOS 请手动 docker compose）。
#       完整文档见 docs/DEPLOYMENT.md。服务器默认只拉取预编译镜像；仅开发机/CI 才需要本地源码构建。

set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" >/dev/null 2>&1 && pwd)"
cd "$SCRIPT_DIR"

readonly PROJECT_DIR="$SCRIPT_DIR"
readonly ENV_FILE="$PROJECT_DIR/.env"
readonly ENV_EXAMPLE="$PROJECT_DIR/.env.example"
readonly CONTAINER_NAME="goread"
readonly VOLUME_NAME="goread-data"
readonly HEALTH_WAIT_SECONDS=120

# ---------- 输出辅助 ----------
if [ -t 1 ]; then
  C_RESET=$'\033[0m'
  C_BOLD=$'\033[1m'
  C_GREEN=$'\033[32m'
  C_YELLOW=$'\033[33m'
  C_RED=$'\033[31m'
  C_CYAN=$'\033[36m'
else
  C_RESET=""
  C_BOLD=""
  C_GREEN=""
  C_YELLOW=""
  C_RED=""
  C_CYAN=""
fi

info() { printf '%s\n' "${C_CYAN}[信息]${C_RESET} $*"; }
ok()   { printf '%s\n' "${C_GREEN}[完成]${C_RESET} $*"; }
warn() { printf '%s\n' "${C_YELLOW}[提示]${C_RESET} $*"; }
die()  { printf '%s\n' "${C_RED}[错误]${C_RESET} $*" >&2; exit 1; }

usage() {
  cat <<'EOF'
灯下 GoRead 一键部署脚本（Linux）

用法：
  ./deploy.sh          检查环境 → 拉取预构建镜像并启动 → 等待健康检查 → 打印访问地址
  ./deploy.sh --help   显示本帮助

说明：
  - 需要 Linux，以及 root 或 sudo 权限（仅安装 Docker、启动服务时使用）。
  - 首次运行会自动：安装 Docker（官方 get.docker.com 脚本）与 Compose v2、从 .env.example 生成 .env、
    拉取 GitHub Actions 预构建的镜像并启动容器。
  - 不在服务器上运行 npm ci、前端构建或 docker build；2 核 2GB 服务器只拉取预编译镜像。
  - 可重复执行：再次运行会拉取最新镜像并重建容器；数据保存在 goread-data 卷中，不会丢失。
  - 可在 .env 设置 GOREAD_IMAGE=ghcr.io/windf1y/goread:sha-<7位提交号> 固定版本，默认 :latest。
  - 不会删除数据卷，也不会执行任何重置操作。
  - 更多说明见 docs/DEPLOYMENT.md。
EOF
}

# ---------- 全局状态 ----------
SUDO=""
DOCKER=(docker)   # 之后可能变为 (sudo docker)
COMPOSE=()        # docker compose 命令前缀，确定后赋值
TMP_DOWNLOAD=""
HEALTH_URL=""
HEALTH_FAIL_REASON=""

# 从 .env 读取 GOREAD_PORT 后得到的信息
RAW_PORT="8787"
HOST_PORT="8787"
BIND_ADDR=""

cleanup() {
  if [ -n "${TMP_DOWNLOAD:-}" ]; then
    rm -f -- "$TMP_DOWNLOAD" || true
  fi
}
trap cleanup EXIT

# ---------- 基础判断 ----------
is_root() { [ "$(id -u)" -eq 0 ]; }

# 当前不是 root 时设置 SUDO="sudo"；没有 sudo 则返回 1
ensure_sudo() {
  if is_root; then
    SUDO=""
    return 0
  fi
  if command -v sudo >/dev/null 2>&1; then
    SUDO="sudo"
    return 0
  fi
  return 1
}

# 是否有真正在运行的 systemd（容器 / WSL1 里可能只有 systemctl 命令，但没有 systemd 作为 init）
has_systemd() {
  command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]
}

# ---------- 下载与 Docker 安装 ----------
# 下载文件到指定路径：优先 curl，其次 wget
download_file() {
  local url="$1" out="$2"
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL --connect-timeout 15 --retry 2 "$url" -o "$out"
  elif command -v wget >/dev/null 2>&1; then
    wget -q -T 30 -O "$out" "$url"
  else
    return 1
  fi
}

# 两个下载工具都没有时，先通过系统包管理器安装 curl
install_download_tools() {
  if command -v curl >/dev/null 2>&1 || command -v wget >/dev/null 2>&1; then
    return 0
  fi
  info "未找到 curl / wget，先安装下载工具..."
  if command -v apt-get >/dev/null 2>&1; then
    $SUDO env DEBIAN_FRONTEND=noninteractive apt-get update -y \
      && $SUDO env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ca-certificates curl \
      || die "安装 curl 失败，请检查网络后重试，或手动安装 curl 后重新运行本脚本。"
  elif command -v dnf >/dev/null 2>&1; then
    $SUDO dnf install -y curl ca-certificates \
      || die "安装 curl 失败，请检查网络后重试，或手动安装 curl 后重新运行本脚本。"
  elif command -v yum >/dev/null 2>&1; then
    $SUDO yum install -y curl ca-certificates \
      || die "安装 curl 失败，请检查网络后重试，或手动安装 curl 后重新运行本脚本。"
  elif command -v zypper >/dev/null 2>&1; then
    $SUDO zypper --non-interactive install curl ca-certificates \
      || die "安装 curl 失败，请检查网络后重试，或手动安装 curl 后重新运行本脚本。"
  elif command -v apk >/dev/null 2>&1; then
    $SUDO apk add --no-cache curl ca-certificates \
      || die "安装 curl 失败，请检查网络后重试，或手动安装 curl 后重新运行本脚本。"
  elif command -v pacman >/dev/null 2>&1; then
    $SUDO pacman -Sy --noconfirm curl ca-certificates \
      || die "安装 curl 失败，请检查网络后重试，或手动安装 curl 后重新运行本脚本。"
  else
    die "系统缺少 curl 和 wget，且未识别到包管理器（apt/dnf/yum/zypper/apk/pacman）。请先手动安装 curl 后重新运行本脚本。"
  fi
  if ! command -v curl >/dev/null 2>&1 && ! command -v wget >/dev/null 2>&1; then
    die "下载工具安装失败，请手动安装 curl 后重新运行本脚本。"
  fi
}

# 仅在 docker 命令不存在时调用：Linux 上用官方 get.docker.com 脚本自动安装
install_docker() {
  if ! has_systemd; then
    die "未检测到 systemd（/run/systemd/system 不存在），无法自动安装并启动 Docker。请手动安装 Docker Engine 并启动后重新运行本脚本；若是 LXC/容器环境或 WSL1，请改用支持 systemd 的系统（如 WSL2、普通 Linux 虚拟机）。"
  fi
  if ! ensure_sudo; then
    die "自动安装 Docker 需要 root 权限或 sudo。请以 root 运行（sudo ./deploy.sh）后重试。"
  fi
  install_download_tools

  info "未检测到 Docker，正在使用官方脚本安装（https://get.docker.com），可能需要 1~3 分钟..."
  TMP_DOWNLOAD="$(mktemp "${TMPDIR:-/tmp}/goread-get-docker.XXXXXX")"
  if ! download_file "https://get.docker.com" "$TMP_DOWNLOAD"; then
    die "下载 Docker 官方安装脚本失败，请检查服务器网络后重试。"
  fi
  if ! $SUDO sh "$TMP_DOWNLOAD"; then
    die "Docker 安装失败。请查看上方错误输出与网络；也可以参考 https://docs.docker.com/engine/install/ 手动安装后重新运行本脚本。"
  fi
  rm -f -- "$TMP_DOWNLOAD"
  TMP_DOWNLOAD=""

  if ! command -v docker >/dev/null 2>&1; then
    die "Docker 安装脚本已结束，但仍找不到 docker 命令。请重新登录终端，或手动检查安装后重试。"
  fi

  # 官方脚本一般已 enable + start；这里再明确确保一次，失败也不致命（下面会统一检查守护进程）
  if has_systemd; then
    $SUDO systemctl enable --now docker >/dev/null 2>&1 || true
  fi
  ok "Docker 已安装并设为开机自启。"
}

# 尝试启动未运行的 Docker 守护进程，并等待最多 10 秒
start_docker_daemon() {
  local i
  if has_systemd; then
    info "Docker 守护进程未运行，尝试启动 docker 服务..."
    $SUDO systemctl start docker || true
  elif command -v service >/dev/null 2>&1; then
    info "未检测到 systemd，尝试用 service 启动 Docker 服务..."
    $SUDO service docker start >/dev/null 2>&1 || true
  else
    die "Docker 守护进程未运行，且系统没有 systemd，无法自动启动。请手动启动 Docker（例如 sudo dockerd &）后重新运行本脚本。"
  fi
  for i in 1 2 3 4 5 6 7 8 9 10; do
    if [ -n "$SUDO" ]; then
      if $SUDO docker info >/dev/null 2>&1; then return 0; fi
    else
      if docker info >/dev/null 2>&1; then return 0; fi
    fi
    sleep 1
  done
  return 1
}

# 确认能访问 Docker 守护进程，并把可用命令（docker 或 sudo docker）写入 DOCKER 数组
resolve_docker() {
  if docker info >/dev/null 2>&1; then
    DOCKER=(docker)
    return 0
  fi

  if ! ensure_sudo; then
    die "无法访问 Docker 守护进程，且当前用户不是 root、系统也没有 sudo。请以 root 运行本脚本（sudo ./deploy.sh），或启动 Docker 并把当前用户加入 docker 组后重新登录再试。"
  fi

  if [ -n "$SUDO" ] && $SUDO docker info >/dev/null 2>&1; then
    DOCKER=(sudo docker)
    warn "当前用户不在 docker 组中，后续 Docker 命令将自动通过 sudo 执行（可能会提示输入密码）。"
    return 0
  fi

  # 已安装但守护进程未运行：尝试启动一次
  if ! start_docker_daemon; then
    die "Docker 守护进程启动失败。请查看 \"systemctl status docker\"（或 \"service docker status\"）的输出，手动启动 Docker 后重新运行本脚本。"
  fi

  if docker info >/dev/null 2>&1; then
    DOCKER=(docker)
    return 0
  fi
  if [ -n "$SUDO" ] && $SUDO docker info >/dev/null 2>&1; then
    DOCKER=(sudo docker)
    warn "当前用户不在 docker 组中，后续 Docker 命令将自动通过 sudo 执行（可能会提示输入密码）。"
    return 0
  fi
  die "无法连接 Docker 守护进程，请确认 Docker 正在运行后重试。"
}

# 检查 Docker Compose v2（docker compose 子命令）；仅支持 v2，不支持旧版 docker-compose
resolve_compose() {
  if "${DOCKER[@]}" compose version >/dev/null 2>&1; then
    COMPOSE=("${DOCKER[@]}" compose)
    return 0
  fi
  if command -v docker-compose >/dev/null 2>&1; then
    die "当前系统只有旧版 docker-compose（v1），本脚本需要 Docker Compose v2 的 \"docker compose\" 子命令。请安装 docker-compose-plugin（Ubuntu/Debian：sudo apt-get install -y docker-compose-plugin；RHEL 系：sudo dnf install -y docker-compose-plugin）后重新运行本脚本。"
  fi
  die "未找到 Docker Compose v2（docker compose）。请安装 docker-compose-plugin 后重新运行本脚本：Ubuntu/Debian 可执行 sudo apt-get update && sudo apt-get install -y docker-compose-plugin；RHEL 系可执行 sudo dnf install -y docker-compose-plugin。"
}

# ---------- .env 读取 ----------
# 从 .env 读取指定 key（找不到则用默认值）。只做简单解析，不 source 执行 .env。
read_env_value() {
  local key="$1" fallback="${2:-}" line value
  if [ ! -f "$ENV_FILE" ]; then
    printf '%s' "$fallback"
    return 0
  fi
  line="$(grep -E "^[[:space:]]*(export[[:space:]]+)?${key}[[:space:]]*=" "$ENV_FILE" 2>/dev/null | tail -n 1 || true)"
  if [ -z "$line" ]; then
    printf '%s' "$fallback"
    return 0
  fi
  value="${line#*=}"
  value="${value//$'\r'/}"
  # 先去掉值后面以空白开头的行内注释（" # ..."）；端口值里不会出现带空格的 #，够用
  value="${value%%[[:space:]]#*}"
  # 去掉首尾空白
  value="${value#"${value%%[![:space:]]*}"}"
  value="${value%"${value##*[![:space:]]}"}"
  # 去掉成对引号
  case "$value" in
    \"*\"|\'*\')
      if [ "${#value}" -ge 2 ]; then
        value="${value:1:${#value}-2}"
      fi
      ;;
  esac
  # 去掉引号内首尾可能残留的空格
  value="${value#"${value%%[![:space:]]*}"}"
  value="${value%"${value##*[![:space:]]}"}"
  if [ -z "$value" ]; then
    value="$fallback"
  fi
  printf '%s' "$value"
}

ensure_env() {
  if [ ! -f "$ENV_FILE" ]; then
    [ -f "$ENV_EXAMPLE" ] || die "缺少 .env.example，无法生成 .env。请确认项目文件完整。"
    cp -- "$ENV_EXAMPLE" "$ENV_FILE"
    ok "未找到 .env，已从 .env.example 复制生成（可按需修改端口、上传大小、时区；改完重新运行本脚本）。"
  fi
}

# 读取端口设置：支持 GOREAD_PORT=8787 或 GOREAD_PORT=127.0.0.1:8787（仅绑定指定地址）
load_settings() {
  RAW_PORT="$(read_env_value GOREAD_PORT 8787)"
  HOST_PORT="$RAW_PORT"
  BIND_ADDR=""
  case "$RAW_PORT" in
    *:*)
      BIND_ADDR="${RAW_PORT%:*}"
      HOST_PORT="${RAW_PORT##*:}"
      ;;
  esac
  if ! [[ "$HOST_PORT" =~ ^[0-9]+$ ]] || [ "$HOST_PORT" -lt 1 ] || [ "$HOST_PORT" -gt 65535 ]; then
    warn ".env 里的 GOREAD_PORT=\"${RAW_PORT}\" 不是有效端口；请修正 .env 后重新运行本脚本。"
    HOST_PORT="8787"
  fi
  case "$BIND_ADDR" in
    ""|"0.0.0.0"|"::"|"[::]")
      HEALTH_URL="http://127.0.0.1:${HOST_PORT}/api/health"
      ;;
    *)
      # 指定了具体绑定地址（如 127.0.0.1:8787）：健康检查也走该地址，IPv6 保留方括号
      HEALTH_URL="http://${BIND_ADDR}:${HOST_PORT}/api/health"
      ;;
  esac
}

# ---------- 健康检查 ----------
# 通过本机 HTTP 探测 /api/health；优先 curl，其次 wget（都走直连，绕过代理环境变量）
http_health_ok() {
  local body=""
  if command -v curl >/dev/null 2>&1; then
    body="$(curl --noproxy '*' -fsS --max-time 3 "$HEALTH_URL" 2>/dev/null || true)"
  elif command -v wget >/dev/null 2>&1; then
    body="$(env -u http_proxy -u https_proxy -u HTTP_PROXY -u HTTPS_PROXY -u ALL_PROXY -u all_proxy wget -q -T 3 -O - "$HEALTH_URL" 2>/dev/null || true)"
  else
    return 1
  fi
  if [[ "$body" =~ \"ok\"[[:space:]]*:[[:space:]]*true ]]; then
    return 0
  fi
  return 1
}

container_health_status() {
  "${DOCKER[@]}" inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$CONTAINER_NAME" 2>/dev/null || true
}

container_state() {
  "${DOCKER[@]}" inspect --format '{{.State.Status}}' "$CONTAINER_NAME" 2>/dev/null || true
}

# 轮询等待服务可用：HTTP 探测（curl/wget）与 Docker 健康状态（docker inspect）互为兜底，最多约 120 秒
wait_for_health() {
  local deadline=$((SECONDS + HEALTH_WAIT_SECONDS))
  local health state
  HEALTH_FAIL_REASON=""
  while [ "$SECONDS" -lt "$deadline" ]; do
    if http_health_ok; then
      return 0
    fi

    # 没有 curl/wget，或 HTTP 探测暂时失败时的兜底：读取 Docker 健康检查状态
    health="$(container_health_status)"
    if [ "$health" = "healthy" ]; then
      return 0
    fi

    state="$(container_state)"
    case "$state" in
      exited|dead)
        HEALTH_FAIL_REASON="容器已退出（状态：${state}），常见原因是启动报错、数据目录无写权限或内存不足"
        return 1
        ;;
    esac
    sleep 3
  done
  HEALTH_FAIL_REASON="等待超过 ${HEALTH_WAIT_SECONDS} 秒仍未通过健康检查"
  return 1
}

# ---------- 地址探测与结果输出 ----------
# 探测本机局域网 IPv4：优先 ip 命令（排除 docker / br- / virbr 等虚拟网卡），其次 hostname -I，最后 ifconfig
detect_lan_ips() {
  local raw=""
  if command -v ip >/dev/null 2>&1; then
    raw="$(ip -4 -o addr show scope global 2>/dev/null | awk '$2 !~ /^(docker|br-|veth|virbr|tailscale|zt)/ { split($4, a, "/"); print a[1] }' || true)"
  fi
  if [ -z "$raw" ] && command -v hostname >/dev/null 2>&1; then
    raw="$(hostname -I 2>/dev/null || true)"
  fi
  if [ -z "$raw" ] && command -v ifconfig >/dev/null 2>&1; then
    raw="$(ifconfig 2>/dev/null | awk '/inet / { gsub("addr:", "", $2); print $2 }' || true)"
  fi
  printf '%s\n' "$raw" | tr -s '[:space:]' '\n' | awk '
    /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$/ && $0 !~ /^127\./ && $0 !~ /^169\.254\./ && !seen[$0]++ { print }
  '
}

print_summary() {
  local dc_prefix="" mountpoint lan_ips ip image
  if [ "${DOCKER[0]:-}" = "sudo" ]; then
    dc_prefix="sudo "
  fi

  printf '\n'
  printf '%s\n' "${C_GREEN}${C_BOLD}════════════ 灯下 GoRead 部署完成 ════════════${C_RESET}"

  printf '\n%s访问地址%s\n' "${C_BOLD}" "${C_RESET}"
  case "$BIND_ADDR" in
    ""|"0.0.0.0"|"::"|"[::]")
      printf '  本机：    http://127.0.0.1:%s\n' "$HOST_PORT"
      lan_ips="$(detect_lan_ips)"
      if [ -n "$lan_ips" ]; then
        while IFS= read -r ip; do
          [ -n "$ip" ] || continue
          printf '  局域网：  http://%s:%s   （同一 Wi-Fi / 局域网内的电脑、手机用这个地址）\n' "$ip" "$HOST_PORT"
        done <<<"$lan_ips"
      else
        printf '  局域网：  未自动识别到本机 IP，请执行 hostname -I 或 ip addr 查看后访问 http://<本机IP>:%s\n' "$HOST_PORT"
      fi
      ;;
    *)
      printf '  按 .env 绑定：http://%s:%s\n' "$BIND_ADDR" "$HOST_PORT"
      printf '  （GOREAD_PORT 指定了绑定地址，只有该地址可访问；若为 127.0.0.1 请通过同机反向代理访问）\n'
      ;;
  esac

  printf '\n%s数据位置%s\n' "${C_BOLD}" "${C_RESET}"
  mountpoint="$("${DOCKER[@]}" volume inspect --format '{{.Mountpoint}}' "$VOLUME_NAME" 2>/dev/null || true)"
  printf '  Docker 命名卷：%s（容器内挂载为 /data）\n' "$VOLUME_NAME"
  if [ -n "$mountpoint" ]; then
    printf '  宿主机目录：  %s\n' "$mountpoint"
  fi
  printf '  包含 goread.db、files/、covers/、assets/、tmp/；停止容器后可整体打包备份（见 docs/DEPLOYMENT.md）。\n'

  printf '\n%s常用命令%s（在项目目录 %s 下执行；若提示权限不足，请在 docker 前加 sudo）\n' "${C_BOLD}" "${C_RESET}" "$PROJECT_DIR"
  printf '  查看日志：  %sdocker compose logs -f --tail=100 goread\n' "$dc_prefix"
  printf '  重启服务：  %sdocker compose restart goread\n' "$dc_prefix"
  printf '  停止服务：  %sdocker compose stop goread\n' "$dc_prefix"
  printf '  查看资源：  %sdocker stats goread\n' "$dc_prefix"
  printf '  健康检查：  curl -s %s\n' "$HEALTH_URL"
  image="${GOREAD_IMAGE:-$(read_env_value GOREAD_IMAGE 'ghcr.io/windf1y/goread:latest')}"
  printf '  运行镜像：  %s（GitHub Actions 预构建，服务器不编译）\n' "$image"
  printf '  更新部署：  ./deploy.sh    # 再次运行会拉取最新预编译镜像并重启；数据保留\n'
  printf '  数据备份：  见 docs/DEPLOYMENT.md 的“数据备份、恢复与迁移”\n'

  printf '  访问校验：  首次打开网页需设置校验口令（无账号）；Android App 可在网页端「手机校验」扫码校验\n'
  printf '\n%s安全提醒%s：灯下默认开启访问校验，但它是共享口令而非多用户隔离；请勿将 8787 直接暴露到公网。\n' "$C_YELLOW" "$C_RESET"
  printf '          如需公网 / HTTPS 访问（PWA 安装、屏幕常亮也依赖 HTTPS），请先阅读 docs/DEPLOYMENT.md 的\n'
  printf '          “HTTPS 反向代理与安全”章节，为服务加上 HTTPS（可选再叠加反代访问控制）。\n'
  printf '\n更多说明见 docs/DEPLOYMENT.md\n'
}

# ---------- 主流程 ----------
main() {
  case "${1:-}" in
    -h|--help)
      usage
      exit 0
      ;;
    '')
      ;;
    *)
      die "未知参数：$1（运行 ./deploy.sh --help 查看用法）"
      ;;
  esac

  local f os_name compose_version
  for f in docker-compose.yml .env.example; do
    [ -f "$PROJECT_DIR/$f" ] || die "缺少 $f。请在完整的 GoRead 项目目录中运行本脚本。"
  done

  os_name="$(uname -s 2>/dev/null || echo unknown)"
  if [ "$os_name" != "Linux" ]; then
    die "本脚本只支持 Linux（当前系统：${os_name}）。Windows 请在 WSL2 中运行本脚本；macOS / 其他系统请手动执行 docker compose pull goread && docker compose up -d --no-build。详见 docs/DEPLOYMENT.md。"
  fi

  printf '%s\n' "${C_BOLD}灯下 GoRead 一键部署${C_RESET}"

  if ! command -v docker >/dev/null 2>&1; then
    install_docker
  fi

  resolve_docker
  resolve_compose

  compose_version="$("${COMPOSE[@]}" version --short 2>/dev/null | head -n 1 || true)"
  ok "Docker 与 Docker Compose v2 已就绪${compose_version:+（Compose ${compose_version}）}。"

  ensure_env
  load_settings

  info "开始拉取 GitHub Actions 预构建的镜像（只下载，不在服务器上编译）..."
  if ! "${COMPOSE[@]}" pull goread; then
    printf '\n' >&2
    die "拉取预编译镜像失败。请检查服务器能否访问 ghcr.io、DNS/代理或 Docker 磁盘空间，然后重新运行 ./deploy.sh。若手动设置了 GOREAD_IMAGE，请确认标签存在。排查方法见 docs/DEPLOYMENT.md 的“常见问题”。"
  fi
  if ! "${COMPOSE[@]}" up -d --no-build; then
    printf '\n' >&2
    die "使用预编译镜像启动失败。请查看上方 Docker 输出；常见原因：端口 ${HOST_PORT} 被占用、Docker 存储空间不足。排查方法见 docs/DEPLOYMENT.md 的“常见问题”。"
  fi

  info "等待服务通过健康检查（最多 ${HEALTH_WAIT_SECONDS} 秒）..."
  if ! wait_for_health; then
    printf '\n' >&2
    warn "服务未能就绪：${HEALTH_FAIL_REASON:-健康检查超时}。"
    warn "最近日志（docker compose logs --tail=80 goread）："
    "${COMPOSE[@]}" logs --tail=80 goread 2>/dev/null || true
    printf '\n' >&2
    die "部署未完成：健康检查没有通过。请先看上面的日志，或参考 docs/DEPLOYMENT.md 的“常见问题”。"
  fi

  ok "服务已通过健康检查（${HEALTH_URL}）。"
  print_summary
}

# 允许被其他脚本 source 复用函数做测试；直接执行时才运行 main
if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  main "$@"
fi
