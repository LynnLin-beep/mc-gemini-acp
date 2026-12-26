package io.mcgemini.bridge;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import io.mcgemini.bridge.core.ProtocolModels;
import net.fabricmc.loader.api.FabricLoader;
import net.fabricmc.loader.api.ModContainer;
import net.minecraft.entity.Entity;
import net.minecraft.entity.mob.HostileEntity;
import net.minecraft.item.ItemStack;
import net.minecraft.server.network.ServerPlayerEntity;
import net.minecraft.server.world.ServerWorld;
import net.minecraft.util.math.Box;

/**
 * Version-agnostic Fabric player serializer (works across 1.19.2 – 1.21.4 via McVersionCompat).
 */
public final class StateSerializer {
    private StateSerializer() {}

    public static JsonArray serializeLoadedMods() {
        JsonArray mods = new JsonArray();
        for (ModContainer container : FabricLoader.getInstance().getAllMods()) {
            JsonObject m = new JsonObject();
            m.addProperty("id", container.getMetadata().getId());
            m.addProperty("name", container.getMetadata().getName());
            m.addProperty("version", container.getMetadata().getVersion().getFriendlyString());
            mods.add(m);
        }
        return mods;
    }

    public static JsonObject serializePlayerState(ServerPlayerEntity player) {
        JsonObject state = new JsonObject();
        ServerWorld world = McVersionCompat.getPlayerWorld(player);

        state.addProperty("connected", true);
        state.addProperty("username", player.getName().getString());
        state.addProperty("health", Math.round(player.getHealth() * 10.0) / 10.0);
        state.addProperty("food", player.getHungerManager().getFoodLevel());
        state.addProperty("saturation", Math.round(player.getHungerManager().getSaturationLevel() * 10.0) / 10.0);
        state.addProperty("oxygen", player.getAir());
        state.addProperty("experienceLevel", player.experienceLevel);
        state.addProperty("gameMode", player.interactionManager.getGameMode().getName());
        state.addProperty("dimension", world.getRegistryKey().getValue().toString());
        state.addProperty("yaw", Math.round(player.getYaw() * 100.0) / 100.0);
        state.addProperty("pitch", Math.round(player.getPitch() * 100.0) / 100.0);
        state.addProperty("isSleeping", player.isSleeping());
        state.addProperty("onGround", player.isOnGround());

        long timeOfDay = world.getTimeOfDay() % 24000L;
        state.addProperty("timeOfDay", timeOfDay);
        state.addProperty("dayPhase", ProtocolModels.dayPhase(timeOfDay));
        state.addProperty("isRaining", world.isRaining());

        JsonObject pos = new JsonObject();
        pos.addProperty("x", Math.round(player.getX() * 100.0) / 100.0);
        pos.addProperty("y", Math.round(player.getY() * 100.0) / 100.0);
        pos.addProperty("z", Math.round(player.getZ() * 100.0) / 100.0);
        state.add("position", pos);

        ItemStack mainHand = player.getMainHandStack();
        if (!mainHand.isEmpty()) {
            state.addProperty("heldItem", McVersionCompat.itemId(mainHand.getItem()));
        }

        JsonArray inventory = new JsonArray();
        int emptySlots = 0;
        for (int i = 0; i < player.getInventory().main.size(); i++) {
            ItemStack stack = player.getInventory().main.get(i);
            if (stack.isEmpty()) {
                emptySlots++;
                continue;
            }
            JsonObject item = new JsonObject();
            item.addProperty("name", McVersionCompat.itemId(stack.getItem()));
            item.addProperty("displayName", stack.getName().getString());
            item.addProperty("count", stack.getCount());
            item.addProperty("slot", i);
            inventory.add(item);
        }
        state.add("inventory", inventory);
        state.addProperty("emptySlots", emptySlots);

        JsonArray nearbyPlayers = new JsonArray();
        JsonArray nearbyHostiles = new JsonArray();
        Box area = player.getBoundingBox().expand(32.0);
        for (Entity entity : world.getOtherEntities(player, area)) {
            JsonObject eJson = new JsonObject();
            eJson.addProperty("id", entity.getId());
            eJson.addProperty("name", entity instanceof ServerPlayerEntity p
                    ? p.getName().getString()
                    : McVersionCompat.entityTypeId(entity.getType()));
            eJson.addProperty("displayName", entity.getDisplayName().getString());
            eJson.addProperty("distance", Math.round(entity.distanceTo(player) * 10.0) / 10.0);

            JsonObject ePos = new JsonObject();
            ePos.addProperty("x", Math.round(entity.getX() * 100.0) / 100.0);
            ePos.addProperty("y", Math.round(entity.getY() * 100.0) / 100.0);
            ePos.addProperty("z", Math.round(entity.getZ() * 100.0) / 100.0);
            eJson.add("position", ePos);

            if (entity instanceof ServerPlayerEntity) {
                eJson.addProperty("kind", "player");
                nearbyPlayers.add(eJson);
            } else if (entity instanceof HostileEntity) {
                eJson.addProperty("kind", "hostile");
                nearbyHostiles.add(eJson);
            }
        }
        state.add("nearbyPlayers", nearbyPlayers);
        state.add("nearbyHostiles", nearbyHostiles);

        return state;
    }
}
