import { describe, expect, it } from 'vitest';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { EventEmitter } from 'node:events';
import type { Bot } from 'mineflayer';
import { Vec3 } from 'vec3';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { BotController } from '../src/bot/bot-controller.js';
import {
  isGeyserBedrockPlayer,
  matchesPlayerName,
  resolveOnlinePlayerName,
} from '../src/bot/geyser-compat.js';
import { formatSnapshotCompact } from '../src/bot/perception.js';
import { loadConfig } from '../src/config.js';
import { BotDaemonServer } from '../src/daemon/server.js';
import { startMcpHttpServer } from '../src/mcp/http-handler.js';

function createGeyserMockBot(): Bot & {
  sentChats: string[];
  sentWhispers: Array<[string, string]>;
} {
  const emitter = new EventEmitter();
  const sentChats: string[] = [];
  const sentWhispers: Array<[string, string]> = [];
  const bedrockEntity = {
    id: 7,
    type: 'player',
    username: '.BedrockSteve',
    name: 'player',
    position: new Vec3(22, 64, 15),
    height: 1.8,
  };

  const mock = Object.assign(emitter, {
    username: 'GeminiPlayer',
    version: '1.21.1',
    health: 20,
    food: 20,
    foodSaturation: 5,
    oxygenLevel: 20,
    isSleeping: false,
    isRaining: false,
    time: { timeOfDay: 2000, day: 1 },
    experience: { level: 3 },
    game: { gameMode: 'survival', dimension: 'overworld' },
    entity: {
      id: 1,
      position: new Vec3(18, 64, 15),
      yaw: 0,
      pitch: 0,
      onGround: true,
      height: 1.8,
    },
    entities: {
      7: bedrockEntity,
    },
    players: {
      '.BedrockSteve': {
        username: '.BedrockSteve',
        entity: bedrockEntity,
      },
    },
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
    setControlState: () => {},
    clearControlStates: () => {},
    chat: (msg: string) => sentChats.push(msg),
    whisper: (u: string, m: string) => sentWhispers.push([u, m]),
    quit: () => {},
    sentChats,
    sentWhispers,
  });

  return mock as unknown as Bot & {
    sentChats: string[];
    sentWhispers: Array<[string, string]>;
  };
}

describe('Streamable HTTP Remote/Web MCP & GeyserMC BE Support', () => {
  it('matches Floodgate BE usernames seamlessly across owners, whisper, lookAt, follow, and [BE] tag', async () => {
    expect(isGeyserBedrockPlayer('.Steve', '.')).toBe(true);
    expect(isGeyserBedrockPlayer('Steve', '.')).toBe(false);
    expect(matchesPlayerName('.BedrockSteve', 'BedrockSteve', '.')).toBe(true);
    expect(matchesPlayerName('.Xbox_Player_One', 'Xbox Player One', '.')).toBe(true);
    expect(resolveOnlinePlayerName(['.BedrockSteve', 'Alex'], 'BedrockSteve', '.')).toBe(
      '.BedrockSteve'
    );

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-geyser-test-'));
    const mockBot = createGeyserMockBot();
    const config = loadConfig({
      owners: ['BedrockSteve'],
      geyserPrefix: '.',
      memoryPath: path.join(tmpDir, 'memory.json'),
    });
    const controller = new BotController({ config, botFactory: () => mockBot });
    await controller.connect();
    mockBot.emit('spawn');

    const chatEvents: string[] = [];
    controller.on('bot_event', (ev) => {
      if (ev.type === 'chat') chatEvents.push(ev.summary);
    });

    try {
      // BE player ".BedrockSteve" matches MC_OWNERS=BedrockSteve
      mockBot.emit('chat', '.BedrockSteve', '我是手机基岩版进来的！');
      expect(chatEvents.length).toBe(1);

      // Calling whisper / lookAt / follow with "BedrockSteve" auto-resolves ".BedrockSteve"
      const whisperRes = await controller.executeTool('mc_whisper', {
        username: 'BedrockSteve',
        message: '欢迎 BE 队友！',
      });
      expect(whisperRes.ok).toBe(true);
      expect(mockBot.sentWhispers).toEqual([['.BedrockSteve', '欢迎 BE 队友！']]);

      const lookRes = await controller.executeTool('mc_look_at', { player: 'BedrockSteve' });
      expect(lookRes.ok).toBe(true);
      expect(lookRes.message).toContain('.BedrockSteve');

      const followRes = await controller.executeTool('mc_set_mode', {
        mode: 'follow',
        enabled: true,
        targetPlayer: 'BedrockSteve',
      });
      expect(followRes.ok).toBe(true);
      expect(controller.getSnapshot().modes.followTarget).toBe('.BedrockSteve');

      // Compact snapshot tags Geyser BE player with [BE]
      const compact = formatSnapshotCompact(controller.getSnapshot());
      expect(compact).toContain('.BedrockSteve[BE]');
    } finally {
      await controller.disconnect();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('serves standard Streamable HTTP MCP on BotDaemonServer /mcp and standalone startMcpHttpServer', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-http-mcp-test-'));
    const mockBot = createGeyserMockBot();
    const config = loadConfig({
      daemonPort: 0,
      daemonToken: 'http-mcp-secret-999',
      memoryPath: path.join(tmpDir, 'memory.json'),
    });
    const controller = new BotController({ config, botFactory: () => mockBot });
    await controller.connect();
    mockBot.emit('spawn');

    const daemon = new BotDaemonServer({
      host: '127.0.0.1',
      port: 0,
      token: config.daemon.token,
      corsOrigin: '*',
      controller,
    });

    const standaloneHttpMcp = await startMcpHttpServer({
      mode: 'embedded',
      host: '127.0.0.1',
      port: 0,
      token: 'standalone-token-888',
      controller,
    });

    try {
      const { url: daemonBase } = await daemon.start();

      // 1. CORS preflight OPTIONS /mcp succeeds without token
      const preflight = await fetch(`${daemonBase}/mcp`, { method: 'OPTIONS' });
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get('access-control-allow-origin')).toBe('*');

      // 2. Unauthorized POST /mcp returns 401
      const unauth = await fetch(`${daemonBase}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      expect(unauth.status).toBe(401);

      // 3. Official StreamableHTTPClientTransport connects to Daemon /mcp with Bearer token
      const client1 = new Client({ name: 'web-mcp-test-client', version: '1.0.0' });
      const transport1 = new StreamableHTTPClientTransport(new URL(`${daemonBase}/mcp`), {
        requestInit: {
          headers: { Authorization: `Bearer ${config.daemon.token}` },
        },
      });
      await client1.connect(transport1);
      const { tools } = await client1.listTools();
      expect(tools.length).toBe(56);

      const callRes = await client1.callTool({
        name: 'mc_chat',
        arguments: { message: 'Hello via Streamable HTTP MCP!' },
      });
      expect(callRes.isError).not.toBe(true);
      expect(mockBot.sentChats).toContain('Hello via Streamable HTTP MCP!');
      await client1.close();

      // 4. Standalone HTTP MCP server also works via ?token=... query auth (for simple web MCP clients)
      const client2 = new Client({ name: 'standalone-http-mcp-client', version: '1.0.0' });
      const transport2 = new StreamableHTTPClientTransport(
        new URL(`${standaloneHttpMcp.url}?token=standalone-token-888`)
      );
      await client2.connect(transport2);
      const res2 = await client2.callTool({
        name: 'mc_get_state',
        arguments: { compact: true },
      });
      expect(res2.isError).not.toBe(true);
      await client2.close();
    } finally {
      await standaloneHttpMcp.close();
      await daemon.stop();
      await controller.disconnect();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
