package io.mcgemini.bridge.neoforge;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.core.component.DataComponents;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.ListTag;
import net.minecraft.nbt.NumericTag;
import net.minecraft.nbt.StringTag;
import net.minecraft.nbt.Tag;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.Container;
import net.minecraft.world.InteractionHand;
import net.minecraft.world.InteractionResult;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.entity.player.Inventory;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.component.CustomData;
import net.minecraft.world.item.trading.Merchant;
import net.minecraft.world.item.trading.MerchantOffer;
import net.minecraft.world.item.trading.MerchantOffers;
import net.minecraft.world.level.block.entity.BlockEntity;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.Property;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.world.phys.Vec3;
import net.neoforged.fml.ModList;
import net.neoforged.neoforge.capabilities.Capabilities;
import net.neoforged.neoforge.energy.IEnergyStorage;
import net.neoforged.neoforge.fluids.FluidStack;
import net.neoforged.neoforge.fluids.capability.IFluidHandler;
import net.neoforged.neoforge.items.IItemHandler;
import net.neoforged.neoforge.items.ItemHandlerHelper;

/**
 * Zero-hard-dependency modpack adapter suite for NeoForge 1.21.x.
 * Supports Create (+ addons), Yes Steve Model (YSM), Touhou Little Maid (+ addons),
 * Farmer's Delight & Kaleidoscope Cookery/Tavern, Confluence: Otherworld (+ Terra Curio/Curios),
 * TACZ, Sophisticated Backpacks, NetMusic/Immersive Melodies, and universal Merchant trading.
 */
public final class ModpackAdapters {
    private ModpackAdapters() {}

    public static final String[] ADAPTER_ACTIONS = new String[]{
            "mod_summary",
            "mod_search_items",
            "inspect_entity",
            "create_inspect_kinetic",
            "create_crank",
            "create_wrench",
            "create_depot_transfer",
            "ysm_status",
            "ysm_set_model",
            "ysm_play_anim",
            "maid_list",
            "maid_interact",
            "maid_give",
            "maid_take",
            "cooking_scan",
            "cooking_insert",
            "cooking_take",
            "cooking_cut",
            "confluence_status",
            "confluence_scan",
            "confluence_interact",
            "tacz_inspect",
            "backpack_inspect",
            "music_interact",
    };

    public record AdapterResult(boolean ok, String message, JsonObject data, String errorCode) {
        static AdapterResult ok(String message, JsonObject data) {
            return new AdapterResult(true, message, data, null);
        }

        static AdapterResult fail(String message, String errorCode) {
            return new AdapterResult(false, message, null, errorCode);
        }
    }

    // ==================== Dispatcher ====================

    public static AdapterResult dispatchModAction(
            MinecraftServer server,
            ServerPlayer player,
            String action,
            JsonObject params
    ) {
        String act = action == null ? "" : action.trim().toLowerCase(Locale.ROOT);
        return switch (act) {
            case "mod_summary" -> actionModSummary();
            case "mod_search_items" -> actionSearchItems(params);
            case "inspect_entity" -> actionInspectEntity(player, params);
            case "create_inspect_kinetic" -> actionCreateInspectKinetic(player, params);
            case "create_crank" -> actionCreateCrank(player, params);
            case "create_wrench" -> actionCreateWrench(player, params);
            case "create_depot_transfer" -> actionCreateDepotTransfer(player, params);
            case "ysm_status" -> actionYsmStatus(player);
            case "ysm_set_model" -> actionYsmSetModel(server, player, params);
            case "ysm_play_anim" -> actionYsmPlayAnim(server, player, params);
            case "maid_list" -> actionMaidList(player, params);
            case "maid_interact" -> actionMaidInteract(player, params);
            case "maid_give" -> actionMaidInventoryTransfer(player, params, true);
            case "maid_take" -> actionMaidInventoryTransfer(player, params, false);
            case "cooking_scan" -> actionCookingScan(player, params);
            case "cooking_insert" -> actionCookingTransfer(player, params, "deposit");
            case "cooking_take" -> actionCookingTransfer(player, params, "withdraw");
            case "cooking_cut" -> actionCookingCut(player, params);
            case "confluence_status" -> actionConfluenceStatus(player);
            case "confluence_scan" -> actionConfluenceScan(player, params);
            case "confluence_interact" -> actionConfluenceInteract(player, params);
            case "tacz_inspect" -> actionTaczInspect(player);
            case "backpack_inspect" -> actionBackpackInspect(player, params);
            case "music_interact" -> actionMusicInteract(player, params);
            default -> null;
        };
    }

    // ==================== Universal Entity Inspection & Merchant Trading ====================

    public static JsonObject inspectEntity(Entity entity) {
        JsonObject out = new JsonObject();
        ResourceLocation typeId = BuiltInRegistries.ENTITY_TYPE.getKey(entity.getType());
        out.addProperty("type", typeId.toString());
        out.addProperty("name", entity.getName().getString());
        out.addProperty("uuid", entity.getStringUUID());
        out.addProperty("x", Math.round(entity.getX() * 100.0) / 100.0);
        out.addProperty("y", Math.round(entity.getY() * 100.0) / 100.0);
        out.addProperty("z", Math.round(entity.getZ() * 100.0) / 100.0);
        if (entity instanceof LivingEntity living) {
            out.addProperty("health", Math.round(living.getHealth() * 10.0) / 10.0);
            out.addProperty("maxHealth", Math.round(living.getMaxHealth() * 10.0) / 10.0);
            ItemStack main = living.getMainHandItem();
            if (!main.isEmpty()) {
                out.addProperty("heldItem", BuiltInRegistries.ITEM.getKey(main.getItem()).toString());
            }
        }

        try {
            CompoundTag nbt = new CompoundTag();
            entity.saveWithoutId(nbt);
            JsonObject highlights = new JsonObject();
            for (String key : new String[]{
                    "Owner", "MaidTask", "Favorability", "MaidInSittingPose", "MaidHomeMode",
                    "ModelId", "MaidExp", "MaidBackpackType", "Profession", "VillagerData", "CustomName"
            }) {
                if (nbt.contains(key)) {
                    highlights.add(key, tagToJson(nbt.get(key), 0, 3));
                }
            }
            if (highlights.size() > 0) {
                out.add("highlights", highlights);
            }
        } catch (Exception ignored) {
            // ignore custom NBT edge cases
        }

        IItemHandler inv = entity.getCapability(Capabilities.ItemHandler.ENTITY, null);
        if (inv != null) {
            JsonArray items = new JsonArray();
            for (int i = 0; i < Math.min(inv.getSlots(), 36); i++) {
                ItemStack st = inv.getStackInSlot(i);
                if (st.isEmpty()) continue;
                JsonObject io = new JsonObject();
                io.addProperty("slot", i);
                io.addProperty("item", BuiltInRegistries.ITEM.getKey(st.getItem()).toString());
                io.addProperty("name", st.getHoverName().getString());
                io.addProperty("count", st.getCount());
                items.add(io);
            }
            out.add("inventory", items);
        }
        return out;
    }

    public static AdapterResult tradeNearestMerchant(ServerPlayer player, Integer tradeIndex, int count) {
        List<Entity> merchants = player.serverLevel().getEntities(
                player,
                player.getBoundingBox().inflate(12.0),
                e -> e.isAlive() && e instanceof Merchant
        );
        merchants.sort(Comparator.comparingDouble(e -> e.distanceToSqr(player)));
        if (merchants.isEmpty()) {
            return AdapterResult.fail("No villager or modded merchant NPC found within 12m.", "NOT_FOUND");
        }
        Entity ent = merchants.get(0);
        Merchant merchant = (Merchant) ent;
        MerchantOffers offers = merchant.getOffers();

        JsonArray arr = new JsonArray();
        for (int i = 0; i < offers.size(); i++) {
            MerchantOffer offer = offers.get(i);
            JsonObject o = new JsonObject();
            o.addProperty("index", i);
            o.addProperty("costA", formatStack(offer.getCostA()));
            if (!offer.getCostB().isEmpty()) {
                o.addProperty("costB", formatStack(offer.getCostB()));
            }
            o.addProperty("result", formatStack(offer.getResult()));
            o.addProperty("outOfStock", offer.isOutOfStock());
            arr.add(o);
        }
        JsonObject data = new JsonObject();
        data.addProperty("merchant", ent.getName().getString());
        data.addProperty("type", BuiltInRegistries.ENTITY_TYPE.getKey(ent.getType()).toString());
        data.add("offers", arr);

        if (tradeIndex == null) {
            return AdapterResult.ok("Merchant '" + ent.getName().getString() + "' has " + offers.size() + " offer(s).", data);
        }
        if (tradeIndex < 0 || tradeIndex >= offers.size()) {
            return AdapterResult.fail("Invalid tradeIndex " + tradeIndex + " (available: 0.." + (offers.size() - 1) + ").", "INVALID_ARGS");
        }
        MerchantOffer offer = offers.get(tradeIndex);
        int executed = 0;
        for (int n = 0; n < Math.max(1, Math.min(16, count)); n++) {
            if (offer.isOutOfStock()) break;
            if (!hasEnoughItem(player.getInventory(), offer.getCostA())) break;
            if (!offer.getCostB().isEmpty() && !hasEnoughItem(player.getInventory(), offer.getCostB())) break;
            consumeMatchingStack(player.getInventory(), offer.getCostA());
            if (!offer.getCostB().isEmpty()) {
                consumeMatchingStack(player.getInventory(), offer.getCostB());
            }
            ItemStack reward = offer.assemble();
            if (!player.getInventory().add(reward)) {
                player.drop(reward, false, true);
            }
            merchant.notifyTrade(offer);
            executed++;
        }
        if (executed == 0) {
            return AdapterResult.fail("Could not execute trade #" + tradeIndex + " (missing payment items or out of stock).", "TRADE_FAILED");
        }
        return AdapterResult.ok("Completed trade #" + tradeIndex + " " + executed + " time(s) with " + ent.getName().getString() + ".", data);
    }

    // ==================== 1. Mod Summary, Item Search & Entity Inspector ====================

    private static AdapterResult actionModSummary() {
        ModList mods = ModList.get();
        Map<String, List<String>> ecosystems = new LinkedHashMap<>();
        ecosystems.put("create", List.of("create", "railways", "create_connected", "create_biotech", "createbigcannons", "aeronautics", "offroad", "laowu"));
        ecosystems.put("yes_steve_model", List.of("yes_steve_model"));
        ecosystems.put("touhou_little_maid", List.of("touhou_little_maid", "touhou_little_maid_spell", "touhou_maid_affection", "muhc"));
        ecosystems.put("cooking_delight", List.of("farmersdelight", "kaleidoscope_cookery", "kaleidoscope_tavern", "kaleidoscope_world_liquor", "ends_delight", "oceansdelight", "veggiesdelight", "ramadandelight", "eternalappetite"));
        ecosystems.put("confluence", List.of("confluence", "confluence_magic_lib", "terra_curio", "terra_entity", "curios"));
        ecosystems.put("tacz_guns", List.of("tacz"));
        ecosystems.put("storage_utility", List.of("sophisticatedbackpacks", "sophisticatedcore", "carryon", "netmusic", "immersive_melodies", "lunavia", "naturescompass", "waystones", "ae2", "mekanism"));

        JsonObject detected = new JsonObject();
        List<String> activeGroups = new ArrayList<>();
        for (Map.Entry<String, List<String>> entry : ecosystems.entrySet()) {
            JsonArray found = new JsonArray();
            for (String id : entry.getValue()) {
                if (mods.isLoaded(id)) found.add(id);
            }
            if (found.size() > 0) {
                detected.add(entry.getKey(), found);
                activeGroups.add(entry.getKey() + "(" + found.size() + ")");
            }
        }
        JsonArray actions = new JsonArray();
        for (String a : ADAPTER_ACTIONS) actions.add(a);

        JsonObject data = new JsonObject();
        data.addProperty("totalLoadedMods", mods.size());
        data.add("detectedEcosystems", detected);
        data.add("adapterActions", actions);
        return AdapterResult.ok(
                "Loaded " + mods.size() + " mods. Active supported ecosystems: " + String.join(", ", activeGroups),
                data
        );
    }

    private static AdapterResult actionSearchItems(JsonObject params) {
        String query = getStr(params, "query", getStr(params, "keyword", "")).toLowerCase(Locale.ROOT).trim();
        String namespace = getStr(params, "namespace", getStr(params, "mod", "")).toLowerCase(Locale.ROOT).trim();
        int limit = (int) Math.max(1, Math.min(50, getNum(params, "limit", 25)));
        JsonArray items = new JsonArray();
        for (ResourceLocation id : BuiltInRegistries.ITEM.keySet()) {
            if (!namespace.isEmpty() && !id.getNamespace().toLowerCase(Locale.ROOT).contains(namespace)) continue;
            Item item = BuiltInRegistries.ITEM.get(id);
            String full = id.toString().toLowerCase(Locale.ROOT);
            String display = item.getDescription().getString();
            if (!query.isEmpty() && !full.contains(query) && !display.toLowerCase(Locale.ROOT).contains(query)) continue;
            JsonObject o = new JsonObject();
            o.addProperty("id", id.toString());
            o.addProperty("name", display);
            items.add(o);
            if (items.size() >= limit) break;
        }
        JsonObject data = new JsonObject();
        data.add("items", items);
        return AdapterResult.ok("Found " + items.size() + " item(s) (mod='" + namespace + "', query='" + query + "').", data);
    }

    public static AdapterResult actionInspectEntity(ServerPlayer player, JsonObject params) {
        String filter = getStr(params, "entityName", getStr(params, "name", "")).toLowerCase(Locale.ROOT);
        double radius = Math.max(2, Math.min(32, getNum(params, "radius", 16)));
        List<Entity> ents = player.serverLevel().getEntities(player, player.getBoundingBox().inflate(radius), e -> e != player && e.isAlive());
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
            return AdapterResult.fail("No entity matching '" + filter + "' found within " + (int) radius + "m.", "NOT_FOUND");
        }
        JsonObject info = inspectEntity(target);
        return AdapterResult.ok("Inspected entity " + target.getName().getString() + " (" + info.get("type").getAsString() + ").", info);
    }

    // ==================== 2. Create (机械动力) Adapter ====================

    private static AdapterResult actionCreateInspectKinetic(ServerPlayer player, JsonObject params) {
        if (!ModList.get().isLoaded("create")) {
            return AdapterResult.fail("Create mod is not loaded on this server.", "MOD_NOT_LOADED");
        }
        int radius = (int) Math.max(2, Math.min(24, getNum(params, "radius", 12)));
        ServerLevel level = player.serverLevel();
        BlockPos origin = player.blockPosition();
        JsonArray machines = new JsonArray();
        Set<String> createNs = Set.of("create", "railways", "create_connected", "create_biotech", "createbigcannons", "aeronautics", "offroad", "laowu");

        for (int dx = -radius; dx <= radius && machines.size() < 30; dx++) {
            for (int dy = -6; dy <= 6 && machines.size() < 30; dy++) {
                for (int dz = -radius; dz <= radius && machines.size() < 30; dz++) {
                    BlockPos bp = origin.offset(dx, dy, dz);
                    BlockState st = level.getBlockState(bp);
                    ResourceLocation id = BuiltInRegistries.BLOCK.getKey(st.getBlock());
                    if (!createNs.contains(id.getNamespace())) continue;
                    BlockEntity be = level.getBlockEntity(bp);
                    if (be == null) continue;

                    JsonObject mo = new JsonObject();
                    mo.addProperty("block", id.toString());
                    mo.addProperty("x", bp.getX());
                    mo.addProperty("y", bp.getY());
                    mo.addProperty("z", bp.getZ());
                    try {
                        CompoundTag tag = be.saveWithoutMetadata(level.registryAccess());
                        if (tag.contains("Speed")) mo.addProperty("speedRpm", Math.round(tag.getFloat("Speed") * 10.0) / 10.0);
                        if (tag.contains("Network")) {
                            CompoundTag net = tag.getCompound("Network");
                            if (net.contains("Stress")) mo.addProperty("stressUsed", Math.round(net.getFloat("Stress") * 10.0) / 10.0);
                            if (net.contains("Capacity")) mo.addProperty("stressCapacity", Math.round(net.getFloat("Capacity") * 10.0) / 10.0);
                            if (net.contains("Size")) mo.addProperty("networkSize", net.getInt("Size"));
                        }
                        if (tag.contains("OverStressed")) mo.addProperty("overStressed", tag.getBoolean("OverStressed"));
                    } catch (Exception ignored) {
                        // ignore
                    }
                    IFluidHandler fh = getBlockFluidHandler(level, bp);
                    if (fh != null && fh.getTanks() > 0 && !fh.getFluidInTank(0).isEmpty()) {
                        FluidStack fs = fh.getFluidInTank(0);
                        mo.addProperty("fluid", BuiltInRegistries.FLUID.getKey(fs.getFluid()) + " " + fs.getAmount() + "/" + fh.getTankCapacity(0) + "mB");
                    }
                    IItemHandler ih = getBlockItemHandler(level, bp);
                    if (ih != null) {
                        JsonArray items = readHandlerItems(ih, 12);
                        if (items.size() > 0) mo.add("items", items);
                    }
                    machines.add(mo);
                }
            }
        }
        JsonObject data = new JsonObject();
        data.add("machines", machines);
        return AdapterResult.ok("Inspected " + machines.size() + " Create kinetic/machine block(s) within " + radius + "m.", data);
    }

    private static AdapterResult actionCreateCrank(ServerPlayer player, JsonObject params) {
        BlockPos target = resolveTargetBlock(player, params, "hand_crank", 12);
        if (target == null) {
            return AdapterResult.fail("No create:hand_crank found within 12m.", "BLOCK_NOT_FOUND");
        }
        if (player.position().distanceTo(Vec3.atCenterOf(target)) > 6.5) {
            return AdapterResult.fail("Hand crank at (" + target.toShortString() + ") is > 6.5m away. Walk closer with mc_go_to first.", "OUT_OF_RANGE");
        }
        int turns = (int) Math.max(1, Math.min(12, getNum(params, "turns", 3)));
        InteractionResult last = InteractionResult.PASS;
        for (int i = 0; i < turns; i++) {
            last = interactBlock(player, target, false);
        }
        return AdapterResult.ok("Cranked hand_crank at (" + target.toShortString() + ") " + turns + " time(s) -> " + last.name(), null);
    }

    private static AdapterResult actionCreateWrench(ServerPlayer player, JsonObject params) {
        BlockPos target = resolveTargetBlock(player, params, getStr(params, "block", "create:"), 10);
        if (target == null) {
            return AdapterResult.fail("No target Create block specified or found within 10m.", "BLOCK_NOT_FOUND");
        }
        if (player.position().distanceTo(Vec3.atCenterOf(target)) > 6.5) {
            return AdapterResult.fail("Target at (" + target.toShortString() + ") is > 6.5m away. Move closer with mc_go_to first.", "OUT_OF_RANGE");
        }
        int wrenchSlot = findMatchingItemSlot(player.getInventory(), "wrench");
        if (wrenchSlot >= 0) {
            swapToMainHand(player, wrenchSlot);
        }
        boolean sneak = params.has("sneak") && params.get("sneak").getAsBoolean();
        InteractionResult res = interactBlock(player, target, sneak);
        return AdapterResult.ok(
                "Used " + (wrenchSlot >= 0 ? "wrench" : "hand") + " on (" + target.toShortString() + ", sneak=" + sneak + ") -> " + res.name(),
                inspectBlockCompact(player.serverLevel(), target)
        );
    }

    private static AdapterResult actionCreateDepotTransfer(ServerPlayer player, JsonObject params) {
        String action = getStr(params, "action", "deposit");
        String station = getStr(params, "station", "depot");
        BlockPos pos = resolveTargetBlock(player, params, station, 12);
        if (pos == null) pos = resolveTargetBlock(player, params, "basin", 12);
        if (pos == null) pos = resolveTargetBlock(player, params, "item_vault", 12);
        if (pos == null) {
            return AdapterResult.fail("No Create depot/basin/vault found within 12m.", "BLOCK_NOT_FOUND");
        }
        String item = getStr(params, "item", getStr(params, "itemName", ""));
        int count = (int) Math.max(1, getNum(params, "count", 16));
        return transferWithBlockHandler(player, pos, action, item, count);
    }

    // ==================== 3. Yes Steve Model (YSM) Adapter ====================

    private static AdapterResult actionYsmStatus(ServerPlayer player) {
        boolean loaded = ModList.get().isLoaded("yes_steve_model");
        JsonObject data = new JsonObject();
        data.addProperty("loaded", loaded);
        if (loaded) {
            try {
                CompoundTag nbt = new CompoundTag();
                player.saveWithoutId(nbt);
                if (nbt.contains("neoforge:attachments")) {
                    CompoundTag att = nbt.getCompound("neoforge:attachments");
                    for (String k : att.getAllKeys()) {
                        String kl = k.toLowerCase(Locale.ROOT);
                        if (kl.contains("ysm") || kl.contains("steve") || kl.contains("model")) {
                            data.add(k, tagToJson(att.get(k), 0, 3));
                        }
                    }
                }
            } catch (Exception ignored) {
                // ignore
            }
        }
        return AdapterResult.ok(
                loaded ? "Yes Steve Model (YSM) is active. Use ysm_set_model or ysm_play_anim to change avatar/play animations." : "Yes Steve Model (YSM) is not loaded.",
                data
        );
    }

    private static AdapterResult actionYsmSetModel(MinecraftServer server, ServerPlayer player, JsonObject params) {
        if (!ModList.get().isLoaded("yes_steve_model")) {
            return AdapterResult.fail("Yes Steve Model (YSM) is not loaded on this server.", "MOD_NOT_LOADED");
        }
        String modelId = getStr(params, "modelId", getStr(params, "model", "")).trim();
        String textureId = getStr(params, "textureId", getStr(params, "texture", "default")).trim();
        if (modelId.isEmpty()) {
            return AdapterResult.fail("params.modelId is required for ysm_set_model.", "INVALID_ARGS");
        }
        String cmd = "ysm model set " + player.getName().getString() + " " + modelId + " " + textureId;
        server.getCommands().performPrefixedCommand(server.createCommandSourceStack().withSuppressedOutput(), cmd);
        return AdapterResult.ok("Switched YSM model via /" + cmd, null);
    }

    private static AdapterResult actionYsmPlayAnim(MinecraftServer server, ServerPlayer player, JsonObject params) {
        if (!ModList.get().isLoaded("yes_steve_model")) {
            return AdapterResult.fail("Yes Steve Model (YSM) is not loaded on this server.", "MOD_NOT_LOADED");
        }
        String anim = getStr(params, "animation", getStr(params, "anim", "")).trim();
        if (anim.isEmpty()) {
            return AdapterResult.fail("params.animation is required for ysm_play_anim.", "INVALID_ARGS");
        }
        String cmd = "ysm play " + player.getName().getString() + " " + anim;
        server.getCommands().performPrefixedCommand(server.createCommandSourceStack().withSuppressedOutput(), cmd);
        return AdapterResult.ok("Played YSM animation via /" + cmd, null);
    }

    // ==================== 4. Touhou Little Maid (车万女仆) Adapter ====================

    private static AdapterResult actionMaidList(ServerPlayer player, JsonObject params) {
        if (!ModList.get().isLoaded("touhou_little_maid")) {
            return AdapterResult.fail("Touhou Little Maid mod is not loaded on this server.", "MOD_NOT_LOADED");
        }
        double radius = Math.max(4, Math.min(48, getNum(params, "radius", 32)));
        List<Entity> maids = findEntitiesByNamespace(player.serverLevel(), player, radius, "touhou_little_maid");
        JsonArray arr = new JsonArray();
        for (Entity maid : maids) {
            JsonObject mo = inspectEntity(maid);
            mo.addProperty("distance", Math.round(maid.distanceTo(player) * 10.0) / 10.0);
            arr.add(mo);
        }
        JsonObject data = new JsonObject();
        data.add("maids", arr);
        return AdapterResult.ok("Found " + arr.size() + " Touhou Little Maid entity(ies) within " + (int) radius + "m.", data);
    }

    private static AdapterResult actionMaidInteract(ServerPlayer player, JsonObject params) {
        if (!ModList.get().isLoaded("touhou_little_maid")) {
            return AdapterResult.fail("Touhou Little Maid mod is not loaded on this server.", "MOD_NOT_LOADED");
        }
        String nameFilter = getStr(params, "name", "").toLowerCase(Locale.ROOT);
        List<Entity> maids = findEntitiesByNamespace(player.serverLevel(), player, 16, "touhou_little_maid");
        Entity target = null;
        for (Entity m : maids) {
            if (nameFilter.isEmpty() || m.getName().getString().toLowerCase(Locale.ROOT).contains(nameFilter)) {
                target = m;
                break;
            }
        }
        if (target == null) {
            return AdapterResult.fail("No Touhou Little Maid found within 16m.", "NOT_FOUND");
        }
        String itemHint = getStr(params, "item", "");
        if (!itemHint.isEmpty()) {
            int slot = findMatchingItemSlot(player.getInventory(), itemHint);
            if (slot >= 0) swapToMainHand(player, slot);
        }
        boolean sneak = params.has("sneak") && params.get("sneak").getAsBoolean();
        InteractionResult res = interactEntity(player, target, sneak);
        if (player.containerMenu != player.inventoryMenu) player.closeContainer();
        return AdapterResult.ok("Interacted with maid '" + target.getName().getString() + "' (sneak=" + sneak + ") -> " + res.name(), inspectEntity(target));
    }

    private static AdapterResult actionMaidInventoryTransfer(ServerPlayer player, JsonObject params, boolean giveToMaid) {
        if (!ModList.get().isLoaded("touhou_little_maid")) {
            return AdapterResult.fail("Touhou Little Maid mod is not loaded on this server.", "MOD_NOT_LOADED");
        }
        String nameFilter = getStr(params, "name", "").toLowerCase(Locale.ROOT);
        String itemFilter = getStr(params, "item", getStr(params, "itemName", "")).toLowerCase(Locale.ROOT);
        int count = (int) Math.max(1, getNum(params, "count", 16));
        List<Entity> maids = findEntitiesByNamespace(player.serverLevel(), player, 12, "touhou_little_maid");
        Entity maid = null;
        for (Entity m : maids) {
            if (nameFilter.isEmpty() || m.getName().getString().toLowerCase(Locale.ROOT).contains(nameFilter)) {
                maid = m;
                break;
            }
        }
        if (maid == null) return AdapterResult.fail("No Touhou Little Maid within 12m.", "NOT_FOUND");
        IItemHandler maidInv = maid.getCapability(Capabilities.ItemHandler.ENTITY, null);
        if (maidInv == null) {
            return AdapterResult.fail("Maid does not expose an accessible backpack capability.", "NO_INVENTORY");
        }

        Inventory inv = player.getInventory();
        int moved = 0;
        if (giveToMaid) {
            for (int i = 0; i < inv.items.size() && moved < count; i++) {
                ItemStack st = inv.getItem(i);
                if (st.isEmpty()) continue;
                String id = BuiltInRegistries.ITEM.getKey(st.getItem()).toString().toLowerCase(Locale.ROOT);
                if (!itemFilter.isEmpty() && !id.contains(itemFilter)) continue;
                int take = Math.min(st.getCount(), count - moved);
                ItemStack rem = ItemHandlerHelper.insertItemStacked(maidInv, st.copyWithCount(take), false);
                int ins = take - rem.getCount();
                if (ins > 0) {
                    st.shrink(ins);
                    moved += ins;
                }
            }
            return moved > 0
                    ? AdapterResult.ok("Gave " + moved + "x item(s) to maid '" + maid.getName().getString() + "'.", inspectEntity(maid))
                    : AdapterResult.fail("Could not give '" + itemFilter + "' to maid (missing item or backpack full).", "TRANSFER_NONE");
        } else {
            for (int i = 0; i < maidInv.getSlots() && moved < count; i++) {
                ItemStack st = maidInv.getStackInSlot(i);
                if (st.isEmpty()) continue;
                String id = BuiltInRegistries.ITEM.getKey(st.getItem()).toString().toLowerCase(Locale.ROOT);
                if (!itemFilter.isEmpty() && !id.contains(itemFilter)) continue;
                ItemStack extracted = maidInv.extractItem(i, count - moved, false);
                if (!extracted.isEmpty()) {
                    moved += extracted.getCount();
                    if (!inv.add(extracted)) player.drop(extracted, false, true);
                }
            }
            return moved > 0
                    ? AdapterResult.ok("Took " + moved + "x item(s) from maid '" + maid.getName().getString() + "'.", inspectEntity(maid))
                    : AdapterResult.fail("No item matching '" + itemFilter + "' found in maid backpack.", "ITEM_NOT_FOUND");
        }
    }

    // ==================== 5. Farmer's Delight & Kaleidoscope Cookery Adapter ====================

    private static AdapterResult actionCookingScan(ServerPlayer player, JsonObject params) {
        int radius = (int) Math.max(2, Math.min(20, getNum(params, "radius", 12)));
        ServerLevel level = player.serverLevel();
        BlockPos origin = player.blockPosition();
        JsonArray stations = new JsonArray();
        for (int dx = -radius; dx <= radius && stations.size() < 24; dx++) {
            for (int dy = -5; dy <= 5 && stations.size() < 24; dy++) {
                for (int dz = -radius; dz <= radius && stations.size() < 24; dz++) {
                    BlockPos bp = origin.offset(dx, dy, dz);
                    BlockState st = level.getBlockState(bp);
                    if (st.isAir()) continue;
                    String id = BuiltInRegistries.BLOCK.getKey(st.getBlock()).toString().toLowerCase(Locale.ROOT);
                    boolean isCook = id.contains("cooking_pot") || id.contains("skillet") || id.contains("stove")
                            || id.contains("cutting_board") || id.contains("chopping_board")
                            || id.contains("kaleidoscope_cookery:") || id.contains("kaleidoscope_tavern:")
                            || id.contains("kaleidoscope_world_liquor:")
                            || id.contains("smoker") || id.contains("campfire") || id.contains("furnace");
                    if (!isCook) continue;
                    stations.add(inspectBlockCompact(level, bp));
                }
            }
        }
        JsonObject data = new JsonObject();
        data.add("stations", stations);
        return AdapterResult.ok("Found " + stations.size() + " cooking/brewing station(s) within " + radius + "m.", data);
    }

    private static AdapterResult actionCookingTransfer(ServerPlayer player, JsonObject params, String dir) {
        String stationFilter = getStr(params, "station", "pot");
        BlockPos pos = resolveTargetBlock(player, params, stationFilter, 12);
        if (pos == null) pos = resolveTargetBlock(player, params, "stove", 12);
        if (pos == null) pos = resolveTargetBlock(player, params, "barrel", 12);
        if (pos == null) {
            return AdapterResult.fail("No cooking station matching '" + stationFilter + "' found within 12m.", "BLOCK_NOT_FOUND");
        }
        String item = getStr(params, "item", getStr(params, "itemName", ""));
        int count = (int) Math.max(1, getNum(params, "count", 1));
        return transferWithBlockHandler(player, pos, dir, item, count);
    }

    private static AdapterResult actionCookingCut(ServerPlayer player, JsonObject params) {
        BlockPos board = resolveTargetBlock(player, params, "cutting_board", 12);
        if (board == null) board = resolveTargetBlock(player, params, "chopping_board", 12);
        if (board == null) {
            return AdapterResult.fail("No cutting_board / chopping_board found within 12m.", "BLOCK_NOT_FOUND");
        }
        String ingredient = getStr(params, "item", getStr(params, "ingredient", ""));
        if (!ingredient.isEmpty()) {
            int ingSlot = findMatchingItemSlot(player.getInventory(), ingredient);
            if (ingSlot >= 0) {
                swapToMainHand(player, ingSlot);
                interactBlock(player, board, false);
            }
        }
        int knifeSlot = findMatchingItemSlot(player.getInventory(), "knife");
        if (knifeSlot < 0) knifeSlot = findMatchingItemSlot(player.getInventory(), "cleaver");
        if (knifeSlot >= 0) {
            swapToMainHand(player, knifeSlot);
        }
        InteractionResult res = interactBlock(player, board, false);
        return AdapterResult.ok("Used cutting board at (" + board.toShortString() + ") -> " + res.name(), inspectBlockCompact(player.serverLevel(), board));
    }

    // ==================== 6. Confluence: Otherworld (汇流来世) Adapter ====================

    private static AdapterResult actionConfluenceStatus(ServerPlayer player) {
        boolean conf = ModList.get().isLoaded("confluence") || ModList.get().isLoaded("confluence_magic_lib");
        boolean terraCurio = ModList.get().isLoaded("terra_curio");
        boolean curios = ModList.get().isLoaded("curios");
        JsonObject data = new JsonObject();
        data.addProperty("confluenceLoaded", conf);
        data.addProperty("terraCurioLoaded", terraCurio);
        data.addProperty("curiosLoaded", curios);
        try {
            CompoundTag nbt = new CompoundTag();
            player.saveWithoutId(nbt);
            JsonObject stats = new JsonObject();
            if (nbt.contains("neoforge:attachments")) {
                CompoundTag att = nbt.getCompound("neoforge:attachments");
                for (String key : att.getAllKeys()) {
                    String kl = key.toLowerCase(Locale.ROOT);
                    if (kl.contains("confluence") || kl.contains("terra") || kl.contains("mana") || kl.contains("curio")) {
                        stats.add(key, tagToJson(att.get(key), 0, 3));
                    }
                }
            }
            data.add("attachments", stats);
        } catch (Exception ignored) {
            // ignore
        }
        return AdapterResult.ok(
                conf || terraCurio
                        ? "Confluence/TerraCurio detected! Read mana/life/curio attachments."
                        : "Confluence: Otherworld is not loaded on this server (adapter ready once installed).",
                data
        );
    }

    private static AdapterResult actionConfluenceScan(ServerPlayer player, JsonObject params) {
        int radius = (int) Math.max(4, Math.min(32, getNum(params, "radius", 20)));
        ServerLevel level = player.serverLevel();
        BlockPos origin = player.blockPosition();
        JsonArray blocks = new JsonArray();
        for (int dx = -radius; dx <= radius && blocks.size() < 24; dx++) {
            for (int dy = -8; dy <= 8 && blocks.size() < 24; dy++) {
                for (int dz = -radius; dz <= radius && blocks.size() < 24; dz++) {
                    BlockPos bp = origin.offset(dx, dy, dz);
                    ResourceLocation id = BuiltInRegistries.BLOCK.getKey(level.getBlockState(bp).getBlock());
                    String ns = id.getNamespace().toLowerCase(Locale.ROOT);
                    if (!ns.contains("confluence") && !ns.contains("terra")) continue;
                    String path = id.getPath().toLowerCase(Locale.ROOT);
                    if (path.contains("altar") || path.contains("chest") || path.contains("pot") || path.contains("heart")
                            || path.contains("ore") || path.contains("bench") || path.contains("anvil") || path.contains("herb")
                            || path.contains("crystal") || path.contains("statue")) {
                        JsonObject bo = new JsonObject();
                        bo.addProperty("block", id.toString());
                        bo.addProperty("x", bp.getX());
                        bo.addProperty("y", bp.getY());
                        bo.addProperty("z", bp.getZ());
                        blocks.add(bo);
                    }
                }
            }
        }
        List<Entity> npcs = findEntitiesByNamespace(level, player, radius, "terra");
        npcs.addAll(findEntitiesByNamespace(level, player, radius, "confluence"));
        JsonArray entArr = new JsonArray();
        for (Entity e : npcs) {
            entArr.add(inspectEntity(e));
            if (entArr.size() >= 15) break;
        }
        JsonObject data = new JsonObject();
        data.add("blocks", blocks);
        data.add("entities", entArr);
        return AdapterResult.ok("Scanned " + blocks.size() + " Confluence block(s) and " + entArr.size() + " entity(ies) within " + radius + "m.", data);
    }

    private static AdapterResult actionConfluenceInteract(ServerPlayer player, JsonObject params) {
        String filter = getStr(params, "target", "").toLowerCase(Locale.ROOT);
        List<Entity> ents = findEntitiesByNamespace(player.serverLevel(), player, 16, "terra");
        ents.addAll(findEntitiesByNamespace(player.serverLevel(), player, 16, "confluence"));
        for (Entity e : ents) {
            if (filter.isEmpty() || e.getName().getString().toLowerCase(Locale.ROOT).contains(filter)) {
                InteractionResult res = interactEntity(player, e, false);
                if (player.containerMenu != player.inventoryMenu) player.closeContainer();
                return AdapterResult.ok("Interacted with Confluence entity '" + e.getName().getString() + "' -> " + res.name(), inspectEntity(e));
            }
        }
        BlockPos station = resolveTargetBlock(player, params, filter.isEmpty() ? "confluence:" : filter, 12);
        if (station != null) {
            InteractionResult res = interactBlock(player, station, false);
            return AdapterResult.ok("Interacted with Confluence block at (" + station.toShortString() + ") -> " + res.name(), inspectBlockCompact(player.serverLevel(), station));
        }
        return AdapterResult.fail("No matching Confluence NPC or block found within range.", "NOT_FOUND");
    }

    // ==================== 7. TACZ, Sophisticated Backpacks & Music Adapters ====================

    private static AdapterResult actionTaczInspect(ServerPlayer player) {
        boolean loaded = ModList.get().isLoaded("tacz");
        JsonArray guns = new JsonArray();
        Inventory inv = player.getInventory();
        for (int i = 0; i < inv.items.size(); i++) {
            ItemStack st = inv.getItem(i);
            if (st.isEmpty()) continue;
            String id = BuiltInRegistries.ITEM.getKey(st.getItem()).toString();
            if (!id.startsWith("tacz:")) continue;
            JsonObject go = new JsonObject();
            go.addProperty("slot", i);
            go.addProperty("item", id);
            go.addProperty("name", st.getHoverName().getString());
            go.addProperty("count", st.getCount());
            CustomData cd = st.get(DataComponents.CUSTOM_DATA);
            if (cd != null) {
                go.add("customData", tagToJson(cd.copyTag(), 0, 3));
            }
            guns.add(go);
        }
        JsonObject data = new JsonObject();
        data.addProperty("taczLoaded", loaded);
        data.add("taczItems", guns);
        return AdapterResult.ok("TACZ loaded=" + loaded + ", found " + guns.size() + " TACZ item(s) in inventory.", data);
    }

    private static AdapterResult actionBackpackInspect(ServerPlayer player, JsonObject params) {
        JsonArray worldBackpacks = new JsonArray();
        BlockPos bp = resolveTargetBlock(player, params, "backpack", 12);
        if (bp != null) {
            worldBackpacks.add(inspectBlockCompact(player.serverLevel(), bp));
        }
        JsonArray invBackpacks = new JsonArray();
        Inventory inv = player.getInventory();
        for (int i = 0; i < inv.items.size(); i++) {
            ItemStack st = inv.getItem(i);
            if (st.isEmpty()) continue;
            String id = BuiltInRegistries.ITEM.getKey(st.getItem()).toString();
            if (!id.contains("backpack")) continue;
            JsonObject bo = new JsonObject();
            bo.addProperty("slot", i);
            bo.addProperty("item", id);
            IItemHandler cap = st.getCapability(Capabilities.ItemHandler.ITEM);
            if (cap != null) {
                bo.add("items", readHandlerItems(cap, 36));
                bo.addProperty("totalSlots", cap.getSlots());
            }
            invBackpacks.add(bo);
        }
        JsonObject data = new JsonObject();
        data.add("inventoryBackpacks", invBackpacks);
        data.add("nearbyWorldBackpacks", worldBackpacks);
        return AdapterResult.ok(
                "Found " + invBackpacks.size() + " backpack(s) in inventory and " + worldBackpacks.size() + " nearby placed backpack(s).",
                data
        );
    }

    private static AdapterResult actionMusicInteract(ServerPlayer player, JsonObject params) {
        BlockPos playerBlock = resolveTargetBlock(player, params, "netmusic:", 12);
        if (playerBlock == null) playerBlock = resolveTargetBlock(player, params, "jukebox", 12);
        if (playerBlock != null) {
            InteractionResult res = interactBlock(player, playerBlock, false);
            return AdapterResult.ok("Interacted with music block at (" + playerBlock.toShortString() + ") -> " + res.name(), inspectBlockCompact(player.serverLevel(), playerBlock));
        }
        int instSlot = findMatchingItemSlot(player.getInventory(), "immersive_melodies:");
        if (instSlot >= 0) {
            swapToMainHand(player, instSlot);
            InteractionResult res = player.gameMode.useItem(player, player.serverLevel(), player.getMainHandItem(), InteractionHand.MAIN_HAND);
            return AdapterResult.ok("Used musical instrument " + BuiltInRegistries.ITEM.getKey(player.getMainHandItem().getItem()) + " -> " + res.name(), null);
        }
        return AdapterResult.fail("No NetMusic player / jukebox nearby or Immersive Melodies instrument in inventory.", "NOT_FOUND");
    }

    // ==================== Shared Utility Helpers ====================

    private static JsonObject inspectBlockCompact(ServerLevel level, BlockPos pos) {
        BlockState state = level.getBlockState(pos);
        JsonObject out = new JsonObject();
        out.addProperty("block", BuiltInRegistries.BLOCK.getKey(state.getBlock()).toString());
        out.addProperty("x", pos.getX());
        out.addProperty("y", pos.getY());
        out.addProperty("z", pos.getZ());
        JsonObject props = new JsonObject();
        for (Property<?> p : state.getProperties()) {
            props.addProperty(p.getName(), String.valueOf(state.getValue(p)));
        }
        if (props.size() > 0) out.add("properties", props);
        IItemHandler ih = getBlockItemHandler(level, pos);
        if (ih != null) {
            out.add("items", readHandlerItems(ih, 24));
        }
        IFluidHandler fh = getBlockFluidHandler(level, pos);
        if (fh != null) {
            JsonArray fluids = new JsonArray();
            for (int i = 0; i < Math.min(fh.getTanks(), 6); i++) {
                FluidStack fs = fh.getFluidInTank(i);
                if (!fs.isEmpty()) {
                    fluids.add(BuiltInRegistries.FLUID.getKey(fs.getFluid()) + " " + fs.getAmount() + "/" + fh.getTankCapacity(i) + "mB");
                }
            }
            if (fluids.size() > 0) out.add("fluids", fluids);
        }
        IEnergyStorage es = getBlockEnergyHandler(level, pos);
        if (es != null) {
            out.addProperty("energy", es.getEnergyStored() + "/" + es.getMaxEnergyStored() + " FE");
        }
        return out;
    }

    private static JsonArray readHandlerItems(IItemHandler ih, int maxItems) {
        JsonArray arr = new JsonArray();
        for (int i = 0; i < ih.getSlots() && arr.size() < maxItems; i++) {
            ItemStack st = ih.getStackInSlot(i);
            if (st.isEmpty()) continue;
            JsonObject o = new JsonObject();
            o.addProperty("slot", i);
            o.addProperty("item", BuiltInRegistries.ITEM.getKey(st.getItem()).toString());
            o.addProperty("count", st.getCount());
            arr.add(o);
        }
        return arr;
    }

    public static AdapterResult transferWithBlockHandler(ServerPlayer player, BlockPos pos, String action, String itemFilter, int count) {
        ServerLevel level = player.serverLevel();
        IItemHandler ih = getBlockItemHandler(level, pos);
        if (ih == null) {
            BlockEntity be = level.getBlockEntity(pos);
            if (be instanceof Container cont) {
                ih = new net.neoforged.neoforge.items.wrapper.InvWrapper(cont);
            }
        }
        if (ih == null) {
            return AdapterResult.fail("Block at (" + pos.toShortString() + ") does not expose an item handler.", "NO_INVENTORY");
        }
        String filter = itemFilter == null ? "" : itemFilter.trim().toLowerCase(Locale.ROOT);
        Inventory inv = player.getInventory();
        int moved = 0;
        if ("deposit".equalsIgnoreCase(action)) {
            for (int i = 0; i < inv.items.size() && moved < count; i++) {
                ItemStack st = inv.getItem(i);
                if (st.isEmpty()) continue;
                String id = BuiltInRegistries.ITEM.getKey(st.getItem()).toString().toLowerCase(Locale.ROOT);
                if (!filter.isEmpty() && !id.contains(filter)) continue;
                int take = Math.min(st.getCount(), count - moved);
                ItemStack rem = ItemHandlerHelper.insertItemStacked(ih, st.copyWithCount(take), false);
                int ins = take - rem.getCount();
                if (ins > 0) {
                    st.shrink(ins);
                    moved += ins;
                }
            }
            return moved > 0
                    ? AdapterResult.ok("Deposited " + moved + "x item(s) into (" + pos.toShortString() + ").", inspectBlockCompact(level, pos))
                    : AdapterResult.fail("Could not deposit '" + filter + "' into (" + pos.toShortString() + ").", "TRANSFER_NONE");
        } else {
            for (int i = 0; i < ih.getSlots() && moved < count; i++) {
                ItemStack st = ih.getStackInSlot(i);
                if (st.isEmpty()) continue;
                String id = BuiltInRegistries.ITEM.getKey(st.getItem()).toString().toLowerCase(Locale.ROOT);
                if (!filter.isEmpty() && !id.contains(filter)) continue;
                ItemStack extracted = ih.extractItem(i, count - moved, false);
                if (!extracted.isEmpty()) {
                    moved += extracted.getCount();
                    if (!inv.add(extracted)) player.drop(extracted, false, true);
                }
            }
            return moved > 0
                    ? AdapterResult.ok("Withdrew " + moved + "x item(s) from (" + pos.toShortString() + ").", inspectBlockCompact(level, pos))
                    : AdapterResult.fail("No item matching '" + filter + "' found in (" + pos.toShortString() + ").", "ITEM_NOT_FOUND");
        }
    }

    private static InteractionResult interactBlock(ServerPlayer player, BlockPos pos, boolean sneak) {
        ServerLevel level = player.serverLevel();
        Vec3 center = Vec3.atCenterOf(pos);
        if (player instanceof GeminiBotPlayer bot) bot.lookAtPos(center);
        boolean prevShift = player.isShiftKeyDown();
        if (sneak) player.setShiftKeyDown(true);
        try {
            BlockHitResult hit = new BlockHitResult(center, Direction.UP, pos, false);
            player.swing(InteractionHand.MAIN_HAND, true);
            InteractionResult res = player.gameMode.useItemOn(player, level, player.getMainHandItem(), InteractionHand.MAIN_HAND, hit);
            if (!res.consumesAction() && !sneak) {
                res = level.getBlockState(pos).useWithoutItem(level, player, hit);
            }
            return res;
        } finally {
            if (sneak) player.setShiftKeyDown(prevShift);
        }
    }

    private static InteractionResult interactEntity(ServerPlayer player, Entity target, boolean sneak) {
        if (player instanceof GeminiBotPlayer bot) bot.lookAtPos(target.getEyePosition());
        boolean prevShift = player.isShiftKeyDown();
        if (sneak) player.setShiftKeyDown(true);
        try {
            player.swing(InteractionHand.MAIN_HAND, true);
            return player.interactOn(target, InteractionHand.MAIN_HAND);
        } finally {
            if (sneak) player.setShiftKeyDown(prevShift);
        }
    }

    private static IItemHandler getBlockItemHandler(ServerLevel level, BlockPos pos) {
        IItemHandler h = level.getCapability(Capabilities.ItemHandler.BLOCK, pos, null);
        if (h != null) return h;
        for (Direction d : Direction.values()) {
            h = level.getCapability(Capabilities.ItemHandler.BLOCK, pos, d);
            if (h != null) return h;
        }
        return null;
    }

    private static IFluidHandler getBlockFluidHandler(ServerLevel level, BlockPos pos) {
        IFluidHandler h = level.getCapability(Capabilities.FluidHandler.BLOCK, pos, null);
        if (h != null) return h;
        for (Direction d : Direction.values()) {
            h = level.getCapability(Capabilities.FluidHandler.BLOCK, pos, d);
            if (h != null) return h;
        }
        return null;
    }

    private static IEnergyStorage getBlockEnergyHandler(ServerLevel level, BlockPos pos) {
        IEnergyStorage h = level.getCapability(Capabilities.EnergyStorage.BLOCK, pos, null);
        if (h != null) return h;
        for (Direction d : Direction.values()) {
            h = level.getCapability(Capabilities.EnergyStorage.BLOCK, pos, d);
            if (h != null) return h;
        }
        return null;
    }

    private static List<Entity> findEntitiesByNamespace(ServerLevel level, ServerPlayer player, double radius, String nsContains) {
        String key = nsContains.toLowerCase(Locale.ROOT);
        List<Entity> list = level.getEntities(player, player.getBoundingBox().inflate(radius), e -> {
            if (!e.isAlive()) return false;
            return BuiltInRegistries.ENTITY_TYPE.getKey(e.getType()).toString().toLowerCase(Locale.ROOT).contains(key);
        });
        list.sort(Comparator.comparingDouble(e -> e.distanceToSqr(player)));
        return list;
    }

    private static BlockPos resolveTargetBlock(ServerPlayer player, JsonObject params, String fallbackFilter, int maxDist) {
        if (params != null && params.has("x") && params.has("y") && params.has("z")) {
            return new BlockPos(
                    (int) Math.floor(getNum(params, "x", 0)),
                    (int) Math.floor(getNum(params, "y", 0)),
                    (int) Math.floor(getNum(params, "z", 0))
            );
        }
        ServerLevel level = player.serverLevel();
        BlockPos origin = player.blockPosition();
        String filter = fallbackFilter == null ? "" : fallbackFilter.toLowerCase(Locale.ROOT);
        BlockPos best = null;
        double bestDist = Double.MAX_VALUE;
        for (int dx = -maxDist; dx <= maxDist; dx++) {
            for (int dy = -6; dy <= 6; dy++) {
                for (int dz = -maxDist; dz <= maxDist; dz++) {
                    BlockPos bp = origin.offset(dx, dy, dz);
                    BlockState st = level.getBlockState(bp);
                    if (st.isAir()) continue;
                    String id = BuiltInRegistries.BLOCK.getKey(st.getBlock()).toString().toLowerCase(Locale.ROOT);
                    if (id.contains(filter)) {
                        double d = bp.distSqr(origin);
                        if (d < bestDist) {
                            bestDist = d;
                            best = bp.immutable();
                        }
                    }
                }
            }
        }
        return best;
    }

    private static int findMatchingItemSlot(Inventory inv, String filter) {
        String f = filter == null ? "" : filter.trim().toLowerCase(Locale.ROOT);
        for (int i = 0; i < inv.items.size(); i++) {
            ItemStack st = inv.getItem(i);
            if (st.isEmpty()) continue;
            String id = BuiltInRegistries.ITEM.getKey(st.getItem()).toString().toLowerCase(Locale.ROOT);
            if (f.isEmpty() || id.contains(f)) return i;
        }
        return -1;
    }

    private static void swapToMainHand(ServerPlayer player, int slot) {
        Inventory inv = player.getInventory();
        if (slot < 9) {
            inv.selected = slot;
        } else {
            ItemStack cur = inv.getItem(inv.selected);
            inv.setItem(inv.selected, inv.getItem(slot));
            inv.setItem(slot, cur);
        }
    }

    private static String formatStack(ItemStack st) {
        if (st == null || st.isEmpty()) return "empty";
        return st.getCount() + "x " + BuiltInRegistries.ITEM.getKey(st.getItem());
    }

    private static boolean hasEnoughItem(Inventory inv, ItemStack required) {
        if (required.isEmpty()) return true;
        int total = 0;
        for (int i = 0; i < inv.items.size(); i++) {
            ItemStack st = inv.getItem(i);
            if (!st.isEmpty() && st.is(required.getItem())) total += st.getCount();
        }
        return total >= required.getCount();
    }

    private static void consumeMatchingStack(Inventory inv, ItemStack required) {
        int rem = required.getCount();
        for (int i = 0; i < inv.items.size() && rem > 0; i++) {
            ItemStack st = inv.getItem(i);
            if (!st.isEmpty() && st.is(required.getItem())) {
                int take = Math.min(rem, st.getCount());
                st.shrink(take);
                rem -= take;
            }
        }
    }

    private static JsonElement tagToJson(Tag tag, int depth, int maxDepth) {
        if (tag == null) return new JsonPrimitive("null");
        if (depth >= maxDepth) {
            String s = tag.getAsString();
            return new JsonPrimitive(s.length() > 80 ? s.substring(0, 80) + "..." : s);
        }
        if (tag instanceof NumericTag num) return new JsonPrimitive(num.getAsNumber());
        if (tag instanceof StringTag str) {
            String s = str.getAsString();
            return new JsonPrimitive(s.length() > 140 ? s.substring(0, 140) + "..." : s);
        }
        if (tag instanceof CompoundTag comp) {
            JsonObject obj = new JsonObject();
            int count = 0;
            for (String key : comp.getAllKeys()) {
                if (count++ >= 24) break;
                obj.add(key, tagToJson(comp.get(key), depth + 1, maxDepth));
            }
            return obj;
        }
        if (tag instanceof ListTag list) {
            JsonArray arr = new JsonArray();
            for (int i = 0; i < Math.min(list.size(), 16); i++) {
                arr.add(tagToJson(list.get(i), depth + 1, maxDepth));
            }
            return arr;
        }
        return new JsonPrimitive(tag.getAsString());
    }

    private static String getStr(JsonObject o, String key, String fallback) {
        return o != null && o.has(key) && !o.get(key).isJsonNull() ? o.get(key).getAsString() : fallback;
    }

    private static double getNum(JsonObject o, String key, double fallback) {
        if (o == null || !o.has(key) || o.get(key).isJsonNull()) return fallback;
        try {
            return o.get(key).getAsDouble();
        } catch (Exception e) {
            return fallback;
        }
    }
}
