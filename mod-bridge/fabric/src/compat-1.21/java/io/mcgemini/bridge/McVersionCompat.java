package io.mcgemini.bridge;

import net.minecraft.block.Block;
import net.minecraft.block.entity.BlockEntity;
import net.minecraft.entity.EntityType;
import net.minecraft.item.Item;
import net.minecraft.nbt.NbtCompound;
import net.minecraft.registry.Registries;
import net.minecraft.server.network.ServerPlayerEntity;
import net.minecraft.server.world.ServerWorld;

/** Fabric 1.21.1 – 1.21.4 compatibility shim. */
public final class McVersionCompat {
    private McVersionCompat() {}

    public static String itemId(Item item) {
        return Registries.ITEM.getId(item).toString();
    }

    public static String blockId(Block block) {
        return Registries.BLOCK.getId(block).toString();
    }

    public static String entityTypeId(EntityType<?> type) {
        return Registries.ENTITY_TYPE.getId(type).toString();
    }

    public static ServerWorld getPlayerWorld(ServerPlayerEntity player) {
        return player.getServerWorld();
    }

    public static NbtCompound blockEntityNbt(BlockEntity be, ServerWorld world) {
        return be.createNbt(world.getRegistryManager());
    }
}
