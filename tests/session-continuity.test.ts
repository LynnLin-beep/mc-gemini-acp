import { describe, expect, it } from 'vitest';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Bot } from 'mineflayer';
import { Vec3 } from 'vec3';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { AcpClient } from '../src/acp/client.js';
import { AcpMinecraftBridge } from '../src/acp/bridge.js';
import { BotController } from '../src/bot/bot-controller.js';
import { BotMemory } from '../src/bot/memory.js';
import { loadConfig } from '../src/config.js';
import { BotDaemonServer } from '../src/daemon/server.js';
import { startMcpHttpServer } from '../src/mcp/http-handler.js';

function createMinimalMockBot(): Bot & { sentChats: string[] } {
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
    time: { timeOfDay: 1200, day: 1 },
    experience: { level: 5 },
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
    setControlState: () => {},
    clearControlStates: () => {},
    chat: (msg: string) => sentChats.push(msg),
    whisper: () => {},
    quit: () => {},
    sentChats,
  });
  return mock as unknown as Bot & { sentChats: string[] };
}

/**
 * Fake ACP agent script supporting `loadSession: true`, `session/load` with
 * historical replay chunks, optional load failure simulation, and prompt capture.
 */
const RESUMABLE_AGENT_SCRIPT = `
const readline = require('readline');
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
const failLoad = process.env.FAKE_FAIL_LOAD === '1';
const fixedNewId = process.env.FAKE_NEW_SESSION_ID || 'sess_fixed_window_001';
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n');

rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: 1,
        agentCapabilities: { loadSession: true },
        agentInfo: { name: 'fake-resumable-acp', version: '1.0.0' },
      },
    });
    return;
  }
  if (msg.method === 'session/load') {
    if (failLoad) {
      send({
        jsonrpc: '2.0',
        id: msg.id,
        error: { code: -32002, message: 'Session expired on server' },
      });
      return;
    }
    // Emit historical replay chunk during session/load (must be suppressed from live updates)
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: msg.params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: '[OLD_REPLAY_CHUNK]' },
        },
      },
    });
    send({ jsonrpc: '2.0', id: msg.id, result: {} });
    return;
  }
  if (msg.method === 'session/new') {
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: fixedNewId } });
    return;
  }
  if (msg.method === 'session/prompt') {
    const promptText = (msg.params.prompt && msg.params.prompt[0] && msg.params.prompt[0].text) || '';
    const tag = promptText.includes('ACP 会话已自动续接') ? 'RESUMED_OK' : 'BOOTSTRAP_OK';
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: msg.params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: tag + ':' + msg.params.sessionId },
        },
      },
    });
    send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
  }
});
`;

describe('Single-Window Session Continuity (ACP, Stateful HTTP MCP & Shared Memory)', () => {
  it('persists ACP sessionId and resumes the same window via session/load while suppressing history replay', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-acp-resume-'));
    const sessionFile = path.join(tmpDir, '.mc-acp-session.json');

    const client1 = new AcpClient({
      command: process.execPath,
      args: ['-e', RESUMABLE_AGENT_SCRIPT],
      cwd: tmpDir,
      persistSession: true,
      sessionFilePath: sessionFile,
    });

    try {
      // Run 1: creates a fresh session and saves it to sessionFile
      const start1 = await client1.start([]);
      expect(start1.resumed).toBe(false);
      expect(start1.sessionId).toBe('sess_fixed_window_001');
      await client1.stop();

      // Run 2: loads the exact same sessionId via session/load and suppresses replay chunks
      const liveChunks: string[] = [];
      const replayChunks: string[] = [];
      const client2 = new AcpClient({
        command: process.execPath,
        args: ['-e', RESUMABLE_AGENT_SCRIPT],
        cwd: tmpDir,
        persistSession: true,
        sessionFilePath: sessionFile,
      });
      client2.on('update', (p) => {
        if (p.update?.content?.text) liveChunks.push(p.update.content.text);
      });
      client2.on('history_replay', (p) => {
        if (p.update?.content?.text) replayChunks.push(p.update.content.text);
      });

      try {
        const start2 = await client2.start([]);
        expect(start2.resumed).toBe(true);
        expect(start2.sessionId).toBe('sess_fixed_window_001');
        expect(client2.wasResumed).toBe(true);
        expect(replayChunks).toContain('[OLD_REPLAY_CHUNK]');
        expect(liveChunks).not.toContain('[OLD_REPLAY_CHUNK]');

        const turn = await client2.prompt('hello again');
        expect(turn.text).toBe('BOOTSTRAP_OK:sess_fixed_window_001');
        expect(turn.text).not.toContain('[OLD_REPLAY_CHUNK]');
      } finally {
        await client2.stop();
      }

      // Run 3: when session/load fails (expired session), gracefully falls back to session/new
      const client3 = new AcpClient({
        command: process.execPath,
        args: ['-e', RESUMABLE_AGENT_SCRIPT],
        cwd: tmpDir,
        env: { FAKE_FAIL_LOAD: '1', FAKE_NEW_SESSION_ID: 'sess_fresh_after_expiry' },
        persistSession: true,
        sessionFilePath: sessionFile,
      });
      try {
        const start3 = await client3.start([]);
        expect(start3.resumed).toBe(false);
        expect(start3.sessionId).toBe('sess_fresh_after_expiry');
        const saved = JSON.parse(await fs.readFile(sessionFile, 'utf8')) as { sessionId: string };
        expect(saved.sessionId).toBe('sess_fresh_after_expiry');
      } finally {
        await client3.stop();
      }
    } finally {
      await client1.stop();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('resumes persisted ACP session in AcpMinecraftBridge and sends lightweight resume sync', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-bridge-resume-'));
    const sessionFile = path.join(tmpDir, '.mc-acp-session.json');
    await fs.writeFile(
      sessionFile,
      JSON.stringify({ sessionId: 'sess_bridge_999', cwd: tmpDir, updatedAt: Date.now() }),
      'utf8'
    );

    const mockBot = createMinimalMockBot();
    const config = loadConfig({
      daemonPort: 0,
      daemonToken: 'bridge-resume-token',
      agentCommand: process.execPath,
      agentArgs: ['-e', RESUMABLE_AGENT_SCRIPT],
      sessionCwd: tmpDir,
      sessionFilePath: sessionFile,
      persistSession: true,
      memoryPath: path.join(tmpDir, 'memory.json'),
    });
    const controller = new BotController({ config, botFactory: () => mockBot });
    const logs: string[] = [];
    const bridge = new AcpMinecraftBridge({
      config,
      controller,
      enableRepl: false,
      logger: (line) => logs.push(line),
    });

    try {
      const startPromise = bridge.start();
      setTimeout(() => mockBot.emit('spawn'), 30);
      await startPromise;

      expect(bridge.acp.currentSessionId).toBe('sess_bridge_999');
      expect(bridge.acp.wasResumed).toBe(true);
      expect(logs.some((l) => l.includes('Resumed persistent session window (sess_bridge_999)'))).toBe(
        true
      );
      const telemetryRes = await fetch(`${bridge.daemon.baseUrl}/telemetry`, {
        headers: { Authorization: `Bearer ${bridge.daemon.token}` },
      });
      const telemetryJson = (await telemetryRes.json()) as {
        telemetry: { acpSessionId: string; acpSessionResumed: boolean; mcpSessionMode: string };
      };
      expect(telemetryJson.telemetry.acpSessionId).toBe('sess_bridge_999');
      expect(telemetryJson.telemetry.acpSessionResumed).toBe(true);
      expect(telemetryJson.telemetry.mcpSessionMode).toBe('stateful');
    } finally {
      await bridge.stop();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('supports stateful Streamable HTTP MCP sessions, pinned fixedSessionId reuse, and shared minecraft://memory', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-stateful-mcp-'));
    const memoryPath = path.join(tmpDir, 'memory.json');

    // Seed persistent memory including recentChat, notes, and activePlan
    const mem1 = new BotMemory(memoryPath);
    await mem1.addNote('Base chest is behind the waterfall');
    await mem1.setPlan('Build iron farm', ['Mine 32 iron', 'Craft hopper']);
    mem1.recordChat({
      timestamp: Date.now(),
      sender: 'Steve',
      message: '等会儿我们一起去下界！',
      whisper: false,
    });
    await mem1.flush();

    // Reload via BotController to verify recentChat persisted across restart
    const mockBot = createMinimalMockBot();
    const config = loadConfig({
      daemonPort: 0,
      daemonToken: 'stateful-mcp-secret',
      memoryPath,
      mcpSessionMode: 'stateful',
      mcpFixedSessionId: 'pinned-web-window-session',
    });
    const controller = new BotController({ config, botFactory: () => mockBot });
    await controller.connect();
    mockBot.emit('spawn');

    const daemon = new BotDaemonServer({
      host: '127.0.0.1',
      port: 0,
      token: config.daemon.token,
      mcpSessionMode: 'stateful',
      mcpFixedSessionId: 'pinned-web-window-session',
      controller,
    });

    const standalone = await startMcpHttpServer({
      mode: 'embedded',
      host: '127.0.0.1',
      port: 0,
      token: 'standalone-stateful-token',
      sessionMode: 'stateful',
      controller,
    });

    try {
      const { url: daemonBase } = await daemon.start();
      expect(daemonBase).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

      // Verify wildcard bind host (e.g. Docker DAEMON_HOST=0.0.0.0) normalizes baseUrl to 127.0.0.1
      const dockerBindDaemon = new BotDaemonServer({
        host: '0.0.0.0',
        port: 0,
        token: config.daemon.token,
        controller,
      });
      expect(dockerBindDaemon.baseUrl).toBe('http://127.0.0.1:0');

      // 1. Unknown mcp-session-id returns 404
      const missingSessionRes = await fetch(`${daemonBase}/mcp`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.daemon.token}`,
          'Content-Type': 'application/json',
          'mcp-session-id': 'does-not-exist',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      });
      expect(missingSessionRes.status).toBe(404);

      // 2. Client 1 connects to pinned fixedSessionId and reads shared minecraft://memory resource
      const client1 = new Client({ name: 'web-window-1', version: '1.0.0' });
      const transport1 = new StreamableHTTPClientTransport(new URL(`${daemonBase}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${config.daemon.token}` } },
      });
      await client1.connect(transport1);
      expect(transport1.sessionId).toBe('pinned-web-window-session');

      const memResource = await client1.readResource({ uri: 'minecraft://memory' });
      const content0 = memResource.contents[0];
      expect('text' in content0 && typeof content0.text === 'string').toBe(true);
      const parsedMem = JSON.parse((content0 as { text: string }).text) as {
        notes: string[];
        activePlan: { goal: string };
        recentChat: Array<{ sender: string; message: string }>;
      };
      expect(parsedMem.notes).toContain('Base chest is behind the waterfall');
      expect(parsedMem.activePlan.goal).toBe('Build iron farm');
      expect(parsedMem.recentChat.some((c) => c.message.includes('一起去下界'))).toBe(true);

      await client1.close();

      // 3. Reconnecting client gets the exact same pinned mcp-session-id cleanly
      const client2 = new Client({ name: 'web-window-reconnected', version: '1.0.0' });
      const transport2 = new StreamableHTTPClientTransport(new URL(`${daemonBase}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${config.daemon.token}` } },
      });
      await client2.connect(transport2);
      expect(transport2.sessionId).toBe('pinned-web-window-session');
      await client2.close();

      // 4. Standalone HTTP MCP in stateful mode generates and preserves a session ID
      const client3 = new Client({ name: 'standalone-stateful-client', version: '1.0.0' });
      const transport3 = new StreamableHTTPClientTransport(
        new URL(`${standalone.url}?token=standalone-stateful-token`)
      );
      await client3.connect(transport3);
      expect(typeof transport3.sessionId).toBe('string');
      expect((transport3.sessionId ?? '').length).toBeGreaterThan(8);
      const resources = await client3.listResources();
      expect(resources.resources.map((r) => r.uri)).toEqual(
        expect.arrayContaining(['minecraft://state', 'minecraft://memory'])
      );
      await client3.close();
    } finally {
      await standalone.close();
      await daemon.stop();
      await controller.disconnect();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
