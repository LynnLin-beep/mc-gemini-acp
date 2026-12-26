# mc-gemini-mod-bridge v1 协议规范

当 `MC_BACKEND=mod_bridge` 时，`mc-gemini-acp` 会在本地启动一个带 Bearer 鉴权的 RFC 6455 WebSocket 服务（默认 `ws://127.0.0.1:38476/ws`）。
任意 **Fabric / NeoForge / Forge 模组**（无论是服务端假人 Mod，还是运行在整合包客户端内的辅助 Mod）只要连接该端点并发送以下 JSON 帧，即可立刻接入 **Gemini ACP 大脑 + 56 个 MCP 工具**！

---

## 1. 鉴权方式

建立 WebSocket 握手时二选一携带 Token：
- HTTP Header: `Authorization: Bearer <MOD_BRIDGE_TOKEN>`（推荐）
- Query 参数: `ws://127.0.0.1:38476/ws?token=<MOD_BRIDGE_TOKEN>`

---

## 2. Mod → Node 消息

### 2.1 `hello`（连接后首帧必须发送）
```json
{
  "type": "hello",
  "protocolVersion": 1,
  "modLoader": "fabric",
  "mcVersion": "1.21.1",
  "username": "GeminiPlayer",
  "mods": [
    { "id": "create", "name": "Create", "version": "6.0.0" },
    { "id": "ae2", "name": "Applied Energistics 2", "version": "19.0.0" }
  ],
  "customActions": ["baritone_goto", "waystones_teleport"]
}
```

### 2.2 `state_update`（定期或在 `get_state` 后推送玩家状态）
```json
{
  "type": "state_update",
  "requestId": "可选，回复 get_state 时带回",
  "state": {
    "username": "GeminiPlayer",
    "health": 20,
    "food": 18,
    "dimension": "minecraft:overworld",
    "position": { "x": 12.5, "y": 64.0, "z": -30.2 },
    "heldItem": "create:wrench",
    "inventory": [
      { "name": "create:andesite_alloy", "displayName": "Andesite Alloy", "count": 32, "slot": 0 }
    ],
    "nearbyPlayers": [],
    "nearbyHostiles": [],
    "nearbyBlocks": []
  }
}
```

### 2.3 `event`（实时游戏事件：聊天/私聊/受伤/死亡等）
```json
{
  "type": "event",
  "eventType": "chat",
  "priority": "high",
  "summary": "[公屏聊天] Steve: 帮我看看机械动力水车怎么接",
  "payload": {
    "sender": "Steve",
    "message": "帮我看看机械动力水车怎么接",
    "whisper": false
  }
}
```

### 2.4 `action_result`（回传 `execute_action` 执行结果）
```json
{
  "type": "action_result",
  "requestId": "req_abc123",
  "ok": true,
  "message": "已读取 (10, 64, -20) 方块实体 NBT",
  "data": { "block": "create:mechanical_press", "stress": 8.0 }
}
```

---

## 3. Node → Mod 消息

### 3.1 `welcome`
```json
{
  "type": "welcome",
  "protocolVersion": 1,
  "profile": "strict_survival",
  "sessionUsername": "GeminiPlayer"
}
```

### 3.2 `execute_action`
```json
{
  "type": "execute_action",
  "requestId": "req_abc123",
  "tool": "mc_chat",
  "args": { "message": "收到！我来看看水车转速～" }
}
```

### 3.3 `get_state`
```json
{
  "type": "get_state",
  "requestId": "state_9f8e7d"
}
```
