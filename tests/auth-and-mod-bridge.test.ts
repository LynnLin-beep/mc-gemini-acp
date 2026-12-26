import { describe, expect, it } from 'vitest';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { EventEmitter } from 'node:events';
import type { Bot } from 'mineflayer';
import { Vec3 } from 'vec3';
import { BotController, redactCommandSecrets } from '../src/bot/bot-controller.js';
import { resolveBlockAliases } from '../src/bot/skills.js';
import { ModBridgeController } from '../src/bridge/mod-bridge-controller.js';
import {
  buildVersionPromptHint,
  compareMcVersion,
  SUPPORTED_MOD_VERSION_MATRIX,
} from '../src/bridge/version-compat.js';
import { loadConfig } from '../src/config.js';
import { BotDaemonServer } from '../src/daemon/server.js';
import { BotDaemonClient } from '../src/daemon/client.js';
import type { BotEvent } from '../src/types.js';

function createAuthMockBot(): Bot & { sentChats: string[] } {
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
    time: { timeOfDay: 1000 },
    experience: { level: 0 },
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

describe('Microsoft Auth Cache & Plugin Auto-Login', () => {
  it('auto-creates profilesFolder for Microsoft auth and redacts passwords safely', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-auth-cache-'));
    const cacheDir = path.join(tmpDir, 'custom-msa-cache');
    const mockBot = createAuthMockBot();

    const config = loadConfig({
      auth: 'microsoft',
      profilesFolder: cacheDir,
      autoLoginPassword: 'SuperSecretPassword99',
      autoRegister: true,
      autoLoginDelayMs: 5000,
      memoryPath: path.join(tmpDir, 'memory.json'),
    });

    const controller = new BotController({
      config,
      botFactory: () => mockBot,
    });

    const events: BotEvent[] = [];
    controller.on('bot_event', (ev) => events.push(ev));

    try {
      await controller.connect();
      // Directory should have been created automatically
      const stat = await fs.stat(cacheDir);
      expect(stat.isDirectory()).toBe(true);

      mockBot.emit('spawn');
      // Simulate AuthMe register prompt
      mockBot.emit('messagestr', '请先注册账号: /register <密码> <确认密码>');
      expect(mockBot.sentChats).toContain('/register SuperSecretPassword99 SuperSecretPassword99');

      // Simulate AuthMe login prompt after cooldown check
      expect(redactCommandSecrets('/login SuperSecretPassword99', 'SuperSecretPassword99')).toBe(
        '/login ***'
      );

      // Ensure plaintext password NEVER appears in any emitted event
      const serializedEvents = JSON.stringify(events);
      expect(serializedEvents).not.toContain('SuperSecretPassword99');
      expect(serializedEvents).toContain('/register *** ***');

      // Simulate login success
      mockBot.emit('messagestr', '登录成功，欢迎回来！');
      const authEvents = events.filter((e) => e.type === 'auto_login');
      expect(authEvents.some((e) => e.payload.status === 'authenticated')).toBe(true);
    } finally {
      await controller.disconnect();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('triggers proactive auto-login after spawn delay when server sends no prompt', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-autologin-timer-'));
    const mockBot = createAuthMockBot();

    const config = loadConfig({
      autoLoginPassword: 'MyPassword42',
      autoLoginCommand: '/l {password}',
      autoLoginDelayMs: 250,
      memoryPath: path.join(tmpDir, 'memory.json'),
    });

    const controller = new BotController({
      config,
      botFactory: () => mockBot,
    });

    try {
      await controller.connect();
      mockBot.emit('spawn');
      await new Promise((r) => setTimeout(r, 400));
      expect(mockBot.sentChats).toEqual(['/l MyPassword42']);
    } finally {
      await controller.disconnect();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Modpack WebSocket Bridge (ModBridgeController + Daemon)', () => {
  it('authenticates RFC 6455 WebSocket mod client, syncs modded state, routes custom mod actions and waypoints', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-modbridge-test-'));
    const config = loadConfig({
      backend: 'mod_bridge',
      profile: 'strict_survival',
      modBridgeHost: '127.0.0.1',
      modBridgePort: 0,
      modBridgeToken: 'mod-bridge-secret-token',
      daemonHost: '127.0.0.1',
      daemonPort: 0,
      daemonToken: 'daemon-secret-token',
      memoryPath: path.join(tmpDir, 'memory.json'),
    });

    const bridgeController = new ModBridgeController(config);
    const daemon = new BotDaemonServer({
      host: '127.0.0.1',
      port: 0,
      token: config.daemon.token,
      controller: bridgeController,
    });

    const receivedEvents: BotEvent[] = [];
    bridgeController.on('bot_event', (ev) => receivedEvents.push(ev));

    let ws: WebSocket | null = null;
    try {
      await bridgeController.connect();
      const { url: daemonUrl } = await daemon.start();
      const daemonClient = new BotDaemonClient({
        baseUrl: daemonUrl,
        token: config.daemon.token,
      });

      // 1. Wrong token should be rejected during WebSocket handshake
      await expect(
        new Promise<void>((resolve, reject) => {
          const badWs = new WebSocket(`${bridgeController.wsUrl}?token=invalid`);
          badWs.onopen = () => {
            badWs.close();
            resolve();
          };
          badWs.onerror = () => reject(new Error('rejected'));
        })
      ).rejects.toThrow('rejected');

      // 2. Authorized companion mod connects over real RFC 6455 WebSocket
      const forwardedTools: Array<{ tool: string; args: Record<string, unknown> }> = [];
      let welcomeReceived = false;

      ws = new WebSocket(`${bridgeController.wsUrl}?token=${config.modBridge.token}`);
      await new Promise<void>((resolve, reject) => {
        ws!.onopen = () => {
          ws!.send(
            JSON.stringify({
              type: 'hello',
              protocolVersion: 1,
              modLoader: 'fabric',
              mcVersion: '1.21.1',
              username: 'CreateBot',
              mods: [
                { id: 'create', name: 'Create', version: '6.0.0' },
                { id: 'ae2', name: 'Applied Energistics 2', version: '19.0.0' },
              ],
              customActions: ['create_inspect_stress'],
            })
          );
        };
        ws!.onerror = (err) => reject(err);
        ws!.onmessage = (ev) => {
          const msg = JSON.parse(String(ev.data));
          if (msg.type === 'welcome') {
            welcomeReceived = true;
            ws!.send(
              JSON.stringify({
                type: 'state_update',
                state: {
                  username: 'CreateBot',
                  health: 19,
                  food: 18,
                  dimension: 'minecraft:overworld',
                  position: { x: 42, y: 70, z: -18 },
                  heldItem: 'create:wrench',
                  inventory: [
                    {
                      name: 'create:andesite_alloy',
                      displayName: 'Andesite Alloy',
                      count: 24,
                      slot: 0,
                    },
                  ],
                },
              })
            );
            resolve();
            return;
          }
          if (msg.type === 'get_state') {
            ws!.send(
              JSON.stringify({
                type: 'state_update',
                requestId: msg.requestId,
                state: { position: { x: 42, y: 70, z: -18 } },
              })
            );
            return;
          }
          if (msg.type === 'execute_action') {
            forwardedTools.push({ tool: msg.tool, args: msg.args });
            ws!.send(
              JSON.stringify({
                type: 'action_result',
                requestId: msg.requestId,
                ok: true,
                message: `Mod executed ${msg.tool}`,
                data: { stressCapacity: 1024, stressUsed: 256 },
              })
            );
          }
        };
      });

      await new Promise((r) => setTimeout(r, 80));
      expect(welcomeReceived).toBe(true);
      expect(bridgeController.isConnected()).toBe(true);

      // 3. Query mods & state via BotDaemonClient
      const modsRes = await daemonClient.callTool('mc_list_mods', {});
      expect(modsRes.ok).toBe(true);
      expect((modsRes.data as { mods: Array<{ id: string }> }).mods.map((m) => m.id)).toContain(
        'create'
      );

      const state = await daemonClient.getState();
      expect(state.backend).toBe('mod_bridge');
      expect(state.modLoader).toBe('fabric');
      expect(state.heldItem).toBe('create:wrench');
      expect(state.inventory[0].name).toBe('create:andesite_alloy');

      // 4. Custom mod action routed over WebSocket and returned cleanly
      const customRes = await daemonClient.callTool('mc_mod_action', {
        action: 'create_inspect_stress',
        params: { x: 42, y: 70, z: -17 },
      });
      expect(customRes.ok).toBe(true);
      expect((customRes.data as { stressCapacity: number }).stressCapacity).toBe(1024);

      // 5. Local waypoint save + go_to_waypoint translates into mc_go_to forwarded to Mod
      await daemonClient.callTool('mc_save_waypoint', { name: 'factory' });
      const goWp = await daemonClient.callTool('mc_go_to_waypoint', { name: 'factory' });
      expect(goWp.ok).toBe(true);
      expect(forwardedTools.some((t) => t.tool === 'mc_go_to' && t.args.x === 42)).toBe(true);

      // 6. Mod pushes live chat event -> captured by ModBridgeController
      ws.send(
        JSON.stringify({
          type: 'event',
          eventType: 'chat',
          priority: 'high',
          summary: '[公屏聊天] Alex: 机械动力水车建好没？',
          payload: { sender: 'Alex', message: '机械动力水车建好没？', whisper: false },
        })
      );
      await new Promise((r) => setTimeout(r, 80));
      expect(receivedEvents.some((e) => e.type === 'chat' && e.summary.includes('机械动力'))).toBe(
        true
      );
    } finally {
      ws?.close();
      await bridgeController.disconnect();
      await daemon.stop();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Multi-Version Compatibility & Mod Bridge Version Matrix', () => {
  it('adapts block aliases and prompt hints across MC 1.16.5 ~ 1.21.4', () => {
    expect(compareMcVersion('1.20.1', '1.21.1')).toBeLessThan(0);
    expect(compareMcVersion('1.21.4', '1.21.1')).toBeGreaterThan(0);

    // Pre-1.17 has no deepslate ores; 1.20.1+ includes them
    expect(resolveBlockAliases('iron_ore', '1.16.5')).toEqual(['iron_ore']);
    expect(resolveBlockAliases('iron_ore', '1.20.1')).toEqual(['iron_ore', 'deepslate_iron_ore']);

    // 1.20.1 uses grass instead of short_grass
    expect(resolveBlockAliases('short_grass', '1.20.1')).toContain('grass');
    expect(resolveBlockAliases('grass', '1.21.1')).toContain('short_grass');

    const hint1201 = buildVersionPromptHint('1.20.1', 'forge');
    expect(hint1201).toContain('1.20.1');
    expect(hint1201).toContain('forge');
    expect(hint1201).toContain('低于 1.21');
  });

  it('has matching Gradle version property files on disk for every advertised mod-bridge loader & version', async () => {
    const projectRoot = path.resolve(import.meta.dirname, '..');
    for (const entry of SUPPORTED_MOD_VERSION_MATRIX) {
      for (const loader of entry.loaders) {
        const propsFile = path.join(
          projectRoot,
          'mod-bridge',
          loader,
          'versions',
          `${entry.mcVersion}.properties`
        );
        const content = await fs.readFile(propsFile, 'utf8');
        expect(content).toContain(`minecraft_version=${entry.mcVersion}`);
        expect(content).toContain(`java_version=${entry.javaVersion}`);
      }
    }
  });
});

