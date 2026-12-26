package io.mcgemini.bridge.forge;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import io.mcgemini.bridge.core.BridgeConfig;
import io.mcgemini.bridge.core.BridgeWsClient;
import io.mcgemini.bridge.core.ProtocolModels;
import net.minecraft.SharedConstants;
import net.minecraft.network.chat.Component;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.item.ItemStack;
import net.minecraftforge.common.MinecraftForge;
import net.minecraftforge.event.ServerChatEvent;
import net.minecraftforge.event.TickEvent;
import net.minecraftforge.event.server.ServerStartedEvent;
import net.minecraftforge.event.server.ServerStoppingEvent;
import net.minecraftforge.eventbus.api.SubscribeEvent;
import net.minecraftforge.fml.ModList;
import net.minecraftforge.fml.common.Mod;
import net.minecraftforge.fml.loading.FMLPaths;
import net.minecraftforge.registries.ForgeRegistries;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Multi-version Forge companion mod (1.19.2 / 1.20.1, Java 17)
 * sharing io.mcgemini.bridge.core WebSocket client with Fabric & NeoForge.
 */
@Mod("mc_gemini_bridge")
public final class McGeminiForgeBridge {
    private static final Logger LOGGER = LoggerFactory.getLogger("mc-gemini-bridge");

    private final BridgeConfig config;
    private BridgeWsClient wsClient;
    private volatile MinecraftServer currentServer;
    private int tickCounter = 0;

    public McGeminiForgeBridge() {
        this.config = BridgeConfig.loadOrCreate(FMLPaths.CONFIGDIR.get());
        MinecraftForge.EVENT_BUS.register(this);
    }

    @SubscribeEvent
    public void onServerStarted(ServerStartedEvent event) {
        this.currentServer = event.getServer();
        this.wsClient = new BridgeWsClient(config, this::sendHello, this::handleNodeMessage, LOGGER::info);
        this.wsClient.start();
    }

    @SubscribeEvent
    public void onServerStopping(ServerStoppingEvent event) {
        if (this.wsClient != null) {
            this.wsClient.stop();
            this.wsClient = null;
        }
        this.currentServer = null;
    }

    @SubscribeEvent
    public void onServerChat(ServerChatEvent event) {
        if (wsClient == null || !wsClient.isConnected()) return;
        String sender = event.getPlayer().getName().getString();
        if (sender.equalsIgnoreCase(config.botUsername)) return;
        wsClient.sendJson(ProtocolModels.chatEvent(sender, event.getRawText(), false));
    }

    @SubscribeEvent
    public void onServerTick(TickEvent.ServerTickEvent event) {
        if (event.phase != TickEvent.Phase.END) return;
        if (wsClient == null || !wsClient.isConnected()) return;
        tickCounter++;
        if (tickCounter < Math.max(10, config.syncIntervalTicks)) return;
        tickCounter = 0;

        MinecraftServer server = event.getServer();
        if (server == null) return;
        ServerPlayer player = server.getPlayerList().getPlayerByName(config.botUsername);
        if (player == null) return;
        wsClient.sendJson(ProtocolModels.stateUpdate(null, serializePlayer(player)));
    }

    private void sendHello() {
        JsonArray mods = new JsonArray();
        ModList.get().getMods().forEach(info -> {
            JsonObject m = new JsonObject();
            m.addProperty("id", info.getModId());
            m.addProperty("name", info.getDisplayName());
            m.addProperty("version", info.getVersion().toString());
            mods.add(m);
        });
        wsClient.sendJson(ProtocolModels.hello(
                "forge",
                SharedConstants.getCurrentVersion().getName(),
                config.botUsername,
                mods,
                new String[0]
        ));
    }

    private JsonObject serializePlayer(ServerPlayer player) {
        JsonObject state = new JsonObject();
        state.addProperty("connected", true);
        state.addProperty("username", player.getName().getString());
        state.addProperty("health", Math.round(player.getHealth() * 10.0) / 10.0);
        state.addProperty("food", player.getFoodData().getFoodLevel());
        state.addProperty("dimension", player.level().dimension().location().toString());

        long timeOfDay = player.level().getDayTime() % 24000L;
        state.addProperty("timeOfDay", timeOfDay);
        state.addProperty("dayPhase", ProtocolModels.dayPhase(timeOfDay));
        state.addProperty("isRaining", player.level().isRaining());

        JsonObject pos = new JsonObject();
        pos.addProperty("x", Math.round(player.getX() * 100.0) / 100.0);
        pos.addProperty("y", Math.round(player.getY() * 100.0) / 100.0);
        pos.addProperty("z", Math.round(player.getZ() * 100.0) / 100.0);
        state.add("position", pos);

        ItemStack held = player.getMainHandItem();
        if (!held.isEmpty()) {
            var key = ForgeRegistries.ITEMS.getKey(held.getItem());
            if (key != null) state.addProperty("heldItem", key.toString());
        }

        JsonArray inv = new JsonArray();
        int emptySlots = 0;
        for (int i = 0; i < player.getInventory().items.size(); i++) {
            ItemStack stack = player.getInventory().items.get(i);
            if (stack.isEmpty()) {
                emptySlots++;
                continue;
            }
            var key = ForgeRegistries.ITEMS.getKey(stack.getItem());
            JsonObject it = new JsonObject();
            it.addProperty("name", key != null ? key.toString() : "minecraft:air");
            it.addProperty("displayName", stack.getHoverName().getString());
            it.addProperty("count", stack.getCount());
            it.addProperty("slot", i);
            inv.add(it);
        }
        state.add("inventory", inv);
        state.addProperty("emptySlots", emptySlots);
        return state;
    }

    private void handleNodeMessage(JsonObject msg) {
        MinecraftServer server = this.currentServer;
        if (server == null || !msg.has("type")) return;
        String type = msg.get("type").getAsString();

        if ("get_state".equals(type)) {
            String requestId = msg.has("requestId") ? msg.get("requestId").getAsString() : null;
            server.execute(() -> {
                ServerPlayer player = server.getPlayerList().getPlayerByName(config.botUsername);
                wsClient.sendJson(ProtocolModels.stateUpdate(
                        requestId,
                        player != null ? serializePlayer(player) : new JsonObject()
                ));
            });
            return;
        }

        if (!"execute_action".equals(type)) return;
        String requestId = msg.get("requestId").getAsString();
        String tool = msg.get("tool").getAsString();
        JsonObject args = msg.has("args") && msg.get("args").isJsonObject()
                ? msg.getAsJsonObject("args")
                : new JsonObject();

        server.execute(() -> {
            ServerPlayer player = server.getPlayerList().getPlayerByName(config.botUsername);
            if (player == null) {
                wsClient.sendJson(ProtocolModels.actionResult(
                        requestId, false, "Player " + config.botUsername + " is offline.", null, "PLAYER_OFFLINE"
                ));
                return;
            }
            if ("mc_chat".equals(tool)) {
                String text = args.has("message") ? args.get("message").getAsString() : "";
                server.getPlayerList().broadcastSystemMessage(
                        Component.literal("<" + player.getName().getString() + "> " + text),
                        false
                );
                wsClient.sendJson(ProtocolModels.actionResult(requestId, true, "Sent chat message.", null, null));
            } else if ("mc_run_command".equals(tool)) {
                String cmd = args.has("command") ? args.get("command").getAsString().replaceFirst("^/", "") : "";
                server.getCommands().performPrefixedCommand(player.createCommandSourceStack(), cmd);
                wsClient.sendJson(ProtocolModels.actionResult(requestId, true, "Executed /" + cmd, null, null));
            } else if ("mc_stop".equals(tool)) {
                wsClient.sendJson(ProtocolModels.actionResult(requestId, true, "Stopped.", null, null));
            } else {
                wsClient.sendJson(ProtocolModels.actionResult(
                        requestId,
                        false,
                        "Extend handleNodeMessage in McGeminiForgeBridge for tool: " + tool,
                        null,
                        "NOT_IMPLEMENTED"
                ));
            }
        });
    }
}
