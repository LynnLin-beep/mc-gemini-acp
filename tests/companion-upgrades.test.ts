import { describe, expect, it } from 'vitest';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { EventEmitter } from 'node:events';
import type { Bot } from 'mineflayer';
import { Vec3 } from 'vec3';
import {
  BotMemory,
  classifyItemCategory,
  inferChestCategory,
} from '../src/bot/memory.js';
import { buildRecursiveCraftPlan } from '../src/bot/recursive-craft.js';
import { tryHandleFastCommand } from '../src/bot/fast-commands.js';
import { BotController } from '../src/bot/bot-controller.js';
import { BotDaemonServer } from '../src/daemon/server.js';
import { buildLocalRuleFallback } from '../src/acp/fallback-planner.js';
import { AcpMinecraftBridge } from '../src/acp/bridge.js';
import { loadConfig } from '../src/config.js';

function createUpgradeMockBot(): Bot & { sentChats: string[] } {
  const emitter = new EventEmitter();
  const sentChats: string[] = [];
  const mock = Object.assign(emitter, {
    username: 'GeminiCompanion',
    version: '1.21.1',
    health: 20,
    food: 19,
    foodSaturation: 5,
    oxygenLevel: 20,
    isSleeping: false,
    isRaining: false,
    time: { timeOfDay: 3000, day: 1 },
    experience: { level: 7 },
    game: { gameMode: 'survival', dimension: 'overworld' },
    entity: {
      id: 1,
      position: new Vec3(15, 64, 20),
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
      items: () => [
        { name: 'oak_log', displayName: 'Oak Log', count: 8, slot: 9, type: 17 },
      ],
      emptySlotCount: () => 35,
    },
    getEquipmentDestSlot: () => 5,
    findBlocks: () => [],
    blockAt: () => null,
    nearestEntity: () => null,
    lookAt: async () => {},
    look: async () => {},
    setControlState: () => {},
    clearControlStates: () => {},
    chat: (msg: string) => sentChats.push(msg),
    whisper: () => {},
    quit: () => {},
    sentChats,
  });
  return mock as unknown as Bot & { sentChats: string[] };
}

describe('mc-geminicat-companion Inspired Upgrades', () => {
  it('plans bottom-up recursive crafting from raw logs + shared chests automatically', () => {
    const plan = buildRecursiveCraftPlan({
      mcVersion: '1.21.1',
      targetItemName: 'iron_pickaxe',
      count: 1,
      inventoryCounts: { oak_log: 3 },
      sharedChestCounts: { iron_ingot: 5 },
      hasNearbyTable: false,
      maxDepth: 4,
    });

    expect(plan.ok).toBe(true);
    expect(plan.needsCraftingTable).toBe(true);
    expect(plan.needsPlaceTable).toBe(true);
    expect(plan.withdrawFromChests).toEqual(
      expect.arrayContaining([expect.objectContaining({ itemName: 'iron_ingot', count: 3 })])
    );
    const stepNames = plan.steps.map((s) => s.itemName);
    expect(stepNames).toContain('oak_planks');
    expect(stepNames).toContain('crafting_table');
    expect(stepNames).toContain('stick');
    expect(stepNames[stepNames.length - 1]).toBe('iron_pickaxe');
  });

  it('protects corrupt memory files, classifies shared chests, manages multi-step plans & unreachable TTLs', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-struct-mem-'));

    // 1. Corrupt JSON read-only protection
    const corruptFile = path.join(tmpDir, 'corrupt.json');
    await fs.writeFile(corruptFile, '{ broken json !!!', 'utf8');
    const corruptMem = new BotMemory(corruptFile);
    await corruptMem.load();
    expect(corruptMem.isCorruptProtected()).toBe(true);
    expect(await corruptMem.save()).toBe(false);
    expect(await fs.readFile(corruptFile, 'utf8')).toBe('{ broken json !!!');

    // 2. Clean memory: chest classification, plan advancement, mood, unreachable targets
    const cleanMem = new BotMemory(path.join(tmpDir, 'memory.json'));
    await cleanMem.load();

    expect(classifyItemCategory('raw_iron')).toBe('ores');
    expect(classifyItemCategory('oak_planks')).toBe('wood');
    expect(classifyItemCategory('cooked_beef')).toBe('crops');
    expect(classifyItemCategory('diamond_pickaxe')).toBe('books_gear');
    expect(inferChestCategory({ iron_ingot: 12, coal: 20, oak_log: 2 })).toBe('ores');

    const chest = await cleanMem.upsertSharedChest({
      x: 10,
      y: 64,
      z: -5,
      dimension: 'overworld',
      items: { iron_ingot: 16, gold_ingot: 8 },
    });
    expect(chest.category).toBe('ores');

    const plan = await cleanMem.setPlan('准备下矿', ['砍树', '做铁镐', '下矿挖铁']);
    expect(plan.steps[0].status).toBe('in_progress');
    expect(plan.steps[1].status).toBe('pending');
    const updated = await cleanMem.updatePlanStep(0, 'done');
    expect(updated?.steps[0].status).toBe('done');
    expect(updated?.steps[1].status).toBe('in_progress');

    cleanMem.markUnreachable('diamond_ore', 60_000);
    expect(cleanMem.getActiveUnreachableTargets()[0]).toContain('diamond_ore');

    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('handles 0ms fast commands locally and leaves normal conversation for Gemini', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-fastcmd-'));
    const mockBot = createUpgradeMockBot();
    const config = loadConfig({ memoryPath: path.join(tmpDir, 'memory.json') });
    const controller = new BotController({ config, botFactory: () => mockBot });
    await controller.connect();
    mockBot.emit('spawn');

    try {
      const followRes = await tryHandleFastCommand(controller, 'Steve', '过来');
      expect(followRes.handled).toBe(true);
      expect(followRes.command).toBe('follow');
      expect(controller.getSnapshot().modes.followTarget).toBe('Steve');

      const statusRes = await tryHandleFastCommand(controller, 'Steve', '背包');
      expect(statusRes.handled).toBe(true);
      expect(statusRes.reply).toContain('oak_logx8');

      const stopRes = await tryHandleFastCommand(controller, 'Steve', '停！');
      expect(stopRes.handled).toBe(true);
      expect(controller.getSnapshot().modes.followTarget).toBeNull();

      const chatRes = await tryHandleFastCommand(
        controller,
        'Steve',
        '你觉得咱们基地屋顶用深板岩瓦还是云杉木更好看？'
      );
      expect(chatRes.handled).toBe(false);
    } finally {
      await controller.disconnect();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('serves built-in Web Control Panel & /telemetry and engages fallback chain when ACP fails', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-panel-fb-'));
    const failingAcpScript = path.join(tmpDir, 'failing-acp.cjs');
    await fs.writeFile(
      failingAcpScript,
      `
const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
const send = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentInfo: { name: 'fail-acp' } } });
  } else if (msg.method === 'session/new') {
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'sess_fail' } });
  } else if (msg.method === 'session/prompt') {
    send({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'HTTP 429 quota exhausted' } });
  }
});
`,
      'utf8'
    );

    const mockBot = createUpgradeMockBot();
    const config = loadConfig({
      agentCommand: process.execPath,
      agentArgs: [failingAcpScript],
      sessionCwd: tmpDir,
      daemonPort: 0,
      daemonToken: 'panel-secret-token',
      memoryPath: path.join(tmpDir, 'memory.json'),
    });

    const controller = new BotController({
      config,
      botFactory: () => {
        setTimeout(() => mockBot.emit('spawn'), 20);
        return mockBot;
      },
    });

    const bridge = new AcpMinecraftBridge({
      config,
      controller,
      enableRepl: false,
      logger: () => {},
    });

    try {
      await bridge.start();

      // 1. Web Control Panel HTML at "/"
      const htmlRes = await fetch(`${bridge.daemon.baseUrl}/`);
      expect(htmlRes.status).toBe(200);
      const html = await htmlRes.text();
      expect(html).toContain('mc-gemini-acp 控制面板');

      // 2. /telemetry requires Bearer token
      const unauthTel = await fetch(`${bridge.daemon.baseUrl}/telemetry`);
      expect(unauthTel.status).toBe(401);

      // 3. Player chat triggers failing ACP -> local rule fallback executes seamlessly
      const rulePreview = buildLocalRuleFallback(
        [
          {
            id: 'e1',
            type: 'chat',
            timestamp: Date.now(),
            priority: 'high',
            summary: 'chat',
            payload: { sender: 'Steve', message: '帮我种田收菜吧' },
          },
        ],
        controller.getSnapshot()
      );
      expect(rulePreview.toolCalls[0].name).toBe('mc_farm_crops');

      mockBot.emit('chat', 'Steve', '帮我去砍树吧，家里缺原木');
      await new Promise((r) => setTimeout(r, 900));

      const telRes = await fetch(`${bridge.daemon.baseUrl}/telemetry`, {
        headers: { Authorization: `Bearer ${config.daemon.token}` },
      });
      expect(telRes.status).toBe(200);
      const telJson = (await telRes.json()) as { telemetry: { fallbackTurns: number; lastEngine: string } };
      expect(telJson.telemetry.fallbackTurns).toBeGreaterThanOrEqual(1);
      expect(telJson.telemetry.lastEngine).toBe('local_rules');
      expect(mockBot.sentChats.some((m) => m.includes('砍 8 根木头'))).toBe(true);
    } finally {
      await bridge.stop();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
