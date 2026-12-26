package io.mcgemini.bridge;

import com.google.gson.JsonObject;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.BiFunction;
import net.minecraft.block.BlockState;
import net.minecraft.block.entity.BlockEntity;
import net.minecraft.command.argument.EntityAnchorArgumentType;
import net.minecraft.item.ItemStack;
import net.minecraft.nbt.NbtCompound;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.network.ServerPlayerEntity;
import net.minecraft.server.world.ServerWorld;
import net.minecraft.text.Text;
import net.minecraft.util.Hand;
import net.minecraft.util.hit.BlockHitResult;
import net.minecraft.util.math.BlockPos;
import net.minecraft.util.math.Direction;
import net.minecraft.util.math.Vec3d;

/**
 * Multi-version Fabric action dispatcher (1.19.2 – 1.21.4 via McVersionCompat).
 */
public final class PlayerActionExecutor {
    private final Map<String, BiFunction<ServerPlayerEntity, JsonObject, JsonObject>> customModActions =
            new ConcurrentHashMap<>();

    public void registerCustomModAction(
            String actionName,
            BiFunction<ServerPlayerEntity, JsonObject, JsonObject> handler
    ) {
        customModActions.put(actionName, handler);
    }

    public String[] listCustomActionNames() {
        return customModActions.keySet().toArray(new String[0]);
    }

    public JsonObject execute(MinecraftServer server, ServerPlayerEntity player, String tool, JsonObject args) {
        if (player == null) {
            return fail("Target player is not currently online in the modded server.", "PLAYER_OFFLINE");
        }

        return switch (tool) {
            case "mc_chat" -> {
                String msg = getString(args, "message", "");
                server.getPlayerManager().broadcast(
                        Text.literal("<" + player.getName().getString() + "> " + msg),
                        false
                );
                yield ok("Sent chat message: " + msg);
            }
            case "mc_whisper" -> {
                String targetName = getString(args, "username", "");
                String msg = getString(args, "message", "");
                ServerPlayerEntity target = server.getPlayerManager().getPlayer(targetName);
                if (target == null) {
                    yield fail("Player not found: " + targetName, "PLAYER_NOT_FOUND");
                }
                target.sendMessage(Text.literal("[" + player.getName().getString() + " -> 你] " + msg), false);
                yield ok("Whispered to " + targetName);
            }
            case "mc_run_command" -> {
                String cmd = getString(args, "command", "").replaceFirst("^/", "");
                server.getCommandManager().executeWithPrefix(player.getCommandSource(), cmd);
                yield ok("Executed command /" + cmd);
            }
            case "mc_look_at" -> {
                if (args.has("player")) {
                    ServerPlayerEntity target = server.getPlayerManager().getPlayer(getString(args, "player", ""));
                    if (target == null) yield fail("Player not found", "PLAYER_NOT_FOUND");
                    player.lookAt(EntityAnchorArgumentType.EntityAnchor.EYES, target.getEyePos());
                    yield ok("Looking at player " + target.getName().getString());
                }
                double x = getDouble(args, "x", player.getX());
                double y = getDouble(args, "y", player.getEyeY());
                double z = getDouble(args, "z", player.getZ());
                player.lookAt(EntityAnchorArgumentType.EntityAnchor.EYES, new Vec3d(x, y, z));
                yield ok("Looking at (" + x + ", " + y + ", " + z + ")");
            }
            case "mc_equip" -> {
                String itemName = getString(args, "itemName", "").toLowerCase();
                for (int i = 0; i < 9; i++) {
                    ItemStack stack = player.getInventory().main.get(i);
                    String id = McVersionCompat.itemId(stack.getItem()).toLowerCase();
                    if (!stack.isEmpty() && (id.equals(itemName) || id.endsWith(":" + itemName))) {
                        player.getInventory().selectedSlot = i;
                        yield ok("Equipped " + id + " in hotbar slot " + i);
                    }
                }
                yield fail("Item not found in hotbar: " + itemName, "ITEM_NOT_FOUND");
            }
            case "mc_activate_block" -> {
                BlockPos pos = new BlockPos(
                        (int) Math.floor(getDouble(args, "x", player.getX())),
                        (int) Math.floor(getDouble(args, "y", player.getY())),
                        (int) Math.floor(getDouble(args, "z", player.getZ()))
                );
                ServerWorld world = McVersionCompat.getPlayerWorld(player);
                BlockHitResult hit = new BlockHitResult(Vec3d.ofCenter(pos), Direction.UP, pos, false);
                var result = player.interactionManager.interactBlock(player, world, player.getMainHandStack(), Hand.MAIN_HAND, hit);
                yield ok("Interacted with block at " + pos.toShortString() + " -> " + result.name());
            }
            case "mc_use_held_item" -> {
                ServerWorld world = McVersionCompat.getPlayerWorld(player);
                var result = player.interactionManager.interactItem(player, world, player.getMainHandStack(), Hand.MAIN_HAND);
                yield ok("Used held item -> " + result.name());
            }
            case "mc_get_block_nbt" -> {
                BlockPos pos = new BlockPos(
                        (int) Math.floor(getDouble(args, "x", player.getX())),
                        (int) Math.floor(getDouble(args, "y", player.getY())),
                        (int) Math.floor(getDouble(args, "z", player.getZ()))
                );
                ServerWorld world = McVersionCompat.getPlayerWorld(player);
                BlockState bs = world.getBlockState(pos);
                BlockEntity be = world.getBlockEntity(pos);
                JsonObject data = new JsonObject();
                data.addProperty("block", McVersionCompat.blockId(bs.getBlock()));
                data.addProperty("state", bs.toString());
                if (be != null) {
                    NbtCompound nbt = McVersionCompat.blockEntityNbt(be, world);
                    data.addProperty("nbt", nbt.toString());
                }
                yield okWithData("Inspected block at " + pos.toShortString(), data);
            }
            case "mc_mod_action" -> {
                String action = getString(args, "action", "");
                JsonObject params = args.has("params") && args.get("params").isJsonObject()
                        ? args.getAsJsonObject("params")
                        : new JsonObject();
                var handler = customModActions.get(action);
                if (handler == null) {
                    yield fail("Custom mod action not registered: " + action, "UNKNOWN_MOD_ACTION");
                }
                yield handler.apply(player, params);
            }
            case "mc_stop" -> ok("Stopped current action.");
            default -> fail(
                    "Tool '" + tool + "' is not yet implemented in the Fabric bridge template; extend PlayerActionExecutor.java or integrate Baritone/Carpet pathing.",
                    "NOT_IMPLEMENTED"
            );
        };
    }

    public static JsonObject ok(String message) {
        JsonObject obj = new JsonObject();
        obj.addProperty("ok", true);
        obj.addProperty("message", message);
        return obj;
    }

    public static JsonObject okWithData(String message, JsonObject data) {
        JsonObject obj = ok(message);
        obj.add("data", data);
        return obj;
    }

    public static JsonObject fail(String message, String errorCode) {
        JsonObject obj = new JsonObject();
        obj.addProperty("ok", false);
        obj.addProperty("message", message);
        obj.addProperty("errorCode", errorCode);
        return obj;
    }

    private static String getString(JsonObject obj, String key, String fallback) {
        return obj != null && obj.has(key) && !obj.get(key).isJsonNull()
                ? obj.get(key).getAsString()
                : fallback;
    }

    private static double getDouble(JsonObject obj, String key, double fallback) {
        return obj != null && obj.has(key) && !obj.get(key).isJsonNull()
                ? obj.get(key).getAsDouble()
                : fallback;
    }
}
