import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import type { AppConfig } from '../config.js';
import { BotController } from '../bot/bot-controller.js';
import { isStopFastCommand, tryHandleFastCommand } from '../bot/fast-commands.js';
import { formatSnapshotCompact } from '../bot/perception.js';
import { ModBridgeController } from '../bridge/mod-bridge-controller.js';
import { ManagedBotBackend } from '../daemon/connection-manager.js';
import { BotDaemonServer, type WebPromptResult } from '../daemon/server.js';
import type { BotEvent, IBotBackend } from '../types.js';
import { isAgyCommand } from './agy.js';
import { AcpClient } from './client.js';
import { FallbackPlanner, type PlannerTelemetry } from './fallback-planner.js';
import type { AcpMcpServer, AcpSessionUpdateParams } from './protocol.js';
import {
  buildAutonomousTickPrompt,
  buildBootstrapPrompt,
  buildEventBatchPrompt,
  buildResumePrompt,
} from './prompt-builder.js';

const PRIORITY_RANK: Record<BotEvent['priority'], number> = {
  low: 0,
  normal: 1,
  high: 2,
  urgent: 3,
};

const IGNORED_AUTOMATIC_EVENTS = new Set([
  'error',
  'end',
  'kicked',
  'auth_required',
  'auto_login',
  'mod_bridge_disconnected',
]);

export interface BridgeOptions {
  config: AppConfig;
  controller?: IBotBackend;
  mcpCommand?: { command: string; args: string[] };
  enableRepl?: boolean;
  logger?: (line: string) => void;
}

/**
 * Full-stack ACP <-> Minecraft coordinator supporting both Mineflayer (vanilla/plugin)
 * and ModBridge (Fabric/NeoForge modpacks).
 */
export class AcpMinecraftBridge {
  public readonly controller: IBotBackend;
  public readonly manager: ManagedBotBackend | null;
  public readonly daemon: BotDaemonServer;
  public readonly acp: AcpClient;
  private readonly fallbackPlanner: FallbackPlanner;
  private readonly telemetry: PlannerTelemetry = {
    lastEngine: null,
    lastLatencyMs: null,
    lastAt: null,
    lastError: null,
    totalTurns: 0,
    fallbackTurns: 0,
    fastCommandHits: 0,
  };

  private eventQueue: BotEvent[] = [];
  private pendingConnectEvents: BotEvent[] = [];
  private initialSpawnWindowOpen = false;
  private debounceTimer: NodeJS.Timeout | null = null;
  private autonomousTimer: NodeJS.Timeout | null = null;
  private processingTurn = false;
  private requestEpoch = 0;
  private started = false;
  private shuttingDown = false;
  private acpStreamsWired = false;
  private repl: readline.Interface | null = null;
  private readonly logFn: (line: string) => void;
  private readonly botEventListener: (event: BotEvent) => void;

  constructor(private readonly options: BridgeOptions) {
    this.logFn = options.logger ?? ((line) => console.log(line));
    this.botEventListener = (event: BotEvent) => this.onBotEvent(event);
    this.fallbackPlanner = new FallbackPlanner(options.config);
    if (options.controller) {
      this.controller = options.controller;
      this.manager = options.controller instanceof ManagedBotBackend ? options.controller : null;
    } else {
      this.manager = new ManagedBotBackend(options.config);
      this.controller = this.manager;
    }
    this.daemon = new BotDaemonServer({
      host: options.config.daemon.host,
      port: options.config.daemon.port,
      token: options.config.daemon.token,
      corsOrigin: options.config.daemon.corsOrigin,
      mcpSessionMode: options.config.mcpHttp.sessionMode,
      mcpFixedSessionId: options.config.mcpHttp.fixedSessionId,
      geyserPrefix: options.config.mc.geyserPrefix,
      controller: this.controller,
      manager: this.manager ?? undefined,
      promptHandler: (text, persona) => this.sendWebPrompt(text, persona),
      telemetryProvider: () => ({
        ...this.telemetry,
        acpSessionId: this.acp.currentSessionId,
        acpSessionResumed: this.acp.wasResumed,
        acpAgentName:
          this.acp.agentInfo?.agentInfo?.name ?? this.options.config.acp.agentCommand,
        acpAgentVersion: this.acp.agentInfo?.agentInfo?.version ?? null,
        acpIsAgy: isAgyCommand(this.options.config.acp.agentCommand),
      }),
    });
    this.acp = new AcpClient({
      command: options.config.acp.agentCommand,
      args: options.config.acp.agentArgs,
      cwd: options.config.acp.sessionCwd,
      persistSession: options.config.acp.persistSession,
      sessionId: options.config.acp.sessionId,
      sessionFilePath: options.config.acp.sessionFilePath,
      allowUnsafeTools: options.config.acp.allowUnsafeTools,
      promptTimeoutMs: options.config.acp.promptTimeoutMs,
      onLog: (level, msg) => {
        if (level === 'debug' && !process.env.DEBUG) return;
        this.logFn(`[ACP][${level.toUpperCase()}] ${msg}`);
      },
    });
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    this.shuttingDown = false;

    try {
      // 1. Start local Bot Control Daemon first so MCP server can reach it immediately
      const { url } = await this.daemon.start();
      this.logFn(`[Daemon] Listening at ${url}`);
      this.logFn(`[Web Panel] Open ${url}/?token=${this.daemon.token} in your browser`);
      this.logFn(`[Web/Remote MCP] Streamable HTTP endpoint: ${url}/mcp (Bearer token or ?token=...)`);

      // 2. Wire Bot events -> ACP prompt queue
      this.controller.on('bot_event', this.botEventListener);

      // 3. Connect selected Minecraft backend (Mineflayer OR ModBridge WebSocket server)
      const underlying =
        this.controller instanceof ManagedBotBackend
          ? this.controller.activeBackend
          : this.controller;
      if (underlying instanceof ModBridgeController) {
        await this.controller.connect();
        this.logFn(
          `[ModBridge] Listening for Fabric/NeoForge companion mod at ${underlying.wsUrl}`
        );
        this.logFn(`[ModBridge] Auth Token: ${underlying.token}`);
      } else {
        this.logFn(
          `[MC] Connecting as "${this.options.config.mc.username}" to ${this.options.config.mc.host}:${this.options.config.mc.port} (${this.options.config.mc.auth}, profile=${this.options.config.mc.profile})...`
        );
        await this.controller.connect();
        this.initialSpawnWindowOpen = true;
        try {
          await this.waitForInitialSpawn(6000);
        } finally {
          this.initialSpawnWindowOpen = false;
        }
      }

      // 4. Spawn Gemini CLI via ACP and pass our Minecraft MCP server
      this.wireAcpStreams();
      const mcpServerDef = this.buildMcpServerDefinition(url, this.daemon.token);
      const { sessionId, resumed } = await this.acp.start([mcpServerDef]);

      // 5. Send bootstrap (new session) or lightweight resume sync (reused session window)
      const snapshot = this.controller.getSnapshot();
      const initialPrompt = resumed
        ? buildResumePrompt(this.options.config, snapshot)
        : buildBootstrapPrompt(this.options.config, snapshot);
      this.logFn(
        resumed
          ? `[ACP] Resumed persistent session window (${sessionId}); sending reconnect sync...`
          : `[ACP] Sending bootstrap instructions to Gemini (session=${sessionId})...`
      );
      await this.runAcpTurn(initialPrompt, false);

      // If the bot/mod connected while the ACP handshake/bootstrap was still in
      // flight, deliver those events now that the session can consume them.
      if (this.pendingConnectEvents.length > 0) {
        const pending = this.pendingConnectEvents.splice(0);
        if (this.controller.isConnected() && !this.shuttingDown) {
          for (const event of pending) this.enqueueEvent(event);
        }
      }

      // 6. Optional periodic autonomous tick
      const tickSec = this.options.config.acp.autonomousTickSec;
      if (tickSec > 0) {
        this.autonomousTimer = setInterval(() => {
          const snap = this.controller.getSnapshot();
          if (!this.processingTurn && this.controller.isConnected() && !snap.activeTask) {
            void this.runAcpTurn(
              buildAutonomousTickPrompt(snap, this.options.config.mc.geyserPrefix),
              false
            );
          }
        }, tickSec * 1000);
      }

      // 7. Optional interactive terminal REPL
      if (this.options.enableRepl) {
        this.startRepl();
      }
    } catch (err) {
      // Never leave daemon/controller/listeners running if startup fails partway.
      await this.stop();
      throw err;
    }
  }

  async stop(): Promise<void> {
    this.shuttingDown = true;
    this.controller.off('bot_event', this.botEventListener);
    this.pendingConnectEvents = [];
    this.eventQueue = [];
    this.initialSpawnWindowOpen = false;
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.autonomousTimer) {
      clearInterval(this.autonomousTimer);
      this.autonomousTimer = null;
    }
    if (this.repl) {
      this.repl.close();
      this.repl = null;
    }
    await this.acp.stop();
    await this.controller.disconnect();
    await this.daemon.stop();
    this.started = false;
  }

  getTelemetry(): PlannerTelemetry {
    return { ...this.telemetry };
  }

  invalidateInFlightTurns(reason = 'Cancelled'): void {
    this.requestEpoch += 1;
    this.acp.cancelCurrentTurn();
    this.logFn(`[ACP] Invalidated stale turns (epoch=${this.requestEpoch}: ${reason})`);
  }

  async sendManualPrompt(text: string): Promise<void> {
    await this.sendWebPrompt(text, null);
  }

  async sendWebPrompt(
    text: string,
    persona?: { name: string; prompt: string } | null
  ): Promise<WebPromptResult> {
    const snap = this.controller.getSnapshot();
    const parts = [
      persona
        ? `【当前启用人格/Gem：${persona.name}】请严格遵循以下人格设定回复与行动：${persona.prompt}`
        : null,
      `【WebUI/终端操作员指令】${text}`,
      '',
      formatSnapshotCompact(snap, this.options.config.mc.geyserPrefix),
    ].filter((v): v is string => v !== null);
    return this.runAcpTurn(parts.join('\n'), true, []);
  }

  private buildMcpServerDefinition(daemonUrl: string, token: string): AcpMcpServer {
    if (!this.options.mcpCommand && this.options.config.acp.mcpTransport === 'http') {
      const cleanBase = daemonUrl.replace(/\/+$/, '');
      return {
        type: 'http',
        name: 'minecraft',
        url: `${cleanBase}/mcp`,
        headers: [{ name: 'Authorization', value: `Bearer ${token}` }],
      };
    }

    if (this.options.mcpCommand) {
      return {
        name: 'minecraft',
        command: this.options.mcpCommand.command,
        args: this.options.mcpCommand.args,
        env: [
          { name: 'MC_DAEMON_URL', value: daemonUrl },
          { name: 'MC_DAEMON_TOKEN', value: token },
        ],
      };
    }

    const thisFile = fileURLToPath(import.meta.url);
    const srcOrDistDir = path.resolve(path.dirname(thisFile), '..');
    const isTsRuntime = thisFile.endsWith('.ts');
    const cliEntry = path.join(srcOrDistDir, isTsRuntime ? 'cli.ts' : 'cli.js');

    return {
      name: 'minecraft',
      command: process.execPath,
      args: isTsRuntime
        ? ['--import', 'tsx', cliEntry, 'mcp', '--daemon']
        : [cliEntry, 'mcp', '--daemon'],
      env: [
        { name: 'MC_DAEMON_URL', value: daemonUrl },
        { name: 'MC_DAEMON_TOKEN', value: token },
      ],
    };
  }

  private waitForInitialSpawn(timeoutMs: number): Promise<void> {
    if (this.controller.isConnected()) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.controller.off('bot_event', onEvent);
        resolve();
      }, timeoutMs);
      const onEvent = (ev: BotEvent) => {
        if (ev.type === 'spawn') {
          clearTimeout(timer);
          this.controller.off('bot_event', onEvent);
          resolve();
        }
      };
      this.controller.on('bot_event', onEvent);
    });
  }

  private wireAcpStreams(): void {
    if (this.acpStreamsWired) return;
    this.acpStreamsWired = true;
    this.acp.on('update', (payload: AcpSessionUpdateParams) => {
      const u = payload.update;
      if (u.sessionUpdate === 'tool_call') {
        this.logFn(`[Gemini -> Tool] ${u.title ?? u.toolCallId ?? 'unknown'}`);
      } else if (u.sessionUpdate === 'tool_call_update' && u.status === 'completed') {
        this.logFn(`[Tool Done] ${u.title ?? u.toolCallId ?? 'tool'}`);
      } else if (u.sessionUpdate === 'agent_message_chunk' && u.content?.text) {
        process.stdout.write(u.content.text);
      }
    });

    this.acp.on('exit', ({ code, signal }: { code: number | null; signal: string | null }) => {
      if (!this.shuttingDown) {
        this.logFn(`[ACP] Agent process exited unexpectedly (code=${code}, signal=${signal}).`);
      }
    });

    this.acp.on('error', (err: Error) => {
      this.logFn(`[ACP][ERROR] Agent process error: ${err.message}`);
    });
  }

  private onBotEvent(event: BotEvent): void {
    this.logFn(`[MC Event][${event.type}] ${event.summary}`);
    if (event.type === 'mod_bridge_connected') {
      // The companion mod normally connects after `npm start`. If the ACP session
      // is not ready yet, remember this so bootstrap can deliver it afterwards.
      if (this.shuttingDown) return;
      if (this.acp.currentSessionId) this.enqueueEvent(event);
      else this.pendingConnectEvents.push(event);
      return;
    }
    if (event.type === 'spawn') {
      // Initial Mineflayer spawn is included in the bootstrap snapshot. A later
      // spawn means the bot reconnected (or connected after the spawn timeout),
      // so tell the already-running ACP session instead of silently ignoring it.
      if (this.options.config.backend !== 'mineflayer' || this.initialSpawnWindowOpen) return;
      if (this.shuttingDown) return;
      if (this.acp.currentSessionId) this.enqueueEvent(event);
      else this.pendingConnectEvents.push(event);
      return;
    }
    if (IGNORED_AUTOMATIC_EVENTS.has(event.type)) {
      return;
    }

    // 0ms fast-path shortcut commands (stop/follow/guard/status/store/sleep/gear)
    if (
      this.options.config.mc.fastCommands &&
      (event.type === 'chat' || event.type === 'whisper')
    ) {
      const sender = String(event.payload.sender ?? '');
      const message = String(event.payload.message ?? '');
      if (sender && message) {
        void this.handleFastCommandOrQueue(event, sender, message);
        return;
      }
    }

    this.enqueueEvent(event);
  }

  private async handleFastCommandOrQueue(
    event: BotEvent,
    sender: string,
    message: string
  ): Promise<void> {
    try {
      // Invalidate stale ACP turns immediately before awaiting stopAll() so a
      // finishing turn cannot slip through while stop is still in flight.
      if (isStopFastCommand(message)) {
        this.invalidateInFlightTurns('0ms fast stop command');
      }
      const fast = await tryHandleFastCommand(this.controller, sender, message, {
        whisper: event.type === 'whisper',
      });
      if (fast.handled) {
        this.telemetry.fastCommandHits += 1;
        this.telemetry.lastEngine = 'fast_command';
        this.telemetry.lastLatencyMs = 0;
        this.telemetry.lastAt = Date.now();
        this.logFn(`[FastCmd][0ms] ${sender}: "${message}" -> ${fast.command}`);
        return;
      }
    } catch (err) {
      this.logFn(
        `[FastCmd][ERROR] ${err instanceof Error ? err.message : String(err)}`
      );
    }
    this.enqueueEvent(event);
  }

  private enqueueEvent(event: BotEvent): void {
    // Ignore low-priority join/leave noise if a task is actively running
    if (event.priority === 'low' && this.processingTurn) {
      return;
    }

    this.eventQueue.push(event);
    if (this.eventQueue.length > 20) {
      this.eventQueue.splice(0, this.eventQueue.length - 20);
    }

    const delayMs = event.priority === 'urgent' ? 50 : 450;
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.flushEventQueue();
    }, delayMs);
  }

  private async flushEventQueue(): Promise<void> {
    if (this.shuttingDown || this.processingTurn) return;
    if (this.eventQueue.length === 0) return;

    const batch = this.eventQueue.splice(0, this.eventQueue.length);
    batch.sort((a, b) => PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority]);
    const hasChatEvent = batch.some((e) => e.type === 'chat' || e.type === 'whisper');
    const prompt = buildEventBatchPrompt(
      batch,
      this.controller.getSnapshot(),
      this.options.config.mc.geyserPrefix
    );
    await this.runAcpTurn(prompt, hasChatEvent, batch);
  }

  private async runAcpTurn(
    prompt: string,
    allowChatFallback: boolean,
    sourceEvents: BotEvent[] = []
  ): Promise<WebPromptResult> {
    if (this.processingTurn || this.shuttingDown) {
      return {
        ok: false,
        reply: 'AI 当前正在处理上一条指令，请稍候再试。',
        sessionId: this.acp.currentSessionId,
      };
    }
    this.processingTurn = true;
    const myEpoch = this.requestEpoch;
    const startedAt = Date.now();
    this.telemetry.totalTurns += 1;

    try {
      if (!this.acp.currentSessionId) {
        throw new Error('ACP session is not active');
      }
      const result = await this.acp.prompt(prompt);
      if (myEpoch !== this.requestEpoch) {
        this.logFn('[ACP] Discarded stale ACP response after newer interruption.');
        return {
          ok: false,
          reply: '该回合已被更新的急停/指令取消。',
          engine: 'acp',
          sessionId: this.acp.currentSessionId,
        };
      }

      this.telemetry.lastEngine = 'acp';
      this.telemetry.lastLatencyMs = Date.now() - startedAt;
      this.telemetry.lastAt = Date.now();
      this.telemetry.lastError = null;

      if (result.text) {
        this.logFn('');
      }

      if (
        allowChatFallback &&
        this.options.config.acp.autoChatFallback &&
        !result.calledChatTool &&
        result.text &&
        this.controller.isConnected()
      ) {
        const cleaned = result.text
          .replace(/```[\s\S]*?```/g, '')
          .replace(/[*_`#>-]/g, '')
          .replace(/\s+/g, ' ')
          .trim();
        if (cleaned && cleaned !== '保持待机' && cleaned.length <= 220) {
          await this.controller.sendChat(cleaned).catch(() => undefined);
        }
      }
      return {
        ok: true,
        reply: result.text || (result.toolCalls.length > 0 ? `已执行工具：${result.toolCalls.join(', ')}` : '已执行完毕。'),
        engine: 'acp',
        toolCalls: result.toolCalls,
        sessionId: this.acp.currentSessionId,
      };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      this.telemetry.lastError = errMsg;
      this.logFn(`[ACP][WARN] Primary ACP turn failed (${errMsg}), engaging fallback chain...`);

      if (myEpoch === this.requestEpoch && !this.shuttingDown) {
        const snap = this.controller.getSnapshot();
        const decision = await this.fallbackPlanner.plan(prompt, sourceEvents, snap);
        if (decision && myEpoch === this.requestEpoch) {
          this.telemetry.fallbackTurns += 1;
          this.telemetry.lastEngine = decision.engine;
          this.telemetry.lastLatencyMs = Date.now() - startedAt;
          this.telemetry.lastAt = Date.now();
          this.logFn(`[Fallback][${decision.engine}] Executing ${decision.toolCalls.length} tool(s).`);
          await this.fallbackPlanner.executeDecision(
            this.controller,
            decision,
            () => myEpoch !== this.requestEpoch || this.shuttingDown
          );
          return {
            ok: true,
            reply:
              decision.say ||
              `已通过回退引擎 (${decision.engine}) 执行：${decision.toolCalls.map((t) => t.name).join(', ')}`,
            engine: decision.engine,
            toolCalls: decision.toolCalls.map((t) => t.name),
            sessionId: this.acp.currentSessionId,
          };
        }
      }
      return {
        ok: false,
        reply: `执行失败：${errMsg}`,
        sessionId: this.acp.currentSessionId,
      };
    } finally {
      this.processingTurn = false;
      if (this.eventQueue.length > 0 && !this.shuttingDown) {
        void this.flushEventQueue();
      }
    }
  }

  private startRepl(): void {
    this.logFn(
      '[REPL] 输入任意指令发给 Gemini，或使用: /status | /say <消息> | /stop | /quit'
    );
    this.repl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      prompt: 'mc-acp> ',
    });
    this.repl.prompt();
    this.repl.on('line', async (line) => {
      const input = line.trim();
      if (!input) {
        this.repl?.prompt();
        return;
      }
      if (input === '/quit' || input === '/exit') {
        await this.stop();
        process.exit(0);
      } else if (input === '/status') {
        this.logFn(formatSnapshotCompact(this.controller.getSnapshot()));
      } else if (input === '/stop') {
        const res = await this.controller.stopAll();
        this.invalidateInFlightTurns('REPL /stop');
        this.logFn(`[STOP] ${res.message}`);
      } else if (input.startsWith('/say ')) {
        const msg = input.slice(5).trim();
        const res = await this.controller.sendChat(msg);
        this.logFn(`[CHAT] ${res.message}`);
      } else {
        await this.sendManualPrompt(input);
      }
      this.repl?.prompt();
    });
  }
}
