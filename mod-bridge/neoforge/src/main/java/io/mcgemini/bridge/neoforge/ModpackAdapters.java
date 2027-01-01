package io.mcgemini.bridge.neoforge;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;
import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.function.Supplier;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.core.component.DataComponents;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.ListTag;
import net.minecraft.nbt.NumericTag;
import net.minecraft.nbt.StringTag;
import net.minecraft.nbt.Tag;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.util.Mth;
import net.minecraft.world.Container;
import net.minecraft.world.InteractionHand;
import net.minecraft.world.InteractionResult;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.entity.player.Inventory;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.component.CustomData;
import net.minecraft.world.item.trading.Merchant;
import net.minecraft.world.item.trading.MerchantOffer;
import net.minecraft.world.item.trading.MerchantOffers;
import net.minecraft.world.level.Level;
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

    /** Toggled by BridgeConfig (`adaptMode = "runtime_probe"` or `enableRuntimeProbe = true`). */
    public static volatile boolean RUNTIME_PROBE_ENABLED = false;

    public static final String[] ADAPTER_ACTIONS = new String[]{
            "mod_summary",
            "mod_search_items",
            "mod_probe_api",
            "mod_invoke_safe",
            "auto_pack_manifest",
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
            "tacz_shoot",
            "tacz_reload",
            "tacz_bolt",
            "tacz_fire_mode",
            "irons_status",
            "irons_cast",
            "slashblade_status",
            "slashblade_art",
            "revive_status",
            "revive_player",
            "revive_give_up",
            "bd_list",
            "bd_take",
            "bd_store",
            "ftb_quests_status",
            "ftb_quests_claim",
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
            case "mod_probe_api" -> actionModProbeApi(player, params);
            case "mod_invoke_safe" -> actionModInvokeSafe(player, params);
            case "auto_pack_manifest" -> dispatchAutoGenerated(server, player, "auto_pack_manifest", params);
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
            case "tacz_shoot" -> actionTaczShoot(player, params);
            case "tacz_reload" -> actionTaczReload(player);
            case "tacz_bolt" -> actionTaczBolt(player);
            case "tacz_fire_mode" -> actionTaczFireMode(player);
            case "irons_status" -> actionIronsStatus(player);
            case "irons_cast" -> actionIronsCast(player, params);
            case "slashblade_status" -> actionSlashBladeStatus(player);
            case "slashblade_art" -> actionSlashBladeArt(player, params);
            case "revive_status" -> actionReviveStatus(player, params);
            case "revive_player" -> actionRevivePlayer(player, params);
            case "revive_give_up" -> actionReviveGiveUp(player, params);
            case "bd_list" -> actionBdList(player, params);
            case "bd_take" -> actionBdTake(player, params);
            case "bd_store" -> actionBdStore(player, params);
            case "ftb_quests_status" -> actionFtbQuestsStatus(player, params);
            case "ftb_quests_claim" -> actionFtbQuestsClaim(player, params);
            case "backpack_inspect" -> actionBackpackInspect(player, params);
            case "music_interact" -> actionMusicInteract(player, params);
            default -> dispatchAutoGenerated(server, player, act, params);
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
        ecosystems.put("touhou_little_maid", List.of("touhou_little_maid", "touhou_little_maid_spell", "touhou_maid_affection", "true_power_of_maid", "muhc"));
        ecosystems.put("cooking_delight", List.of("farmersdelight", "culturaldelights", "mynethersdelight", "kaleidoscope_cookery", "kaleidoscope_tavern", "kaleidoscope_world_liquor", "ends_delight", "oceansdelight", "veggiesdelight", "ramadandelight", "eternalappetite"));
        ecosystems.put("confluence", List.of("confluence", "confluence_magic_lib", "terra_curio", "terra_entity", "curios"));
        ecosystems.put("tacz_guns", List.of("tacz", "lrtactical"));
        ecosystems.put("irons_spellbooks", List.of("irons_spellbooks"));
        ecosystems.put("slashblade", List.of("slashblade", "slashblade_resharped"));
        ecosystems.put("player_revive", List.of("playerrevive"));
        ecosystems.put("beyond_dimensions", List.of("beyonddimensions"));
        ecosystems.put("ftb_quests", List.of("ftbquests", "ftbteams"));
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
        data.addProperty("runtimeProbeEnabled", RUNTIME_PROBE_ENABLED);
        data.addProperty("autoGeneratedAdapterLoaded", findClass("io.mcgemini.bridge.neoforge.AutoGeneratedModpackAdapter") != null);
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

    // ==================== 7. TACZ, Iron's Spellbooks, SlashBlade, PlayerRevive, BeyondDimensions, FTB Quests, Backpacks & Music ====================

    private static AdapterResult actionTaczInspect(ServerPlayer player) {
        boolean loaded = ModList.get().isLoaded("tacz");
        Class<?> iGunCls = findClass("com.tacz.guns.api.item.IGun");
        JsonArray guns = new JsonArray();
        Inventory inv = player.getInventory();
        for (int i = 0; i < inv.items.size(); i++) {
            ItemStack st = inv.getItem(i);
            if (st.isEmpty()) continue;
            String id = BuiltInRegistries.ITEM.getKey(st.getItem()).toString();
            if (!id.startsWith("tacz:") && !id.startsWith("lrtactical:")) continue;
            JsonObject go = new JsonObject();
            go.addProperty("slot", i);
            go.addProperty("item", id);
            go.addProperty("name", st.getHoverName().getString());
            go.addProperty("count", st.getCount());
            if (iGunCls != null) {
                try {
                    Object gun = iGunCls.getMethod("getIGunOrNull", ItemStack.class).invoke(null, st);
                    if (gun != null) {
                        go.addProperty("isGun", true);
                        Object gunId = iGunCls.getMethod("getGunId", ItemStack.class).invoke(gun, st);
                        if (gunId != null) go.addProperty("gunId", gunId.toString());
                        Object ammo = iGunCls.getMethod("getCurrentAmmoCount", ItemStack.class).invoke(gun, st);
                        if (ammo instanceof Number n) go.addProperty("ammo", n.intValue());
                        Object fireMode = iGunCls.getMethod("getFireMode", ItemStack.class).invoke(gun, st);
                        if (fireMode != null) go.addProperty("fireMode", fireMode.toString());
                        try {
                            Object inBarrel = iGunCls.getMethod("hasBulletInBarrel", ItemStack.class).invoke(gun, st);
                            if (inBarrel instanceof Boolean b) go.addProperty("bulletInBarrel", b);
                        } catch (Exception ignored) {
                            // optional in older TACZ builds
                        }
                    }
                } catch (Exception ignored) {
                    // fallback to raw customData below
                }
            }
            CustomData cd = st.get(DataComponents.CUSTOM_DATA);
            if (cd != null) {
                go.add("customData", tagToJson(cd.copyTag(), 0, 3));
            }
            guns.add(go);
        }
        JsonObject data = new JsonObject();
        data.addProperty("taczLoaded", loaded);
        data.addProperty("lrtacticalLoaded", ModList.get().isLoaded("lrtactical"));
        data.add("taczItems", guns);
        return AdapterResult.ok("TACZ loaded=" + loaded + ", found " + guns.size() + " TACZ/LRTactical item(s) in inventory.", data);
    }

    private static int ensureTaczGunInMainHand(ServerPlayer player, Class<?> iGunCls) {
        ItemStack main = player.getMainHandItem();
        if (!main.isEmpty() && isTaczGun(main, iGunCls)) return player.getInventory().selected;
        Inventory inv = player.getInventory();
        for (int i = 0; i < inv.items.size(); i++) {
            ItemStack st = inv.getItem(i);
            if (!st.isEmpty() && isTaczGun(st, iGunCls)) {
                swapToMainHand(player, i);
                return player.getInventory().selected;
            }
        }
        return -1;
    }

    private static boolean isTaczGun(ItemStack stack, Class<?> iGunCls) {
        if (iGunCls != null) {
            try {
                if (iGunCls.getMethod("getIGunOrNull", ItemStack.class).invoke(null, stack) != null) {
                    return true;
                }
            } catch (Exception ignored) {
                // fallback to item id check
            }
        }
        String id = BuiltInRegistries.ITEM.getKey(stack.getItem()).toString();
        return id.startsWith("tacz:") && id.contains("gun");
    }

    private static AdapterResult actionTaczShoot(ServerPlayer player, JsonObject params) {
        if (!ModList.get().isLoaded("tacz")) {
            return AdapterResult.fail("TACZ mod is not loaded on this server.", "MOD_NOT_LOADED");
        }
        Class<?> opCls = findClass("com.tacz.guns.api.entity.IGunOperator");
        Class<?> iGunCls = findClass("com.tacz.guns.api.item.IGun");
        if (opCls == null || iGunCls == null) {
            return AdapterResult.fail("TACZ API classes (IGunOperator/IGun) were not found.", "API_UNAVAILABLE");
        }
        if (ensureTaczGunInMainHand(player, iGunCls) < 0) {
            return AdapterResult.fail("No TACZ gun found in inventory.", "NO_GUN");
        }
        try {
            Entity aimed = aimAtParamsTarget(player, params, 48.0);
            Object op = opCls.getMethod("fromLivingEntity", LivingEntity.class).invoke(null, player);
            if (op == null) {
                return AdapterResult.fail("Could not acquire IGunOperator for bot player.", "OPERATOR_NULL");
            }
            Supplier<ItemStack> handSupplier = player::getMainHandItem;
            try {
                opCls.getMethod("draw", Supplier.class).invoke(op, handSupplier);
            } catch (Exception ignored) {
                // already drawn or signature mismatch
            }
            boolean aimFlag = getBool(params, "aim", true);
            try {
                opCls.getMethod("aim", boolean.class).invoke(op, aimFlag);
            } catch (Exception ignored) {
                // optional
            }
            int count = (int) Math.max(1, Math.min(5, getNum(params, "count", 1)));
            float pitch = player.getXRot();
            float yaw = player.getYRot();
            Supplier<Float> pitchSup = () -> pitch;
            Supplier<Float> yawSup = () -> yaw;
            Method shootMethod = opCls.getMethod("shoot", Supplier.class, Supplier.class);
            JsonArray results = new JsonArray();
            for (int i = 0; i < count; i++) {
                Object res = shootMethod.invoke(op, pitchSup, yawSup);
                results.add(res != null ? res.toString() : "OK");
            }
            ItemStack main = player.getMainHandItem();
            Object gun = iGunCls.getMethod("getIGunOrNull", ItemStack.class).invoke(null, main);
            JsonObject data = new JsonObject();
            data.add("shootResults", results);
            data.addProperty("pitch", Math.round(pitch * 100.0) / 100.0);
            data.addProperty("yaw", Math.round(yaw * 100.0) / 100.0);
            if (aimed != null) data.addProperty("aimedTarget", aimed.getName().getString());
            if (gun != null) {
                Object ammo = iGunCls.getMethod("getCurrentAmmoCount", ItemStack.class).invoke(gun, main);
                if (ammo instanceof Number n) data.addProperty("ammoRemaining", n.intValue());
            }
            return AdapterResult.ok("Fired TACZ gun " + count + " time(s): " + results, data);
        } catch (Exception e) {
            return AdapterResult.fail("TACZ shoot failed: " + unwrapMessage(e), "TACZ_ERROR");
        }
    }

    private static AdapterResult actionTaczReload(ServerPlayer player) {
        if (!ModList.get().isLoaded("tacz")) {
            return AdapterResult.fail("TACZ mod is not loaded on this server.", "MOD_NOT_LOADED");
        }
        Class<?> opCls = findClass("com.tacz.guns.api.entity.IGunOperator");
        Class<?> iGunCls = findClass("com.tacz.guns.api.item.IGun");
        if (opCls == null || iGunCls == null) {
            return AdapterResult.fail("TACZ API classes were not found.", "API_UNAVAILABLE");
        }
        if (ensureTaczGunInMainHand(player, iGunCls) < 0) {
            return AdapterResult.fail("No TACZ gun found in inventory.", "NO_GUN");
        }
        try {
            Object op = opCls.getMethod("fromLivingEntity", LivingEntity.class).invoke(null, player);
            Supplier<ItemStack> handSupplier = player::getMainHandItem;
            try {
                opCls.getMethod("draw", Supplier.class).invoke(op, handSupplier);
            } catch (Exception ignored) {
            }
            opCls.getMethod("reload").invoke(op);
            return AdapterResult.ok("Triggered TACZ reload for " + player.getMainHandItem().getHoverName().getString() + ".", null);
        } catch (Exception e) {
            return AdapterResult.fail("TACZ reload failed: " + unwrapMessage(e), "TACZ_ERROR");
        }
    }

    private static AdapterResult actionTaczBolt(ServerPlayer player) {
        if (!ModList.get().isLoaded("tacz")) {
            return AdapterResult.fail("TACZ mod is not loaded on this server.", "MOD_NOT_LOADED");
        }
        Class<?> opCls = findClass("com.tacz.guns.api.entity.IGunOperator");
        Class<?> iGunCls = findClass("com.tacz.guns.api.item.IGun");
        if (opCls == null || iGunCls == null) {
            return AdapterResult.fail("TACZ API classes were not found.", "API_UNAVAILABLE");
        }
        if (ensureTaczGunInMainHand(player, iGunCls) < 0) {
            return AdapterResult.fail("No TACZ gun found in inventory.", "NO_GUN");
        }
        try {
            Object op = opCls.getMethod("fromLivingEntity", LivingEntity.class).invoke(null, player);
            opCls.getMethod("bolt").invoke(op);
            return AdapterResult.ok("Triggered TACZ bolt cycle for " + player.getMainHandItem().getHoverName().getString() + ".", null);
        } catch (Exception e) {
            return AdapterResult.fail("TACZ bolt failed: " + unwrapMessage(e), "TACZ_ERROR");
        }
    }

    private static AdapterResult actionTaczFireMode(ServerPlayer player) {
        if (!ModList.get().isLoaded("tacz")) {
            return AdapterResult.fail("TACZ mod is not loaded on this server.", "MOD_NOT_LOADED");
        }
        Class<?> opCls = findClass("com.tacz.guns.api.entity.IGunOperator");
        Class<?> iGunCls = findClass("com.tacz.guns.api.item.IGun");
        if (opCls == null || iGunCls == null) {
            return AdapterResult.fail("TACZ API classes were not found.", "API_UNAVAILABLE");
        }
        if (ensureTaczGunInMainHand(player, iGunCls) < 0) {
            return AdapterResult.fail("No TACZ gun found in inventory.", "NO_GUN");
        }
        try {
            Object op = opCls.getMethod("fromLivingEntity", LivingEntity.class).invoke(null, player);
            opCls.getMethod("fireSelect").invoke(op);
            ItemStack main = player.getMainHandItem();
            Object gun = iGunCls.getMethod("getIGunOrNull", ItemStack.class).invoke(null, main);
            Object mode = gun != null ? iGunCls.getMethod("getFireMode", ItemStack.class).invoke(gun, main) : null;
            JsonObject data = new JsonObject();
            if (mode != null) data.addProperty("fireMode", mode.toString());
            return AdapterResult.ok("Switched TACZ fire mode -> " + (mode != null ? mode : "updated"), data);
        } catch (Exception e) {
            return AdapterResult.fail("TACZ fire mode switch failed: " + unwrapMessage(e), "TACZ_ERROR");
        }
    }

    // ==================== 8. Iron's Spellbooks (铁魔法) Adapter ====================

    private static AdapterResult actionIronsStatus(ServerPlayer player) {
        if (!ModList.get().isLoaded("irons_spellbooks")) {
            return AdapterResult.fail("Iron's Spellbooks is not loaded on this server.", "MOD_NOT_LOADED");
        }
        Class<?> magicDataCls = findClass("io.redspace.ironsspellbooks.api.magic.MagicData");
        Class<?> selMgrCls = findClass("io.redspace.ironsspellbooks.api.magic.SpellSelectionManager");
        Class<?> spellContCls = findClass("io.redspace.ironsspellbooks.api.spells.ISpellContainer");
        if (magicDataCls == null) {
            return AdapterResult.fail("Iron's Spellbooks MagicData class not found.", "API_UNAVAILABLE");
        }
        try {
            Object magicData = magicDataCls.getMethod("getPlayerMagicData", LivingEntity.class).invoke(null, player);
            JsonObject data = new JsonObject();
            if (magicData != null) {
                Object mana = magicDataCls.getMethod("getMana").invoke(magicData);
                Object casting = magicDataCls.getMethod("isCasting").invoke(magicData);
                Object castId = magicDataCls.getMethod("getCastingSpellId").invoke(magicData);
                Object castRem = magicDataCls.getMethod("getCastDurationRemaining").invoke(magicData);
                if (mana instanceof Number n) data.addProperty("mana", Math.round(n.doubleValue() * 10.0) / 10.0);
                if (casting instanceof Boolean b) data.addProperty("isCasting", b);
                if (castId != null && !castId.toString().isEmpty()) data.addProperty("castingSpellId", castId.toString());
                if (castRem instanceof Number n) data.addProperty("castDurationRemaining", n.intValue());
            }

            JsonArray equippedSpells = new JsonArray();
            if (selMgrCls != null) {
                try {
                    Object mgr = selMgrCls.getConstructor(Player.class).newInstance(player);
                    Object listObj = selMgrCls.getMethod("getAllSpells").invoke(mgr);
                    if (listObj instanceof List<?> opts) {
                        for (int idx = 0; idx < opts.size(); idx++) {
                            Object opt = opts.get(idx);
                            if (opt == null) continue;
                            JsonObject so = new JsonObject();
                            so.addProperty("index", idx);
                            Object spellData = getFieldValue(opt, "spellData");
                            Object slotName = getFieldValue(opt, "slot");
                            if (slotName != null) so.addProperty("slot", slotName.toString());
                            if (spellData != null) {
                                Object spell = spellData.getClass().getMethod("getSpell").invoke(spellData);
                                Object level = spellData.getClass().getMethod("getLevel").invoke(spellData);
                                int lvl = level instanceof Number n ? n.intValue() : 1;
                                so.addProperty("level", lvl);
                                if (spell != null) {
                                    so.addProperty("spellId", String.valueOf(spell.getClass().getMethod("getSpellId").invoke(spell)));
                                    so.addProperty("spellName", String.valueOf(spell.getClass().getMethod("getSpellName").invoke(spell)));
                                    Object cost = spell.getClass().getMethod("getManaCost", int.class).invoke(spell, lvl);
                                    if (cost instanceof Number n) so.addProperty("manaCost", n.intValue());
                                }
                            }
                            equippedSpells.add(so);
                        }
                    }
                } catch (Exception ignored) {
                    // fallback to inventory scan below
                }
            }
            data.add("equippedSpells", equippedSpells);

            JsonArray invContainers = new JsonArray();
            if (spellContCls != null) {
                Inventory inv = player.getInventory();
                for (int i = 0; i < inv.items.size(); i++) {
                    ItemStack st = inv.getItem(i);
                    if (st.isEmpty()) continue;
                    Boolean isCont = (Boolean) spellContCls.getMethod("isSpellContainer", ItemStack.class).invoke(null, st);
                    if (!Boolean.TRUE.equals(isCont)) continue;
                    Object cont = spellContCls.getMethod("get", ItemStack.class).invoke(null, st);
                    if (cont == null) continue;
                    JsonObject co = new JsonObject();
                    co.addProperty("slot", i);
                    co.addProperty("item", BuiltInRegistries.ITEM.getKey(st.getItem()).toString());
                    co.addProperty("name", st.getHoverName().getString());
                    JsonArray spArr = new JsonArray();
                    Object active = spellContCls.getMethod("getActiveSpells").invoke(cont);
                    if (active instanceof List<?> slots) {
                        for (Object ss : slots) {
                            Object spell = ss.getClass().getMethod("getSpell").invoke(ss);
                            Object lvlObj = ss.getClass().getMethod("getLevel").invoke(ss);
                            if (spell != null) {
                                JsonObject e = new JsonObject();
                                e.addProperty("spellId", String.valueOf(spell.getClass().getMethod("getSpellId").invoke(spell)));
                                e.addProperty("level", lvlObj instanceof Number n ? n.intValue() : 1);
                                spArr.add(e);
                            }
                        }
                    }
                    co.add("spells", spArr);
                    invContainers.add(co);
                }
            }
            data.add("inventorySpellItems", invContainers);
            return AdapterResult.ok(
                    "Iron's Spellbooks: mana=" + (data.has("mana") ? data.get("mana").getAsString() : "?")
                            + ", " + equippedSpells.size() + " equipped spell(s), " + invContainers.size() + " spell item(s) in inventory.",
                    data
            );
        } catch (Exception e) {
            return AdapterResult.fail("Iron's Spellbooks status failed: " + unwrapMessage(e), "IRONS_ERROR");
        }
    }

    private static AdapterResult actionIronsCast(ServerPlayer player, JsonObject params) {
        if (!ModList.get().isLoaded("irons_spellbooks")) {
            return AdapterResult.fail("Iron's Spellbooks is not loaded on this server.", "MOD_NOT_LOADED");
        }
        Class<?> selMgrCls = findClass("io.redspace.ironsspellbooks.api.magic.SpellSelectionManager");
        Class<?> spellContCls = findClass("io.redspace.ironsspellbooks.api.spells.ISpellContainer");
        Class<?> castSourceCls = findClass("io.redspace.ironsspellbooks.api.spells.CastSource");
        Class<?> abstractSpellCls = findClass("io.redspace.ironsspellbooks.api.spells.AbstractSpell");
        if (castSourceCls == null || abstractSpellCls == null) {
            return AdapterResult.fail("Iron's Spellbooks API classes not found.", "API_UNAVAILABLE");
        }
        String spellFilter = getStr(params, "spell", getStr(params, "name", "")).trim().toLowerCase(Locale.ROOT);
        int requestedSlot = (int) getNum(params, "slot", -1);
        boolean instant = getBool(params, "instant", false);

        try {
            Entity aimed = aimAtParamsTarget(player, params, 32.0);
            Object chosenSpell = null;
            int chosenLevel = 1;
            Object chosenSource = null;
            String chosenEquipSlot = "mainhand";
            ItemStack chosenStack = player.getMainHandItem();

            // 1) Try equipped spells via SpellSelectionManager (includes Curios spellbook + held items)
            if (selMgrCls != null) {
                Object mgr = selMgrCls.getConstructor(Player.class).newInstance(player);
                Object listObj = selMgrCls.getMethod("getAllSpells").invoke(mgr);
                if (listObj instanceof List<?> opts && !opts.isEmpty()) {
                    for (int i = 0; i < opts.size(); i++) {
                        Object opt = opts.get(i);
                        if (opt == null) continue;
                        Object sd = getFieldValue(opt, "spellData");
                        if (sd == null) continue;
                        Object sp = sd.getClass().getMethod("getSpell").invoke(sd);
                        if (sp == null) continue;
                        String spId = String.valueOf(sp.getClass().getMethod("getSpellId").invoke(sp)).toLowerCase(Locale.ROOT);
                        String spName = String.valueOf(sp.getClass().getMethod("getSpellName").invoke(sp)).toLowerCase(Locale.ROOT);
                        boolean match = (requestedSlot >= 0 && i == requestedSlot)
                                || (requestedSlot < 0 && (spellFilter.isEmpty() || spId.contains(spellFilter) || spName.contains(spellFilter)));
                        if (match) {
                            chosenSpell = sp;
                            Object lvl = sd.getClass().getMethod("getLevel").invoke(sd);
                            chosenLevel = lvl instanceof Number n ? n.intValue() : 1;
                            chosenSource = opt.getClass().getMethod("getCastSource").invoke(opt);
                            Object slotObj = getFieldValue(opt, "slot");
                            if (slotObj != null) chosenEquipSlot = slotObj.toString();
                            break;
                        }
                    }
                }
            }

            // 2) Fallback: scan inventory scrolls/spellbooks/imbued weapons
            if (chosenSpell == null && spellContCls != null) {
                Inventory inv = player.getInventory();
                for (int i = 0; i < inv.items.size() && chosenSpell == null; i++) {
                    ItemStack st = inv.getItem(i);
                    if (st.isEmpty()) continue;
                    Boolean isCont = (Boolean) spellContCls.getMethod("isSpellContainer", ItemStack.class).invoke(null, st);
                    if (!Boolean.TRUE.equals(isCont)) continue;
                    Object cont = spellContCls.getMethod("get", ItemStack.class).invoke(null, st);
                    if (cont == null) continue;
                    Object active = spellContCls.getMethod("getActiveSpells").invoke(cont);
                    if (active instanceof List<?> slots) {
                        for (Object ss : slots) {
                            Object sp = ss.getClass().getMethod("getSpell").invoke(ss);
                            if (sp == null) continue;
                            String spId = String.valueOf(sp.getClass().getMethod("getSpellId").invoke(sp)).toLowerCase(Locale.ROOT);
                            String spName = String.valueOf(sp.getClass().getMethod("getSpellName").invoke(sp)).toLowerCase(Locale.ROOT);
                            if (spellFilter.isEmpty() || spId.contains(spellFilter) || spName.contains(spellFilter)) {
                                swapToMainHand(player, i);
                                chosenStack = player.getMainHandItem();
                                chosenSpell = sp;
                                Object lvl = ss.getClass().getMethod("getLevel").invoke(ss);
                                chosenLevel = lvl instanceof Number n ? n.intValue() : 1;
                                String itemId = BuiltInRegistries.ITEM.getKey(chosenStack.getItem()).toString();
                                String srcName = itemId.contains("scroll") ? "SCROLL" : (itemId.contains("spell_book") ? "SPELLBOOK" : "SWORD");
                                chosenSource = castSourceCls.getMethod("valueOf", String.class).invoke(null, srcName);
                                chosenEquipSlot = "mainhand";
                                break;
                            }
                        }
                    }
                }
            }

            if (chosenSpell == null) {
                return AdapterResult.fail("No matching Iron's Spellbooks spell found (filter='" + spellFilter + "', slot=" + requestedSlot + ").", "SPELL_NOT_FOUND");
            }
            if (chosenSource == null) {
                chosenSource = castSourceCls.getMethod("valueOf", String.class).invoke(null, "SPELLBOOK");
            }

            String spellId = String.valueOf(abstractSpellCls.getMethod("getSpellId").invoke(chosenSpell));
            boolean initiated;
            if (instant) {
                abstractSpellCls.getMethod("castSpell", Level.class, int.class, ServerPlayer.class, castSourceCls, boolean.class)
                        .invoke(chosenSpell, player.serverLevel(), chosenLevel, player, chosenSource, true);
                initiated = true;
            } else {
                Object ok = abstractSpellCls.getMethod(
                        "attemptInitiateCast",
                        ItemStack.class, int.class, Level.class, Player.class, castSourceCls, boolean.class, String.class
                ).invoke(chosenSpell, chosenStack, chosenLevel, player.serverLevel(), player, chosenSource, true, chosenEquipSlot);
                initiated = Boolean.TRUE.equals(ok);
            }

            JsonObject data = new JsonObject();
            data.addProperty("spellId", spellId);
            data.addProperty("level", chosenLevel);
            data.addProperty("castSource", chosenSource.toString());
            data.addProperty("initiated", initiated);
            if (aimed != null) data.addProperty("aimedTarget", aimed.getName().getString());
            return initiated
                    ? AdapterResult.ok("Cast Iron's Spellbooks spell '" + spellId + "' (lv." + chosenLevel + ").", data)
                    : AdapterResult.fail("Failed to initiate spell '" + spellId + "' (check mana, cooldown, or cast conditions).", "CAST_REJECTED");
        } catch (Exception e) {
            return AdapterResult.fail("Iron's Spellbooks cast failed: " + unwrapMessage(e), "IRONS_ERROR");
        }
    }

    // ==================== 9. SlashBlade Resharped (拔刀剑) Adapter ====================

    private static AdapterResult actionSlashBladeStatus(ServerPlayer player) {
        boolean loaded = ModList.get().isLoaded("slashblade") || ModList.get().isLoaded("slashblade_resharped");
        JsonArray blades = new JsonArray();
        Inventory inv = player.getInventory();
        for (int i = 0; i < inv.items.size(); i++) {
            ItemStack st = inv.getItem(i);
            if (st.isEmpty()) continue;
            String id = BuiltInRegistries.ITEM.getKey(st.getItem()).toString();
            if (!id.contains("slashblade")) continue;
            JsonObject bo = new JsonObject();
            bo.addProperty("slot", i);
            bo.addProperty("item", id);
            bo.addProperty("name", st.getHoverName().getString());
            bo.addProperty("damage", st.getDamageValue());
            bo.addProperty("maxDamage", st.getMaxDamage());

            Object state = getSlashBladeState(st);
            if (state != null) {
                addReflectedProp(bo, "proudSoul", state, "getProudSoulCount");
                addReflectedProp(bo, "killCount", state, "getKillCount");
                addReflectedProp(bo, "refine", state, "getRefine");
                addReflectedProp(bo, "broken", state, "isBroken");
                addReflectedProp(bo, "slashArtsKey", state, "getSlashArtsKey");
                addReflectedProp(bo, "comboSeq", state, "getComboSeq");
            }
            CustomData cd = st.get(DataComponents.CUSTOM_DATA);
            if (cd != null && cd.copyTag().contains("bladeState")) {
                bo.add("bladeStateNbt", tagToJson(cd.copyTag().get("bladeState"), 0, 3));
            }
            blades.add(bo);
        }
        JsonObject data = new JsonObject();
        data.addProperty("slashbladeLoaded", loaded);
        data.add("blades", blades);
        return AdapterResult.ok("SlashBlade loaded=" + loaded + ", found " + blades.size() + " blade(s) in inventory.", data);
    }

    private static AdapterResult actionSlashBladeArt(ServerPlayer player, JsonObject params) {
        if (!ModList.get().isLoaded("slashblade") && !ModList.get().isLoaded("slashblade_resharped")) {
            return AdapterResult.fail("SlashBlade mod is not loaded on this server.", "MOD_NOT_LOADED");
        }
        int slot = findMatchingItemSlot(player.getInventory(), "slashblade");
        if (slot < 0) {
            return AdapterResult.fail("No SlashBlade found in inventory.", "NO_BLADE");
        }
        swapToMainHand(player, slot);
        Entity aimed = aimAtParamsTarget(player, params, 16.0);
        ItemStack blade = player.getMainHandItem();
        String artsTypeStr = getStr(params, "artsType", "jackpot").trim().toLowerCase(Locale.ROOT);

        try {
            Object state = getSlashBladeState(blade);
            if (state != null) {
                Object slashArts = state.getClass().getMethod("getSlashArts").invoke(state);
                Class<?> artsTypeCls = findClass("mods.flammpfeil.slashblade.slasharts.SlashArts$ArtsType");
                if (slashArts != null && artsTypeCls != null) {
                    String enumName = switch (artsTypeStr) {
                        case "success" -> "Success";
                        case "broken" -> "Broken";
                        case "fail" -> "Fail";
                        default -> "Jackpot";
                    };
                    Object artsEnum = artsTypeCls.getMethod("valueOf", String.class).invoke(null, enumName);
                    Object comboRes = slashArts.getClass().getMethod("doArts", artsTypeCls, LivingEntity.class)
                            .invoke(slashArts, artsEnum, player);
                    if (comboRes instanceof ResourceLocation rl) {
                        try {
                            state.getClass().getMethod("updateComboSeq", LivingEntity.class, ResourceLocation.class)
                                    .invoke(state, player, rl);
                        } catch (Exception ignored) {
                            // some versions apply combo internally in doArts
                        }
                    }
                    player.swing(InteractionHand.MAIN_HAND, true);
                    JsonObject data = new JsonObject();
                    data.addProperty("artsType", enumName);
                    if (comboRes != null) data.addProperty("comboResult", comboRes.toString());
                    if (aimed != null) data.addProperty("aimedTarget", aimed.getName().getString());
                    return AdapterResult.ok("Triggered SlashBlade art (" + enumName + ") -> " + (comboRes != null ? comboRes : "OK"), data);
                }
            }
            // Fallback to standard right-click useItem + release
            InteractionResult res = player.gameMode.useItem(player, player.serverLevel(), blade, InteractionHand.MAIN_HAND);
            player.releaseUsingItem();
            return AdapterResult.ok("Used SlashBlade via item interaction fallback -> " + res.name(), null);
        } catch (Exception e) {
            return AdapterResult.fail("SlashBlade art failed: " + unwrapMessage(e), "SLASHBLADE_ERROR");
        }
    }

    private static Object getSlashBladeState(ItemStack stack) {
        for (String clsName : new String[]{
                "mods.flammpfeil.slashblade.item.ItemSlashBlade",
                "mods.flammpfeil.slashblade.capability.slashblade.CapabilitySlashBlade"
        }) {
            Class<?> cls = findClass(clsName);
            if (cls == null) continue;
            try {
                Field f = cls.getField("BLADESTATE");
                Object cap = f.get(null);
                if (cap == null) continue;
                for (Method m : ItemStack.class.getMethods()) {
                    if (m.getName().equals("getCapability") && m.getParameterCount() == 1
                            && m.getParameterTypes()[0].isInstance(cap)) {
                        Object res = m.invoke(stack, cap);
                        if (res != null) return res;
                    }
                }
            } catch (Exception ignored) {
                // try next holder class
            }
        }
        return null;
    }

    // ==================== 10. PlayerRevive (倒地救援) Adapter ====================

    private static AdapterResult actionReviveStatus(ServerPlayer player, JsonObject params) {
        if (!ModList.get().isLoaded("playerrevive")) {
            return AdapterResult.fail("PlayerRevive mod is not loaded on this server.", "MOD_NOT_LOADED");
        }
        Class<?> srvCls = findClass("team.creative.playerrevive.server.PlayerReviveServer");
        if (srvCls == null) {
            return AdapterResult.fail("PlayerReviveServer class not found.", "API_UNAVAILABLE");
        }
        double radius = Math.max(4.0, Math.min(64.0, getNum(params, "radius", 24.0)));
        try {
            JsonObject selfObj = inspectBleedingPlayer(srvCls, player);
            JsonArray nearbyDowned = new JsonArray();
            for (ServerPlayer other : player.serverLevel().players()) {
                if (other == player) continue;
                double dist = other.distanceTo(player);
                if (dist > radius) continue;
                Boolean bleeding = (Boolean) srvCls.getMethod("isBleeding", Player.class).invoke(null, other);
                if (Boolean.TRUE.equals(bleeding)) {
                    JsonObject o = inspectBleedingPlayer(srvCls, other);
                    o.addProperty("distance", Math.round(dist * 10.0) / 10.0);
                    nearbyDowned.add(o);
                }
            }
            JsonObject data = new JsonObject();
            data.add("self", selfObj);
            data.add("nearbyBleedingPlayers", nearbyDowned);
            boolean selfBleeding = selfObj.has("isBleeding") && selfObj.get("isBleeding").getAsBoolean();
            return AdapterResult.ok(
                    "PlayerRevive: selfBleeding=" + selfBleeding + ", nearby downed players=" + nearbyDowned.size() + ".",
                    data
            );
        } catch (Exception e) {
            return AdapterResult.fail("PlayerRevive status failed: " + unwrapMessage(e), "REVIVE_ERROR");
        }
    }

    private static JsonObject inspectBleedingPlayer(Class<?> srvCls, ServerPlayer target) throws Exception {
        JsonObject o = new JsonObject();
        o.addProperty("name", target.getName().getString());
        o.addProperty("uuid", target.getStringUUID());
        Boolean isBleeding = (Boolean) srvCls.getMethod("isBleeding", Player.class).invoke(null, target);
        o.addProperty("isBleeding", Boolean.TRUE.equals(isBleeding));
        Object bleed = srvCls.getMethod("getBleeding", Player.class).invoke(null, target);
        if (bleed != null && Boolean.TRUE.equals(isBleeding)) {
            addReflectedProp(o, "timeLeftTicks", bleed, "timeLeft");
            addReflectedProp(o, "downedTimeTicks", bleed, "downedTime");
            addReflectedProp(o, "progress", bleed, "getProgress");
            addReflectedProp(o, "isSelfReviving", bleed, "isSelfReviving");
            try {
                Object helpers = bleed.getClass().getMethod("revivingPlayers").invoke(bleed);
                if (helpers instanceof List<?> list) {
                    JsonArray arr = new JsonArray();
                    for (Object h : list) {
                        if (h instanceof Player p) arr.add(p.getName().getString());
                    }
                    o.add("revivingPlayers", arr);
                }
            } catch (Exception ignored) {
            }
        }
        return o;
    }

    private static AdapterResult actionRevivePlayer(ServerPlayer player, JsonObject params) {
        if (!ModList.get().isLoaded("playerrevive")) {
            return AdapterResult.fail("PlayerRevive mod is not loaded on this server.", "MOD_NOT_LOADED");
        }
        Class<?> srvCls = findClass("team.creative.playerrevive.server.PlayerReviveServer");
        Class<?> helperPktCls = findClass("team.creative.playerrevive.packet.HelperPacket");
        if (srvCls == null) {
            return AdapterResult.fail("PlayerReviveServer class not found.", "API_UNAVAILABLE");
        }
        String filter = getStr(params, "target", getStr(params, "name", "")).trim().toLowerCase(Locale.ROOT);
        boolean cancel = getBool(params, "cancel", false);
        boolean instant = getBool(params, "instant", false);

        try {
            ServerPlayer target = null;
            double bestDist = Double.MAX_VALUE;
            for (ServerPlayer other : player.serverLevel().players()) {
                if (other == player) continue;
                Boolean bleeding = (Boolean) srvCls.getMethod("isBleeding", Player.class).invoke(null, other);
                if (!Boolean.TRUE.equals(bleeding)) continue;
                String name = other.getName().getString().toLowerCase(Locale.ROOT);
                if (!filter.isEmpty() && !name.contains(filter)) continue;
                double d = other.distanceTo(player);
                if (d < bestDist) {
                    bestDist = d;
                    target = other;
                }
            }
            if (target == null) {
                return AdapterResult.fail("No bleeding player matching '" + filter + "' found in this dimension.", "NOT_FOUND");
            }
            if (!cancel && bestDist > 6.0) {
                return AdapterResult.fail(
                        "Player '" + target.getName().getString() + "' is " + Math.round(bestDist * 10.0) / 10.0
                                + "m away; move within 6m before reviving.",
                        "TOO_FAR"
                );
            }
            if (player instanceof GeminiBotPlayer bot) bot.lookAtPos(target.getEyePosition());

            if (instant && !cancel) {
                srvCls.getMethod("revive", Player.class).invoke(null, target);
                return AdapterResult.ok("Revived player '" + target.getName().getString() + "'.", inspectBleedingPlayer(srvCls, target));
            }
            if (helperPktCls != null) {
                Object pkt = helperPktCls.getConstructor(UUID.class, boolean.class).newInstance(target.getUUID(), !cancel);
                helperPktCls.getMethod("executeServer", ServerPlayer.class).invoke(pkt, player);
                return AdapterResult.ok(
                        (cancel ? "Stopped helping " : "Started reviving ") + "'" + target.getName().getString() + "'.",
                        inspectBleedingPlayer(srvCls, target)
                );
            }
            return AdapterResult.fail("PlayerRevive HelperPacket class not found.", "API_UNAVAILABLE");
        } catch (Exception e) {
            return AdapterResult.fail("PlayerRevive revive failed: " + unwrapMessage(e), "REVIVE_ERROR");
        }
    }

    private static AdapterResult actionReviveGiveUp(ServerPlayer player, JsonObject params) {
        if (!ModList.get().isLoaded("playerrevive")) {
            return AdapterResult.fail("PlayerRevive mod is not loaded on this server.", "MOD_NOT_LOADED");
        }
        Class<?> srvCls = findClass("team.creative.playerrevive.server.PlayerReviveServer");
        if (srvCls == null) {
            return AdapterResult.fail("PlayerReviveServer class not found.", "API_UNAVAILABLE");
        }
        boolean selfRevive = getBool(params, "selfRevive", false);
        try {
            Boolean bleeding = (Boolean) srvCls.getMethod("isBleeding", Player.class).invoke(null, player);
            if (!Boolean.TRUE.equals(bleeding)) {
                return AdapterResult.fail("Bot is not currently bleeding/downed.", "NOT_BLEEDING");
            }
            if (selfRevive) {
                Object bleed = srvCls.getMethod("getBleeding", Player.class).invoke(null, player);
                if (bleed != null) {
                    bleed.getClass().getMethod("startSelfRevive").invoke(bleed);
                    return AdapterResult.ok("Started PlayerRevive self-revive.", inspectBleedingPlayer(srvCls, player));
                }
            }
            Class<?> giveUpCls = findClass("team.creative.playerrevive.packet.GiveUpPacket");
            if (giveUpCls != null) {
                Object pkt = giveUpCls.getConstructor().newInstance();
                giveUpCls.getMethod("executeServer", ServerPlayer.class).invoke(pkt, player);
                return AdapterResult.ok("Triggered PlayerRevive give-up.", null);
            }
            srvCls.getMethod("kill", Player.class).invoke(null, player);
            return AdapterResult.ok("Triggered PlayerRevive bleed-out.", null);
        } catch (Exception e) {
            return AdapterResult.fail("PlayerRevive give-up failed: " + unwrapMessage(e), "REVIVE_ERROR");
        }
    }

    // ==================== 11. Beyond Dimensions (超越维度) Adapter ====================

    private static Object getBeyondDimensionsStorage(ServerPlayer player) throws Exception {
        Class<?> netCls = null;
        for (String name : new String[]{
                "com.wintercogs.beyonddimensions.DataBase.DimensionsNet",
                "com.wintercogs.beyonddimensions.api.dimensionnet.DimensionsNet",
                "com.wintercogs.beyonddimensions.common.dimensionnet.DimensionsNet"
        }) {
            netCls = findClass(name);
            if (netCls != null) break;
        }
        if (netCls == null) return null;
        Object net = null;
        for (String mName : new String[]{"getPrimaryNetFromPlayer", "getNetFromPlayer"}) {
            try {
                Method m = netCls.getMethod(mName, Player.class);
                net = m.invoke(null, player);
                if (net != null) break;
            } catch (NoSuchMethodException ignored) {
            }
        }
        if (net == null) return null;
        return net.getClass().getMethod("getUnifiedStorage").invoke(net);
    }

    private static AdapterResult actionBdList(ServerPlayer player, JsonObject params) {
        if (!ModList.get().isLoaded("beyonddimensions")) {
            return AdapterResult.fail("Beyond Dimensions mod is not loaded on this server.", "MOD_NOT_LOADED");
        }
        String query = getStr(params, "query", getStr(params, "filter", "")).trim().toLowerCase(Locale.ROOT);
        int limit = (int) Math.max(1, Math.min(80, getNum(params, "limit", 40)));
        try {
            Object storage = getBeyondDimensionsStorage(player);
            if (storage == null) {
                return AdapterResult.fail("No Beyond Dimensions network bound to this bot player.", "NO_NETWORK");
            }
            Object entriesObj = invokeNoArg(storage, "getStorage");
            JsonArray items = new JsonArray();
            int totalTypes = 0;
            if (entriesObj instanceof Iterable<?> iterable) {
                for (Object entry : iterable) {
                    if (entry == null) continue;
                    totalTypes++;
                    if (items.size() >= limit) continue;
                    ItemStack sample = extractItemStackFromBdEntry(entry);
                    long amount = extractAmountFromBdEntry(entry);
                    if (sample == null || sample.isEmpty() || amount <= 0) continue;
                    String id = BuiltInRegistries.ITEM.getKey(sample.getItem()).toString();
                    String display = sample.getHoverName().getString();
                    if (!query.isEmpty() && !id.toLowerCase(Locale.ROOT).contains(query)
                            && !display.toLowerCase(Locale.ROOT).contains(query)) {
                        continue;
                    }
                    JsonObject o = new JsonObject();
                    o.addProperty("item", id);
                    o.addProperty("name", display);
                    o.addProperty("amount", amount);
                    items.add(o);
                }
            }
            JsonObject data = new JsonObject();
            data.addProperty("totalTypes", totalTypes);
            data.add("items", items);
            return AdapterResult.ok("Beyond Dimensions network has " + totalTypes + " stored type(s); returned " + items.size() + " matching item(s).", data);
        } catch (Exception e) {
            return AdapterResult.fail("Beyond Dimensions list failed: " + unwrapMessage(e), "BD_ERROR");
        }
    }

    private static AdapterResult actionBdTake(ServerPlayer player, JsonObject params) {
        if (!ModList.get().isLoaded("beyonddimensions")) {
            return AdapterResult.fail("Beyond Dimensions mod is not loaded on this server.", "MOD_NOT_LOADED");
        }
        String filter = getStr(params, "item", getStr(params, "query", "")).trim().toLowerCase(Locale.ROOT);
        if (filter.isEmpty()) {
            return AdapterResult.fail("Missing 'item' parameter for bd_take.", "INVALID_PARAMS");
        }
        int count = (int) Math.max(1, Math.min(256, getNum(params, "count", 64)));
        try {
            Object storage = getBeyondDimensionsStorage(player);
            if (storage == null) {
                return AdapterResult.fail("No Beyond Dimensions network bound to this bot player.", "NO_NETWORK");
            }
            Object entriesObj = invokeNoArg(storage, "getStorage");
            if (!(entriesObj instanceof Iterable<?> iterable)) {
                return AdapterResult.fail("Beyond Dimensions storage does not expose iterable entries.", "API_UNAVAILABLE");
            }
            for (Object entry : iterable) {
                if (entry == null) continue;
                ItemStack sample = extractItemStackFromBdEntry(entry);
                long avail = extractAmountFromBdEntry(entry);
                if (sample == null || sample.isEmpty() || avail <= 0) continue;
                String id = BuiltInRegistries.ITEM.getKey(sample.getItem()).toString();
                if (!id.toLowerCase(Locale.ROOT).contains(filter)
                        && !sample.getHoverName().getString().toLowerCase(Locale.ROOT).contains(filter)) {
                    continue;
                }
                long want = Math.min(count, avail);
                Object keyObj = extractKeyFromBdEntry(entry);
                Object extracted = invokeBdExtract(storage, keyObj, entry, want);
                long got = extracted != null ? extractAmountFromBdEntry(extracted) : 0;
                if (got <= 0) {
                    return AdapterResult.fail("Failed to extract '" + id + "' from Beyond Dimensions storage.", "EXTRACT_FAILED");
                }
                long rem = got;
                while (rem > 0) {
                    int stackAmt = (int) Math.min(rem, sample.getMaxStackSize());
                    ItemStack give = sample.copyWithCount(stackAmt);
                    if (!player.getInventory().add(give)) player.drop(give, false, true);
                    rem -= stackAmt;
                }
                JsonObject data = new JsonObject();
                data.addProperty("item", id);
                data.addProperty("extracted", got);
                return AdapterResult.ok("Extracted " + got + "x " + id + " from Beyond Dimensions network.", data);
            }
            return AdapterResult.fail("No item matching '" + filter + "' found in Beyond Dimensions network.", "ITEM_NOT_FOUND");
        } catch (Exception e) {
            return AdapterResult.fail("Beyond Dimensions take failed: " + unwrapMessage(e), "BD_ERROR");
        }
    }

    private static AdapterResult actionBdStore(ServerPlayer player, JsonObject params) {
        if (!ModList.get().isLoaded("beyonddimensions")) {
            return AdapterResult.fail("Beyond Dimensions mod is not loaded on this server.", "MOD_NOT_LOADED");
        }
        String filter = getStr(params, "item", getStr(params, "query", "")).trim().toLowerCase(Locale.ROOT);
        int count = (int) Math.max(1, Math.min(2304, getNum(params, "count", 64)));
        try {
            Object storage = getBeyondDimensionsStorage(player);
            if (storage == null) {
                return AdapterResult.fail("No Beyond Dimensions network bound to this bot player.", "NO_NETWORK");
            }
            Inventory inv = player.getInventory();
            int deposited = 0;
            for (int i = 0; i < inv.items.size() && deposited < count; i++) {
                ItemStack st = inv.getItem(i);
                if (st.isEmpty()) continue;
                String id = BuiltInRegistries.ITEM.getKey(st.getItem()).toString().toLowerCase(Locale.ROOT);
                if (filter.isEmpty()) {
                    if (i != inv.selected) continue;
                } else if (!id.contains(filter)) {
                    continue;
                }
                int toMove = Math.min(st.getCount(), count - deposited);
                long leftover = invokeBdInsert(storage, st.copyWithCount(toMove), toMove);
                int inserted = (int) Math.max(0, toMove - leftover);
                if (inserted > 0) {
                    st.shrink(inserted);
                    deposited += inserted;
                }
            }
            if (deposited <= 0) {
                return AdapterResult.fail("Could not deposit matching item(s) into Beyond Dimensions network.", "STORE_NONE");
            }
            JsonObject data = new JsonObject();
            data.addProperty("deposited", deposited);
            return AdapterResult.ok("Deposited " + deposited + " item(s) into Beyond Dimensions network.", data);
        } catch (Exception e) {
            return AdapterResult.fail("Beyond Dimensions store failed: " + unwrapMessage(e), "BD_ERROR");
        }
    }

    private static Object extractKeyFromBdEntry(Object entry) {
        Object k = invokeNoArg(entry, "key");
        if (k != null) return k;
        k = invokeNoArg(entry, "getKey");
        if (k != null) return k;
        return entry;
    }

    private static ItemStack extractItemStackFromBdEntry(Object entry) {
        Object key = extractKeyFromBdEntry(entry);
        for (Object target : new Object[]{key, entry}) {
            if (target == null) continue;
            for (String mName : new String[]{"copyStack", "getReadOnlyStack", "getStack", "toStack"}) {
                Object res = invokeNoArg(target, mName);
                if (res instanceof ItemStack st) return st;
            }
        }
        return ItemStack.EMPTY;
    }

    private static long extractAmountFromBdEntry(Object entry) {
        if (entry instanceof Number n) return n.longValue();
        for (String mName : new String[]{"amount", "getStackAmount", "getAmount", "count"}) {
            Object res = invokeNoArg(entry, mName);
            if (res instanceof Number n) return n.longValue();
        }
        return 0L;
    }

    private static Object invokeBdExtract(Object storage, Object keyObj, Object entryObj, long amount) throws Exception {
        for (Method m : storage.getClass().getMethods()) {
            if (!m.getName().equals("extract")) continue;
            Class<?>[] pt = m.getParameterTypes();
            if (pt.length == 3 && pt[1] == long.class && pt[2] == boolean.class && keyObj != null && pt[0].isInstance(keyObj)) {
                return m.invoke(storage, keyObj, amount, false);
            }
            if (pt.length == 2 && pt[1] == boolean.class && entryObj != null && pt[0].isInstance(entryObj)) {
                // Legacy IStackType(stack, amount) path: try copyWithCount if available
                Object sized = entryObj;
                try {
                    Method cw = entryObj.getClass().getMethod("copyWithCount", long.class);
                    sized = cw.invoke(entryObj, amount);
                } catch (Exception ignored) {
                }
                return m.invoke(storage, sized, false);
            }
        }
        return null;
    }

    private static long invokeBdInsert(Object storage, ItemStack stack, long amount) throws Exception {
        Object itemKey = null;
        for (String clsName : new String[]{
                "com.wintercogs.beyonddimensions.api.storage.key.impl.ItemStackKey",
                "com.wintercogs.beyonddimensions.DataBase.Stack.ItemStackKey",
                "com.wintercogs.beyonddimensions.DataBase.Stack.ItemStackType"
        }) {
            Class<?> cls = findClass(clsName);
            if (cls == null) continue;
            try {
                Constructor<?> c = cls.getConstructor(ItemStack.class);
                itemKey = c.newInstance(stack);
                break;
            } catch (Exception ignored) {
            }
            try {
                Constructor<?> c = cls.getConstructor(ItemStack.class, long.class);
                itemKey = c.newInstance(stack, amount);
                break;
            } catch (Exception ignored) {
            }
        }
        if (itemKey == null) return amount;
        for (Method m : storage.getClass().getMethods()) {
            if (!m.getName().equals("insert")) continue;
            Class<?>[] pt = m.getParameterTypes();
            if (pt.length == 3 && pt[1] == long.class && pt[2] == boolean.class && pt[0].isInstance(itemKey)) {
                Object rem = m.invoke(storage, itemKey, amount, false);
                return extractAmountFromBdEntry(rem);
            }
            if (pt.length == 2 && pt[1] == boolean.class && pt[0].isInstance(itemKey)) {
                Object rem = m.invoke(storage, itemKey, false);
                return extractAmountFromBdEntry(rem);
            }
        }
        return amount;
    }

    // ==================== 12. FTB Quests Adapter ====================

    private static AdapterResult actionFtbQuestsStatus(ServerPlayer player, JsonObject params) {
        if (!ModList.get().isLoaded("ftbquests")) {
            return AdapterResult.fail("FTB Quests mod is not loaded on this server.", "MOD_NOT_LOADED");
        }
        Class<?> sqfCls = findClass("dev.ftb.mods.ftbquests.quest.ServerQuestFile");
        Class<?> teamDataCls = findClass("dev.ftb.mods.ftbquests.quest.TeamData");
        Class<?> questObjCls = findClass("dev.ftb.mods.ftbquests.quest.QuestObject");
        Class<?> rewardCls = findClass("dev.ftb.mods.ftbquests.quest.reward.Reward");
        if (sqfCls == null || teamDataCls == null || questObjCls == null || rewardCls == null) {
            return AdapterResult.fail("FTB Quests API classes not found.", "API_UNAVAILABLE");
        }
        String filter = getStr(params, "filter", "unclaimed").trim().toLowerCase(Locale.ROOT);
        int limit = (int) Math.max(1, Math.min(50, getNum(params, "limit", 30)));
        try {
            Optional<?> optFile = (Optional<?>) sqfCls.getMethod("getInstance").invoke(null);
            if (optFile == null || optFile.isEmpty()) {
                return AdapterResult.fail("ServerQuestFile instance is not loaded.", "NOT_LOADED");
            }
            Object questFile = optFile.get();
            Object teamData = teamDataCls.getMethod("get", Player.class).invoke(null, player);
            if (teamData == null) {
                return AdapterResult.fail("Could not find FTB Quests TeamData for bot player.", "NO_TEAM_DATA");
            }

            Method isCompletedM = teamDataCls.getMethod("isCompleted", questObjCls);
            Method getRelProgM = teamDataCls.getMethod("getRelativeProgress", questObjCls);
            Method isReadyM = teamDataCls.getMethod("isRewardReadyToClaim", UUID.class, rewardCls);

            int[] stats = new int[3]; // total, completed, unclaimedRewards
            JsonArray list = new JsonArray();
            UUID playerId = player.getUUID();

            Consumer<Object> visitor = quest -> {
                if (quest == null) return;
                stats[0]++;
                try {
                    boolean completed = Boolean.TRUE.equals(isCompletedM.invoke(teamData, quest));
                    if (completed) stats[1]++;
                    int progress = ((Number) getRelProgM.invoke(teamData, quest)).intValue();
                    Collection<?> rewards = (Collection<?>) quest.getClass().getMethod("getRewards").invoke(quest);
                    JsonArray unclaimedArr = new JsonArray();
                    if (rewards != null) {
                        for (Object r : rewards) {
                            if (Boolean.TRUE.equals(isReadyM.invoke(teamData, playerId, r))) {
                                stats[2]++;
                                JsonObject ro = new JsonObject();
                                ro.addProperty("code", String.valueOf(r.getClass().getMethod("getCodeString").invoke(r)));
                                Object titleObj = r.getClass().getMethod("getTitle").invoke(r);
                                ro.addProperty("title", titleObj instanceof Component c ? c.getString() : String.valueOf(titleObj));
                                unclaimedArr.add(ro);
                            }
                        }
                    }
                    if (list.size() >= limit) return;
                    Object qTitleObj = quest.getClass().getMethod("getTitle").invoke(quest);
                    String qTitle = qTitleObj instanceof Component c ? c.getString() : String.valueOf(qTitleObj);
                    boolean include = switch (filter) {
                        case "all" -> true;
                        case "completed" -> completed;
                        case "in_progress" -> !completed && progress > 0;
                        case "unclaimed" -> unclaimedArr.size() > 0;
                        default -> qTitle.toLowerCase(Locale.ROOT).contains(filter);
                    };
                    if (!include) return;
                    JsonObject qo = new JsonObject();
                    qo.addProperty("code", String.valueOf(quest.getClass().getMethod("getCodeString").invoke(quest)));
                    qo.addProperty("title", qTitle);
                    qo.addProperty("completed", completed);
                    qo.addProperty("progress", progress);
                    if (unclaimedArr.size() > 0) qo.add("unclaimedRewards", unclaimedArr);
                    list.add(qo);
                } catch (Exception ignored) {
                }
            };
            questFile.getClass().getMethod("forAllQuests", Consumer.class).invoke(questFile, visitor);

            JsonObject data = new JsonObject();
            data.addProperty("totalQuests", stats[0]);
            data.addProperty("completedQuests", stats[1]);
            data.addProperty("unclaimedRewards", stats[2]);
            data.addProperty("filter", filter);
            data.add("quests", list);
            return AdapterResult.ok(
                    "FTB Quests: " + stats[1] + "/" + stats[0] + " completed, " + stats[2] + " unclaimed reward(s).",
                    data
            );
        } catch (Exception e) {
            return AdapterResult.fail("FTB Quests status failed: " + unwrapMessage(e), "FTB_QUESTS_ERROR");
        }
    }

    private static AdapterResult actionFtbQuestsClaim(ServerPlayer player, JsonObject params) {
        if (!ModList.get().isLoaded("ftbquests")) {
            return AdapterResult.fail("FTB Quests mod is not loaded on this server.", "MOD_NOT_LOADED");
        }
        Class<?> sqfCls = findClass("dev.ftb.mods.ftbquests.quest.ServerQuestFile");
        Class<?> teamDataCls = findClass("dev.ftb.mods.ftbquests.quest.TeamData");
        Class<?> rewardCls = findClass("dev.ftb.mods.ftbquests.quest.reward.Reward");
        if (sqfCls == null || teamDataCls == null || rewardCls == null) {
            return AdapterResult.fail("FTB Quests API classes not found.", "API_UNAVAILABLE");
        }
        String targetCode = getStr(params, "rewardId", getStr(params, "questId", "")).trim().toLowerCase(Locale.ROOT);
        try {
            Optional<?> optFile = (Optional<?>) sqfCls.getMethod("getInstance").invoke(null);
            if (optFile == null || optFile.isEmpty()) {
                return AdapterResult.fail("ServerQuestFile instance is not loaded.", "NOT_LOADED");
            }
            Object questFile = optFile.get();
            Object teamData = teamDataCls.getMethod("get", Player.class).invoke(null, player);
            if (teamData == null) {
                return AdapterResult.fail("Could not find FTB Quests TeamData for bot player.", "NO_TEAM_DATA");
            }

            Method isReadyM = teamDataCls.getMethod("isRewardReadyToClaim", UUID.class, rewardCls);
            Method claimM = teamDataCls.getMethod("claimReward", ServerPlayer.class, rewardCls, boolean.class);
            UUID playerId = player.getUUID();
            JsonArray claimed = new JsonArray();

            Consumer<Object> visitor = quest -> {
                if (quest == null) return;
                try {
                    String qCode = String.valueOf(quest.getClass().getMethod("getCodeString").invoke(quest)).toLowerCase(Locale.ROOT);
                    Collection<?> rewards = (Collection<?>) quest.getClass().getMethod("getRewards").invoke(quest);
                    if (rewards == null) return;
                    for (Object r : rewards) {
                        if (!Boolean.TRUE.equals(isReadyM.invoke(teamData, playerId, r))) continue;
                        String rCode = String.valueOf(r.getClass().getMethod("getCodeString").invoke(r)).toLowerCase(Locale.ROOT);
                        if (!targetCode.isEmpty() && !rCode.equals(targetCode) && !qCode.equals(targetCode)) continue;
                        if (targetCode.isEmpty()) {
                            Boolean excl = (Boolean) rewardCls.getMethod("getExcludeFromClaimAll").invoke(r);
                            if (Boolean.TRUE.equals(excl)) continue;
                        }
                        claimM.invoke(teamData, player, r, true);
                        Object titleObj = r.getClass().getMethod("getTitle").invoke(r);
                        claimed.add(rCode + ": " + (titleObj instanceof Component c ? c.getString() : String.valueOf(titleObj)));
                    }
                } catch (Exception ignored) {
                }
            };
            questFile.getClass().getMethod("forAllQuests", Consumer.class).invoke(questFile, visitor);

            JsonObject data = new JsonObject();
            data.addProperty("claimedCount", claimed.size());
            data.add("claimed", claimed);
            return claimed.size() > 0
                    ? AdapterResult.ok("Claimed " + claimed.size() + " FTB Quest reward(s).", data)
                    : AdapterResult.fail("No ready-to-claim FTB Quest rewards found.", "NONE_CLAIMABLE");
        } catch (Exception e) {
            return AdapterResult.fail("FTB Quests claim failed: " + unwrapMessage(e), "FTB_QUESTS_ERROR");
        }
    }

    // ==================== 13. Route A (Runtime Introspection & Safe Invoke) + Route B Hook ====================

    private static AdapterResult actionModProbeApi(ServerPlayer player, JsonObject params) {
        String scope = getStr(params, "scope", "held").trim().toLowerCase(Locale.ROOT);
        int limit = (int) Math.max(5, Math.min(60, getNum(params, "limit", 30)));
        JsonObject data = new JsonObject();
        data.addProperty("scope", scope);
        data.addProperty("runtimeProbeEnabled", RUNTIME_PROBE_ENABLED);

        Object targetObj = null;
        if ("held".equals(scope) || "item".equals(scope)) {
            ItemStack st = player.getMainHandItem();
            if (st.isEmpty()) {
                return AdapterResult.fail("Main hand is empty; equip a mod item or pass scope='block'|'entity'|'class'.", "EMPTY_HAND");
            }
            data.addProperty("item", BuiltInRegistries.ITEM.getKey(st.getItem()).toString());
            data.addProperty("itemClass", st.getItem().getClass().getName());
            JsonArray comps = new JsonArray();
            for (var entry : st.getComponents()) {
                comps.add(String.valueOf(entry.type()));
                if (comps.size() >= 30) break;
            }
            data.add("dataComponents", comps);
            CustomData cd = st.get(DataComponents.CUSTOM_DATA);
            if (cd != null) data.add("customData", tagToJson(cd.copyTag(), 0, 2));
            targetObj = st.getItem();
        } else if ("block".equals(scope)) {
            BlockPos bp = resolveTargetBlock(player, params, getStr(params, "filter", ""), 12);
            if (bp == null) return AdapterResult.fail("No target block found for mod_probe_api.", "NOT_FOUND");
            ServerLevel level = player.serverLevel();
            data.add("blockInfo", inspectBlockCompact(level, bp));
            BlockEntity be = level.getBlockEntity(bp);
            if (be != null) {
                data.addProperty("blockEntityClass", be.getClass().getName());
                targetObj = be;
            } else {
                targetObj = level.getBlockState(bp).getBlock();
                data.addProperty("blockClass", targetObj.getClass().getName());
            }
        } else if ("entity".equals(scope)) {
            String filter = getStr(params, "target", getStr(params, "name", "")).toLowerCase(Locale.ROOT);
            List<Entity> ents = player.serverLevel().getEntities(player, player.getBoundingBox().inflate(16.0), e -> e != player && e.isAlive());
            ents.sort(Comparator.comparingDouble(e -> e.distanceToSqr(player)));
            Entity chosen = null;
            for (Entity e : ents) {
                String id = BuiltInRegistries.ENTITY_TYPE.getKey(e.getType()).toString().toLowerCase(Locale.ROOT);
                if (filter.isEmpty() || id.contains(filter) || e.getName().getString().toLowerCase(Locale.ROOT).contains(filter)) {
                    chosen = e;
                    break;
                }
            }
            if (chosen == null) return AdapterResult.fail("No matching entity found within 16m.", "NOT_FOUND");
            data.add("entity", inspectEntity(chosen));
            data.addProperty("entityClass", chosen.getClass().getName());
            targetObj = chosen;
        } else if ("class".equals(scope)) {
            String clsName = getStr(params, "className", "").trim();
            if (clsName.isEmpty() || isUnsafeReflectClass(clsName)) {
                return AdapterResult.fail("Invalid or restricted className for mod_probe_api.", "RESTRICTED_CLASS");
            }
            Class<?> cls = findClass(clsName);
            if (cls == null) return AdapterResult.fail("Class not found: " + clsName, "CLASS_NOT_FOUND");
            data.addProperty("className", cls.getName());
            data.add("methods", collectPublicMethods(cls, limit));
            return AdapterResult.ok("Probed class " + cls.getName() + " (" + data.getAsJsonArray("methods").size() + " methods).", data);
        } else {
            return AdapterResult.fail("Unknown scope '" + scope + "'. Use 'held', 'block', 'entity', or 'class'.", "INVALID_PARAMS");
        }

        if (targetObj != null) {
            data.add("methods", collectPublicMethods(targetObj.getClass(), limit));
        }
        return AdapterResult.ok("Probed " + scope + " (" + (targetObj != null ? targetObj.getClass().getSimpleName() : "none") + ").", data);
    }

    private static AdapterResult actionModInvokeSafe(ServerPlayer player, JsonObject params) {
        if (!RUNTIME_PROBE_ENABLED) {
            return AdapterResult.fail(
                    "Runtime Probe mode (Route A) is disabled in this bridge build. Rebuild or set enableRuntimeProbe=true in mc-gemini-bridge.json to enable mod_invoke_safe.",
                    "PROBE_DISABLED"
            );
        }
        String scope = getStr(params, "scope", "held").trim().toLowerCase(Locale.ROOT);
        String methodName = getStr(params, "method", "").trim();
        if (methodName.isEmpty() || isUnsafeMethodName(methodName)) {
            return AdapterResult.fail("Missing or restricted method name for mod_invoke_safe.", "RESTRICTED_METHOD");
        }

        Object targetObj = null;
        Class<?> targetCls = null;
        try {
            if ("held".equals(scope) || "item".equals(scope)) {
                ItemStack st = player.getMainHandItem();
                if (st.isEmpty()) return AdapterResult.fail("Main hand is empty.", "EMPTY_HAND");
                targetObj = st.getItem();
                targetCls = targetObj.getClass();
            } else if ("block".equals(scope)) {
                BlockPos bp = resolveTargetBlock(player, params, getStr(params, "filter", ""), 12);
                if (bp == null) return AdapterResult.fail("No target block found.", "NOT_FOUND");
                BlockEntity be = player.serverLevel().getBlockEntity(bp);
                targetObj = be != null ? be : player.serverLevel().getBlockState(bp).getBlock();
                targetCls = targetObj.getClass();
            } else if ("entity".equals(scope)) {
                String filter = getStr(params, "target", getStr(params, "name", "")).toLowerCase(Locale.ROOT);
                List<Entity> ents = player.serverLevel().getEntities(player, player.getBoundingBox().inflate(16.0), e -> e != player && e.isAlive());
                ents.sort(Comparator.comparingDouble(e -> e.distanceToSqr(player)));
                for (Entity e : ents) {
                    String id = BuiltInRegistries.ENTITY_TYPE.getKey(e.getType()).toString().toLowerCase(Locale.ROOT);
                    if (filter.isEmpty() || id.contains(filter) || e.getName().getString().toLowerCase(Locale.ROOT).contains(filter)) {
                        targetObj = e;
                        targetCls = e.getClass();
                        break;
                    }
                }
                if (targetObj == null) return AdapterResult.fail("No matching entity found.", "NOT_FOUND");
            } else if ("static".equals(scope)) {
                String clsName = getStr(params, "className", "").trim();
                if (clsName.isEmpty() || isUnsafeReflectClass(clsName)) {
                    return AdapterResult.fail("Invalid or restricted className.", "RESTRICTED_CLASS");
                }
                targetCls = findClass(clsName);
                if (targetCls == null) return AdapterResult.fail("Class not found: " + clsName, "CLASS_NOT_FOUND");
            } else {
                return AdapterResult.fail("Unknown scope '" + scope + "'.", "INVALID_PARAMS");
            }

            if (isUnsafeReflectClass(targetCls.getName())) {
                return AdapterResult.fail("Class '" + targetCls.getName() + "' is restricted.", "RESTRICTED_CLASS");
            }

            // Support zero-arg or single-arg (Player / ServerPlayer / ItemStack / Level / String / int / boolean)
            Method chosen = null;
            Object[] invokeArgs = new Object[0];
            for (Method m : targetCls.getMethods()) {
                if (!m.getName().equals(methodName)) continue;
                Class<?>[] pt = m.getParameterTypes();
                if (pt.length == 0) {
                    chosen = m;
                    invokeArgs = new Object[0];
                    break;
                }
                if (pt.length == 1) {
                    if (pt[0].isAssignableFrom(ServerPlayer.class)) {
                        chosen = m;
                        invokeArgs = new Object[]{player};
                        break;
                    }
                    if (pt[0] == ItemStack.class) {
                        chosen = m;
                        invokeArgs = new Object[]{player.getMainHandItem()};
                        break;
                    }
                    if (pt[0].isAssignableFrom(ServerLevel.class)) {
                        chosen = m;
                        invokeArgs = new Object[]{player.serverLevel()};
                        break;
                    }
                    if (pt[0] == String.class && params != null && params.has("arg")) {
                        chosen = m;
                        invokeArgs = new Object[]{getStr(params, "arg", "")};
                        break;
                    }
                    if ((pt[0] == int.class || pt[0] == Integer.class) && params != null && params.has("arg")) {
                        chosen = m;
                        invokeArgs = new Object[]{(int) getNum(params, "arg", 0)};
                        break;
                    }
                    if ((pt[0] == boolean.class || pt[0] == Boolean.class) && params != null && params.has("arg")) {
                        chosen = m;
                        invokeArgs = new Object[]{getBool(params, "arg", false)};
                        break;
                    }
                }
            }
            if (chosen == null) {
                return AdapterResult.fail("No compatible safe overload found for " + targetCls.getSimpleName() + "." + methodName, "METHOD_NOT_FOUND");
            }
            Object result = chosen.invoke(targetObj, invokeArgs);
            JsonObject data = new JsonObject();
            data.addProperty("className", targetCls.getName());
            data.addProperty("method", methodName);
            data.addProperty("result", result == null ? "null" : String.valueOf(result));
            return AdapterResult.ok("Invoked " + targetCls.getSimpleName() + "." + methodName + " -> " + data.get("result").getAsString(), data);
        } catch (Exception e) {
            return AdapterResult.fail("Safe invoke failed: " + unwrapMessage(e), "INVOKE_ERROR");
        }
    }

    private static AdapterResult dispatchAutoGenerated(
            MinecraftServer server,
            ServerPlayer player,
            String act,
            JsonObject params
    ) {
        Class<?> autoCls = findClass("io.mcgemini.bridge.neoforge.AutoGeneratedModpackAdapter");
        if (autoCls == null) {
            if ("auto_pack_manifest".equals(act)) {
                return AdapterResult.fail(
                        "No AutoGeneratedModpackAdapter bundled in this build (use Route B 'auto_generate' in WebUI to generate one for your modpack).",
                        "NO_AUTO_ADAPTER"
                );
            }
            return null;
        }
        try {
            Method m = autoCls.getMethod("dispatch", MinecraftServer.class, ServerPlayer.class, String.class, JsonObject.class);
            Object res = m.invoke(null, server, player, act, params);
            if (res instanceof AdapterResult ar) return ar;
        } catch (Exception e) {
            if ("auto_pack_manifest".equals(act)) {
                return AdapterResult.fail("AutoGeneratedModpackAdapter error: " + unwrapMessage(e), "AUTO_ADAPTER_ERROR");
            }
        }
        return null;
    }

    private static JsonArray collectPublicMethods(Class<?> cls, int limit) {
        JsonArray arr = new JsonArray();
        for (Method m : cls.getMethods()) {
            if (m.getDeclaringClass() == Object.class) continue;
            if (isUnsafeMethodName(m.getName())) continue;
            StringBuilder sb = new StringBuilder();
            sb.append(m.getName()).append("(");
            Class<?>[] pt = m.getParameterTypes();
            for (int i = 0; i < pt.length; i++) {
                if (i > 0) sb.append(", ");
                sb.append(pt[i].getSimpleName());
            }
            sb.append(") -> ").append(m.getReturnType().getSimpleName());
            arr.add(sb.toString());
            if (arr.size() >= limit) break;
        }
        return arr;
    }

    private static boolean isUnsafeReflectClass(String className) {
        String c = className.toLowerCase(Locale.ROOT);
        return c.startsWith("java.lang.runtime")
                || c.startsWith("java.lang.process")
                || c.startsWith("java.lang.system")
                || c.startsWith("java.lang.classloader")
                || c.startsWith("java.lang.reflect")
                || c.startsWith("java.io.")
                || c.startsWith("java.nio.file")
                || c.startsWith("java.net.")
                || c.startsWith("javax.script")
                || c.startsWith("sun.")
                || c.startsWith("jdk.")
                || c.contains("unsafe");
    }

    private static boolean isUnsafeMethodName(String name) {
        String n = name.toLowerCase(Locale.ROOT);
        return n.equals("exit") || n.equals("halt") || n.equals("exec")
                || n.equals("load") || n.equals("loadlibrary") || n.equals("setsecuritymanager")
                || n.equals("getclassloader") || n.equals("forname") || n.equals("defineclass");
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

    private static boolean getBool(JsonObject o, String key, boolean fallback) {
        if (o == null || !o.has(key) || o.get(key).isJsonNull()) return fallback;
        try {
            return o.get(key).getAsBoolean();
        } catch (Exception e) {
            return fallback;
        }
    }

    private static Class<?> findClass(String className) {
        try {
            return Class.forName(className);
        } catch (Throwable t) {
            return null;
        }
    }

    private static Object getFieldValue(Object target, String fieldName) {
        if (target == null) return null;
        try {
            Field f = target.getClass().getField(fieldName);
            return f.get(target);
        } catch (Exception e) {
            try {
                Field f = target.getClass().getDeclaredField(fieldName);
                f.setAccessible(true);
                return f.get(target);
            } catch (Exception ignored) {
                return null;
            }
        }
    }

    private static Object invokeNoArg(Object target, String methodName) {
        if (target == null) return null;
        try {
            Method m = target.getClass().getMethod(methodName);
            return m.invoke(target);
        } catch (Exception ignored) {
            return null;
        }
    }

    private static void addReflectedProp(JsonObject out, String key, Object target, String methodName) {
        Object val = invokeNoArg(target, methodName);
        if (val == null) return;
        if (val instanceof Number n) {
            out.addProperty(key, n);
        } else if (val instanceof Boolean b) {
            out.addProperty(key, b);
        } else {
            out.addProperty(key, val.toString());
        }
    }

    private static String unwrapMessage(Throwable t) {
        Throwable cur = t;
        while (cur.getCause() != null && cur.getCause() != cur) {
            cur = cur.getCause();
        }
        String msg = cur.getMessage();
        return (msg == null || msg.isBlank()) ? cur.getClass().getSimpleName() : msg;
    }

    private static Entity aimAtParamsTarget(ServerPlayer player, JsonObject params, double radius) {
        if (params == null) return null;
        if (params.has("x") && params.has("y") && params.has("z")) {
            Vec3 dst = new Vec3(getNum(params, "x", player.getX()), getNum(params, "y", player.getEyeY()), getNum(params, "z", player.getZ()));
            aimAtVec(player, dst);
            return null;
        }
        String filter = getStr(params, "target", getStr(params, "entityName", "")).trim().toLowerCase(Locale.ROOT);
        if (filter.isEmpty()) return null;
        List<Entity> ents = player.serverLevel().getEntities(
                player,
                player.getBoundingBox().inflate(radius),
                e -> e != player && e.isAlive() && e instanceof LivingEntity
        );
        ents.sort(Comparator.comparingDouble(e -> e.distanceToSqr(player)));
        for (Entity e : ents) {
            String type = BuiltInRegistries.ENTITY_TYPE.getKey(e.getType()).toString().toLowerCase(Locale.ROOT);
            String name = e.getName().getString().toLowerCase(Locale.ROOT);
            if (type.contains(filter) || name.contains(filter)) {
                aimAtVec(player, e.getEyePosition());
                return e;
            }
        }
        return null;
    }

    private static void aimAtVec(ServerPlayer player, Vec3 targetPos) {
        if (player instanceof GeminiBotPlayer bot) {
            bot.lookAtPos(targetPos);
            return;
        }
        Vec3 eye = player.getEyePosition();
        double dx = targetPos.x - eye.x;
        double dy = targetPos.y - eye.y;
        double dz = targetPos.z - eye.z;
        double horiz = Math.sqrt(dx * dx + dz * dz);
        float yaw = (float) (Mth.atan2(dz, dx) * (180.0 / Math.PI)) - 90.0f;
        float pitch = (float) (-(Mth.atan2(dy, horiz) * (180.0 / Math.PI)));
        player.setYRot(yaw);
        player.setYHeadRot(yaw);
        player.setXRot(Mth.clamp(pitch, -90.0f, 90.0f));
    }
}
