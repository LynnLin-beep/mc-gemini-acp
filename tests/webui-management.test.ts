import { describe, expect, it } from 'vitest';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { ActionResult, BotSnapshot, IBotBackend } from '../src/types.js';
import { loadConfig } from '../src/config.js';
import { ManagedBotBackend } from '../src/daemon/connection-manager.js';
import {
  analyzeModpackUpload,
  appendOrReplaceZipEntries,
  createZipBuffer,
  generateCompanionBridgeBundle,
} from '../src/daemon/modpack-analyzer.js';
import { BridgeBuildManager } from '../src/daemon/bridge-builder.js';
import { CONTROL_PANEL_HTML } from '../src/daemon/panel-html.js';
import { BotDaemonServer } from '../src/daemon/server.js';
import { extractMcChatText, probeMinecraftServer } from '../src/daemon/server-probe.js';

function varInt(n: number): Buffer {
  const bytes: number[] = [];
  let v = n >>> 0;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v !== 0) b |= 0x80;
    bytes.push(b);
  } while (v !== 0);
  return Buffer.from(bytes);
}

function mcStr(s: string): Buffer {
  const b = Buffer.from(s, 'utf8');
  return Buffer.concat([varInt(b.length), b]);
}

function packet(id: number, payload: Buffer = Buffer.alloc(0)): Buffer {
  const body = Buffer.concat([varInt(id), payload]);
  return Buffer.concat([varInt(body.length), body]);
}

function decodeVarInt(buf: Buffer, offset = 0): { value: number; bytesRead: number } | null {
  let numRead = 0;
  let result = 0;
  while (offset + numRead < buf.length) {
    const read = buf[offset + numRead];
    result |= (read & 0x7f) << (7 * numRead);
    numRead++;
    if ((read & 0x80) === 0) return { value: result | 0, bytesRead: numRead };
  }
  return null;
}

async function startFakeMcServer(opts: {
  slpResponse: Record<string, unknown>;
  loginReplyPacket: Buffer;
}): Promise<{ port: number; close: () => Promise<void> }> {
  const server = net.createServer((socket) => {
    let buf = Buffer.alloc(0);
    let state: 'handshake' | 'status' | 'login' = 'handshake';

    socket.on('data', (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      while (true) {
        const lenRes = decodeVarInt(buf, 0);
        if (!lenRes || buf.length < lenRes.bytesRead + lenRes.value) break;
        const body = buf.subarray(lenRes.bytesRead, lenRes.bytesRead + lenRes.value);
        buf = buf.subarray(lenRes.bytesRead + lenRes.value);
        const idRes = decodeVarInt(body, 0);
        if (!idRes) continue;
        const data = body.subarray(idRes.bytesRead);

        if (state === 'handshake' && idRes.value === 0x00) {
          const nextState = data[data.length - 1];
          state = nextState === 2 ? 'login' : 'status';
        } else if (state === 'status' && idRes.value === 0x00) {
          socket.write(packet(0x00, mcStr(JSON.stringify(opts.slpResponse))));
        } else if (state === 'status' && idRes.value === 0x01) {
          socket.write(packet(0x01, data));
        } else if (state === 'login' && idRes.value === 0x00) {
          socket.write(opts.loginReplyPacket);
          socket.end();
        }
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as net.AddressInfo;
  return {
    port: addr.port,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

class StubBackend extends EventEmitter implements IBotBackend {
  public connected = false;
  constructor(
    public readonly backendType: 'mineflayer' | 'mod_bridge',
    public readonly username: string
  ) {
    super();
  }
  isConnected(): boolean {
    return this.connected;
  }
  async connect(): Promise<void> {
    this.connected = true;
  }
  async disconnect(): Promise<void> {
    this.connected = false;
  }
  async stopAll(): Promise<ActionResult> {
    return { ok: true, message: 'stopped' };
  }
  async sendChat(message: string): Promise<ActionResult> {
    return { ok: true, message };
  }
  async executeTool(name: string): Promise<ActionResult> {
    return { ok: true, message: `executed ${name}` };
  }
  getSnapshot(): BotSnapshot {
    return {
      connected: this.connected,
      backend: this.backendType,
      username: this.username,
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
      dayPhase: 'morning',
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
      recentChat: [
        { timestamp: Date.now(), sender: 'Steve', message: '嗨，今天去下矿吗？', whisper: false },
      ],
      waypoints: [],
      notes: [],
      episodes: [],
    };
  }
}

describe('WebUI Management Upgrades (Probe, Modpack Bridge, Dynamic Connection & Personas)', () => {
  it('contains syntactically valid inline JavaScript in CONTROL_PANEL_HTML', () => {
    const match = CONTROL_PANEL_HTML.match(/<script>([\s\S]*?)<\/script>/);
    expect(match).not.toBeNull();
    const script = match![1];
    expect(() => new Function(script)).not.toThrow();

    // Ensure every static getElementById() target exists in the HTML markup
    const htmlIds = new Set([...CONTROL_PANEL_HTML.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
    const referencedIds = [...script.matchAll(/getElementById\('([^']+)'\)/g)].map((m) => m[1]);
    for (const id of referencedIds) {
      expect(htmlIds.has(id)).toBe(true);
    }

    // Regression guard: connectServer/disconnectServer must call runProbe, not undefined probeServer
    expect(script).not.toContain('probeServer(');
  });

  it('supports switchable Classic (Apple+M3) and Miuix (HyperOS) UI styles without CSS modifier regressions', () => {
    expect(CONTROL_PANEL_HTML).toContain('id="uiStyleBtn"');
    expect(CONTROL_PANEL_HTML).toContain('data-ui-style="miuix"');
    expect(CONTROL_PANEL_HTML).toContain('function toggleUiStyle()');
    // Ensure Miuix overrides preserve semantic button, progress, whisper, select, compact tab, and dropzone states
    expect(CONTROL_PANEL_HTML).toContain(':root[data-ui-style="miuix"] button.btn.danger');
    expect(CONTROL_PANEL_HTML).toContain(':root[data-ui-style="miuix"] button.btn.ok');
    expect(CONTROL_PANEL_HTML).toContain(':root[data-ui-style="miuix"] .progress-fill.done');
    expect(CONTROL_PANEL_HTML).toContain(':root[data-ui-style="miuix"] .progress-fill.fail');
    expect(CONTROL_PANEL_HTML).toContain(':root[data-ui-style="miuix"] .msg-bubble.whisper');
    expect(CONTROL_PANEL_HTML).toContain(':root[data-ui-style="miuix"] select {\n      padding-right: 34px;');
    expect(CONTROL_PANEL_HTML).toContain(':root[data-ui-style="miuix"] .dropzone:hover');
    expect(CONTROL_PANEL_HTML).toContain(':root[data-ui-style="miuix"] .segmented.compact button');
    // Ensure Material 3 (Material You) third UI style and semantic modifiers are also present
    expect(CONTROL_PANEL_HTML).toContain('data-ui-style="material3"');
    expect(CONTROL_PANEL_HTML).toContain("const UI_STYLE_ORDER = ['classic', 'miuix', 'material3'];");
    expect(CONTROL_PANEL_HTML).toContain(':root[data-ui-style="material3"] button.btn.danger');
    expect(CONTROL_PANEL_HTML).toContain(':root[data-ui-style="material3"] button.btn.ok');
    expect(CONTROL_PANEL_HTML).toContain(':root[data-ui-style="material3"] .progress-fill.done');
    expect(CONTROL_PANEL_HTML).toContain(':root[data-ui-style="material3"] .progress-fill.fail');
    expect(CONTROL_PANEL_HTML).toContain(':root[data-ui-style="material3"] .msg-bubble.whisper');
    expect(CONTROL_PANEL_HTML).toContain(':root[data-ui-style="material3"] select {\n      padding-right: 34px;');
    expect(CONTROL_PANEL_HTML).toContain(':root[data-ui-style="material3"] .dropzone:hover');
    expect(CONTROL_PANEL_HTML).toContain(':root[data-ui-style="material3"] .segmented.compact button');
  });

  it('extracts readable plain text from nested Minecraft JSON kick components', () => {
    const kick = {
      text: '§cYou are trying to connect to a ',
      extra: [{ text: 'NeoForge', bold: true }, { text: ' Version: 21.1.268' }],
    };
    expect(extractMcChatText(kick)).toBe('You are trying to connect to a NeoForge Version: 21.1.268');
  });

  it('probes Minecraft servers to detect online-mode (正版验证), plugin vs NeoForge modded loader', async () => {
    // 1. Online-mode NeoForge 1.21.1 server (Encryption Request 0x01)
    const neoServer = await startFakeMcServer({
      slpResponse: {
        version: { name: '1.21.1', protocol: 767 },
        players: { max: 20, online: 2, sample: [{ name: '.BedrockFan' }] },
        description: { text: '§aMy Modded SMP' },
        forgeData: {
          fmlNetworkVersion: 3,
          mods: [{ modId: 'neoforge' }, { modId: 'create' }, { modId: 'touhou_little_maid' }],
        },
      },
      loginReplyPacket: packet(0x01, Buffer.from([0x00, 0x00, 0x00])),
    });

    // 2. Offline Paper server (Login Success 0x02)
    const paperServer = await startFakeMcServer({
      slpResponse: {
        version: { name: 'Paper 1.21.1', protocol: 767 },
        players: { max: 50, online: 1, sample: [{ name: 'Steve' }] },
        description: 'Welcome to Paper!',
      },
      loginReplyPacket: packet(0x02, Buffer.alloc(20)),
    });

    // 3. NeoForge server that hides forgeData in SLP and rejects login with version string
    const hiddenNeoServer = await startFakeMcServer({
      slpResponse: {
        version: { name: '1.21.1', protocol: 767 },
        players: { max: 10, online: 0 },
        description: 'Secret Modpack',
      },
      loginReplyPacket: packet(
        0x00,
        mcStr(
          JSON.stringify({
            text: 'You are trying to connect to a server that is running NeoForge, but you are not. Please install NeoForge Version: 21.1.268 to connect to this server.',
          })
        )
      ),
    });

    try {
      const neoProbe = await probeMinecraftServer('127.0.0.1', neoServer.port);
      expect(neoProbe.online).toBe(true);
      expect(neoProbe.onlineMode).toBe(true);
      expect(neoProbe.modded).toBe(true);
      expect(neoProbe.modLoader).toBe('neoforge');
      expect(neoProbe.modCount).toBe(3);
      expect(neoProbe.geyserDetected).toBe(true);
      expect(neoProbe.recommendedBackend).toBe('mod_bridge');

      const paperProbe = await probeMinecraftServer('127.0.0.1', paperServer.port);
      expect(paperProbe.online).toBe(true);
      expect(paperProbe.onlineMode).toBe(false);
      expect(paperProbe.modded).toBe(false);
      expect(paperProbe.modLoader).toBe('plugin');
      expect(paperProbe.recommendedBackend).toBe('mineflayer');

      const hiddenProbe = await probeMinecraftServer('127.0.0.1', hiddenNeoServer.port);
      expect(hiddenProbe.online).toBe(true);
      expect(hiddenProbe.modded).toBe(true);
      expect(hiddenProbe.modLoader).toBe('neoforge');
      expect(hiddenProbe.modLoaderVersion).toBe('21.1.268');
      expect(hiddenProbe.recommendedBackend).toBe('mod_bridge');
    } finally {
      await neoServer.close();
      await paperServer.close();
      await hiddenNeoServer.close();
    }
  });

  it('analyzes uploaded .mrpack modpack and generates pre-configured companion bridge ZIP bundle', async () => {
    const mrpackZip = createZipBuffer([
      {
        name: 'modrinth.index.json',
        content: JSON.stringify({
          formatVersion: 1,
          name: 'Create + Maid Modpack',
          dependencies: {
            minecraft: '1.21.1',
            neoforge: '21.1.268',
          },
          files: [
            { path: 'mods/create-1.21.1.jar' },
            { path: 'mods/touhou-little-maid-1.21.1.jar' },
          ],
        }),
      },
    ]);

    const analysis = analyzeModpackUpload('create-maid.mrpack', mrpackZip);
    expect(analysis.packFormat).toBe('modrinth_mrpack');
    expect(analysis.mcVersion).toBe('1.21.1');
    expect(analysis.modLoader).toBe('neoforge');
    expect(analysis.modLoaderVersion).toBe('21.1.268');
    expect(analysis.modCount).toBe(2);
    expect(analysis.supportedByMatrix).toBe(true);
    expect(analysis.javaVersion).toBe(21);

    const bundle = await generateCompanionBridgeBundle({
      loader: 'neoforge',
      mcVersion: '1.21.1',
      wsUrl: 'ws://192.168.10.40:38476/ws',
      token: 'secret-token-123',
      botUsername: 'LynnLin_beep',
    });
    expect(bundle.fileName).toBe('mc-gemini-bridge-neoforge-1.21.1.zip');
    expect(bundle.buffer.readUInt32LE(0)).toBe(0x04034b50); // Valid ZIP local file header
    expect(bundle.buffer.toString('utf8')).toContain('config/mc-gemini-bridge.json');
    expect(bundle.buffer.toString('utf8')).toContain('build-bridge.sh');
    expect(bundle.buffer.toString('utf8')).toContain('McGeminiNeoForgeBridge.java');
  });

  it('exposes dynamic connection switching, saved servers, personas, modpack upload, and shared AI prompt APIs', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-webui-mgmt-'));
    const config = loadConfig({
      daemonPort: 0,
      daemonToken: 'mgmt-token-555',
      memoryPath: path.join(tmpDir, 'memory.json'),
    });

    const manager = new ManagedBotBackend(
      config,
      (cfg) => new StubBackend(cfg.backend, cfg.mc.username)
    );
    await manager.connect();

    const receivedPrompts: Array<{ text: string; personaName?: string }> = [];
    const daemon = new BotDaemonServer({
      host: '127.0.0.1',
      port: 0,
      token: config.daemon.token,
      controller: manager,
      manager,
      promptHandler: async (text, persona) => {
        receivedPrompts.push({ text, personaName: persona?.name });
        return {
          ok: true,
          reply: `收到指令(${persona?.name ?? 'none'}): ${text}`,
          engine: 'acp',
          sessionId: 'sess_shared_123',
        };
      },
    });

    try {
      const { url } = await daemon.start();
      const headers = {
        Authorization: `Bearer ${config.daemon.token}`,
        'Content-Type': 'application/json',
      };

      // 1. Switch server & save bookmark
      const connRes = await fetch(`${url}/api/connection/connect`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          backend: 'mod_bridge',
          host: '192.168.10.40',
          port: 10091,
          username: 'LynnLin_beep',
          auth: 'microsoft',
          saveName: 'My NeoForge Server',
        }),
      });
      const connJson = (await connRes.json()) as {
        ok: boolean;
        connection: { backend: string; host: string; port: number; connected: boolean };
        servers: Array<{ name: string }>;
      };
      expect(connJson.ok).toBe(true);
      expect(connJson.connection.backend).toBe('mod_bridge');
      expect(connJson.connection.port).toBe(10091);
      expect(connJson.servers.some((s) => s.name === 'My NeoForge Server')).toBe(true);

      // 2. Disconnect current server cleanly
      const discRes = await fetch(`${url}/api/connection/disconnect`, {
        method: 'POST',
        headers,
        body: '{}',
      });
      const discJson = (await discRes.json()) as { ok: boolean; connection: { connected: boolean } };
      expect(discJson.ok).toBe(true);
      expect(discJson.connection.connected).toBe(false);

      // 3. Create & activate a custom Gemini Gem Persona, then send WebUI AI prompt
      const pRes = await fetch(`${url}/api/personas`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: '元气 JK 建筑搭子',
          prompt: '你是活力满满的二次元 MC 建筑搭子，说话带一点元气口癖。',
          activate: true,
        }),
      });
      expect((await pRes.json()).ok).toBe(true);

      const promptRes = await fetch(`${url}/api/acp/prompt`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ text: '帮我规划一座木屋！' }),
      });
      const promptJson = (await promptRes.json()) as {
        ok: boolean;
        reply: string;
        sessionId: string;
      };
      expect(promptJson.ok).toBe(true);
      expect(promptJson.sessionId).toBe('sess_shared_123');
      expect(receivedPrompts[0]).toEqual({
        text: '帮我规划一座木屋！',
        personaName: '元气 JK 建筑搭子',
      });

      // 4. Download companion bridge ZIP via HTTP endpoint
      const zipRes = await fetch(`${url}/api/mod-bridge/bundle`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ loader: 'neoforge', mcVersion: '1.21.1' }),
      });
      expect(zipRes.status).toBe(200);
      expect(zipRes.headers.get('content-type')).toBe('application/zip');
      const zipBytes = Buffer.from(await zipRes.arrayBuffer());
      expect(zipBytes.readUInt32LE(0)).toBe(0x04034b50);

      // 5. Web Gemini MCP compatibility: /.well-known/* returns 404 (not 401) and /mcp/<token> works without extra headers
      const wellKnown = await fetch(`${url}/.well-known/oauth-protected-resource`);
      expect(wellKnown.status).toBe(404);
      const badPathToken = await fetch(`${url}/mcp/wrong-token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      expect(badPathToken.status).toBe(401);
      const okPathToken = await fetch(`${url}/mcp/${config.daemon.token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-03-26',
            capabilities: {},
            clientInfo: { name: 'gemini-web-test', version: '1.0.0' },
          },
        }),
      });
      expect(okPathToken.status).toBe(200);
      expect(okPathToken.headers.get('mcp-session-id')).toBeTruthy();

      // 6. Async Bridge Build Jobs API (both .zip and cached .jar with injected mc-gemini-bridge-defaults.json)
      const cacheDir = path.join(tmpDir, 'bridge-cache');
      await fs.mkdir(cacheDir, { recursive: true });
      const fakeCompiledJar = createZipBuffer([
        { name: 'META-INF/MANIFEST.MF', content: 'Manifest-Version: 1.0\n' },
        { name: 'io/mcgemini/bridge/Test.class', content: Buffer.from([0xca, 0xfe, 0xba, 0xbe]) },
      ]);
      await fs.writeFile(
        path.join(cacheDir, 'mc-gemini-bridge-neoforge-1.21.1.jar'),
        fakeCompiledJar
      );

      // Verify appendOrReplaceZipEntries preserves existing classes and injects defaults JSON
      const patchedDirect = appendOrReplaceZipEntries(fakeCompiledJar, [
        { name: 'mc-gemini-bridge-defaults.json', content: '{"wsUrl":"ws://1.2.3.4:38476/ws"}' },
      ]);
      expect(patchedDirect.toString('utf8')).toContain('META-INF/MANIFEST.MF');
      expect(patchedDirect.toString('utf8')).toContain('mc-gemini-bridge-defaults.json');

      // Test /api/mod-bridge/env + async .jar job via daemon
      const envRes = await fetch(`${url}/api/mod-bridge/env`, { headers });
      expect(envRes.status).toBe(200);

      const jobRes = await fetch(`${url}/api/mod-bridge/jobs`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          format: 'jar',
          loader: 'neoforge',
          mcVersion: '1.21.1',
          wsUrl: 'ws://192.168.10.40:38476/ws',
          botUsername: 'LynnLin_beep',
        }),
      });
      expect(jobRes.status).toBe(202);
      const jobStart = (await jobRes.json()) as { ok: boolean; job: { id: string } };
      expect(jobStart.ok).toBe(true);

      // Poll until completed (cache hit finishes almost immediately)
      let jobState: { status: string; progress: number; cacheHit: boolean; downloadUrl: string | null } | null = null;
      for (let i = 0; i < 20; i++) {
        const pollRes = await fetch(`${url}/api/mod-bridge/jobs/${jobStart.job.id}`, { headers });
        const pollJson = (await pollRes.json()) as {
          job: { status: string; progress: number; cacheHit: boolean; downloadUrl: string | null };
        };
        jobState = pollJson.job;
        if (jobState.status === 'completed' || jobState.status === 'failed') break;
        await new Promise((r) => setTimeout(r, 30));
      }
      expect(jobState?.status).toBe('completed');
      expect(jobState?.progress).toBe(100);
      expect(jobState?.cacheHit).toBe(true);
      expect(jobState?.downloadUrl).toBeTruthy();

      const dlJarRes = await fetch(`${url}${jobState!.downloadUrl}`, { headers });
      expect(dlJarRes.status).toBe(200);
      expect(dlJarRes.headers.get('content-type')).toBe('application/java-archive');
      const dlJarBuf = Buffer.from(await dlJarRes.arrayBuffer());
      expect(dlJarBuf.readUInt32LE(0)).toBe(0x04034b50);
      expect(dlJarBuf.toString('utf8')).toContain('mc-gemini-bridge-defaults.json');

      // 7. Live Activity Log Bus (/api/logs) & enriched /telemetry
      const logsRes = await fetch(`${url}/api/logs`, { headers });
      expect(logsRes.status).toBe(200);
      const logsJson = (await logsRes.json()) as {
        ok: boolean;
        logs: Array<{ scope: string; level: string; message: string }>;
        uptimeSec: number;
      };
      expect(logsJson.ok).toBe(true);
      expect(typeof logsJson.uptimeSec).toBe('number');
      expect(logsJson.logs.some((l) => l.scope === 'connection')).toBe(true);
      expect(logsJson.logs.some((l) => l.scope === 'ai')).toBe(true);

      const connOnlyRes = await fetch(`${url}/api/logs?scope=connection`, { headers });
      const connOnlyJson = (await connOnlyRes.json()) as {
        logs: Array<{ scope: string }>;
      };
      expect(connOnlyJson.logs.length).toBeGreaterThan(0);
      expect(connOnlyJson.logs.every((l) => l.scope === 'connection')).toBe(true);

      const telRes = await fetch(`${url}/telemetry`, { headers });
      const telJson = (await telRes.json()) as {
        telemetry: { uptimeSec: number; mcpTotalCalls: number; activeAiPrompts: number };
      };
      expect(typeof telJson.telemetry.uptimeSec).toBe('number');
      expect(typeof telJson.telemetry.mcpTotalCalls).toBe('number');
      expect(telJson.telemetry.activeAiPrompts).toBe(0);

      const clearRes = await fetch(`${url}/api/logs`, { method: 'DELETE', headers });
      expect((await clearRes.json()).ok).toBe(true);

      // Also verify BridgeBuildManager ZIP job completes at 100%
      const zipBuilder = new BridgeBuildManager({ cacheDir });
      const zipJob = zipBuilder.startJob({
        format: 'zip',
        loader: 'neoforge',
        mcVersion: '1.21.1',
        wsUrl: 'ws://192.168.10.40:38476/ws',
        token: 'tok',
        botUsername: 'LynnLin_beep',
      });
      let zDone = zipBuilder.getJob(zipJob.id);
      for (let i = 0; i < 20 && zDone?.status !== 'completed'; i++) {
        await new Promise((r) => setTimeout(r, 30));
        zDone = zipBuilder.getJob(zipJob.id);
      }
      expect(zDone?.status).toBe('completed');
      expect(zDone?.progress).toBe(100);
      expect(zipBuilder.getJobArtifact(zipJob.id)?.fileName).toBe('mc-gemini-bridge-neoforge-1.21.1.zip');
    } finally {
      await daemon.stop();
      await manager.disconnect();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
