import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  ActivePlanState,
  BotMood,
  ChatRecord,
  ChestCategory,
  EpisodeRecord,
  MoodState,
  PlanStep,
  SharedChestRecord,
  UnreachableTargetRecord,
  Waypoint,
} from '../types.js';

export const CHEST_CATEGORY_LABELS: Record<ChestCategory, string> = {
  ores: '矿石金属',
  wood: '木材林产',
  crops: '作物美食',
  books_gear: '装备附魔',
  blocks: '石材建筑',
  misc: '综合杂项',
};

const MOOD_DECAY_MS = 15 * 60 * 1000;

export function classifyItemCategory(itemName: string): ChestCategory {
  const n = itemName.trim().toLowerCase().replace(/^minecraft:/, '');
  if (!n) return 'misc';

  if (
    n === 'enchanted_book' ||
    n === 'book' ||
    n === 'bookshelf' ||
    n === 'experience_bottle' ||
    n === 'bow' ||
    n === 'crossbow' ||
    n === 'trident' ||
    n === 'shield' ||
    n === 'elytra' ||
    n === 'totem_of_undying' ||
    n === 'saddle' ||
    n === 'name_tag' ||
    n === 'fishing_rod' ||
    n.endsWith('_sword') ||
    n.endsWith('_axe') ||
    n.endsWith('_pickaxe') ||
    n.endsWith('_shovel') ||
    n.endsWith('_hoe') ||
    n.endsWith('_helmet') ||
    n.endsWith('_chestplate') ||
    n.endsWith('_leggings') ||
    n.endsWith('_boots')
  ) {
    return 'books_gear';
  }

  if (
    n.endsWith('_ore') ||
    n.endsWith('_ingot') ||
    n.endsWith('_nugget') ||
    n.startsWith('raw_') ||
    n.includes('diamond') ||
    n.includes('emerald') ||
    n.includes('lapis') ||
    n.includes('redstone') ||
    n.includes('quartz') ||
    n.includes('amethyst') ||
    n.includes('netherite') ||
    n === 'ancient_debris' ||
    n === 'coal' ||
    n === 'charcoal' ||
    n === 'coal_block' ||
    n === 'iron_block' ||
    n === 'gold_block' ||
    n === 'copper_block' ||
    n === 'flint' ||
    n === 'blaze_rod' ||
    n === 'ender_pearl'
  ) {
    return 'ores';
  }

  if (
    n.endsWith('_log') ||
    n.endsWith('_wood') ||
    n.endsWith('_planks') ||
    n.endsWith('_sapling') ||
    n.endsWith('_stem') ||
    n.endsWith('_hyphae') ||
    n.endsWith('_leaves') ||
    n.endsWith('_fence') ||
    n.endsWith('_fence_gate') ||
    n.endsWith('_door') ||
    n.endsWith('_trapdoor') ||
    n === 'bamboo' ||
    n === 'stick'
  ) {
    return 'wood';
  }

  if (
    n.includes('wheat') ||
    n.includes('seed') ||
    n.includes('carrot') ||
    n.includes('potato') ||
    n.includes('beetroot') ||
    n.includes('melon') ||
    n.includes('pumpkin') ||
    n.includes('berry') ||
    n.includes('apple') ||
    n.includes('beef') ||
    n.includes('porkchop') ||
    n.includes('chicken') ||
    n.includes('mutton') ||
    n.includes('rabbit') ||
    n.includes('cod') ||
    n.includes('salmon') ||
    n.includes('fish') ||
    n.includes('stew') ||
    n.includes('soup') ||
    n.includes('honey') ||
    n === 'bread' ||
    n === 'sugar_cane' ||
    n === 'egg' ||
    n === 'leather' ||
    n === 'feather' ||
    n === 'string' ||
    n.endsWith('_wool')
  ) {
    return 'crops';
  }

  if (
    n.includes('stone') ||
    n.includes('deepslate') ||
    n.includes('granite') ||
    n.includes('diorite') ||
    n.includes('andesite') ||
    n.includes('tuff') ||
    n.includes('brick') ||
    n.includes('terracotta') ||
    n.includes('concrete') ||
    n.includes('glass') ||
    n.includes('sand') ||
    n.includes('gravel') ||
    n.includes('clay') ||
    n.includes('dirt') ||
    n === 'grass_block' ||
    n === 'obsidian' ||
    n === 'netherrack' ||
    n === 'basalt'
  ) {
    return 'blocks';
  }

  return 'misc';
}

/** Auto-infers a chest's primary category if >=55% of non-misc items belong to it. */
export function inferChestCategory(items: Record<string, number>): ChestCategory | null {
  const totals = new Map<ChestCategory, number>();
  let nonMiscTotal = 0;

  for (const [name, rawQty] of Object.entries(items)) {
    const qty = Number(rawQty || 0);
    if (qty <= 0) continue;
    const cat = classifyItemCategory(name);
    if (cat === 'misc') continue;
    totals.set(cat, (totals.get(cat) ?? 0) + qty);
    nonMiscTotal += qty;
  }

  if (nonMiscTotal < 4) return null;
  let bestCat: ChestCategory | null = null;
  let bestCount = 0;
  for (const [cat, count] of totals.entries()) {
    if (count > bestCount) {
      bestCount = count;
      bestCat = cat;
    }
  }
  return bestCat && bestCount / nonMiscTotal >= 0.55 ? bestCat : null;
}

interface PersistedMemory {
  waypoints: Record<string, Waypoint>;
  notes: string[];
  episodes: EpisodeRecord[];
  mood: MoodState;
  sharedChests: Record<string, SharedChestRecord>;
  activePlan: ActivePlanState | null;
  recentChat?: ChatRecord[];
}

/**
 * 3-bucket structured memory + shared chest registry + multi-step plan + unreachable target cooldowns.
 * Includes corruption read-only guard so damaged JSON files are never silently overwritten.
 */
export class BotMemory {
  private waypoints = new Map<string, Waypoint>();
  private notes: string[] = [];
  private episodes: EpisodeRecord[] = [];
  private mood: MoodState = { mood: 'energetic', updatedAt: Date.now() };
  private sharedChests = new Map<string, SharedChestRecord>();
  private activePlan: ActivePlanState | null = null;
  private unreachableTargets = new Map<string, UnreachableTargetRecord>();
  private chatHistory: ChatRecord[] = [];
  private corruptFileDetected = false;
  private saveChain: Promise<boolean> = Promise.resolve(true);

  private readonly maxChatHistory = 50;
  private readonly maxNotes = 100;
  private readonly maxEpisodes = 40;

  constructor(private readonly filePath: string) {}

  isCorruptProtected(): boolean {
    return this.corruptFileDetected;
  }

  async load(): Promise<void> {
    let raw: string;
    try {
      raw = await fs.readFile(this.filePath, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        return; // First run
      }
      this.corruptFileDetected = true;
      return;
    }

    try {
      const parsed = JSON.parse(raw) as Partial<PersistedMemory>;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        this.corruptFileDetected = true;
        return;
      }
      this.corruptFileDetected = false;

      this.waypoints.clear();
      if (parsed.waypoints && typeof parsed.waypoints === 'object') {
        for (const [k, wp] of Object.entries(parsed.waypoints)) {
          if (wp && typeof wp.x === 'number' && typeof wp.y === 'number' && typeof wp.z === 'number') {
            this.waypoints.set(k.toLowerCase(), wp);
          }
        }
      }

      this.notes = Array.isArray(parsed.notes)
        ? parsed.notes.filter((n): n is string => typeof n === 'string').slice(-this.maxNotes)
        : [];

      this.episodes = Array.isArray(parsed.episodes)
        ? parsed.episodes
            .filter((e): e is EpisodeRecord => Boolean(e && typeof e.summary === 'string'))
            .slice(-this.maxEpisodes)
        : [];

      if (parsed.mood && typeof parsed.mood.mood === 'string') {
        this.mood = parsed.mood;
      }

      this.sharedChests.clear();
      if (parsed.sharedChests && typeof parsed.sharedChests === 'object') {
        for (const [id, chest] of Object.entries(parsed.sharedChests)) {
          if (chest && typeof chest.x === 'number' && typeof chest.y === 'number' && typeof chest.z === 'number') {
            this.sharedChests.set(id, chest);
          }
        }
      }

      if (parsed.activePlan && typeof parsed.activePlan.goal === 'string' && Array.isArray(parsed.activePlan.steps)) {
        this.activePlan = parsed.activePlan;
      }

      this.chatHistory = Array.isArray(parsed.recentChat)
        ? parsed.recentChat
            .filter(
              (c): c is ChatRecord =>
                Boolean(
                  c &&
                    typeof c.timestamp === 'number' &&
                    typeof c.sender === 'string' &&
                    typeof c.message === 'string'
                )
            )
            .slice(-this.maxChatHistory)
        : [];
    } catch {
      // Enable read-only write guard to prevent wiping user's damaged memory file
      this.corruptFileDetected = true;
    }
  }

  async save(): Promise<boolean> {
    if (this.corruptFileDetected) {
      return false;
    }
    const run = async (): Promise<boolean> => {
      if (this.corruptFileDetected) return false;
      const dir = path.dirname(this.filePath);
      await fs.mkdir(dir, { recursive: true });
      const data: PersistedMemory = {
        waypoints: Object.fromEntries(this.waypoints.entries()),
        notes: this.notes,
        episodes: this.episodes,
        mood: this.mood,
        sharedChests: Object.fromEntries(this.sharedChests.entries()),
        activePlan: this.activePlan,
        recentChat: this.chatHistory.slice(-this.maxChatHistory),
      };
      const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}.tmp`;
      await fs.writeFile(tmpPath, JSON.stringify(data, null, 2), 'utf8');
      await fs.rename(tmpPath, this.filePath);
      return true;
    };
    const next = this.saveChain.catch(() => true).then(run);
    this.saveChain = next;
    return next;
  }

  /** Wait for any in-flight serialized memory writes to settle (used on clean shutdown). */
  async flush(): Promise<void> {
    await this.saveChain.catch(() => undefined);
  }

  // ==================== CHAT ====================

  recordChat(record: ChatRecord): void {
    this.chatHistory.push(record);
    if (this.chatHistory.length > this.maxChatHistory) {
      this.chatHistory.splice(0, this.chatHistory.length - this.maxChatHistory);
    }
    void this.save().catch(() => undefined);
  }

  getRecentChat(limit = 15): ChatRecord[] {
    return this.chatHistory.slice(-Math.max(1, limit));
  }

  // ==================== WAYPOINTS (PERMANENT LANDMARKS) ====================

  async setWaypoint(wp: Waypoint): Promise<void> {
    // Deduplicate same-category landmarks within 4 blocks in the same dimension
    const cat = wp.category?.toLowerCase();
    if (cat) {
      for (const [existingKey, existing] of this.waypoints.entries()) {
        if (
          existingKey !== wp.name.toLowerCase() &&
          existing.category?.toLowerCase() === cat &&
          existing.dimension === wp.dimension &&
          Math.hypot(existing.x - wp.x, existing.y - wp.y, existing.z - wp.z) <= 4
        ) {
          this.waypoints.delete(existingKey);
        }
      }
    }
    this.waypoints.set(wp.name.toLowerCase(), wp);
    await this.save();
  }

  getWaypoint(name: string): Waypoint | undefined {
    return this.waypoints.get(name.toLowerCase());
  }

  listWaypoints(): Waypoint[] {
    return Array.from(this.waypoints.values()).sort((a, b) => a.name.localeCompare(b.name));
  }

  async deleteWaypoint(name: string): Promise<boolean> {
    const deleted = this.waypoints.delete(name.toLowerCase());
    if (deleted) await this.save();
    return deleted;
  }

  // ==================== NOTES, EPISODES & MOOD ====================

  async addNote(note: string): Promise<void> {
    const trimmed = note.trim();
    if (!trimmed) return;
    if (this.notes[this.notes.length - 1] === trimmed) return;
    this.notes.push(trimmed);
    if (this.notes.length > this.maxNotes) {
      this.notes.splice(0, this.notes.length - this.maxNotes);
    }
    await this.save();
  }

  getNotes(limit = 20): string[] {
    return this.notes.slice(-Math.max(1, limit));
  }

  async addEpisode(summary: string): Promise<void> {
    const clean = summary.trim();
    if (!clean) return;
    this.episodes.push({ timestamp: Date.now(), summary: clean.slice(0, 240) });
    if (this.episodes.length > this.maxEpisodes) {
      this.episodes.splice(0, this.episodes.length - this.maxEpisodes);
    }
    await this.save();
  }

  getEpisodes(limit = 12): EpisodeRecord[] {
    return this.episodes.slice(-Math.max(1, limit));
  }

  async setMood(mood: BotMood, reason?: string): Promise<MoodState> {
    this.mood = { mood, reason: reason?.trim() || undefined, updatedAt: Date.now() };
    await this.save();
    return this.getMood();
  }

  getMood(): MoodState {
    if (this.mood.mood !== 'energetic' && Date.now() - this.mood.updatedAt > MOOD_DECAY_MS) {
      return { mood: 'energetic', reason: '已自然恢复元气状态', updatedAt: this.mood.updatedAt };
    }
    return { ...this.mood };
  }

  // ==================== SHARED CHESTS ====================

  static chestKey(dimension: string, x: number, y: number, z: number): string {
    return `${dimension.replace(/^minecraft:/, '')}:${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`;
  }

  async upsertSharedChest(params: {
    x: number;
    y: number;
    z: number;
    dimension: string;
    category?: ChestCategory;
    manualCategory?: boolean;
    items?: Record<string, number>;
  }): Promise<SharedChestRecord> {
    const id = BotMemory.chestKey(params.dimension, params.x, params.y, params.z);
    const prev = this.sharedChests.get(id);
    const mergedItems = params.items ?? prev?.items ?? {};

    let resolvedCategory: ChestCategory = prev?.category ?? 'misc';
    let isManual = prev?.manualCategory ?? false;

    if (params.category && params.manualCategory) {
      resolvedCategory = params.category;
      isManual = true;
    } else if (!isManual) {
      resolvedCategory = params.category ?? inferChestCategory(mergedItems) ?? prev?.category ?? 'misc';
    }

    const record: SharedChestRecord = {
      id,
      x: Math.floor(params.x),
      y: Math.floor(params.y),
      z: Math.floor(params.z),
      dimension: params.dimension.replace(/^minecraft:/, ''),
      category: resolvedCategory,
      manualCategory: isManual,
      items: mergedItems,
      updatedAt: Date.now(),
    };
    this.sharedChests.set(id, record);
    await this.save();
    return record;
  }

  listSharedChests(dimension?: string): SharedChestRecord[] {
    const normDim = dimension?.replace(/^minecraft:/, '');
    return Array.from(this.sharedChests.values())
      .filter((c) => !normDim || c.dimension === normDim)
      .sort((a, b) => a.category.localeCompare(b.category) || a.id.localeCompare(b.id));
  }

  getAggregatedSharedItems(dimension?: string): Record<string, number> {
    const agg: Record<string, number> = {};
    for (const chest of this.listSharedChests(dimension)) {
      for (const [name, qty] of Object.entries(chest.items)) {
        if (qty > 0) agg[name] = (agg[name] ?? 0) + qty;
      }
    }
    return agg;
  }

  // ==================== PERSISTENT MULTI-STEP PLAN ====================

  async setPlan(goal: string, steps: string[]): Promise<ActivePlanState> {
    const planSteps: PlanStep[] = steps
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 12)
      .map((text, idx) => ({ text, status: idx === 0 ? 'in_progress' : 'pending' }));

    this.activePlan = {
      goal: goal.trim().slice(0, 120),
      steps: planSteps,
      updatedAt: Date.now(),
    };
    await this.save();
    return this.activePlan;
  }

  async updatePlanStep(
    index: number,
    status: PlanStep['status']
  ): Promise<ActivePlanState | null> {
    if (!this.activePlan || index < 0 || index >= this.activePlan.steps.length) {
      return null;
    }
    this.activePlan.steps[index].status = status;
    // Auto-advance next pending step to in_progress when current step finishes
    if (status === 'done') {
      const nextPending = this.activePlan.steps.find((s) => s.status === 'pending');
      if (nextPending) nextPending.status = 'in_progress';
    }
    this.activePlan.updatedAt = Date.now();
    await this.save();
    return this.activePlan;
  }

  getPlan(): ActivePlanState | null {
    return this.activePlan
      ? { ...this.activePlan, steps: this.activePlan.steps.map((s) => ({ ...s })) }
      : null;
  }

  async clearPlan(): Promise<void> {
    this.activePlan = null;
    await this.save();
  }

  // ==================== UNREACHABLE TARGET COOLDOWNS ====================

  markUnreachable(target: string, ttlMs = 10 * 60 * 1000, reason?: string): void {
    const key = target.trim().toLowerCase();
    if (!key) return;
    this.unreachableTargets.set(key, {
      target: key,
      reason,
      expiresAt: Date.now() + Math.max(10_000, ttlMs),
    });
  }

  clearUnreachable(target: string): void {
    this.unreachableTargets.delete(target.trim().toLowerCase());
  }

  getActiveUnreachableTargets(): string[] {
    const now = Date.now();
    const active: string[] = [];
    for (const [key, rec] of this.unreachableTargets.entries()) {
      if (rec.expiresAt <= now) {
        this.unreachableTargets.delete(key);
        continue;
      }
      const remSec = Math.ceil((rec.expiresAt - now) / 1000);
      const label = remSec >= 60 ? `${Math.round(remSec / 60)}m` : `${remSec}s`;
      active.push(`${rec.target}(${label})`);
    }
    return active;
  }
}
