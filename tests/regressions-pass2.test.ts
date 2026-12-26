import { describe, expect, it } from 'vitest';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import net from 'node:net';
import { EventEmitter } from 'node:events';
import type { Bot } from 'mineflayer';
import { Vec3 } from 'vec3';
import { AcpClient } from '../src/acp/client.js';
import { AcpMinecraftBridge } from '../src/acp/bridge.js';
import { BotController } from '../src/bot/bot-controller.js';
import { BotMemory } from '../src/bot/memory.js';
import { formatSnapshotCompact } from '../src/bot/perception.js';
import { tryHandleFastCommand } from '../src/bot/fast-commands.js';
import { WsPeer } from '../src/bridge/ws-server.js';
import { loadConfig } from '../src/config.js';
import { BotDaemonServer } from '../src/daemon/server.js';
import { CONTROL_PANEL_HTML } from '../src/daemon/panel-html.js';

function createBaseMockBot(overrides: Record<string, unknown> = {}) {
  const emitter = new EventEmitter();
  const sentChats: string[] = [];
  const sentWhispers: Array<[string, string]> = [];

  const mock = Object.assign(
    emitter,
    {
      username: 'GeminiBot',
      version: '1.21.1',
      health: 20,
      food: 20,
      foodSaturation: 5,
      oxygenLevel: 20,
      isSleeping: false,
      isRaining: false,
      time: { timeOfDay: 2000, day: 1 },
      experience: { level: 1 },
      game: { gameMode: 'survival', dimension: 'overworld' },
      entity: {
        id: 1,
        position: new Vec3(0, 64, 0),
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
      findBlock: () => null,
      blockAt: () => null,
      nearestEntity: () => null,
      lookAt: async () => {},
      look: async () => {},
      setControlState: () => {},
      clearControlStates: () => {},
      chat: (msg: string) => sentChats.push(msg),
      whisper: (u: string, m: string) => sentWhispers.push([u, m]),
      quit: () => {},
      sentChats,
      sentWhispers,
    },
    overrides
  );

  return mock as unknown as Bot & {
    sentChats: string[];
    sentWhispers: Array<[string, string]>;
  };
}

function buildMaskedClientFrame(opcode: number, fin: boolean, payload: Buffer): Buffer {
  const mask = Buffer.from([0x12, 0x34, 0x56, 0x78]);
  const masked = Buffer.from(payload);
  for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i & 3];

  const first = (fin ? 0x80 : 0x00) | (opcode & 0x0f);
  let header: Buffer;
  if (masked.length < 126) {
    header = Buffer.alloc(2);
    header[0] = first;
    header[1] = 0x80 | masked.length;
  } else if (masked.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = first;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(masked.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = first;
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(masked.length), 2);
  }
  return Buffer.concat([header, mask, masked]);
}

describe('Second-Pass Audit Regression Tests', () => {
  it('cleans up daemon and controller if AcpMinecraftBridge.start() fails during ACP spawn', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-start-fail-'));
    const mockBot = createBaseMockBot();
    const config = loadConfig({
      agentCommand: '/nonexistent/path/to/gemini-missing-binary',
      agentArgs: ['--acp'],
      sessionCwd: tmpDir,
      daemonPort: 0,
      memoryPath: path.join(tmpDir, 'memory.json'),
    });

    const controller = new BotController({
      config,
      botFactory: () => {
        setTimeout(() => mockBot.emit('spawn'), 10);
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
      await expect(bridge.start()).rejects.toThrow();
      expect(controller.isConnected()).toBe(false);
      // Daemon server should have been closed cleanly (fetch should fail)
      await expect(fetch(`${bridge.daemon.baseUrl}/`)).rejects.toThrow();
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('replies to whisper fast commands via whisper instead of leaking to public chat', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-whisper-fast-'));
    const mockBot = createBaseMockBot({
      players: {
        '.Steve': { username: '.Steve', entity: null },
      },
    });
    const config = loadConfig({ memoryPath: path.join(tmpDir, 'memory.json') });
    const controller = new BotController({ config, botFactory: () => mockBot });
    await controller.connect();
    mockBot.emit('spawn');

    try {
      const res = await tryHandleFastCommand(controller, '.Steve', '背包', { whisper: true });
      expect(res.handled).toBe(true);
      expect(mockBot.sentChats).toHaveLength(0);
      expect(mockBot.sentWhispers).toHaveLength(1);
      expect(mockBot.sentWhispers[0][0]).toBe('.Steve');
    } finally {
      await controller.disconnect();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('rejects unsolicited WebSocket continuation frames and oversized fragmented messages', async () => {
    const fakeSocket = Object.assign(new EventEmitter(), {
      destroyed: false,
      writable: true,
      written: [] as Buffer[],
      write(chunk: Buffer) {
        this.written.push(chunk);
        return true;
      },
      end() {
        this.writable = false;
      },
    }) as unknown as net.Socket & { written: Buffer[] };

    let closed = false;
    const peer = new WsPeer('test-peer', fakeSocket);
    peer.on('close', () => {
      closed = true;
    });

    // Unsolicited continuation frame (opcode 0x0) without initial text frame -> close 1002
    fakeSocket.emit('data', buildMaskedClientFrame(0x0, true, Buffer.from('bad')));
    expect(closed).toBe(true);
    expect(fakeSocket.written.some((buf) => buf.includes(Buffer.from([0x03, 0xea])))).toBe(true);

    // Oversized fragmented message (> 4MB total across two 2.5MB frames) -> close 1009
    const fakeSocket2 = Object.assign(new EventEmitter(), {
      destroyed: false,
      writable: true,
      written: [] as Buffer[],
      write(chunk: Buffer) {
        this.written.push(chunk);
        return true;
      },
      end() {
        this.writable = false;
      },
    }) as unknown as net.Socket & { written: Buffer[] };
    let closed2 = false;
    const peer2 = new WsPeer('test-peer-2', fakeSocket2);
    peer2.on('close', () => {
      closed2 = true;
    });

    const chunk = Buffer.alloc(2.5 * 1024 * 1024, 0x61);
    fakeSocket2.emit('data', buildMaskedClientFrame(0x1, false, chunk));
    expect(closed2).toBe(false);
    fakeSocket2.emit('data', buildMaskedClientFrame(0x0, true, chunk));
    expect(closed2).toBe(true);
    expect(fakeSocket2.written.some((buf) => buf.includes(Buffer.from([0x03, 0xf1])))).toBe(true);
  });

  it('serializes concurrent BotMemory saves so the final state is never clobbered', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-mem-race-'));
    const filePath = path.join(tmpDir, 'memory.json');
    const mem = new BotMemory(filePath);

    try {
      await Promise.all([
        mem.addNote('note-1'),
        mem.addNote('note-2'),
        mem.setMood('happy', 'found diamonds'),
        mem.setPlan('Build base', ['Gather logs', 'Build walls']),
      ]);

      const reloaded = new BotMemory(filePath);
      await reloaded.load();
      expect(reloaded.getNotes(10)).toEqual(['note-1', 'note-2']);
      expect(reloaded.getMood().mood).toBe('happy');
      expect(reloaded.getPlan()?.goal).toBe('Build base');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('prefers coal over stick in smeltItem regardless of inventory slot order', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-smelt-prio-'));
    const putFuelCalls: Array<[number, number]> = [];
    const furnacePos = new Vec3(1, 64, 0);
    const mockBot = createBaseMockBot({
      inventory: {
        slots: [],
        items: () => [
          { name: 'stick', displayName: 'Stick', count: 10, slot: 0, type: 280 },
          { name: 'raw_iron', displayName: 'Raw Iron', count: 4, slot: 1, type: 700 },
          { name: 'coal', displayName: 'Coal', count: 5, slot: 20, type: 263 },
        ],
        emptySlotCount: () => 33,
      },
      findBlock: () => ({ name: 'furnace', position: furnacePos }),
      pathfinder: {
        setMovements: () => {},
        goto: async () => {},
        stop: () => {},
      },
      openFurnace: async () => ({
        putFuel: async (type: number, _meta: null, qty: number) => {
          putFuelCalls.push([type, qty]);
        },
        putInput: async () => {},
        outputItem: () => ({ name: 'iron_ingot', count: 4 }),
        takeOutput: async () => {},
        close: () => {},
      }),
    });

    const config = loadConfig({ memoryPath: path.join(tmpDir, 'memory.json') });
    const controller = new BotController({ config, botFactory: () => mockBot });
    await controller.connect();
    mockBot.emit('spawn');

    try {
      const res = await controller.skills.smeltItem('raw_iron', 4);
      expect(res.ok).toBe(true);
      // Should have selected coal (type 263, 1 piece for 4 items) instead of stick (type 280)
      expect(putFuelCalls).toEqual([[263, 1]]);
    } finally {
      await controller.disconnect();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('falls back to secondary chest when primary chest is full and syncs cache on inspectChest', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-chest-fb-'));
    const chest1Pos = new Vec3(2, 64, 0);
    const chest2Pos = new Vec3(3, 64, 0);
    const depositedTo: string[] = [];

    const mockBot = createBaseMockBot({
      inventory: {
        slots: [],
        items: () => [{ name: 'iron_ingot', displayName: 'Iron Ingot', count: 10, slot: 9, type: 265 }],
        emptySlotCount: () => 35,
      },
      blockAt: (p: Vec3) => {
        if (p.equals(chest1Pos)) return { name: 'chest', position: chest1Pos };
        if (p.equals(chest2Pos)) return { name: 'chest', position: chest2Pos };
        return null;
      },
      openContainer: async (block: { position: Vec3 }) => {
        if (block.position.equals(chest1Pos)) {
          return {
            containerItems: () => [{ name: 'coal', count: 2, slot: 0 }],
            deposit: async () => {
              throw new Error('destination full');
            },
            withdraw: async () => {},
            close: () => {},
          };
        }
        return {
          containerItems: () => [],
          deposit: async () => {
            depositedTo.push('chest2');
          },
          withdraw: async () => {},
          close: () => {},
        };
      },
    });

    const config = loadConfig({ memoryPath: path.join(tmpDir, 'memory.json') });
    const controller = new BotController({ config, botFactory: () => mockBot });
    await controller.connect();
    mockBot.emit('spawn');

    try {
      await controller.memory.upsertSharedChest({
        x: 2,
        y: 64,
        z: 0,
        dimension: 'overworld',
        category: 'ores',
        manualCategory: true,
        items: { iron_ingot: 99 },
      });
      await controller.memory.upsertSharedChest({
        x: 3,
        y: 64,
        z: 0,
        dimension: 'overworld',
        category: 'misc',
        manualCategory: true,
        items: {},
      });

      // inspectChest should replace stale cached { iron_ingot: 99 } with live { coal: 2 }
      const insp = await controller.skills.inspectChest({ x: 2, y: 64, z: 0 });
      expect(insp.ok).toBe(true);
      const updatedChest1 = controller.memory.listSharedChests('overworld').find((c) => c.x === 2);
      expect(updatedChest1?.items).toEqual({ coal: 2 });

      // storeToSharedChests should survive chest1 full error and deposit to chest2
      const storeRes = await controller.skills.storeToSharedChests(24);
      expect(storeRes.ok).toBe(true);
      expect(depositedTo).toEqual(['chest2']);
    } finally {
      await controller.disconnect();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('respects custom MC_GEYSER_PREFIX in formatSnapshotCompact and returns 400 on bad tool percent-encoding', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-geyser-prefix-'));
    const mockBot = createBaseMockBot({
      entities: {
        9: {
          id: 9,
          type: 'player',
          username: 'BE_Alex',
          name: 'player',
          position: new Vec3(4, 64, 0),
          height: 1.8,
        },
      },
    });
    const config = loadConfig({
      geyserPrefix: 'BE_',
      daemonPort: 0,
      daemonToken: 'tok-400',
      memoryPath: path.join(tmpDir, 'memory.json'),
    });
    const controller = new BotController({ config, botFactory: () => mockBot });
    await controller.connect();
    mockBot.emit('spawn');

    const daemon = new BotDaemonServer({
      host: '127.0.0.1',
      port: 0,
      token: 'tok-400',
      controller,
    });

    try {
      const compact = formatSnapshotCompact(controller.getSnapshot(), 'BE_');
      expect(compact).toContain('BE_Alex[BE]');

      const { url } = await daemon.start();
      const badRes = await fetch(`${url}/tools/%E0%A4%A`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-400', 'Content-Type': 'application/json' },
        body: '{}',
      });
      expect(badRes.status).toBe(400);

      // Verify panel hardening fixes are present
      expect(CONTROL_PANEL_HTML).toContain('history.replaceState');
      expect(CONTROL_PANEL_HTML).toContain('clearInterval(pollTimer)');
      expect(CONTROL_PANEL_HTML).toContain('normDim(ch.dimension) === curDim');
    } finally {
      await daemon.stop();
      await controller.disconnect();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('rejects concurrent AcpClient.prompt() calls and detects mc_chat via tool_call_update', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-acp-conc-'));
    const mockScript = path.join(tmpDir, 'slow-acp.cjs');
    await fs.writeFile(
      mockScript,
      `
const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
const send = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentInfo: { name: 'slow' } } });
  } else if (msg.method === 'session/new') {
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'sess_1' } });
  } else if (msg.method === 'session/prompt') {
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: { sessionId: 'sess_1', update: { sessionUpdate: 'tool_call', toolCallId: 'tc_1' } },
    });
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: { sessionId: 'sess_1', update: { sessionUpdate: 'tool_call_update', toolCallId: 'tc_1', title: 'minecraft:mc_chat', status: 'completed' } },
    });
    setTimeout(() => {
      send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
    }, 150);
  }
});
`,
      'utf8'
    );

    const client = new AcpClient({
      command: process.execPath,
      args: [mockScript],
      cwd: tmpDir,
      promptTimeoutMs: 5000,
    });

    try {
      await client.start([]);
      const firstPromise = client.prompt('first');
      await expect(client.prompt('second')).rejects.toThrow(/already in progress/i);
      const firstResult = await firstPromise;
      expect(firstResult.calledChatTool).toBe(true);
    } finally {
      await client.stop();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
