# mc-gemini-acp

一个基于 **ACP (Agent Client Protocol)** + **MCP (Model Context Protocol)** + **Mineflayer / ModBridge 双后端** 构建的 Minecraft 全功能 AI 玩家桥接器。让 **Gemini CLI (`gemini --acp`)**（以及任意支持 ACP 或 MCP 的智能体）能够连入你的 **原版服、插件服或重度 Mod 整合包服**，像真人队友一样聊天、生存、挖矿、建家、打怪、玩模组机器与探索，并原生支持 **无头 Linux**、**微软正版登录缓存** 和 **AuthMe/LoginSecurity 自动登录**。

---

## 整体架构（双后端解耦）

```text
  [原版/插件/纯服务端Mod服]             [重度 Mod 整合包服 (Fabric / NeoForge)]
   Minecraft Java Server               Modded Server / Client + Companion Mod
            ▲                                          ▲
            │ Mineflayer (含微软缓存/自动登录)          │ RFC 6455 WebSocket (Bearer Auth)
            ▼                                          ▼
     BotController                           ModBridgeController
            └──────────────────┬───────────────────────┘
                               ▼ (统一 IBotBackend 接口)
┌────────────────────────────────────────────────────────────────────┐
│  BotDaemonServer (127.0.0.1:38475, HTTP + SSE, Bearer Token)       │
└──────────────────┬───────────────────────────────────┬─────────────┘
                   │ MCP stdio (56 tools + resource)   │ Live Events
┌──────────────────▼───────────┐       ┌───────────────▼─────────────┐
│  Minecraft MCP Server        │       │  AcpMinecraftBridge         │
└──────────────────▲───────────┘       └───────────────┬─────────────┘
                   │ session/new mcpServers            │ ACP JSON-RPC 2.0 (stdio)
                   └─────────────────┬─────────────────┘
                                     ▼
                         Gemini CLI (`gemini --acp`)
```

---

## 快速开始

### 1. 安装与编译

```bash
npm install
npm run build
cp .env.example .env
```

### 2. 微软正版账号 & 登录缓存（无头 Linux 友好）

在 `.env` 中配置：

```env
MC_AUTH=microsoft
MC_USERNAME=你的微软邮箱或标识名
MC_PROFILES_FOLDER=./.mc-auth-cache
```

- 首次在无头 Linux 启动时，终端会打印微软设备码验证链接和 8 位验证码，用手机或任意浏览器打开完成授权即可。
- Token 会自动缓存到 `MC_PROFILES_FOLDER`（Docker 部署时挂载该目录即可持久化免登录）。

### 3. 服务端登录插件自动登录（AuthMe / LoginSecurity / nLogin）

```env
MC_AUTO_LOGIN_PASSWORD=你的游戏登录密码
MC_AUTO_LOGIN_COMMAND=/login {password}
MC_AUTO_REGISTER=false
MC_AUTO_REGISTER_COMMAND=/register {password} {password}
MC_AUTO_LOGIN_DELAY_MS=1500
```

- 进服后自动监听服务端系统提示（支持中英文常见 `/login` / `/register` 提示），并附带兜底延迟发送与去重冷却。
- 密码全程自动脱敏为 `***`，**绝不会**写入日志或发给 Gemini 模型。

### 4. 重度 Mod 整合包服桥接模式 (`MC_BACKEND=mod_bridge`)

1. 在 `.env` 中切换后端并设置固定共享密钥：
   ```env
   MC_BACKEND=mod_bridge
   MOD_BRIDGE_HOST=127.0.0.1
   MOD_BRIDGE_PORT=38476
   MOD_BRIDGE_TOKEN=your-strong-shared-secret
   ```
2. 启动 Node ACP 桥接端：
   ```bash
   npm start
   # 或命令行直接启动：
   node dist/cli.js play --backend mod_bridge --mod-bridge-port 38476 --mod-bridge-token your-strong-shared-secret
   ```
3. 按你的整合包版本一键编译伴生桥接 Mod（采用 `common/` 纯 Java 17 零依赖 WebSocket 核心 + 多版本参数矩阵，支持 **1.19.2 / 1.20.1 / 1.20.4 / 1.21.1 / 1.21.4** 的 **Fabric / Forge / NeoForge**）：
   ```bash
   # 查看完整多版本支持矩阵
   node dist/cli.js versions

   # 按需构建任意版本（示例：Forge 1.20.1 / Fabric 1.20.1 / NeoForge 1.21.1）
   cd mod-bridge/forge    && gradle build -Pmc_version=1.20.1
   cd mod-bridge/fabric   && gradle build -Pmc_version=1.20.1
   cd mod-bridge/neoforge && gradle build -Pmc_version=1.21.1
   ```
   - 多版本构建矩阵与说明：见 `mod-bridge/README.md`
   - 完整 WebSocket 协议文档：见 `mod-bridge/PROTOCOL.md`
   - 注意：Node 端会暴露全部 56 个工具，但伴生 Mod 模板只实现了部分玩家动作（详见 `mod-bridge/README.md` 的「能力边界」）。

---

## 启动模式一览

- **完整 ACP 联机模式（推荐）**：`npm start`（或 `node dist/cli.js play`）
- **独立 MCP Server 模式**（挂载进现有 Gemini CLI / Antigravity / Cursor）：`node dist/cli.js mcp --embedded`
- **持久化 Daemon 模式**：`npm run daemon`
- **查看全部 56 个内置工具**：`node dist/cli.js tools`

---

## 内置 56 个全功能玩家工具 (`mc_*`)

| 类别 | 工具列表 |
| :--- | :--- |
| **感知与侦察** | `mc_get_state`, `mc_find_blocks` |
| **聊天与交流** | `mc_chat`, `mc_whisper`, `mc_run_command` |
| **移动与导航** | `mc_go_to`, `mc_go_to_player`, `mc_go_to_entity`, `mc_go_to_surface`, `mc_flee`, `mc_wander`, `mc_look_at`, `mc_control`, `mc_mount`, `mc_dismount`, `mc_stop` |
| **挖矿与采集** | `mc_collect_block`, `mc_dig_block`, `mc_dig_area`, `mc_strip_mine` |
| **建造与交互** | `mc_place_block`, `mc_build_structure`, `mc_activate_block`, `mc_use_held_item` |
| **合成与烧炼** | `mc_list_craftable`, `mc_craft`, `mc_smelt` |
| **箱子与存储** | `mc_inspect_chest`, `mc_chest_transfer`, `mc_shared_chests`（6大类自动分类共享箱）, `mc_store_shared`（自动分类存仓并保护随身装备） |
| **背包、装备与交易** | `mc_equip`, `mc_equip_best_gear`, `mc_drop_item`, `mc_give_item`, `mc_eat`, `mc_pickup_items`, `mc_trade_villager` |
| **战斗与生存** | `mc_attack`, `mc_sleep`, `mc_wake_up` |
| **农牧与钓鱼** | `mc_farm_crops`, `mc_breed_animals`, `mc_fish` |
| **记忆与路标** | `mc_save_waypoint`, `mc_go_to_waypoint`, `mc_list_waypoints`, `mc_delete_waypoint`, `mc_save_note`, `mc_get_notes`, `mc_plan`（持久化多步计划）, `mc_set_mood`（情绪与共同经历） |
| **后台自主模式** | `mc_set_mode`（`self_defense`, `auto_eat`, `auto_armor`, `cowardice`, `follow`, `guard`） |
| **Mod 整合包扩展** | `mc_list_mods`, `mc_mod_action`, `mc_get_block_nbt` |

---

### 5. 零依赖 Web 实时控制面板 & 0ms 快捷体验

- **内置 Web 控制面板**：启动 `npm start` 或 `npm run daemon` 后，浏览器打开日志打印的 `http://127.0.0.1:38475/?token=...`（无头 Linux 可通过 SSH 端口转发访问）即可查看实时 32m 实体雷达、血量/饱食/情绪、多步计划进度、共享箱库存、SSE 事件流并一键急停。
- **0ms 快路径**：公屏直接发 `来` / `停` / `背包` / `护卫` / `存箱子` / `睡觉` / `穿甲` 本地 0ms 直通执行，同时开启空闲肢体语言（眼神追踪、蹲起回礼）与气候/日夜轻搭话。
- **ACP 故障多路回退链**：当主 ACP 代理遇到 429 或超时，自动依次回退至 **Gemini 官方 API (`GEMINI_API_KEY`) → OpenAI 兼容端点 (DeepSeek/GLM/MiMo/Ollama) → 本地规则兜底**。

---

### 6. 远程 / 网页 MCP（Streamable HTTP `/mcp`）、单窗口会话复用与 BE 基岩版联机

- **标准 Streamable HTTP MCP 端点（默认有状态会话 + SSE）**：
  - 启动 `npm start` 或 `npm run daemon` 后，Daemon 自动同时暴露 **`http://127.0.0.1:38475/mcp`**（支持 `POST`/`GET` SSE/`DELETE`，支持 `Authorization: Bearer <token>` 或 `?token=<token>` 以及 CORS 跨域预检），可直接接入远端 Gemini CLI、Gemini Enterprise、Open WebUI、LobeChat、MCP Inspector 等远程/网页 MCP 客户端。
  - 也可单独启动纯 HTTP MCP 服务：
    ```bash
    node dist/cli.js mcp --http --embedded --mcp-port 38477 --daemon-token 你的密钥
    ```
  - 默认启用 **`MCP_HTTP_SESSION_MODE=stateful`** 持久化 `mcp-session-id`（也可通过 `MCP_HTTP_SESSION_ID` 固定单一会话 ID，或切回 `stateless`）。
- **单窗口复用与跨端记忆互通（ACP + CLI + 网页）**：
  - **ACP 单会话续接**：默认开启 `ACP_PERSIST_SESSION=true`，启动后自动把 `sessionId` 缓存至 `.mc-acp-session.json`；下次重启时若 Agent 支持 `loadSession`（如新版 `gemini --acp`），会自动调用 `session/load` 续接同一个会话窗口并发送轻量重连状态（失败或过期时自动回退 `session/new`）。也可用 `ACP_SESSION_ID` / `--session-id` 指定固定会话。
  - **跨网页/CLI 共享记忆资源**：除 `minecraft://state` 外，MCP Server 额外暴露 **`minecraft://memory`** 资源，实时同步持久化路标、笔记、共同经历、多步计划、共享箱、情绪以及持久化近期聊天记录；后台常驻 `npm run daemon` 并固定 `DAEMON_TOKEN` 后，CLI（`gemini --resume latest`）与网页端书签对话可无缝接力操控同一名玩家角色。
- **BE 基岩版（通过 GeyserMC + Floodgate 进 Java 服）无缝兼容**：
  - 默认 `MC_GEYSER_PREFIX=.`：你在 `.env` 填 `MC_OWNERS=Steve` 时，会自动同时匹配 Java 端 `Steve` 和通过 Geyser+Floodgate 进服的 BE 玩家 `.Steve`（含 Xbox 空格转下划线归一化）；`mc_go_to_player`、`mc_whisper`、`mc_give_item`、`mc_look_at`、`follow` 均会自动解析 `.Steve` 在线真名，并在状态快照中标注 `[BE]` 提醒 Gemini 发送适配手机/平板屏幕的简短回复。

---

### 7. Docker 一键部署（懒人脚本 / 预构建镜像 / 无头 Linux）

#### 方式 A：一条命令懒人安装（推荐）

在任意装有 Docker 的 Linux / macOS 机器直接粘贴运行，自动引导填写 MC 服务器地址、账号模式、生成固定 `DAEMON_TOKEN`、创建持久化目录并拉起容器（优先拉取 GitHub Actions 自动构建的 `ghcr.io/lynnlin-beep/mc-gemini-acp` 预构建镜像，未拉取到时自动本地构建）：

```bash
curl -fL --connect-timeout 15 https://raw.githubusercontent.com/LynnLin-beep/mc-gemini-acp/main/scripts/install-docker.sh -o install-docker.sh && bash install-docker.sh
```

> 若所在网络访问 `raw.githubusercontent.com` 超时，可直接用 SSH 克隆后运行本地脚本（会自动复用当前目录不再重复拉取）：
> ```bash
> git clone git@github.com:LynnLin-beep/mc-gemini-acp.git && cd mc-gemini-acp && bash scripts/install-docker.sh
> ```

全自动无人值守（免交互）示例：

```bash
curl -fsSL https://raw.githubusercontent.com/LynnLin-beep/mc-gemini-acp/main/scripts/install-docker.sh | \
  MC_HOST=127.0.0.1 MC_PORT=25565 MC_USERNAME=GeminiPlayer DEPLOY_MODE=acp bash -s -- --yes
```

#### 方式 B：手动 Docker Compose 部署

项目内置了多阶段构建 [Dockerfile](Dockerfile)（自带 `tini` 优雅停机、非 root `node` 用户、内置健康检查和可选 `@google/gemini-cli`）与 [docker-compose.yml](docker-compose.yml)：

1. **准备配置与持久化目录**：
   ```bash
   cp .env.example .env
   # 建议在 .env 中设置固定的 DAEMON_TOKEN，若 MC 服跑在宿主机上可设 MC_HOST=host.docker.internal
   mkdir -p data gemini-config
   ```
2. **启动完整 ACP + Web 面板 + Streamable HTTP `/mcp` 模式（默认）**：
   ```bash
   # 若使用 Gemini CLI OAuth 登录（而非仅靠 GEMINI_API_KEY），首次可先交互登录一次（凭据会保存在 ./gemini-config）：
   docker compose run --rm mc-gemini-acp gemini

   # 构建并后台启动
   docker compose up -d --build
   docker compose logs -f mc-gemini-acp
   ```
   - 微软正版账号（`MC_AUTH=microsoft`）首次启动会在日志打印设备码，扫码验证后自动持久化到 `./data/.mc-auth-cache/`；记忆、近期聊天与 ACP 单窗口会话 ID 持久化到 `./data/`。
3. **仅启动纯 Daemon + Web 面板 + 远程/网页 `/mcp`（无需容器内 Gemini CLI，镜像更轻量）**：
   ```bash
   docker compose --profile daemon up -d --build mc-gemini-daemon
   ```
4. **宿主机访问**：
   - Web 控制面板：`http://127.0.0.1:38475/?token=你在.env里设置的DAEMON_TOKEN`
   - Streamable HTTP MCP：`http://127.0.0.1:38475/mcp`（默认 `127.0.0.1` 仅本机可访问；如需公网/局域网访问请配合 Nginx/Caddy HTTPS 反向代理或调整 `docker-compose.yml` 的端口绑定）
   - 若 Linux 宿主机提示 `./data` 权限不足，可执行 `chown -R 1000:1000 data gemini-config`。

---

## 验证与测试

```bash
npm run typecheck
npm run build
npm test
```

---

## 开源协议

本项目基于 [MIT License](LICENSE) 开源，Copyright © 2026 [LynnLin-beep](https://github.com/LynnLin-beep)。
