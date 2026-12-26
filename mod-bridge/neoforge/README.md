# NeoForge 多版本桥接 Mod (1.20.4 / 1.21.1 / 1.21.4)

本目录共用 `mod-bridge/common/` 中的纯 Java 17 零依赖 WebSocket 核心（`BridgeConfig`、`BridgeWsClient`、`ProtocolModels`），并通过 `-Pmc_version` 自动切换版本配置与 Java 17/21 工具链：

```bash
# NeoForge 1.20.4 (Java 17)
gradle build -Pmc_version=1.20.4

# NeoForge 1.21.1 (Java 21，默认)
gradle build -Pmc_version=1.21.1

# NeoForge 1.21.4 (Java 21)
gradle build -Pmc_version=1.21.4
```

主入口源码位于 [McGeminiNeoForgeBridge.java](file:///data/dsh/home/.gemini/antigravity-cli/scratch/mc-gemini-acp/mod-bridge/neoforge/src/main/java/io/mcgemini/bridge/neoforge/McGeminiNeoForgeBridge.java)。
