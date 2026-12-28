import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { AppConfig } from '../config.js';
import { BotMemory } from '../bot/memory.js';
import { matchesPlayerName } from '../bot/geyser-compat.js';
import { formatSnapshotCompact } from '../bot/perception.js';
import type {
  ActionResult,
  BotEvent,
  BotEventType,
  BotSnapshot,
  IBotBackend,
  LoadedModInfo,
} from '../types.js';
import {
  MOD_BRIDGE_PROTOCOL_VERSION,
  toActionResult,
  type ModBotIdentity,
  type ModToNodeMessage,
  type NodeToModMessage,
} from './mod-protocol.js';
import { resolveModBridgeIdentity, type ResolveIdentityOptions } from './identity-resolver.js';
import type { MsaCodeData } from '../bot/bot-controller.js';
import { SimpleWsServer, type WsPeer } from './ws-server.js';

export interface ModBridgeControllerOptions {
  identityResolver?: (opts: ResolveIdentityOptions) => Promise<ModBotIdentity>;
  onMsaCode?: (data: MsaCodeData) => void;
  autoSpawn?: boolean;
}

interface PendingAction {
  resolve: (result: ActionResult) => void;
  timer: NodeJS.Timeout;
}

/**
 * Modpack Server/Client Bridge backend implementing IBotBackend.
 * Hosts an authenticated WebSocket endpoint (`ws://host:port/ws`) that a
 * Fabric / NeoForge / Forge companion mod connects to, enabling Gemini ACP + MCP
 * to play on heavy modded servers with full access to modded items, blocks, and GUIs.
 */
export class ModBridgeController extends EventEmitter implements IBotBackend {
  public readonly backendType = 'mod_bridge' as const;
  public readonly memory: BotMemory;

  private readonly wsServer: SimpleWsServer;
  private activePeer: WsPeer | null = null;
  private pendingActions = new Map<string, PendingAction>();
  private loadedMods: LoadedModInfo[] = [];
  private customActions: string[] = [];
  private modLoader = 'unknown';
  private latestState: BotSnapshot;
  private resolvedIdentity: ModBotIdentity | null = null;
  private standby = false;
  private readonly identityResolver: (opts: ResolveIdentityOptions) => Promise<ModBotIdentity>;
  private readonly onMsaCode?: (data: MsaCodeData) => void;
  private readonly autoSpawn: boolean;

  constructor(private config: AppConfig, options: ModBridgeControllerOptions = {}) {
    super();
    this.memory = new BotMemory(config.memoryPath);
    this.latestState = this.createEmptySnapshot();
    this.identityResolver = options.identityResolver ?? resolveModBridgeIdentity;
    this.onMsaCode = options.onMsaCode;
    this.autoSpawn = options.autoSpawn ?? true;
    this.wsServer = new SimpleWsServer({
      host: config.modBridge.host,
      port: config.modBridge.port,
      token: config.modBridge.token,
      healthProvider: () => ({
        backend: 'mod_bridge',
        connected: this.isConnected(),
        modLoader: this.modLoader,
        modsCount: this.loadedMods.length,
        username: this.latestState.username,
        authMode: this.resolvedIdentity?.authMode ?? this.config.mc.auth,
        uuid: this.resolvedIdentity?.uuid ?? null,
      }),
    });

    this.wsServer.on('connection', (peer: WsPeer) => this.handlePeerConnection(peer));
  }

  get wsUrl(): string {
    return this.wsServer.wsUrl;
  }

  get wsPort(): number {
    return this.wsServer.port;
  }

  get token(): string {
    return this.config.modBridge.token;
  }

  isConnected(): boolean {
    return Boolean(this.activePeer?.isOpen() && this.latestState.connected);
  }

  getSnapshot(): BotSnapshot {
    return {
      ...this.latestState,
      backend: 'mod_bridge',
      connected: this.isConnected(),
      profile: this.config.mc.profile,
      modLoader: this.modLoader,
      loadedMods: [...this.loadedMods],
      activePlan: this.memory.getPlan(),
      mood: this.memory.getMood(),
      sharedChests: this.memory.listSharedChests(this.latestState.dimension),
      unreachableTargets: this.memory.getActiveUnreachableTargets(),
      recentChat: this.memory.getRecentChat(12),
      waypoints: this.memory.listWaypoints(),
      notes: this.memory.getNotes(12),
      episodes: this.memory.getEpisodes(8),
    };
  }

  async connect(): Promise<void> {
    await this.memory.load();
    try {
      this.resolvedIdentity = await this.identityResolver({
        auth: this.config.mc.auth,
        username: this.config.mc.username,
        profilesFolder: this.config.mc.profilesFolder,
        onMsaCode: (data) => {
          this.emitBotEvent(
            'auth_required',
            'urgent',
            `[微软正版登录] 请在浏览器打开 ${data.verification_uri} 并输入验证码: ${data.user_code}`,
            { verification_uri: data.verification_uri, user_code: data.user_code }
          );
          if (this.onMsaCode) {
            this.onMsaCode(data);
          } else {
            console.error(
              `[mc-gemini-acp][Microsoft Auth] 请在浏览器打开 ${data.verification_uri} 并输入验证码: ${data.user_code}`
            );
          }
        },
      });
      this.latestState.username = this.resolvedIdentity.username;
      console.error(
        `[ModBridge] Identity resolved: ${this.resolvedIdentity.username} (auth=${this.resolvedIdentity.authMode}, uuid=${this.resolvedIdentity.uuid}, props=${this.resolvedIdentity.properties?.length ?? 0})`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[ModBridge] Identity resolution failed, falling back to offline identity: ${msg}`);
      this.resolvedIdentity = await this.identityResolver({
        auth: 'offline',
        username: this.config.mc.username,
      });
      this.latestState.username = this.resolvedIdentity.username;
    }
    await this.wsServer.start();
    // Wait briefly (up to 3.5s) for the companion mod to connect & complete handshake
    // so WebUI connect requests immediately reflect online status.
    const deadline = Date.now() + 3500;
    while (!this.latestState.connected && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 120));
    }
  }

  private async resolveCurrentIdentity(): Promise<void> {
    try {
      this.resolvedIdentity = await this.identityResolver({
        auth: this.config.mc.auth,
        username: this.config.mc.username,
        profilesFolder: this.config.mc.profilesFolder,
        onMsaCode: (data) => {
          this.emitBotEvent(
            'auth_required',
            'urgent',
            `[微软正版登录] 请在浏览器打开 ${data.verification_uri} 并输入验证码: ${data.user_code}`,
            { verification_uri: data.verification_uri, user_code: data.user_code }
          );
          if (this.onMsaCode) {
            this.onMsaCode(data);
          } else {
            console.error(
              `[mc-gemini-acp][Microsoft Auth] 请在浏览器打开 ${data.verification_uri} 并输入验证码: ${data.user_code}`
            );
          }
        },
      });
      this.latestState.username = this.resolvedIdentity.username;
      console.error(
        `[ModBridge] Identity resolved: ${this.resolvedIdentity.username} (auth=${this.resolvedIdentity.authMode}, uuid=${this.resolvedIdentity.uuid}, props=${this.resolvedIdentity.properties?.length ?? 0})`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[ModBridge] Identity resolution failed, falling back to offline identity: ${msg}`);
      this.resolvedIdentity = await this.identityResolver({
        auth: 'offline',
        username: this.config.mc.username,
      });
      this.latestState.username = this.resolvedIdentity.username;
    }
  }

  /**
   * Despawns the virtual player in Minecraft while keeping the WebSocket bridge
   * connection alive in standby mode so the MC server never spams reconnect logs
   * and re-joining is instantaneous.
   */
  async despawnBotStandby(): Promise<void> {
    this.standby = true;
    if (this.activePeer && this.activePeer.isOpen()) {
      try {
        this.activePeer.sendJson({ type: 'despawn_bot' } satisfies NodeToModMessage);
        await new Promise((r) => setTimeout(r, 120));
      } catch {
        // ignore send errors
      }
    }
    for (const [id, pending] of this.pendingActions) {
      clearTimeout(pending.timer);
      pending.resolve({
        ok: false,
        message: 'Bot disconnected into standby mode',
        errorCode: 'BRIDGE_STANDBY',
      });
      this.pendingActions.delete(id);
    }
    this.latestState.connected = false;
    await this.memory.flush();
  }

  /**
   * Re-spawns the virtual player with updated config/identity over the existing
   * WebSocket bridge connection if already open, or falls back to connect().
   */
  async respawnBotWithConfig(nextConfig: AppConfig): Promise<void> {
    this.config = nextConfig;
    this.standby = false;
    await this.resolveCurrentIdentity();

    if (this.activePeer && this.activePeer.isOpen()) {
      const effectiveUsername = this.resolvedIdentity?.username || this.config.mc.username;
      this.latestState.username = effectiveUsername;
      this.latestState.connected = true;
      this.activePeer.sendJson({
        type: 'spawn_bot',
        sessionUsername: effectiveUsername,
        ...(this.resolvedIdentity ? { identity: this.resolvedIdentity } : {}),
      } satisfies NodeToModMessage);
      this.emitBotEvent('spawn', 'normal', `Mod 整合包玩家 ${effectiveUsername} 已就绪。`, {
        modLoader: this.modLoader,
      });
      await this.requestFreshState(1500).catch(() => undefined);
      return;
    }

    await this.wsServer.start();
    const deadline = Date.now() + 3500;
    while (!this.latestState.connected && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 120));
    }
  }

  async disconnect(): Promise<void> {
    if (this.activePeer && this.activePeer.isOpen()) {
      try {
        this.activePeer.sendJson({ type: 'despawn_bot' } satisfies NodeToModMessage);
        // Give the TCP frame a brief window to flush before closing the WebSocket server
        await new Promise((r) => setTimeout(r, 150));
      } catch {
        // ignore send errors during shutdown
      }
    }
    for (const [id, pending] of this.pendingActions) {
      clearTimeout(pending.timer);
      pending.resolve({
        ok: false,
        message: 'Mod bridge shutting down',
        errorCode: 'BRIDGE_SHUTDOWN',
      });
      this.pendingActions.delete(id);
    }
    this.activePeer = null;
    this.latestState.connected = false;
    await this.wsServer.stop();
    await this.memory.flush();
  }

  async stopAll(): Promise<ActionResult> {
    if (!this.isConnected()) {
      return { ok: true, message: 'Mod bridge is not connected; nothing to stop.' };
    }
    return this.forwardToMod('mc_stop', {});
  }

  async sendChat(message: string): Promise<ActionResult> {
    return this.executeTool('mc_chat', { message });
  }

  async executeTool(name: string, args: Record<string, unknown>): Promise<ActionResult> {
    // 1. Handle local state, memory, and mod-list tools directly on Node side
    if (name === 'mc_get_state') {
      if (this.isConnected()) {
        await this.requestFreshState(2000).catch(() => undefined);
      }
      const snap = this.getSnapshot();
      return {
        ok: true,
        message: args.compact
          ? formatSnapshotCompact(snap, this.config.mc.geyserPrefix)
          : `Mod bridge state for ${snap.username} (connected=${snap.connected}, loader=${snap.modLoader}).`,
        data: snap,
      };
    }

    if (name === 'mc_list_mods') {
      return {
        ok: true,
        message:
          this.loadedMods.length > 0
            ? `Modpack (${this.modLoader}) has ${this.loadedMods.length} loaded mod(s).`
            : 'No mod list reported by bridge yet (is the Fabric/NeoForge companion mod connected?).',
        data: {
          modLoader: this.modLoader,
          mods: this.loadedMods,
          customActions: this.customActions,
        },
      };
    }

    if (name === 'mc_save_waypoint') {
      const wpName = String(args.name ?? '').trim();
      if (!wpName) return { ok: false, message: 'Waypoint name is required.' };
      const snap = this.getSnapshot();
      const wp = {
        name: wpName,
        x: Math.round(snap.position.x),
        y: Math.round(snap.position.y),
        z: Math.round(snap.position.z),
        dimension: snap.dimension,
        note: typeof args.note === 'string' ? args.note : undefined,
        savedAt: Date.now(),
      };
      await this.memory.setWaypoint(wp);
      return { ok: true, message: `Saved waypoint "${wp.name}" at (${wp.x}, ${wp.y}, ${wp.z}).`, data: wp };
    }

    if (name === 'mc_list_waypoints') {
      const waypoints = this.memory.listWaypoints();
      return {
        ok: true,
        message: waypoints.length > 0 ? `Found ${waypoints.length} waypoint(s).` : 'No waypoints saved yet.',
        data: { waypoints },
      };
    }

    if (name === 'mc_delete_waypoint') {
      const wpName = String(args.name ?? '').trim();
      const ok = await this.memory.deleteWaypoint(wpName);
      return { ok, message: ok ? `Deleted waypoint "${wpName}".` : `Waypoint "${wpName}" not found.` };
    }

    if (name === 'mc_go_to_waypoint') {
      const wpName = String(args.name ?? '').trim();
      const wp = this.memory.getWaypoint(wpName);
      if (!wp) return { ok: false, message: `Waypoint "${wpName}" not found.` };
      const normalizeDimension = (dimension: unknown): string =>
        String(dimension ?? 'overworld')
          .trim()
          .toLowerCase()
          .replace(/^minecraft:/, '');
      const currentDimension = normalizeDimension(this.latestState.dimension);
      const waypointDimension = normalizeDimension(wp.dimension);
      if (currentDimension !== waypointDimension) {
        return {
          ok: false,
          message: `Waypoint "${wpName}" is in dimension "${waypointDimension}", but the bot is currently in "${currentDimension}". Refusing to navigate to the same coordinates in the wrong dimension.`,
          errorCode: 'DIMENSION_MISMATCH',
        };
      }
      return this.forwardToMod('mc_go_to', { x: wp.x, y: wp.y, z: wp.z, range: 2 });
    }

    if (name === 'mc_save_note') {
      const note = String(args.note ?? '').trim();
      if (!note) return { ok: false, message: 'Note cannot be empty.' };
      await this.memory.addNote(note);
      return { ok: true, message: `Saved memory note: ${note}` };
    }

    if (name === 'mc_get_notes') {
      const notes = this.memory.getNotes(30);
      return { ok: true, message: `Retrieved ${notes.length} memory note(s).`, data: { notes } };
    }

    if (name === 'mc_plan') {
      const action = String(args.action ?? 'get');
      if (action === 'get') {
        const plan = this.memory.getPlan();
        return { ok: true, message: plan ? `Active plan: ${plan.goal}` : 'No active plan.', data: { plan } };
      }
      if (action === 'clear') {
        await this.memory.clearPlan();
        return { ok: true, message: 'Cleared active multi-step plan.' };
      }
      if (action === 'set') {
        const goal = String(args.goal ?? '');
        const steps = Array.isArray(args.steps) ? args.steps.map(String) : [];
        if (!goal || steps.length === 0) return { ok: false, message: 'Goal and steps are required.' };
        const plan = await this.memory.setPlan(goal, steps);
        return { ok: true, message: `Saved plan "${plan.goal}".`, data: { plan } };
      }
      if (action === 'update_step') {
        const idx = Number(args.stepIndex);
        const st = String(args.status ?? 'done') as 'pending' | 'in_progress' | 'done' | 'failed';
        const updated = await this.memory.updatePlanStep(idx, st);
        return updated
          ? { ok: true, message: `Updated step #${idx} to ${st}.`, data: { plan: updated } }
          : { ok: false, message: 'Invalid stepIndex or no active plan.' };
      }
    }

    if (name === 'mc_set_mood') {
      const mood = String(args.mood ?? 'energetic') as 'energetic' | 'happy' | 'cozy' | 'focused' | 'shaken';
      const state = await this.memory.setMood(mood, typeof args.reason === 'string' ? args.reason : undefined);
      if (typeof args.episode === 'string' && args.episode.trim()) {
        await this.memory.addEpisode(args.episode);
      }
      return { ok: true, message: `Mood updated to "${state.mood}".`, data: { mood: state } };
    }

    if (name === 'mc_shared_chests' && args.action === 'list') {
      const chests = this.memory.listSharedChests(this.latestState.dimension);
      return { ok: true, message: `Found ${chests.length} shared chest(s).`, data: { chests } };
    }

    // 2. Enforce strict_survival command guardrail identically to Mineflayer backend
    if (name === 'mc_run_command') {
      const raw = String(args.command ?? '').trim();
      const normalized = raw.startsWith('/') ? raw : `/${raw}`;
      const safePrefixes = ['/msg ', '/tell ', '/w ', '/me ', '/list', '/teammsg '];
      const allowed = safePrefixes.some((p) => normalized.toLowerCase().startsWith(p));
      if (this.config.mc.profile !== 'operator' && !allowed) {
        return {
          ok: false,
          message: `Blocked command "${normalized}" in strict_survival profile. Switch MC_PROFILE=operator to allow server commands.`,
          errorCode: 'PROFILE_RESTRICTED',
        };
      }
    }

    // 3. Forward in-world player actions to the connected Fabric / NeoForge Mod
    return this.forwardToMod(name, args);
  }

  private async forwardToMod(tool: string, args: Record<string, unknown>): Promise<ActionResult> {
    if (!this.activePeer || !this.activePeer.isOpen()) {
      return {
        ok: false,
        message: `Mod bridge is waiting for Fabric/NeoForge companion mod to connect at ${this.wsUrl}.`,
        errorCode: 'MOD_NOT_CONNECTED',
      };
    }

    const requestId = crypto.randomUUID().slice(0, 12);
    const timeoutMs = this.config.modBridge.actionTimeoutMs;

    return new Promise<ActionResult>((resolve) => {
      const timer = setTimeout(() => {
        this.pendingActions.delete(requestId);
        resolve({
          ok: false,
          message: `Mod bridge action "${tool}" timed out after ${timeoutMs}ms.`,
          errorCode: 'MOD_ACTION_TIMEOUT',
        });
      }, timeoutMs);

      this.pendingActions.set(requestId, { resolve, timer });
      const msg: NodeToModMessage = {
        type: 'execute_action',
        requestId,
        tool,
        args,
      };
      this.activePeer!.sendJson(msg);
    });
  }

  private async requestFreshState(timeoutMs: number): Promise<void> {
    if (!this.activePeer || !this.activePeer.isOpen()) return;
    const requestId = `state_${crypto.randomUUID().slice(0, 8)}`;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.pendingActions.delete(requestId);
        resolve();
      }, timeoutMs);
      this.pendingActions.set(requestId, {
        timer,
        resolve: () => resolve(),
      });
      this.activePeer!.sendJson({ type: 'get_state', requestId } satisfies NodeToModMessage);
    });
  }

  private handlePeerConnection(peer: WsPeer): void {
    // Replace any previous stale mod connection cleanly
    if (this.activePeer && this.activePeer !== peer) {
      this.activePeer.close(1000, 'Replaced by newer mod connection');
    }
    this.activePeer = peer;

    peer.on('message', (raw: string) => {
      let msg: ModToNodeMessage;
      try {
        msg = JSON.parse(raw) as ModToNodeMessage;
      } catch {
        return;
      }
      this.handleModMessage(peer, msg);
    });

    peer.on('close', () => {
      if (this.activePeer === peer) {
        this.activePeer = null;
        this.latestState.connected = false;
        for (const [id, pending] of this.pendingActions) {
          clearTimeout(pending.timer);
          pending.resolve({
            ok: false,
            message: 'Mod bridge connection closed during action.',
            errorCode: 'MOD_DISCONNECTED',
          });
          this.pendingActions.delete(id);
        }
        this.emitBotEvent(
          'mod_bridge_disconnected',
          'high',
          'Mod 整合包桥接客户端已断开连接，等待重连...'
        );
      }
    });
  }

  private handleModMessage(peer: WsPeer, msg: ModToNodeMessage): void {
    // Ignore frames that were already buffered on a peer that has since been
    // replaced by a newer connection.
    if (this.activePeer && this.activePeer !== peer) return;
    if (msg.type === 'hello') {
      const peerVersion = Number(msg.protocolVersion ?? MOD_BRIDGE_PROTOCOL_VERSION);
      if (peerVersion !== MOD_BRIDGE_PROTOCOL_VERSION) {
        this.emitBotEvent(
          'error',
          'high',
          `Unsupported Mod bridge protocol version ${peerVersion}; this Node bridge speaks v${MOD_BRIDGE_PROTOCOL_VERSION}.`,
          { protocolVersion: peerVersion, expected: MOD_BRIDGE_PROTOCOL_VERSION }
        );
        peer.close(1002, 'Unsupported bridge protocol version');
        return;
      }
      this.modLoader = msg.modLoader || 'fabric';
      this.loadedMods = Array.isArray(msg.mods) ? msg.mods : [];
      this.customActions = Array.isArray(msg.customActions) ? msg.customActions : [];
      const shouldSpawn = !this.standby && this.autoSpawn;
      this.latestState.connected = !this.standby;
      const effectiveUsername =
        this.resolvedIdentity?.username || msg.username || this.config.mc.username;
      this.latestState.username = effectiveUsername;
      this.latestState.version = msg.mcVersion || 'modded';
      this.latestState.modLoader = this.modLoader;
      this.latestState.loadedMods = this.loadedMods;

      peer.sendJson({
        type: 'welcome',
        protocolVersion: MOD_BRIDGE_PROTOCOL_VERSION,
        profile: this.config.mc.profile,
        sessionUsername: effectiveUsername,
        ...(this.resolvedIdentity ? { identity: this.resolvedIdentity } : {}),
        autoSpawn: shouldSpawn,
      } satisfies NodeToModMessage);
      if (this.standby) {
        return;
      }

      this.emitBotEvent(
        'mod_bridge_connected',
        'normal',
        `已接入 Mod 整合包桥接端 (${this.modLoader} ${this.latestState.version}，玩家 ${this.latestState.username}，已加载 ${this.loadedMods.length} 个 Mod)`,
        {
          modLoader: this.modLoader,
          mcVersion: this.latestState.version,
          username: this.latestState.username,
          modsCount: this.loadedMods.length,
          customActions: this.customActions,
        }
      );
      this.emitBotEvent('spawn', 'normal', `Mod 整合包玩家 ${this.latestState.username} 已就绪。`, {
        modLoader: this.modLoader,
      });
      return;
    }

    // PROTOCOL.md requires `hello` as the first frame. Ignore state/events until
    // the handshake has established (and version-checked) the session.
    if (!this.latestState.connected) {
      return;
    }

    if (msg.type === 'state_update') {
      if (msg.state && typeof msg.state === 'object') {
        this.latestState = {
          ...this.latestState,
          ...msg.state,
          backend: 'mod_bridge',
          connected: true,
          modLoader: this.modLoader,
          loadedMods: this.loadedMods,
        };
      }
      if (msg.requestId) {
        const pending = this.pendingActions.get(msg.requestId);
        if (pending) {
          clearTimeout(pending.timer);
          this.pendingActions.delete(msg.requestId);
          pending.resolve({ ok: true, message: 'State updated' });
        }
      }
      return;
    }

    if (msg.type === 'action_result') {
      const pending = this.pendingActions.get(msg.requestId);
      if (pending) {
        clearTimeout(pending.timer);
        this.pendingActions.delete(msg.requestId);
        pending.resolve(toActionResult(msg));
      }
      return;
    }

    if (msg.type === 'event') {
      const payload = msg.payload ?? {};
      if (msg.eventType === 'chat' || msg.eventType === 'whisper') {
        const sender = String(payload.sender ?? '').trim();
        const text = String(payload.message ?? '');
        const botName = String(this.latestState.username ?? '').trim();
        // Never feed the bot's own echoed chat or sender-less frames back into the
        // agent (which would create a self-reply loop / bypass owner filtering).
        if (!sender || (botName && sender.toLowerCase() === botName.toLowerCase())) {
          return;
        }
        this.memory.recordChat({
          timestamp: Date.now(),
          sender,
          message: text,
          whisper: msg.eventType === 'whisper',
        });
        if (!this.isAuthorizedSpeaker(sender)) return;
      }
      this.emitBotEvent(
        msg.eventType,
        msg.priority ?? 'normal',
        msg.summary || `[Mod Event] ${msg.eventType}`,
        payload
      );
    }
  }

  private isAuthorizedSpeaker(username: string): boolean {
    const owners = this.config.mc.owners;
    if (!owners || owners.length === 0) return true;
    return owners.some((o) => matchesPlayerName(username, o, this.config.mc.geyserPrefix));
  }

  private emitBotEvent(
    type: BotEventType,
    priority: BotEvent['priority'],
    summary: string,
    payload: Record<string, unknown> = {}
  ): BotEvent {
    const event: BotEvent = {
      id: crypto.randomUUID().slice(0, 8),
      type,
      timestamp: Date.now(),
      priority,
      summary,
      payload,
    };
    this.emit('bot_event', event);
    return event;
  }

  private createEmptySnapshot(): BotSnapshot {
    return {
      connected: false,
      backend: 'mod_bridge',
      username: this.config.mc.username,
      version: this.config.mc.version ?? 'modded',
      profile: this.config.mc.profile,
      modLoader: 'unknown',
      loadedMods: [],
      health: 20,
      food: 20,
      saturation: 5,
      oxygen: 20,
      experienceLevel: 0,
      gameMode: 'survival',
      dimension: 'minecraft:overworld',
      position: { x: 0, y: 64, z: 0 },
      yaw: 0,
      pitch: 0,
      isSleeping: false,
      onGround: true,
      timeOfDay: 0,
      dayPhase: 'day',
      isRaining: false,
      heldItem: null,
      armor: { head: null, torso: null, legs: null, feet: null, offhand: null },
      inventory: [],
      emptySlots: 36,
      nearbyPlayers: [],
      nearbyHostiles: [],
      nearbyEntities: [],
      nearbyBlocks: [],
      activeTask: null,
      activePlan: null,
      mood: { mood: 'energetic', updatedAt: Date.now() },
      sharedChests: [],
      unreachableTargets: [],
      modes: {
        self_defense: true,
        auto_eat: true,
        auto_armor: true,
        cowardice: false,
        followTarget: null,
        guardPosition: null,
        guardRadius: 10,
      },
      recentChat: [],
      waypoints: [],
    };
  }
}
