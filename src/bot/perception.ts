import type { Bot } from 'mineflayer';
import type { Entity } from 'prismarine-entity';
import type {
  BotModesState,
  BotSnapshot,
  InventoryItemInfo,
  NearbyBlockSummary,
  NearbyEntityInfo,
  OperatingProfile,
  TaskSnapshot,
  Vec3Like,
} from '../types.js';
import type { BotMemory } from './memory.js';
import { isGeyserBedrockPlayer } from './geyser-compat.js';

export const HOSTILE_MOBS = new Set([
  'zombie',
  'zombie_villager',
  'husk',
  'drowned',
  'skeleton',
  'stray',
  'wither_skeleton',
  'bogged',
  'creeper',
  'spider',
  'cave_spider',
  'enderman',
  'witch',
  'slime',
  'magma_cube',
  'blaze',
  'ghast',
  'phantom',
  'pillager',
  'vindicator',
  'evoker',
  'ravager',
  'vex',
  'guardian',
  'elder_guardian',
  'shulker',
  'silverfish',
  'endermite',
  'hoglin',
  'zoglin',
  'piglin_brute',
  'warden',
  'breeze',
  'wither',
  'ender_dragon',
]);

export const PASSIVE_MOBS = new Set([
  'cow',
  'mooshroom',
  'pig',
  'sheep',
  'chicken',
  'rabbit',
  'horse',
  'donkey',
  'mule',
  'llama',
  'villager',
  'wandering_trader',
  'wolf',
  'cat',
  'ocelot',
  'fox',
  'bee',
  'turtle',
  'squid',
  'glow_squid',
  'dolphin',
  'axolotl',
  'frog',
  'goat',
  'camel',
  'sniffer',
  'armadillo',
  'iron_golem',
  'snow_golem',
  'allay',
  'parrot',
  'bat',
  'cod',
  'salmon',
  'tropical_fish',
  'pufferfish',
]);

const FILLER_BLOCKS = new Set([
  'air',
  'cave_air',
  'void_air',
  'stone',
  'deepslate',
  'dirt',
  'grass_block',
  'bedrock',
  'granite',
  'diorite',
  'andesite',
  'tuff',
  'netherrack',
  'end_stone',
  'short_grass',
  'grass',
  'tall_grass',
  'sand',
  'gravel',
]);

export function roundPos(pos: { x: number; y: number; z: number }): Vec3Like {
  return {
    x: Number(pos.x.toFixed(2)),
    y: Number(pos.y.toFixed(2)),
    z: Number(pos.z.toFixed(2)),
  };
}

export function classifyEntity(entity: Entity): NearbyEntityInfo['kind'] {
  const name = (entity.name ?? '').toLowerCase();
  const typeStr = String(entity.type ?? '').toLowerCase();
  if (typeStr === 'player') return 'player';
  if (name === 'item' || (typeStr === 'object' && name.includes('item'))) return 'item';
  if (HOSTILE_MOBS.has(name) || typeStr === 'hostile') return 'hostile';
  if (PASSIVE_MOBS.has(name) || typeStr === 'passive' || typeStr === 'animal') return 'passive';
  return 'other';
}

export function getDayPhase(timeOfDay: number): BotSnapshot['dayPhase'] {
  const t = ((timeOfDay % 24000) + 24000) % 24000;
  if (t < 1500) return 'morning';
  if (t < 12000) return 'day';
  if (t < 13500) return 'sunset';
  return 'night';
}

export function getInventoryInfo(bot: Bot): { items: InventoryItemInfo[]; emptySlots: number } {
  const items: InventoryItemInfo[] = [];
  const rawItems = bot.inventory?.items?.() ?? [];
  for (const item of rawItems) {
    const info: InventoryItemInfo = {
      name: item.name,
      displayName: item.displayName || item.name,
      count: item.count,
      slot: item.slot,
    };
    const maxDurability = (item as unknown as { maxDurability?: number }).maxDurability;
    const durabilityUsed = (item as unknown as { durabilityUsed?: number }).durabilityUsed;
    if (typeof maxDurability === 'number' && typeof durabilityUsed === 'number') {
      info.durabilityRemaining = Math.max(0, maxDurability - durabilityUsed);
    }
    items.push(info);
  }
  const emptySlots =
    typeof bot.inventory?.emptySlotCount === 'function' ? bot.inventory.emptySlotCount() : 0;
  return { items, emptySlots };
}

export function getArmorInfo(bot: Bot): BotSnapshot['armor'] {
  const slots = bot.inventory?.slots ?? [];
  const getSlotName = (dest: 'head' | 'torso' | 'legs' | 'feet' | 'off-hand'): string | null => {
    try {
      const idx = bot.getEquipmentDestSlot(dest);
      return slots[idx]?.name ?? null;
    } catch {
      return null;
    }
  };
  return {
    head: getSlotName('head'),
    torso: getSlotName('torso'),
    legs: getSlotName('legs'),
    feet: getSlotName('feet'),
    offhand: getSlotName('off-hand'),
  };
}

export function scanNearbyEntities(bot: Bot, maxDistance = 32): NearbyEntityInfo[] {
  if (!bot.entity?.position) return [];
  const origin = bot.entity.position;
  const list: NearbyEntityInfo[] = [];

  for (const entity of Object.values(bot.entities ?? {})) {
    if (!entity || entity === bot.entity || !entity.position) continue;
    const dist = origin.distanceTo(entity.position);
    if (dist > maxDistance) continue;
    const kind = classifyEntity(entity);
    const displayName =
      entity.type === 'player'
        ? entity.username ?? entity.name ?? 'player'
        : entity.displayName ?? entity.name ?? 'unknown';

    const info: NearbyEntityInfo = {
      id: entity.id,
      name: entity.type === 'player' ? entity.username ?? 'player' : entity.name ?? 'unknown',
      displayName,
      type: entity.type ?? 'other',
      kind,
      distance: Number(dist.toFixed(1)),
      position: roundPos(entity.position),
    };
    const rawHealth = (entity as unknown as { health?: number }).health;
    if (typeof rawHealth === 'number') {
      info.health = Number(rawHealth.toFixed(1));
    }
    list.push(info);
  }

  list.sort((a, b) => a.distance - b.distance);
  return list;
}

export function scanNearbyInterestingBlocks(
  bot: Bot,
  maxDistance: number,
  maxCount = 128
): NearbyBlockSummary[] {
  if (!bot.entity?.position || typeof bot.findBlocks !== 'function') return [];
  const origin = bot.entity.position;

  const positions = bot.findBlocks({
    matching: (block) => Boolean(block && block.name && !FILLER_BLOCKS.has(block.name)),
    maxDistance,
    count: maxCount,
  });

  const grouped = new Map<
    string,
    { count: number; nearest: Vec3Like; nearestDistance: number }
  >();

  for (const pos of positions) {
    const block = bot.blockAt(pos);
    if (!block?.name) continue;
    const dist = origin.distanceTo(pos);
    const prev = grouped.get(block.name);
    if (!prev) {
      grouped.set(block.name, {
        count: 1,
        nearest: roundPos(pos),
        nearestDistance: Number(dist.toFixed(1)),
      });
    } else {
      prev.count += 1;
      if (dist < prev.nearestDistance) {
        prev.nearest = roundPos(pos);
        prev.nearestDistance = Number(dist.toFixed(1));
      }
    }
  }

  return Array.from(grouped.entries())
    .map(([name, info]) => ({ name, ...info }))
    .sort((a, b) => a.nearestDistance - b.nearestDistance)
    .slice(0, 25);
}

export function buildBotSnapshot(params: {
  bot: Bot | null;
  connected: boolean;
  username: string;
  profile: OperatingProfile;
  activeTask: TaskSnapshot | null;
  modes: BotModesState;
  memory: BotMemory;
}): BotSnapshot {
  const { bot, connected, username, profile, activeTask, modes, memory } = params;
  const maxScan = profile === 'operator' ? 32 : 16;

  if (!bot || !connected || !bot.entity?.position) {
    return {
      connected: false,
      backend: 'mineflayer',
      username,
      version: bot?.version ?? 'unknown',
      profile,
      modLoader: 'vanilla',
      health: 0,
      food: 0,
      saturation: 0,
      oxygen: 20,
      experienceLevel: 0,
      gameMode: 'unknown',
      dimension: 'unknown',
      position: { x: 0, y: 0, z: 0 },
      yaw: 0,
      pitch: 0,
      isSleeping: false,
      onGround: false,
      timeOfDay: 0,
      dayPhase: 'day',
      isRaining: false,
      heldItem: null,
      armor: { head: null, torso: null, legs: null, feet: null, offhand: null },
      inventory: [],
      emptySlots: 0,
      nearbyPlayers: [],
      nearbyHostiles: [],
      nearbyEntities: [],
      nearbyBlocks: [],
      activeTask,
      activePlan: memory.getPlan(),
      mood: memory.getMood(),
      sharedChests: memory.listSharedChests(),
      unreachableTargets: memory.getActiveUnreachableTargets(),
      modes: { ...modes },
      recentChat: memory.getRecentChat(10),
      waypoints: memory.listWaypoints(),
      notes: memory.getNotes(12),
      episodes: memory.getEpisodes(8),
    };
  }

  const { items, emptySlots } = getInventoryInfo(bot);
  const allEntities = scanNearbyEntities(bot, profile === 'operator' ? 48 : 32);
  const nearbyPlayers = allEntities.filter((e) => e.kind === 'player');
  const nearbyHostiles = allEntities.filter((e) => e.kind === 'hostile');
  const timeOfDay = bot.time?.timeOfDay ?? 0;

  return {
    connected: true,
    backend: 'mineflayer',
    username: bot.username || username,
    version: bot.version ?? 'unknown',
    profile,
    modLoader: 'vanilla',
    health: Number((bot.health ?? 0).toFixed(1)),
    food: Number((bot.food ?? 0).toFixed(1)),
    saturation: Number((bot.foodSaturation ?? 0).toFixed(1)),
    oxygen: bot.oxygenLevel ?? 20,
    experienceLevel: bot.experience?.level ?? 0,
    gameMode: bot.game?.gameMode ?? 'survival',
    dimension: String(bot.game?.dimension ?? 'overworld'),
    position: roundPos(bot.entity.position),
    yaw: Number((bot.entity.yaw ?? 0).toFixed(2)),
    pitch: Number((bot.entity.pitch ?? 0).toFixed(2)),
    isSleeping: Boolean(bot.isSleeping),
    onGround: Boolean(bot.entity.onGround),
    timeOfDay,
    dayPhase: getDayPhase(timeOfDay),
    isRaining: Boolean(bot.isRaining),
    heldItem: bot.heldItem?.name ?? null,
    armor: getArmorInfo(bot),
    inventory: items,
    emptySlots,
    nearbyPlayers,
    nearbyHostiles,
    nearbyEntities: allEntities.slice(0, 25),
    nearbyBlocks: scanNearbyInterestingBlocks(bot, maxScan, 120),
    activeTask,
    activePlan: memory.getPlan(),
    mood: memory.getMood(),
    sharedChests: memory.listSharedChests(String(bot.game?.dimension ?? 'overworld')),
    unreachableTargets: memory.getActiveUnreachableTargets(),
    modes: { ...modes },
    recentChat: memory.getRecentChat(12),
    waypoints: memory.listWaypoints(),
    notes: memory.getNotes(12),
    episodes: memory.getEpisodes(8),
  };
}

export function formatSnapshotCompact(snapshot: BotSnapshot, geyserPrefix = '.'): string {
  if (!snapshot.connected) {
    return `[Minecraft 状态] 未连接到服务器 (username=${snapshot.username})`;
  }
  const p = snapshot.position;
  const invText =
    snapshot.inventory.length === 0
      ? '空'
      : snapshot.inventory
          .slice(0, 20)
          .map((i) => `${i.name}x${i.count}`)
          .join(', ');
  const playersText =
    snapshot.nearbyPlayers.length === 0
      ? '无'
      : snapshot.nearbyPlayers
          .map(
            (e) =>
              `${e.name}${isGeyserBedrockPlayer(e.name, geyserPrefix) ? '[BE]' : ''}(${e.distance}m @ ${Math.round(e.position.x)},${Math.round(e.position.y)},${Math.round(e.position.z)})`
          )
          .join(', ');
  const hostilesText =
    snapshot.nearbyHostiles.length === 0
      ? '无'
      : snapshot.nearbyHostiles
          .slice(0, 6)
          .map((e) => `${e.name}(${e.distance}m)`)
          .join(', ');
  const blocksText =
    snapshot.nearbyBlocks.length === 0
      ? '无特殊方块'
      : snapshot.nearbyBlocks
          .slice(0, 10)
          .map((b) => `${b.name}x${b.count}(最近${b.nearestDistance}m)`)
          .join(', ');

  const modHeader =
    snapshot.modLoader && snapshot.modLoader !== 'vanilla'
      ? ` | 后端:${snapshot.backend}(${snapshot.modLoader}, ${snapshot.loadedMods?.length ?? 0} mods)`
      : '';

  const planLine = snapshot.activePlan
    ? `[当前多步计划] ${snapshot.activePlan.goal}: ${snapshot.activePlan.steps
        .map((s, idx) => `${idx + 1}.[${s.status}]${s.text}`)
        .join(' | ')}`
    : null;
  const unreachableLine =
    snapshot.unreachableTargets.length > 0
      ? `[近期不可达目标(勿重复尝试)] ${snapshot.unreachableTargets.join(', ')}`
      : null;
  const chestLine =
    snapshot.sharedChests.length > 0
      ? `[共享箱(${snapshot.sharedChests.length}个)] ${snapshot.sharedChests
          .slice(0, 6)
          .map((c) => `${c.category}@(${c.x},${c.y},${c.z})`)
          .join(', ')}`
      : null;

  return [
    `[玩家状态] ${snapshot.username} | HP:${snapshot.health}/20 | 饥饿:${snapshot.food}/20 | 情绪:${snapshot.mood.mood} | 坐标:(${p.x}, ${p.y}, ${p.z}) | 维度:${snapshot.dimension} | 时间:${snapshot.dayPhase}(${snapshot.timeOfDay})${snapshot.isRaining ? ' 雨天' : ''}${modHeader}`,
    `[手持/装备] 手持:${snapshot.heldItem ?? '空'} | 护甲:头=${snapshot.armor.head ?? '-'} 胸=${snapshot.armor.torso ?? '-'} 腿=${snapshot.armor.legs ?? '-'} 脚=${snapshot.armor.feet ?? '-'} 副手=${snapshot.armor.offhand ?? '-'}`,
    `[背包(${snapshot.emptySlots}空位)] ${invText}`,
    `[附近玩家] ${playersText}`,
    `[附近敌对生物] ${hostilesText}`,
    `[附近关键方块] ${blocksText}`,
    ...(chestLine ? [chestLine] : []),
    ...(planLine ? [planLine] : []),
    ...(unreachableLine ? [unreachableLine] : []),
    `[当前任务] ${snapshot.activeTask ? `${snapshot.activeTask.name}(${snapshot.activeTask.status})` : '空闲'} | 模式: 自卫=${snapshot.modes.self_defense} 自动进食=${snapshot.modes.auto_eat} 跟随=${snapshot.modes.followTarget ?? '无'} 守卫=${snapshot.modes.guardPosition ? '开启' : '无'}`,
  ].join('\n');
}
