#!/usr/bin/env bash
set -euo pipefail

# One-click Docker installer for mc-gemini-acp
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/LynnLin-beep/mc-gemini-acp/main/scripts/install-docker.sh | bash
# Non-interactive usage:
#   MC_HOST=1.2.3.4 MC_USERNAME=MyBot DAEMON_TOKEN=mysecret bash install-docker.sh --yes

REPO_URL="${MC_GEMINI_REPO:-https://github.com/LynnLin-beep/mc-gemini-acp.git}"
RAW_BASE="${MC_GEMINI_RAW_BASE:-https://raw.githubusercontent.com/LynnLin-beep/mc-gemini-acp/main}"
SCRIPT_SOURCE="${BASH_SOURCE[0]:-}"
LOCAL_REPO_DIR=""
if [ -n "$SCRIPT_SOURCE" ] && [ -f "$SCRIPT_SOURCE" ]; then
  candidate_dir="$(cd "$(dirname "$SCRIPT_SOURCE")/.." && pwd)"
  if [ -f "$candidate_dir/docker-compose.yml" ] && [ -f "$candidate_dir/Dockerfile" ]; then
    LOCAL_REPO_DIR="$candidate_dir"
  fi
fi
INSTALL_DIR="${INSTALL_DIR:-${LOCAL_REPO_DIR:-$HOME/mc-gemini-acp}}"
NON_INTERACTIVE=false

for arg in "$@"; do
  case "$arg" in
    -y|--yes|--non-interactive)
      NON_INTERACTIVE=true
      ;;
    -h|--help)
      cat <<'EOF'
mc-gemini-acp 懒人 Docker 一键安装脚本

用法:
  curl -fsSL https://raw.githubusercontent.com/LynnLin-beep/mc-gemini-acp/main/scripts/install-docker.sh | bash

可选参数:
  -y, --yes       非交互模式，直接使用环境变量或默认值安装
  -h, --help      显示帮助

常用环境变量:
  INSTALL_DIR     安装目录（默认 ~/mc-gemini-acp）
  DEPLOY_MODE     acp（默认，完整模式）| daemon（纯 Daemon + 远程/网页 MCP）
  MC_HOST         Minecraft 服务器地址（默认 host.docker.internal）
  MC_PORT         Minecraft 服务器端口（默认 25565）
  MC_AUTH         offline（默认）| microsoft
  MC_USERNAME     游戏 ID 或微软账号标识（默认 GeminiPlayer）
  MC_OWNERS       主人玩家名，逗号分隔（自动匹配 Geyser BE 前缀）
  DAEMON_TOKEN    固定访问密钥（留空自动生成 32 位随机密钥）
  GEMINI_API_KEY  可选 Gemini API Key
EOF
      exit 0
      ;;
  esac
done

info() { printf '\033[1;36m[mc-gemini-acp]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[WARN]\033[0m %s\n' "$*"; }
err()  { printf '\033[1;31m[ERROR]\033[0m %s\n' "$*" >&2; }

prompt_var() {
  local var_name="$1"
  local prompt_text="$2"
  local default_val="$3"
  local is_secret="${4:-false}"
  local current_val="${!var_name:-}"

  if [ -n "$current_val" ]; then
    return 0
  fi

  if [ "$NON_INTERACTIVE" = true ]; then
    printf -v "$var_name" '%s' "$default_val"
    return 0
  fi

  local input=""
  if [ -t 0 ]; then
    if [ "$is_secret" = true ]; then
      printf '%s' "$prompt_text"
      read -r -s input || true
      printf '\n'
    else
      printf '%s [%s]: ' "$prompt_text" "$default_val"
      read -r input || true
    fi
  elif [ -r /dev/tty ]; then
    if [ "$is_secret" = true ]; then
      printf '%s' "$prompt_text" >/dev/tty
      read -r -s input </dev/tty || true
      printf '\n' >/dev/tty
    else
      printf '%s [%s]: ' "$prompt_text" "$default_val" >/dev/tty
      read -r input </dev/tty || true
    fi
  else
    input="$default_val"
  fi

  if [ -z "$input" ]; then
    input="$default_val"
  fi
  printf -v "$var_name" '%s' "$input"
}

gen_token() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 16
  elif [ -r /dev/urandom ]; then
    od -An -tx1 -N16 /dev/urandom | tr -d ' \n'
  else
    date +%s%N | sha256sum | cut -c1-32
  fi
}

upsert_env() {
  local file="$1"
  local key="$2"
  local value="$3"
  # Escape newlines just in case
  value="${value//$'\n'/ }"
  local tmp="${file}.tmp.$$"
  if grep -q "^${key}=" "$file" 2>/dev/null; then
    awk -v k="$key" -v v="$value" '
      BEGIN { replaced = 0 }
      index($0, k "=") == 1 && replaced == 0 {
        print k "=" v
        replaced = 1
        next
      }
      { print }
    ' "$file" > "$tmp"
    mv "$tmp" "$file"
  else
    printf '%s=%s\n' "$key" "$value" >> "$file"
  fi
}

info "检查 Docker 环境..."
if ! command -v docker >/dev/null 2>&1; then
  err "未检测到 docker！请先执行官方一键安装命令："
  printf '  curl -fsSL https://get.docker.com | sh\n' >&2
  exit 1
fi

if docker compose version >/dev/null 2>&1; then
  COMPOSE_CMD=(docker compose)
elif command -v docker-compose >/dev/null 2>&1; then
  COMPOSE_CMD=(docker-compose)
else
  err "未检测到 docker compose 插件！请升级 Docker 或安装 docker-compose-plugin。"
  exit 1
fi

if ! docker info >/dev/null 2>&1; then
  err "当前用户无法连接 Docker Daemon（服务未启动或缺少权限）。"
  printf '  尝试: sudo systemctl start docker && sudo usermod -aG docker "$USER"\n' >&2
  exit 1
fi

info "准备安装目录: $INSTALL_DIR"
mkdir -p "$INSTALL_DIR"

if [ -n "$LOCAL_REPO_DIR" ] && [ "$INSTALL_DIR" = "$LOCAL_REPO_DIR" ]; then
  info "检测到正在本地仓库中运行，直接使用当前目录: $INSTALL_DIR"
elif [ -d "$INSTALL_DIR/.git" ] && command -v git >/dev/null 2>&1; then
  info "检测到已有仓库，正在拉取最新版本..."
  GIT_TERMINAL_PROMPT=0 git -C "$INSTALL_DIR" pull --ff-only || warn "git pull 跳过（可能网络受限或存在本地修改），继续使用当前目录文件。"
elif [ ! -f "$INSTALL_DIR/docker-compose.yml" ]; then
  if command -v git >/dev/null 2>&1 && [ -z "$(ls -A "$INSTALL_DIR" 2>/dev/null)" ]; then
    info "正在克隆仓库到 $INSTALL_DIR ..."
    if ! GIT_TERMINAL_PROMPT=0 git clone --depth 1 "$REPO_URL" "$INSTALL_DIR"; then
      err "克隆仓库失败！如果你所在网络访问 GitHub HTTPS 受限，请配置代理或改用 SSH："
      printf '  MC_GEMINI_REPO=git@github.com:LynnLin-beep/mc-gemini-acp.git bash install-docker.sh\n' >&2
      exit 1
    fi
  else
    info "正在下载 docker-compose.yml 与配置模板..."
    curl -fL --connect-timeout 10 --max-time 60 "$RAW_BASE/docker-compose.yml" -o "$INSTALL_DIR/docker-compose.yml"
    curl -fL --connect-timeout 10 --max-time 60 "$RAW_BASE/.env.example" -o "$INSTALL_DIR/.env.example"
    curl -fL --connect-timeout 10 --max-time 60 "$RAW_BASE/Dockerfile" -o "$INSTALL_DIR/Dockerfile"
  fi
fi

cd "$INSTALL_DIR"

# Create persistent directories owned by container node user (uid 1000) when possible
mkdir -p data data/.mc-auth-cache gemini-config
if [ "$(id -u)" -eq 0 ]; then
  chown -R 1000:1000 data gemini-config || true
fi

if [ ! -f .env ]; then
  cp .env.example .env
  info "已从 .env.example 创建 .env"
fi

# Interactive quick configuration
DEPLOY_MODE="${DEPLOY_MODE:-}"
MC_HOST="${MC_HOST:-}"
MC_PORT="${MC_PORT:-}"
MC_AUTH="${MC_AUTH:-}"
MC_USERNAME="${MC_USERNAME:-}"
MC_OWNERS="${MC_OWNERS:-}"
GEMINI_API_KEY="${GEMINI_API_KEY:-}"
DAEMON_TOKEN="${DAEMON_TOKEN:-}"

if [ -z "$DAEMON_TOKEN" ]; then
  existing_tok="$(grep -E '^DAEMON_TOKEN=' .env | head -n1 | cut -d= -f2- || true)"
  if [ -n "$existing_tok" ]; then
    DAEMON_TOKEN="$existing_tok"
  else
    DAEMON_TOKEN="$(gen_token)"
  fi
fi

printf '\n'
info "快速配置（直接按回车采用默认值）："
prompt_var DEPLOY_MODE "部署模式 (acp=完整AI联机+面板+/mcp, daemon=轻量纯Daemon+面板+/mcp)" "acp"
prompt_var MC_HOST "Minecraft 服务器 IP/域名 (宿主机MC服填 host.docker.internal)" "host.docker.internal"
prompt_var MC_PORT "Minecraft 服务器端口" "25565"
prompt_var MC_AUTH "账号验证方式 (offline=离线/外置服, microsoft=微软正版扫码)" "offline"
prompt_var MC_USERNAME "AI 玩家游戏 ID (微软正版可填账号标识)" "GeminiPlayer"
prompt_var MC_OWNERS "你的游戏 ID / 主人玩家 (逗号分隔, 留空响应所有人, 自动兼容BE前缀)" ""
prompt_var GEMINI_API_KEY "可选 GEMINI_API_KEY (留空可稍后用 Gemini CLI 账号登录): " "" true

upsert_env .env "MC_HOST" "$MC_HOST"
upsert_env .env "MC_PORT" "$MC_PORT"
upsert_env .env "MC_AUTH" "$MC_AUTH"
upsert_env .env "MC_USERNAME" "$MC_USERNAME"
upsert_env .env "MC_OWNERS" "$MC_OWNERS"
upsert_env .env "DAEMON_TOKEN" "$DAEMON_TOKEN"
upsert_env .env "ACP_PERSIST_SESSION" "true"
upsert_env .env "MCP_HTTP_SESSION_MODE" "stateful"
if [ -n "$GEMINI_API_KEY" ]; then
  upsert_env .env "GEMINI_API_KEY" "$GEMINI_API_KEY"
fi

DAEMON_PORT="$(grep -E '^DAEMON_PORT=' .env | head -n1 | cut -d= -f2- || true)"
DAEMON_PORT="${DAEMON_PORT:-38475}"

printf '\n'
if [ "$DEPLOY_MODE" = "daemon" ]; then
  info "正在启动轻量模式 (mc-gemini-daemon)..."
  if ! "${COMPOSE_CMD[@]}" --profile daemon pull mc-gemini-daemon 2>/dev/null; then
    info "预构建镜像暂未拉取成功，自动切换为本地构建..."
    "${COMPOSE_CMD[@]}" --profile daemon up -d --build mc-gemini-daemon
  else
    "${COMPOSE_CMD[@]}" --profile daemon up -d mc-gemini-daemon
  fi
  SERVICE_NAME="mc-gemini-daemon"
else
  info "正在启动完整模式 (mc-gemini-acp)..."
  if ! "${COMPOSE_CMD[@]}" pull mc-gemini-acp 2>/dev/null; then
    info "预构建镜像暂未拉取成功，自动切换为本地构建（首次约 1-2 分钟）..."
    "${COMPOSE_CMD[@]}" up -d --build mc-gemini-acp
  else
    "${COMPOSE_CMD[@]}" up -d mc-gemini-acp
  fi
  SERVICE_NAME="mc-gemini-acp"
fi

printf '\n'
info "安装并启动完成！"
printf '=====================================================================\n'
printf '  安装目录:        %s\n' "$INSTALL_DIR"
printf '  Web 实时控制面板: http://127.0.0.1:%s/?token=%s\n' "$DAEMON_PORT" "$DAEMON_TOKEN"
printf '  网页/远程 MCP:    http://127.0.0.1:%s/mcp\n' "$DAEMON_PORT"
printf '  固定访问密钥:     %s\n' "$DAEMON_TOKEN"
printf '=====================================================================\n'
if [ "$SERVICE_NAME" = "mc-gemini-daemon" ]; then
  COMPOSE_PROFILE_HINT="--profile daemon "
else
  COMPOSE_PROFILE_HINT=""
fi

printf '常用命令:\n'
printf '  查看实时日志（微软正版设备码也在这里看）:\n'
printf '    cd %s && docker compose %slogs -f %s\n' "$INSTALL_DIR" "$COMPOSE_PROFILE_HINT" "$SERVICE_NAME"
if [ "$SERVICE_NAME" = "mc-gemini-acp" ] && [ -z "$GEMINI_API_KEY" ]; then
  printf '  使用 Google 账号登录 Gemini CLI（凭据持久保存在 ./gemini-config）:\n'
  printf '    cd %s && docker compose run --rm mc-gemini-acp gemini\n' "$INSTALL_DIR"
fi
printf '  修改配置后重启:\n'
printf '    cd %s && nano .env && docker compose %sup -d %s\n' "$INSTALL_DIR" "$COMPOSE_PROFILE_HINT" "$SERVICE_NAME"
printf '  停止并移除容器（保留 ./data 与 ./gemini-config 记忆/登录缓存）:\n'
printf '    cd %s && docker compose %sdown\n' "$INSTALL_DIR" "$COMPOSE_PROFILE_HINT"
