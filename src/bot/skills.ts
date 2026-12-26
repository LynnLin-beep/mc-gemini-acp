import type { Bot } from 'mineflayer';
import type { Entity } from 'prismarine-entity';
import type { Item } from 'prismarine-item';
import { Vec3 } from 'vec3';
import pathfinderPkg from 'mineflayer-pathfinder';
import minecraftData from 'minecraft-data';
import type {
  ActionResult,
  BotModesState,
  BotMood,
  ChestCategory,
  OperatingProfile,
  PlanStep,
  Vec3Like,
} from '../types.js';
import type { TaskManager } from './task-manager.js';
import { classifyItemCategory, type BotMemory } from './memory.js';
import { HOSTILE_MOBS, roundPos } from './perception.js';
import { buildRecursiveCraftPlan } from './recursive-craft.js';
import { resolveOnlinePlayerName } from './geyser-compat.js';
import { expandVersionAwareBlockAliases } from '../bridge/version-compat.js';

const { Movements, goals } = pathfinderPkg;

const BLOCK_ALIASES: Record<string, string[]> = {
  log: ['oak_log', 'spruce_log', 'birch_log', 'jungle_log', 'acacia_log', 'dark_oak_log', 'mangrove_log', 'cherry_log'],
  wood: ['oak_log', 'spruce_log', 'birch_log', 'jungle_log', 'acacia_log', 'dark_oak_log', 'mangrove_log', 'cherry_log'],
  planks: ['oak_planks', 'spruce_planks', 'birch_planks', 'jungle_planks', 'acacia_planks', 'dark_oak_planks', 'mangrove_planks', 'cherry_planks', 'bamboo_planks'],
  coal_ore: ['coal_ore', 'deepslate_coal_ore'],
  iron_ore: ['iron_ore', 'deepslate_iron_ore'],
  copper_ore: ['copper_ore', 'deepslate_copper_ore'],
  gold_ore: ['gold_ore', 'deepslate_gold_ore', 'nether_gold_ore'],
  redstone_ore: ['redstone_ore', 'deepslate_redstone_ore'],
  lapis_ore: ['lapis_ore', 'deepslate_lapis_ore'],
  diamond_ore: ['diamond_ore', 'deepslate_diamond_ore'],
  emerald_ore: ['emerald_ore', 'deepslate_emerald_ore'],
  bed: ['white_bed', 'red_bed', 'blue_bed', 'green_bed', 'yellow_bed', 'black_bed', 'orange_bed', 'purple_bed', 'cyan_bed', 'light_blue_bed', 'lime_bed', 'pink_bed', 'gray_bed', 'light_gray_bed', 'brown_bed', 'magenta_bed'],
  wool: ['white_wool', 'light_gray_wool', 'gray_wool', 'black_wool', 'brown_wool', 'red_wool', 'orange_wool', 'yellow_wool', 'lime_wool', 'green_wool', 'cyan_wool', 'light_blue_wool', 'blue_wool', 'purple_wool', 'magenta_wool', 'pink_wool'],
  chest: ['chest', 'trapped_chest', 'barrel'],
  furnace: ['furnace', 'blast_furnace', 'smoker'],
};

const FUEL_PREFERENCE = [
  'coal',
  'charcoal',
  'coal_block',
  'blaze_rod',
  'lava_bucket',
  'dried_kelp_block',
  'oak_planks',
  'spruce_planks',
  'birch_planks',
  'jungle_planks',
  'acacia_planks',
  'dark_oak_planks',
  'oak_log',
  'spruce_log',
  'birch_log',
  'stick',
  'bamboo',
];

function fuelSmeltCapacity(itemName: string): number {
  if (itemName === 'coal' || itemName === 'charcoal') return 8;
  if (itemName === 'coal_block') return 80;
  if (itemName === 'blaze_rod') return 12;
  if (itemName === 'lava_bucket') return 100;
  if (itemName === 'dried_kelp_block') return 20;
  if (itemName === 'scaffolding') return 2;
  if (itemName === 'bamboo' || itemName === 'stick' || itemName.endsWith('_sapling')) {
    return 0.5;
  }
  if (
    itemName.endsWith('_planks') ||
    itemName.endsWith('_log') ||
    itemName.endsWith('_wood') ||
    itemName.endsWith('_stem') ||
    itemName.endsWith('_hyphae') ||
    itemName === 'bamboo_block'
  ) {
    return 1.5;
  }
  // Conservative default for less common furnace fuels.
  return 1;
}

const WEAPON_RANK = [
  'netherite_sword',
  'diamond_sword',
  'iron_sword',
  'stone_sword',
  'golden_sword',
  'wooden_sword',
  'netherite_axe',
  'diamond_axe',
  'iron_axe',
  'stone_axe',
  'trident',
  'mace',
];

const UNDESIRABLE_FOODS = new Set([
  'rotten_flesh',
  'spider_eye',
  'poisonous_potato',
  'pufferfish',
  'chorus_fruit',
]);

const BREEDING_FOOD: Record<string, string[]> = {
  cow: ['wheat'],
  mooshroom: ['wheat'],
  sheep: ['wheat'],
  goat: ['wheat'],
  pig: ['carrot', 'potato', 'beetroot'],
  chicken: ['wheat_seeds', 'beetroot_seeds', 'melon_seeds', 'pumpkin_seeds', 'torchflower_seeds'],
  horse: ['golden_apple', 'golden_carrot'],
  donkey: ['golden_apple', 'golden_carrot'],
  wolf: ['beef', 'cooked_beef', 'porkchop', 'cooked_porkchop', 'mutton', 'cooked_mutton', 'chicken', 'cooked_chicken', 'rotten_flesh'],
  cat: ['cod', 'salmon'],
  rabbit: ['carrot', 'golden_carrot', 'dandelion'],
  fox: ['sweet_berries', 'glow_berries'],
  bee: ['dandelion', 'poppy', 'blue_orchid', 'allium', 'azure_bluet', 'oxeye_daisy', 'cornflower', 'lily_of_the_valley', 'sunflower'],
};

const CROP_MATURE_AGE: Record<string, { age: number; seed: string }> = {
  wheat: { age: 7, seed: 'wheat_seeds' },
  carrots: { age: 7, seed: 'carrot' },
  potatoes: { age: 7, seed: 'potato' },
  beetroots: { age: 3, seed: 'beetroot_seeds' },
  nether_wart: { age: 3, seed: 'nether_wart' },
};

const INTERACTIVE_BLOCKS = new Set([
  'chest',
  'trapped_chest',
  'ender_chest',
  'barrel',
  'furnace',
  'blast_furnace',
  'smoker',
  'crafting_table',
  'anvil',
  'enchanting_table',
  'brewing_stand',
  'hopper',
  'dispenser',
  'dropper',
]);

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error('Aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error('Aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw signal.reason ?? new Error('Task cancelled');
  }
}

export function resolveBlockAliases(name: string, mcVersion?: string): string[] {
  const normalized = name.trim().toLowerCase().replace(/^minecraft:/, '');
  const base = BLOCK_ALIASES[normalized] ?? [normalized];
  return expandVersionAwareBlockAliases(base, mcVersion);
}

export interface SkillContext {
  getBot: () => Bot | null;
  isConnected: () => boolean;
  profile: OperatingProfile;
  geyserPrefix?: string;
  replantSaplings?: boolean;
  taskManager: TaskManager;
  memory: BotMemory;
  modes: BotModesState;
}

export class BotSkills {
  constructor(private readonly ctx: SkillContext) {}

  private requireBot(): Bot {
    const bot = this.ctx.getBot();
    if (!bot || !this.ctx.isConnected()) {
      throw new Error('Minecraft bot is not connected to the server.');
    }
    return bot;
  }

  private getMcData(bot: Bot) {
    return minecraftData(bot.version);
  }

  private createMovements(bot: Bot, options: { canDig?: boolean; allowParkour?: boolean } = {}) {
    const movements = new Movements(bot);
    movements.canDig = options.canDig ?? true;
    movements.allowParkour = options.allowParkour ?? true;
    movements.allowSprinting = true;
    movements.canOpenDoors = true;
    movements.maxDropDown = 4;
    return movements;
  }

  private async gotoGoal(
    bot: Bot,
    goal: InstanceType<typeof goals.Goal>,
    signal?: AbortSignal,
    options: { canDig?: boolean; timeoutMs?: number } = {}
  ): Promise<void> {
    throwIfAborted(signal);
    const pf = (bot as unknown as { pathfinder?: { setMovements: (m: unknown) => void; goto: (g: unknown) => Promise<void>; stop: () => void } }).pathfinder;
    if (!pf) {
      throw new Error('Pathfinder plugin is not loaded on this bot instance.');
    }

    pf.setMovements(this.createMovements(bot, { canDig: options.canDig ?? true }));
    const timeoutMs = options.timeoutMs ?? 45_000;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let timer: NodeJS.Timeout | null = null;

      const cleanup = (): void => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        signal?.removeEventListener('abort', onAbort);
      };
      const finish = (err?: unknown): void => {
        if (settled) return;
        settled = true;
        cleanup();
        if (err) reject(err);
        else resolve();
      };
      const onAbort = (): void => {
        try {
          pf.stop();
        } catch {
          // ignore stop errors
        }
        finish(signal?.reason ?? new Error('Pathfinding aborted'));
      };

      signal?.addEventListener('abort', onAbort, { once: true });
      if (signal?.aborted) {
        onAbort();
        return;
      }

      timer = setTimeout(() => {
        try {
          pf.stop();
        } catch {
          // ignore stop errors
        }
        finish(new Error(`Pathfinding timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      pf.goto(goal).then(
        () => finish(),
        (err) => finish(err)
      );
    });
  }

  // ==================== COMMUNICATION ====================

  async chat(message: string): Promise<ActionResult> {
    const bot = this.requireBot();
    const cleaned = message.replace(/\r/g, '').trim();
    if (!cleaned) {
      return { ok: false, message: 'Cannot send empty chat message.' };
    }
    const lines = cleaned
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    const chunks: string[] = [];
    for (const line of lines) {
      for (let i = 0; i < line.length; i += 220) {
        chunks.push(line.slice(i, i + 220));
      }
    }

    const sent: string[] = [];
    for (const chunk of chunks.slice(0, 6)) {
      bot.chat(chunk);
      sent.push(chunk);
      if (chunks.length > 1) {
        await sleep(350);
      }
    }
    return {
      ok: true,
      message: `Sent chat message (${sent.length} chunk(s)): ${sent.join(' | ')}`,
      data: { chunks: sent },
    };
  }

  private resolvePlayerKey(bot: Bot, requestedName: string): string | null {
    return resolveOnlinePlayerName(
      Object.keys(bot.players ?? {}),
      requestedName,
      this.ctx.geyserPrefix ?? '.'
    );
  }

  async whisper(username: string, message: string): Promise<ActionResult> {
    const bot = this.requireBot();
    const resolved = this.resolvePlayerKey(bot, username) ?? username.trim().replace(/\s+/g, '');
    const safeMsg = message.replace(/[\r\n]+/g, ' ').trim().slice(0, 200);
    if (!resolved || !safeMsg) {
      return { ok: false, message: 'Username and message are required for whisper.' };
    }
    bot.whisper(resolved, safeMsg);
    return { ok: true, message: `Whispered to ${resolved}: ${safeMsg}` };
  }

  async runCommand(command: string): Promise<ActionResult> {
    const bot = this.requireBot();
    const normalized = command.trim().startsWith('/') ? command.trim() : `/${command.trim()}`;
    const safeSurvivalPrefixes = ['/msg ', '/tell ', '/w ', '/me ', '/list', '/teammsg '];
    const allowedInStrict = safeSurvivalPrefixes.some((p) =>
      normalized.toLowerCase().startsWith(p)
    );

    if (this.ctx.profile !== 'operator' && !allowedInStrict) {
      return {
        ok: false,
        message: `Blocked command "${normalized}" in strict_survival profile. Switch MC_PROFILE=operator to run server commands.`,
        errorCode: 'PROFILE_RESTRICTED',
      };
    }

    bot.chat(normalized);
    return { ok: true, message: `Executed server command: ${normalized}` };
  }

  // ==================== MOVEMENT & NAVIGATION ====================

  async goToPosition(x: number, y: number, z: number, range = 1): Promise<ActionResult> {
    const bot = this.requireBot();
    return this.ctx.taskManager.runExclusive(`go_to(${x},${y},${z})`, async (signal) => {
      const goal = new goals.GoalNear(x, y, z, Math.max(0, range));
      await this.gotoGoal(bot, goal, signal);
      return {
        ok: true,
        message: `Arrived near (${x}, ${y}, ${z}). Current position: ${JSON.stringify(roundPos(bot.entity.position))}`,
        data: { position: roundPos(bot.entity.position) },
      };
    });
  }

  async goToPlayer(username: string, range = 2): Promise<ActionResult> {
    const bot = this.requireBot();
    const resolved = this.resolvePlayerKey(bot, username) ?? username;
    const player = bot.players[resolved];
    if (!player?.entity) {
      return {
        ok: false,
        message: `Player "${username}" is not visible nearby (too far away or offline).`,
        errorCode: 'PLAYER_NOT_VISIBLE',
      };
    }
    return this.ctx.taskManager.runExclusive(`go_to_player(${resolved})`, async (signal) => {
      const pos = player.entity.position;
      const goal = new goals.GoalNear(pos.x, pos.y, pos.z, Math.max(1, range));
      await this.gotoGoal(bot, goal, signal);
      await bot.lookAt(player.entity.position.offset(0, player.entity.height * 0.85, 0), true);
      return {
        ok: true,
        message: `Walked up to player ${resolved}. Current position: ${JSON.stringify(roundPos(bot.entity.position))}`,
        data: { player: resolved, position: roundPos(bot.entity.position) },
      };
    });
  }

  async goToEntity(entityName: string, range = 2): Promise<ActionResult> {
    const bot = this.requireBot();
    const targetName = entityName.trim().toLowerCase();
    const entity = bot.nearestEntity(
      (e) =>
        e !== bot.entity &&
        ((e.name ?? '').toLowerCase() === targetName ||
          (e.username ?? '').toLowerCase() === targetName ||
          (e.displayName ?? '').toLowerCase().includes(targetName))
    );
    if (!entity) {
      return { ok: false, message: `No nearby entity matching "${entityName}" found.` };
    }
    return this.ctx.taskManager.runExclusive(`go_to_entity(${entityName})`, async (signal) => {
      const goal = new goals.GoalNear(
        entity.position.x,
        entity.position.y,
        entity.position.z,
        Math.max(1, range)
      );
      await this.gotoGoal(bot, goal, signal);
      return {
        ok: true,
        message: `Moved near ${entity.displayName ?? entity.name} at ${JSON.stringify(roundPos(entity.position))}.`,
        data: { position: roundPos(bot.entity.position) },
      };
    });
  }

  async goToSurface(): Promise<ActionResult> {
    const bot = this.requireBot();
    return this.ctx.taskManager.runExclusive('go_to_surface', async (signal) => {
      const pos = bot.entity.position.floored();
      let bestSpot: Vec3 | null = null;
      let bestDist = Infinity;

      for (let dx = -16; dx <= 16; dx += 2) {
        for (let dz = -16; dz <= 16; dz += 2) {
          for (let y = Math.min(318, pos.y + 40); y >= Math.max(-60, pos.y - 10); y--) {
            const b = bot.blockAt(new Vec3(pos.x + dx, y, pos.z + dz));
            const above1 = bot.blockAt(new Vec3(pos.x + dx, y + 1, pos.z + dz));
            const above2 = bot.blockAt(new Vec3(pos.x + dx, y + 2, pos.z + dz));
            if (b && b.boundingBox === 'block' && above1?.name === 'air' && above2?.name === 'air') {
              const skyLight = (above1 as unknown as { skyLight?: number }).skyLight ?? 0;
              if (skyLight >= 14) {
                const candidate = new Vec3(pos.x + dx, y + 1, pos.z + dz);
                const dist = candidate.distanceTo(pos);
                if (dist < bestDist) {
                  bestDist = dist;
                  bestSpot = candidate;
                }
                break;
              }
            }
          }
        }
      }

      if (!bestSpot) {
        // Fallback: climb upward by 16 blocks safely using pathfinder
        const targetY = Math.min(310, pos.y + 16);
        await this.gotoGoal(bot, new goals.GoalY(targetY), signal, { canDig: true });
        return {
          ok: true,
          message: `Climbed toward surface to ${JSON.stringify(roundPos(bot.entity.position))}.`,
          data: { position: roundPos(bot.entity.position) },
        };
      }

      await this.gotoGoal(bot, new goals.GoalNear(bestSpot.x, bestSpot.y, bestSpot.z, 2), signal, {
        canDig: true,
      });
      return {
        ok: true,
        message: `Reached surface near ${JSON.stringify(roundPos(bot.entity.position))}.`,
        data: { position: roundPos(bot.entity.position) },
      };
    });
  }

  async flee(distance = 14, threatName?: string): Promise<ActionResult> {
    const bot = this.requireBot();
    const threat = bot.nearestEntity((e) => {
      if (e === bot.entity) return false;
      if (threatName) {
        return (
          (e.name ?? '').toLowerCase() === threatName.toLowerCase() ||
          (e.username ?? '').toLowerCase() === threatName.toLowerCase()
        );
      }
      return HOSTILE_MOBS.has((e.name ?? '').toLowerCase());
    });
    if (!threat) {
      return { ok: true, message: 'No threat nearby to flee from.' };
    }
    return this.ctx.taskManager.runExclusive(`flee(${threat.name ?? 'threat'})`, async (signal) => {
      const awayGoal = new goals.GoalInvert(
        new goals.GoalNear(threat.position.x, threat.position.y, threat.position.z, distance)
      );
      await this.gotoGoal(bot, awayGoal, signal, { canDig: false, timeoutMs: 15_000 });
      return {
        ok: true,
        message: `Fled from ${threat.name ?? 'threat'} to ${JSON.stringify(roundPos(bot.entity.position))}.`,
      };
    });
  }

  async wander(radius = 12): Promise<ActionResult> {
    const bot = this.requireBot();
    const clamped = Math.min(32, Math.max(3, radius));
    const angle = Math.random() * Math.PI * 2;
    const dist = 3 + Math.random() * (clamped - 3);
    const tx = Math.round(bot.entity.position.x + Math.cos(angle) * dist);
    const tz = Math.round(bot.entity.position.z + Math.sin(angle) * dist);
    const ty = Math.round(bot.entity.position.y);
    return this.ctx.taskManager.runExclusive(`wander(${tx},${tz})`, async (signal) => {
      await this.gotoGoal(bot, new goals.GoalNearXZ(tx, tz, 2), signal, {
        canDig: false,
        timeoutMs: 20_000,
      });
      return {
        ok: true,
        message: `Wandered to ${JSON.stringify(roundPos(bot.entity.position))} (target near ${tx}, ${ty}, ${tz}).`,
      };
    });
  }

  async lookAt(params: { x?: number; y?: number; z?: number; player?: string }): Promise<ActionResult> {
    const bot = this.requireBot();
    if (params.player) {
      const resolved = this.resolvePlayerKey(bot, params.player) ?? params.player;
      const entity = bot.players[resolved]?.entity;
      if (!entity) return { ok: false, message: `Player "${params.player}" is not visible.` };
      await bot.lookAt(entity.position.offset(0, entity.height * 0.85, 0), true);
      return { ok: true, message: `Looking at player ${resolved}.` };
    }
    if (typeof params.x === 'number' && typeof params.y === 'number' && typeof params.z === 'number') {
      await bot.lookAt(new Vec3(params.x, params.y, params.z), true);
      return { ok: true, message: `Looking at (${params.x}, ${params.y}, ${params.z}).` };
    }
    return { ok: false, message: 'Provide either player name or (x, y, z) coordinates.' };
  }

  async performControl(
    action: 'jump' | 'sneak' | 'sprint' | 'forward' | 'back' | 'left' | 'right' | 'swing_arm',
    durationMs = 500
  ): Promise<ActionResult> {
    const bot = this.requireBot();
    const clampedMs = Math.min(5000, Math.max(100, durationMs));
    if (action === 'swing_arm') {
      bot.swingArm('right');
      return { ok: true, message: 'Swung right arm.' };
    }
    bot.setControlState(action, true);
    await sleep(clampedMs);
    bot.setControlState(action, false);
    return { ok: true, message: `Performed control "${action}" for ${clampedMs}ms.` };
  }

  async mountEntity(entityName?: string): Promise<ActionResult> {
    const bot = this.requireBot();
    const mountables = new Set(['boat', 'chest_boat', 'minecart', 'horse', 'donkey', 'mule', 'camel', 'pig', 'strider', 'llama']);
    const target = bot.nearestEntity((e) => {
      if (e === bot.entity) return false;
      const n = (e.name ?? '').toLowerCase();
      if (entityName) return n.includes(entityName.toLowerCase());
      return mountables.has(n);
    });
    if (!target) {
      return { ok: false, message: `No mountable entity${entityName ? ` matching "${entityName}"` : ''} found nearby.` };
    }
    if (bot.entity.position.distanceTo(target.position) > 4) {
      await this.gotoGoal(bot, new goals.GoalNear(target.position.x, target.position.y, target.position.z, 2));
    }
    bot.mount(target);
    return { ok: true, message: `Mounted ${target.name ?? 'entity'}.` };
  }

  async dismount(): Promise<ActionResult> {
    const bot = this.requireBot();
    bot.dismount();
    return { ok: true, message: 'Dismounted from vehicle/mount.' };
  }

  async stopAll(): Promise<ActionResult> {
    const bot = this.ctx.getBot();
    const cancelled = this.ctx.taskManager.cancelActive('Stopped by stopAll');
    this.ctx.modes.followTarget = null;
    this.ctx.modes.guardPosition = null;
    if (bot) {
      try {
        (bot as unknown as { pathfinder?: { stop: () => void } }).pathfinder?.stop();
      } catch {
        // ignore
      }
      try {
        (bot as unknown as { pvp?: { stop: () => void } }).pvp?.stop();
      } catch {
        // ignore
      }
      bot.clearControlStates();
      if (typeof bot.stopDigging === 'function') {
        try {
          bot.stopDigging();
        } catch {
          // ignore
        }
      }
    }
    return {
      ok: true,
      message: cancelled
        ? 'Stopped active task, movement, combat, follow, and guard modes.'
        : 'Stopped all movement, combat, follow, and guard modes.',
    };
  }

  // ==================== PERCEPTION QUERIES ====================

  async findBlocks(blockName: string, maxDistance = 32, maxCount = 15): Promise<ActionResult> {
    const bot = this.requireBot();
    const limitDist = this.ctx.profile === 'operator' ? Math.min(96, maxDistance) : Math.min(32, maxDistance);
    const aliases = new Set(resolveBlockAliases(blockName, bot.version));
    const positions = bot.findBlocks({
      matching: (b) => Boolean(b && aliases.has(b.name)),
      maxDistance: limitDist,
      count: Math.min(50, Math.max(1, maxCount)),
    });
    const origin = bot.entity.position;
    const found = positions
      .map((p) => ({
        name: bot.blockAt(p)?.name ?? blockName,
        x: p.x,
        y: p.y,
        z: p.z,
        distance: Number(origin.distanceTo(p).toFixed(1)),
      }))
      .sort((a, b) => a.distance - b.distance);

    return {
      ok: true,
      message:
        found.length > 0
          ? `Found ${found.length} block(s) matching "${blockName}" within ${limitDist}m.`
          : `No blocks matching "${blockName}" found within ${limitDist}m.`,
      data: { blocks: found },
    };
  }

  // ==================== MINING & GATHERING ====================

  private async equipBestToolForBlock(bot: Bot, block: NonNullable<ReturnType<Bot['blockAt']>>): Promise<void> {
    const toolPlugin = (bot as unknown as { tool?: { equipForBlock: (b: unknown, o?: unknown) => Promise<void> } }).tool;
    if (toolPlugin) {
      try {
        await toolPlugin.equipForBlock(block, { requireHarvest: false });
        return;
      } catch {
        // fallback below
      }
    }
    const best = bot.pathfinder?.bestHarvestTool?.(block);
    if (best) {
      await bot.equip(best, 'hand');
    }
  }

  async collectBlock(blockName: string, count = 1, maxDistance = 32): Promise<ActionResult> {
    const bot = this.requireBot();
    const targetCount = Math.min(64, Math.max(1, count));
    const searchDist = this.ctx.profile === 'operator' ? Math.min(64, maxDistance) : Math.min(32, maxDistance);
    const aliases = new Set(resolveBlockAliases(blockName, bot.version));

    return this.ctx.taskManager.runExclusive(`collect(${blockName} x${targetCount})`, async (signal) => {
      let mined = 0;
      for (let i = 0; i < targetCount; i++) {
        throwIfAborted(signal);
        const positions = bot.findBlocks({
          matching: (b) => Boolean(b && aliases.has(b.name)),
          maxDistance: searchDist,
          count: 8,
        });
        if (positions.length === 0) {
          break;
        }
        const pos = positions[0];
        const block = bot.blockAt(pos);
        if (!block) break;

        await this.gotoGoal(bot, new goals.GoalGetToBlock(pos.x, pos.y, pos.z), signal, {
          canDig: true,
          timeoutMs: 25_000,
        });
        throwIfAborted(signal);

        const freshBlock = bot.blockAt(pos);
        if (!freshBlock || freshBlock.name === 'air') continue;

        const blockNameDug = freshBlock.name;
        const belowPos = pos.offset(0, -1, 0);
        await this.equipBestToolForBlock(bot, freshBlock);
        await bot.dig(freshBlock, true);
        mined += 1;

        // Walk over dropped items briefly to pick them up
        await sleep(250, signal);
        await this.pickupNearbyItemsInternal(bot, 4.5, signal);

        // Auto-replant matching sapling on dirt/grass when chopping logs
        if (this.ctx.replantSaplings !== false && blockNameDug.endsWith('_log')) {
          const soil = bot.blockAt(belowPos);
          if (soil && (soil.name === 'dirt' || soil.name === 'grass_block' || soil.name === 'podzol' || soil.name === 'rooted_dirt')) {
            const saplingName = blockNameDug.replace(/_log$/, '_sapling');
            const sapling = bot.inventory.items().find((it) => it.name === saplingName || it.name.endsWith('_sapling'));
            if (sapling) {
              try {
                await bot.equip(sapling, 'hand');
                await bot.placeBlock(soil, new Vec3(0, 1, 0));
              } catch {
                // ignore sapling replant hiccup
              }
            }
          }
        }
      }

      if (mined === 0) {
        this.ctx.memory.markUnreachable(blockName, 10 * 60 * 1000, `not found within ${searchDist}m`);
        return {
          ok: false,
          message: `Could not find any "${blockName}" within ${searchDist} blocks (marked unreachable for 10m).`,
          errorCode: 'BLOCK_NOT_FOUND',
        };
      }
      this.ctx.memory.clearUnreachable(blockName);
      return {
        ok: true,
        message: `Mined ${mined}/${targetCount} "${blockName}" block(s) and collected nearby drops.`,
        data: { mined, requested: targetCount },
      };
    });
  }

  async digBlockAt(x: number, y: number, z: number): Promise<ActionResult> {
    const bot = this.requireBot();
    return this.ctx.taskManager.runExclusive(`dig_at(${x},${y},${z})`, async (signal) => {
      const pos = new Vec3(Math.floor(x), Math.floor(y), Math.floor(z));
      const block = bot.blockAt(pos);
      if (!block || block.name === 'air') {
        return { ok: false, message: `Block at (${pos.x}, ${pos.y}, ${pos.z}) is already air.` };
      }
      if (bot.entity.position.distanceTo(pos) > 4.5) {
        await this.gotoGoal(bot, new goals.GoalGetToBlock(pos.x, pos.y, pos.z), signal);
      }
      const fresh = bot.blockAt(pos);
      if (!fresh || fresh.name === 'air') {
        return { ok: true, message: `Block at (${pos.x}, ${pos.y}, ${pos.z}) is already cleared.` };
      }
      await this.equipBestToolForBlock(bot, fresh);
      await bot.dig(fresh, true);
      return { ok: true, message: `Dug ${fresh.name} at (${pos.x}, ${pos.y}, ${pos.z}).` };
    });
  }

  async digArea(
    x1: number,
    y1: number,
    z1: number,
    x2: number,
    y2: number,
    z2: number
  ): Promise<ActionResult> {
    const bot = this.requireBot();
    const minX = Math.min(Math.floor(x1), Math.floor(x2));
    const maxX = Math.max(Math.floor(x1), Math.floor(x2));
    const minY = Math.min(Math.floor(y1), Math.floor(y2));
    const maxY = Math.max(Math.floor(y1), Math.floor(y2));
    const minZ = Math.min(Math.floor(z1), Math.floor(z2));
    const maxZ = Math.max(Math.floor(z1), Math.floor(z2));

    const volume = (maxX - minX + 1) * (maxY - minY + 1) * (maxZ - minZ + 1);
    if (volume > 256) {
      return {
        ok: false,
        message: `Requested volume (${volume} blocks) exceeds safe per-call limit of 256 blocks. Split into smaller areas.`,
        errorCode: 'VOLUME_TOO_LARGE',
      };
    }

    return this.ctx.taskManager.runExclusive(`dig_area(${volume} blocks)`, async (signal) => {
      let dug = 0;
      for (let y = maxY; y >= minY; y--) {
        for (let x = minX; x <= maxX; x++) {
          for (let z = minZ; z <= maxZ; z++) {
            throwIfAborted(signal);
            const pos = new Vec3(x, y, z);
            const block = bot.blockAt(pos);
            if (!block || block.name === 'air' || block.name === 'water' || block.name === 'lava' || block.name === 'bedrock') {
              continue;
            }
            if (bot.entity.position.distanceTo(pos) > 4.2) {
              await this.gotoGoal(bot, new goals.GoalGetToBlock(x, y, z), signal, { timeoutMs: 15_000 });
            }
            const fresh = bot.blockAt(pos);
            if (!fresh || fresh.name === 'air') continue;
            await this.equipBestToolForBlock(bot, fresh);
            await bot.dig(fresh, true);
            dug += 1;
          }
        }
      }
      return { ok: true, message: `Cleared ${dug} solid block(s) in the target region.`, data: { dug } };
    });
  }

  async stripMine(
    direction: 'north' | 'south' | 'east' | 'west',
    length = 12,
    placeTorches = true
  ): Promise<ActionResult> {
    const bot = this.requireBot();
    const clampedLen = Math.min(48, Math.max(1, length));
    const dirVec =
      direction === 'north'
        ? new Vec3(0, 0, -1)
        : direction === 'south'
          ? new Vec3(0, 0, 1)
          : direction === 'east'
            ? new Vec3(1, 0, 0)
            : new Vec3(-1, 0, 0);

    return this.ctx.taskManager.runExclusive<Record<string, unknown>>(
      `strip_mine(${direction} x${clampedLen})`,
      async (signal) => {
      const start = bot.entity.position.floored();
      let stepsDone = 0;
      let blocksBroken = 0;

      for (let step = 1; step <= clampedLen; step++) {
        throwIfAborted(signal);
        const base = start.plus(dirVec.scaled(step));
        const head = base.offset(0, 1, 0);

        // Safety check: avoid digging straight into lava
        const ahead = base.plus(dirVec);
        const checkLava = [base, head, ahead, ahead.offset(0, 1, 0), base.offset(0, -1, 0)];
        if (checkLava.some((p) => bot.blockAt(p)?.name === 'lava')) {
          return {
            ok: true,
            message: `Stopped strip mining at step ${stepsDone}/${clampedLen} because lava was detected ahead!`,
            data: { stepsDone, blocksBroken, stoppedReason: 'lava' },
          };
        }

        for (const p of [head, base]) {
          const b = bot.blockAt(p);
          if (b && b.name !== 'air' && b.name !== 'water') {
            await this.equipBestToolForBlock(bot, b);
            await bot.dig(b, true);
            blocksBroken += 1;
          }
        }

        await this.gotoGoal(bot, new goals.GoalBlock(base.x, base.y, base.z), signal, {
          canDig: false,
          timeoutMs: 10_000,
        });
        stepsDone += 1;

        if (placeTorches && step % 8 === 0) {
          const torch = bot.inventory.items().find((it) => it.name === 'torch');
          const floor = bot.blockAt(base.offset(0, -1, 0));
          if (torch && floor && floor.boundingBox === 'block') {
            try {
              await bot.equip(torch, 'hand');
              await bot.placeBlock(floor, new Vec3(0, 1, 0));
            } catch {
              // ignore torch placement hiccups
            }
          }
        }
      }

      return {
        ok: true,
        message: `Strip mined ${stepsDone} blocks ${direction} (broke ${blocksBroken} blocks). Current pos: ${JSON.stringify(roundPos(bot.entity.position))}`,
        data: { stepsDone, blocksBroken },
      };
    });
  }

  // ==================== BUILDING & INTERACTION ====================

  private async placeBlockInternal(
    bot: Bot,
    blockName: string,
    x: number,
    y: number,
    z: number,
    signal?: AbortSignal
  ): Promise<boolean> {
    throwIfAborted(signal);
    const targetPos = new Vec3(Math.floor(x), Math.floor(y), Math.floor(z));
    const existing = bot.blockAt(targetPos);
    if (existing && existing.name !== 'air' && existing.name !== 'water' && existing.name !== 'short_grass') {
      return false;
    }

    const aliases = new Set(resolveBlockAliases(blockName, bot.version));
    const item = bot.inventory.items().find((i) => aliases.has(i.name));
    if (!item) {
      throw new Error(`No "${blockName}" found in inventory.`);
    }

    // Move out of target spot if standing inside it
    const botFoot = bot.entity.position.floored();
    if (botFoot.equals(targetPos) || botFoot.offset(0, 1, 0).equals(targetPos)) {
      await this.gotoGoal(bot, new goals.GoalInvert(new goals.GoalBlock(targetPos.x, targetPos.y, targetPos.z)), signal, {
        canDig: false,
        timeoutMs: 8000,
      });
    }

    if (bot.entity.position.distanceTo(targetPos) > 4.2) {
      await this.gotoGoal(bot, new goals.GoalNear(targetPos.x, targetPos.y, targetPos.z, 3), signal, {
        canDig: false,
        timeoutMs: 15_000,
      });
    }

    const neighbors: Array<[Vec3, Vec3]> = [
      [new Vec3(0, -1, 0), new Vec3(0, 1, 0)],
      [new Vec3(1, 0, 0), new Vec3(-1, 0, 0)],
      [new Vec3(-1, 0, 0), new Vec3(1, 0, 0)],
      [new Vec3(0, 0, 1), new Vec3(0, 0, -1)],
      [new Vec3(0, 0, -1), new Vec3(0, 0, 1)],
      [new Vec3(0, 1, 0), new Vec3(0, -1, 0)],
    ];

    for (const [offset, faceVec] of neighbors) {
      const refBlock = bot.blockAt(targetPos.plus(offset));
      if (refBlock && refBlock.boundingBox === 'block') {
        await bot.equip(item, 'hand');
        const needSneak = INTERACTIVE_BLOCKS.has(refBlock.name);
        if (needSneak) bot.setControlState('sneak', true);
        try {
          await bot.placeBlock(refBlock, faceVec);
          return true;
        } finally {
          if (needSneak) bot.setControlState('sneak', false);
        }
      }
    }

    throw new Error(`No adjacent solid block to place "${blockName}" at (${targetPos.x}, ${targetPos.y}, ${targetPos.z}).`);
  }

  async placeBlock(blockName: string, x: number, y: number, z: number): Promise<ActionResult> {
    const bot = this.requireBot();
    return this.ctx.taskManager.runExclusive(`place(${blockName} @ ${x},${y},${z})`, async (signal) => {
      const placed = await this.placeBlockInternal(bot, blockName, x, y, z, signal);
      if (!placed) {
        return { ok: false, message: `Position (${x}, ${y}, ${z}) is already occupied.` };
      }
      return { ok: true, message: `Placed ${blockName} at (${x}, ${y}, ${z}).` };
    });
  }

  async buildStructure(params: {
    blueprint: 'shelter' | 'pillar' | 'wall' | 'floor' | 'bridge' | 'custom';
    material: string;
    origin?: Vec3Like;
    width?: number;
    height?: number;
    length?: number;
    blocks?: Array<{ dx: number; dy: number; dz: number; block?: string }>;
  }): Promise<ActionResult> {
    const bot = this.requireBot();
    const base = params.origin
      ? new Vec3(Math.floor(params.origin.x), Math.floor(params.origin.y), Math.floor(params.origin.z))
      : bot.entity.position.floored().offset(2, 0, 0);

    const plan: Array<{ x: number; y: number; z: number; block: string }> = [];
    const w = Math.min(11, Math.max(2, params.width ?? 5));
    const h = Math.min(8, Math.max(1, params.height ?? 4));
    const l = Math.min(15, Math.max(2, params.length ?? 5));

    if (params.blueprint === 'pillar') {
      for (let dy = 0; dy < h; dy++) {
        plan.push({ x: base.x, y: base.y + dy, z: base.z, block: params.material });
      }
    } else if (params.blueprint === 'wall') {
      for (let dy = 0; dy < h; dy++) {
        for (let dx = 0; dx < w; dx++) {
          plan.push({ x: base.x + dx, y: base.y + dy, z: base.z, block: params.material });
        }
      }
    } else if (params.blueprint === 'floor' || params.blueprint === 'bridge') {
      const bw = params.blueprint === 'bridge' ? Math.min(3, w) : w;
      for (let dx = 0; dx < bw; dx++) {
        for (let dz = 0; dz < l; dz++) {
          plan.push({ x: base.x + dx, y: base.y, z: base.z + dz, block: params.material });
        }
      }
    } else if (params.blueprint === 'shelter') {
      const sw = Math.max(4, w);
      const sl = Math.max(4, l);
      const sh = Math.max(3, h);
      const doorX = Math.floor(sw / 2);
      for (let dy = 0; dy < sh; dy++) {
        for (let dx = 0; dx < sw; dx++) {
          for (let dz = 0; dz < sl; dz++) {
            const isEdge = dx === 0 || dx === sw - 1 || dz === 0 || dz === sl - 1;
            const isDoor = dz === 0 && dx === doorX && (dy === 0 || dy === 1);
            if (isEdge && !isDoor) {
              plan.push({ x: base.x + dx, y: base.y + dy, z: base.z + dz, block: params.material });
            }
          }
        }
      }
      // Roof
      for (let dx = 0; dx < sw; dx++) {
        for (let dz = 0; dz < sl; dz++) {
          plan.push({ x: base.x + dx, y: base.y + sh, z: base.z + dz, block: params.material });
        }
      }
    } else if (params.blueprint === 'custom' && Array.isArray(params.blocks)) {
      for (const b of params.blocks.slice(0, 200)) {
        plan.push({
          x: base.x + Math.round(b.dx),
          y: base.y + Math.round(b.dy),
          z: base.z + Math.round(b.dz),
          block: b.block ?? params.material,
        });
      }
    }

    if (plan.length === 0) {
      return { ok: false, message: 'No blocks generated for the requested structure.' };
    }

    // Build bottom-up so upper layers have solid references below them
    plan.sort((a, b) => a.y - b.y);

    return this.ctx.taskManager.runExclusive<Record<string, unknown>>(
      `build(${params.blueprint}, ${plan.length} blocks)`,
      async (signal) => {
      let placed = 0;
      let skipped = 0;
      let failed = 0;
      for (const step of plan) {
        throwIfAborted(signal);
        try {
          const didPlace = await this.placeBlockInternal(bot, step.block, step.x, step.y, step.z, signal);
          if (didPlace) placed += 1;
          else skipped += 1;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.includes('No "') && msg.includes('found in inventory')) {
            return {
              ok: placed > 0,
              message: `Ran out of "${step.block}" after placing ${placed}/${plan.length} blocks (skipped ${skipped}).`,
              data: { placed, skipped, failed, total: plan.length },
            };
          }
          failed += 1;
        }
      }
      return {
        ok: true,
        message: `Built ${params.blueprint} at (${base.x}, ${base.y}, ${base.z}): placed ${placed}, skipped ${skipped}, failed ${failed}.`,
        data: { placed, skipped, failed, total: plan.length, origin: roundPos(base) },
      };
    });
  }

  async activateBlock(x: number, y: number, z: number): Promise<ActionResult> {
    const bot = this.requireBot();
    const pos = new Vec3(Math.floor(x), Math.floor(y), Math.floor(z));
    const block = bot.blockAt(pos);
    if (!block || block.name === 'air') {
      return { ok: false, message: `No block at (${pos.x}, ${pos.y}, ${pos.z}) to activate.` };
    }
    if (bot.entity.position.distanceTo(pos) > 4.2) {
      await this.gotoGoal(bot, new goals.GoalNear(pos.x, pos.y, pos.z, 3));
    }
    await bot.activateBlock(block);
    return { ok: true, message: `Activated ${block.name} at (${pos.x}, ${pos.y}, ${pos.z}).` };
  }

  async useHeldItem(durationMs = 0): Promise<ActionResult> {
    const bot = this.requireBot();
    if (!bot.heldItem) {
      return { ok: false, message: 'Not holding any item in main hand.' };
    }
    bot.activateItem();
    if (durationMs > 0) {
      await sleep(Math.min(5000, durationMs));
      bot.deactivateItem();
    }
    return { ok: true, message: `Used held item "${bot.heldItem.name}".` };
  }

  // ==================== CRAFTING, SMELTING & STORAGE ====================

  async listCraftableItems(): Promise<ActionResult> {
    const bot = this.requireBot();
    const mcData = this.getMcData(bot);
    const tablePos = bot.findBlock({
      matching: (b) => b.name === 'crafting_table',
      maxDistance: 16,
    });
    const craftable: string[] = [];

    for (const item of Object.values(mcData.items)) {
      const recipes = bot.recipesFor(item.id, null, 1, tablePos ?? null);
      if (recipes.length > 0) {
        craftable.push(item.name);
      }
    }
    return {
      ok: true,
      message: `Found ${craftable.length} craftable item(s)${tablePos ? ' (including nearby crafting table)' : ' (2x2 hand crafting only)'}.`,
      data: { craftable: craftable.slice(0, 60), hasNearbyCraftingTable: Boolean(tablePos) },
    };
  }

  async craftItem(itemName: string, count = 1): Promise<ActionResult> {
    const bot = this.requireBot();
    const mcData = this.getMcData(bot);
    const normalized = itemName.trim().toLowerCase().replace(/^minecraft:/, '');
    const itemDef = mcData.itemsByName[normalized];
    if (!itemDef) {
      return { ok: false, message: `Unknown item "${itemName}".`, errorCode: 'UNKNOWN_ITEM' };
    }
    const craftCount = Math.min(64, Math.max(1, count));

    return this.ctx.taskManager.runExclusive<Record<string, unknown>>(
      `craft(${normalized} x${craftCount})`,
      async (signal) => {
        const dimension = String(bot.game?.dimension ?? 'overworld');
        let craftingTableBlock = bot.findBlock({
          matching: (b) => b.name === 'crafting_table',
          maxDistance: 24,
        });

        const inventoryCounts: Record<string, number> = {};
        for (const it of bot.inventory.items()) {
          inventoryCounts[it.name] = (inventoryCounts[it.name] ?? 0) + it.count;
        }
        const sharedChestCounts = this.ctx.memory.getAggregatedSharedItems(dimension);

        // Build bottom-up recursive craft plan (depth <= 4, auto-expands logs -> planks -> sticks -> tools)
        const plan = buildRecursiveCraftPlan({
          mcVersion: bot.version,
          targetItemName: normalized,
          count: craftCount,
          inventoryCounts,
          sharedChestCounts,
          hasNearbyTable: Boolean(craftingTableBlock),
          maxDepth: 4,
        });

        if (!plan.ok) {
          return {
            ok: false,
            message: `Cannot recursively craft "${normalized}": missing "${plan.missingItemName ?? 'ingredients'}" in inventory and shared chests.`,
            errorCode: 'CANNOT_CRAFT',
            data: { missing: plan.missingItemName },
          };
        }

        // Borrow missing raw materials from registered shared chests if needed
        const borrowed: string[] = [];
        for (const need of plan.withdrawFromChests) {
          throwIfAborted(signal);
          let remaining = need.count;
          for (const chest of this.ctx.memory.listSharedChests(dimension)) {
            if (remaining <= 0) break;
            const avail = chest.items[need.itemName] ?? 0;
            if (avail <= 0) continue;
            const take = Math.min(avail, remaining);
            const res = await this.chestTransfer('withdraw', need.itemName, take, chest);
            if (res.ok) {
              remaining -= take;
              borrowed.push(`${need.itemName}x${take}`);
            }
          }
        }

        const executedSteps: string[] = [];
        for (const step of plan.steps) {
          throwIfAborted(signal);
          let tableForStep: ReturnType<Bot['findBlock']> = null;

          if (step.requiresTable) {
            if (!craftingTableBlock) {
              craftingTableBlock = bot.findBlock({
                matching: (b) => b.name === 'crafting_table',
                maxDistance: 24,
              });
            }
            if (!craftingTableBlock) {
              const tableInInv = bot.inventory.items().find((i) => i.name === 'crafting_table');
              if (tableInInv) {
                const spot = bot.entity.position.floored().offset(1, 0, 0);
                await this.placeBlockInternal(bot, 'crafting_table', spot.x, spot.y, spot.z, signal);
                craftingTableBlock = bot.blockAt(spot);
              }
            }
            if (!craftingTableBlock) {
              return {
                ok: false,
                message: `Step "${step.itemName}" requires a crafting_table, but none could be found or placed.`,
                errorCode: 'NO_CRAFTING_TABLE',
              };
            }
            if (bot.entity.position.distanceTo(craftingTableBlock.position) > 3.5) {
              await this.gotoGoal(
                bot,
                new goals.GoalNear(
                  craftingTableBlock.position.x,
                  craftingTableBlock.position.y,
                  craftingTableBlock.position.z,
                  2
                ),
                signal
              );
            }
            tableForStep = craftingTableBlock;
          }

          const liveRecipes = bot.recipesFor(step.itemId, null, 1, tableForStep);
          if (liveRecipes.length === 0) {
            return {
              ok: false,
              message: `Recursive craft stopped at step "${step.itemName}": recipe unavailable with current inventory.`,
              errorCode: 'CRAFT_STEP_FAILED',
              data: { executedSteps },
            };
          }
          await bot.craft(liveRecipes[0], step.batches, tableForStep ?? undefined);
          executedSteps.push(`${step.itemName}x${step.outputCount}`);
        }

        return {
          ok: true,
          message: `Crafted ${normalized} (plan: ${executedSteps.join(' -> ')})${borrowed.length ? `, borrowed from shared chests: ${borrowed.join(', ')}` : ''}.`,
          data: { item: normalized, steps: executedSteps, borrowed },
        };
      }
    );
  }

  async smeltItem(inputName: string, count = 1, fuelName?: string): Promise<ActionResult> {
    const bot = this.requireBot();
    const mcData = this.getMcData(bot);
    const inputDef = mcData.itemsByName[inputName.trim().toLowerCase()];
    if (!inputDef) {
      return { ok: false, message: `Unknown item to smelt: "${inputName}".` };
    }

    return this.ctx.taskManager.runExclusive(`smelt(${inputName} x${count})`, async (signal) => {
      let furnaceBlock = bot.findBlock({
        matching: (b) => b.name === 'furnace' || b.name === 'blast_furnace' || b.name === 'smoker',
        maxDistance: 24,
      });

      if (!furnaceBlock) {
        const furnaceInInv = bot.inventory.items().find((i) => i.name === 'furnace');
        if (furnaceInInv) {
          const spot = bot.entity.position.floored().offset(1, 0, 0);
          await this.placeBlockInternal(bot, 'furnace', spot.x, spot.y, spot.z, signal);
          furnaceBlock = bot.blockAt(spot);
        }
      }
      if (!furnaceBlock) {
        return {
          ok: false,
          message: 'No furnace nearby and no furnace in inventory. Craft a furnace (8 cobblestone) first.',
          errorCode: 'NO_FURNACE',
        };
      }

      const inputItem = bot.inventory.items().find((i) => i.name === inputDef.name);
      if (!inputItem) {
        return { ok: false, message: `No "${inputDef.name}" in inventory to smelt.` };
      }

      const invItems = bot.inventory.items();
      const fuelItem = fuelName
        ? invItems.find((i) => i.name === fuelName.trim().toLowerCase())
        : FUEL_PREFERENCE.map((name) => invItems.find((i) => i.name === name)).find(
            (hit): hit is Item => Boolean(hit)
          );

      if (!fuelItem) {
        return {
          ok: false,
          message: `No fuel found in inventory${fuelName ? ` matching "${fuelName}"` : ' (need coal, charcoal, planks, or logs)'}.`,
        };
      }

      if (bot.entity.position.distanceTo(furnaceBlock.position) > 3.5) {
        await this.gotoGoal(
          bot,
          new goals.GoalNear(furnaceBlock.position.x, furnaceBlock.position.y, furnaceBlock.position.z, 2),
          signal
        );
      }

      const furnace = await bot.openFurnace(furnaceBlock);
      try {
        const toSmelt = Math.min(count, inputItem.count);
        const fuelCount = Math.min(
          fuelItem.count,
          Math.max(1, Math.ceil(toSmelt / fuelSmeltCapacity(fuelItem.name)))
        );
        await furnace.putFuel(fuelItem.type, null, fuelCount);
        await furnace.putInput(inputItem.type, null, toSmelt);

        const waitMs = Math.min(60_000, toSmelt * 10_500);
        const deadline = Date.now() + waitMs;
        while (Date.now() < deadline) {
          throwIfAborted(signal);
          const out = furnace.outputItem();
          if (out && out.count >= toSmelt) break;
          await sleep(1000, signal);
        }

        const out = furnace.outputItem();
        if (out) {
          await furnace.takeOutput();
          return {
            ok: true,
            message: `Smelted and collected ${out.count}x ${out.name}.`,
            data: { output: out.name, count: out.count },
          };
        }
        return {
          ok: true,
          message: `Loaded ${toSmelt}x ${inputDef.name} and ${fuelCount}x ${fuelItem.name} into furnace; smelting is in progress.`,
        };
      } finally {
        furnace.close();
      }
    });
  }

  private findContainerBlock(bot: Bot, pos?: Vec3Like) {
    if (pos) {
      return bot.blockAt(new Vec3(Math.floor(pos.x), Math.floor(pos.y), Math.floor(pos.z)));
    }
    return bot.findBlock({
      matching: (b) => b.name === 'chest' || b.name === 'trapped_chest' || b.name === 'barrel',
      maxDistance: 24,
    });
  }

  private async syncRegisteredChestAfterTransfer(
    bot: Bot,
    block: NonNullable<ReturnType<Bot['blockAt']>>,
    itemName: string,
    delta: number
  ): Promise<void> {
    const dimension = String(bot.game?.dimension ?? 'overworld');
    const chest = this.ctx.memory
      .listSharedChests(dimension)
      .find(
        (c) =>
          c.x === Math.floor(block.position.x) &&
          c.y === Math.floor(block.position.y) &&
          c.z === Math.floor(block.position.z)
      );
    if (!chest) return;
    const items = { ...chest.items };
    const next = (items[itemName] ?? 0) + delta;
    if (next > 0) items[itemName] = next;
    else delete items[itemName];
    await this.ctx.memory.upsertSharedChest({
      x: chest.x,
      y: chest.y,
      z: chest.z,
      dimension: chest.dimension,
      items,
    });
  }

  async inspectChest(pos?: Vec3Like): Promise<ActionResult> {
    const bot = this.requireBot();
    const block = this.findContainerBlock(bot, pos);
    if (!block) {
      return { ok: false, message: 'No chest or barrel found nearby.' };
    }
    if (bot.entity.position.distanceTo(block.position) > 3.5) {
      await this.gotoGoal(bot, new goals.GoalNear(block.position.x, block.position.y, block.position.z, 2));
    }
    const container = await bot.openContainer(block);
    try {
      const items = container.containerItems().map((i) => ({ name: i.name, count: i.count, slot: i.slot }));
      // Keep registered shared-chest cache accurate if a player modified this chest externally.
      const dimension = String(bot.game?.dimension ?? 'overworld');
      const registered = this.ctx.memory
        .listSharedChests(dimension)
        .find(
          (c) =>
            c.x === Math.floor(block.position.x) &&
            c.y === Math.floor(block.position.y) &&
            c.z === Math.floor(block.position.z)
        );
      if (registered) {
        const summary: Record<string, number> = {};
        for (const it of items) {
          summary[it.name] = (summary[it.name] ?? 0) + it.count;
        }
        await this.ctx.memory.upsertSharedChest({
          x: registered.x,
          y: registered.y,
          z: registered.z,
          dimension: registered.dimension,
          items: summary,
        });
      }
      return {
        ok: true,
        message: `Chest at (${block.position.x}, ${block.position.y}, ${block.position.z}) contains ${items.length} stack(s).`,
        data: { position: roundPos(block.position), items },
      };
    } finally {
      container.close();
    }
  }

  async chestTransfer(
    action: 'deposit' | 'withdraw',
    itemName: string,
    count?: number,
    pos?: Vec3Like
  ): Promise<ActionResult> {
    const bot = this.requireBot();
    const block = this.findContainerBlock(bot, pos);
    if (!block) {
      return { ok: false, message: 'No chest or barrel found nearby.' };
    }
    if (bot.entity.position.distanceTo(block.position) > 3.5) {
      await this.gotoGoal(bot, new goals.GoalNear(block.position.x, block.position.y, block.position.z, 2));
    }
    const container = await bot.openContainer(block);
    try {
      const targetName = itemName.trim().toLowerCase();
      if (action === 'deposit') {
        const item = bot.inventory.items().find((i) => i.name === targetName);
        if (!item) return { ok: false, message: `No "${targetName}" in inventory to deposit.` };
        const qty = count ? Math.min(count, item.count) : item.count;
        await container.deposit(item.type, null, qty);
        await this.syncRegisteredChestAfterTransfer(bot, block, targetName, qty);
        return { ok: true, message: `Deposited ${qty}x ${targetName} into chest.` };
      } else {
        const item = container.containerItems().find((i) => i.name === targetName);
        if (!item) return { ok: false, message: `No "${targetName}" found in chest.` };
        const qty = count ? Math.min(count, item.count) : item.count;
        await container.withdraw(item.type, null, qty);
        await this.syncRegisteredChestAfterTransfer(bot, block, targetName, -qty);
        return { ok: true, message: `Withdrew ${qty}x ${targetName} from chest.` };
      }
    } finally {
      container.close();
    }
  }

  // ==================== INVENTORY, EQUIPMENT & TRADING ====================

  async equipItem(
    itemName: string,
    destination: 'hand' | 'off-hand' | 'head' | 'torso' | 'legs' | 'feet' = 'hand'
  ): Promise<ActionResult> {
    const bot = this.requireBot();
    const normalized = itemName.trim().toLowerCase();
    const item = bot.inventory.items().find((i) => i.name === normalized || i.name.includes(normalized));
    if (!item) {
      return { ok: false, message: `Item "${itemName}" not found in inventory.` };
    }
    await bot.equip(item, destination);
    return { ok: true, message: `Equipped ${item.name} to ${destination}.` };
  }

  async equipBestGear(): Promise<ActionResult> {
    const bot = this.requireBot();
    const equipped: string[] = [];

    const armorManager = (bot as unknown as { armorManager?: { equipAll: () => Promise<void> } }).armorManager;
    if (armorManager) {
      try {
        await armorManager.equipAll();
        equipped.push('best_armor');
      } catch {
        // ignore
      }
    }

    const items = bot.inventory.items();
    for (const weaponName of WEAPON_RANK) {
      const weapon = items.find((i) => i.name === weaponName);
      if (weapon) {
        await bot.equip(weapon, 'hand');
        equipped.push(`hand:${weapon.name}`);
        break;
      }
    }

    const shield = items.find((i) => i.name === 'shield');
    if (shield) {
      try {
        await bot.equip(shield, 'off-hand');
        equipped.push('off-hand:shield');
      } catch {
        // ignore
      }
    }

    return {
      ok: true,
      message: equipped.length > 0 ? `Equipped: ${equipped.join(', ')}.` : 'No armor/weapons found to equip.',
      data: { equipped },
    };
  }

  async dropItem(itemName: string, count?: number): Promise<ActionResult> {
    const bot = this.requireBot();
    const normalized = itemName.trim().toLowerCase();
    const item = bot.inventory.items().find((i) => i.name === normalized);
    if (!item) {
      return { ok: false, message: `Item "${itemName}" not found in inventory.` };
    }
    const qty = count ? Math.min(count, item.count) : item.count;
    await bot.toss(item.type, null, qty);
    return { ok: true, message: `Dropped ${qty}x ${item.name}.` };
  }

  async giveItemToPlayer(playerName: string, itemName: string, count?: number): Promise<ActionResult> {
    const bot = this.requireBot();
    const resolved = this.resolvePlayerKey(bot, playerName) ?? playerName;
    const player = bot.players[resolved];
    if (!player?.entity) {
      return { ok: false, message: `Player "${playerName}" is not visible nearby.` };
    }
    const normalized = itemName.trim().toLowerCase();
    const item = bot.inventory.items().find((i) => i.name === normalized);
    if (!item) {
      return { ok: false, message: `Item "${itemName}" not found in inventory.` };
    }

    return this.ctx.taskManager.runExclusive(`give(${itemName} -> ${resolved})`, async (signal) => {
      if (bot.entity.position.distanceTo(player.entity.position) > 3.2) {
        await this.gotoGoal(
          bot,
          new goals.GoalNear(player.entity.position.x, player.entity.position.y, player.entity.position.z, 2),
          signal
        );
      }
      await bot.lookAt(player.entity.position.offset(0, 1.3, 0), true);
      const qty = count ? Math.min(count, item.count) : item.count;
      await bot.toss(item.type, null, qty);
      return { ok: true, message: `Tossed ${qty}x ${item.name} to ${resolved}.` };
    });
  }

  async eatFood(foodName?: string): Promise<ActionResult> {
    const bot = this.requireBot();
    const mcData = this.getMcData(bot);
    const foodsByName = mcData.foodsByName ?? {};

    let foodItem: Item | undefined;
    if (foodName) {
      foodItem = bot.inventory.items().find((i) => i.name === foodName.trim().toLowerCase());
    } else {
      const candidates = bot.inventory
        .items()
        .filter((i) => Boolean(foodsByName[i.name]))
        .sort((a, b) => {
          const aBad = UNDESIRABLE_FOODS.has(a.name) ? 1 : 0;
          const bBad = UNDESIRABLE_FOODS.has(b.name) ? 1 : 0;
          if (aBad !== bBad) return aBad - bBad;
          return (foodsByName[b.name]?.foodPoints ?? 0) - (foodsByName[a.name]?.foodPoints ?? 0);
        });
      foodItem = candidates[0];
    }

    if (!foodItem) {
      return { ok: false, message: `No edible food${foodName ? ` named "${foodName}"` : ''} in inventory.` };
    }
    if (bot.food >= 20 && foodItem.name !== 'golden_apple' && foodItem.name !== 'enchanted_golden_apple') {
      return { ok: true, message: 'Hunger bar is already full (20/20).' };
    }
    await bot.equip(foodItem, 'hand');
    await bot.consume();
    return {
      ok: true,
      message: `Ate ${foodItem.name}. Food is now ${bot.food}/20, health ${bot.health.toFixed(1)}/20.`,
    };
  }

  private async pickupNearbyItemsInternal(
    bot: Bot,
    radius: number,
    signal?: AbortSignal
  ): Promise<number> {
    let collected = 0;
    const items = Object.values(bot.entities ?? {}).filter(
      (e) =>
        e &&
        e !== bot.entity &&
        e.position &&
        ((e.name ?? '').toLowerCase() === 'item' || e.type === 'object') &&
        bot.entity.position.distanceTo(e.position) <= radius
    );

    for (const itemEntity of items.slice(0, 8)) {
      throwIfAborted(signal);
      if (!bot.entities[itemEntity.id]) continue;
      try {
        await this.gotoGoal(
          bot,
          new goals.GoalNear(itemEntity.position.x, itemEntity.position.y, itemEntity.position.z, 0.8),
          signal,
          { canDig: false, timeoutMs: 5000 }
        );
        collected += 1;
      } catch {
        // item may have despawned or already been picked up
      }
    }
    return collected;
  }

  async pickupNearbyItems(radius = 12): Promise<ActionResult> {
    const bot = this.requireBot();
    return this.ctx.taskManager.runExclusive(`pickup_items(r=${radius})`, async (signal) => {
      const count = await this.pickupNearbyItemsInternal(bot, Math.min(24, radius), signal);
      return { ok: true, message: `Walked to collect ${count} nearby dropped item(s).` };
    });
  }

  async tradeWithVillager(tradeIndex?: number, count = 1): Promise<ActionResult> {
    const bot = this.requireBot();
    const villager = bot.nearestEntity(
      (e) => (e.name ?? '').toLowerCase() === 'villager' && bot.entity.position.distanceTo(e.position) <= 24
    );
    if (!villager) {
      return { ok: false, message: 'No villager found within 24 blocks.' };
    }
    if (bot.entity.position.distanceTo(villager.position) > 3.5) {
      await this.gotoGoal(bot, new goals.GoalNear(villager.position.x, villager.position.y, villager.position.z, 2));
    }
    const menu = await bot.openVillager(villager);
    try {
      const trades = menu.trades.map((t, idx) => ({
        index: idx,
        input1: `${t.inputItem1?.name ?? '?'}x${t.inputItem1?.count ?? 0}`,
        input2: t.inputItem2 ? `${t.inputItem2.name}x${t.inputItem2.count}` : null,
        output: `${t.outputItem?.name ?? '?'}x${t.outputItem?.count ?? 0}`,
        disabled: t.tradeDisabled,
      }));
      if (tradeIndex === undefined) {
        return {
          ok: true,
          message: `Listed ${trades.length} villager trade(s). Pass tradeIndex to execute a trade.`,
          data: { trades },
        };
      }
      if (tradeIndex < 0 || tradeIndex >= menu.trades.length) {
        return { ok: false, message: `Invalid tradeIndex ${tradeIndex}. Available range: 0..${menu.trades.length - 1}.` };
      }
      await bot.trade(menu, tradeIndex, Math.max(1, count));
      return { ok: true, message: `Completed trade #${tradeIndex} x${count} with villager.` };
    } finally {
      menu.close();
    }
  }

  // ==================== COMBAT & SURVIVAL ====================

  async attackEntity(targetName: string, retreatHealth = 6): Promise<ActionResult> {
    const bot = this.requireBot();
    const norm = targetName.trim().toLowerCase();
    const target: Entity | null = bot.nearestEntity(
      (e) =>
        e !== bot.entity &&
        ((e.name ?? '').toLowerCase() === norm ||
          (e.username ?? '').toLowerCase() === norm ||
          (norm === 'hostile' && HOSTILE_MOBS.has((e.name ?? '').toLowerCase())))
    );
    if (!target) {
      return { ok: false, message: `No target matching "${targetName}" found nearby.` };
    }

    return this.ctx.taskManager.runExclusive(`attack(${target.name ?? targetName})`, async (signal) => {
      await this.equipBestGear();
      const pvp = (bot as unknown as { pvp?: { attack: (e: Entity) => void; stop: () => void } }).pvp;
      const startTime = Date.now();

      if (pvp) {
        pvp.attack(target);
      }

      try {
        while (Date.now() - startTime < 30_000) {
          throwIfAborted(signal);
          if (!bot.entities[target.id]) {
            await this.pickupNearbyItemsInternal(bot, 6, signal);
            return { ok: true, message: `Defeated ${target.name ?? targetName} and checked for drops.` };
          }
          if (bot.health <= retreatHealth) {
            pvp?.stop();
            return {
              ok: false,
              message: `Retreated from combat because health dropped to ${bot.health.toFixed(1)}/20!`,
              errorCode: 'LOW_HEALTH_RETREAT',
            };
          }
          if (!pvp) {
            const dist = bot.entity.position.distanceTo(target.position);
            if (dist > 3.2) {
              await this.gotoGoal(bot, new goals.GoalNear(target.position.x, target.position.y, target.position.z, 2), signal, {
                canDig: false,
                timeoutMs: 5000,
              });
            }
            bot.attack(target);
          }
          await sleep(450, signal);
        }
        return { ok: false, message: `Combat with ${target.name ?? targetName} timed out.` };
      } finally {
        pvp?.stop();
      }
    });
  }

  async sleepInBed(): Promise<ActionResult> {
    const bot = this.requireBot();
    let bedBlock = bot.findBlock({
      matching: (b) => Boolean(b && b.name.endsWith('_bed')),
      maxDistance: 24,
    });
    if (!bedBlock) {
      const bedItem = bot.inventory.items().find((i) => i.name.endsWith('_bed'));
      if (bedItem) {
        const spot = bot.entity.position.floored().offset(1, 0, 0);
        await this.placeBlockInternal(bot, bedItem.name, spot.x, spot.y, spot.z);
        bedBlock = bot.blockAt(spot);
      }
    }
    if (!bedBlock) {
      return { ok: false, message: 'No bed nearby and no bed in inventory.' };
    }
    if (bot.entity.position.distanceTo(bedBlock.position) > 3) {
      await this.gotoGoal(bot, new goals.GoalNear(bedBlock.position.x, bedBlock.position.y, bedBlock.position.z, 2));
    }
    await bot.sleep(bedBlock);
    return { ok: true, message: 'Went to sleep in bed.' };
  }

  async wakeUp(): Promise<ActionResult> {
    const bot = this.requireBot();
    if (!bot.isSleeping) {
      return { ok: true, message: 'Bot is not currently sleeping.' };
    }
    await bot.wake();
    return { ok: true, message: 'Woke up from bed.' };
  }

  // ==================== FARMING, ANIMALS & FISHING ====================

  async farmCrops(radius = 16, replant = true): Promise<ActionResult> {
    const bot = this.requireBot();
    return this.ctx.taskManager.runExclusive(`farm_crops(r=${radius})`, async (signal) => {
      const cropPositions = bot.findBlocks({
        matching: (b) => {
          if (!b) return false;
          const info = CROP_MATURE_AGE[b.name];
          if (!info) return false;
          const props = b.getProperties?.() ?? {};
          return Number(props.age ?? b.metadata ?? 0) >= info.age;
        },
        maxDistance: Math.min(24, radius),
        count: 32,
      });

      if (cropPositions.length === 0) {
        return { ok: true, message: `No mature crops found within ${radius} blocks.` };
      }

      let harvested = 0;
      let replanted = 0;
      for (const pos of cropPositions) {
        throwIfAborted(signal);
        const block = bot.blockAt(pos);
        if (!block) continue;
        const info = CROP_MATURE_AGE[block.name];
        if (!info) continue;

        await this.gotoGoal(bot, new goals.GoalNear(pos.x, pos.y, pos.z, 2), signal, {
          canDig: false,
          timeoutMs: 12_000,
        });
        await bot.dig(block, true);
        harvested += 1;

        if (replant) {
          const seedItem = bot.inventory.items().find((i) => i.name === info.seed);
          const soil = bot.blockAt(pos.offset(0, -1, 0));
          if (seedItem && soil && (soil.name === 'farmland' || soil.name === 'soul_sand')) {
            try {
              await bot.equip(seedItem, 'hand');
              await bot.placeBlock(soil, new Vec3(0, 1, 0));
              replanted += 1;
            } catch {
              // ignore replant hiccup
            }
          }
        }
      }

      await this.pickupNearbyItemsInternal(bot, 8, signal);
      return {
        ok: true,
        message: `Harvested ${harvested} mature crop(s) and replanted ${replanted}.`,
        data: { harvested, replanted },
      };
    });
  }

  async breedAnimals(animalName: string, radius = 16): Promise<ActionResult> {
    const bot = this.requireBot();
    const norm = animalName.trim().toLowerCase();
    const foods = BREEDING_FOOD[norm];
    if (!foods) {
      return { ok: false, message: `Unsupported breedable animal "${animalName}".` };
    }
    const foodItem = bot.inventory.items().find((i) => foods.includes(i.name));
    if (!foodItem) {
      return { ok: false, message: `Need ${foods.join(' or ')} in inventory to breed ${norm}.` };
    }

    return this.ctx.taskManager.runExclusive(`breed(${norm})`, async (signal) => {
      const animals = Object.values(bot.entities ?? {}).filter(
        (e) =>
          e &&
          (e.name ?? '').toLowerCase() === norm &&
          bot.entity.position.distanceTo(e.position) <= Math.min(24, radius)
      );
      if (animals.length < 2) {
        return { ok: false, message: `Found only ${animals.length} ${norm}(s) nearby; need at least 2 to breed.` };
      }

      await bot.equip(foodItem, 'hand');
      let fed = 0;
      for (const animal of animals.slice(0, 6)) {
        throwIfAborted(signal);
        if (bot.entity.position.distanceTo(animal.position) > 3.2) {
          await this.gotoGoal(bot, new goals.GoalNear(animal.position.x, animal.position.y, animal.position.z, 2), signal, {
            canDig: false,
            timeoutMs: 10_000,
          });
        }
        await bot.activateEntity(animal);
        fed += 1;
        await sleep(300, signal);
      }
      return { ok: true, message: `Fed ${fed} ${norm}(s) with ${foodItem.name}.` };
    });
  }

  async goFishing(catches = 1): Promise<ActionResult> {
    const bot = this.requireBot();
    const rod = bot.inventory.items().find((i) => i.name === 'fishing_rod');
    if (!rod) {
      return { ok: false, message: 'No fishing_rod in inventory.' };
    }
    const water = bot.findBlock({ matching: (b) => b.name === 'water', maxDistance: 24 });
    if (!water) {
      return { ok: false, message: 'No water found within 24 blocks.' };
    }
    const count = Math.min(10, Math.max(1, catches));
    return this.ctx.taskManager.runExclusive(`fish(x${count})`, async (signal) => {
      await this.gotoGoal(bot, new goals.GoalNear(water.position.x, water.position.y + 1, water.position.z, 3), signal);
      await bot.lookAt(water.position.offset(0.5, 0.5, 0.5), true);
      await bot.equip(rod, 'hand');
      let caught = 0;
      for (let i = 0; i < count; i++) {
        throwIfAborted(signal);
        await bot.fish();
        caught += 1;
      }
      return { ok: true, message: `Caught ${caught} item(s) while fishing.` };
    });
  }

  // ==================== WAYPOINTS, MEMORY & AUTONOMOUS MODES ====================

  async saveWaypoint(name: string, note?: string): Promise<ActionResult> {
    const bot = this.requireBot();
    const pos = roundPos(bot.entity.position);
    const wp = {
      name: name.trim(),
      x: Math.round(pos.x),
      y: Math.round(pos.y),
      z: Math.round(pos.z),
      dimension: String(bot.game?.dimension ?? 'overworld'),
      note,
      savedAt: Date.now(),
    };
    await this.ctx.memory.setWaypoint(wp);
    return { ok: true, message: `Saved waypoint "${wp.name}" at (${wp.x}, ${wp.y}, ${wp.z}).`, data: wp };
  }

  async goToWaypoint(name: string): Promise<ActionResult> {
    const wp = this.ctx.memory.getWaypoint(name);
    if (!wp) {
      return { ok: false, message: `Waypoint "${name}" not found.` };
    }
    const bot = this.requireBot();
    const normalizeDimension = (dimension: unknown): string =>
      String(dimension ?? 'overworld')
        .trim()
        .toLowerCase()
        .replace(/^minecraft:/, '');
    const currentDimension = normalizeDimension(bot.game?.dimension);
    const waypointDimension = normalizeDimension(wp.dimension);
    if (currentDimension !== waypointDimension) {
      return {
        ok: false,
        message: `Waypoint "${name}" is in dimension "${waypointDimension}", but the bot is currently in "${currentDimension}". Refusing to navigate to the same coordinates in the wrong dimension.`,
        errorCode: 'DIMENSION_MISMATCH',
      };
    }
    return this.goToPosition(wp.x, wp.y, wp.z, 2);
  }

  async listWaypoints(): Promise<ActionResult> {
    const waypoints = this.ctx.memory.listWaypoints();
    return {
      ok: true,
      message: waypoints.length > 0 ? `Found ${waypoints.length} waypoint(s).` : 'No waypoints saved yet.',
      data: { waypoints },
    };
  }

  async deleteWaypoint(name: string): Promise<ActionResult> {
    const ok = await this.ctx.memory.deleteWaypoint(name);
    return {
      ok,
      message: ok ? `Deleted waypoint "${name}".` : `Waypoint "${name}" not found.`,
    };
  }

  async saveNote(note: string): Promise<ActionResult> {
    await this.ctx.memory.addNote(note);
    return { ok: true, message: `Saved memory note: ${note}` };
  }

  async getNotes(): Promise<ActionResult> {
    const notes = this.ctx.memory.getNotes(30);
    return {
      ok: true,
      message: `Retrieved ${notes.length} memory note(s).`,
      data: { notes },
    };
  }

  async manageSharedChests(params: {
    action: 'list' | 'register' | 'scan';
    x?: number;
    y?: number;
    z?: number;
    category?: ChestCategory;
  }): Promise<ActionResult> {
    const bot = this.ctx.getBot();
    const dimension = String(bot?.game?.dimension ?? 'overworld');

    if (params.action === 'list') {
      const chests = this.ctx.memory.listSharedChests(dimension);
      return {
        ok: true,
        message:
          chests.length > 0
            ? `Found ${chests.length} registered shared chest(s) in ${dimension}.`
            : 'No shared chests registered yet. Use action="scan" or "register" near your base chests.',
        data: { chests },
      };
    }

    if (params.action === 'register') {
      if (params.x === undefined || params.y === undefined || params.z === undefined) {
        const activeBot = this.requireBot();
        const nearest = this.findContainerBlock(activeBot);
        if (!nearest) return { ok: false, message: 'No chest or barrel found nearby to register.' };
        const rec = await this.ctx.memory.upsertSharedChest({
          x: nearest.position.x,
          y: nearest.position.y,
          z: nearest.position.z,
          dimension,
          category: params.category,
          manualCategory: Boolean(params.category),
        });
        return { ok: true, message: `Registered shared chest [${rec.category}] at (${rec.x}, ${rec.y}, ${rec.z}).`, data: rec };
      }
      const rec = await this.ctx.memory.upsertSharedChest({
        x: params.x,
        y: params.y,
        z: params.z,
        dimension,
        category: params.category,
        manualCategory: Boolean(params.category),
      });
      return { ok: true, message: `Registered shared chest [${rec.category}] at (${rec.x}, ${rec.y}, ${rec.z}).`, data: rec };
    }

    // scan nearby chests and index their contents & auto-inferred categories
    const activeBot = this.requireBot();
    const chestPositions = activeBot.findBlocks({
      matching: (b) => b.name === 'chest' || b.name === 'trapped_chest' || b.name === 'barrel',
      maxDistance: 24,
      count: 10,
    });
    const indexed = [];
    for (const pos of chestPositions) {
      const inspected = await this.inspectChest(pos);
      if (inspected.ok && inspected.data) {
        const rawItems = (inspected.data as { items?: Array<{ name: string; count: number }> }).items ?? [];
        const summary: Record<string, number> = {};
        for (const it of rawItems) {
          summary[it.name] = (summary[it.name] ?? 0) + it.count;
        }
        const rec = await this.ctx.memory.upsertSharedChest({
          x: pos.x,
          y: pos.y,
          z: pos.z,
          dimension,
          items: summary,
        });
        indexed.push(rec);
      }
    }
    return {
      ok: true,
      message: `Scanned and indexed ${indexed.length} nearby shared chest(s).`,
      data: { chests: indexed },
    };
  }

  async storeToSharedChests(radius = 24): Promise<ActionResult> {
    const bot = this.requireBot();
    const mcData = this.getMcData(bot);
    const foods = mcData.foodsByName ?? {};
    const dimension = String(bot.game?.dimension ?? 'overworld');

    const isProtectedPersonalItem = (name: string): boolean => {
      if (foods[name]) return true;
      if (
        name === 'torch' ||
        name === 'shield' ||
        name === 'crafting_table' ||
        name === 'fishing_rod' ||
        name === 'bow' ||
        name === 'crossbow' ||
        name === 'trident' ||
        name === 'mace' ||
        name === 'elytra' ||
        name === 'totem_of_undying' ||
        name === 'shears' ||
        name === 'flint_and_steel' ||
        name === 'arrow' ||
        name === 'spectral_arrow' ||
        name === 'tipped_arrow' ||
        name === 'firework_rocket' ||
        name === 'saddle' ||
        name === 'name_tag' ||
        name === 'lead' ||
        name === 'spyglass' ||
        name === 'compass' ||
        name === 'recovery_compass' ||
        name === 'clock' ||
        name === 'map' ||
        name === 'filled_map' ||
        name.endsWith('_bucket') ||
        name.endsWith('_horse_armor')
      ) {
        return true;
      }
      return (
        name.endsWith('_sword') ||
        name.endsWith('_pickaxe') ||
        name.endsWith('_axe') ||
        name.endsWith('_shovel') ||
        name.endsWith('_hoe') ||
        name.endsWith('_helmet') ||
        name.endsWith('_chestplate') ||
        name.endsWith('_leggings') ||
        name.endsWith('_boots') ||
        name.endsWith('_bed')
      );
    };

    return this.ctx.taskManager.runExclusive<Record<string, unknown>>(
      'store_shared_chests',
      async (signal) => {
        let chests = this.ctx.memory.listSharedChests(dimension).filter(
          (c) => Math.hypot(c.x - bot.entity.position.x, c.z - bot.entity.position.z) <= radius
        );
        if (chests.length === 0) {
          const found = bot.findBlocks({
            matching: (b) => b.name === 'chest' || b.name === 'barrel',
            maxDistance: radius,
            count: 6,
          });
          for (const p of found) {
            const rec = await this.ctx.memory.upsertSharedChest({
              x: p.x,
              y: p.y,
              z: p.z,
              dimension,
            });
            chests.push(rec);
          }
        }
        if (chests.length === 0) {
          return { ok: false, message: `No shared chests found within ${radius} blocks.` };
        }

        const stored: string[] = [];
        const skippedFull: string[] = [];
        for (const item of bot.inventory.items()) {
          throwIfAborted(signal);
          if (isProtectedPersonalItem(item.name)) continue;
          const cat = classifyItemCategory(item.name);
          // Try matching category chests first, then misc chests, then any remaining nearby chest.
          const orderedChests = [
            ...chests.filter((c) => c.category === cat),
            ...chests.filter((c) => c.category === 'misc' && c.category !== cat),
            ...chests.filter((c) => c.category !== cat && c.category !== 'misc'),
          ];
          let deposited = false;
          for (const targetChest of orderedChests) {
            throwIfAborted(signal);
            try {
              const res = await this.chestTransfer('deposit', item.name, item.count, targetChest);
              if (res.ok) {
                stored.push(`${item.name}x${item.count}->[${targetChest.category}]`);
                deposited = true;
                break;
              }
            } catch {
              // Target chest may be full or temporarily unreachable; fall back to next chest.
            }
          }
          if (!deposited) {
            skippedFull.push(`${item.name}x${item.count}`);
          }
        }

        return {
          ok: stored.length > 0 || skippedFull.length === 0,
          message:
            stored.length > 0
              ? `Sorted and stored ${stored.length} stack(s) into shared chests: ${stored.join(', ')}${skippedFull.length > 0 ? ` (skipped full: ${skippedFull.join(', ')})` : ''}`
              : skippedFull.length > 0
                ? `Could not deposit items (nearby shared chests appear full): ${skippedFull.join(', ')}`
                : 'No surplus non-essential items to store (personal tools, armor, and food were kept).',
          data: { stored, skippedFull },
        };
      }
    );
  }

  async managePlan(params: {
    action: 'get' | 'set' | 'update_step' | 'clear';
    goal?: string;
    steps?: string[];
    stepIndex?: number;
    status?: PlanStep['status'];
  }): Promise<ActionResult> {
    if (params.action === 'get') {
      const plan = this.ctx.memory.getPlan();
      return {
        ok: true,
        message: plan ? `Active plan: ${plan.goal} (${plan.steps.length} step(s)).` : 'No active multi-step plan.',
        data: { plan },
      };
    }
    if (params.action === 'clear') {
      await this.ctx.memory.clearPlan();
      return { ok: true, message: 'Cleared active multi-step plan.' };
    }
    if (params.action === 'set') {
      if (!params.goal || !params.steps || params.steps.length === 0) {
        return { ok: false, message: 'Provide goal and at least one step when action="set".' };
      }
      const plan = await this.ctx.memory.setPlan(params.goal, params.steps);
      return { ok: true, message: `Saved multi-step plan "${plan.goal}" with ${plan.steps.length} step(s).`, data: { plan } };
    }
    if (params.stepIndex === undefined || !params.status) {
      return { ok: false, message: 'Provide stepIndex (0-based) and status when action="update_step".' };
    }
    const updated = await this.ctx.memory.updatePlanStep(params.stepIndex, params.status);
    if (!updated) {
      return { ok: false, message: `Invalid stepIndex ${params.stepIndex} or no active plan.` };
    }
    return { ok: true, message: `Updated plan step #${params.stepIndex} to "${params.status}".`, data: { plan: updated } };
  }

  async setMood(mood: BotMood, reason?: string, episode?: string): Promise<ActionResult> {
    const state = await this.ctx.memory.setMood(mood, reason);
    if (episode) {
      await this.ctx.memory.addEpisode(episode);
    }
    return {
      ok: true,
      message: `Mood updated to "${state.mood}"${reason ? ` (${reason})` : ''}${episode ? ' and recorded shared episode.' : '.'}`,
      data: { mood: state },
    };
  }

  async setAutonomousMode(params: {
    mode: 'self_defense' | 'auto_eat' | 'auto_armor' | 'cowardice' | 'follow' | 'guard';
    enabled: boolean;
    targetPlayer?: string;
    guardRadius?: number;
  }): Promise<ActionResult> {
    const { mode, enabled, targetPlayer, guardRadius } = params;
    switch (mode) {
      case 'self_defense':
        this.ctx.modes.self_defense = enabled;
        return { ok: true, message: `self_defense mode set to ${enabled}.` };
      case 'auto_eat':
        this.ctx.modes.auto_eat = enabled;
        return { ok: true, message: `auto_eat mode set to ${enabled}.` };
      case 'auto_armor':
        this.ctx.modes.auto_armor = enabled;
        return { ok: true, message: `auto_armor mode set to ${enabled}.` };
      case 'cowardice':
        this.ctx.modes.cowardice = enabled;
        return { ok: true, message: `cowardice mode set to ${enabled}.` };
      case 'follow': {
        if (!enabled) {
          this.ctx.modes.followTarget = null;
          return { ok: true, message: 'Stopped following player.' };
        }
        if (!targetPlayer) {
          return { ok: false, message: 'Provide targetPlayer when enabling follow mode.' };
        }
        const liveBot = this.ctx.getBot();
        const resolvedFollow =
          liveBot ? (this.resolvePlayerKey(liveBot, targetPlayer) ?? targetPlayer) : targetPlayer;
        this.ctx.modes.followTarget = resolvedFollow;
        this.ctx.modes.guardPosition = null;
        return { ok: true, message: `Now following player "${resolvedFollow}".` };
      }
      case 'guard': {
        if (!enabled) {
          this.ctx.modes.guardPosition = null;
          return { ok: true, message: 'Disabled guard mode.' };
        }
        const bot = this.requireBot();
        this.ctx.modes.guardPosition = roundPos(bot.entity.position);
        this.ctx.modes.guardRadius = Math.min(32, Math.max(4, guardRadius ?? 10));
        this.ctx.modes.followTarget = null;
        return {
          ok: true,
          message: `Guarding position ${JSON.stringify(this.ctx.modes.guardPosition)} (radius ${this.ctx.modes.guardRadius}m).`,
        };
      }
    }
  }
}
