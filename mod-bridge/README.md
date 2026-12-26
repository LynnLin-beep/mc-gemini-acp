# mc-gemini-acp 多版本 Mod 整合包桥接构建指南

`mod-bridge/` 采用 **Common Core + Loader 参数化矩阵 + 极薄版本兼容层（Compat Shim）** 架构：
- `common/`：纯 Java 17 编写的配置加载、零依赖 `java.net.http.WebSocket` 自动重连客户端、协议消息构造器——跨 **Fabric / Forge / NeoForge** 与 **1.19.2 ~ 1.21.4** 100% 共用。
- `fabric/`、`forge/`、`neoforge/`：均通过 `-Pmc_version=<版本号>` 动态加载 `versions/<版本号>.properties`，自动切换对应 Minecraft 版本、Mappings、Java 17/21 工具链与兼容层！

---

## 支持版本矩阵

| MC 版本 | Java | Fabric | Forge | NeoForge |
| :--- | :---: | :---: | :---: | :---: |
| **1.19.2** | 17 | `fabric` (`-Pmc_version=1.19.2`) | `forge` (`-Pmc_version=1.19.2`) | — |
| **1.20.1** | 17 | `fabric` (`-Pmc_version=1.20.1`) | `forge` (`-Pmc_version=1.20.1`) | — |
| **1.20.4** | 17 | `fabric` (`-Pmc_version=1.20.4`) | — | `neoforge` (`-Pmc_version=1.20.4`) |
| **1.21.1** | 21 | `fabric` (`-Pmc_version=1.21.1`) | — | `neoforge` (`-Pmc_version=1.21.1`) |
| **1.21.4** | 21 | `fabric` (`-Pmc_version=1.21.4`) | — | `neoforge` (`-Pmc_version=1.21.4`) |

---

---

## 伴生 Mod 当前能力边界

Node 端始终向 ACP/MCP 暴露全部 56 个 `mc_*` 工具，但只有状态、路标、笔记、计划、心情、Mod 列表等工具在 Node 本地执行；其余玩家动作会通过 `execute_action` 转发给伴生 Mod。

- **Fabric 模板**：已实现 `mc_chat`、`mc_whisper`、`mc_run_command`、`mc_look_at`、`mc_equip`、`mc_activate_block`、`mc_use_held_item`、`mc_get_block_nbt`、`mc_mod_action`、`mc_stop`。
- **Forge / NeoForge 模板**：目前只实现 `mc_chat`、`mc_run_command`、`mc_stop`。
- 未实现的工具会返回 `NOT_IMPLEMENTED`。寻路、挖矿、采集、合成、建造、战斗、种田、钓鱼等动作需要按整合包版本在伴生 Mod 中自行扩展（或接入 Baritone 等寻路库）。

## 一键按目标版本构建 `.jar`

```bash
# 示例 1：构建 Fabric 1.20.1（自动切 Java 17 + compat-1.20）
cd mod-bridge/fabric
gradle build -Pmc_version=1.20.1

# 示例 2：构建 Forge 1.20.1（ATM9 / 机械动力等大型整合包）
cd mod-bridge/forge
gradle build -Pmc_version=1.20.1

# 示例 3：构建 NeoForge 1.21.1（ATM10 / 新一代整合包）
cd mod-bridge/neoforge
gradle build -Pmc_version=1.21.1

# 示例 4：构建 Fabric 1.21.4（自动切 Java 21 + compat-1.21）
cd mod-bridge/fabric
gradle build -Pmc_version=1.21.4
```

构建完成后把 `build/libs/*.jar` 放进服务器 `mods/` 目录，修改生成的 `config/mc-gemini-bridge.json`（填入 `wsUrl`、`token`、`botUsername`）即可连入 `mc-gemini-acp --backend mod_bridge`！
