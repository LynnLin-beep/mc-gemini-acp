import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { EventEmitter } from 'node:events';
import mineflayer, { type Bot } from 'mineflayer';
import pathfinderPkg from 'mineflayer-pathfinder';
import { plugin as pvpPlugin } from 'mineflayer-pvp';
import { plugin as collectBlockPlugin } from 'mineflayer-collectblock';
import { loader as autoEatPlugin } from 'mineflayer-auto-eat';
import armorManagerPlugin from 'mineflayer-armor-manager';
import { plugin as toolPlugin } from 'mineflayer-tool';
import type { AppConfig } from '../config.js';
import type {
  ActionResult,
  BotEvent,
  BotEventType,
  BotModesState,
  BotSnapshot,
  IBotBackend,
} from '../types.js';
import { BotMemory } from './memory.js';
import { buildBotSnapshot, HOSTILE_MOBS, roundPos } from './perception.js';
import { extractMcChatText } from '../daemon/server-probe.js';
import { BotSkills } from './skills.js';
import { TaskManager } from './task-manager.js';
import { dispatchTool } from './tool-registry.js';
import { attachBodyLanguage, type BodyLanguageHandle } from './body-language.js';
import { attachEventChatter, type EventChatterHandle } from './event-chatter.js';
import { matchesPlayerName, resolveOnlinePlayerName } from './geyser-compat.js';

const { pathfinder: pathfinderPlugin, goals } = pathfinderPkg;

export interface MsaCodeData {
  user_code: string;
  device_code?: string;
  verification_uri: string;
  expires_in?: number;
  interval?: number;
  message?: string;
}

export interface BotControllerOptions {
  config: AppConfig;
  botFactory?: () => Bot;
  onMsaCode?: (data: MsaCodeData) => void;
}

const LOGIN_PROMPT_PATTERNS = [
  /\/login\b/i,
  /\/l\s+</i,
  /please\s+log\s*in/i,
  /use\s+\/login/i,
  /请输入密码/,
  /请登录/,
  /输入\s*\/login/i,
  /登录以继续/,
];

const REGISTER_PROMPT_PATTERNS = [
  /\/register\b/i,
  /\/reg\s+</i,
  /please\s+register/i,
  /请先注册/,
  /请注册/,
  /注册账号/,
];

const LOGIN_SUCCESS_PATTERNS = [
  /successfully\s+logged\s+in/i,
  /logged\s+in\s+successfully/i,
  /successfully\s+registered/i,
  /登录成功/,
  /注册成功/,
  /欢迎回来/,
];

export function redactCommandSecrets(command: string, secret?: string): string {
  if (!secret) return command;
  return command.split(secret).join('***');
}

export class BotController extends EventEmitter implements IBotBackend {
  public readonly backendType = 'mineflayer' as const;

  private bot: Bot | null = null;
  private connected = false;
  private shuttingDown = false;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reflexTimer: NodeJS.Timeout | null = null;
  private reflexRunning = false;
  private autoLoginTimer: NodeJS.Timeout | null = null;
  private bodyLanguage: BodyLanguageHandle | null = null;
  private eventChatter: EventChatterHandle | null = null;
  private lastHealth = 20;
  private lastEventTimestamps = new Map<string, number>();

  // Per-connection AuthMe / LoginSecurity auto-login state
  private serverAuthenticated = false;
  private autoLoginAttempts = 0;
  private autoRegisterAttempted = false;
  private lastAutoLoginSentAt = 0;

  public readonly memory: BotMemory;
  public readonly taskManager: TaskManager;
  public readonly modes: BotModesState;
  public readonly skills: BotSkills;

  constructor(private readonly options: BotControllerOptions) {
    super();
    this.memory = new BotMemory(options.config.memoryPath);
    this.taskManager = new TaskManager();
    this.modes = {
      self_defense: true,
      auto_eat: true,
      auto_armor: true,
      cowardice: false,
      followTarget: null,
      guardPosition: null,
      guardRadius: 10,
    };

    this.skills = new BotSkills({
      getBot: () => this.bot,
      isConnected: () => this.connected,
      profile: options.config.mc.profile,
      geyserPrefix: options.config.mc.geyserPrefix,
      replantSaplings: options.config.mc.replantSaplings,
      taskManager: this.taskManager,
      memory: this.memory,
      modes: this.modes,
    });

    this.taskManager.setCompletionListener((snapshot, result) => {
      if (snapshot.status === 'completed') {
        this.emitBotEvent(
          'task_completed',
          'normal',
          `任务完成: ${snapshot.name} -> ${result.message}`,
          { task: snapshot, result }
        );
      } else if (snapshot.status === 'failed') {
        this.emitBotEvent(
          'task_failed',
          'normal',
          `任务失败: ${snapshot.name} -> ${result.message}`,
          { task: snapshot, result }
        );
      }
    });
  }

  get config(): AppConfig {
    return this.options.config;
  }

  isConnected(): boolean {
    return this.connected;
  }

  getBot(): Bot | null {
    return this.bot;
  }

  getSnapshot(): BotSnapshot {
    return buildBotSnapshot({
      bot: this.bot,
      connected: this.connected,
      username: this.options.config.mc.username,
      profile: this.options.config.mc.profile,
      activeTask: this.taskManager.getActiveTask(),
      modes: this.modes,
      memory: this.memory,
    });
  }

  async executeTool(name: string, args: Record<string, unknown>): Promise<ActionResult> {
    return dispatchTool(this, name, args);
  }

  async stopAll(): Promise<ActionResult> {
    return this.skills.stopAll();
  }

  async sendChat(message: string): Promise<ActionResult> {
    return this.skills.chat(message);
  }

  async connect(): Promise<void> {
    this.shuttingDown = false;
    await this.memory.load();
    if (this.options.config.mc.profilesFolder) {
      await fs.mkdir(this.options.config.mc.profilesFolder, { recursive: true });
    }
    this.spawnBot();
  }

  async disconnect(): Promise<void> {
    this.shuttingDown = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.reflexTimer) {
      clearInterval(this.reflexTimer);
      this.reflexTimer = null;
    }
    if (this.autoLoginTimer) {
      clearTimeout(this.autoLoginTimer);
      this.autoLoginTimer = null;
    }
    this.bodyLanguage?.stop();
    this.bodyLanguage = null;
    this.eventChatter?.stop();
    this.eventChatter = null;
    await this.skills.stopAll();
    if (this.bot) {
      try {
        this.bot.quit('Shutting down mc-gemini-acp');
      } catch {
        // ignore
      }
      this.bot = null;
    }
    this.connected = false;
    await this.memory.flush();
  }

  private handleMsaCode(data: MsaCodeData): void {
    const cachePath = this.options.config.mc.profilesFolder ?? 'default cache';
    const banner = [
      '',
      '================= [Microsoft 正版账号登录验证] =================',
      `1. 请在任意浏览器（电脑或手机）打开: ${data.verification_uri}`,
      `2. 输入验证码: ${data.user_code}`,
      `3. 验证完成后 Token 将自动缓存至: ${cachePath}`,
      '===============================================================',
      '',
    ].join('\n');
    console.error(banner);
    this.options.onMsaCode?.(data);
    this.emitBotEvent(
      'auth_required',
      'high',
      `需要微软账号登录验证：请访问 ${data.verification_uri} 并输入代码 ${data.user_code}`,
      {
        verificationUri: data.verification_uri,
        userCode: data.user_code,
        profilesFolder: cachePath,
      }
    );
  }

  private spawnBot(): void {
    const mc = this.options.config.mc;
    this.serverAuthenticated = false;
    this.autoLoginAttempts = 0;
    this.autoRegisterAttempted = false;
    this.lastAutoLoginSentAt = 0;

    const bot = this.options.botFactory
      ? this.options.botFactory()
      : mineflayer.createBot({
          host: mc.host,
          port: mc.port,
          username: mc.username,
          version: mc.version,
          auth: mc.auth,
          profilesFolder: mc.profilesFolder,
          onMsaCode: (data: MsaCodeData) => this.handleMsaCode(data),
          hideErrors: false,
        } as Parameters<typeof mineflayer.createBot>[0]);

    this.bot = bot;

    if (typeof bot.loadPlugin === 'function' && !this.options.botFactory) {
      const plugins = [
        pathfinderPlugin,
        pvpPlugin,
        collectBlockPlugin,
        autoEatPlugin,
        armorManagerPlugin as unknown as Parameters<Bot['loadPlugin']>[0],
        toolPlugin,
      ];
      for (const plugin of plugins) {
        if (typeof plugin === 'function') {
          try {
            bot.loadPlugin(plugin);
          } catch (err) {
            this.emitBotEvent('error', 'low', `Plugin load warning: ${String(err)}`, {
              error: String(err),
            });
          }
        }
      }
    }

    this.wireBotEvents(bot);
  }

  private wireBotEvents(bot: Bot): void {
    bot.on('spawn', () => {
      this.connected = true;
      this.lastHealth = bot.health ?? 20;
      this.configureAutoEat(bot);
      this.startReflexLoop();
      this.scheduleProactiveAutoLogin(bot);

      this.bodyLanguage?.stop();
      this.bodyLanguage = attachBodyLanguage(bot, {
        isEnabled: () => this.options.config.mc.bodyLanguage,
        isBusy: () => Boolean(this.taskManager.getActiveTask()),
        owners: this.options.config.mc.owners,
        geyserPrefix: this.options.config.mc.geyserPrefix,
      });

      this.eventChatter?.stop();
      this.eventChatter = attachEventChatter(bot, {
        isEnabled: () => this.options.config.mc.eventChatter,
        getScale: () => this.options.config.mc.eventChatterScale,
        say: (msg) => {
          void this.skills.chat(msg);
        },
      });

      this.emitBotEvent(
        'spawn',
        'normal',
        `已进入 Minecraft 服务器 (${this.options.config.mc.host}:${this.options.config.mc.port})，坐标 ${JSON.stringify(roundPos(bot.entity.position))}`,
        { position: roundPos(bot.entity.position), version: bot.version }
      );
    });

    // Listen to raw server system messages for AuthMe / LoginSecurity / nLogin prompts.
    // Mineflayer also emits `messagestr` for player chat (position === 'chat'); chat must
    // never be able to trigger /login (password leak) or spoof a login success message.
    bot.on('messagestr', (message: string, messagePosition?: string) => {
      if (messagePosition === 'chat') return;
      this.handleServerAuthMessage(bot, message);
    });

    bot.on('chat', (username: string, message: string) => {
      if (!username || username === bot.username) return;
      this.memory.recordChat({
        timestamp: Date.now(),
        sender: username,
        message,
        whisper: false,
      });
      if (!this.isAuthorizedSpeaker(username)) return;
      this.emitBotEvent('chat', 'high', `[公屏聊天] ${username}: ${message}`, {
        sender: username,
        message,
        whisper: false,
      });
    });

    bot.on('whisper', (username: string, message: string) => {
      if (!username || username === bot.username) return;
      this.memory.recordChat({
        timestamp: Date.now(),
        sender: username,
        message,
        whisper: true,
      });
      if (!this.isAuthorizedSpeaker(username)) return;
      this.emitBotEvent('whisper', 'high', `[私聊] ${username}: ${message}`, {
        sender: username,
        message,
        whisper: true,
      });
    });

    bot.on('health', () => {
      const hp = bot.health ?? 20;
      const food = bot.food ?? 20;
      if (hp < this.lastHealth - 0.5) {
        const lost = Number((this.lastHealth - hp).toFixed(1));
        if (this.allowCooldown('hurt', 2500)) {
          const nearestHostile = bot.nearestEntity(
            (e) => e !== bot.entity && HOSTILE_MOBS.has((e.name ?? '').toLowerCase())
          );
          this.emitBotEvent(
            'hurt',
            hp <= 8 ? 'urgent' : 'high',
            `受到 ${lost} 点伤害！当前生命 ${hp.toFixed(1)}/20${nearestHostile ? `，附近敌对生物: ${nearestHostile.name}` : ''}`,
            {
              damage: lost,
              health: hp,
              food,
              nearestHostile: nearestHostile?.name ?? null,
            }
          );
        }
      }
      if (hp > 0 && hp <= 6 && this.allowCooldown('low_health', 10_000)) {
        this.emitBotEvent('low_health', 'urgent', `生命值危急 (${hp.toFixed(1)}/20)！`, {
          health: hp,
        });
      }
      if (food <= 6 && this.allowCooldown('low_food', 15_000)) {
        this.emitBotEvent('low_food', 'normal', `饥饿值偏低 (${food}/20)！`, { food });
      }
      this.lastHealth = hp;
    });

    bot.on('death', () => {
      this.taskManager.cancelActive('Bot died');
      this.emitBotEvent('death', 'urgent', '你阵亡了！等待重生并评估是否需要捡回装备。', {
        position: bot.entity?.position ? roundPos(bot.entity.position) : null,
      });
    });

    bot.on('playerJoined', (player) => {
      if (!player?.username || player.username === bot.username) return;
      if (this.connected) {
        this.emitBotEvent('player_joined', 'low', `玩家 ${player.username} 加入了服务器。`, {
          username: player.username,
        });
      }
    });

    bot.on('playerLeft', (player) => {
      if (!player?.username || player.username === bot.username) return;
      if (this.connected) {
        this.emitBotEvent('player_left', 'low', `玩家 ${player.username} 离开了服务器。`, {
          username: player.username,
        });
      }
    });

    bot.on('kicked', (reason: unknown) => {
      this.connected = false;
      const readable =
        extractMcChatText(reason).trim() ||
        (typeof reason === 'string' ? reason : JSON.stringify(reason));
      this.emitBotEvent('kicked', 'urgent', `被服务器踢出: ${readable}`, {
        reason: readable,
      });
    });

    bot.on('error', (err: Error) => {
      this.emitBotEvent('error', 'high', `连接错误: ${err.message}`, {
        message: err.message,
      });
    });

    bot.on('end', (reason: string) => {
      this.connected = false;
      if (this.reflexTimer) {
        clearInterval(this.reflexTimer);
        this.reflexTimer = null;
      }
      if (this.autoLoginTimer) {
        clearTimeout(this.autoLoginTimer);
        this.autoLoginTimer = null;
      }
      this.bodyLanguage?.stop();
      this.bodyLanguage = null;
      this.eventChatter?.stop();
      this.eventChatter = null;
      this.emitBotEvent('end', 'high', `与服务器断开连接: ${reason || 'unknown'}`, {
        reason: reason || 'unknown',
      });
      if (!this.shuttingDown && !this.options.botFactory) {
        this.scheduleReconnect();
      }
    });
  }

  private scheduleProactiveAutoLogin(bot: Bot): void {
    const autoLogin = this.options.config.mc.autoLogin;
    if (!autoLogin.password || this.serverAuthenticated || this.autoLoginAttempts > 0) return;

    if (this.autoLoginTimer) clearTimeout(this.autoLoginTimer);
    this.autoLoginTimer = setTimeout(() => {
      this.autoLoginTimer = null;
      if (this.connected && !this.serverAuthenticated && this.autoLoginAttempts === 0) {
        this.sendAutoAuthCommand(bot, 'login');
      }
    }, autoLogin.delayMs);
  }

  private handleServerAuthMessage(bot: Bot, message: string): void {
    const autoLogin = this.options.config.mc.autoLogin;
    if (!autoLogin.password || !message) return;

    if (LOGIN_SUCCESS_PATTERNS.some((re) => re.test(message))) {
      this.serverAuthenticated = true;
      if (this.autoLoginTimer) {
        clearTimeout(this.autoLoginTimer);
        this.autoLoginTimer = null;
      }
      this.emitBotEvent('auto_login', 'low', '服务器插件自动登录验证通过。', {
        status: 'authenticated',
      });
      return;
    }

    if (this.serverAuthenticated) return;

    if (
      autoLogin.autoRegister &&
      !this.autoRegisterAttempted &&
      REGISTER_PROMPT_PATTERNS.some((re) => re.test(message))
    ) {
      this.autoRegisterAttempted = true;
      this.sendAutoAuthCommand(bot, 'register');
      return;
    }

    if (LOGIN_PROMPT_PATTERNS.some((re) => re.test(message))) {
      this.sendAutoAuthCommand(bot, 'login');
    }
  }

  private sendAutoAuthCommand(bot: Bot, mode: 'login' | 'register'): void {
    const autoLogin = this.options.config.mc.autoLogin;
    const password = autoLogin.password;
    if (!password) return;

    const now = Date.now();
    if (mode === 'login') {
      if (this.autoLoginAttempts >= 3 || now - this.lastAutoLoginSentAt < 6000) return;
      this.autoLoginAttempts += 1;
    }
    this.lastAutoLoginSentAt = now;

    const template = mode === 'register' ? autoLogin.registerCommand : autoLogin.loginCommand;
    const rawCommand = template.replace(/\{password\}/g, password).trim();
    const command = rawCommand.startsWith('/') ? rawCommand : `/${rawCommand}`;
    const masked = redactCommandSecrets(command, password);

    bot.chat(command);
    this.emitBotEvent(
      'auto_login',
      'low',
      `已自动发送服务器${mode === 'register' ? '注册' : '登录'}指令 (${masked})`,
      { mode, command: masked }
    );
  }

  private configureAutoEat(bot: Bot): void {
    const autoEat = (bot as unknown as {
      autoEat?: { setOpts?: (opts: Record<string, unknown>) => void; enableAuto?: () => void };
    }).autoEat;
    if (autoEat?.setOpts) {
      try {
        autoEat.setOpts({
          priority: 'foodPoints',
          minHunger: 16,
          minHealth: 14,
          bannedFood: ['rotten_flesh', 'spider_eye', 'poisonous_potato', 'pufferfish', 'chorus_fruit'],
        });
      } catch {
        // ignore if plugin version uses different options
      }
    }
  }

  private startReflexLoop(): void {
    if (this.reflexTimer) clearInterval(this.reflexTimer);
    this.reflexTimer = setInterval(() => {
      void this.runReflexTick();
    }, 1500);
  }

  private async runReflexTick(): Promise<void> {
    if (this.reflexRunning) return;
    const bot = this.bot;
    if (!bot || !this.connected || !bot.entity?.position) return;
    this.reflexRunning = true;

    try {
      if (this.modes.auto_eat && !this.taskManager.getActiveTask()) {
        if ((bot.food ?? 20) <= 15 || ((bot.health ?? 20) <= 14 && (bot.food ?? 20) < 20)) {
          await this.skills.eatFood().catch(() => undefined);
        }
      }

      if (
        this.modes.auto_armor &&
        !this.taskManager.getActiveTask() &&
        this.allowCooldown('auto_armor', 5000)
      ) {
        const armorManager = (
          bot as unknown as { armorManager?: { equipAll?: () => Promise<void> } }
        ).armorManager;
        if (armorManager?.equipAll) {
          await armorManager.equipAll().catch(() => undefined);
        }
      }

      if (this.modes.self_defense || this.modes.cowardice) {
        const hostile = bot.nearestEntity(
          (e) =>
            e !== bot.entity &&
            HOSTILE_MOBS.has((e.name ?? '').toLowerCase()) &&
            bot.entity.position.distanceTo(e.position) <= 5.5
        );
        if (hostile) {
          if (this.allowCooldown('hostile_near', 8000)) {
            this.emitBotEvent(
              'hostile_near',
              'high',
              `敌对生物 ${hostile.name} 正在贴近（距离 ${bot.entity.position.distanceTo(hostile.position).toFixed(1)}m）！`,
              {
                mob: hostile.name,
                distance: Number(bot.entity.position.distanceTo(hostile.position).toFixed(1)),
              }
            );
          }
          if (!this.taskManager.getActiveTask()) {
            if (this.modes.cowardice || (bot.health ?? 20) <= 6 || hostile.name === 'creeper') {
              void this.skills.flee(12, hostile.name);
            } else if (this.modes.self_defense) {
              void this.skills.attackEntity(hostile.name ?? 'hostile', 6);
            }
          }
        }
      }

      if (this.modes.followTarget && !this.taskManager.getActiveTask()) {
        const resolvedFollow =
          resolveOnlinePlayerName(
            Object.keys(bot.players ?? {}),
            this.modes.followTarget,
            this.options.config.mc.geyserPrefix
          ) ?? this.modes.followTarget;
        const target = bot.players[resolvedFollow]?.entity;
        if (target && bot.entity.position.distanceTo(target.position) > 4.2) {
          const pf = (bot as unknown as { pathfinder?: { setGoal: (g: unknown) => void } }).pathfinder;
          pf?.setGoal(new goals.GoalFollow(target, 2.5));
        }
      }

      if (this.modes.guardPosition && !this.taskManager.getActiveTask()) {
        const gp = this.modes.guardPosition;
        const hostile = bot.nearestEntity(
          (e) =>
            e !== bot.entity &&
            HOSTILE_MOBS.has((e.name ?? '').toLowerCase()) &&
            Math.hypot(e.position.x - gp.x, e.position.z - gp.z) <= this.modes.guardRadius
        );
        if (hostile) {
          void this.skills.attackEntity(hostile.name ?? 'hostile', 6);
        } else if (Math.hypot(bot.entity.position.x - gp.x, bot.entity.position.z - gp.z) > 4) {
          void this.skills.goToPosition(gp.x, gp.y, gp.z, 2);
        }
      }
    } catch {
      // Never crash reflex loop
    } finally {
      this.reflexRunning = false;
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;
    const delay = this.options.config.mc.reconnectDelayMs;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.shuttingDown) {
        this.spawnBot();
      }
    }, delay);
  }

  private isAuthorizedSpeaker(username: string): boolean {
    const owners = this.options.config.mc.owners;
    if (!owners || owners.length === 0) return true;
    const prefix = this.options.config.mc.geyserPrefix;
    return owners.some((o) => matchesPlayerName(username, o, prefix));
  }

  private allowCooldown(key: string, cooldownMs: number): boolean {
    const now = Date.now();
    const prev = this.lastEventTimestamps.get(key) ?? 0;
    if (now - prev < cooldownMs) return false;
    this.lastEventTimestamps.set(key, now);
    return true;
  }

  public emitBotEvent(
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

  public async executeSafe<T>(fn: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
    try {
      return await fn();
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
        errorCode: 'ACTION_ERROR',
      };
    }
  }
}
