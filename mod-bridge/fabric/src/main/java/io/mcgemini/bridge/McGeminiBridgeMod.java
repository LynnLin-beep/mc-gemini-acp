package io.mcgemini.bridge;

import com.google.gson.JsonObject;
import io.mcgemini.bridge.core.BridgeConfig;
import io.mcgemini.bridge.core.BridgeWsClient;
import io.mcgemini.bridge.core.ProtocolModels;
import net.fabricmc.api.ModInitializer;
import net.fabricmc.fabric.api.event.lifecycle.v1.ServerLifecycleEvents;
import net.fabricmc.fabric.api.event.lifecycle.v1.ServerTickEvents;
import net.fabricmc.fabric.api.message.v1.ServerMessageEvents;
import net.fabricmc.loader.api.FabricLoader;
import net.minecraft.SharedConstants;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.network.ServerPlayerEntity;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Multi-version Fabric companion mod (1.19.2 / 1.20.1 / 1.20.4 / 1.21.1 / 1.21.4)
 * connecting modded Minecraft servers to mc-gemini-acp over WebSocket.
 */
public final class McGeminiBridgeMod implements ModInitializer {
    public static final Logger LOGGER = LoggerFactory.getLogger("mc-gemini-bridge");

    private BridgeConfig config;
    private BridgeWsClient wsClient;
    private final PlayerActionExecutor executor = new PlayerActionExecutor();
    private volatile MinecraftServer currentServer;
    private int tickCounter = 0;

    @Override
    public void onInitialize() {
        this.config = BridgeConfig.loadOrCreate(FabricLoader.getInstance().getConfigDir());

        ServerLifecycleEvents.SERVER_STARTED.register(server -> {
            this.currentServer = server;
            this.wsClient = new BridgeWsClient(
                    config,
                    this::sendHello,
                    this::handleNodeMessage,
                    LOGGER::info
            );
            this.wsClient.start();
        });

        ServerLifecycleEvents.SERVER_STOPPING.register(server -> {
            if (this.wsClient != null) {
                this.wsClient.stop();
                this.wsClient = null;
            }
            this.currentServer = null;
        });

        ServerMessageEvents.CHAT_MESSAGE.register((message, sender, params) -> {
            if (wsClient == null || !wsClient.isConnected() || sender == null) {
                return;
            }
            String senderName = sender.getName().getString();
            if (senderName.equalsIgnoreCase(config.botUsername)) {
                return;
            }
            String content = message.getContent().getString();
            wsClient.sendJson(ProtocolModels.chatEvent(senderName, content, false));
        });

        ServerTickEvents.END_SERVER_TICK.register(server -> {
            if (wsClient == null || !wsClient.isConnected()) {
                return;
            }
            tickCounter++;
            if (tickCounter >= Math.max(10, config.syncIntervalTicks)) {
                tickCounter = 0;
                ServerPlayerEntity botPlayer = findTargetPlayer(server);
                if (botPlayer != null) {
                    wsClient.sendJson(ProtocolModels.stateUpdate(
                            null,
                            StateSerializer.serializePlayerState(botPlayer)
                    ));
                }
            }
        });
    }

    private ServerPlayerEntity findTargetPlayer(MinecraftServer server) {
        if (server == null) return null;
        return server.getPlayerManager().getPlayer(config.botUsername);
    }

    private void sendHello() {
        wsClient.sendJson(ProtocolModels.hello(
                "fabric",
                SharedConstants.getGameVersion().getName(),
                config.botUsername,
                StateSerializer.serializeLoadedMods(),
                executor.listCustomActionNames()
        ));
    }

    private void handleNodeMessage(JsonObject msg) {
        MinecraftServer server = this.currentServer;
        if (server == null || !msg.has("type")) {
            return;
        }
        String type = msg.get("type").getAsString();

        if ("get_state".equals(type)) {
            String requestId = msg.has("requestId") ? msg.get("requestId").getAsString() : null;
            server.execute(() -> {
                ServerPlayerEntity botPlayer = findTargetPlayer(server);
                JsonObject state = botPlayer != null
                        ? StateSerializer.serializePlayerState(botPlayer)
                        : new JsonObject();
                wsClient.sendJson(ProtocolModels.stateUpdate(requestId, state));
            });
            return;
        }

        if ("execute_action".equals(type)) {
            String requestId = msg.get("requestId").getAsString();
            String tool = msg.get("tool").getAsString();
            JsonObject args = msg.has("args") && msg.get("args").isJsonObject()
                    ? msg.getAsJsonObject("args")
                    : new JsonObject();

            server.execute(() -> {
                ServerPlayerEntity botPlayer = findTargetPlayer(server);
                JsonObject result;
                try {
                    result = executor.execute(server, botPlayer, tool, args);
                } catch (Exception e) {
                    result = PlayerActionExecutor.fail("Bridge execution error: " + e.getMessage(), "EXEC_ERROR");
                }
                result.addProperty("type", "action_result");
                result.addProperty("requestId", requestId);
                wsClient.sendJson(result);
            });
        }
    }
}
