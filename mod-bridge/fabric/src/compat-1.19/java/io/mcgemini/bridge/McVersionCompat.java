package io.mcgemini.bridge;

import net.minecraft.block.Block;
import net.minecraft.block.entity.BlockEntity;
import net.minecraft.entity.EntityType;
import net.minecraft.item.Item;
import net.minecraft.nbt.NbtCompound;
import net.minecraft.server.network.ServerPlayerEntity;
import net.minecraft.server.world.ServerWorld;
import net.minecraft.util.registry.Registry;

/** Fabric 1.19.2 compatibility shim. */
public final class McVersionCompat {
    private McVersionCompat() {}

    public static String itemId(Item item) {
        return Registry.ITEM.getId(item).toString();
    }

    public static String blockId(Block block) {
        return Registry.BLOCK.getId(block).toString();
    }

    public static String entityTypeId(EntityType<?> type) {
        return Registry.ENTITY_TYPE.getId(type).toString();
    }

    public static ServerWorld getPlayerWorld(ServerPlayerEntity player) {
        return player.getWorld();
    }

    public static NbtCompound blockEntityNbt(BlockEntity be, ServerWorld world) {
        return be.createNbt();
    }
}
