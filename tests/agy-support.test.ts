import { describe, expect, it } from 'vitest';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  buildAgyMcpAddCommand,
  buildAgyMcpConfigSnippet,
  isAgyCommand,
  resolveAgentInvocation,
} from '../src/acp/agy.js';
import { AcpClient } from '../src/acp/client.js';
import { loadConfig, splitArgs } from '../src/config.js';
import { BotDaemonServer } from '../src/daemon/server.js';
import type { ActionResult, BotSnapshot, IBotBackend } from '../src/types.js';

class MinimalStubBackend extends EventEmitter implements IBotBackend {
  public readonly backendType = 'mod_bridge' as const;
  isConnected(): boolean {
    return true;
  }
  async connect(): Promise<void> {}
  async disconnect(): Promise<void> {}
  async stopAll(): Promise<ActionResult> {
    return { ok: true, message: 'stopped' };
  }
  async sendChat(message: string): Promise<ActionResult> {
    return { ok: true, message };
  }
  async executeTool(name: string): Promise<ActionResult> {
    return { ok: true, message: `ok:${name}` };
  }
  getSnapshot(): BotSnapshot {
    return {
      connected: true,
      backend: 'mod_bridge',
      username: 'LynnLin_beep',
      version: '1.21.1',
      profile: 'strict_survival',
      health: 20,
      food: 20,
      saturation: 5,
      oxygen: 20,
      experienceLevel: 1,
      gameMode: 'survival',
      dimension: 'overworld',
      position: { x: 0, y: 64, z: 0 },
      yaw: 0,
      pitch: 0,
      isSleeping: false,
      onGround: true,
      timeOfDay: 1000,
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
      notes: [],
      episodes: [],
    };
  }
}

describe('Google Antigravity (agy) First-Class Support', () => {
  it('detects agy binaries and resolves proper ACP default args (acp --stdio vs --acp)', () => {
    expect(isAgyCommand('agy')).toBe(true);
    expect(isAgyCommand('/usr/local/bin/agy')).toBe(true);
    expect(isAgyCommand('agy.exe')).toBe(true);
    expect(isAgyCommand('antigravity')).toBe(true);
    expect(isAgyCommand('gemini')).toBe(false);

    const agyByPreset = resolveAgentInvocation({ preset: 'agy', splitArgsFn: splitArgs });
    expect(agyByPreset.command).toBe('agy');
    expect(agyByPreset.args).toEqual(['acp', '--stdio']);
    expect(agyByPreset.isAgy).toBe(true);

    const agyByCmd = resolveAgentInvocation({ command: '/usr/local/bin/agy', splitArgsFn: splitArgs });
    expect(agyByCmd.args).toEqual(['acp', '--stdio']);
    expect(agyByCmd.isAgy).toBe(true);

    const geminiDefault = resolveAgentInvocation({ preset: 'gemini', splitArgsFn: splitArgs });
    expect(geminiDefault.command).toBe('gemini');
    expect(geminiDefault.args).toEqual(['--acp']);
    expect(geminiDefault.isAgy).toBe(false);

    const cfgAgy = loadConfig({ agentPreset: 'agy', mcpTransport: 'http' });
    expect(cfgAgy.acp.agentPreset).toBe('agy');
    expect(cfgAgy.acp.agentCommand).toBe('agy');
    expect(cfgAgy.acp.agentArgs).toEqual(['acp', '--stdio']);
    expect(cfgAgy.acp.mcpTransport).toBe('http');
  });

  it('builds valid agy mcp add commands and mcp_config.json snippets', () => {
    const headerCmd = buildAgyMcpAddCommand({
      name: 'minecraft',
      baseUrl: 'https://mcmcp.locklim.uk/',
      token: 'tok123',
      usePathToken: false,
    });
    expect(headerCmd).toBe(
      'agy mcp add --header "Authorization: Bearer tok123" minecraft https://mcmcp.locklim.uk/mcp'
    );

    const pathCmd = buildAgyMcpAddCommand({
      name: 'minecraft',
      baseUrl: 'https://mcmcp.locklim.uk',
      token: 'tok123',
      usePathToken: true,
    });
    expect(pathCmd).toBe('agy mcp add minecraft https://mcmcp.locklim.uk/mcp/tok123');

    const snippet = buildAgyMcpConfigSnippet({
      name: 'minecraft',
      baseUrl: 'https://mcmcp.locklim.uk',
      token: 'tok123',
    }) as { mcpServers: { minecraft: { serverUrl: string; headers: { Authorization: string } } } };
    expect(snippet.mcpServers.minecraft.serverUrl).toBe('https://mcmcp.locklim.uk/mcp');
    expect(snippet.mcpServers.minecraft.headers.Authorization).toBe('Bearer tok123');
  });

  it('completes ACP v1 handshake with mock Antigravity server, filters thought chunks, and approves prefixed MCP tools', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-agy-acp-'));
    const mockScript = path.join(tmpDir, 'mock-agy.mjs');
    await fs.writeFile(
      mockScript,
      `
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n');
let permDecisions = {};
let receivedMcpServers = null;

rl.on('line', (line) => {
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: 'Antigravity ACP Server', version: '1.6.4' },
        agentCapabilities: { loadSession: true, mcpCapabilities: { http: true } },
      },
    });
  } else if (msg.method === 'session/new') {
    receivedMcpServers = msg.params.mcpServers;
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'agy_sess_001' } });
  } else if (msg.method === 'session/prompt') {
    // Emit internal thought chunk (must NOT leak into result.text)
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'agy_sess_001',
        update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'INTERNAL_THOUGHT_SECRET' } },
      },
    });
    // Request permission for prefixed Antigravity MCP tool + a disallowed shell tool
    send({
      jsonrpc: '2.0',
      id: 901,
      method: 'session/request_permission',
      params: {
        sessionId: 'agy_sess_001',
        toolCall: { toolCallId: 'mcp__minecraft__mc_chat', title: 'mcp__minecraft__mc_chat' },
        options: [
          { optionId: 'allow_once', kind: 'allow_once' },
          { optionId: 'reject_once', kind: 'reject_once' },
        ],
      },
    });
    send({
      jsonrpc: '2.0',
      id: 902,
      method: 'session/request_permission',
      params: {
        sessionId: 'agy_sess_001',
        toolCall: { toolCallId: 'run_shell', title: 'run_shell' },
        options: [
          { optionId: 'allow_once', kind: 'allow_once' },
          { optionId: 'reject_once', kind: 'reject_once' },
        ],
      },
    });
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'agy_sess_001',
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hello from AGY!' } },
      },
    });
    setTimeout(() => {
      send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
    }, 40);
  } else if (msg.id === 901 || msg.id === 902) {
    permDecisions[msg.id] = msg.result?.outcome?.optionId;
  }
});
`,
      'utf8'
    );

    const permissions: Array<{ id: string; option: string }> = [];
    const client = new AcpClient({
      command: process.execPath,
      args: [mockScript],
      cwd: tmpDir,
      persistSession: false,
      allowUnsafeTools: false,
    });
    client.on('permission', ({ params, decision }) => {
      permissions.push({
        id: params.toolCall?.toolCallId ?? '',
        option: decision.outcome?.outcome === 'selected' ? decision.outcome.optionId : 'cancelled',
      });
    });

    try {
      const { init, sessionId } = await client.start([
        {
          type: 'http',
          name: 'minecraft',
          url: 'http://127.0.0.1:38475/mcp',
          headers: [{ name: 'Authorization', value: 'Bearer secret' }],
        },
      ]);
      expect(init.agentInfo?.name).toBe('Antigravity ACP Server');
      expect(sessionId).toBe('agy_sess_001');

      const turn = await client.prompt('Say hi');
      expect(turn.text).toBe('Hello from AGY!');
      expect(turn.text).not.toContain('INTERNAL_THOUGHT_SECRET');
      expect(permissions).toEqual([
        { id: 'mcp__minecraft__mc_chat', option: 'allow_once' },
        { id: 'run_shell', option: 'reject_once' },
      ]);
    } finally {
      await client.stop();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('exposes GET /api/agy/info on BotDaemonServer with ready-to-use commands and snippet', async () => {
    const daemon = new BotDaemonServer({
      host: '127.0.0.1',
      port: 0,
      token: 'agy-test-tok',
      controller: new MinimalStubBackend(),
    });
    try {
      const { url } = await daemon.start();
      const res = await fetch(`${url}/api/agy/info`, {
        headers: {
          Authorization: 'Bearer agy-test-tok',
          'X-Forwarded-Proto': 'https',
        },
      });
      expect(res.status).toBe(200);
      const data = (await res.json()) as {
        ok: boolean;
        agy: { available: boolean; command: string };
        mcpAddCommand: string;
        mcpAddPathCommand: string;
        mcpConfigSnippet: { mcpServers: { minecraft: { serverUrl: string } } };
        acpLaunchCommand: string;
      };
      expect(data.ok).toBe(true);
      expect(data.agy.command).toBe('agy');
      expect(data.mcpAddCommand).toContain('agy mcp add');
      expect(data.mcpAddCommand).toContain('Bearer agy-test-tok');
      expect(data.mcpAddPathCommand).toContain('/mcp/agy-test-tok');
      expect(data.mcpConfigSnippet.mcpServers.minecraft.serverUrl).toMatch(/^https:\/\//);
      expect(data.acpLaunchCommand).toBe('mc-gemini-acp play --agy');
    } finally {
      await daemon.stop();
    }
  });
});
