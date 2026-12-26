import { describe, expect, it } from 'vitest';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { EventEmitter } from 'node:events';
import type { Bot } from 'mineflayer';
import { Vec3 } from 'vec3';
import { AcpClient } from '../src/acp/client.js';
import { AcpMinecraftBridge } from '../src/acp/bridge.js';
import { BotController } from '../src/bot/bot-controller.js';
import { loadConfig } from '../src/config.js';

const MOCK_ACP_AGENT_SCRIPT = `
const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let lastMcpServers = [];
let pendingPermissionResolve = null;

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + '\\n');
}

rl.on('line', async (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);

  if (msg.id && !msg.method) {
    if (pendingPermissionResolve) {
      const fn = pendingPermissionResolve;
      pendingPermissionResolve = null;
      fn(msg.result);
    }
    return;
  }

  if (msg.method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: 'mock-gemini-acp', version: '1.0.0' },
        agentCapabilities: {},
      },
    });
    return;
  }

  if (msg.method === 'session/new') {
    lastMcpServers = msg.params.mcpServers || [];
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: { sessionId: 'sess_mock_001' },
    });
    return;
  }

  if (msg.method === 'session/prompt') {
    const promptText = msg.params.prompt?.[0]?.text ?? '';

    if (promptText.includes('TEST_PERMISSIONS')) {
      const askPermission = (reqId, title, kind) => new Promise((resolve) => {
        pendingPermissionResolve = resolve;
        send({
          jsonrpc: '2.0',
          id: reqId,
          method: 'session/request_permission',
          params: {
            sessionId: msg.params.sessionId,
            toolCall: { toolCallId: 'tc_' + reqId, title, kind },
            options: [
              { optionId: 'allow_always', kind: 'allow_always', name: 'Allow always' },
              { optionId: 'reject_once', kind: 'reject_once', name: 'Reject once' },
            ],
          },
        });
      });

      const mcDecision = await askPermission('perm_1', 'minecraft:mc_chat', 'mcp');
      const shellDecision = await askPermission('perm_2', 'run_shell_command', 'execute');

      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: msg.params.sessionId,
          update: {
            sessionUpdate: 'tool_call',
            toolCallId: 'tc_perm_1',
            title: 'minecraft:mc_chat',
          },
        },
      });
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: msg.params.sessionId,
          update: {
            sessionUpdate: 'agent_message_chunk',
            content: {
              type: 'text',
              text: JSON.stringify({
                mcpCount: lastMcpServers.length,
                mcpEnvCount: lastMcpServers[0]?.env?.length ?? 0,
                mcOutcome: mcDecision?.outcome,
                shellOutcome: shellDecision?.outcome,
              }),
            },
          },
        },
      });
      send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
      return;
    }

    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: msg.params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: '收到啦，我马上过来！' },
        },
      },
    });
    send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
  }
});
`;

function createMockBot(): Bot & { sentChats: string[] } {
  const emitter = new EventEmitter();
  const sentChats: string[] = [];
  const mock = Object.assign(emitter, {
    username: 'GeminiPlayer',
    version: '1.21.1',
    health: 20,
    food: 20,
    foodSaturation: 5,
    oxygenLevel: 20,
    isSleeping: false,
    isRaining: false,
    time: { timeOfDay: 4000 },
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
    chat: (msg: string) => sentChats.push(msg),
    whisper: (u: string, m: string) => sentChats.push(`/msg ${u} ${m}`),
    clearControlStates: () => {},
    quit: () => {},
    sentChats,
  });
  return mock as unknown as Bot & { sentChats: string[] };
}

describe('ACP v1 Client & Minecraft Bridge', () => {
  it('completes ACP initialize -> session/new(mcpServers) -> permission enforcement -> prompt', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-acp-test-'));
    const mockScriptPath = path.join(tmpDir, 'mock-acp-agent.cjs');
    await fs.writeFile(mockScriptPath, MOCK_ACP_AGENT_SCRIPT, 'utf8');

    const client = new AcpClient({
      command: process.execPath,
      args: [mockScriptPath],
      cwd: tmpDir,
      allowUnsafeTools: false,
      promptTimeoutMs: 10_000,
    });

    try {
      const { init, sessionId } = await client.start([
        {
          name: 'minecraft',
          command: process.execPath,
          args: ['cli.js', 'mcp', '--daemon'],
          env: [
            { name: 'MC_DAEMON_URL', value: 'http://127.0.0.1:38475' },
            { name: 'MC_DAEMON_TOKEN', value: 'secret-token' },
          ],
        },
      ]);

      expect(init.agentInfo?.name).toBe('mock-gemini-acp');
      expect(sessionId).toBe('sess_mock_001');

      const turn = await client.prompt('TEST_PERMISSIONS');
      expect(turn.stopReason).toBe('end_turn');
      expect(turn.calledChatTool).toBe(true);
      expect(turn.toolCalls).toContain('minecraft:mc_chat');

      const report = JSON.parse(turn.text);
      expect(report.mcpCount).toBe(1);
      expect(report.mcpEnvCount).toBe(2);
      expect(report.mcOutcome).toEqual({ outcome: 'selected', optionId: 'allow_always' });
      expect(report.shellOutcome).toEqual({ outcome: 'selected', optionId: 'reject_once' });
    } finally {
      await client.stop();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('bridges Minecraft chat events to ACP agent and relays fallback reply to MC chat', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-bridge-test-'));
    const mockScriptPath = path.join(tmpDir, 'mock-acp-agent.cjs');
    await fs.writeFile(mockScriptPath, MOCK_ACP_AGENT_SCRIPT, 'utf8');

    const mockBot = createMockBot();
    const config = loadConfig({
      agentCommand: process.execPath,
      agentArgs: [mockScriptPath],
      sessionCwd: tmpDir,
      daemonPort: 0,
      memoryPath: path.join(tmpDir, 'memory.json'),
    });

    const controller = new BotController({
      config,
      botFactory: () => {
        setTimeout(() => mockBot.emit('spawn'), 30);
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
      expect(controller.isConnected()).toBe(true);

      // Simulate an in-game player chatting to Gemini
      mockBot.emit('chat', 'Steve', '你好呀，能过来帮我砍树吗？');

      // Wait for debounce (450ms) + mock ACP response + autoChatFallback
      await new Promise((r) => setTimeout(r, 900));

      expect(mockBot.sentChats).toContain('收到啦，我马上过来！');
    } finally {
      await bridge.stop();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
