import { describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Bot } from 'mineflayer';
import minecraftData from 'minecraft-data';
import { Vec3 } from 'vec3';
import { AcpClient } from '../src/acp/client.js';
import { AcpMinecraftBridge } from '../src/acp/bridge.js';
import { BotController } from '../src/bot/bot-controller.js';
import { BotMemory } from '../src/bot/memory.js';
import { BotSkills } from '../src/bot/skills.js';
import { TaskManager } from '../src/bot/task-manager.js';
import { ModBridgeController } from '../src/bridge/mod-bridge-controller.js';
import { WsPeer } from '../src/bridge/ws-server.js';
import { loadConfig, splitArgs } from '../src/config.js';
import { CONTROL_PANEL_HTML } from '../src/daemon/panel-html.js';

function createTestBot(overrides: Record<string, unknown> = {}): Bot & {
  sentChats: string[];
  pathfinder: {
    setMovements: ReturnType<typeof vi.fn>;
    goto: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
  };
} {
  const emitter = new EventEmitter();
  const sentChats: string[] = [];
  const pathfinder = {
    setMovements: vi.fn(),
    goto: vi.fn(async () => undefined),
    stop: vi.fn(),
  };
  const mock = Object.assign(emitter, {
    username: 'GeminiPlayer',
    version: '1.21.1',
    registry: minecraftData('1.21.1'),
    health: 20,
    food: 20,
    foodSaturation: 5,
    oxygenLevel: 20,
    isSleeping: false,
    isRaining: false,
    time: { timeOfDay: 4000, day: 1 },
    experience: { level: 3 },
    game: { gameMode: 'survival', dimension: 'overworld' },
    entity: {
      id: 1,
      position: new Vec3(10, 64, -5),
      yaw: 0,
      pitch: 0,
      onGround: true,
      height: 1.8,
    },
    entities: {},
    players: {},
    heldItem: null,
    inventory: {
      slots: [],
      items: () => [],
      emptySlotCount: () => 36,
    },
    getEquipmentDestSlot: () => 5,
    findBlocks: () => [],
    blockAt: () => null,
    nearestEntity: () => null,
    lookAt: async () => {},
    look: async () => {},
    chat: (msg: string) => sentChats.push(msg),
    whisper: () => {},
    clearControlStates: () => {},
    quit: () => {},
    pathfinder,
    sentChats,
    ...overrides,
  });
  return mock as unknown as Bot & {
    sentChats: string[];
    pathfinder: typeof pathfinder;
  };
}

function createSkills(bot: Bot, memory: BotMemory): BotSkills {
  return new BotSkills({
    getBot: () => bot,
    isConnected: () => true,
    profile: 'strict_survival',
    taskManager: new TaskManager(),
    memory,
    modes: {
      self_defense: true,
      auto_eat: true,
      auto_armor: true,
      cowardice: false,
      followTarget: null,
      guardPosition: null,
      guardRadius: 10,
    },
  });
}

describe('Regression: ModBridge ACP notification', () => {
  it('prompts the ACP agent when the companion mod connects after startup', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-reg-modacp-'));
    const logFile = path.join(tmpDir, 'prompts.jsonl');
    const mockAgent = path.join(tmpDir, 'mock-agent.cjs');
    await fs.writeFile(
      mockAgent,
      `
const fs = require('node:fs');
const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
const logFile = process.argv[2];
const send = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentInfo: { name: 'mock-late-connect' }, agentCapabilities: {} } });
  } else if (msg.method === 'session/new') {
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'sess_late' } });
  } else if (msg.method === 'session/prompt') {
    fs.appendFileSync(logFile, msg.params.prompt[0].text + '\\n---PROMPT---\\n');
    send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
  }
});
`,
      'utf8'
    );
    const config = loadConfig({
      backend: 'mod_bridge',
      modBridgePort: 0,
      modBridgeToken: 'mod-secret',
      daemonPort: 0,
      daemonToken: 'daemon-secret',
      agentCommand: process.execPath,
      agentArgs: [mockAgent, logFile],
      sessionCwd: tmpDir,
      memoryPath: path.join(tmpDir, 'memory.json'),
    });
    const bridge = new AcpMinecraftBridge({ config, enableRepl: false, logger: () => {} });
    let ws: WebSocket | null = null;
    try {
      await bridge.start();
      const controller = bridge.controller as ModBridgeController;
      ws = new WebSocket(`${controller.wsUrl}?token=${encodeURIComponent(config.modBridge.token)}`);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('mod websocket timeout')), 3000);
        ws!.onerror = () => {
          clearTimeout(timer);
          reject(new Error('mod websocket error'));
        };
        ws!.onopen = () => {
          ws!.send(
            JSON.stringify({
              type: 'hello',
              protocolVersion: 1,
              modLoader: 'fabric',
              mcVersion: '1.21.1',
              username: 'ModPlayer',
              mods: [],
              customActions: [],
            })
          );
        };
        ws!.onmessage = (event) => {
          const message = JSON.parse(String(event.data)) as { type?: string };
          if (message.type === 'welcome') {
            clearTimeout(timer);
            resolve();
          }
        };
      });

      const deadline = Date.now() + 4000;
      let seen = false;
      while (Date.now() < deadline) {
        try {
          const log = await fs.readFile(logFile, 'utf8');
          if (log.includes('[mod_bridge_connected]')) {
            seen = true;
            break;
          }
        } catch {
          // agent has not written the bootstrap prompt yet
        }
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(seen).toBe(true);
    } finally {
      ws?.close();
      await bridge.stop();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Regression: Mineflayer spawn notifications', () => {
  it('does not replay the bootstrap spawn but notifies the agent about a reconnect', () => {
    const fakeController = new EventEmitter() as unknown as {
      isConnected: () => boolean;
    };
    fakeController.isConnected = () => true;
    const bridge = new AcpMinecraftBridge({
      config: loadConfig({ daemonPort: 0, daemonToken: 'test-token' }),
      controller: fakeController as never,
      enableRepl: false,
      logger: () => {},
    });
    const internal = bridge as unknown as {
      initialSpawnWindowOpen: boolean;
      eventQueue: unknown[];
      debounceTimer: NodeJS.Timeout | null;
      acp: { sessionId: string | null };
      onBotEvent: (event: unknown) => void;
    };
    const spawnEvent = {
      id: 'spawn1',
      type: 'spawn',
      timestamp: Date.now(),
      priority: 'normal',
      summary: 'spawned',
      payload: {},
    };
    try {
      internal.initialSpawnWindowOpen = true;
      internal.onBotEvent(spawnEvent);
      expect(internal.eventQueue).toHaveLength(0);

      internal.initialSpawnWindowOpen = false;
      internal.acp.sessionId = 'sess_reconnect';
      internal.onBotEvent(spawnEvent);
      expect(internal.eventQueue).toHaveLength(1);
    } finally {
      if (internal.debounceTimer) clearTimeout(internal.debounceTimer);
    }
  });
});

describe('Regression: pathfinding timeout lifecycle', () => {
  it('clears the timeout after a successful goto so it cannot stop a later task', async () => {
    vi.useFakeTimers();
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-reg-path-'));
    try {
      const memory = new BotMemory(path.join(tmpDir, 'memory.json'));
      const bot = createTestBot();
      const skills = createSkills(bot, memory);

      const result = await skills.goToPosition(1, 64, 1, 1);
      expect(result.ok).toBe(true);
      expect(bot.pathfinder.stop).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(60_000);
      expect(bot.pathfinder.stop).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Regression: auth prompt provenance', () => {
  it('ignores player chat that imitates login prompts or success messages', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-reg-auth-'));
    const bot = createTestBot();
    const config = loadConfig({
      autoLoginPassword: 'SecretPass123',
      autoLoginDelayMs: 60_000,
      memoryPath: path.join(tmpDir, 'memory.json'),
    });
    const controller = new BotController({ config, botFactory: () => bot });
    try {
      await controller.connect();
      bot.emit('spawn');

      // A malicious player can write these lines in public chat on a server
      // where mineflayer emits `messagestr` for player chat as well.
      bot.emit('messagestr', '登录成功，欢迎回来！', 'chat', null, 'Mallory');
      bot.emit('messagestr', '请登录: /login <password>', 'chat', null, 'Mallory');
      expect(bot.sentChats).toEqual([]);

      // A genuine system prompt must still trigger auto-login.
      bot.emit('messagestr', '请登录: /login <password>', 'system', null);
      expect(bot.sentChats).toEqual(['/login SecretPass123']);
    } finally {
      await controller.disconnect();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Regression: autonomous auto_armor mode', () => {
  it('equips best armor only while auto_armor is enabled and no task is active', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-reg-armor-'));
    const equipAll = vi.fn(async () => {});
    const bot = createTestBot({ armorManager: { equipAll } });
    const config = loadConfig({ memoryPath: path.join(tmpDir, 'memory.json') });
    const controller = new BotController({ config, botFactory: () => bot });
    const internal = controller as unknown as { runReflexTick: () => Promise<void> };
    try {
      await controller.connect();
      bot.emit('spawn');

      await internal.runReflexTick();
      expect(equipAll).toHaveBeenCalledTimes(1);

      controller.modes.auto_armor = false;
      await internal.runReflexTick();
      expect(equipAll).toHaveBeenCalledTimes(1);
    } finally {
      await controller.disconnect();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Regression: CLI argument parsing', () => {
  it('keeps quoted ACP agent arguments as one argv token', () => {
    expect(splitArgs('--acp --config "/tmp/my config.json"')).toEqual([
      '--acp',
      '--config',
      '/tmp/my config.json',
    ]);
  });
});

describe('Regression: ACP process error handling', () => {
  it('rejects start() without throwing an unhandled EventEmitter error when the agent is missing', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-reg-acp-'));
    const client = new AcpClient({
      command: path.join(tmpDir, 'missing-acp-agent'),
      args: [],
      cwd: tmpDir,
      promptTimeoutMs: 1000,
    });
    try {
      await expect(client.start([])).rejects.toThrow(/spawn|ENOENT/i);
    } finally {
      await client.stop();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('does not treat unrelated MCP tools as Minecraft tools', () => {
    const client = new AcpClient({
      command: process.execPath,
      args: ['-e', ''],
      cwd: process.cwd(),
    });
    const options = [
      { optionId: 'allow_always', kind: 'allow_always' },
      { optionId: 'reject_once', kind: 'reject_once' },
    ];
    const unrelated = (
      client as unknown as {
        evaluatePermission: (params: unknown) => {
          outcome: { outcome: string; optionId?: string };
        };
      }
    ).evaluatePermission({
      sessionId: 's',
      toolCall: { toolCallId: 't1', title: 'github:search_issues', kind: 'mcp' },
      options,
    });
    expect(unrelated.outcome).toEqual({ outcome: 'selected', optionId: 'reject_once' });

    const minecraft = (
      client as unknown as {
        evaluatePermission: (params: unknown) => {
          outcome: { outcome: string; optionId?: string };
        };
      }
    ).evaluatePermission({
      sessionId: 's',
      toolCall: { toolCallId: 't2', title: 'minecraft:mc_chat', kind: 'mcp' },
      options,
    });
    expect(minecraft.outcome).toEqual({ outcome: 'selected', optionId: 'allow_always' });
  });
});

describe('Regression: WebSocket peer errors', () => {
  it('does not emit an unhandled error event when an authenticated client socket fails', () => {
    class FakeSocket extends EventEmitter {
      destroyed = false;
      writable = true;
      write(): boolean {
        return true;
      }
      end(): void {
        this.destroyed = true;
        this.emit('close');
      }
    }
    const socket = new FakeSocket();
    const peer = new WsPeer('peer-1', socket as unknown as never);
    expect(() => socket.emit('error', new Error('ECONNRESET'))).not.toThrow();
    expect(peer.isOpen()).toBe(false);
  });
});

describe('Regression: ModBridge event provenance and waypoint dimensions', () => {
  it('drops echoed chat from the bot itself and chat with no sender', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-reg-modchat-'));
    const config = loadConfig({
      backend: 'mod_bridge',
      modBridgePort: 0,
      memoryPath: path.join(tmpDir, 'memory.json'),
    });
    const controller = new ModBridgeController(config);
    const events: Array<{ type: string; summary: string }> = [];
    controller.on('bot_event', (ev) => events.push({ type: ev.type, summary: ev.summary }));
    const fakePeer = { sendJson: vi.fn() };
    try {
      (controller as unknown as {
        handleModMessage: (peer: unknown, msg: unknown) => void;
      }).handleModMessage(fakePeer, {
        type: 'hello',
        modLoader: 'fabric',
        mcVersion: '1.21.1',
        username: 'GeminiPlayer',
      });
      events.length = 0;

      const deliver = (payload: Record<string, unknown>) =>
        (controller as unknown as {
          handleModMessage: (peer: unknown, msg: unknown) => void;
        }).handleModMessage(fakePeer, {
          type: 'event',
          eventType: 'chat',
          summary: 'chat',
          payload,
        });

      deliver({ sender: 'GeminiPlayer', message: 'echo from self' });
      deliver({ sender: '', message: 'missing sender' });
      expect(events.filter((e) => e.type === 'chat')).toHaveLength(0);

      deliver({ sender: 'Alex', message: 'hello' });
      expect(events.filter((e) => e.type === 'chat')).toHaveLength(1);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('calculates furnace fuel from each fuel item burn capacity', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-reg-smelt-'));
    try {
      const memory = new BotMemory(path.join(tmpDir, 'memory.json'));
      const putFuel = vi.fn(async () => {});
      const furnaceBlock = { name: 'furnace', position: new Vec3(10, 64, -5) };
      const furnace = {
        putFuel,
        putInput: vi.fn(async () => {}),
        outputItem: () => ({ name: 'iron_ingot', count: 16 }),
        takeOutput: vi.fn(async () => {}),
        close: vi.fn(),
      };
      const bot = createTestBot({
        findBlock: () => furnaceBlock,
        openFurnace: async () => furnace,
        inventory: {
          slots: [],
          items: () => [
            { name: 'raw_iron', displayName: 'Raw Iron', count: 16, slot: 0, type: 1 },
            { name: 'coal', displayName: 'Coal', count: 10, slot: 1, type: 2 },
          ],
          emptySlotCount: () => 34,
        },
      });
      const skills = createSkills(bot, memory);
      const result = await skills.smeltItem('raw_iron', 16);
      expect(result.ok).toBe(true);
      // Coal smelts 8 items each: 16 items need only 2 coal (not 4).
      expect(putFuel).toHaveBeenCalledWith(2, null, 2);
      expect(furnace.putInput).toHaveBeenCalledWith(1, null, 16);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('enforces the v1 hello handshake before accepting mod state/events', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-reg-handshake-'));
    const config = loadConfig({
      backend: 'mod_bridge',
      modBridgePort: 0,
      memoryPath: path.join(tmpDir, 'memory.json'),
    });
    const controller = new ModBridgeController(config);
    const internal = controller as unknown as {
      latestState: { connected: boolean };
      handleModMessage: (peer: unknown, msg: unknown) => void;
    };
    const events: Array<{ type: string }> = [];
    controller.on('bot_event', (ev) => events.push({ type: ev.type }));
    const peer = { sendJson: vi.fn(), close: vi.fn() };
    try {
      internal.handleModMessage(peer, { type: 'state_update', state: { connected: true } });
      expect(internal.latestState.connected).toBe(false);

      internal.handleModMessage(peer, {
        type: 'hello',
        protocolVersion: 2,
        modLoader: 'fabric',
        mcVersion: '1.21.1',
        username: 'GeminiPlayer',
      });
      expect(peer.close).toHaveBeenCalledWith(1002, expect.any(String));
      expect(events.some((e) => e.type === 'error')).toBe(true);
      expect(internal.latestState.connected).toBe(false);

      internal.handleModMessage(peer, {
        type: 'hello',
        protocolVersion: 1,
        modLoader: 'fabric',
        mcVersion: '1.21.1',
        username: 'GeminiPlayer',
      });
      expect(internal.latestState.connected).toBe(true);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('escapes plan/inventory/chest text before inserting it as HTML', () => {
    const script = CONTROL_PANEL_HTML.match(/<script>([\s\S]*)<\/script>/)?.[1];
    expect(script).toBeTruthy();
    expect(() => new Function(script as string)).not.toThrow();
    expect(CONTROL_PANEL_HTML).toContain('function escapeHtml(value)');
    expect(CONTROL_PANEL_HTML).toContain('escapeHtml(s.activePlan.goal)');
    expect(CONTROL_PANEL_HTML).toContain("escapeHtml(st.text)");
    expect(CONTROL_PANEL_HTML).not.toContain("' + s.activePlan.goal + '");
  });

  it('keeps the shared-chest registry in sync after withdraw/deposit transfers', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-reg-chestsync-'));
    try {
      const memory = new BotMemory(path.join(tmpDir, 'memory.json'));
      await memory.upsertSharedChest({
        x: 10,
        y: 64,
        z: -5,
        dimension: 'overworld',
        category: 'ores',
        manualCategory: true,
        items: { iron_ingot: 5 },
      });
      const chestBlock = { name: 'chest', position: new Vec3(10, 64, -5) };
      const container = {
        containerItems: () => [{ name: 'iron_ingot', count: 5, slot: 0, type: 42 }],
        withdraw: vi.fn(async () => {}),
        deposit: vi.fn(async () => {}),
        close: vi.fn(),
      };
      const bot = createTestBot({
        blockAt: () => chestBlock,
        openContainer: async () => container,
        inventory: {
          slots: [],
          items: () => [{ name: 'iron_ingot', displayName: 'Iron Ingot', count: 2, slot: 0, type: 42 }],
          emptySlotCount: () => 35,
        },
      });
      const skills = createSkills(bot, memory);
      const pos = { x: 10, y: 64, z: -5 };

      const withdrew = await skills.chestTransfer('withdraw', 'iron_ingot', 2, pos);
      expect(withdrew.ok).toBe(true);
      expect(memory.listSharedChests('overworld')[0].items.iron_ingot).toBe(3);

      const deposited = await skills.chestTransfer('deposit', 'iron_ingot', 2, pos);
      expect(deposited.ok).toBe(true);
      expect(memory.listSharedChests('overworld')[0].items.iron_ingot).toBe(5);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('keeps weapons, armor and utility gear out of shared storage', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-reg-store-'));
    try {
      const memory = new BotMemory(path.join(tmpDir, 'memory.json'));
      await memory.upsertSharedChest({
        x: 10,
        y: 64,
        z: -5,
        dimension: 'overworld',
        category: 'misc',
        manualCategory: true,
        items: {},
      });
      const gear = [
        'diamond_pickaxe',
        'netherite_sword',
        'trident',
        'mace',
        'crossbow',
        'elytra',
        'totem_of_undying',
        'flint_and_steel',
        'water_bucket',
        'cooked_beef',
      ];
      const bot = createTestBot({
        inventory: {
          slots: [],
          items: () => [
            { name: 'oak_log', displayName: 'Oak Log', count: 3, slot: 0 },
            ...gear.map((name, idx) => ({
              name,
              displayName: name,
              count: 1,
              slot: idx + 1,
            })),
          ],
          emptySlotCount: () => 10,
        },
      });
      const skills = createSkills(bot, memory);
      const deposited: string[] = [];
      (skills as unknown as {
        chestTransfer: (
          action: string,
          itemName: string,
          count: number,
          pos: unknown
        ) => Promise<{ ok: boolean; message: string }>;
      }).chestTransfer = async (_action, itemName) => {
        deposited.push(itemName);
        return { ok: true, message: 'ok' };
      };

      const result = await skills.storeToSharedChests(24);
      expect(result.ok).toBe(true);
      expect(deposited).toEqual(['oak_log']);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('refuses to navigate to a waypoint from another dimension', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-reg-dim-'));
    try {
      // Mineflayer backend
      const memory = new BotMemory(path.join(tmpDir, 'memory.json'));
      await memory.setWaypoint({
        name: 'nether_base',
        x: 1,
        y: 64,
        z: 2,
        dimension: 'the_nether',
        savedAt: Date.now(),
      });
      const bot = createTestBot();
      const skills = createSkills(bot, memory);
      const skillResult = await skills.goToWaypoint('nether_base');
      expect(skillResult.ok).toBe(false);
      expect(skillResult.errorCode).toBe('DIMENSION_MISMATCH');
      expect(bot.pathfinder.goto).not.toHaveBeenCalled();

      // Mod bridge backend
      const config = loadConfig({
        backend: 'mod_bridge',
        modBridgePort: 0,
        memoryPath: path.join(tmpDir, 'mod-memory.json'),
      });
      const controller = new ModBridgeController(config);
      await controller.memory.setWaypoint({
        name: 'nether_base',
        x: 1,
        y: 64,
        z: 2,
        dimension: 'the_nether',
        savedAt: Date.now(),
      });
      const modResult = await controller.executeTool('mc_go_to_waypoint', {
        name: 'nether_base',
      });
      expect(modResult.ok).toBe(false);
      expect(modResult.errorCode).toBe('DIMENSION_MISMATCH');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
