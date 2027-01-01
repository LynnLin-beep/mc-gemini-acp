# mc-gemini-acp

一个基于 **ACP (Agent Client Protocol)** + **MCP (Model Context Protocol)** + **Mineflayer / ModBridge 双后端** 构建的 Minecraft 全功能 AI 玩家桥接器。让 **网页版 Gemini（支持 Gems 与自定义 MCP 服务器）**、**Gemini CLI / Antigravity CLI** 或任意兼容 MCP/ACP 的 AI 客户端接入你的 **原版服、插件服、GeyserMC 基岩互通服或重度 Mod 整合包服**，像真人队友一样聊天、生存、挖矿、建家、打怪、玩模组机器与探索。

内置 **Material Design 3 × Apple HIG 风格 Web 控制面板**（浅/深双主题自适应、实时聊天、实体雷达、服务器一键探测、整合包上传生成伴生 Bridge、动态切服与人格预设管理），原生支持 **Docker 一键部署**、**无头 Linux**、**微软正版登录缓存** 和 **AuthMe/LoginSecurity 自动登录**。

---

## 目录

- [整体架构](#整体架构双后端解耦)
- [使用方式怎么选](#使用方式怎么选)
- [一、安装与部署（Docker / 本地 Node）](#一安装与部署)
- [二、接入网页版 Gemini（复用你的 Gems 人格）](#二接入网页版-gemini复用你的-gems-人格)
- [二-B、接入 Google Antigravity（`agy` CLI / App / IDE）](#二-b接入-google-antigravityagy-cli--app--ide)
- [三、Web 控制面板使用说明（M3 × Apple HIG）](#三web-控制面板使用说明)
- [四、重度 Mod 整合包服接入教程（ModBridge）](#四重度-mod-整合包服接入教程)
- [五、微软正版缓存、自动登录与 BE 基岩版兼容](#五微软正版缓存自动登录与-be-基岩版兼容)
- [六、单窗口会话复用与跨端记忆互通](#六单窗口会话复用与跨端记忆互通)
- [七、CLI 命令与 56 个内置工具一览](#七cli-命令与-56-个内置工具一览)
- [八、常见问题排查 (FAQ)](#八常见问题排查-faq)

---

## 整体架构（双后端解耦）

```text
  [原版/插件/Geyser BE互通服]           [重度 Mod 整合包服 (Fabric / Forge / NeoForge)]
    Minecraft Java Server               Modded Server + 服务端伴生桥接 Mod
             ▲                                          ▲
             │ Mineflayer (微软缓存 / 自动登录)          │ RFC 6455 WebSocket (/ws, Bearer Auth)
             ▼                                          ▼
      BotController                           ModBridgeController
             └──────────────────┬───────────────────────┘
                                ▼ (ManagedBotBackend 支持运行时热切服)
┌─────────────────────────────────────────────────────────────────────────┐
│  BotDaemonServer (:38475)                                               │
│  ├─ M3 × Apple HIG Web 控制面板 (GET /)                                 │
│  ├─ Streamable HTTP MCP (/mcp & /mcp/<token>, Stateful + SSE)           │
│  └─ 管理 API（服务器探测 / 整合包解析 / Bridge打包 / 动态连接 / 人格预设） │
└───────────────┬─────────────────────────────────────────┬───────────────┘
                │                                         │
    [网页版 Gemini / Open WebUI / 远程 MCP]    [ACP 代理 (gemini --acp / agy acp)]
    通过公网 HTTPS 接入 /mcp/<token>           通过 stdio MCP + ACP 实时事件联动
```

---

## 使用方式怎么选

| 使用场景 | 推荐运行模式 | 特点 |
| :--- | :--- | :--- |
| **用网页版 Gemini（Pro + 自己的 Gems）指挥陪玩** | `mc-gemini-daemon` + 公网 HTTPS（如 Cloudflare Tunnel） | 零额外 API 费用，直接在网页版 Gemini 关联 `/mcp/<token>`，开箱最稳 |
| **服务器自动响应公屏聊天（全自动 ACP 陪玩）** | `mc-gemini-acp` (`play`) | 容器内常驻 ACP 代理（`GEMINI_API_KEY` / GCP / `agy acp`）自动听聊做事 |
| **本地 CLI / IDE 挂接（Cursor / Antigravity / Gemini CLI）** | `mc-gemini-acp mcp --daemon` 或 `--embedded` | stdio / HTTP MCP 无缝接入，配合 `minecraft://memory` 共享持久化记忆 |

---

## 一、安装与部署

### 方式 A：Docker 懒人一键安装（推荐）

在任意已安装 Docker 的 Linux / macOS 服务器运行：

```bash
curl -fL --connect-timeout 15 https://raw.githubusercontent.com/LynnLin-beep/mc-gemini-acp/main/scripts/install-docker.sh -o install-docker.sh && bash install-docker.sh
```

> 若访问 `raw.githubusercontent.com` 较慢，可先克隆后直接运行本地脚本（会自动复用当前目录）：
> ```bash
> git clone git@github.com:LynnLin-beep/mc-gemini-acp.git && cd mc-gemini-acp && bash scripts/install-docker.sh
> ```

### 方式 B：手动 Docker Compose 部署

1. **准备配置与持久化目录**：
   ```bash
   cp .env.example .env
   mkdir -p data data/.mc-auth-cache gemini-config
   # 强烈建议在 .env 中设置固定强密钥 DAEMON_TOKEN=...
   # 若 MC 服运行在宿主机上，MC_HOST 可直接填写 host.docker.internal
   ```
2. **启动纯 Daemon + Web 面板 + 网页/远程 `/mcp` 模式（最稳、最轻量）**：
   ```bash
   docker compose --profile daemon up -d --build mc-gemini-daemon
   ```
3. **或启动完整 ACP 自动联机模式**：
   ```bash
   # 在 .env 中配置 GEMINI_API_KEY（或配置 GOOGLE_CLOUD_PROJECT / agy acp）
   docker compose up -d --build mc-gemini-acp
   ```
4. **权限与代理小贴士**：
   - 容器以非 root `node`（`uid=1000`）运行；如宿主机提示 `./data` 不可写，执行 `chown -R 1000:1000 data gemini-config`。
   - 若服务器访问外网需走局域网代理，在 `.env` 添加：
     ```env
     HTTP_PROXY=http://你的代理IP:端口
     HTTPS_PROXY=http://你的代理IP:端口
     NO_PROXY=127.0.0.1,localhost,host.docker.internal,192.168.0.0/16
     ```

### 方式 C：本地 Node.js 直接运行（Node >= 20）

```bash
npm install
npm run build
cp .env.example .env

# 完整 ACP 联机模式
npm start

# 或纯 Daemon + Web 面板 + Streamable HTTP /mcp 模式
npm run daemon
```

---

## 二、接入网页版 Gemini（复用你的 Gems 人格）

新版网页端 Gemini 已支持 **自定义关联应用 → 连接到 MCP 服务器**（要求公网 `https://` 地址）：

1. **给 `38475` 端口配置公网 HTTPS 入口**（任选其一）：
   - **Cloudflare Tunnel（推荐，无需公网 IP）**：在 Cloudflare Tunnel 添加规则，将你的域名（如 `mcmcp.example.com`）转发到 `http://localhost:38475`（或容器地址 `http://mc-gemini-daemon:38475`）。
   - **Nginx / Caddy / Lucky / 1Panel 反向代理**：配置 HTTPS 证书并反代至 `http://127.0.0.1:38475`，注意关闭代理缓冲（`proxy_buffering off;`）以保证 SSE 实时推送正常。
2. **在网页版 Gemini 中绑定 MCP**：
   - 打开网页版 Gemini → **设置 / 关联应用 → 连接到 MCP 服务器**；
   - **方式 1（最省心，无需填 Header）**：在「MCP 服务器网址」直接填写路径密钥形式：
     ```text
     https://你的域名/mcp/你在.env里设置的DAEMON_TOKEN
     ```
   - **方式 2（Header 鉴权）**：网址填 `https://你的域名/mcp`，在「其他设置」中配置请求头 `Authorization: Bearer 你的DAEMON_TOKEN`。
   - 本项目已自动处理 `/.well-known/*` 规范 `404` 响应、CORS 跨域预检和有状态 `mcp-session-id`。
3. **开始用你的 Gem 陪玩**：
   - 绑定成功后，切换到你注册好的 **Gem 人格**，即可直接指挥 Bot 调用全部 58 个 `mc_*` 工具，并读取 `minecraft://state` 与 `minecraft://memory` 共享记忆！

---

## 二-B、接入 Google Antigravity（`agy` CLI / App / IDE）

本项目原生兼容 **Google Antigravity (`agy`)**，同时支持 **MCP 工具挂载** 与 **ACP 全自动常驻陪玩** 两种模式：

### 方式 1：一行命令将 Minecraft 挂载为 `agy` MCP 服务器（推荐，CLI / App / IDE 通用）

```bash
# 连接远程 / 公网 HTTPS Daemon（使用 Bearer Header 鉴权）
agy mcp add --header "Authorization: Bearer 你的DAEMON_TOKEN" minecraft https://你的域名/mcp

# 或直接使用本项目内置的一键关联命令
mc-gemini-acp agy link --url https://你的域名 --token 你的DAEMON_TOKEN
```

> 也可以在 Web 控制面板「AI 指挥 & 人格」页顶部直接点击 **「复制 agy 命令」** 或 **「复制 JSON」**（粘贴至 `~/.gemini/antigravity/mcp_config.json`）。

### 方式 2：使用 `agy acp` 作为全自动常驻 ACP 陪玩引擎

1. 若尚未登录 Antigravity，先在终端完成一次 Google 账号登录：
   ```bash
   mc-gemini-acp agy login
   # 等价于: agy acp --login
   ```
2. 使用 `--agy` 参数一键启动（自动以 `agy acp --stdio` 拉起 ACP 服务，过滤内部思考流并支持 `session/load` 单窗口续接）：
   ```bash
   mc-gemini-acp play --agy
   # 可选：直连 Daemon 的 HTTP MCP 通道（利用 agy acp 的 mcpCapabilities.http）
   mc-gemini-acp play --agy --mcp-transport http
   ```
3. 或在 `.env` 中持久化配置：
   ```env
   ACP_AGENT=agy
   ACP_MCP_TRANSPORT=http
   ```
4. 随时运行 `mc-gemini-acp agy status` 查看本机 `agy` 版本、配置目录与接入命令。

---

## 三、Web 控制面板使用说明

启动服务后，打开浏览器访问：
- 本机：`http://127.0.0.1:38475/?token=你的DAEMON_TOKEN`
- 局域网 / 公网：`https://你的域名/?token=你的DAEMON_TOKEN`

*(首次打开后地址栏的 `?token=...` 会自动写入 `localStorage` 并从 URL 中抹除防泄露，右上角支持一键切换 **浅色 / 深色主题**。)*

### 标签 1：实时监控 & 服内聊天
- **Bot 当前动态**：实时展示正在执行的任务名称、已耗时秒数、生命值/饱食度、坐标维度、主手装备与情绪；支持一键点击 M3 开关切换 `自卫反击 / 自动进食 / 自动穿甲 / 低血撤退`，以及分类存共享箱、换最强装、睡觉、守卫、回地表和**紧急停止 (`mc_stop`)**。
- **服务器实时聊天**：同步展示服内公屏与 `[私聊]` 消息，可在底部直接输入文字以 Bot 身份公屏发言或私聊指定玩家。
- **实时实体雷达 (32m)**：高清视网膜雷达，按当前维度过滤显示玩家、敌对生物、路标与共享箱，并附带 `mc_plan` 多步计划、背包库存与实时 SSE 事件流。

### 标签 2：AI 指挥 & 人格预设 (Gems)
- **AI 对话指挥台**：直接向容器内的 ACP 会话（或回退 API 规划引擎）发指令操控 Bot。
- **人格提示词预设**：可以把你在 Gemini 中写好的多个 Gem 提示词粘贴保存到这里，持久化在 `data/.mc-panel-state.json`，一键切换启用后会同步更新 `minecraft://memory` 里的 `activePersona`。

### 标签 3：服务器探测 & 加入/退出管理
- **服务器一键探测**：输入任意 MC Java 服务器 `地址 + 端口` 点击 **开始探测**，纯 TCP 自动执行 **SLP + Login + MC 1.20.2+ Configuration 握手探测**，快速判断：
  - 在线状态、延迟、版本号、MOTD、在线人数；
  - **是否开启正版验证 (`online-mode`)**；
  - **是原版/插件服还是 Forge / NeoForge / Fabric 模组服**，并给出推荐连接后端；
  - 点击 **一键填入连接表单** 可自动同步到右侧表单与 Bridge 生成页。
- **动态管理加入 / 退出**：无需重启容器，直接切换 `mineflayer` / `mod_bridge`、换目标服、切换离线/微软正版、点击 **加入 / 切换服务器** 或 **退出当前服务器**，并支持保存常用服务器书签；若需要微软正版验证，页面顶部会自动弹出设备码验证横幅。

### 标签 4：整合包上传 & 生成伴生 Bridge
- **上传整合包（支持客户端或服务端清单）**：
  - **到底传客户端整合包还是服务端整合包？**
    - **都可以，最推荐传客户端整合包清单或单文件清单**（如 Modrinth `.mrpack`、CurseForge 导出的 `.zip`、Prism/MultiMC 的 `mmc-pack.json`、`manifest.json`、或任意 1 个模组 `.jar`），体积小且包含完整的 MC 版本与加载器信息（上传上限 25MB）。
    - 如果你的**服务端整合包**包含全部模组 JAR 体积超过 25MB，**不需要传整个包**——只需传里面的 `manifest.json` / `modrinth.index.json` / 任意 1 个 `.jar`，或者**直接在右侧下拉框手动选好加载器和 MC 版本**点击生成，效果完全一致！
- **三种可选模组适配生成方式（均支持直接输出 `.jar` 或源码构建包 `.zip`）**：
  1. **标准模式（`standard`，默认）**：内置通用桥接能力（容器菜单槽位操作、NeoForge 物品/流体/能量 Capability、全服配方检索、Tag 寻址、右键与潜行交互）以及全部主流模组零硬依赖适配器（Create、YSM、车万女仆、农夫乐事全家桶、汇流、TACZ、铁魔法、拔刀剑、PlayerRevive、超越维度、FTB Quests、背包、网易云音乐等）。最稳妥，且复用预编译基础缓存，改配置可秒速重新出包。
  2. **路线 A：运行时自省模式（`runtime_probe`）**：在标准模式基础上于内置配置写入 `enableRuntimeProbe: true`，激活 **`mod_probe_api`**（运行时探测任意手持物品、方块、实体或类的 DataComponent、Capability、NBT 与公开方法）与带安全沙箱守卫的 **`mod_invoke_safe`**（拦截系统/IO/类加载等高危调用）。适合遇到全新未知 Mod 时让 AI 现场摸索调用，且与标准模式共享基础 `.jar` 缓存（产物带 `-probe.jar` 后缀）。
  3. **路线 B：整合包自动生成模式（`auto_generate`）**：结合左侧上传的整合包模组列表（或手动填写的逗号分隔 Mod 名），自动过滤已内置适配与纯前置库/性能 Mod，为剩余未覆盖模组自动生成 `AutoGeneratedModpackAdapter.java`（提供 `auto_pack_manifest` 与各模组的 `auto_<mod>_scan` / `interact` / `use` 动作）并按整合包哈希独立缓存编译进 `.jar`（选择 `.zip` 时一并附带 `AUTO_ADAPTER_REPORT.md` 适配报告）。
- **生成与下载**：支持 **直接编译 `.jar`**（已内置 `mc-gemini-bridge-defaults.json`，丢进服务端 `mods/` 目录重启即连）或 **源码构建包 `.zip`**（内含预填 `config/mc-gemini-bridge.json`、`mod-bridge/common` + `mod-bridge/<loader>` 源码、以及 Linux/macOS/Windows 一键构建脚本）。

---

## 四、重度 Mod 整合包服接入教程

纯协议版 `mineflayer` 无法通过 Forge / NeoForge / Fabric 重度模组服的 Mod 列表握手校验，需要切换到 **`MC_BACKEND=mod_bridge`** 模式：

1. **切到 `mod_bridge` 后端**：
   - 可在 WebUI 标签 3 直接将后端改为 `mod_bridge` 并点击应用，或在 `.env` 设置：
     ```env
     MC_BACKEND=mod_bridge
     MOD_BRIDGE_HOST=0.0.0.0
     MOD_BRIDGE_PORT=38476
     MOD_BRIDGE_TOKEN=与DAEMON_TOKEN一致或自定义强密钥
     ```
2. **获取并编译伴生桥接 Mod `.jar`**：
   - 支持 **1.19.2 / 1.20.1 / 1.20.4 / 1.21.1 / 1.21.4** 的 **Fabric / Forge / NeoForge**（可在 WebUI 标签 4 下载定制 ZIP 运行 `build-bridge.sh`，或在源码目录手动构建）：
     ```bash
     # 查看完整多版本支持矩阵
     node dist/cli.js versions

     # 示例：构建 NeoForge 1.21.1 / Forge 1.20.1 / Fabric 1.20.1
     cd mod-bridge/neoforge && gradle build -Pmc_version=1.21.1
     cd mod-bridge/forge    && gradle build -Pmc_version=1.20.1
     cd mod-bridge/fabric   && gradle build -Pmc_version=1.20.1
     ```
3. **安装到 Minecraft「服务端」（重要！）**：
   - 伴生桥接 Mod 是**纯服务端 Mod**，**玩家的游戏客户端不需要安装**；
   - 将编译产物 `build/libs/*.jar` 放进 **MC 服务端的 `mods/` 目录**；
   - 将 `config/mc-gemini-bridge.json` 放进 **MC 服务端的 `config/` 目录**（示例）：
     ```json
     {
       "wsUrl": "ws://你的mc-gemini-acp地址:38476/ws",
       "token": "你的MOD_BRIDGE_TOKEN",
       "botUsername": "要监控或控制的角色游戏ID",
       "syncIntervalTicks": 20
     }
     ```
   - 重启 MC 服务端后，Mod 会自动连接 WebSocket，Web 控制面板与 MCP 客户端即可读取在线状态、聊天与已安装模组列表。
   - 协议与能力边界详见 [mod-bridge/README.md](mod-bridge/README.md) 与 [mod-bridge/PROTOCOL.md](mod-bridge/PROTOCOL.md)。

---

## 五、微软正版缓存、自动登录与 BE 基岩版兼容

- **微软正版登录缓存（无头 Linux / Docker 友好）**：
  ```env
  MC_AUTH=microsoft
  MC_USERNAME=你的正版ID或微软账号标识
  MC_PROFILES_FOLDER=./.mc-auth-cache
  ```
  首次启动会在日志和 WebUI 顶部横幅弹出验证链接与 8 位设备码，手机/浏览器扫码完成一次授权后 Token 永久缓存在 `MC_PROFILES_FOLDER`。
- **登录插件自动登录（AuthMe / LoginSecurity / nLogin）**：
  ```env
  MC_AUTO_LOGIN_PASSWORD=你的登录密码
  MC_AUTO_LOGIN_COMMAND=/login {password}
  MC_AUTO_REGISTER=false
  MC_AUTO_LOGIN_DELAY_MS=1500
  ```
  密码全程自动脱敏为 `***`，不会写入日志或泄露给大模型。
- **BE 基岩版（GeyserMC + Floodgate）兼容**：
  默认 `MC_GEYSER_PREFIX=.`，配置 `MC_OWNERS=Steve` 时会自动同时匹配 Java 端 `Steve` 和 BE 端 `.Steve`（含空格转下划线归一化），自动解析在线真名并在快照中标注 `[BE]`。
- **0ms 快捷指令与多路回退**：
  公屏发 `来` / `停` / `背包` / `护卫` / `存箱子` / `睡觉` / `穿甲` 本地 0ms 直通执行；ACP 超时或限流时自动按 **Gemini 官方 API → OpenAI 兼容端点 → 本地规则** 回退。

---

## 六、单窗口会话复用与跨端记忆互通

- **ACP 持久化单会话**：默认 `ACP_PERSIST_SESSION=true`，将 `sessionId` 缓存到 `.mc-acp-session.json`；重启时优先通过 ACP `session/load` 续接同一窗口并发送轻量重连同步，避免反复新建空白会话。
- **Streamable HTTP `/mcp` 有状态会话**：默认 `MCP_HTTP_SESSION_MODE=stateful`（支持持久 `mcp-session-id`、`GET` SSE、`DELETE`；可设 `MCP_HTTP_SESSION_ID` 固定单一会话 ID）。
- **跨端共享记忆资源 (`minecraft://memory`)**：持久化路标、笔记、共同经历、多步计划、共享箱、情绪、当前人格预设与近期聊天记录，网页版 Gemini 与 CLI 客户端切换时上下文无缝衔接。

---

## 七、CLI 命令与 56 个内置工具一览

```bash
node dist/cli.js play       # 启动完整 Backend + Daemon + ACP 联机桥接
node dist/cli.js daemon     # 启动持久化 Backend + Web 面板 + Streamable HTTP /mcp
node dist/cli.js mcp        # 启动独立 MCP Server（加 --http 启 HTTP 模式，--embedded 内嵌 Bot）
node dist/cli.js tools      # 列出全部 56 个 mc_* 工具
node dist/cli.js versions   # 查看 ModBridge 多版本支持矩阵
```

| 类别 | 工具列表 |
| :--- | :--- |
| **感知与侦察** | `mc_get_state`, `mc_find_blocks` |
| **聊天与交流** | `mc_chat`, `mc_whisper`, `mc_run_command` |
| **移动与导航** | `mc_go_to`, `mc_go_to_player`, `mc_go_to_entity`, `mc_go_to_surface`, `mc_flee`, `mc_wander`, `mc_look_at`, `mc_control`, `mc_mount`, `mc_dismount`, `mc_stop` |
| **挖矿与采集** | `mc_collect_block`, `mc_dig_block`, `mc_dig_area`, `mc_strip_mine` |
| **建造与交互** | `mc_place_block`, `mc_build_structure`, `mc_activate_block`, `mc_use_held_item` |
| **合成与烧炼** | `mc_list_craftable`, `mc_craft`, `mc_smelt` |
| **箱子与存储** | `mc_inspect_chest`, `mc_chest_transfer`, `mc_shared_chests`, `mc_store_shared` |
| **背包、装备与交易** | `mc_equip`, `mc_equip_best_gear`, `mc_drop_item`, `mc_give_item`, `mc_eat`, `mc_pickup_items`, `mc_trade_villager` |
| **战斗与生存** | `mc_attack`, `mc_sleep`, `mc_wake_up` |
| **农牧与钓鱼** | `mc_farm_crops`, `mc_breed_animals`, `mc_fish` |
| **记忆与路标** | `mc_save_waypoint`, `mc_go_to_waypoint`, `mc_list_waypoints`, `mc_delete_waypoint`, `mc_save_note`, `mc_get_notes`, `mc_plan`, `mc_set_mood` |
| **后台自主模式** | `mc_set_mode`（`self_defense`, `auto_eat`, `auto_armor`, `cowardice`, `follow`, `guard`） |
| **Mod 整合包扩展** | `mc_list_mods`, `mc_mod_action`, `mc_get_block_nbt` |

---

## 八、常见问题排查 (FAQ)

- **进服立刻被踢，提示 `You are trying to connect to a server that is running NeoForge/Forge...`**：
  说明目标是重度 Mod 服，去 WebUI 标签 3 切到 `mod_bridge` 模式，并在服务端安装对应版本的伴生桥接 Mod。
- **Docker 内连不上宿主机跑的 MC 服**：
  容器内 `127.0.0.1` 指的是容器自己，请将 `MC_HOST` 设为 `host.docker.internal`（Compose 已内置 `host-gateway` 映射）。
- **网页版 Gemini 绑定 `/mcp` 时提示需要 HTTPS 或认证失败**：
  必须使用公网 `https://` 域名反代到 `38475`，并直接使用带路径密钥的地址 `https://你的域名/mcp/你的DAEMON_TOKEN`。
- **验证本地构建与测试**：
  ```bash
  npm run typecheck && npm run build && npm test
  ```

---

## 开源协议

本项目基于 [MIT License](LICENSE) 开源，Copyright © 2026 [LynnLin-beep](https://github.com/LynnLin-beep)。
