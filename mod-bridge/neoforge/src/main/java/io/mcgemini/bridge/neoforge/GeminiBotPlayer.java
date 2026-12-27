package io.mcgemini.bridge.neoforge;

import com.mojang.authlib.GameProfile;
import com.mojang.authlib.properties.Property;
import io.netty.channel.embedded.EmbeddedChannel;
import java.util.Collections;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import net.minecraft.world.entity.player.Player;
import java.util.function.Consumer;
import net.minecraft.core.BlockPos;
import net.minecraft.ChatFormatting;
import net.minecraft.core.UUIDUtil;
import net.minecraft.network.Connection;
import net.minecraft.network.DisconnectionDetails;
import net.minecraft.network.PacketListener;
import net.minecraft.network.PacketSendListener;
import net.minecraft.network.ProtocolInfo;
import net.minecraft.network.chat.Component;
import net.minecraft.network.protocol.Packet;
import net.minecraft.network.protocol.PacketFlow;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ClientInformation;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.server.network.CommonListenerCookie;
import net.minecraft.server.network.ServerGamePacketListenerImpl;
import net.minecraft.util.Mth;
import net.minecraft.world.damagesource.DamageSource;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.level.GameType;
import net.minecraft.world.phys.Vec3;
import net.neoforged.neoforge.network.connection.ConnectionType;
import net.neoforged.neoforge.network.registration.NetworkRegistry;
import org.jetbrains.annotations.Nullable;

/**
 * Real server-side ServerPlayer entity for the AI bot (inspired by Carpet Mod's
 * EntityPlayerMPFake), backed by a lightweight Netty EmbeddedChannel so that
 * vanilla + all installed NeoForge mods treat it as a genuine online player.
 */
public final class GeminiBotPlayer extends ServerPlayer {
    private final BotConnection botConnection;
    private Consumer<String> onDeathCallback;
    private boolean spawning = false;
    private int respawnCooldownTicks = -1;

    private GeminiBotPlayer(
            MinecraftServer server,
            ServerLevel level,
            GameProfile profile,
            ClientInformation clientInfo,
            BotConnection botConnection
    ) {
        super(server, level, profile, clientInfo);
        this.botConnection = botConnection;
    }

    public record ProfileProperty(String name, String value, @Nullable String signature) {}

    public static GeminiBotPlayer spawn(
            MinecraftServer server,
            String username,
            @Nullable Consumer<String> onDeathCallback
    ) {
        return spawn(server, username, null, Collections.emptyList(), onDeathCallback);
    }

    public static GeminiBotPlayer spawn(
            MinecraftServer server,
            String username,
            @Nullable UUID explicitUuid,
            @Nullable List<ProfileProperty> properties,
            @Nullable Consumer<String> onDeathCallback
    ) {
        ServerLevel overworld = server.overworld();
        GameProfile profile = resolveProfile(server, username, explicitUuid, properties);
        ClientInformation info = ClientInformation.createDefault();
        BotConnection conn = new BotConnection();
        // Registering on an EmbeddedChannel triggers channelActive() so channel & remoteAddress are non-null.
        new EmbeddedChannel(conn);
        NetworkRegistry.configureMockConnection(conn);

        GeminiBotPlayer bot = new GeminiBotPlayer(server, overworld, profile, info, conn);
        bot.onDeathCallback = onDeathCallback;
        bot.spawning = true;

        CommonListenerCookie cookie = new CommonListenerCookie(
                profile,
                0,
                info,
                false,
                ConnectionType.NEOFORGE
        );
        server.getPlayerList().placeNewPlayer(conn, bot, cookie);

        // Replace default packet listener with a keepalive-safe listener so the server never times out the bot.
        BotPacketListener listener = new BotPacketListener(server, conn, bot, cookie);
        bot.connection = listener;
        bot.spawning = false;

        // Ensure sensible survival state and head orientation immediately after spawn
        if (bot.gameMode.getGameModeForPlayer() == GameType.SPECTATOR) {
            bot.setGameMode(GameType.SURVIVAL);
        }
        // Enable all skin overlay layers (hat, jacket, sleeves, pants, cape)
        bot.getEntityData().set(DATA_PLAYER_MODE_CUSTOMISATION, (byte) 0x7F);
        bot.setYHeadRot(bot.getYRot());
        bot.unsetRemoved();
        server.invalidateStatus();
        return bot;
    }

    public static void despawn(MinecraftServer server, @Nullable GeminiBotPlayer bot) {
        if (bot == null) return;
        try {
            if (bot.connection != null) {
                bot.connection.disconnect(Component.literal("mc-gemini-acp disconnected"));
            } else {
                server.getPlayerList().remove(bot);
            }
        } catch (Exception ignored) {
            try {
                server.getPlayerList().remove(bot);
            } catch (Exception ignored2) {
                // ignore during shutdown
            }
        }
    }

    private static GameProfile resolveProfile(
            MinecraftServer server,
            String username,
            @Nullable UUID explicitUuid,
            @Nullable List<ProfileProperty> properties
    ) {
        GameProfile profile = null;
        if (explicitUuid != null) {
            profile = new GameProfile(explicitUuid, username);
        } else {
            try {
                if (server.getProfileCache() != null) {
                    Optional<GameProfile> cached = server.getProfileCache().get(username);
                    if (cached.isPresent() && cached.get().getId() != null) {
                        profile = cached.get();
                    }
                }
            } catch (Exception ignored) {
                // fall back to offline profile
            }
            if (profile == null) {
                profile = UUIDUtil.createOfflineProfile(username);
            }
        }
        if (properties != null && !properties.isEmpty()) {
            for (ProfileProperty prop : properties) {
                if (prop != null && prop.name() != null && prop.value() != null) {
                    profile.getProperties().put(
                            prop.name(),
                            new Property(prop.name(), prop.value(), prop.signature())
                    );
                }
            }
        }
        return profile;
    }

    public boolean isVirtualAlive() {
        return !this.isRemoved() && this.botConnection.isConnected();
    }

    @Override
    public void tick() {
        if (this.spawning) {
            super.tick();
            return;
        }
        if (this.respawnCooldownTicks > 0) {
            this.respawnCooldownTicks--;
            if (this.respawnCooldownTicks == 0) {
                this.respawnCooldownTicks = -1;
                performSafeRespawn();
            }
            return;
        }
        try {
            // Execute full ServerPlayer tick (physics, gravity, swimming, food/regen, item pickup, chunk moves)
            this.doTick();
        } catch (Exception ignored) {
            // Guard against edge-case mod tick hooks
        }
    }

    @Override
    public void die(DamageSource cause) {
        String msg = this.getCombatTracker().getDeathMessage().getString();
        super.die(cause);
        if (this.onDeathCallback != null) {
            this.onDeathCallback.accept(msg);
        }
        // Automatically revive in-place at world spawn after 2 seconds so the bot stays playable
        this.respawnCooldownTicks = 40;
    }

    private void performSafeRespawn() {
        if (!this.botConnection.isConnected()) return;
        ServerLevel overworld = this.server.overworld();
        BlockPos spawn = overworld.getSharedSpawnPos();
        this.setHealth(this.getMaxHealth());
        this.getFoodData().setFoodLevel(20);
        this.getFoodData().setSaturation(5.0f);
        this.clearFire();
        this.removeAllEffects();
        this.deathTime = 0;
        this.unsetRemoved();
        this.teleportTo(overworld, spawn.getX() + 0.5, spawn.getY() + 1.0, spawn.getZ() + 0.5, 0f, 0f);
    }

    /**
     * Smoothly rotates body and head toward the given world coordinates.
     */
    public void lookAtPos(Vec3 target) {
        Vec3 eye = this.getEyePosition();
        double dx = target.x - eye.x;
        double dy = target.y - eye.y;
        double dz = target.z - eye.z;
        double horiz = Math.sqrt(dx * dx + dz * dz);
        float yaw = (float) (Math.toDegrees(Math.atan2(dz, dx)) - 90.0);
        float pitch = (float) (-Math.toDegrees(Math.atan2(dy, Math.max(0.001, horiz))));
        this.setYRot(Mth.wrapDegrees(yaw));
        this.setXRot(Mth.clamp(pitch, -89.0f, 89.0f));
        this.setYHeadRot(this.getYRot());
        this.yBodyRot = this.getYRot();
    }

    /**
     * Advances one server tick of grounded/swimming locomotion toward target.
     * Returns true once within stopRange meters.
     */
    public boolean stepToward(Vec3 target, double stopRange, boolean sprint) {
        Vec3 pos = this.position();
        double dx = target.x - pos.x;
        double dy = target.y - pos.y;
        double dz = target.z - pos.z;
        double horizDist = Math.sqrt(dx * dx + dz * dz);
        double dist3d = Math.sqrt(dx * dx + dy * dy + dz * dz);

        lookAtPos(new Vec3(target.x, target.y + 0.5, target.z));

        if (dist3d <= stopRange || (horizDist <= stopRange && Math.abs(dy) <= 1.8)) {
            this.setSprinting(false);
            Vec3 vel = this.getDeltaMovement();
            this.setDeltaMovement(vel.x * 0.2, vel.y, vel.z * 0.2);
            return true;
        }

        double speed = sprint ? 0.28 : 0.215;
        if (this.isInWater()) {
            speed = 0.14;
        }
        double nx = horizDist > 0.001 ? dx / horizDist : 0.0;
        double nz = horizDist > 0.001 ? dz / horizDist : 0.0;
        Vec3 vel = this.getDeltaMovement();
        double nextVy = vel.y;

        // Swim up if in water or jump over 1-block ledges when colliding horizontally
        if (this.isInWater()) {
            nextVy = dy > -0.2 ? 0.08 : -0.04;
        } else if (this.onGround() && (this.horizontalCollision || (dy > 0.6 && horizDist < 2.2))) {
            this.jumpFromGround();
            nextVy = this.getDeltaMovement().y;
        }

        this.setSprinting(sprint && !this.isInWater() && this.getFoodData().getFoodLevel() > 6);
        this.setDeltaMovement(nx * speed, nextVy, nz * speed);
        this.hasImpulse = true;
        return false;
    }

    /**
     * Lightweight no-op Connection backed by an EmbeddedChannel so Minecraft and NeoForge
     * mods never see a null channel or accumulate outbound packets.
     */
    private static final class BotConnection extends Connection {
        private volatile boolean disconnected = false;

        BotConnection() {
            super(PacketFlow.SERVERBOUND);
        }

        @Override
        public boolean isConnected() {
            return !this.disconnected;
        }

        @Override
        public void send(Packet<?> packet) {
            // discard outbound clientbound packets
        }

        @Override
        public void send(Packet<?> packet, @Nullable PacketSendListener listener) {
            // discard
        }

        @Override
        public void send(Packet<?> packet, @Nullable PacketSendListener listener, boolean flush) {
            // discard
        }

        @Override
        public <T extends PacketListener> void setupInboundProtocol(ProtocolInfo<T> protocolInfo, T listener) {
            // keep embedded channel simple without codec pipeline changes
        }

        @Override
        public void setupOutboundProtocol(ProtocolInfo<?> protocolInfo) {
            // no-op
        }

        @Override
        public void setReadOnly() {
            // no-op
        }

        @Override
        public void tick() {
            // no-op
        }

        @Override
        public void handleDisconnection() {
            this.disconnected = true;
        }

        @Override
        public void disconnect(DisconnectionDetails details) {
            this.disconnected = true;
            if (this.channel() != null && this.channel().isOpen()) {
                this.channel().close();
            }
        }
    }

    /**
     * Keepalive-safe ServerGamePacketListenerImpl so the virtual player stays online
     * indefinitely without clientbound keepalive roundtrips.
     */
    private static final class BotPacketListener extends ServerGamePacketListenerImpl {
        private final BotConnection botConn;

        BotPacketListener(
                MinecraftServer server,
                BotConnection conn,
                GeminiBotPlayer player,
                CommonListenerCookie cookie
        ) {
            super(server, conn, player, cookie);
            this.botConn = conn;
        }

        @Override
        protected void keepConnectionAlive() {
            // Never kick virtual bot for KeepAlive timeout
        }

        @Override
        public void send(Packet<?> packet) {
            // no-op
        }

        @Override
        public void send(Packet<?> packet, @Nullable PacketSendListener listener) {
            // no-op
        }

        @Override
        public void tick() {
            this.resetPosition();
        }

        @Override
        public void disconnect(DisconnectionDetails details) {
            if (!this.botConn.isConnected()) return;
            this.botConn.disconnect(details);
            Runnable doRemove = () -> {
                if (!this.player.isRemoved()) {
                    Component leaveMsg = Component.translatable("multiplayer.player.left", this.player.getDisplayName())
                            .withStyle(ChatFormatting.YELLOW);
                    this.server.getPlayerList().remove(this.player);
                    this.server.getPlayerList().broadcastSystemMessage(leaveMsg, false);
                    this.server.invalidateStatus();
                }
            };
            if (this.server.isSameThread()) {
                doRemove.run();
            } else {
                this.server.execute(doRemove);
            }
        }
    }
}
