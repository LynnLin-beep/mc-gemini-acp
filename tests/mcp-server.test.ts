import { describe, expect, it } from 'vitest';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { EventEmitter } from 'node:events';
import type { Bot } from 'mineflayer';
import { Vec3 } from 'vec3';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { BotController } from '../src/bot/bot-controller.js';
import { dispatchTool } from '../src/bot/tool-registry.js';
import { loadConfig } from '../src/config.js';
import { createMinecraftMcpServer } from '../src/mcp/server.js';

function createMinimalMockBot(): Bot & { sentChats: string[] } {
  const emitter = new EventEmitter();
  const sentChats: string[] = [];
  const mock = Object.assign(emitter, {
    username: 'McpPlayer',
    version: '1.21.1',
    health: 20,
    food: 20,
    foodSaturation: 5,
    oxygenLevel: 20,
    isSleeping: false,
    isRaining: false,
    time: { timeOfDay: 1000 },
    experience: { level: 1 },
    game: { gameMode: 'survival', dimension: 'overworld' },
    entity: {
      id: 1,
      position: new Vec3(0, 70, 0),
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
    chat: (msg: string) => sentChats.push(msg),
    whisper: () => {},
    clearControlStates: () => {},
    quit: () => {},
    sentChats,
  });
  return mock as unknown as Bot & { sentChats: string[] };
}

describe('Minecraft MCP Server (stdio / InMemory)', () => {
  it('lists all mc_* tools, serves minecraft://state resource, and executes tool calls', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-mcp-test-'));
    const mockBot = createMinimalMockBot();
    const config = loadConfig({
      username: 'McpPlayer',
      memoryPath: path.join(tmpDir, 'memory.json'),
    });
    const controller = new BotController({ config, botFactory: () => mockBot });
    await controller.connect();
    mockBot.emit('spawn');

    const mcpServer = createMinecraftMcpServer({
      getState: async () => controller.getSnapshot(),
      callTool: (name, args) => dispatchTool(controller, name, args),
    });

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const mcpClient = new Client({ name: 'test-mcp-client', version: '1.0.0' });

    try {
      await Promise.all([
        mcpServer.connect(serverTransport),
        mcpClient.connect(clientTransport),
      ]);

      const { tools } = await mcpClient.listTools();
      const toolNames = tools.map((t) => t.name);
      expect(toolNames.length).toBeGreaterThanOrEqual(40);
      expect(toolNames).toContain('mc_get_state');
      expect(toolNames).toContain('mc_chat');
      expect(toolNames).toContain('mc_collect_block');
      expect(toolNames).toContain('mc_craft');
      expect(toolNames).toContain('mc_build_structure');
      expect(toolNames).toContain('mc_attack');

      const chatResult = await mcpClient.callTool({
        name: 'mc_chat',
        arguments: { message: 'Hello from MCP!' },
      });
      expect(chatResult.isError).not.toBe(true);
      expect(mockBot.sentChats).toContain('Hello from MCP!');

      const resource = await mcpClient.readResource({ uri: 'minecraft://state' });
      const firstContent = resource.contents[0];
      expect('text' in firstContent && firstContent.text).toContain('McpPlayer');
    } finally {
      await mcpClient.close();
      await mcpServer.close();
      await controller.disconnect();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
