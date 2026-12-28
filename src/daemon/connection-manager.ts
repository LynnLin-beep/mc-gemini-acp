import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AppConfig } from '../config.js';
import { BotController } from '../bot/bot-controller.js';
import { ModBridgeController } from '../bridge/mod-bridge-controller.js';
import type {
  ActionResult,
  BotBackendType,
  BotEvent,
  BotSnapshot,
  IBotBackend,
} from '../types.js';

export interface SavedServerProfile {
  id: string;
  name: string;
  backend: BotBackendType;
  host: string;
  port: number;
  username: string;
  auth: 'offline' | 'microsoft';
  version?: string;
  owners: string[];
  lastUsedAt: number;
}

export interface PersonaPreset {
  id: string;
  name: string;
  prompt: string;
  updatedAt: number;
}

export interface ConnectionSwitchRequest {
  backend?: BotBackendType;
  host?: string;
  port?: number;
  username?: string;
  auth?: 'offline' | 'microsoft';
  version?: string;
  owners?: string[];
  autoLoginPassword?: string;
  saveName?: string;
}

export interface ConnectionStatusInfo {
  backend: BotBackendType;
  host: string;
  port: number;
  username: string;
  auth: 'offline' | 'microsoft';
  version: string | null;
  owners: string[];
  connected: boolean;
  disconnectedManually: boolean;
  modBridgeWsUrl: string | null;
  modBridgeToken: string;
  lastKickReason: string | null;
  lastAuthPrompt: { verification_uri: string; user_code: string; receivedAt: number } | null;
}

interface PersistedPanelState {
  servers: SavedServerProfile[];
  personas: PersonaPreset[];
  activePersonaId: string | null;
}

/**
 * Dynamic IBotBackend wrapper enabling runtime switching between Minecraft servers
 * and backends (`mineflayer` <-> `mod_bridge`), graceful disconnect/join, saved
 * server bookmarks, and persistent Persona/Gem prompt presets without restarting
 * the container or breaking attached ACP/MCP clients.
 */
export class ManagedBotBackend extends EventEmitter implements IBotBackend {
  private active: IBotBackend;
  private currentConfig: AppConfig;
  private disconnectedManually = false;
  private lastKickReason: string | null = null;
  private lastAuthPrompt: { verification_uri: string; user_code: string; receivedAt: number } | null = null;
  private readonly panelStatePath: string;
  private stateLoaded = false;
  private servers: SavedServerProfile[] = [];
  private personas: PersonaPreset[] = [];
  private activePersonaId: string | null = null;
  private saveChain: Promise<void> = Promise.resolve();
  private readonly forwardListener: (ev: BotEvent) => void;

  constructor(
    initialConfig: AppConfig,
    private readonly backendFactory?: (cfg: AppConfig) => IBotBackend
  ) {
    super();
    this.currentConfig = structuredClone(initialConfig);
    this.panelStatePath = path.join(
      path.dirname(path.resolve(initialConfig.memoryPath)),
      '.mc-panel-state.json'
    );
    this.forwardListener = (ev: BotEvent) => {
      if (ev.type === 'kicked') {
        this.lastKickReason = ev.summary;
      } else if (ev.type === 'spawn' || ev.type === 'mod_bridge_connected') {
        this.lastKickReason = null;
        this.lastAuthPrompt = null;
      } else if (ev.type === 'auth_required' && ev.payload) {
        const uri = typeof ev.payload.verification_uri === 'string' ? ev.payload.verification_uri : '';
        const code = typeof ev.payload.user_code === 'string' ? ev.payload.user_code : '';
        if (uri && code) {
          this.lastAuthPrompt = { verification_uri: uri, user_code: code, receivedAt: Date.now() };
        }
      }
      this.emit('bot_event', ev);
    };

    this.active = this.createBackend(this.currentConfig);
    this.active.on('bot_event', this.forwardListener);
  }

  get backendType(): BotBackendType {
    return this.currentConfig.backend;
  }

  get config(): AppConfig {
    return this.currentConfig;
  }

  get activeBackend(): IBotBackend {
    return this.active;
  }

  get wsUrl(): string | null {
    return this.active instanceof ModBridgeController ? this.active.wsUrl : null;
  }

  private createBackend(cfg: AppConfig): IBotBackend {
    if (this.backendFactory) {
      return this.backendFactory(cfg);
    }
    return cfg.backend === 'mod_bridge'
      ? new ModBridgeController(cfg)
      : new BotController({ config: cfg });
  }

  async ensurePanelStateLoaded(): Promise<void> {
    if (this.stateLoaded) return;
    this.stateLoaded = true;
    try {
      const raw = await fs.readFile(this.panelStatePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedPanelState>;
      if (Array.isArray(parsed.servers)) {
        this.servers = parsed.servers.filter(
          (s): s is SavedServerProfile =>
            Boolean(s && typeof s.id === 'string' && typeof s.host === 'string')
        );
      }
      if (Array.isArray(parsed.personas)) {
        this.personas = parsed.personas.filter(
          (p): p is PersonaPreset =>
            Boolean(p && typeof p.id === 'string' && typeof p.name === 'string' && typeof p.prompt === 'string')
        );
      }
      if (typeof parsed.activePersonaId === 'string') {
        this.activePersonaId = parsed.activePersonaId;
      }
    } catch {
      // First run or unreadable file
    }

    if (this.personas.length === 0) {
      const defaultPersona: PersonaPreset = {
        id: 'default',
        name: '默认联机伙伴 (Default)',
        prompt: this.currentConfig.acp.persona,
        updatedAt: Date.now(),
      };
      this.personas.push(defaultPersona);
      this.activePersonaId = defaultPersona.id;
    }
  }

  private async persistPanelState(): Promise<void> {
    const run = async () => {
      await fs.mkdir(path.dirname(this.panelStatePath), { recursive: true });
      const data: PersistedPanelState = {
        servers: this.servers,
        personas: this.personas,
        activePersonaId: this.activePersonaId,
      };
      const tmp = `${this.panelStatePath}.${process.pid}.${Date.now()}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
      await fs.rename(tmp, this.panelStatePath);
    };
    const next = this.saveChain.catch(() => undefined).then(run);
    this.saveChain = next;
    return next;
  }

  // ==================== IBotBackend delegation ====================

  isConnected(): boolean {
    return this.active.isConnected();
  }

  getSnapshot(): BotSnapshot {
    return this.active.getSnapshot();
  }

  async connect(): Promise<void> {
    await this.ensurePanelStateLoaded();
    this.disconnectedManually = false;
    await this.active.connect();
  }

  async disconnect(): Promise<void> {
    this.disconnectedManually = true;
    this.lastAuthPrompt = null;
    await this.active.disconnect();
  }

  async executeTool(name: string, args: Record<string, unknown>): Promise<ActionResult> {
    return this.active.executeTool(name, args);
  }

  async stopAll(): Promise<ActionResult> {
    return this.active.stopAll();
  }

  async sendChat(message: string): Promise<ActionResult> {
    return this.active.sendChat(message);
  }

  // ==================== Dynamic Server Management ====================

  async getConnectionInfo(): Promise<ConnectionStatusInfo> {
    await this.ensurePanelStateLoaded();
    return {
      backend: this.currentConfig.backend,
      host: this.currentConfig.mc.host,
      port: this.currentConfig.mc.port,
      username: this.currentConfig.mc.username,
      auth: this.currentConfig.mc.auth,
      version: this.currentConfig.mc.version ?? null,
      owners: [...this.currentConfig.mc.owners],
      connected: this.active.isConnected(),
      disconnectedManually: this.disconnectedManually,
      modBridgeWsUrl:
        this.active instanceof ModBridgeController
          ? this.active.wsUrl
          : `ws://${this.currentConfig.modBridge.host}:${this.currentConfig.modBridge.port}/ws`,
      modBridgeToken: this.currentConfig.modBridge.token,
      lastKickReason: this.lastKickReason,
      lastAuthPrompt: this.lastAuthPrompt,
    };
  }

  async connectTo(req: ConnectionSwitchRequest): Promise<ConnectionStatusInfo> {
    await this.ensurePanelStateLoaded();

    const nextCfg = structuredClone(this.currentConfig);
    if (req.backend === 'mineflayer' || req.backend === 'mod_bridge') {
      nextCfg.backend = req.backend;
    }
    if (typeof req.host === 'string' && req.host.trim()) {
      nextCfg.mc.host = req.host.trim();
    }
    if (typeof req.port === 'number' && Number.isFinite(req.port) && req.port >= 1 && req.port <= 65535) {
      nextCfg.mc.port = Math.floor(req.port);
    }
    if (typeof req.username === 'string' && req.username.trim()) {
      nextCfg.mc.username = req.username.trim().slice(0, 64);
    }
    if (req.auth === 'offline' || req.auth === 'microsoft') {
      nextCfg.mc.auth = req.auth;
      if (req.auth === 'microsoft' && !nextCfg.mc.profilesFolder) {
        nextCfg.mc.profilesFolder = path.join(
          path.dirname(path.resolve(nextCfg.memoryPath)),
          '.mc-auth-cache'
        );
      }
    }
    if (req.version !== undefined) {
      nextCfg.mc.version = req.version.trim() || undefined;
    }
    if (Array.isArray(req.owners)) {
      nextCfg.mc.owners = req.owners.map((o) => o.trim()).filter(Boolean);
    }
    if (typeof req.autoLoginPassword === 'string') {
      nextCfg.mc.autoLogin.password = req.autoLoginPassword.trim() || undefined;
    }

    this.currentConfig = nextCfg;
    this.lastKickReason = null;
    this.lastAuthPrompt = null;
    this.disconnectedManually = false;

    if (nextCfg.backend === 'mod_bridge' && this.active instanceof ModBridgeController) {
      // Reuse the live WebSocket bridge server instead of tearing it down
      await this.active.respawnBotWithConfig(nextCfg);
    } else {
      this.active.off('bot_event', this.forwardListener);
      try {
        await this.active.disconnect();
      } catch {
        // ignore disconnect errors during switch
      }
      this.active = this.createBackend(nextCfg);
      this.active.on('bot_event', this.forwardListener);
      await this.active.connect();
    }

    if (req.saveName && req.saveName.trim()) {
      await this.saveServer({
        name: req.saveName.trim(),
        backend: nextCfg.backend,
        host: nextCfg.mc.host,
        port: nextCfg.mc.port,
        username: nextCfg.mc.username,
        auth: nextCfg.mc.auth,
        version: nextCfg.mc.version,
        owners: nextCfg.mc.owners,
      });
    }

    return this.getConnectionInfo();
  }

  async disconnectCurrent(): Promise<ConnectionStatusInfo> {
    await this.ensurePanelStateLoaded();
    if (this.active instanceof ModBridgeController) {
      this.disconnectedManually = true;
      this.lastAuthPrompt = null;
      await this.active.despawnBotStandby();
    } else {
      await this.disconnect();
    }
    return this.getConnectionInfo();
  }

  async listSavedServers(): Promise<SavedServerProfile[]> {
    await this.ensurePanelStateLoaded();
    return [...this.servers].sort((a, b) => b.lastUsedAt - a.lastUsedAt);
  }

  async saveServer(input: Omit<SavedServerProfile, 'id' | 'lastUsedAt'> & { id?: string }): Promise<SavedServerProfile> {
    await this.ensurePanelStateLoaded();
    const existing = input.id
      ? this.servers.find((s) => s.id === input.id)
      : this.servers.find(
          (s) => s.host === input.host && s.port === input.port && s.backend === input.backend
        );
    const record: SavedServerProfile = {
      id: existing?.id ?? input.id ?? crypto.randomBytes(6).toString('hex'),
      name: input.name.trim().slice(0, 64) || `${input.host}:${input.port}`,
      backend: input.backend,
      host: input.host.trim(),
      port: Math.min(65535, Math.max(1, Math.floor(input.port || 25565))),
      username: input.username.trim().slice(0, 64) || this.currentConfig.mc.username,
      auth: input.auth,
      version: input.version?.trim() || undefined,
      owners: input.owners.map((o) => o.trim()).filter(Boolean),
      lastUsedAt: Date.now(),
    };
    const idx = this.servers.findIndex((s) => s.id === record.id);
    if (idx >= 0) this.servers[idx] = record;
    else this.servers.push(record);
    await this.persistPanelState();
    return record;
  }

  async deleteServer(id: string): Promise<boolean> {
    await this.ensurePanelStateLoaded();
    const before = this.servers.length;
    this.servers = this.servers.filter((s) => s.id !== id);
    if (this.servers.length !== before) {
      await this.persistPanelState();
      return true;
    }
    return false;
  }

  // ==================== Persona / Gem Presets ====================

  async listPersonas(): Promise<{ personas: PersonaPreset[]; activePersonaId: string | null }> {
    await this.ensurePanelStateLoaded();
    return {
      personas: [...this.personas],
      activePersonaId: this.activePersonaId,
    };
  }

  async getActivePersona(): Promise<PersonaPreset | null> {
    await this.ensurePanelStateLoaded();
    if (!this.activePersonaId) return this.personas[0] ?? null;
    return this.personas.find((p) => p.id === this.activePersonaId) ?? this.personas[0] ?? null;
  }

  async savePersona(input: { id?: string; name: string; prompt: string; activate?: boolean }): Promise<PersonaPreset> {
    await this.ensurePanelStateLoaded();
    const id = input.id?.trim() || crypto.randomBytes(6).toString('hex');
    const record: PersonaPreset = {
      id,
      name: input.name.trim().slice(0, 64) || '未命名人格',
      prompt: input.prompt.trim().slice(0, 8000),
      updatedAt: Date.now(),
    };
    const idx = this.personas.findIndex((p) => p.id === id);
    if (idx >= 0) this.personas[idx] = record;
    else this.personas.push(record);
    if (input.activate) {
      this.activePersonaId = record.id;
      this.currentConfig.acp.persona = record.prompt;
    }
    await this.persistPanelState();
    return record;
  }

  async activatePersona(id: string): Promise<PersonaPreset | null> {
    await this.ensurePanelStateLoaded();
    const found = this.personas.find((p) => p.id === id);
    if (!found) return null;
    this.activePersonaId = found.id;
    this.currentConfig.acp.persona = found.prompt;
    await this.persistPanelState();
    return found;
  }

  async deletePersona(id: string): Promise<boolean> {
    await this.ensurePanelStateLoaded();
    if (this.personas.length <= 1) return false;
    const before = this.personas.length;
    this.personas = this.personas.filter((p) => p.id !== id);
    if (this.personas.length === before) return false;
    if (this.activePersonaId === id) {
      this.activePersonaId = this.personas[0]?.id ?? null;
      if (this.personas[0]) {
        this.currentConfig.acp.persona = this.personas[0].prompt;
      }
    }
    await this.persistPanelState();
    return true;
  }
}
