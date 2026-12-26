import { describe, expect, it } from 'vitest';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { EventEmitter } from 'node:events';
import type { Bot } from 'mineflayer';
import { Vec3 } from 'vec3';
import { BotController } from '../src/bot/bot-controller.js';
import { resolveBlockAliases } from '../src/bot/skills.js';
import { TaskManager } from '../src/bot/task-manager.js';
import { loadConfig } from '../src/config.js';
import { BotDaemonServer } from '../src/daemon/server.js';
import { BotDaemonClient } from '../src/daemon/client.js';

function createRichMockBot(): Bot & { sentChats: string[]; sentWhispers: Array<[string, string]> } {
  const emitter = new EventEmitter();
  const sentChats: string[] = [];
  const sentWhispers: Array<[string, string]> = [];

  const mock = Object.assign(emitter, {
    username: 'GeminiPlayer',
    version: '1.21.1',
    health: 18,
    food: 16,
    foodSaturation: 4,
    oxygenLevel: 20,
    isSleeping: false,
    isRaining: false,
    time: { timeOfDay: 6000 },
    experience: { level: 5 },
    game: { gameMode: 'survival', dimension: 'overworld' },
    entity: {
      id: 1,
      position: new Vec3(100, 65, -40),
      yaw: 1.5,
      pitch: 0,
      onGround: true,
      height: 1.8,
    },
    entities: {
      2: {
        id: 2,
        type: 'player',
        username: 'Alex',
        name: 'player',
        position: new Vec3(104, 65, -40),
        height: 1.8,
      },
      3: {
        id: 3,
        type: 'mob',
        name: 'zombie',
        displayName: 'Zombie',
        position: new Vec3(112, 65, -40),
        height: 1.9,
      },
    },
    players: {
      Alex: {
        username: 'Alex',
        entity: {
          id: 2,
          type: 'player',
          username: 'Alex',
          position: new Vec3(104, 65, -40),
          height: 1.8,
        },
      },
    },
    heldItem: { name: 'iron_pickaxe', displayName: 'Iron Pickaxe', count: 1, slot: 36 },
    inventory: {
      slots: [],
      items: () => [
        { name: 'oak_log', displayName: 'Oak Log', count: 12, slot: 9, type: 17 },
        { name: 'cooked_beef', displayName: 'Steak', count: 8, slot: 10, type: 364 },
      ],
      emptySlotCount: () => 34,
    },
    getEquipmentDestSlot: () => 5,
    findBlocks: () => [],
    blockAt: () => null,
    nearestEntity: () => null,
    chat: (msg: string) => sentChats.push(msg),
    whisper: (u: string, m: string) => sentWhispers.push([u, m]),
    clearControlStates: () => {},
    quit: () => {},
    sentChats,
    sentWhispers,
  });

  return mock as unknown as Bot & { sentChats: string[]; sentWhispers: Array<[string, string]> };
}

describe('BotController, Skills, TaskManager & Daemon HTTP IPC', () => {
  it('resolves common block aliases cleanly', () => {
    expect(resolveBlockAliases('log')).toContain('oak_log');
    expect(resolveBlockAliases('iron_ore')).toEqual(['iron_ore', 'deepslate_iron_ore']);
    expect(resolveBlockAliases('minecraft:diamond_ore')).toEqual([
      'diamond_ore',
      'deepslate_diamond_ore',
    ]);
  });

  it('interrupts prior exclusive task cleanly when a new task starts', async () => {
    const tm = new TaskManager();
    let abortedFirst = false;

    const first = tm.runExclusive('task_1', async (signal) => {
      await new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => {
          abortedFirst = true;
          resolve();
        });
      });
      return { ok: true, message: 'done' };
    });

    const second = await tm.runExclusive('task_2', async () => {
      return { ok: true, message: 'task 2 finished' };
    });

    await first;
    expect(abortedFirst).toBe(true);
    expect(second.ok).toBe(true);
    expect(tm.getActiveTask()).toBeNull();
  });

  it('enforces auth, strict_survival guardrails, waypoints, modes, and chat via BotDaemonServer', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-daemon-test-'));
    const mockBot = createRichMockBot();
    const config = loadConfig({
      profile: 'strict_survival',
      daemonPort: 0,
      daemonToken: 'test-secret-token-123',
      memoryPath: path.join(tmpDir, 'memory.json'),
    });

    const controller = new BotController({
      config,
      botFactory: () => mockBot,
    });
    const daemon = new BotDaemonServer({
      host: '127.0.0.1',
      port: 0,
      token: config.daemon.token,
      controller,
    });

    try {
      await controller.connect();
      mockBot.emit('spawn');
      const { url } = await daemon.start();

      // Unauthorized client should receive 401
      const badClient = new BotDaemonClient({ baseUrl: url, token: 'wrong-token' });
      await expect(badClient.health()).rejects.toThrow(/401/);

      // Authorized client
      const client = new BotDaemonClient({ baseUrl: url, token: config.daemon.token });
      const health = await client.health();
      expect(health.connected).toBe(true);
      expect(health.username).toBe('GeminiPlayer');

      const tools = await client.listTools();
      expect(tools.length).toBeGreaterThanOrEqual(40);

      // Chat chunking & state snapshot
      const chatRes = await client.callTool('mc_chat', { message: '大家好，我是 Gemini！' });
      expect(chatRes.ok).toBe(true);
      expect(mockBot.sentChats).toContain('大家好，我是 Gemini！');

      // strict_survival blocks cheat slash commands
      const cheatRes = await client.callTool('mc_run_command', { command: '/gamemode creative' });
      expect(cheatRes.ok).toBe(false);
      expect(cheatRes.errorCode).toBe('PROFILE_RESTRICTED');

      // Social slash command is still allowed
      const listRes = await client.callTool('mc_run_command', { command: '/list' });
      expect(listRes.ok).toBe(true);

      // Persistent waypoints & notes
      const wpSave = await client.callTool('mc_save_waypoint', { name: 'base', note: 'Main house' });
      expect(wpSave.ok).toBe(true);
      const wpList = await client.callTool('mc_list_waypoints', {});
      expect(wpList.ok).toBe(true);
      expect((wpList.data as { waypoints: Array<{ name: string }> }).waypoints[0].name).toBe('base');

      // Autonomous mode toggle
      const modeRes = await client.callTool('mc_set_mode', {
        mode: 'follow',
        enabled: true,
        targetPlayer: 'Alex',
      });
      expect(modeRes.ok).toBe(true);

      const state = await client.getState();
      expect(state.nearbyPlayers.map((p) => p.name)).toContain('Alex');
      expect(state.nearbyHostiles.map((h) => h.name)).toContain('zombie');
      expect(state.modes.followTarget).toBe('Alex');
    } finally {
      await controller.disconnect();
      await daemon.stop();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
