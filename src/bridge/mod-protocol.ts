import type { ActionResult, BotEventType, BotSnapshot, LoadedModInfo } from '../types.js';

export const MOD_BRIDGE_PROTOCOL_VERSION = 1;

export interface ModProfileProperty {
  name: string;
  value: string;
  signature?: string;
}

export interface ModBotIdentity {
  authMode: 'offline' | 'microsoft';
  username: string;
  /** Standard 36-character dashed UUID matching Mojang/OfflinePlayer format */
  uuid: string;
  /** Optional signed Mojang profile properties (e.g. skin/cape textures) */
  properties?: ModProfileProperty[];
}

export interface ModHelloMessage {
  type: 'hello';
  protocolVersion?: number;
  modLoader: 'fabric' | 'neoforge' | 'forge' | string;
  mcVersion: string;
  username: string;
  mods?: LoadedModInfo[];
  customActions?: string[];
  capabilities?: string[];
}

export interface ModStateUpdateMessage {
  type: 'state_update';
  requestId?: string;
  state: Partial<BotSnapshot>;
}

export interface ModEventMessage {
  type: 'event';
  eventType: BotEventType;
  priority?: 'low' | 'normal' | 'high' | 'urgent';
  summary: string;
  payload?: Record<string, unknown>;
}

export interface ModActionResultMessage {
  type: 'action_result';
  requestId: string;
  ok: boolean;
  message: string;
  data?: unknown;
  errorCode?: string;
}

export interface ModPongMessage {
  type: 'pong';
}

export type ModToNodeMessage =
  | ModHelloMessage
  | ModStateUpdateMessage
  | ModEventMessage
  | ModActionResultMessage
  | ModPongMessage;

export interface NodeWelcomeMessage {
  type: 'welcome';
  protocolVersion: number;
  profile: string;
  sessionUsername: string;
  identity?: ModBotIdentity;
  autoSpawn?: boolean;
}

export interface NodeExecuteActionMessage {
  type: 'execute_action';
  requestId: string;
  tool: string;
  args: Record<string, unknown>;
}

export interface NodeGetStateMessage {
  type: 'get_state';
  requestId: string;
}

export interface NodePingMessage {
  type: 'ping';
  timestamp: number;
}

export interface NodeSpawnBotMessage {
  type: 'spawn_bot';
  sessionUsername?: string;
  identity?: ModBotIdentity;
}

export interface NodeDespawnBotMessage {
  type: 'despawn_bot';
}

export type NodeToModMessage =
  | NodeWelcomeMessage
  | NodeExecuteActionMessage
  | NodeGetStateMessage
  | NodePingMessage
  | NodeSpawnBotMessage
  | NodeDespawnBotMessage;

export function toActionResult(msg: ModActionResultMessage): ActionResult {
  return {
    ok: Boolean(msg.ok),
    message: msg.message || (msg.ok ? 'OK' : 'Action failed'),
    data: msg.data,
    errorCode: msg.errorCode,
  };
}
