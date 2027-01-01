package io.mcgemini.bridge.neoforge;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import io.mcgemini.bridge.core.BridgeConfig;
import io.mcgemini.bridge.core.BridgeWsClient;
import io.mcgemini.bridge.core.ProtocolModels;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.UUID;
import java.util.Locale;
import java.util.Map;
import net.minecraft.SharedConstants;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.core.component.DataComponents;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.Container;
import net.minecraft.world.InteractionHand;
import net.minecraft.world.InteractionResult;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.EquipmentSlot;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.entity.animal.Animal;
import net.minecraft.world.entity.item.ItemEntity;
import net.minecraft.world.entity.monster.Enemy;
import net.minecraft.world.entity.player.Inventory;
import net.minecraft.world.food.FoodProperties;
import net.minecraft.world.item.ArmorItem;
import net.minecraft.world.item.BlockItem;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.SwordItem;
import net.minecraft.world.item.TieredItem;
import net.minecraft.world.level.block.BedBlock;
import net.minecraft.world.inventory.AbstractContainerMenu;
import net.minecraft.world.inventory.ClickType;
import net.minecraft.world.inventory.Slot;
import net.minecraft.world.item.crafting.CraftingRecipe;
import net.minecraft.world.item.crafting.Recipe;
import net.minecraft.world.item.crafting.Ingredient;
import net.minecraft.world.item.crafting.RecipeHolder;
import net.minecraft.world.item.crafting.RecipeType;
import net.minecraft.world.level.block.ChestBlock;
import net.minecraft.world.level.block.CropBlock;
import net.minecraft.world.level.block.entity.BlockEntity;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.BlockStateProperties;
import net.minecraft.world.phys.AABB;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.world.phys.Vec3;
import net.neoforged.bus.api.SubscribeEvent;
import net.neoforged.fml.ModList;
import net.neoforged.fml.common.Mod;
import net.neoforged.fml.loading.FMLPaths;
import net.neoforged.neoforge.capabilities.Capabilities;
import net.neoforged.neoforge.common.NeoForge;
import net.neoforged.neoforge.energy.IEnergyStorage;
import net.neoforged.neoforge.fluids.FluidStack;
import net.neoforged.neoforge.fluids.capability.IFluidHandler;
import net.neoforged.neoforge.items.IItemHandler;
import net.neoforged.neoforge.items.ItemHandlerHelper;
import net.neoforged.neoforge.items.wrapper.InvWrapper;
import net.neoforged.neoforge.event.ServerChatEvent;
import net.neoforged.neoforge.event.entity.player.PlayerEvent;
import net.neoforged.neoforge.event.server.ServerStartedEvent;
import net.neoforged.neoforge.event.server.ServerStoppingEvent;
import net.neoforged.neoforge.event.tick.ServerTickEvent;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Full-featured NeoForge 1.21.x companion mod that spawns a real visible
 * GeminiBotPlayer (ServerPlayer) into the Minecraft world and executes
 * movement, mining, building, combat, inventory, chat, and perception tools
 * over the mc-gemini-mod-bridge v1 WebSocket protocol.
 */
@Mod("mc_gemini_bridge")
public final class McGeminiNeoForgeBridge {
    private static final Logger LOGGER = LoggerFactory.getLogger("mc-gemini-bridge");

    private final BridgeConfig config;
    private BridgeWsClient wsClient;
    private volatile MinecraftServer currentServer;
    private GeminiBotPlayer virtualBot;
    private boolean manuallyDespawned = false;
    private volatile String activeBotUsername;
    private volatile UUID activeBotUuid;
    private volatile String activeAuthMode = "offline";
    private volatile List<GeminiBotPlayer.ProfileProperty> activeProfileProperties = java.util.Collections.emptyList();

    // 20 TPS task & autonomous mode state (accessed strictly on server thread)
    private int tickCounter = 0;
    private ActiveGoal activeGoal = null;
    private boolean modeAutoEat = true;
    private boolean modeSelfDefense = true;
    private String modeFollowTarget = null;
    private double modeFollowRange = 3.0;
    private Vec3 modeGuardCenter = null;
    private double modeGuardRadius = 12.0;

    public McGeminiNeoForgeBridge() {
        this.config = BridgeConfig.loadOrCreate(FMLPaths.CONFIGDIR.get());
        ModpackAdapters.RUNTIME_PROBE_ENABLED =
                this.config.enableRuntimeProbe || "runtime_probe".equalsIgnoreCase(this.config.adaptMode);
        NeoForge.EVENT_BUS.register(this);
    }

    @SubscribeEvent
    public void onServerStarted(ServerStartedEvent event) {
        this.currentServer = event.getServer();
        this.manuallyDespawned = false;
        this.wsClient = new BridgeWsClient(config, this::sendHello, this::handleWsDisconnected, this::handleNodeMessage, LOGGER::info);
        this.wsClient.start();
    }

    private void handleWsDisconnected() {
        MinecraftServer server = this.currentServer;
        if (server == null) return;
        server.execute(() -> {
            this.activeGoal = null;
            this.modeFollowTarget = null;
            this.modeGuardCenter = null;
            if (this.virtualBot != null) {
                LOGGER.info("[mc-gemini-bridge] Daemon disconnected; despawning virtual player {}.",
                        this.virtualBot.getGameProfile().getName());
                GeminiBotPlayer.despawn(server, this.virtualBot);
                this.virtualBot = null;
            }
        });
    }

    @SubscribeEvent
    public void onServerStopping(ServerStoppingEvent event) {
        MinecraftServer server = this.currentServer;
        if (server != null && this.virtualBot != null) {
            GeminiBotPlayer.despawn(server, this.virtualBot);
            this.virtualBot = null;
        }
        this.activeGoal = null;
        if (this.wsClient != null) {
            this.wsClient.stop();
            this.wsClient = null;
        }
        this.currentServer = null;
    }

    @SubscribeEvent
    public void onPlayerLoggedIn(PlayerEvent.PlayerLoggedInEvent event) {
        if (!(event.getEntity() instanceof ServerPlayer joined)) return;
        if (joined == this.virtualBot) return;
        // If a real human logs in using the exact same username, cleanly yield to them
        if (joined.getName().getString().equalsIgnoreCase(config.botUsername) && this.virtualBot != null) {
            MinecraftServer server = this.currentServer;
            if (server != null) {
                GeminiBotPlayer.despawn(server, this.virtualBot);
                this.virtualBot = null;
            }
        }
    }

    @SubscribeEvent
    public void onServerChat(ServerChatEvent event) {
        if (wsClient == null || !wsClient.isConnected()) return;
        String sender = event.getPlayer().getName().getString();
        if (sender.equalsIgnoreCase(config.botUsername)) return;
        wsClient.sendJson(ProtocolModels.chatEvent(sender, event.getRawText(), false));
    }

    @SubscribeEvent
    public void onServerTick(ServerTickEvent.Post event) {
        MinecraftServer server = event.getServer();
        if (this.currentServer == null) {
            this.currentServer = server;
        }
        tickCounter++;

        ServerPlayer player = getActivePlayer(server);
        if (player instanceof GeminiBotPlayer bot && bot.isVirtualAlive()) {
            tickBotBehaviors(server, bot);
        }

        int syncPeriod = Math.max(10, config.syncIntervalTicks);
        if (tickCounter % syncPeriod == 0 && wsClient != null && wsClient.isConnected() && !this.manuallyDespawned) {
            if (player != null) {
                wsClient.sendJson(ProtocolModels.stateUpdate(null, serializePlayer(player)));
            }
        }
    }

    private ServerPlayer getActivePlayer(MinecraftServer server) {
        if (this.virtualBot != null && this.virtualBot.isVirtualAlive()) {
            return this.virtualBot;
        }
        return server.getPlayerList().getPlayerByName(config.botUsername);
    }

    private ServerPlayer ensureBotSpawned(MinecraftServer server) {
        String targetName = (this.activeBotUsername != null && !this.activeBotUsername.isBlank())
                ? this.activeBotUsername
                : config.botUsername;
        UUID targetUuid = this.activeBotUuid;
        List<GeminiBotPlayer.ProfileProperty> targetProps = this.activeProfileProperties;

        ServerPlayer existing = getActivePlayer(server);
        if (existing != null) {
            boolean identityChanged = (existing == this.virtualBot)
                    && ((targetUuid != null && !targetUuid.equals(existing.getUUID()))
                    || !targetName.equals(existing.getGameProfile().getName()));
            if (!identityChanged) {
                return existing;
            }
            LOGGER.info("[mc-gemini-bridge] Identity updated (mode={}, name={}, uuid={}); respawning virtual player...",
                    this.activeAuthMode, targetName, targetUuid);
            GeminiBotPlayer.despawn(server, this.virtualBot);
            this.virtualBot = null;
        }
        this.manuallyDespawned = false;
        LOGGER.info("[mc-gemini-bridge] Spawning virtual ServerPlayer '{}' (mode={}, uuid={}, props={}) into world...",
                targetName, this.activeAuthMode, targetUuid, targetProps != null ? targetProps.size() : 0);
        this.virtualBot = GeminiBotPlayer.spawn(server, targetName, targetUuid, targetProps, deathMsg -> {
            if (wsClient != null && wsClient.isConnected()) {
                JsonObject ev = new JsonObject();
                ev.addProperty("type", "event");
                ev.addProperty("eventType", "death");
                ev.addProperty("summary", deathMsg);
                wsClient.sendJson(ev);
            }
        });
        LOGGER.info(
                "[mc-gemini-bridge] Virtual player '{}' joined at ({}, {}, {})",
                this.virtualBot.getName().getString(),
                Math.round(this.virtualBot.getX()),
                Math.round(this.virtualBot.getY()),
                Math.round(this.virtualBot.getZ())
        );
        if (wsClient != null && wsClient.isConnected()) {
            wsClient.sendJson(ProtocolModels.stateUpdate(null, serializePlayer(this.virtualBot)));
        }
        return this.virtualBot;
    }

    private void tickBotBehaviors(MinecraftServer server, GeminiBotPlayer bot) {
        // 1. Auto-eat when hungry
        if (modeAutoEat && tickCounter % 20 == 0 && bot.getFoodData().getFoodLevel() <= 14) {
            tryEatBestFood(bot);
        }

        // 2. Active timed goal (walk / mine / attack)
        if (activeGoal != null) {
            activeGoal.ticksElapsed++;
            if (activeGoal.ticksElapsed > activeGoal.maxTicks) {
                String reqId = activeGoal.requestId;
                String name = activeGoal.name;
                activeGoal = null;
                sendActionResult(reqId, false, "Task '" + name + "' timed out.", null, "TIMEOUT");
            } else {
                tickActiveGoal(server, bot, activeGoal);
            }
            return;
        }

        // 3. Self-defense / Guard mode
        if ((modeSelfDefense || modeGuardCenter != null) && tickCounter % 8 == 0) {
            double radius = modeGuardCenter != null ? modeGuardRadius : 6.0;
            Vec3 origin = modeGuardCenter != null ? modeGuardCenter : bot.position();
            LivingEntity threat = findNearestHostile(bot.serverLevel(), origin, radius);
            if (threat != null) {
                double dist = bot.distanceTo(threat);
                if (dist > 3.2) {
                    bot.stepToward(threat.position(), 2.8, true);
                } else {
                    equipBestWeapon(bot);
                    bot.lookAtPos(threat.getEyePosition());
                    bot.swing(InteractionHand.MAIN_HAND, true);
                    bot.attack(threat);
                }
                return;
            }
        }

        // 4. Continuous Follow mode
        if (modeFollowTarget != null) {
            ServerPlayer target = findPlayerFuzzy(server, modeFollowTarget);
            if (target != null && target != bot && target.level() == bot.level()) {
                double dist = bot.distanceTo(target);
                if (dist > modeFollowRange) {
                    bot.stepToward(target.position(), modeFollowRange, dist > 6.5);
                } else {
                    bot.lookAtPos(target.getEyePosition());
                }
            }
        }
    }

    private void tickActiveGoal(MinecraftServer server, GeminiBotPlayer bot, ActiveGoal goal) {
        if ("go_to".equals(goal.kind)) {
            Vec3 target = goal.targetPos;
            if (goal.targetPlayerName != null) {
                ServerPlayer tp = findPlayerFuzzy(server, goal.targetPlayerName);
                if (tp == null) {
                    activeGoal = null;
                    sendActionResult(goal.requestId, false, "Player '" + goal.targetPlayerName + "' not found.", null, "NOT_FOUND");
                    return;
                }
                target = tp.position();
            }
            boolean arrived = bot.stepToward(target, goal.stopRange, bot.position().distanceTo(target) > 5.0);
            if (arrived) {
                activeGoal = null;
                sendActionResult(
                        goal.requestId,
                        true,
                        String.format(Locale.ROOT, "Arrived at (%.1f, %.1f, %.1f).", bot.getX(), bot.getY(), bot.getZ()),
                        null,
                        null
                );
            }
            return;
        }

        if ("mine".equals(goal.kind)) {
            if (goal.targetBlockPos == null) {
                BlockPos next = findNearestMatchingBlock(bot.serverLevel(), bot.blockPosition(), goal.blockFilter, 32);
                if (next == null) {
                    int mined = goal.completedCount;
                    activeGoal = null;
                    if (mined > 0) {
                        sendActionResult(goal.requestId, true, "Mined " + mined + " block(s) matching '" + goal.blockFilter + "'.", null, null);
                    } else {
                        sendActionResult(goal.requestId, false, "No block matching '" + goal.blockFilter + "' found within 32m.", null, "BLOCK_NOT_FOUND");
                    }
                    return;
                }
                goal.targetBlockPos = next;
            }

            Vec3 center = Vec3.atCenterOf(goal.targetBlockPos);
            double dist = bot.getEyePosition().distanceTo(center);
            if (dist > 4.6) {
                bot.stepToward(center, 3.8, dist > 7.0);
                return;
            }
            bot.lookAtPos(center);
            equipBestToolFor(bot, bot.serverLevel().getBlockState(goal.targetBlockPos));
            bot.swing(InteractionHand.MAIN_HAND, true);
            boolean broken = bot.gameMode.destroyBlock(goal.targetBlockPos);
            if (broken) {
                goal.completedCount++;
            }
            goal.targetBlockPos = null;
            if (goal.completedCount >= goal.desiredCount) {
                int mined = goal.completedCount;
                activeGoal = null;
                sendActionResult(goal.requestId, true, "Successfully mined " + mined + " block(s).", null, null);
            }
        }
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
        List<String> allActions = new ArrayList<>(List.of(
                "interact_entity", "sneak_right_click_block", "inspect_capabilities",
                "open_menu", "inspect_menu", "click_menu", "close_menu",
                "search_recipes", "find_by_tag"
        ));
        allActions.addAll(List.of(ModpackAdapters.ADAPTER_ACTIONS));
        wsClient.sendJson(ProtocolModels.hello(
                "neoforge",
                SharedConstants.getCurrentVersion().getName(),
                config.botUsername,
                mods,
                allActions.toArray(new String[0])
        ));
    }

    private void sendActionResult(String requestId, boolean ok, String message, JsonObject data, String errorCode) {
        if (wsClient != null && wsClient.isConnected() && requestId != null) {
            wsClient.sendJson(ProtocolModels.actionResult(requestId, ok, message, data, errorCode));
        }
    }

    private JsonObject serializePlayer(ServerPlayer player) {
        JsonObject state = new JsonObject();
        state.addProperty("connected", true);
        state.addProperty("username", player.getName().getString());
        state.addProperty("health", Math.round(player.getHealth() * 10.0) / 10.0);
        state.addProperty("food", player.getFoodData().getFoodLevel());
        state.addProperty("saturation", Math.round(player.getFoodData().getSaturationLevel() * 10.0) / 10.0);
        state.addProperty("experienceLevel", player.experienceLevel);
        state.addProperty("gameMode", player.gameMode.getGameModeForPlayer().getName());
        state.addProperty("dimension", player.level().dimension().location().toString());
        state.addProperty("yaw", Math.round(player.getYRot() * 10.0) / 10.0);
        state.addProperty("pitch", Math.round(player.getXRot() * 10.0) / 10.0);
        state.addProperty("onGround", player.onGround());
        state.addProperty("isSleeping", player.isSleeping());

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
            state.addProperty("heldItem", BuiltInRegistries.ITEM.getKey(held.getItem()).toString());
        }

        JsonObject armor = new JsonObject();
        armor.addProperty("head", itemKeyOrNull(player.getItemBySlot(EquipmentSlot.HEAD)));
        armor.addProperty("torso", itemKeyOrNull(player.getItemBySlot(EquipmentSlot.CHEST)));
        armor.addProperty("legs", itemKeyOrNull(player.getItemBySlot(EquipmentSlot.LEGS)));
        armor.addProperty("feet", itemKeyOrNull(player.getItemBySlot(EquipmentSlot.FEET)));
        armor.addProperty("offhand", itemKeyOrNull(player.getItemBySlot(EquipmentSlot.OFFHAND)));
        state.add("armor", armor);

        JsonArray inv = new JsonArray();
        int emptySlots = 0;
        for (int i = 0; i < player.getInventory().items.size(); i++) {
            ItemStack stack = player.getInventory().items.get(i);
            if (stack.isEmpty()) {
                emptySlots++;
                continue;
            }
            JsonObject it = new JsonObject();
            it.addProperty("name", BuiltInRegistries.ITEM.getKey(stack.getItem()).toString());
            it.addProperty("displayName", stack.getHoverName().getString());
            it.addProperty("count", stack.getCount());
            it.addProperty("slot", i);
            inv.add(it);
        }
        state.add("inventory", inv);
        state.addProperty("emptySlots", emptySlots);

        // Nearby players, hostiles, and entities (powers 32m radar & AI awareness)
        JsonArray nearbyPlayers = new JsonArray();
        JsonArray nearbyHostiles = new JsonArray();
        JsonArray nearbyEntities = new JsonArray();
        ServerLevel level = player.serverLevel();
        AABB box = player.getBoundingBox().inflate(32.0);
        List<Entity> found = level.getEntities(player, box, Entity::isAlive);
        found.sort(Comparator.comparingDouble(e -> e.distanceToSqr(player)));

        for (Entity e : found) {
            double dist = Math.round(e.distanceTo(player) * 10.0) / 10.0;
            JsonObject eo = new JsonObject();
            eo.addProperty("name", e instanceof ServerPlayer sp ? sp.getName().getString() : BuiltInRegistries.ENTITY_TYPE.getKey(e.getType()).getPath());
            eo.addProperty("type", BuiltInRegistries.ENTITY_TYPE.getKey(e.getType()).toString());
            eo.addProperty("distance", dist);
            JsonObject ep = new JsonObject();
            ep.addProperty("x", Math.round(e.getX() * 10.0) / 10.0);
            ep.addProperty("y", Math.round(e.getY() * 10.0) / 10.0);
            ep.addProperty("z", Math.round(e.getZ() * 10.0) / 10.0);
            eo.add("position", ep);

            if (e instanceof ServerPlayer) {
                nearbyPlayers.add(eo);
            } else if (e instanceof Enemy && nearbyHostiles.size() < 16) {
                nearbyHostiles.add(eo);
            }
            if (nearbyEntities.size() < 20) {
                nearbyEntities.add(eo);
            }
        }
        state.add("nearbyPlayers", nearbyPlayers);
        state.add("nearbyHostiles", nearbyHostiles);
        state.add("nearbyEntities", nearbyEntities);

        // Modes & active task
        JsonObject modes = new JsonObject();
        modes.addProperty("self_defense", modeSelfDefense);
        modes.addProperty("auto_eat", modeAutoEat);
        modes.addProperty("auto_armor", true);
        modes.addProperty("cowardice", false);
        if (modeFollowTarget != null) {
            modes.addProperty("followTarget", modeFollowTarget);
        }
        if (modeGuardCenter != null) {
            JsonObject gp = new JsonObject();
            gp.addProperty("x", Math.round(modeGuardCenter.x));
            gp.addProperty("y", Math.round(modeGuardCenter.y));
            gp.addProperty("z", Math.round(modeGuardCenter.z));
            modes.add("guardPosition", gp);
            modes.addProperty("guardRadius", modeGuardRadius);
        }
        state.add("modes", modes);

        if (activeGoal != null) {
            JsonObject task = new JsonObject();
            task.addProperty("name", activeGoal.name);
            task.addProperty("status", "running");
            task.addProperty("detail", activeGoal.detail);
            task.addProperty("startedAt", activeGoal.startedAtMs);
            state.add("activeTask", task);
        }
        return state;
    }

    private static String itemKeyOrNull(ItemStack stack) {
        if (stack == null || stack.isEmpty()) return null;
        return BuiltInRegistries.ITEM.getKey(stack.getItem()).toString();
    }

    private void applyIdentityFromMessage(JsonObject msg) {
        if (msg.has("sessionUsername") && !msg.get("sessionUsername").isJsonNull()) {
            String s = msg.get("sessionUsername").getAsString().trim();
            if (!s.isEmpty()) {
                this.activeBotUsername = s;
            }
        }
        if (msg.has("identity") && msg.get("identity").isJsonObject()) {
            JsonObject id = msg.getAsJsonObject("identity");
            if (id.has("username") && !id.get("username").isJsonNull()) {
                String u = id.get("username").getAsString().trim();
                if (!u.isEmpty()) {
                    this.activeBotUsername = u;
                }
            }
            if (id.has("authMode") && !id.get("authMode").isJsonNull()) {
                this.activeAuthMode = id.get("authMode").getAsString();
            }
            if (id.has("uuid") && !id.get("uuid").isJsonNull()) {
                try {
                    String raw = id.get("uuid").getAsString().trim();
                    if (raw.length() == 32 && !raw.contains("-")) {
                        raw = raw.substring(0, 8) + "-" + raw.substring(8, 12) + "-"
                                + raw.substring(12, 16) + "-" + raw.substring(16, 20) + "-"
                                + raw.substring(20);
                    }
                    this.activeBotUuid = UUID.fromString(raw);
                } catch (IllegalArgumentException ignored) {
                    // ignore malformed UUID
                }
            }
            List<GeminiBotPlayer.ProfileProperty> props = new java.util.ArrayList<>();
            if (id.has("properties") && id.get("properties").isJsonArray()) {
                for (JsonElement el : id.getAsJsonArray("properties")) {
                    if (!el.isJsonObject()) continue;
                    JsonObject p = el.getAsJsonObject();
                    String name = p.has("name") && !p.get("name").isJsonNull() ? p.get("name").getAsString() : null;
                    String val = p.has("value") && !p.get("value").isJsonNull() ? p.get("value").getAsString() : null;
                    String sig = p.has("signature") && !p.get("signature").isJsonNull() ? p.get("signature").getAsString() : null;
                    if (name != null && val != null) {
                        props.add(new GeminiBotPlayer.ProfileProperty(name, val, sig));
                    }
                }
            }
            this.activeProfileProperties = props;
        }
    }

    private void handleNodeMessage(JsonObject msg) {
        MinecraftServer server = this.currentServer;
        if (server == null || !msg.has("type")) return;
        String type = msg.get("type").getAsString();

        if ("welcome".equals(type) || "spawn_bot".equals(type)) {
            applyIdentityFromMessage(msg);
            boolean autoSpawn = !msg.has("autoSpawn") || msg.get("autoSpawn").getAsBoolean();
            server.execute(() -> {
                try {
                    if ("spawn_bot".equals(type) || autoSpawn) {
                        this.manuallyDespawned = false;
                        ServerPlayer bot = ensureBotSpawned(server);
                        if (bot != null && wsClient != null && wsClient.isConnected()) {
                            wsClient.sendJson(ProtocolModels.stateUpdate(null, serializePlayer(bot)));
                        }
                    }
                } catch (Throwable t) {
                    LOGGER.error("[mc-gemini-bridge] Failed to spawn virtual player: {}", t.getMessage(), t);
                }
            });
            return;
        }

        if ("despawn_bot".equals(type)) {
            server.execute(() -> {
                this.manuallyDespawned = true;
                this.activeGoal = null;
                this.modeFollowTarget = null;
                this.modeGuardCenter = null;
                if (this.virtualBot != null) {
                    LOGGER.info("[mc-gemini-bridge] Despawning virtual player '{}' by daemon request.", config.botUsername);
                    GeminiBotPlayer.despawn(server, this.virtualBot);
                    this.virtualBot = null;
                }
            });
            return;
        }

        if ("get_state".equals(type)) {
            String requestId = msg.has("requestId") ? msg.get("requestId").getAsString() : null;
            server.execute(() -> {
                ServerPlayer player = getActivePlayer(server);
                if (player == null && !this.manuallyDespawned) {
                    player = ensureBotSpawned(server);
                }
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

        server.execute(() -> executeToolOnServerThread(server, requestId, tool, args));
    }

    private void executeToolOnServerThread(
            MinecraftServer server,
            String requestId,
            String tool,
            JsonObject args
    ) {
        ServerPlayer resolved = getActivePlayer(server);
        if (resolved == null && !this.manuallyDespawned) {
            resolved = ensureBotSpawned(server);
        }
        if (resolved == null) {
            sendActionResult(requestId, false, "Player " + config.botUsername + " is offline.", null, "PLAYER_OFFLINE");
            return;
        }
        final ServerPlayer player = resolved;

        try {
            switch (tool) {
                case "mc_chat" -> {
                    String text = getStr(args, "message", "");
                    server.getPlayerList().broadcastSystemMessage(
                            Component.literal("<" + player.getName().getString() + "> " + text),
                            false
                    );
                    sendActionResult(requestId, true, "Sent chat: " + text, null, null);
                }
                case "mc_whisper" -> {
                    String targetName = getStr(args, "username", "");
                    String text = getStr(args, "message", "");
                    ServerPlayer target = findPlayerFuzzy(server, targetName);
                    if (target == null) {
                        sendActionResult(requestId, false, "Player '" + targetName + "' is not online.", null, "NOT_FOUND");
                        return;
                    }
                    target.sendSystemMessage(Component.literal(player.getName().getString() + " whispers to you: " + text));
                    sendActionResult(requestId, true, "Whispered to " + target.getName().getString(), null, null);
                }
                case "mc_run_command" -> {
                    String cmd = getStr(args, "command", "").replaceFirst("^/", "");
                    server.getCommands().performPrefixedCommand(player.createCommandSourceStack(), cmd);
                    sendActionResult(requestId, true, "Executed /" + cmd, null, null);
                }
                case "mc_stop" -> {
                    this.activeGoal = null;
                    this.modeFollowTarget = null;
                    this.modeGuardCenter = null;
                    sendActionResult(requestId, true, "Stopped all active movement and autonomous tasks.", null, null);
                }
                case "mc_jump" -> {
                    if (player.onGround()) {
                        player.jumpFromGround();
                    }
                    sendActionResult(requestId, true, "Jumped!", null, null);
                }
                case "mc_sneak" -> {
                    boolean sneak = !args.has("enabled") || args.get("enabled").getAsBoolean();
                    player.setShiftKeyDown(sneak);
                    sendActionResult(requestId, true, sneak ? "Started sneaking." : "Stopped sneaking.", null, null);
                }
                case "mc_look_at" -> {
                    if (args.has("username") || args.has("player")) {
                        String pName = getStr(args, "username", getStr(args, "player", ""));
                        ServerPlayer tp = findPlayerFuzzy(server, pName);
                        if (tp == null) {
                            sendActionResult(requestId, false, "Player '" + pName + "' not found.", null, "NOT_FOUND");
                            return;
                        }
                        if (player instanceof GeminiBotPlayer bot) bot.lookAtPos(tp.getEyePosition());
                        sendActionResult(requestId, true, "Looking at " + tp.getName().getString(), null, null);
                    } else {
                        double x = getNum(args, "x", player.getX());
                        double y = getNum(args, "y", player.getEyeY());
                        double z = getNum(args, "z", player.getZ());
                        if (player instanceof GeminiBotPlayer bot) bot.lookAtPos(new Vec3(x, y, z));
                        sendActionResult(requestId, true, String.format(Locale.ROOT, "Looking at (%.1f, %.1f, %.1f).", x, y, z), null, null);
                    }
                }
                case "mc_find_blocks" -> {
                    String filter = getStr(args, "blockName", getStr(args, "name", "")).toLowerCase(Locale.ROOT);
                    int maxDist = (int) Math.max(1, Math.min(48, getNum(args, "maxDistance", 32)));
                    int maxCount = (int) Math.max(1, Math.min(32, getNum(args, "maxCount", 10)));
                    List<BlockPos> matches = findMatchingBlocks(player.serverLevel(), player.blockPosition(), filter, maxDist, maxCount);
                    JsonArray arr = new JsonArray();
                    for (BlockPos bp : matches) {
                        JsonObject b = new JsonObject();
                        b.addProperty("name", BuiltInRegistries.BLOCK.getKey(player.serverLevel().getBlockState(bp).getBlock()).toString());
                        b.addProperty("x", bp.getX());
                        b.addProperty("y", bp.getY());
                        b.addProperty("z", bp.getZ());
                        b.addProperty("distance", Math.round(Math.sqrt(bp.distSqr(player.blockPosition())) * 10.0) / 10.0);
                        arr.add(b);
                    }
                    JsonObject data = new JsonObject();
                    data.add("blocks", arr);
                    String msgOut = matches.isEmpty()
                            ? "No blocks matching '" + filter + "' found within " + maxDist + "m."
                            : "Found " + matches.size() + " block(s) matching '" + filter + "'. Nearest at ("
                              + matches.get(0).getX() + ", " + matches.get(0).getY() + ", " + matches.get(0).getZ() + ").";
                    sendActionResult(requestId, true, msgOut, data, null);
                }
                case "mc_scan_blocks" -> {
                    int radius = (int) Math.max(2, Math.min(16, getNum(args, "radius", 8)));
                    Map<String, Integer> counts = new HashMap<>();
                    BlockPos origin = player.blockPosition();
                    ServerLevel level = player.serverLevel();
                    for (int dx = -radius; dx <= radius; dx++) {
                        for (int dy = -Math.min(radius, 6); dy <= Math.min(radius, 6); dy++) {
                            for (int dz = -radius; dz <= radius; dz++) {
                                BlockState st = level.getBlockState(origin.offset(dx, dy, dz));
                                if (st.isAir()) continue;
                                String id = BuiltInRegistries.BLOCK.getKey(st.getBlock()).toString();
                                counts.merge(id, 1, Integer::sum);
                            }
                        }
                    }
                    JsonObject summary = new JsonObject();
                    counts.entrySet().stream()
                            .sorted((a, b) -> Integer.compare(b.getValue(), a.getValue()))
                            .limit(24)
                            .forEach(e -> summary.addProperty(e.getKey(), e.getValue()));
                    JsonObject data = new JsonObject();
                    data.add("blocks", summary);
                    sendActionResult(requestId, true, "Scanned " + counts.size() + " distinct block types within " + radius + "m.", data, null);
                }
                case "mc_nearby_entities", "mc_find_entities" -> {
                    double radius = Math.max(2, Math.min(48, getNum(args, "radius", getNum(args, "maxDistance", 24))));
                    String filter = getStr(args, "name", getStr(args, "type", "")).toLowerCase(Locale.ROOT);
                    List<Entity> list = player.serverLevel().getEntities(player, player.getBoundingBox().inflate(radius), Entity::isAlive);
                    list.sort(Comparator.comparingDouble(e -> e.distanceToSqr(player)));
                    JsonArray arr = new JsonArray();
                    for (Entity e : list) {
                        String id = BuiltInRegistries.ENTITY_TYPE.getKey(e.getType()).toString();
                        String nm = e instanceof ServerPlayer sp ? sp.getName().getString() : id;
                        if (!filter.isEmpty() && !nm.toLowerCase(Locale.ROOT).contains(filter) && !id.toLowerCase(Locale.ROOT).contains(filter)) {
                            continue;
                        }
                        JsonObject o = new JsonObject();
                        o.addProperty("name", nm);
                        o.addProperty("type", id);
                        o.addProperty("distance", Math.round(e.distanceTo(player) * 10.0) / 10.0);
                        o.addProperty("x", Math.round(e.getX() * 10.0) / 10.0);
                        o.addProperty("y", Math.round(e.getY() * 10.0) / 10.0);
                        o.addProperty("z", Math.round(e.getZ() * 10.0) / 10.0);
                        arr.add(o);
                        if (arr.size() >= 25) break;
                    }
                    JsonObject data = new JsonObject();
                    data.add("entities", arr);
                    sendActionResult(requestId, true, "Found " + arr.size() + " nearby entity(ies) within " + (int) radius + "m.", data, null);
                }
                case "mc_go_to" -> {
                    double x = getNum(args, "x", player.getX());
                    double y = getNum(args, "y", player.getY());
                    double z = getNum(args, "z", player.getZ());
                    double range = Math.max(1.0, getNum(args, "range", 2.0));
                    this.activeGoal = ActiveGoal.goTo(requestId, new Vec3(x, y, z), range);
                }
                case "mc_go_to_player" -> {
                    String targetName = getStr(args, "username", getStr(args, "player", ""));
                    double range = Math.max(1.5, getNum(args, "range", 2.5));
                    this.activeGoal = ActiveGoal.goToPlayer(requestId, targetName, range);
                }
                case "mc_follow", "mc_follow_player" -> {
                    String targetName = getStr(args, "username", getStr(args, "player", ""));
                    double range = Math.max(1.5, getNum(args, "distance", getNum(args, "range", 3.0)));
                    ServerPlayer target = findPlayerFuzzy(server, targetName);
                    if (target == null) {
                        sendActionResult(requestId, false, "Player '" + targetName + "' is not online.", null, "NOT_FOUND");
                        return;
                    }
                    this.activeGoal = null;
                    this.modeFollowTarget = target.getName().getString();
                    this.modeFollowRange = range;
                    sendActionResult(requestId, true, "Now following " + this.modeFollowTarget + " (distance=" + range + "m).", null, null);
                }
                case "mc_mine", "mc_collect_block", "mc_dig_block" -> {
                    if (args.has("x") && args.has("y") && args.has("z")) {
                        BlockPos bp = new BlockPos((int) Math.floor(getNum(args, "x", 0)), (int) Math.floor(getNum(args, "y", 0)), (int) Math.floor(getNum(args, "z", 0)));
                        this.activeGoal = ActiveGoal.minePos(requestId, bp);
                    } else {
                        String filter = getStr(args, "blockName", getStr(args, "name", "log")).toLowerCase(Locale.ROOT);
                        int count = (int) Math.max(1, Math.min(16, getNum(args, "count", 1)));
                        this.activeGoal = ActiveGoal.mineType(requestId, filter, count);
                    }
                }
                case "mc_place_block" -> {
                    String itemFilter = getStr(args, "blockName", getStr(args, "itemName", "")).toLowerCase(Locale.ROOT);
                    int x = (int) Math.floor(getNum(args, "x", player.getX()));
                    int y = (int) Math.floor(getNum(args, "y", player.getY()));
                    int z = (int) Math.floor(getNum(args, "z", player.getZ()));
                    BlockPos pos = new BlockPos(x, y, z);
                    int slot = findInventorySlot(player.getInventory(), itemFilter, true);
                    if (slot < 0) {
                        sendActionResult(requestId, false, "No placeable block matching '" + itemFilter + "' in inventory.", null, "ITEM_NOT_FOUND");
                        return;
                    }
                    ItemStack stack = player.getInventory().getItem(slot);
                    if (stack.getItem() instanceof BlockItem blockItem) {
                        if (player instanceof GeminiBotPlayer bot) bot.lookAtPos(Vec3.atCenterOf(pos));
                        player.serverLevel().setBlock(pos, blockItem.getBlock().defaultBlockState(), 3);
                        stack.shrink(1);
                        player.swing(InteractionHand.MAIN_HAND, true);
                        sendActionResult(requestId, true, "Placed " + BuiltInRegistries.ITEM.getKey(blockItem) + " at (" + x + ", " + y + ", " + z + ").", null, null);
                    } else {
                        sendActionResult(requestId, false, "Selected item is not a block.", null, "NOT_A_BLOCK");
                    }
                }
                case "mc_attack", "mc_combat" -> {
                    String targetName = getStr(args, "targetName", getStr(args, "target", getStr(args, "name", ""))).toLowerCase(Locale.ROOT);
                    boolean anyHostile = targetName.isEmpty() || "hostile".equals(targetName) || "enemy".equals(targetName);
                    double radius = Math.max(2, Math.min(16, getNum(args, "radius", 10)));
                    List<LivingEntity> candidates = player.serverLevel().getEntitiesOfClass(
                            LivingEntity.class,
                            player.getBoundingBox().inflate(radius),
                            e -> e != player && e.isAlive()
                    );
                    candidates.sort(Comparator.comparingDouble(e -> e.distanceToSqr(player)));
                    LivingEntity target = null;
                    for (LivingEntity e : candidates) {
                        String id = BuiltInRegistries.ENTITY_TYPE.getKey(e.getType()).toString().toLowerCase(Locale.ROOT);
                        String nm = e.getName().getString().toLowerCase(Locale.ROOT);
                        if (anyHostile ? (e instanceof Enemy) : (id.contains(targetName) || nm.contains(targetName))) {
                            target = e;
                            break;
                        }
                    }
                    if (target == null) {
                        sendActionResult(requestId, false, "No matching target found within " + (int) radius + "m.", null, "NOT_FOUND");
                        return;
                    }
                    equipBestWeapon(player);
                    if (player instanceof GeminiBotPlayer bot) bot.lookAtPos(target.getEyePosition());
                    player.swing(InteractionHand.MAIN_HAND, true);
                    player.attack(target);
                    sendActionResult(requestId, true, "Attacked " + target.getName().getString() + " (hp=" + Math.round(target.getHealth()) + ").", null, null);
                }
                case "mc_eat" -> {
                    String ate = tryEatBestFood(player);
                    if (ate != null) {
                        sendActionResult(requestId, true, "Ate " + ate + " (food=" + player.getFoodData().getFoodLevel() + "/20).", null, null);
                    } else {
                        sendActionResult(requestId, false, "No edible food found in inventory.", null, "ITEM_NOT_FOUND");
                    }
                }
                case "mc_equip" -> {
                    String itemFilter = getStr(args, "itemName", getStr(args, "name", "")).toLowerCase(Locale.ROOT);
                    int slot = findInventorySlot(player.getInventory(), itemFilter, false);
                    if (slot < 0) {
                        sendActionResult(requestId, false, "Item '" + itemFilter + "' not found in inventory.", null, "ITEM_NOT_FOUND");
                        return;
                    }
                    swapToMainHand(player, slot);
                    sendActionResult(requestId, true, "Equipped " + BuiltInRegistries.ITEM.getKey(player.getMainHandItem().getItem()), null, null);
                }
                case "mc_equip_best_gear" -> {
                    int equipped = equipBestArmorAndWeapon(player);
                    sendActionResult(requestId, true, "Equipped best available gear (" + equipped + " item(s) updated).", null, null);
                }
                case "mc_drop", "mc_toss", "mc_drop_item" -> {
                    String itemFilter = getStr(args, "itemName", getStr(args, "name", "")).toLowerCase(Locale.ROOT);
                    int count = (int) Math.max(1, getNum(args, "count", 1));
                    int slot = findInventorySlot(player.getInventory(), itemFilter, false);
                    if (slot < 0) {
                        sendActionResult(requestId, false, "Item '" + itemFilter + "' not found in inventory.", null, "ITEM_NOT_FOUND");
                        return;
                    }
                    ItemStack stack = player.getInventory().getItem(slot);
                    ItemStack dropped = stack.split(Math.min(count, stack.getCount()));
                    player.drop(dropped, false, true);
                    sendActionResult(requestId, true, "Dropped " + dropped.getCount() + "x " + BuiltInRegistries.ITEM.getKey(dropped.getItem()), null, null);
                }
                case "mc_get_inventory" -> {
                    JsonObject state = serializePlayer(player);
                    sendActionResult(requestId, true, "Inventory contains " + state.getAsJsonArray("inventory").size() + " stack(s).", state, null);
                }
                case "mc_go_to_surface" -> {
                    ServerLevel level = player.serverLevel();
                    BlockPos cur = player.blockPosition();
                    int surfaceY = level.getHeight(net.minecraft.world.level.levelgen.Heightmap.Types.MOTION_BLOCKING, cur.getX(), cur.getZ());
                    this.activeGoal = ActiveGoal.goTo(requestId, new Vec3(cur.getX() + 0.5, surfaceY, cur.getZ() + 0.5), 2.5);
                }
                case "mc_sleep" -> {
                    BlockPos bedPos = findNearestBed(player.serverLevel(), player.blockPosition(), 16);
                    if (bedPos == null) {
                        sendActionResult(requestId, false, "No bed found within 16m.", null, "BLOCK_NOT_FOUND");
                        return;
                    }
                    player.startSleepInBed(bedPos);
                    sendActionResult(requestId, true, "Attempted to sleep in bed at (" + bedPos.getX() + ", " + bedPos.getY() + ", " + bedPos.getZ() + ").", null, null);
                }
                case "mc_set_mode" -> {
                    String mode = getStr(args, "mode", "");
                    boolean enabled = !args.has("enabled") || args.get("enabled").getAsBoolean();
                    switch (mode) {
                        case "auto_eat" -> this.modeAutoEat = enabled;
                        case "self_defense" -> this.modeSelfDefense = enabled;
                        case "guard" -> {
                            this.modeGuardCenter = enabled ? player.position() : null;
                            this.modeGuardRadius = Math.max(4.0, getNum(args, "guardRadius", 12.0));
                        }
                        case "follow" -> {
                            String tgt = getStr(args, "targetPlayer", getStr(args, "target", this.modeFollowTarget));
                            this.modeFollowTarget = enabled ? tgt : null;
                        }
                        default -> {
                            // accept other modes gracefully
                        }
                    }
                    sendActionResult(requestId, true, "Mode '" + mode + "' set to " + enabled + ".", null, null);
                }
                case "mc_activate_block", "mc_interact_block", "mc_right_click" -> {
                    if (!args.has("x") || !args.has("y") || !args.has("z")) {
                        sendActionResult(requestId, false, "Coordinates (x, y, z) are required for mc_activate_block.", null, "INVALID_ARGS");
                        return;
                    }
                    int bx = (int) Math.floor(getNum(args, "x", 0));
                    int by = (int) Math.floor(getNum(args, "y", 0));
                    int bz = (int) Math.floor(getNum(args, "z", 0));
                    BlockPos pos = new BlockPos(bx, by, bz);
                    ServerLevel level = player.serverLevel();
                    Vec3 center = Vec3.atCenterOf(pos);
                    double dist = player.position().distanceTo(center);
                    if (dist > 6.5) {
                        sendActionResult(requestId, false, "Block at (" + bx + ", " + by + ", " + bz + ") is too far (" + String.format(Locale.ROOT, "%.1f", dist) + "m > 6.5m). Move closer with mc_go_to first.", null, "OUT_OF_RANGE");
                        return;
                    }
                    BlockState before = level.getBlockState(pos);
                    if (before.isAir()) {
                        sendActionResult(requestId, false, "No block at (" + bx + ", " + by + ", " + bz + ") (air).", null, "BLOCK_NOT_FOUND");
                        return;
                    }
                    if (player instanceof GeminiBotPlayer bot) bot.lookAtPos(center);
                    Direction face = Direction.getNearest(
                            player.getX() - center.x,
                            player.getEyeY() - center.y,
                            player.getZ() - center.z
                    );
                    boolean sneak = args.has("sneak") && args.get("sneak").getAsBoolean();
                    boolean prevSneak = player.isShiftKeyDown();
                    if (sneak) player.setShiftKeyDown(true);
                    BlockHitResult hit = new BlockHitResult(center, face, pos, false);
                    InteractionResult res;
                    try {
                        res = player.gameMode.useItemOn(player, level, player.getMainHandItem(), InteractionHand.MAIN_HAND, hit);
                        if (!res.consumesAction() && !sneak) {
                            res = level.getBlockState(pos).useWithoutItem(level, player, hit);
                        }
                    } finally {
                        if (sneak) player.setShiftKeyDown(prevSneak);
                    }
                    player.swing(InteractionHand.MAIN_HAND, true);
                    boolean keepOpen = args.has("keepOpen") && args.get("keepOpen").getAsBoolean();
                    if (!keepOpen && player.containerMenu != player.inventoryMenu) {
                        player.closeContainer();
                    }
                    BlockState after = level.getBlockState(pos);
                    String blockId = BuiltInRegistries.BLOCK.getKey(after.getBlock()).toString();
                    StringBuilder stateNotes = new StringBuilder();
                    if (after.hasProperty(BlockStateProperties.OPEN)) {
                        stateNotes.append("open=").append(after.getValue(BlockStateProperties.OPEN));
                    }
                    if (after.hasProperty(BlockStateProperties.POWERED)) {
                        if (!stateNotes.isEmpty()) stateNotes.append(", ");
                        stateNotes.append("powered=").append(after.getValue(BlockStateProperties.POWERED));
                    }
                    if (after.hasProperty(BlockStateProperties.LIT)) {
                        if (!stateNotes.isEmpty()) stateNotes.append(", ");
                        stateNotes.append("lit=").append(after.getValue(BlockStateProperties.LIT));
                    }
                    JsonObject data = new JsonObject();
                    data.addProperty("block", blockId);
                    data.addProperty("result", res.name());
                    JsonObject posObj = new JsonObject();
                    posObj.addProperty("x", bx);
                    posObj.addProperty("y", by);
                    posObj.addProperty("z", bz);
                    data.add("pos", posObj);
                    if (!stateNotes.isEmpty()) {
                        data.addProperty("state", stateNotes.toString());
                    }
                    // If target block is a container, include its contents too
                    ContainerAccess container = resolveContainer(level, pos);
                    String extra = "";
                    if (container != null) {
                        JsonObject invSummary = readContainerSummary(container.handler);
                        data.add("container", invSummary);
                        extra = " | Container: " + invSummary.get("summary").getAsString();
                    }
                    String suffix = stateNotes.isEmpty() ? "" : " [" + stateNotes + "]";
                    sendActionResult(
                            requestId,
                            true,
                            "Right-clicked " + blockId + " at (" + bx + ", " + by + ", " + bz + ")" + suffix + " (" + res.name() + ")" + extra,
                            data,
                            null
                    );
                }
                case "mc_use_held_item" -> {
                    ServerLevel level = player.serverLevel();
                    ItemStack held = player.getMainHandItem();
                    InteractionResult res = player.gameMode.useItem(player, level, held, InteractionHand.MAIN_HAND);
                    player.swing(InteractionHand.MAIN_HAND, true);
                    String itemId = BuiltInRegistries.ITEM.getKey(held.getItem()).toString();
                    sendActionResult(requestId, true, "Used held item " + itemId + " (" + res.name() + ").", null, null);
                }
                case "mc_inspect_chest" -> {
                    ServerLevel level = player.serverLevel();
                    BlockPos pos;
                    if (args.has("x") && args.has("y") && args.has("z")) {
                        pos = new BlockPos(
                                (int) Math.floor(getNum(args, "x", 0)),
                                (int) Math.floor(getNum(args, "y", 0)),
                                (int) Math.floor(getNum(args, "z", 0))
                        );
                    } else {
                        pos = findNearestContainer(level, player.blockPosition(), 16);
                        if (pos == null) {
                            sendActionResult(requestId, false, "No chest or container found within 16m.", null, "BLOCK_NOT_FOUND");
                            return;
                        }
                    }
                    Vec3 center = Vec3.atCenterOf(pos);
                    double dist = player.position().distanceTo(center);
                    if (dist > 7.0) {
                        sendActionResult(requestId, false, "Container at (" + pos.getX() + ", " + pos.getY() + ", " + pos.getZ() + ") is too far (" + String.format(Locale.ROOT, "%.1f", dist) + "m > 7.0m). Move closer with mc_go_to first.", null, "OUT_OF_RANGE");
                        return;
                    }
                    ContainerAccess container = resolveContainer(level, pos);
                    if (container == null) {
                        String blockId = BuiltInRegistries.BLOCK.getKey(level.getBlockState(pos).getBlock()).toString();
                        sendActionResult(requestId, false, "Block " + blockId + " at (" + pos.getX() + ", " + pos.getY() + ", " + pos.getZ() + ") is not a readable container.", null, "NOT_A_CONTAINER");
                        return;
                    }
                    if (player instanceof GeminiBotPlayer bot) bot.lookAtPos(center);
                    player.swing(InteractionHand.MAIN_HAND, true);
                    if (container.vanillaContainer != null) container.vanillaContainer.startOpen(player);
                    JsonObject summary = readContainerSummary(container.handler);
                    if (container.vanillaContainer != null) container.vanillaContainer.stopOpen(player);

                    String blockId = BuiltInRegistries.BLOCK.getKey(level.getBlockState(pos).getBlock()).toString();
                    JsonObject data = new JsonObject();
                    data.addProperty("block", blockId);
                    JsonObject posObj = new JsonObject();
                    posObj.addProperty("x", pos.getX());
                    posObj.addProperty("y", pos.getY());
                    posObj.addProperty("z", pos.getZ());
                    data.add("pos", posObj);
                    data.addProperty("totalSlots", summary.get("totalSlots").getAsInt());
                    data.addProperty("usedSlots", summary.get("usedSlots").getAsInt());
                    data.add("items", summary.getAsJsonArray("items"));
                    sendActionResult(
                            requestId,
                            true,
                            "Inspected " + blockId + " at (" + pos.getX() + ", " + pos.getY() + ", " + pos.getZ() + "): " + summary.get("summary").getAsString(),
                            data,
                            null
                    );
                }
                case "mc_chest_transfer" -> {
                    String action = getStr(args, "action", "").toLowerCase(Locale.ROOT);
                    String itemFilter = getStr(args, "itemName", getStr(args, "name", "")).toLowerCase(Locale.ROOT).trim();
                    if (!"deposit".equals(action) && !"withdraw".equals(action)) {
                        sendActionResult(requestId, false, "action must be 'deposit' or 'withdraw'.", null, "INVALID_ARGS");
                        return;
                    }
                    if (itemFilter.isEmpty()) {
                        sendActionResult(requestId, false, "itemName is required.", null, "INVALID_ARGS");
                        return;
                    }
                    boolean matchAll = "all".equals(itemFilter) || "*".equals(itemFilter);
                    int maxCount = (int) Math.max(1, getNum(args, "count", matchAll ? 2304 : 64));

                    ServerLevel level = player.serverLevel();
                    BlockPos pos;
                    if (args.has("x") && args.has("y") && args.has("z")) {
                        pos = new BlockPos(
                                (int) Math.floor(getNum(args, "x", 0)),
                                (int) Math.floor(getNum(args, "y", 0)),
                                (int) Math.floor(getNum(args, "z", 0))
                        );
                    } else {
                        pos = findNearestContainer(level, player.blockPosition(), 16);
                        if (pos == null) {
                            sendActionResult(requestId, false, "No chest or container found within 16m.", null, "BLOCK_NOT_FOUND");
                            return;
                        }
                    }
                    Vec3 center = Vec3.atCenterOf(pos);
                    double dist = player.position().distanceTo(center);
                    if (dist > 7.0) {
                        sendActionResult(requestId, false, "Container at (" + pos.getX() + ", " + pos.getY() + ", " + pos.getZ() + ") is too far (" + String.format(Locale.ROOT, "%.1f", dist) + "m > 7.0m). Move closer with mc_go_to first.", null, "OUT_OF_RANGE");
                        return;
                    }
                    ContainerAccess container = resolveContainer(level, pos);
                    if (container == null) {
                        sendActionResult(requestId, false, "Target block at (" + pos.getX() + ", " + pos.getY() + ", " + pos.getZ() + ") is not a container.", null, "NOT_A_CONTAINER");
                        return;
                    }

                    if (player instanceof GeminiBotPlayer bot) bot.lookAtPos(center);
                    player.swing(InteractionHand.MAIN_HAND, true);
                    if (container.vanillaContainer != null) container.vanillaContainer.startOpen(player);

                    int moved = 0;
                    int remaining = maxCount;
                    Inventory inv = player.getInventory();
                    if ("deposit".equals(action)) {
                        for (int i = 0; i < inv.items.size() && remaining > 0; i++) {
                            ItemStack st = inv.items.get(i);
                            if (st.isEmpty()) continue;
                            if (!matchAll && !matchesItemFilter(st, itemFilter)) continue;
                            int take = Math.min(remaining, st.getCount());
                            ItemStack toInsert = st.copyWithCount(take);
                            ItemStack leftover = ItemHandlerHelper.insertItemStacked(container.handler, toInsert, false);
                            int inserted = take - leftover.getCount();
                            if (inserted > 0) {
                                st.shrink(inserted);
                                moved += inserted;
                                remaining -= inserted;
                            }
                        }
                    } else {
                        int slots = container.handler.getSlots();
                        for (int i = 0; i < slots && remaining > 0; i++) {
                            ItemStack st = container.handler.getStackInSlot(i);
                            if (st.isEmpty()) continue;
                            if (!matchAll && !matchesItemFilter(st, itemFilter)) continue;
                            int want = Math.min(remaining, st.getCount());
                            ItemStack extracted = container.handler.extractItem(i, want, false);
                            if (extracted.isEmpty()) continue;
                            int extractedCount = extracted.getCount();
                            ItemStack toAdd = extracted.copy();
                            inv.add(toAdd);
                            int kept = extractedCount - toAdd.getCount();
                            if (!toAdd.isEmpty()) {
                                // Inventory full: put remainder back so nothing is lost
                                ItemHandlerHelper.insertItemStacked(container.handler, toAdd, false);
                            }
                            if (kept > 0) {
                                moved += kept;
                                remaining -= kept;
                            }
                            if (!toAdd.isEmpty()) {
                                break;
                            }
                        }
                    }
                    if (container.blockEntity != null) container.blockEntity.setChanged();
                    if (container.vanillaContainer != null) container.vanillaContainer.stopOpen(player);

                    if (moved == 0) {
                        sendActionResult(
                                requestId,
                                false,
                                "Could not " + action + " '" + itemFilter + "' at (" + pos.getX() + ", " + pos.getY() + ", " + pos.getZ() + ") (item not found or target full).",
                                null,
                                "TRANSFER_NONE"
                        );
                        return;
                    }
                    JsonObject data = new JsonObject();
                    data.addProperty("action", action);
                    data.addProperty("itemName", itemFilter);
                    data.addProperty("moved", moved);
                    JsonObject posObj = new JsonObject();
                    posObj.addProperty("x", pos.getX());
                    posObj.addProperty("y", pos.getY());
                    posObj.addProperty("z", pos.getZ());
                    data.add("pos", posObj);
                    sendActionResult(
                            requestId,
                            true,
                            ("deposit".equals(action) ? "Deposited " : "Withdrew ") + moved + "x '" + itemFilter + "' " + ("deposit".equals(action) ? "into" : "from") + " container at (" + pos.getX() + ", " + pos.getY() + ", " + pos.getZ() + ").",
                            data,
                            null
                    );
                }
                case "mc_wake_up" -> {
                    if (player.isSleeping()) {
                        player.stopSleeping();
                        sendActionResult(requestId, true, "Woke up from bed.", null, null);
                    } else {
                        sendActionResult(requestId, true, "Bot is already awake.", null, null);
                    }
                }
                case "mc_mount" -> {
                    String targetFilter = getStr(args, "entityName", getStr(args, "name", "")).toLowerCase(Locale.ROOT);
                    double radius = Math.max(2, Math.min(16, getNum(args, "radius", 8)));
                    List<Entity> list = player.serverLevel().getEntitiesOfClass(
                            Entity.class,
                            player.getBoundingBox().inflate(radius),
                            e -> e != player && e.isAlive() && !e.isPassenger()
                    );
                    list.sort(Comparator.comparingDouble(e -> e.distanceToSqr(player)));
                    Entity target = null;
                    for (Entity e : list) {
                        String id = BuiltInRegistries.ENTITY_TYPE.getKey(e.getType()).toString().toLowerCase(Locale.ROOT);
                        String nm = e.getName().getString().toLowerCase(Locale.ROOT);
                        if (targetFilter.isEmpty() || id.contains(targetFilter) || nm.contains(targetFilter)) {
                            target = e;
                            break;
                        }
                    }
                    if (target == null) {
                        sendActionResult(requestId, false, "No mountable entity found within " + (int) radius + "m.", null, "NOT_FOUND");
                        return;
                    }
                    boolean mounted = player.startRiding(target, true);
                    sendActionResult(requestId, mounted, mounted ? "Mounted " + target.getName().getString() + "." : "Could not mount " + target.getName().getString() + ".", null, mounted ? null : "MOUNT_FAILED");
                }
                case "mc_dismount" -> {
                    if (player.isPassenger()) {
                        player.stopRiding();
                        sendActionResult(requestId, true, "Dismounted.", null, null);
                    } else {
                        sendActionResult(requestId, true, "Bot is not riding anything.", null, null);
                    }
                }
                case "mc_pickup_items" -> {
                    double radius = Math.max(2, Math.min(24, getNum(args, "radius", 12)));
                    List<ItemEntity> drops = player.serverLevel().getEntitiesOfClass(
                            ItemEntity.class,
                            player.getBoundingBox().inflate(radius),
                            e -> e.isAlive() && !e.getItem().isEmpty()
                    );
                    int pickedStacks = 0;
                    int pickedCount = 0;
                    for (ItemEntity itemEnt : drops) {
                        ItemStack stack = itemEnt.getItem();
                        int before = stack.getCount();
                        if (player.getInventory().add(stack)) {
                            pickedStacks++;
                            pickedCount += before;
                            itemEnt.discard();
                        } else if (stack.getCount() < before) {
                            pickedStacks++;
                            pickedCount += (before - stack.getCount());
                        }
                    }
                    sendActionResult(
                            requestId,
                            true,
                            pickedCount > 0 ? "Picked up " + pickedCount + " item(s) (" + pickedStacks + " stack(s)) within " + (int) radius + "m." : "No dropped items found within " + (int) radius + "m.",
                            null,
                            null
                    );
                }
                case "mc_give_item" -> {
                    String targetPlayerName = getStr(args, "playerName", getStr(args, "player", ""));
                    String itemFilter = getStr(args, "itemName", getStr(args, "name", "")).toLowerCase(Locale.ROOT);
                    int count = (int) Math.max(1, getNum(args, "count", 1));
                    ServerPlayer recipient = findPlayerFuzzy(server, targetPlayerName);
                    if (recipient == null) {
                        sendActionResult(requestId, false, "Player '" + targetPlayerName + "' not found online.", null, "PLAYER_NOT_FOUND");
                        return;
                    }
                    int slot = findInventorySlot(player.getInventory(), itemFilter, false);
                    if (slot < 0) {
                        sendActionResult(requestId, false, "Item '" + itemFilter + "' not found in inventory.", null, "ITEM_NOT_FOUND");
                        return;
                    }
                    double dist = player.position().distanceTo(recipient.position());
                    if (dist > 8.0) {
                        sendActionResult(requestId, false, "Player " + recipient.getName().getString() + " is too far (" + String.format(Locale.ROOT, "%.1f", dist) + "m > 8.0m). Move closer with mc_go_to_player first.", null, "OUT_OF_RANGE");
                        return;
                    }
                    if (player instanceof GeminiBotPlayer bot) bot.lookAtPos(recipient.getEyePosition());
                    ItemStack stack = player.getInventory().getItem(slot);
                    ItemStack toGive = stack.split(Math.min(count, stack.getCount()));
                    String givenId = BuiltInRegistries.ITEM.getKey(toGive.getItem()).toString();
                    int givenCount = toGive.getCount();
                    if (!recipient.getInventory().add(toGive)) {
                        player.drop(toGive, false, true);
                    }
                    player.swing(InteractionHand.MAIN_HAND, true);
                    sendActionResult(requestId, true, "Gave " + givenCount + "x " + givenId + " to " + recipient.getName().getString() + ".", null, null);
                }
                case "mc_farm_crops" -> {
                    int radius = (int) Math.max(3, Math.min(24, getNum(args, "radius", 10)));
                    boolean replant = !args.has("replant") || args.get("replant").getAsBoolean();
                    ServerLevel level = player.serverLevel();
                    BlockPos origin = player.blockPosition();
                    int harvested = 0;
                    int replanted = 0;
                    for (int dx = -radius; dx <= radius; dx++) {
                        for (int dz = -radius; dz <= radius; dz++) {
                            for (int dy = -2; dy <= 2; dy++) {
                                BlockPos bp = origin.offset(dx, dy, dz);
                                BlockState st = level.getBlockState(bp);
                                if (st.getBlock() instanceof CropBlock crop && crop.isMaxAge(st)) {
                                    List<ItemStack> drops = net.minecraft.world.level.block.Block.getDrops(st, level, bp, level.getBlockEntity(bp), player, player.getMainHandItem());
                                    level.destroyBlock(bp, false, player);
                                    harvested++;
                                    boolean seeded = false;
                                    for (ItemStack d : drops) {
                                        if (replant && !seeded && !d.isEmpty()) {
                                            // Consume one seed/crop drop to replant cleanly
                                            d.shrink(1);
                                            level.setBlock(bp, crop.getStateForAge(0), 3);
                                            replanted++;
                                            seeded = true;
                                        }
                                        if (!d.isEmpty()) {
                                            if (!player.getInventory().add(d)) {
                                                player.drop(d, false, true);
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    if (harvested > 0) player.swing(InteractionHand.MAIN_HAND, true);
                    sendActionResult(
                            requestId,
                            harvested > 0,
                            harvested > 0 ? "Harvested " + harvested + " mature crop(s)" + (replant ? " and replanted " + replanted + "." : ".") : "No mature crops found within " + radius + "m.",
                            null,
                            harvested > 0 ? null : "NOT_FOUND"
                    );
                }
                case "mc_breed_animals" -> {
                    String animalFilter = getStr(args, "animalName", getStr(args, "name", "")).toLowerCase(Locale.ROOT);
                    double radius = Math.max(4, Math.min(24, getNum(args, "radius", 12)));
                    List<Animal> animals = player.serverLevel().getEntitiesOfClass(
                            Animal.class,
                            player.getBoundingBox().inflate(radius),
                            a -> a.isAlive() && !a.isBaby() && a.canFallInLove()
                    );
                    int fed = 0;
                    for (Animal animal : animals) {
                        String id = BuiltInRegistries.ENTITY_TYPE.getKey(animal.getType()).toString().toLowerCase(Locale.ROOT);
                        String nm = animal.getName().getString().toLowerCase(Locale.ROOT);
                        if (!animalFilter.isEmpty() && !id.contains(animalFilter) && !nm.contains(animalFilter)) continue;
                        int foodSlot = -1;
                        Inventory inv = player.getInventory();
                        for (int i = 0; i < inv.items.size(); i++) {
                            ItemStack st = inv.items.get(i);
                            if (!st.isEmpty() && animal.isFood(st)) {
                                foodSlot = i;
                                break;
                            }
                        }
                        if (foodSlot >= 0) {
                            swapToMainHand(player, foodSlot);
                            if (player instanceof GeminiBotPlayer bot) bot.lookAtPos(animal.getEyePosition());
                            InteractionResult res = player.interactOn(animal, InteractionHand.MAIN_HAND);
                            if (res.consumesAction()) {
                                player.swing(InteractionHand.MAIN_HAND, true);
                                fed++;
                            }
                        }
                    }
                    sendActionResult(
                            requestId,
                            fed > 0,
                            fed > 0 ? "Fed " + fed + " animal(s) for breeding." : "No breedable matching animals with available food found within " + (int) radius + "m.",
                            null,
                            fed > 0 ? null : "BREED_NONE"
                    );
                }
                case "mc_list_craftable" -> {
                    ServerLevel level = player.serverLevel();
                    boolean hasTable = findNearestMatchingBlock(level, player.blockPosition(), "crafting_table", 6) != null;
                    JsonArray craftable = new JsonArray();
                    int limit = 40;
                    for (RecipeHolder<CraftingRecipe> holder : level.getRecipeManager().getAllRecipesFor(RecipeType.CRAFTING)) {
                        CraftingRecipe recipe = holder.value();
                        if (!hasTable && !recipe.canCraftInDimensions(2, 2)) continue;
                        ItemStack out = recipe.getResultItem(level.registryAccess());
                        if (out.isEmpty()) continue;
                        if (canSatisfyIngredients(player.getInventory(), recipe.getIngredients())) {
                            JsonObject row = new JsonObject();
                            row.addProperty("item", BuiltInRegistries.ITEM.getKey(out.getItem()).toString());
                            row.addProperty("count", out.getCount());
                            row.addProperty("recipe", holder.id().toString());
                            craftable.add(row);
                            if (craftable.size() >= limit) break;
                        }
                    }
                    JsonObject data = new JsonObject();
                    data.addProperty("nearCraftingTable", hasTable);
                    data.add("craftable", craftable);
                    sendActionResult(requestId, true, "Found " + craftable.size() + " craftable recipe(s) (nearCraftingTable=" + hasTable + ").", data, null);
                }
                case "mc_craft" -> {
                    String itemFilter = getStr(args, "itemName", getStr(args, "name", "")).toLowerCase(Locale.ROOT).trim();
                    int times = (int) Math.max(1, Math.min(64, getNum(args, "count", 1)));
                    if (itemFilter.isEmpty()) {
                        sendActionResult(requestId, false, "itemName is required.", null, "INVALID_ARGS");
                        return;
                    }
                    ServerLevel level = player.serverLevel();
                    boolean hasTable = findNearestMatchingBlock(level, player.blockPosition(), "crafting_table", 6) != null;
                    RecipeHolder<CraftingRecipe> matched = null;
                    boolean needsTable = false;
                    for (RecipeHolder<CraftingRecipe> holder : level.getRecipeManager().getAllRecipesFor(RecipeType.CRAFTING)) {
                        CraftingRecipe recipe = holder.value();
                        ItemStack out = recipe.getResultItem(level.registryAccess());
                        if (out.isEmpty()) continue;
                        if (!matchesItemFilter(out, itemFilter)) continue;
                        if (!recipe.canCraftInDimensions(2, 2) && !hasTable) {
                            needsTable = true;
                            continue;
                        }
                        if (canSatisfyIngredients(player.getInventory(), recipe.getIngredients())) {
                            matched = holder;
                            break;
                        }
                    }
                    if (matched == null) {
                        String msg = needsTable
                                ? "Recipe for '" + itemFilter + "' requires a crafting_table within 6m."
                                : "Cannot craft '" + itemFilter + "' (no matching recipe or missing ingredients in inventory).";
                        sendActionResult(requestId, false, msg, null, "CRAFT_FAILED");
                        return;
                    }
                    CraftingRecipe recipe = matched.value();
                    int craftedBatches = 0;
                    int totalOutput = 0;
                    ItemStack sampleOut = recipe.getResultItem(level.registryAccess());
                    String outId = BuiltInRegistries.ITEM.getKey(sampleOut.getItem()).toString();
                    for (int t = 0; t < times; t++) {
                        if (!consumeIngredients(player.getInventory(), recipe.getIngredients())) break;
                        ItemStack produced = sampleOut.copy();
                        totalOutput += produced.getCount();
                        if (!player.getInventory().add(produced)) {
                            player.drop(produced, false, true);
                        }
                        craftedBatches++;
                    }
                    player.swing(InteractionHand.MAIN_HAND, true);
                    sendActionResult(requestId, craftedBatches > 0, "Crafted " + totalOutput + "x " + outId + " (" + craftedBatches + " batch(es), recipe=" + matched.id() + ").", null, craftedBatches > 0 ? null : "CRAFT_FAILED");
                }
                case "mc_get_block_nbt" -> {
                    if (!args.has("x") || !args.has("y") || !args.has("z")) {
                        sendActionResult(requestId, false, "Coordinates (x, y, z) are required.", null, "INVALID_ARGS");
                        return;
                    }
                    int bx = (int) Math.floor(getNum(args, "x", 0));
                    int by = (int) Math.floor(getNum(args, "y", 0));
                    int bz = (int) Math.floor(getNum(args, "z", 0));
                    BlockPos pos = new BlockPos(bx, by, bz);
                    ServerLevel level = player.serverLevel();
                    BlockState state = level.getBlockState(pos);
                    String blockId = BuiltInRegistries.BLOCK.getKey(state.getBlock()).toString();
                    JsonObject data = new JsonObject();
                    data.addProperty("block", blockId);
                    JsonObject props = new JsonObject();
                    for (var entry : state.getValues().entrySet()) {
                        props.addProperty(entry.getKey().getName(), String.valueOf(entry.getValue()));
                    }
                    data.add("properties", props);
                    BlockEntity be = level.getBlockEntity(pos);
                    if (be != null) {
                        CompoundTag tag = be.saveWithFullMetadata(level.registryAccess());
                        String snbt = tag.toString();
                        if (snbt.length() > 4000) snbt = snbt.substring(0, 4000) + "...(truncated)";
                        data.addProperty("nbt", snbt);
                    }
                    JsonObject caps = inspectCapabilities(level, pos);
                    data.add("capabilities", caps);
                    sendActionResult(requestId, true, "Inspected block " + blockId + " at (" + bx + ", " + by + ", " + bz + ") " + caps.get("summary").getAsString(), data, null);
                }
                case "mc_mod_action" -> {
                    String action = getStr(args, "action", "").toLowerCase(Locale.ROOT).trim();
                    JsonObject params = args.has("params") && args.get("params").isJsonObject() ? args.getAsJsonObject("params") : new JsonObject();
                    ServerLevel level = player.serverLevel();
                    switch (action) {
                        case "interact_entity", "right_click_entity" -> {
                            String filter = getStr(params, "entityName", getStr(params, "name", "")).toLowerCase(Locale.ROOT);
                            double radius = Math.max(2, Math.min(12, getNum(params, "radius", 6)));
                            boolean sneak = params.has("sneak") && params.get("sneak").getAsBoolean();
                            List<Entity> candidates = level.getEntitiesOfClass(
                                    Entity.class,
                                    player.getBoundingBox().inflate(radius),
                                    e -> e != player && e.isAlive()
                            );
                            candidates.sort(Comparator.comparingDouble(e -> e.distanceToSqr(player)));
                            Entity target = null;
                            for (Entity e : candidates) {
                                String id = BuiltInRegistries.ENTITY_TYPE.getKey(e.getType()).toString().toLowerCase(Locale.ROOT);
                                String nm = e.getName().getString().toLowerCase(Locale.ROOT);
                                if (filter.isEmpty() || id.contains(filter) || nm.contains(filter)) {
                                    target = e;
                                    break;
                                }
                            }
                            if (target == null) {
                                sendActionResult(requestId, false, "No entity matching '" + filter + "' found within " + (int) radius + "m.", null, "NOT_FOUND");
                                return;
                            }
                            if (player instanceof GeminiBotPlayer bot) bot.lookAtPos(target.getEyePosition());
                            boolean prevSneak = player.isShiftKeyDown();
                            if (sneak) player.setShiftKeyDown(true);
                            InteractionResult res;
                            try {
                                res = player.interactOn(target, InteractionHand.MAIN_HAND);
                            } finally {
                                if (sneak) player.setShiftKeyDown(prevSneak);
                            }
                            player.swing(InteractionHand.MAIN_HAND, true);
                            if (player.containerMenu != player.inventoryMenu) player.closeContainer();
                            String tid = BuiltInRegistries.ENTITY_TYPE.getKey(target.getType()).toString();
                            sendActionResult(requestId, true, "Interacted with entity " + target.getName().getString() + " (" + tid + ", sneak=" + sneak + ") -> " + res.name(), null, null);
                        }
                        case "sneak_right_click_block" -> {
                            if (!params.has("x") || !params.has("y") || !params.has("z")) {
                                sendActionResult(requestId, false, "params.x, params.y, params.z are required.", null, "INVALID_ARGS");
                                return;
                            }
                            BlockPos pos = new BlockPos((int) Math.floor(getNum(params, "x", 0)), (int) Math.floor(getNum(params, "y", 0)), (int) Math.floor(getNum(params, "z", 0)));
                            Vec3 center = Vec3.atCenterOf(pos);
                            if (player.position().distanceTo(center) > 6.5) {
                                sendActionResult(requestId, false, "Block at (" + pos.getX() + ", " + pos.getY() + ", " + pos.getZ() + ") is too far (> 6.5m).", null, "OUT_OF_RANGE");
                                return;
                            }
                            if (player instanceof GeminiBotPlayer bot) bot.lookAtPos(center);
                            Direction face = Direction.getNearest(player.getX() - center.x, player.getEyeY() - center.y, player.getZ() - center.z);
                            BlockHitResult hit = new BlockHitResult(center, face, pos, false);
                            boolean prevSneak = player.isShiftKeyDown();
                            player.setShiftKeyDown(true);
                            InteractionResult res;
                            try {
                                res = player.gameMode.useItemOn(player, level, player.getMainHandItem(), InteractionHand.MAIN_HAND, hit);
                            } finally {
                                player.setShiftKeyDown(prevSneak);
                            }
                            player.swing(InteractionHand.MAIN_HAND, true);
                            if (player.containerMenu != player.inventoryMenu) player.closeContainer();
                            String blockId = BuiltInRegistries.BLOCK.getKey(level.getBlockState(pos).getBlock()).toString();
                            sendActionResult(requestId, true, "Sneak-right-clicked " + blockId + " at (" + pos.getX() + ", " + pos.getY() + ", " + pos.getZ() + ") -> " + res.name(), null, null);
                        }
                        case "inspect_capabilities" -> {
                            if (!params.has("x") || !params.has("y") || !params.has("z")) {
                                sendActionResult(requestId, false, "params.x, params.y, params.z are required.", null, "INVALID_ARGS");
                                return;
                            }
                            BlockPos pos = new BlockPos((int) Math.floor(getNum(params, "x", 0)), (int) Math.floor(getNum(params, "y", 0)), (int) Math.floor(getNum(params, "z", 0)));
                            JsonObject caps = inspectCapabilities(level, pos);
                            sendActionResult(requestId, true, "Capabilities at (" + pos.getX() + ", " + pos.getY() + ", " + pos.getZ() + "): " + caps.get("summary").getAsString(), caps, null);
                        }
                        case "open_menu" -> {
                            boolean sneak = params.has("sneak") && params.get("sneak").getAsBoolean();
                            boolean prevSneak = player.isShiftKeyDown();
                            if (sneak) player.setShiftKeyDown(true);
                            try {
                                if (params.has("x") && params.has("y") && params.has("z")) {
                                    BlockPos pos = new BlockPos((int) Math.floor(getNum(params, "x", 0)), (int) Math.floor(getNum(params, "y", 0)), (int) Math.floor(getNum(params, "z", 0)));
                                    Vec3 center = Vec3.atCenterOf(pos);
                                    if (player.position().distanceTo(center) > 6.5) {
                                        sendActionResult(requestId, false, "Block at (" + pos.getX() + ", " + pos.getY() + ", " + pos.getZ() + ") is too far (> 6.5m).", null, "OUT_OF_RANGE");
                                        return;
                                    }
                                    if (player instanceof GeminiBotPlayer bot) bot.lookAtPos(center);
                                    Direction face = Direction.getNearest(player.getX() - center.x, player.getEyeY() - center.y, player.getZ() - center.z);
                                    BlockHitResult hit = new BlockHitResult(center, face, pos, false);
                                    InteractionResult res = player.gameMode.useItemOn(player, level, player.getMainHandItem(), InteractionHand.MAIN_HAND, hit);
                                    if (!res.consumesAction() && !sneak) {
                                        level.getBlockState(pos).useWithoutItem(level, player, hit);
                                    }
                                } else {
                                    String filter = getStr(params, "entityName", getStr(params, "name", "")).toLowerCase(Locale.ROOT);
                                    double radius = Math.max(2, Math.min(12, getNum(params, "radius", 6)));
                                    List<Entity> candidates = level.getEntitiesOfClass(Entity.class, player.getBoundingBox().inflate(radius), e -> e != player && e.isAlive());
                                    candidates.sort(Comparator.comparingDouble(e -> e.distanceToSqr(player)));
                                    Entity target = null;
                                    for (Entity e : candidates) {
                                        String id = BuiltInRegistries.ENTITY_TYPE.getKey(e.getType()).toString().toLowerCase(Locale.ROOT);
                                        String nm = e.getName().getString().toLowerCase(Locale.ROOT);
                                        if (filter.isEmpty() || id.contains(filter) || nm.contains(filter)) {
                                            target = e;
                                            break;
                                        }
                                    }
                                    if (target == null) {
                                        sendActionResult(requestId, false, "No target block (x,y,z) or matching entity found for open_menu.", null, "NOT_FOUND");
                                        return;
                                    }
                                    if (player instanceof GeminiBotPlayer bot) bot.lookAtPos(target.getEyePosition());
                                    player.interactOn(target, InteractionHand.MAIN_HAND);
                                }
                            } finally {
                                if (sneak) player.setShiftKeyDown(prevSneak);
                            }
                            player.swing(InteractionHand.MAIN_HAND, true);
                            if (player.containerMenu == player.inventoryMenu) {
                                sendActionResult(requestId, false, "Interaction completed, but no container menu was opened.", null, "NO_MENU_OPENED");
                                return;
                            }
                            JsonObject menuData = serializeMenu(player, player.containerMenu);
                            sendActionResult(requestId, true, "Opened menu: " + menuData.get("summary").getAsString(), menuData, null);
                        }
                        case "inspect_menu" -> {
                            if (player.containerMenu == player.inventoryMenu) {
                                JsonObject empty = new JsonObject();
                                empty.addProperty("open", false);
                                sendActionResult(requestId, true, "No container menu is currently open.", empty, null);
                                return;
                            }
                            JsonObject menuData = serializeMenu(player, player.containerMenu);
                            sendActionResult(requestId, true, "Open menu: " + menuData.get("summary").getAsString(), menuData, null);
                        }
                        case "click_menu" -> {
                            if (player.containerMenu == player.inventoryMenu) {
                                sendActionResult(requestId, false, "No container menu is open. Call mc_mod_action(action='open_menu', ...) first.", null, "NO_MENU_OPEN");
                                return;
                            }
                            AbstractContainerMenu menu = player.containerMenu;
                            if (!params.has("slot")) {
                                sendActionResult(requestId, false, "params.slot (slot index) is required.", null, "INVALID_ARGS");
                                return;
                            }
                            int slotIdx = (int) getNum(params, "slot", -1);
                            int button = (int) getNum(params, "button", 0);
                            String typeStr = getStr(params, "clickType", "pickup").toLowerCase(Locale.ROOT);
                            ClickType clickType = switch (typeStr) {
                                case "quick_move", "shift", "shift_click" -> ClickType.QUICK_MOVE;
                                case "swap" -> ClickType.SWAP;
                                case "throw", "drop" -> ClickType.THROW;
                                case "pickup_all" -> ClickType.PICKUP_ALL;
                                default -> ClickType.PICKUP;
                            };
                            if (slotIdx != -999 && (slotIdx < 0 || slotIdx >= menu.slots.size())) {
                                sendActionResult(requestId, false, "Slot index " + slotIdx + " out of bounds (0.." + (menu.slots.size() - 1) + ").", null, "INVALID_SLOT");
                                return;
                            }
                            menu.clicked(slotIdx, button, clickType, player);
                            menu.broadcastChanges();
                            JsonObject menuData = serializeMenu(player, menu);
                            sendActionResult(requestId, true, "Clicked slot " + slotIdx + " (" + clickType.name() + ", btn=" + button + ") -> " + menuData.get("summary").getAsString(), menuData, null);
                        }
                        case "close_menu" -> {
                            if (player.containerMenu != player.inventoryMenu) {
                                player.closeContainer();
                                sendActionResult(requestId, true, "Closed active container menu.", null, null);
                            } else {
                                sendActionResult(requestId, true, "No container menu was open.", null, null);
                            }
                        }
                        case "search_recipes" -> {
                            String query = getStr(params, "query", getStr(params, "itemName", "")).toLowerCase(Locale.ROOT).trim();
                            String typeFilter = getStr(params, "recipeType", "").toLowerCase(Locale.ROOT).trim();
                            int limit = (int) Math.max(1, Math.min(50, getNum(params, "limit", 20)));
                            JsonArray matches = new JsonArray();
                            for (RecipeHolder<?> holder : level.getRecipeManager().getRecipes()) {
                                Recipe<?> recipe = holder.value();
                                ResourceLocation typeKey = BuiltInRegistries.RECIPE_TYPE.getKey(recipe.getType());
                                String typeId = typeKey != null ? typeKey.toString() : recipe.getType().toString();
                                if (!typeFilter.isEmpty() && !typeId.toLowerCase(Locale.ROOT).contains(typeFilter)) continue;

                                ItemStack out = recipe.getResultItem(level.registryAccess());
                                String outId = out.isEmpty() ? "" : BuiltInRegistries.ITEM.getKey(out.getItem()).toString();
                                String outName = out.isEmpty() ? "" : out.getHoverName().getString();
                                String recId = holder.id().toString();

                                if (!query.isEmpty()
                                        && !recId.toLowerCase(Locale.ROOT).contains(query)
                                        && !outId.toLowerCase(Locale.ROOT).contains(query)
                                        && !outName.toLowerCase(Locale.ROOT).contains(query)
                                        && !typeId.toLowerCase(Locale.ROOT).contains(query)) {
                                    continue;
                                }
                                JsonObject row = new JsonObject();
                                row.addProperty("id", recId);
                                row.addProperty("type", typeId);
                                if (!out.isEmpty()) {
                                    row.addProperty("outputItem", outId);
                                    row.addProperty("outputName", outName);
                                    row.addProperty("outputCount", out.getCount());
                                }
                                JsonArray ings = new JsonArray();
                                for (Ingredient ing : recipe.getIngredients()) {
                                    if (ing.isEmpty()) continue;
                                    ItemStack[] items = ing.getItems();
                                    if (items.length > 0) {
                                        String first = BuiltInRegistries.ITEM.getKey(items[0].getItem()).toString();
                                        ings.add(items.length > 1 ? first + " (+" + (items.length - 1) + " alt)" : first);
                                    }
                                }
                                row.add("ingredients", ings);
                                matches.add(row);
                                if (matches.size() >= limit) break;
                            }
                            JsonObject data = new JsonObject();
                            data.addProperty("query", query);
                            data.addProperty("recipeType", typeFilter);
                            data.add("recipes", matches);
                            sendActionResult(requestId, true, "Found " + matches.size() + " recipe(s) across all loaded vanilla & mod RecipeTypes.", data, null);
                        }
                        case "find_by_tag" -> {
                            String tagFilter = getStr(params, "tag", "").toLowerCase(Locale.ROOT).trim().replace("#", "");
                            if (tagFilter.isEmpty()) {
                                sendActionResult(requestId, false, "params.tag is required (e.g. 'c:ores', 'minecraft:logs', 'c:chests', 'crops').", null, "INVALID_ARGS");
                                return;
                            }
                            int radius = (int) Math.max(2, Math.min(32, getNum(params, "radius", 16)));
                            int maxCount = (int) Math.max(1, Math.min(30, getNum(params, "count", 10)));
                            BlockPos origin = player.blockPosition();
                            List<BlockPos> found = new ArrayList<>();
                            int dyRange = Math.min(radius, 12);
                            for (int r = 1; r <= radius && found.size() < maxCount * 2; r++) {
                                for (int dx = -r; dx <= r; dx++) {
                                    for (int dz = -r; dz <= r; dz++) {
                                        if (Math.abs(dx) != r && Math.abs(dz) != r) continue;
                                        for (int dy = -dyRange; dy <= dyRange; dy++) {
                                            BlockPos bp = origin.offset(dx, dy, dz);
                                            BlockState st = level.getBlockState(bp);
                                            if (st.isAir()) continue;
                                            boolean matchedTag = st.getTags().anyMatch(tk -> tk.location().toString().toLowerCase(Locale.ROOT).contains(tagFilter));
                                            if (matchedTag) {
                                                found.add(bp.immutable());
                                            }
                                        }
                                    }
                                }
                            }
                            found.sort(Comparator.comparingDouble(bp -> bp.distSqr(origin)));
                            JsonArray arr = new JsonArray();
                            int shown = Math.min(found.size(), maxCount);
                            for (int i = 0; i < shown; i++) {
                                BlockPos bp = found.get(i);
                                BlockState st = level.getBlockState(bp);
                                JsonObject b = new JsonObject();
                                b.addProperty("block", BuiltInRegistries.BLOCK.getKey(st.getBlock()).toString());
                                b.addProperty("x", bp.getX());
                                b.addProperty("y", bp.getY());
                                b.addProperty("z", bp.getZ());
                                b.addProperty("distance", Math.round(Math.sqrt(bp.distSqr(origin)) * 10.0) / 10.0);
                                arr.add(b);
                            }
                            JsonObject data = new JsonObject();
                            data.addProperty("tag", tagFilter);
                            data.add("blocks", arr);
                            sendActionResult(requestId, true, "Found " + arr.size() + " block(s) matching tag '" + tagFilter + "' within " + radius + "m.", data, null);
                        }
                        default -> {
                            ModpackAdapters.AdapterResult adapterRes = ModpackAdapters.dispatchModAction(server, player, action, params);
                            if (adapterRes != null) {
                                sendActionResult(requestId, adapterRes.ok(), adapterRes.message(), adapterRes.data(), adapterRes.errorCode());
                            } else {
                                sendActionResult(
                                        requestId,
                                        false,
                                        "Unknown mc_mod_action '" + action + "'. Call mc_mod_action(action='mod_summary') to list all available universal & modpack actions.",
                                        null,
                                        "UNKNOWN_MOD_ACTION"
                                );
                            }
                        }
                    }
                }
                case "mc_interact_entity" -> {
                    String filter = getStr(args, "entityName", getStr(args, "name", "")).toLowerCase(Locale.ROOT);
                    boolean sneak = args.has("sneak") && args.get("sneak").getAsBoolean();
                    List<Entity> ents = player.serverLevel().getEntities(player, player.getBoundingBox().inflate(12), e -> e != player && e.isAlive());
                    ents.sort(Comparator.comparingDouble(e -> e.distanceToSqr(player)));
                    Entity target = null;
                    for (Entity e : ents) {
                        String id = BuiltInRegistries.ENTITY_TYPE.getKey(e.getType()).toString().toLowerCase(Locale.ROOT);
                        if (filter.isEmpty() || id.contains(filter) || e.getName().getString().toLowerCase(Locale.ROOT).contains(filter)) {
                            target = e;
                            break;
                        }
                    }
                    if (target == null) {
                        sendActionResult(requestId, false, "No entity matching '" + filter + "' found within 12m.", null, "NOT_FOUND");
                        return;
                    }
                    if (player instanceof GeminiBotPlayer bot) bot.lookAtPos(target.getEyePosition());
                    boolean prevSneak = player.isShiftKeyDown();
                    if (sneak) player.setShiftKeyDown(true);
                    InteractionResult res;
                    try {
                        res = player.interactOn(target, InteractionHand.MAIN_HAND);
                    } finally {
                        if (sneak) player.setShiftKeyDown(prevSneak);
                    }
                    player.swing(InteractionHand.MAIN_HAND, true);
                    if (player.containerMenu != player.inventoryMenu) player.closeContainer();
                    sendActionResult(requestId, true, "Interacted with " + target.getName().getString() + " -> " + res.name(), ModpackAdapters.inspectEntity(target), null);
                }
                case "mc_inspect_entity" -> {
                    ModpackAdapters.AdapterResult res = ModpackAdapters.actionInspectEntity(player, args);
                    sendActionResult(requestId, res.ok(), res.message(), res.data(), res.errorCode());
                }
                case "mc_trade_villager" -> {
                    Integer tradeIndex = args.has("tradeIndex") && !args.get("tradeIndex").isJsonNull() ? (int) getNum(args, "tradeIndex", 0) : null;
                    int count = (int) Math.max(1, Math.min(16, getNum(args, "count", 1)));
                    ModpackAdapters.AdapterResult res = ModpackAdapters.tradeNearestMerchant(player, tradeIndex, count);
                    sendActionResult(requestId, res.ok(), res.message(), res.data(), res.errorCode());
                }
                case "mc_smelt" -> {
                    String inputName = getStr(args, "inputName", "");
                    String fuelName = getStr(args, "fuelName", "coal");
                    int count = (int) Math.max(1, getNum(args, "count", 1));
                    ServerLevel level = player.serverLevel();
                    BlockPos furnace = findNearestMatchingBlock(level, player.blockPosition(), "furnace", 16);
                    if (furnace == null) furnace = findNearestMatchingBlock(level, player.blockPosition(), "smoker", 16);
                    if (furnace == null) furnace = findNearestMatchingBlock(level, player.blockPosition(), "stove", 16);
                    if (furnace == null) {
                        sendActionResult(requestId, false, "No furnace/smoker/blast_furnace/stove found within 16m.", null, "BLOCK_NOT_FOUND");
                        return;
                    }
                    ModpackAdapters.AdapterResult rIn = ModpackAdapters.transferWithBlockHandler(player, furnace, "deposit", inputName, count);
                    ModpackAdapters.transferWithBlockHandler(player, furnace, "deposit", fuelName, Math.max(1, (count + 3) / 4));
                    sendActionResult(requestId, rIn.ok(), rIn.message(), rIn.data(), rIn.errorCode());
                }
                case "mc_store_shared" -> {
                    int radius = (int) Math.max(4, Math.min(32, getNum(args, "radius", 24)));
                    BlockPos chest = findNearestContainer(player.serverLevel(), player.blockPosition(), radius);
                    if (chest == null) {
                        sendActionResult(requestId, false, "No chest/barrel/container found within " + radius + "m.", null, "BLOCK_NOT_FOUND");
                        return;
                    }
                    ModpackAdapters.AdapterResult res = ModpackAdapters.transferWithBlockHandler(player, chest, "deposit", "", 64);
                    sendActionResult(requestId, res.ok(), res.message(), res.data(), res.errorCode());
                }
                case "mc_go_to_entity" -> {
                    String entFilter = getStr(args, "entityName", "").toLowerCase(Locale.ROOT);
                    double range = Math.max(1.5, getNum(args, "range", 2.5));
                    List<Entity> ents = player.serverLevel().getEntities(player, player.getBoundingBox().inflate(32), e -> e != player && e.isAlive());
                    ents.sort(Comparator.comparingDouble(e -> e.distanceToSqr(player)));
                    Entity target = null;
                    for (Entity e : ents) {
                        String id = BuiltInRegistries.ENTITY_TYPE.getKey(e.getType()).toString().toLowerCase(Locale.ROOT);
                        if (entFilter.isEmpty() || id.contains(entFilter) || e.getName().getString().toLowerCase(Locale.ROOT).contains(entFilter)) {
                            target = e;
                            break;
                        }
                    }
                    if (target == null) {
                        sendActionResult(requestId, false, "No entity matching '" + entFilter + "' found within 32m.", null, "NOT_FOUND");
                        return;
                    }
                    this.activeGoal = ActiveGoal.goTo(requestId, target.position(), range);
                }
                case "mc_flee" -> {
                    double dist = Math.max(5, Math.min(32, getNum(args, "distance", 14)));
                    LivingEntity threat = findNearestHostile(player.serverLevel(), player.position(), 24);
                    Vec3 away;
                    if (threat != null) {
                        Vec3 diff = player.position().subtract(threat.position());
                        double len = Math.max(0.1, Math.hypot(diff.x, diff.z));
                        away = new Vec3(player.getX() + (diff.x / len) * dist, player.getY(), player.getZ() + (diff.z / len) * dist);
                    } else {
                        away = new Vec3(player.getX() + dist, player.getY(), player.getZ());
                    }
                    this.activeGoal = ActiveGoal.goTo(requestId, away, 2.5);
                }
                case "mc_wander" -> {
                    double radius = Math.max(3, Math.min(32, getNum(args, "radius", 12)));
                    double angle = Math.random() * Math.PI * 2.0;
                    double r = 3.0 + Math.random() * Math.max(1.0, radius - 3.0);
                    int tx = (int) Math.round(player.getX() + Math.cos(angle) * r);
                    int tz = (int) Math.round(player.getZ() + Math.sin(angle) * r);
                    int ty = player.serverLevel().getHeight(net.minecraft.world.level.levelgen.Heightmap.Types.MOTION_BLOCKING, tx, tz);
                    this.activeGoal = ActiveGoal.goTo(requestId, new Vec3(tx + 0.5, ty, tz + 0.5), 2.5);
                }
                case "mc_control" -> {
                    String act = getStr(args, "action", "jump");
                    switch (act) {
                        case "jump" -> { if (player.onGround()) player.jumpFromGround(); }
                        case "sneak" -> player.setShiftKeyDown(!player.isShiftKeyDown());
                        case "sprint" -> player.setSprinting(true);
                        case "swing_arm" -> player.swing(InteractionHand.MAIN_HAND, true);
                        default -> {
                            Vec3 look = player.getLookAngle();
                            double mult = "back".equals(act) ? -0.45 : 0.45;
                            player.setDeltaMovement(look.x * mult, player.getDeltaMovement().y, look.z * mult);
                        }
                    }
                    sendActionResult(requestId, true, "Performed control action: " + act, null, null);
                }
                case "mc_dig_area" -> {
                    int x1 = (int) Math.floor(getNum(args, "x1", 0)), y1 = (int) Math.floor(getNum(args, "y1", 0)), z1 = (int) Math.floor(getNum(args, "z1", 0));
                    int x2 = (int) Math.floor(getNum(args, "x2", 0)), y2 = (int) Math.floor(getNum(args, "y2", 0)), z2 = (int) Math.floor(getNum(args, "z2", 0));
                    int minX = Math.min(x1, x2), maxX = Math.max(x1, x2);
                    int minY = Math.min(y1, y2), maxY = Math.max(y1, y2);
                    int minZ = Math.min(z1, z2), maxZ = Math.max(z1, z2);
                    int broken = 0;
                    outer:
                    for (int y = maxY; y >= minY; y--) {
                        for (int x = minX; x <= maxX; x++) {
                            for (int z = minZ; z <= maxZ; z++) {
                                BlockPos bp = new BlockPos(x, y, z);
                                BlockState st = player.serverLevel().getBlockState(bp);
                                if (st.isAir() || st.getDestroySpeed(player.serverLevel(), bp) < 0) continue;
                                equipBestToolFor(player, st);
                                if (player.gameMode.destroyBlock(bp)) broken++;
                                if (broken >= 256) break outer;
                            }
                        }
                    }
                    sendActionResult(requestId, true, "Excavated " + broken + " block(s) in bounding box.", null, null);
                }
                case "mc_strip_mine" -> {
                    String dirStr = getStr(args, "direction", "north").toLowerCase(Locale.ROOT);
                    int length = (int) Math.max(1, Math.min(32, getNum(args, "length", 8)));
                    Direction dir = switch (dirStr) {
                        case "south" -> Direction.SOUTH;
                        case "east" -> Direction.EAST;
                        case "west" -> Direction.WEST;
                        default -> Direction.NORTH;
                    };
                    BlockPos cur = player.blockPosition();
                    int dug = 0;
                    for (int i = 1; i <= length; i++) {
                        BlockPos foot = cur.relative(dir, i);
                        BlockPos head = foot.above();
                        if (player.serverLevel().getFluidState(foot).isSource() || player.serverLevel().getFluidState(head).isSource()) break;
                        for (BlockPos p : new BlockPos[]{foot, head}) {
                            BlockState st = player.serverLevel().getBlockState(p);
                            if (!st.isAir() && st.getDestroySpeed(player.serverLevel(), p) >= 0) {
                                equipBestToolFor(player, st);
                                if (player.gameMode.destroyBlock(p)) dug++;
                            }
                        }
                    }
                    sendActionResult(requestId, true, "Strip-mined " + dug + " block(s) heading " + dirStr + ".", null, null);
                }
                case "mc_build_structure" -> {
                    String blueprint = getStr(args, "blueprint", "pillar");
                    String material = getStr(args, "material", "cobblestone").toLowerCase(Locale.ROOT);
                    int w = (int) Math.max(1, Math.min(11, getNum(args, "width", 5)));
                    int h = (int) Math.max(1, Math.min(8, getNum(args, "height", 4)));
                    int l = (int) Math.max(1, Math.min(15, getNum(args, "length", 5)));
                    BlockPos origin = player.blockPosition().offset(2, 0, 2);
                    if (args.has("origin") && args.get("origin").isJsonObject()) {
                        JsonObject o = args.getAsJsonObject("origin");
                        origin = new BlockPos((int) Math.floor(getNum(o, "x", origin.getX())), (int) Math.floor(getNum(o, "y", origin.getY())), (int) Math.floor(getNum(o, "z", origin.getZ())));
                    }
                    List<BlockPos> targets = new ArrayList<>();
                    if ("pillar".equals(blueprint)) {
                        for (int dy = 0; dy < h; dy++) targets.add(origin.offset(0, dy, 0));
                    } else if ("wall".equals(blueprint)) {
                        for (int dx = 0; dx < w; dx++) for (int dy = 0; dy < h; dy++) targets.add(origin.offset(dx, dy, 0));
                    } else if ("floor".equals(blueprint) || "bridge".equals(blueprint)) {
                        for (int dx = 0; dx < w; dx++) for (int dz = 0; dz < l; dz++) targets.add(origin.offset(dx, 0, dz));
                    } else if ("shelter".equals(blueprint)) {
                        for (int dx = 0; dx < w; dx++) {
                            for (int dz = 0; dz < l; dz++) {
                                for (int dy = 0; dy < h; dy++) {
                                    boolean border = dx == 0 || dx == w - 1 || dz == 0 || dz == l - 1 || dy == h - 1;
                                    boolean door = dx == w / 2 && dz == 0 && dy < 2;
                                    if (border && !door) targets.add(origin.offset(dx, dy, dz));
                                }
                            }
                        }
                    } else if ("custom".equals(blueprint) && args.has("blocks") && args.get("blocks").isJsonArray()) {
                        for (var el : args.getAsJsonArray("blocks")) {
                            if (!el.isJsonObject()) continue;
                            JsonObject bo = el.getAsJsonObject();
                            targets.add(origin.offset((int) getNum(bo, "dx", 0), (int) getNum(bo, "dy", 0), (int) getNum(bo, "dz", 0)));
                        }
                    }
                    int placed = 0;
                    for (BlockPos bp : targets) {
                        int slot = findInventorySlot(player.getInventory(), material, true);
                        if (slot < 0) break;
                        ItemStack st = player.getInventory().getItem(slot);
                        if (st.getItem() instanceof BlockItem bi && player.serverLevel().getBlockState(bp).canBeReplaced()) {
                            player.serverLevel().setBlock(bp, bi.getBlock().defaultBlockState(), 3);
                            st.shrink(1);
                            placed++;
                        }
                    }
                    sendActionResult(requestId, placed > 0, "Built '" + blueprint + "': placed " + placed + " block(s) of '" + material + "'.", null, placed > 0 ? null : "ITEM_NOT_FOUND");
                }
                default -> sendActionResult(
                        requestId,
                        false,
                        "Tool '" + tool + "' is not yet implemented in NeoForge ModBridge. Tip: use mc_mod_action(action='mod_summary') to list all modpack capabilities.",
                        null,
                        "NOT_IMPLEMENTED"
                );
            }
        } catch (Exception e) {
            LOGGER.warn("[mc-gemini-bridge] Tool {} error: {}", tool, e.getMessage());
            sendActionResult(requestId, false, "Tool " + tool + " failed: " + e.getMessage(), null, "EXECUTION_ERROR");
        }
    }

    // ==================== World & Inventory Helpers ====================

    private static String getStr(JsonObject o, String key, String fallback) {
        return o.has(key) && !o.get(key).isJsonNull() ? o.get(key).getAsString() : fallback;
    }

    private static double getNum(JsonObject o, String key, double fallback) {
        if (!o.has(key) || o.get(key).isJsonNull()) return fallback;
        try {
            return o.get(key).getAsDouble();
        } catch (Exception e) {
            return fallback;
        }
    }

    private static ServerPlayer findPlayerFuzzy(MinecraftServer server, String rawName) {
        if (rawName == null || rawName.isEmpty()) return null;
        String norm = rawName.trim().toLowerCase(Locale.ROOT);
        String stripped = norm.startsWith(".") ? norm.substring(1) : norm;
        for (ServerPlayer sp : server.getPlayerList().getPlayers()) {
            String n = sp.getName().getString().toLowerCase(Locale.ROOT);
            String ns = n.startsWith(".") ? n.substring(1) : n;
            if (n.equals(norm) || ns.equals(stripped)) {
                return sp;
            }
        }
        return null;
    }

    private static LivingEntity findNearestHostile(ServerLevel level, Vec3 center, double radius) {
        AABB box = new AABB(center.x - radius, center.y - 6, center.z - radius, center.x + radius, center.y + 6, center.z + radius);
        List<LivingEntity> list = level.getEntitiesOfClass(LivingEntity.class, box, e -> e instanceof Enemy && e.isAlive());
        list.sort(Comparator.comparingDouble(e -> e.distanceToSqr(center)));
        return list.isEmpty() ? null : list.get(0);
    }

    private static List<BlockPos> findMatchingBlocks(ServerLevel level, BlockPos origin, String filter, int maxDist, int maxCount) {
        List<BlockPos> results = new ArrayList<>();
        int dyRange = Math.min(maxDist, 16);
        for (int r = 1; r <= maxDist && results.size() < maxCount * 2; r++) {
            for (int dx = -r; dx <= r; dx++) {
                for (int dz = -r; dz <= r; dz++) {
                    if (Math.abs(dx) != r && Math.abs(dz) != r) continue;
                    for (int dy = -dyRange; dy <= dyRange; dy++) {
                        BlockPos bp = origin.offset(dx, dy, dz);
                        BlockState st = level.getBlockState(bp);
                        if (st.isAir()) continue;
                        ResourceLocation key = BuiltInRegistries.BLOCK.getKey(st.getBlock());
                        String full = key.toString().toLowerCase(Locale.ROOT);
                        if (filter.isEmpty() || full.contains(filter)) {
                            results.add(bp.immutable());
                        }
                    }
                }
            }
        }
        results.sort(Comparator.comparingDouble(bp -> bp.distSqr(origin)));
        return results.size() > maxCount ? results.subList(0, maxCount) : results;
    }

    private static BlockPos findNearestMatchingBlock(ServerLevel level, BlockPos origin, String filter, int maxDist) {
        List<BlockPos> list = findMatchingBlocks(level, origin, filter, maxDist, 1);
        return list.isEmpty() ? null : list.get(0);
    }

    private static BlockPos findNearestBed(ServerLevel level, BlockPos origin, int maxDist) {
        for (int r = 1; r <= maxDist; r++) {
            for (int dx = -r; dx <= r; dx++) {
                for (int dz = -r; dz <= r; dz++) {
                    for (int dy = -4; dy <= 4; dy++) {
                        BlockPos bp = origin.offset(dx, dy, dz);
                        if (level.getBlockState(bp).getBlock() instanceof BedBlock) {
                            return bp.immutable();
                        }
                    }
                }
            }
        }
        return null;
    }

    private static int findInventorySlot(Inventory inv, String filter, boolean blocksOnly) {
        for (int i = 0; i < inv.items.size(); i++) {
            ItemStack st = inv.items.get(i);
            if (st.isEmpty()) continue;
            if (blocksOnly && !(st.getItem() instanceof BlockItem)) continue;
            String key = BuiltInRegistries.ITEM.getKey(st.getItem()).toString().toLowerCase(Locale.ROOT);
            if (filter.isEmpty() || key.contains(filter)) {
                return i;
            }
        }
        return -1;
    }

    private static void swapToMainHand(ServerPlayer player, int slot) {
        Inventory inv = player.getInventory();
        if (slot < 9) {
            inv.selected = slot;
        } else {
            ItemStack cur = inv.getItem(inv.selected);
            ItemStack target = inv.getItem(slot);
            inv.setItem(inv.selected, target);
            inv.setItem(slot, cur);
        }
    }

    private static void equipBestToolFor(ServerPlayer player, BlockState state) {
        Inventory inv = player.getInventory();
        int bestSlot = inv.selected;
        float bestSpeed = inv.getItem(bestSlot).getDestroySpeed(state);
        for (int i = 0; i < inv.items.size(); i++) {
            ItemStack st = inv.items.get(i);
            if (st.isEmpty()) continue;
            float spd = st.getDestroySpeed(state);
            if (spd > bestSpeed) {
                bestSpeed = spd;
                bestSlot = i;
            }
        }
        if (bestSlot != inv.selected) {
            swapToMainHand(player, bestSlot);
        }
    }

    private static void equipBestWeapon(ServerPlayer player) {
        Inventory inv = player.getInventory();
        int bestSlot = -1;
        int bestScore = 0;
        for (int i = 0; i < inv.items.size(); i++) {
            ItemStack st = inv.items.get(i);
            if (st.isEmpty()) continue;
            int score = st.getItem() instanceof SwordItem ? 10 : (st.getItem() instanceof TieredItem ? 5 : 0);
            if (score > bestScore) {
                bestScore = score;
                bestSlot = i;
            }
        }
        if (bestSlot >= 0) {
            swapToMainHand(player, bestSlot);
        }
    }

    private static int equipBestArmorAndWeapon(ServerPlayer player) {
        int changed = 0;
        Inventory inv = player.getInventory();
        for (int i = 0; i < inv.items.size(); i++) {
            ItemStack st = inv.items.get(i);
            if (st.getItem() instanceof ArmorItem armor) {
                EquipmentSlot slot = armor.getEquipmentSlot();
                ItemStack cur = player.getItemBySlot(slot);
                int curDef = cur.getItem() instanceof ArmorItem ca ? ca.getDefense() : -1;
                if (armor.getDefense() > curDef) {
                    player.setItemSlot(slot, st.copy());
                    inv.setItem(i, cur);
                    changed++;
                }
            }
        }
        equipBestWeapon(player);
        return changed;
    }

    private static String tryEatBestFood(ServerPlayer player) {
        Inventory inv = player.getInventory();
        int bestSlot = -1;
        int bestNut = -1;
        for (int i = 0; i < inv.items.size(); i++) {
            ItemStack st = inv.items.get(i);
            if (st.isEmpty()) continue;
            FoodProperties food = st.get(DataComponents.FOOD);
            if (food != null && food.nutrition() > bestNut) {
                bestNut = food.nutrition();
                bestSlot = i;
            }
        }
        if (bestSlot < 0) return null;
        ItemStack stack = inv.getItem(bestSlot);
        FoodProperties food = stack.get(DataComponents.FOOD);
        if (food == null) return null;
        String name = BuiltInRegistries.ITEM.getKey(stack.getItem()).toString();
        player.getFoodData().eat(food);
        stack.shrink(1);
        return name;
    }

    private record ContainerAccess(IItemHandler handler, Container vanillaContainer, BlockEntity blockEntity) {}

    private static ContainerAccess resolveContainer(ServerLevel level, BlockPos pos) {
        BlockState state = level.getBlockState(pos);
        BlockEntity be = level.getBlockEntity(pos);
        if (state.getBlock() instanceof ChestBlock chestBlock) {
            Container chestContainer = ChestBlock.getContainer(chestBlock, state, level, pos, true);
            if (chestContainer != null) {
                return new ContainerAccess(new InvWrapper(chestContainer), chestContainer, be);
            }
        }
        if (be instanceof Container container) {
            return new ContainerAccess(new InvWrapper(container), container, be);
        }
        IItemHandler cap = level.getCapability(Capabilities.ItemHandler.BLOCK, pos, null);
        if (cap == null) {
            cap = level.getCapability(Capabilities.ItemHandler.BLOCK, pos, Direction.UP);
        }
        if (cap != null) {
            return new ContainerAccess(cap, null, be);
        }
        return null;
    }

    private static BlockPos findNearestContainer(ServerLevel level, BlockPos origin, int maxDist) {
        BlockPos best = null;
        double bestDistSq = Double.MAX_VALUE;
        int dyRange = Math.min(maxDist, 8);
        for (int r = 1; r <= maxDist; r++) {
            for (int dx = -r; dx <= r; dx++) {
                for (int dz = -r; dz <= r; dz++) {
                    if (Math.abs(dx) != r && Math.abs(dz) != r) continue;
                    for (int dy = -dyRange; dy <= dyRange; dy++) {
                        BlockPos bp = origin.offset(dx, dy, dz);
                        BlockState st = level.getBlockState(bp);
                        if (st.isAir()) continue;
                        if (resolveContainer(level, bp) != null) {
                            double d2 = bp.distSqr(origin);
                            if (d2 < bestDistSq) {
                                bestDistSq = d2;
                                best = bp.immutable();
                            }
                        }
                    }
                }
            }
            if (best != null) return best;
        }
        return null;
    }

    private static boolean matchesItemFilter(ItemStack stack, String filter) {
        String key = BuiltInRegistries.ITEM.getKey(stack.getItem()).toString().toLowerCase(Locale.ROOT);
        if (key.contains(filter)) return true;
        String display = stack.getHoverName().getString().toLowerCase(Locale.ROOT);
        return display.contains(filter);
    }

    private static JsonObject readContainerSummary(IItemHandler handler) {
        int totalSlots = handler.getSlots();
        int usedSlots = 0;
        JsonArray items = new JsonArray();
        Map<String, Integer> grouped = new HashMap<>();
        for (int i = 0; i < totalSlots; i++) {
            ItemStack st = handler.getStackInSlot(i);
            if (st.isEmpty()) continue;
            usedSlots++;
            String id = BuiltInRegistries.ITEM.getKey(st.getItem()).toString();
            JsonObject row = new JsonObject();
            row.addProperty("slot", i);
            row.addProperty("item", id);
            row.addProperty("name", st.getHoverName().getString());
            row.addProperty("count", st.getCount());
            items.add(row);
            grouped.merge(id, st.getCount(), Integer::sum);
        }
        StringBuilder sb = new StringBuilder();
        if (usedSlots == 0) {
            sb.append("empty (0/").append(totalSlots).append(" slots)");
        } else {
            sb.append(usedSlots).append("/").append(totalSlots).append(" slots used: ");
            int shown = 0;
            for (Map.Entry<String, Integer> entry : grouped.entrySet()) {
                if (shown > 0) sb.append(", ");
                sb.append(entry.getKey().replace("minecraft:", "")).append(" x").append(entry.getValue());
                if (++shown >= 12) {
                    if (grouped.size() > 12) sb.append(", ... (+").append(grouped.size() - 12).append(" more)");
                    break;
                }
            }
        }
        JsonObject out = new JsonObject();
        out.addProperty("totalSlots", totalSlots);
        out.addProperty("usedSlots", usedSlots);
        out.add("items", items);
        out.addProperty("summary", sb.toString());
        return out;
    }

    private static JsonObject serializeMenu(ServerPlayer player, AbstractContainerMenu menu) {
        JsonObject out = new JsonObject();
        out.addProperty("open", true);
        out.addProperty("containerId", menu.containerId);
        out.addProperty("menuClass", menu.getClass().getSimpleName());
        ItemStack carried = menu.getCarried();
        if (!carried.isEmpty()) {
            JsonObject c = new JsonObject();
            c.addProperty("item", BuiltInRegistries.ITEM.getKey(carried.getItem()).toString());
            c.addProperty("count", carried.getCount());
            out.add("carried", c);
        }
        JsonArray slots = new JsonArray();
        int nonEmpty = 0;
        int modSlots = 0;
        for (int i = 0; i < menu.slots.size(); i++) {
            Slot s = menu.slots.get(i);
            boolean isPlayerInv = s.container == player.getInventory();
            if (!isPlayerInv) modSlots++;
            ItemStack st = s.getItem();
            if (!st.isEmpty() || !isPlayerInv) {
                JsonObject row = new JsonObject();
                row.addProperty("index", i);
                row.addProperty("owner", isPlayerInv ? "player" : "container");
                if (!st.isEmpty()) {
                    nonEmpty++;
                    row.addProperty("item", BuiltInRegistries.ITEM.getKey(st.getItem()).toString());
                    row.addProperty("name", st.getHoverName().getString());
                    row.addProperty("count", st.getCount());
                } else {
                    row.addProperty("item", "empty");
                    row.addProperty("count", 0);
                }
                slots.add(row);
            }
        }
        out.addProperty("totalSlots", menu.slots.size());
        out.addProperty("containerSlots", modSlots);
        out.add("slots", slots);
        out.addProperty("summary", menu.getClass().getSimpleName() + " (" + modSlots + " container slots, " + menu.slots.size() + " total, " + nonEmpty + " non-empty)");
        return out;
    }

    private static boolean canSatisfyIngredients(Inventory inv, List<Ingredient> ingredients) {
        int[] used = new int[inv.items.size()];
        for (Ingredient ing : ingredients) {
            if (ing.isEmpty()) continue;
            boolean found = false;
            for (int i = 0; i < inv.items.size(); i++) {
                ItemStack st = inv.items.get(i);
                if (st.isEmpty() || st.getCount() - used[i] <= 0) continue;
                if (ing.test(st)) {
                    used[i]++;
                    found = true;
                    break;
                }
            }
            if (!found) return false;
        }
        return true;
    }

    private static boolean consumeIngredients(Inventory inv, List<Ingredient> ingredients) {
        if (!canSatisfyIngredients(inv, ingredients)) return false;
        for (Ingredient ing : ingredients) {
            if (ing.isEmpty()) continue;
            for (int i = 0; i < inv.items.size(); i++) {
                ItemStack st = inv.items.get(i);
                if (st.isEmpty()) continue;
                if (ing.test(st)) {
                    st.shrink(1);
                    break;
                }
            }
        }
        return true;
    }

    private static JsonObject inspectCapabilities(ServerLevel level, BlockPos pos) {
        JsonObject caps = new JsonObject();
        List<String> parts = new ArrayList<>();

        ContainerAccess itemCap = resolveContainer(level, pos);
        if (itemCap != null) {
            JsonObject items = readContainerSummary(itemCap.handler);
            caps.add("items", items);
            parts.add("items=" + items.get("usedSlots").getAsInt() + "/" + items.get("totalSlots").getAsInt());
        }

        IFluidHandler fluidCap = level.getCapability(Capabilities.FluidHandler.BLOCK, pos, null);
        if (fluidCap == null) fluidCap = level.getCapability(Capabilities.FluidHandler.BLOCK, pos, Direction.UP);
        if (fluidCap != null) {
            JsonArray tanks = new JsonArray();
            for (int i = 0; i < fluidCap.getTanks(); i++) {
                FluidStack fs = fluidCap.getFluidInTank(i);
                JsonObject t = new JsonObject();
                t.addProperty("tank", i);
                t.addProperty("fluid", fs.isEmpty() ? "empty" : BuiltInRegistries.FLUID.getKey(fs.getFluid()).toString());
                t.addProperty("amount", fs.getAmount());
                t.addProperty("capacity", fluidCap.getTankCapacity(i));
                tanks.add(t);
            }
            caps.add("fluids", tanks);
            parts.add("fluidTanks=" + tanks.size());
        }

        IEnergyStorage energyCap = level.getCapability(Capabilities.EnergyStorage.BLOCK, pos, null);
        if (energyCap == null) energyCap = level.getCapability(Capabilities.EnergyStorage.BLOCK, pos, Direction.UP);
        if (energyCap != null) {
            JsonObject e = new JsonObject();
            e.addProperty("stored", energyCap.getEnergyStored());
            e.addProperty("max", energyCap.getMaxEnergyStored());
            caps.add("energy", e);
            parts.add("energy=" + energyCap.getEnergyStored() + "/" + energyCap.getMaxEnergyStored() + "FE");
        }

        caps.addProperty("summary", parts.isEmpty() ? "[no item/fluid/energy capabilities]" : "[" + String.join(", ", parts) + "]");
        return caps;
    }

    private static final class ActiveGoal {
        final String requestId;
        final String kind;
        final String name;
        final String detail;
        final long startedAtMs = System.currentTimeMillis();
        final int maxTicks;
        int ticksElapsed = 0;

        Vec3 targetPos;
        String targetPlayerName;
        double stopRange = 2.0;
        String blockFilter;
        BlockPos targetBlockPos;
        int desiredCount = 1;
        int completedCount = 0;

        private ActiveGoal(String requestId, String kind, String name, String detail, int maxTicks) {
            this.requestId = requestId;
            this.kind = kind;
            this.name = name;
            this.detail = detail;
            this.maxTicks = maxTicks;
        }

        static ActiveGoal goTo(String reqId, Vec3 target, double range) {
            ActiveGoal g = new ActiveGoal(reqId, "go_to", "mc_go_to",
                    String.format(Locale.ROOT, "Walking to (%.0f, %.0f, %.0f)", target.x, target.y, target.z), 400);
            g.targetPos = target;
            g.stopRange = range;
            return g;
        }

        static ActiveGoal goToPlayer(String reqId, String playerName, double range) {
            ActiveGoal g = new ActiveGoal(reqId, "go_to", "mc_go_to_player", "Walking to " + playerName, 400);
            g.targetPlayerName = playerName;
            g.stopRange = range;
            return g;
        }

        static ActiveGoal mineType(String reqId, String filter, int count) {
            ActiveGoal g = new ActiveGoal(reqId, "mine", "mc_mine", "Mining " + count + "x " + filter, 600);
            g.blockFilter = filter;
            g.desiredCount = count;
            return g;
        }

        static ActiveGoal minePos(String reqId, BlockPos pos) {
            ActiveGoal g = new ActiveGoal(reqId, "mine", "mc_mine", "Mining block at " + pos.toShortString(), 300);
            g.targetBlockPos = pos;
            g.desiredCount = 1;
            return g;
        }
    }
}
