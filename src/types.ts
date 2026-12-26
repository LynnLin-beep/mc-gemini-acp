export type OperatingProfile = 'strict_survival' | 'operator';

export type BotBackendType = 'mineflayer' | 'mod_bridge';

export type BotModeName =
  | 'self_defense'
  | 'auto_eat'
  | 'auto_armor'
  | 'cowardice'
  | 'follow'
  | 'guard';

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface InventoryItemInfo {
  name: string;
  displayName: string;
  count: number;
  slot: number;
  durabilityRemaining?: number;
  nbt?: Record<string, unknown>;
}

export interface NearbyEntityInfo {
  id: number;
  name: string;
  displayName: string;
  type: string;
  kind: 'player' | 'hostile' | 'passive' | 'item' | 'other';
  distance: number;
  position: Vec3Like;
  health?: number;
}

export interface NearbyBlockSummary {
  name: string;
  count: number;
  nearest: Vec3Like;
  nearestDistance: number;
}

export interface ChatRecord {
  timestamp: number;
  sender: string;
  message: string;
  whisper: boolean;
}

export type ChestCategory =
  | 'ores'
  | 'wood'
  | 'crops'
  | 'books_gear'
  | 'blocks'
  | 'misc';

export type BotMood = 'energetic' | 'happy' | 'cozy' | 'focused' | 'shaken';

export interface SharedChestRecord {
  id: string;
  x: number;
  y: number;
  z: number;
  dimension: string;
  category: ChestCategory;
  manualCategory?: boolean;
  items: Record<string, number>;
  updatedAt: number;
}

export interface PlanStep {
  text: string;
  status: 'pending' | 'in_progress' | 'done' | 'failed';
}

export interface ActivePlanState {
  goal: string;
  steps: PlanStep[];
  updatedAt: number;
}

export interface EpisodeRecord {
  timestamp: number;
  summary: string;
}

export interface MoodState {
  mood: BotMood;
  reason?: string;
  updatedAt: number;
}

export interface UnreachableTargetRecord {
  target: string;
  reason?: string;
  expiresAt: number;
}

export interface Waypoint {
  name: string;
  category?: string;
  x: number;
  y: number;
  z: number;
  dimension: string;
  note?: string;
  savedAt: number;
}

export interface TaskSnapshot {
  id: string;
  name: string;
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  startedAt: number;
  finishedAt?: number;
  detail?: string;
}

export interface BotModesState {
  self_defense: boolean;
  auto_eat: boolean;
  auto_armor: boolean;
  cowardice: boolean;
  followTarget: string | null;
  guardPosition: Vec3Like | null;
  guardRadius: number;
}

export interface LoadedModInfo {
  id: string;
  name?: string;
  version?: string;
}

export interface BotSnapshot {
  connected: boolean;
  backend: BotBackendType;
  username: string;
  version: string;
  profile: OperatingProfile;
  modLoader?: 'vanilla' | 'fabric' | 'neoforge' | 'forge' | string;
  loadedMods?: LoadedModInfo[];
  health: number;
  food: number;
  saturation: number;
  oxygen: number;
  experienceLevel: number;
  gameMode: string;
  dimension: string;
  position: Vec3Like;
  yaw: number;
  pitch: number;
  isSleeping: boolean;
  onGround: boolean;
  timeOfDay: number;
  dayPhase: 'morning' | 'day' | 'sunset' | 'night';
  isRaining: boolean;
  heldItem: string | null;
  armor: {
    head: string | null;
    torso: string | null;
    legs: string | null;
    feet: string | null;
    offhand: string | null;
  };
  inventory: InventoryItemInfo[];
  emptySlots: number;
  nearbyPlayers: NearbyEntityInfo[];
  nearbyHostiles: NearbyEntityInfo[];
  nearbyEntities: NearbyEntityInfo[];
  nearbyBlocks: NearbyBlockSummary[];
  activeTask: TaskSnapshot | null;
  activePlan: ActivePlanState | null;
  mood: MoodState;
  sharedChests: SharedChestRecord[];
  unreachableTargets: string[];
  modes: BotModesState;
  recentChat: ChatRecord[];
  waypoints: Waypoint[];
  notes?: string[];
  episodes?: EpisodeRecord[];
}

export interface ActionResult<T = unknown> {
  ok: boolean;
  message: string;
  data?: T;
  errorCode?: string;
}

export type BotEventType =
  | 'spawn'
  | 'chat'
  | 'whisper'
  | 'hurt'
  | 'death'
  | 'low_health'
  | 'low_food'
  | 'player_joined'
  | 'player_left'
  | 'hostile_near'
  | 'task_completed'
  | 'task_failed'
  | 'auth_required'
  | 'auto_login'
  | 'mod_bridge_connected'
  | 'mod_bridge_disconnected'
  | 'kicked'
  | 'error'
  | 'end';

export interface BotEvent {
  id: string;
  type: BotEventType;
  timestamp: number;
  priority: 'low' | 'normal' | 'high' | 'urgent';
  summary: string;
  payload: Record<string, unknown>;
}

export interface ToolDefinitionMeta {
  name: string;
  category: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface IBotBackend {
  readonly backendType: BotBackendType;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  isConnected(): boolean;
  getSnapshot(): BotSnapshot;
  executeTool(name: string, args: Record<string, unknown>): Promise<ActionResult>;
  stopAll(): Promise<ActionResult>;
  sendChat(message: string): Promise<ActionResult>;
  on(event: 'bot_event', listener: (ev: BotEvent) => void): this;
  off(event: 'bot_event', listener: (ev: BotEvent) => void): this;
}
