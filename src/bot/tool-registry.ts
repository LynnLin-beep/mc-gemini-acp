import { z } from 'zod';
import type { ActionResult, ToolDefinitionMeta } from '../types.js';
import type { BotController } from './bot-controller.js';
import { formatSnapshotCompact } from './perception.js';

export interface RegisteredTool {
  name: string;
  category: string;
  description: string;
  shape: z.ZodRawShape;
  handler: (controller: BotController, args: Record<string, unknown>) => Promise<ActionResult>;
}

function defineTool<T extends z.ZodRawShape>(spec: {
  name: string;
  category: string;
  description: string;
  shape: T;
  handler: (controller: BotController, args: z.infer<z.ZodObject<T>>) => Promise<ActionResult>;
}): RegisteredTool {
  const schema = z.object(spec.shape);
  return {
    name: spec.name,
    category: spec.category,
    description: spec.description,
    shape: spec.shape,
    handler: async (controller, rawArgs) => {
      const parsed = schema.safeParse(rawArgs ?? {});
      if (!parsed.success) {
        return {
          ok: false,
          message: `Invalid parameters for ${spec.name}: ${parsed.error.issues
            .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
            .join('; ')}`,
          errorCode: 'VALIDATION_ERROR',
        };
      }
      return controller.executeSafe(() => spec.handler(controller, parsed.data));
    },
  };
}

export const MC_TOOLS: RegisteredTool[] = [
  // ==================== PERCEPTION ====================
  defineTool({
    name: 'mc_get_state',
    category: 'perception',
    description:
      'Get full real-time Minecraft player state: health, food, coordinates, dimension, day phase, inventory, armor, nearby players, hostile mobs, nearby interesting blocks, waypoints, active task, and recent chat.',
    shape: {
      compact: z.boolean().optional().describe('If true, return a concise human-readable text summary in message.'),
    },
    handler: async (ctrl, { compact }) => {
      const snapshot = ctrl.getSnapshot();
      return {
        ok: true,
        message: compact
          ? formatSnapshotCompact(snapshot, ctrl.config.mc.geyserPrefix)
          : `State snapshot for ${snapshot.username} (connected=${snapshot.connected}).`,
        data: snapshot,
      };
    },
  }),
  defineTool({
    name: 'mc_find_blocks',
    category: 'perception',
    description:
      'Search nearby blocks by name or alias (supports aliases like log, planks, iron_ore, diamond_ore, coal_ore, bed, chest, furnace).',
    shape: {
      blockName: z.string().min(1).describe('Block name or alias (e.g. "oak_log", "iron_ore", "crafting_table").'),
      maxDistance: z.number().min(1).max(96).optional().describe('Search radius in blocks (default 32).'),
      maxCount: z.number().min(1).max(50).optional().describe('Max results to return (default 15).'),
    },
    handler: (ctrl, args) => ctrl.skills.findBlocks(args.blockName, args.maxDistance, args.maxCount),
  }),

  // ==================== COMMUNICATION ====================
  defineTool({
    name: 'mc_chat',
    category: 'chat',
    description: 'Send a public chat message in the Minecraft server to talk with other players.',
    shape: {
      message: z.string().min(1).max(1000).describe('Message to say in Minecraft chat.'),
    },
    handler: (ctrl, args) => ctrl.skills.chat(args.message),
  }),
  defineTool({
    name: 'mc_whisper',
    category: 'chat',
    description: 'Send a private whisper (/msg) to a specific player.',
    shape: {
      username: z.string().min(1).describe('Target player username.'),
      message: z.string().min(1).max(200).describe('Whisper text.'),
    },
    handler: (ctrl, args) => ctrl.skills.whisper(args.username, args.message),
  }),
  defineTool({
    name: 'mc_run_command',
    category: 'chat',
    description: 'Run a Minecraft slash command (non-social commands require MC_PROFILE=operator).',
    shape: {
      command: z.string().min(1).describe('Slash command, e.g. "/list" or "/tp ...".'),
    },
    handler: (ctrl, args) => ctrl.skills.runCommand(args.command),
  }),

  // ==================== MOVEMENT & NAVIGATION ====================
  defineTool({
    name: 'mc_go_to',
    category: 'movement',
    description: 'Navigate using A* pathfinding to exact (x, y, z) coordinates.',
    shape: {
      x: z.number(),
      y: z.number(),
      z: z.number(),
      range: z.number().min(0).max(10).optional().describe('Acceptable stopping distance (default 1).'),
    },
    handler: (ctrl, args) => ctrl.skills.goToPosition(args.x, args.y, args.z, args.range),
  }),
  defineTool({
    name: 'mc_go_to_player',
    category: 'movement',
    description: 'Walk over to a visible player and look at them.',
    shape: {
      username: z.string().min(1),
      range: z.number().min(1).max(10).optional(),
    },
    handler: (ctrl, args) => ctrl.skills.goToPlayer(args.username, args.range),
  }),
  defineTool({
    name: 'mc_go_to_entity',
    category: 'movement',
    description: 'Navigate near the closest entity matching the given name (mob, villager, boat, etc.).',
    shape: {
      entityName: z.string().min(1),
      range: z.number().min(1).max(10).optional(),
    },
    handler: (ctrl, args) => ctrl.skills.goToEntity(args.entityName, args.range),
  }),
  defineTool({
    name: 'mc_go_to_surface',
    category: 'movement',
    description: 'Safely navigate out of caves/underground back to the sunlit surface.',
    shape: {},
    handler: (ctrl) => ctrl.skills.goToSurface(),
  }),
  defineTool({
    name: 'mc_flee',
    category: 'movement',
    description: 'Run away from the nearest hostile mob or named threat.',
    shape: {
      distance: z.number().min(5).max(32).optional(),
      threatName: z.string().optional(),
    },
    handler: (ctrl, args) => ctrl.skills.flee(args.distance, args.threatName),
  }),
  defineTool({
    name: 'mc_wander',
    category: 'movement',
    description: 'Explore/wander randomly within a radius around the current position.',
    shape: {
      radius: z.number().min(3).max(32).optional(),
    },
    handler: (ctrl, args) => ctrl.skills.wander(args.radius),
  }),
  defineTool({
    name: 'mc_look_at',
    category: 'movement',
    description: 'Turn head to look at a player or (x, y, z) position.',
    shape: {
      player: z.string().optional(),
      x: z.number().optional(),
      y: z.number().optional(),
      z: z.number().optional(),
    },
    handler: (ctrl, args) => ctrl.skills.lookAt(args),
  }),
  defineTool({
    name: 'mc_control',
    category: 'movement',
    description: 'Perform a low-level player movement/emote control (jump, sneak, sprint, forward, back, left, right, swing_arm).',
    shape: {
      action: z.enum(['jump', 'sneak', 'sprint', 'forward', 'back', 'left', 'right', 'swing_arm']),
      durationMs: z.number().min(100).max(5000).optional(),
    },
    handler: (ctrl, args) => ctrl.skills.performControl(args.action, args.durationMs),
  }),
  defineTool({
    name: 'mc_mount',
    category: 'movement',
    description: 'Mount a nearby boat, horse, minecart, or other rideable entity.',
    shape: {
      entityName: z.string().optional(),
    },
    handler: (ctrl, args) => ctrl.skills.mountEntity(args.entityName),
  }),
  defineTool({
    name: 'mc_dismount',
    category: 'movement',
    description: 'Dismount from the current boat, horse, or vehicle.',
    shape: {},
    handler: (ctrl) => ctrl.skills.dismount(),
  }),
  defineTool({
    name: 'mc_stop',
    category: 'movement',
    description: 'Immediately stop any active task, movement, digging, combat, follow, or guard mode.',
    shape: {},
    handler: (ctrl) => ctrl.skills.stopAll(),
  }),

  // ==================== MINING & GATHERING ====================
  defineTool({
    name: 'mc_collect_block',
    category: 'mining',
    description:
      'Find, mine with the best tool, and pick up drops for N blocks of a given type or alias (e.g. "log", "stone", "iron_ore", "diamond_ore").',
    shape: {
      blockName: z.string().min(1),
      count: z.number().int().min(1).max(64).optional(),
      maxDistance: z.number().min(4).max(64).optional(),
    },
    handler: (ctrl, args) => ctrl.skills.collectBlock(args.blockName, args.count, args.maxDistance),
  }),
  defineTool({
    name: 'mc_dig_block',
    category: 'mining',
    description: 'Dig/break the specific block at coordinates (x, y, z).',
    shape: { x: z.number(), y: z.number(), z: z.number() },
    handler: (ctrl, args) => ctrl.skills.digBlockAt(args.x, args.y, args.z),
  }),
  defineTool({
    name: 'mc_dig_area',
    category: 'mining',
    description: 'Excavate all solid blocks within a 3D bounding box (max 256 blocks per call).',
    shape: {
      x1: z.number(),
      y1: z.number(),
      z1: z.number(),
      x2: z.number(),
      y2: z.number(),
      z2: z.number(),
    },
    handler: (ctrl, args) => ctrl.skills.digArea(args.x1, args.y1, args.z1, args.x2, args.y2, args.z2),
  }),
  defineTool({
    name: 'mc_strip_mine',
    category: 'mining',
    description: 'Dig a safe 1x2 mining tunnel in a cardinal direction with lava detection and optional torch placement.',
    shape: {
      direction: z.enum(['north', 'south', 'east', 'west']),
      length: z.number().int().min(1).max(48).optional(),
      placeTorches: z.boolean().optional(),
    },
    handler: (ctrl, args) => ctrl.skills.stripMine(args.direction, args.length, args.placeTorches),
  }),

  // ==================== BUILDING & INTERACTION ====================
  defineTool({
    name: 'mc_place_block',
    category: 'building',
    description: 'Place a block from inventory at exact coordinates (x, y, z).',
    shape: {
      blockName: z.string().min(1),
      x: z.number(),
      y: z.number(),
      z: z.number(),
    },
    handler: (ctrl, args) => ctrl.skills.placeBlock(args.blockName, args.x, args.y, args.z),
  }),
  defineTool({
    name: 'mc_build_structure',
    category: 'building',
    description:
      'Build a structured blueprint (shelter, wall, floor, pillar, bridge) or a custom 3D block layout using materials from inventory.',
    shape: {
      blueprint: z.enum(['shelter', 'pillar', 'wall', 'floor', 'bridge', 'custom']),
      material: z.string().min(1).describe('Default block material (e.g. "cobblestone", "oak_planks").'),
      origin: z.object({ x: z.number(), y: z.number(), z: z.number() }).optional(),
      width: z.number().int().min(1).max(11).optional(),
      height: z.number().int().min(1).max(8).optional(),
      length: z.number().int().min(1).max(15).optional(),
      blocks: z
        .array(
          z.object({
            dx: z.number(),
            dy: z.number(),
            dz: z.number(),
            block: z.string().optional(),
          })
        )
        .optional()
        .describe('Relative block placements when blueprint="custom".'),
    },
    handler: (ctrl, args) => ctrl.skills.buildStructure(args),
  }),
  defineTool({
    name: 'mc_activate_block',
    category: 'building',
    description: 'Right-click/interact with a block at (x, y, z): doors, levers, buttons, trapdoors, bells, fence gates.',
    shape: { x: z.number(), y: z.number(), z: z.number() },
    handler: (ctrl, args) => ctrl.skills.activateBlock(args.x, args.y, args.z),
  }),
  defineTool({
    name: 'mc_use_held_item',
    category: 'building',
    description: 'Right-click using the currently held item (buckets, potions, shields, flint_and_steel, bonemeal, etc.).',
    shape: {
      durationMs: z.number().min(0).max(5000).optional(),
    },
    handler: (ctrl, args) => ctrl.skills.useHeldItem(args.durationMs),
  }),

  // ==================== CRAFTING, SMELTING & STORAGE ====================
  defineTool({
    name: 'mc_list_craftable',
    category: 'crafting',
    description: 'List items currently craftable from inventory (automatically checks nearby crafting table).',
    shape: {},
    handler: (ctrl) => ctrl.skills.listCraftableItems(),
  }),
  defineTool({
    name: 'mc_craft',
    category: 'crafting',
    description:
      'Craft an item by name (automatically locates or places a crafting_table from inventory if 3x3 recipe is needed).',
    shape: {
      itemName: z.string().min(1),
      count: z.number().int().min(1).max(64).optional(),
    },
    handler: (ctrl, args) => ctrl.skills.craftItem(args.itemName, args.count),
  }),
  defineTool({
    name: 'mc_smelt',
    category: 'crafting',
    description: 'Smelt items in a nearby furnace/blast_furnace/smoker (auto-places furnace from inventory if needed) and collect output.',
    shape: {
      inputName: z.string().min(1).describe('Item to smelt (e.g. "raw_iron", "cobblestone", "beef").'),
      count: z.number().int().min(1).max(64).optional(),
      fuelName: z.string().optional().describe('Optional fuel item name (auto-selects coal/charcoal/planks if omitted).'),
    },
    handler: (ctrl, args) => ctrl.skills.smeltItem(args.inputName, args.count, args.fuelName),
  }),
  defineTool({
    name: 'mc_inspect_chest',
    category: 'storage',
    description: 'Open and inspect contents of the nearest chest/barrel (or one at specific coordinates).',
    shape: {
      x: z.number().optional(),
      y: z.number().optional(),
      z: z.number().optional(),
    },
    handler: (ctrl, args) =>
      ctrl.skills.inspectChest(
        args.x !== undefined && args.y !== undefined && args.z !== undefined
          ? { x: args.x, y: args.y, z: args.z }
          : undefined
      ),
  }),
  defineTool({
    name: 'mc_chest_transfer',
    category: 'storage',
    description: 'Deposit or withdraw items from a nearby chest/barrel.',
    shape: {
      action: z.enum(['deposit', 'withdraw']),
      itemName: z.string().min(1),
      count: z.number().int().min(1).max(64).optional(),
      x: z.number().optional(),
      y: z.number().optional(),
      z: z.number().optional(),
    },
    handler: (ctrl, args) =>
      ctrl.skills.chestTransfer(
        args.action,
        args.itemName,
        args.count,
        args.x !== undefined && args.y !== undefined && args.z !== undefined
          ? { x: args.x, y: args.y, z: args.z }
          : undefined
      ),
  }),

  // ==================== INVENTORY, EQUIPMENT & TRADING ====================
  defineTool({
    name: 'mc_equip',
    category: 'inventory',
    description: 'Equip an item from inventory to hand, off-hand, head, torso, legs, or feet.',
    shape: {
      itemName: z.string().min(1),
      destination: z.enum(['hand', 'off-hand', 'head', 'torso', 'legs', 'feet']).optional(),
    },
    handler: (ctrl, args) => ctrl.skills.equipItem(args.itemName, args.destination),
  }),
  defineTool({
    name: 'mc_equip_best_gear',
    category: 'inventory',
    description: 'Automatically equip best armor set, strongest weapon, and shield.',
    shape: {},
    handler: (ctrl) => ctrl.skills.equipBestGear(),
  }),
  defineTool({
    name: 'mc_drop_item',
    category: 'inventory',
    description: 'Drop an item from inventory onto the ground.',
    shape: {
      itemName: z.string().min(1),
      count: z.number().int().min(1).max(64).optional(),
    },
    handler: (ctrl, args) => ctrl.skills.dropItem(args.itemName, args.count),
  }),
  defineTool({
    name: 'mc_give_item',
    category: 'inventory',
    description: 'Walk up to a player and toss them the requested item(s).',
    shape: {
      playerName: z.string().min(1),
      itemName: z.string().min(1),
      count: z.number().int().min(1).max(64).optional(),
    },
    handler: (ctrl, args) => ctrl.skills.giveItemToPlayer(args.playerName, args.itemName, args.count),
  }),
  defineTool({
    name: 'mc_eat',
    category: 'inventory',
    description: 'Eat the best available food (or a specific food item) from inventory.',
    shape: {
      foodName: z.string().optional(),
    },
    handler: (ctrl, args) => ctrl.skills.eatFood(args.foodName),
  }),
  defineTool({
    name: 'mc_pickup_items',
    category: 'inventory',
    description: 'Walk over nearby dropped item entities to collect loot.',
    shape: {
      radius: z.number().min(2).max(24).optional(),
    },
    handler: (ctrl, args) => ctrl.skills.pickupNearbyItems(args.radius),
  }),
  defineTool({
    name: 'mc_trade_villager',
    category: 'inventory',
    description: 'Inspect available trades of the nearest villager (omit tradeIndex) or execute a specific trade.',
    shape: {
      tradeIndex: z.number().int().min(0).optional(),
      count: z.number().int().min(1).max(16).optional(),
    },
    handler: (ctrl, args) => ctrl.skills.tradeWithVillager(args.tradeIndex, args.count),
  }),

  // ==================== COMBAT & SURVIVAL ====================
  defineTool({
    name: 'mc_attack',
    category: 'combat',
    description: 'Equip best weapon and attack a nearby mob/entity (pass "hostile" for nearest hostile mob). Retreats if health drops too low.',
    shape: {
      targetName: z.string().min(1),
      retreatHealth: z.number().min(0).max(18).optional(),
    },
    handler: (ctrl, args) => ctrl.skills.attackEntity(args.targetName, args.retreatHealth),
  }),
  defineTool({
    name: 'mc_sleep',
    category: 'combat',
    description: 'Find a nearby bed (or place one from inventory) and sleep through the night.',
    shape: {},
    handler: (ctrl) => ctrl.skills.sleepInBed(),
  }),
  defineTool({
    name: 'mc_wake_up',
    category: 'combat',
    description: 'Leave the bed and wake up.',
    shape: {},
    handler: (ctrl) => ctrl.skills.wakeUp(),
  }),

  // ==================== FARMING, ANIMALS & FISHING ====================
  defineTool({
    name: 'mc_farm_crops',
    category: 'farming',
    description: 'Harvest mature crops (wheat, carrots, potatoes, beetroots, nether_wart) and optionally replant seeds.',
    shape: {
      radius: z.number().min(3).max(24).optional(),
      replant: z.boolean().optional(),
    },
    handler: (ctrl, args) => ctrl.skills.farmCrops(args.radius, args.replant),
  }),
  defineTool({
    name: 'mc_breed_animals',
    category: 'farming',
    description: 'Feed nearby animals (cow, sheep, pig, chicken, etc.) with matching food to breed them.',
    shape: {
      animalName: z.string().min(1),
      radius: z.number().min(4).max(24).optional(),
    },
    handler: (ctrl, args) => ctrl.skills.breedAnimals(args.animalName, args.radius),
  }),
  defineTool({
    name: 'mc_fish',
    category: 'farming',
    description: 'Go to nearby water with a fishing_rod and catch fish/treasure.',
    shape: {
      catches: z.number().int().min(1).max(10).optional(),
    },
    handler: (ctrl, args) => ctrl.skills.goFishing(args.catches),
  }),

  // ==================== MEMORY & MODES ====================
  defineTool({
    name: 'mc_save_waypoint',
    category: 'memory',
    description: 'Save the current coordinates as a named persistent waypoint (e.g. "home", "mine", "village").',
    shape: {
      name: z.string().min(1).max(40),
      note: z.string().max(200).optional(),
    },
    handler: (ctrl, args) => ctrl.skills.saveWaypoint(args.name, args.note),
  }),
  defineTool({
    name: 'mc_go_to_waypoint',
    category: 'memory',
    description: 'Navigate to a previously saved named waypoint.',
    shape: {
      name: z.string().min(1),
    },
    handler: (ctrl, args) => ctrl.skills.goToWaypoint(args.name),
  }),
  defineTool({
    name: 'mc_list_waypoints',
    category: 'memory',
    description: 'List all saved waypoints.',
    shape: {},
    handler: (ctrl) => ctrl.skills.listWaypoints(),
  }),
  defineTool({
    name: 'mc_delete_waypoint',
    category: 'memory',
    description: 'Delete a saved waypoint by name.',
    shape: {
      name: z.string().min(1),
    },
    handler: (ctrl, args) => ctrl.skills.deleteWaypoint(args.name),
  }),
  defineTool({
    name: 'mc_save_note',
    category: 'memory',
    description: 'Save a persistent text note (plans, chest labels, player preferences, base info).',
    shape: {
      note: z.string().min(1).max(500),
    },
    handler: (ctrl, args) => ctrl.skills.saveNote(args.note),
  }),
  defineTool({
    name: 'mc_get_notes',
    category: 'memory',
    description: 'Retrieve saved persistent memory notes.',
    shape: {},
    handler: (ctrl) => ctrl.skills.getNotes(),
  }),
  defineTool({
    name: 'mc_plan',
    category: 'memory',
    description:
      'Manage a persistent multi-step plan checklist (set/get/update_step/clear) so interrupted complex goals can resume cleanly.',
    shape: {
      action: z.enum(['get', 'set', 'update_step', 'clear']),
      goal: z.string().max(120).optional(),
      steps: z.array(z.string().min(1)).max(12).optional(),
      stepIndex: z.number().int().min(0).optional(),
      status: z.enum(['pending', 'in_progress', 'done', 'failed']).optional(),
    },
    handler: (ctrl, args) => ctrl.skills.managePlan(args),
  }),
  defineTool({
    name: 'mc_set_mood',
    category: 'memory',
    description:
      'Update companion mood state (decays naturally after 15m) and optionally record a shared adventure episode.',
    shape: {
      mood: z.enum(['energetic', 'happy', 'cozy', 'focused', 'shaken']),
      reason: z.string().max(120).optional(),
      episode: z.string().max(240).optional(),
    },
    handler: (ctrl, args) => ctrl.skills.setMood(args.mood, args.reason, args.episode),
  }),
  defineTool({
    name: 'mc_shared_chests',
    category: 'storage',
    description:
      'List, register, or scan & auto-categorize shared base chests (ores, wood, crops, books_gear, blocks, misc) used by recursive crafting and auto-sorting.',
    shape: {
      action: z.enum(['list', 'register', 'scan']),
      x: z.number().optional(),
      y: z.number().optional(),
      z: z.number().optional(),
      category: z.enum(['ores', 'wood', 'crops', 'books_gear', 'blocks', 'misc']).optional(),
    },
    handler: (ctrl, args) => ctrl.skills.manageSharedChests(args),
  }),
  defineTool({
    name: 'mc_store_shared',
    category: 'storage',
    description:
      'Automatically sort and deposit surplus inventory items into categorized shared chests while preserving personal tools, weapons, armor, torches, and food.',
    shape: {
      radius: z.number().min(4).max(48).optional(),
    },
    handler: (ctrl, args) => ctrl.skills.storeToSharedChests(args.radius),
  }),
  defineTool({
    name: 'mc_set_mode',
    category: 'modes',
    description:
      'Toggle autonomous background survival/companion modes: self_defense, auto_eat, auto_armor, cowardice, follow (requires targetPlayer), or guard.',
    shape: {
      mode: z.enum(['self_defense', 'auto_eat', 'auto_armor', 'cowardice', 'follow', 'guard']),
      enabled: z.boolean(),
      targetPlayer: z.string().optional(),
      guardRadius: z.number().min(4).max(32).optional(),
    },
    handler: (ctrl, args) => ctrl.skills.setAutonomousMode(args),
  }),

  // ==================== MODPACK EXTENSIONS ====================
  defineTool({
    name: 'mc_list_mods',
    category: 'modpack',
    description:
      'List loaded Minecraft mods and custom mod actions reported by the Fabric/NeoForge Mod Bridge (returns vanilla info in Mineflayer mode).',
    shape: {},
    handler: async (ctrl) => {
      const snap = ctrl.getSnapshot();
      return {
        ok: true,
        message: `Backend is ${snap.backend} (${snap.modLoader ?? 'vanilla'}), ${snap.loadedMods?.length ?? 0} mod(s) loaded.`,
        data: {
          backend: snap.backend,
          modLoader: snap.modLoader ?? 'vanilla',
          mods: snap.loadedMods ?? [],
        },
      };
    },
  }),
  defineTool({
    name: 'mc_mod_action',
    category: 'modpack',
    description:
      'Invoke a universal or modpack-specific action on the NeoForge Mod Bridge. Universal: mod_summary, mod_search_items, mod_probe_api, mod_invoke_safe, auto_pack_manifest, inspect_entity, interact_entity, sneak_right_click_block, inspect_capabilities, open_menu, inspect_menu, click_menu, close_menu, search_recipes, find_by_tag. Modpack adapters: create_inspect_kinetic, create_crank, create_wrench, create_depot_transfer, ysm_status, ysm_set_model, ysm_play_anim, maid_list, maid_interact, maid_give, maid_take, cooking_scan, cooking_insert, cooking_take, cooking_cut, confluence_status, confluence_scan, confluence_interact, tacz_inspect, tacz_shoot, tacz_reload, tacz_bolt, tacz_fire_mode, irons_status, irons_cast, slashblade_status, slashblade_art, revive_status, revive_player, revive_give_up, bd_list, bd_take, bd_store, ftb_quests_status, ftb_quests_claim, backpack_inspect, music_interact.',
    shape: {
      action: z
        .string()
        .min(1)
        .describe(
          'Action name (e.g. "mod_summary", "create_inspect_kinetic", "ysm_set_model", "maid_list", "cooking_scan", "confluence_scan", "open_menu", "search_recipes").'
        ),
      params: z.record(z.unknown()).optional().describe('Optional JSON parameters for the custom mod action.'),
    },
    handler: async (_ctrl, args) => ({
      ok: false,
      message: `Custom mod action "${args.action}" requires MC_BACKEND=mod_bridge with a connected Fabric/NeoForge companion mod.`,
      errorCode: 'MOD_BRIDGE_REQUIRED',
    }),
  }),
  defineTool({
    name: 'mc_interact_entity',
    category: 'modpack',
    description:
      'Right-click / interact with a nearby vanilla or modded entity (e.g. Touhou Little Maid, Confluence NPC, Villager, Hamster pet, Create seat, or mountable broom).',
    shape: {
      entityName: z.string().min(1).describe('Entity name or registry ID substring (e.g. "maid", "villager", "hamster").'),
      sneak: z.boolean().optional().describe('If true, hold shift while interacting.'),
    },
    handler: async (ctrl, args) => {
      const bot = ctrl.getBot();
      if (!bot || !ctrl.isConnected()) {
        return { ok: false, message: 'Minecraft bot is not connected.' };
      }
      const target = bot.nearestEntity(
        (e) =>
          (e.name ?? '').toLowerCase().includes(args.entityName.toLowerCase()) ||
          (e.username ?? '').toLowerCase().includes(args.entityName.toLowerCase())
      );
      if (!target) {
        return { ok: false, message: `No entity matching "${args.entityName}" nearby.`, errorCode: 'NOT_FOUND' };
      }
      await bot.activateEntity(target);
      return { ok: true, message: `Interacted with entity ${target.name ?? target.username ?? 'unknown'}.` };
    },
  }),
  defineTool({
    name: 'mc_inspect_entity',
    category: 'modpack',
    description:
      'Inspect a nearby vanilla or modded entity: health, position, held item, backpack/inventory, and mod NBT fields (Touhou Maid task/owner/affection, YSM model, NPC trades).',
    shape: {
      entityName: z.string().optional().describe('Optional entity name or registry ID substring (defaults to nearest entity).'),
      radius: z.number().min(2).max(32).optional().describe('Search radius in blocks (default 16).'),
    },
    handler: async (ctrl, args) => {
      const bot = ctrl.getBot();
      if (!bot || !ctrl.isConnected()) {
        return { ok: false, message: 'Minecraft bot is not connected.' };
      }
      const target = bot.nearestEntity((e) => {
        if (!args.entityName) return e !== bot.entity;
        const q = args.entityName.toLowerCase();
        return (e.name ?? '').toLowerCase().includes(q) || (e.username ?? '').toLowerCase().includes(q);
      });
      if (!target) {
        return { ok: false, message: 'No matching entity nearby.', errorCode: 'NOT_FOUND' };
      }
      return {
        ok: true,
        message: `Entity ${target.name ?? target.username ?? 'unknown'} at (${Math.round(target.position.x)}, ${Math.round(target.position.y)}, ${Math.round(target.position.z)}).`,
        data: { name: target.name, username: target.username, type: target.type, position: target.position },
      };
    },
  }),
  defineTool({
    name: 'mc_get_block_nbt',
    category: 'modpack',
    description:
      'Inspect block state properties and block entity NBT data at (x, y, z) (especially useful for modded machines, pipes, energy/fluid storage, and signs).',
    shape: {
      x: z.number(),
      y: z.number(),
      z: z.number(),
    },
    handler: async (ctrl, args) => {
      const bot = ctrl.getBot();
      if (!bot || !ctrl.isConnected()) {
        return { ok: false, message: 'Minecraft bot is not connected.' };
      }
      const { Vec3 } = await import('vec3');
      const block = bot.blockAt(new Vec3(Math.floor(args.x), Math.floor(args.y), Math.floor(args.z)));
      if (!block) {
        return { ok: false, message: `Block at (${args.x}, ${args.y}, ${args.z}) is not loaded.` };
      }
      return {
        ok: true,
        message: `Block at (${args.x}, ${args.y}, ${args.z}) is ${block.name}.`,
        data: {
          name: block.name,
          properties: block.getProperties?.() ?? {},
          entity: (block as unknown as { entity?: unknown }).entity ?? null,
        },
      };
    },
  }),
];

export const MC_TOOL_MAP = new Map<string, RegisteredTool>(MC_TOOLS.map((t) => [t.name, t]));

export function listToolMetadata(): ToolDefinitionMeta[] {
  return MC_TOOLS.map((t) => ({
    name: t.name,
    category: t.category,
    description: t.description,
    inputSchema: Object.fromEntries(
      Object.entries(t.shape).map(([k, v]) => [k, (v as z.ZodTypeAny).description ?? ''])
    ),
  }));
}

export function validateToolInput(
  name: string,
  rawArgs: Record<string, unknown>
): { ok: true; data: Record<string, unknown> } | { ok: false; result: ActionResult } {
  const tool = MC_TOOL_MAP.get(name);
  if (!tool) {
    return {
      ok: false,
      result: {
        ok: false,
        message: `Unknown tool "${name}".`,
        errorCode: 'UNKNOWN_TOOL',
      },
    };
  }
  const parsed = z.object(tool.shape).safeParse(rawArgs ?? {});
  if (!parsed.success) {
    return {
      ok: false,
      result: {
        ok: false,
        message: `Invalid parameters for ${name}: ${parsed.error.issues
          .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
          .join('; ')}`,
        errorCode: 'VALIDATION_ERROR',
      },
    };
  }
  return { ok: true, data: parsed.data as Record<string, unknown> };
}

export async function dispatchTool(
  controller: BotController,
  name: string,
  args: Record<string, unknown>
): Promise<ActionResult> {
  const tool = MC_TOOL_MAP.get(name);
  if (!tool) {
    return {
      ok: false,
      message: `Unknown tool "${name}".`,
      errorCode: 'UNKNOWN_TOOL',
    };
  }
  return tool.handler(controller, args);
}
