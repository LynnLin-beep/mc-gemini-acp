import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import readline from 'node:readline';
import {
  ACP_PROTOCOL_VERSION,
  isJsonRpcNotification,
  isJsonRpcRequest,
  isJsonRpcResponse,
  type AcpInitializeResult,
  type AcpMcpServerStdio,
  type AcpNewSessionResult,
  type AcpPromptResult,
  type AcpRequestPermissionParams,
  type AcpRequestPermissionResult,
  type AcpSessionUpdateParams,
  type JsonRpcMessage,
  type JsonRpcRequest,
} from './protocol.js';

export interface AcpClientOptions {
  command: string;
  args: string[];
  cwd: string;
  env?: NodeJS.ProcessEnv;
  allowUnsafeTools?: boolean;
  promptTimeoutMs?: number;
  onLog?: (level: 'info' | 'warn' | 'error' | 'debug', message: string) => void;
}

export interface AcpTurnResult {
  stopReason: string;
  text: string;
  toolCalls: string[];
  calledChatTool: boolean;
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer?: NodeJS.Timeout;
}

/**
 * Spec-compliant Agent Client Protocol (ACP v1) JSON-RPC 2.0 client over stdio.
 * Spawns Gemini CLI (`gemini --acp`) or any ACP-compatible agent, injects our
 * Minecraft MCP server on `session/new`, enforces tool permission policies, and
 * streams live `session/update` events.
 */
export class AcpClient extends EventEmitter {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private rl: readline.Interface | null = null;
  private nextId = 1;
  private pending = new Map<number | string, PendingRpc>();
  private sessionId: string | null = null;
  private initInfo: AcpInitializeResult | null = null;

  // Per-turn accumulators reset before each `session/prompt`
  private activeTurnText = '';
  private activeTurnTools: string[] = [];
  private activeTurnCalledChat = false;

  constructor(private readonly options: AcpClientOptions) {
    super();
  }

  get currentSessionId(): string | null {
    return this.sessionId;
  }

  get agentInfo(): AcpInitializeResult | null {
    return this.initInfo;
  }

  isRunning(): boolean {
    return this.proc !== null && this.proc.exitCode === null && !this.proc.killed;
  }

  async start(mcpServers: AcpMcpServerStdio[]): Promise<{
    init: AcpInitializeResult;
    sessionId: string;
  }> {
    if (this.isRunning()) {
      throw new Error('ACP agent process is already running.');
    }

    this.log('info', `Spawning ACP agent: ${this.options.command} ${this.options.args.join(' ')}`);
    const proc = spawn(this.options.command, this.options.args, {
      cwd: this.options.cwd,
      env: { ...process.env, ...this.options.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.proc = proc;

    proc.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8').trim();
      if (text) {
        this.emit('stderr', text);
        this.log('debug', `[agent stderr] ${text}`);
      }
    });

    proc.on('error', (err) => {
      this.rejectAllPending(new Error(`ACP agent spawn error: ${err.message}`));
      this.emit('error', err);
    });

    proc.on('exit', (code, signal) => {
      this.rejectAllPending(
        new Error(`ACP agent exited unexpectedly (code=${code}, signal=${signal})`)
      );
      this.proc = null;
      this.sessionId = null;
      this.emit('exit', { code, signal });
    });

    this.rl = readline.createInterface({
      input: proc.stdout,
      crlfDelay: Infinity,
    });
    this.rl.on('line', (line) => this.handleLine(line));

    // 1. Handshake: initialize
    const init = (await this.sendRequest(
      'initialize',
      {
        protocolVersion: ACP_PROTOCOL_VERSION,
        clientCapabilities: {
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
        },
        clientInfo: {
          name: 'mc-gemini-acp',
          title: 'Minecraft Gemini ACP Bridge',
          version: '1.0.0',
        },
      },
      30_000
    )) as AcpInitializeResult;
    this.initInfo = init;

    // 2. Create session with our Minecraft MCP server attached
    const session = (await this.sendRequest(
      'session/new',
      {
        cwd: this.options.cwd,
        mcpServers,
      },
      45_000
    )) as AcpNewSessionResult;

    if (!session?.sessionId) {
      throw new Error('ACP agent did not return a valid sessionId from session/new.');
    }
    this.sessionId = session.sessionId;
    this.log(
      'info',
      `ACP session ready: ${this.sessionId} (agent=${init.agentInfo?.name ?? 'unknown'}, mcpServers=${mcpServers.map((m) => m.name).join(',')})`
    );
    return { init, sessionId: this.sessionId };
  }

  async prompt(text: string): Promise<AcpTurnResult> {
    if (!this.sessionId) {
      throw new Error('ACP session is not initialized. Call start() first.');
    }

    this.activeTurnText = '';
    this.activeTurnTools = [];
    this.activeTurnCalledChat = false;

    const timeoutMs = this.options.promptTimeoutMs ?? 180_000;
    const result = (await this.sendRequest(
      'session/prompt',
      {
        sessionId: this.sessionId,
        prompt: [{ type: 'text', text }],
      },
      timeoutMs
    )) as AcpPromptResult;

    return {
      stopReason: String(result?.stopReason ?? 'end_turn'),
      text: this.activeTurnText.trim(),
      toolCalls: [...this.activeTurnTools],
      calledChatTool: this.activeTurnCalledChat,
    };
  }

  cancelCurrentTurn(): void {
    if (!this.sessionId || !this.isRunning()) return;
    this.sendNotification('session/cancel', { sessionId: this.sessionId });
  }

  async stop(): Promise<void> {
    this.rejectAllPending(new Error('ACP client stopped'));
    if (this.rl) {
      this.rl.close();
      this.rl = null;
    }
    if (this.proc) {
      const proc = this.proc;
      this.proc = null;
      this.sessionId = null;
      if (proc.exitCode === null && !proc.killed) {
        proc.kill('SIGTERM');
        await new Promise<void>((resolve) => {
          const forceKill = setTimeout(() => {
            try {
              proc.kill('SIGKILL');
            } catch {
              // ignore
            }
            resolve();
          }, 3000);
          proc.once('exit', () => {
            clearTimeout(forceKill);
            resolve();
          });
        });
      }
    }
  }

  private sendRequest(
    method: string,
    params: Record<string, unknown>,
    timeoutMs: number
  ): Promise<unknown> {
    if (!this.proc || !this.proc.stdin.writable) {
      return Promise.reject(new Error(`Cannot send "${method}": ACP agent stdin is not writable.`));
    }
    const id = this.nextId++;
    const payload: JsonRpcRequest = {
      jsonrpc: '2.0',
      id,
      method,
      params,
    };

    return new Promise((resolve, reject) => {
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              this.pending.delete(id);
              reject(new Error(`ACP request "${method}" (id=${id}) timed out after ${timeoutMs}ms`));
            }, timeoutMs)
          : undefined;

      this.pending.set(id, { resolve, reject, timer });
      this.writeJson(payload);
    });
  }

  private sendNotification(method: string, params: Record<string, unknown>): void {
    if (!this.proc || !this.proc.stdin.writable) return;
    this.writeJson({ jsonrpc: '2.0', method, params });
  }

  private sendResponse(id: number | string, result: unknown): void {
    if (!this.proc || !this.proc.stdin.writable) return;
    this.writeJson({ jsonrpc: '2.0', id, result });
  }

  private sendErrorResponse(id: number | string, code: number, message: string): void {
    if (!this.proc || !this.proc.stdin.writable) return;
    this.writeJson({ jsonrpc: '2.0', id, error: { code, message } });
  }

  private writeJson(msg: object): void {
    if (!this.proc || !this.proc.stdin.writable) return;
    this.proc.stdin.write(`${JSON.stringify(msg)}\n`);
  }

  private handleLine(rawLine: string): void {
    const trimmed = rawLine.trim();
    if (!trimmed) return;

    let msg: JsonRpcMessage;
    try {
      msg = JSON.parse(trimmed) as JsonRpcMessage;
    } catch {
      // Ignore stray non-JSON stdout banner lines some CLIs emit before ACP starts
      this.log('debug', `[agent non-json stdout] ${trimmed}`);
      return;
    }

    if (isJsonRpcResponse(msg)) {
      const pending = this.pending.get(msg.id);
      if (!pending) return;
      this.pending.delete(msg.id);
      if (pending.timer) clearTimeout(pending.timer);
      if (msg.error) {
        pending.reject(
          new Error(`ACP JSON-RPC error (${msg.error.code}): ${msg.error.message}`)
        );
      } else {
        pending.resolve(msg.result);
      }
      return;
    }

    if (isJsonRpcRequest(msg)) {
      void this.handleAgentRequest(msg);
      return;
    }

    if (isJsonRpcNotification(msg)) {
      this.handleAgentNotification(msg.method, msg.params ?? {});
    }
  }

  private async handleAgentRequest(req: JsonRpcRequest): Promise<void> {
    if (req.method === 'session/request_permission') {
      const params = (req.params ?? {}) as unknown as AcpRequestPermissionParams;
      const decision = this.evaluatePermission(params);
      this.emit('permission', { params, decision });
      this.sendResponse(req.id, decision);
      return;
    }

    // Explicitly refuse unsupported filesystem / terminal callbacks for safety
    this.sendErrorResponse(
      req.id,
      -32601,
      `Method "${req.method}" is not enabled on mc-gemini-acp client.`
    );
  }

  private evaluatePermission(params: AcpRequestPermissionParams): AcpRequestPermissionResult {
    const title = (params.toolCall?.title ?? '').toLowerCase();
    const kind = (params.toolCall?.kind ?? '').toLowerCase();
    const isMinecraftTool =
      title.includes('mc_') ||
      title.includes('minecraft') ||
      kind === 'mcp';

    const shouldAllow = Boolean(this.options.allowUnsafeTools || isMinecraftTool);
    const options = Array.isArray(params.options) ? params.options : [];

    if (shouldAllow) {
      const allowOption =
        options.find((o) => o.kind === 'allow_always') ??
        options.find((o) => o.kind === 'allow_once') ??
        options.find((o) => (o.optionId ?? '').toLowerCase().includes('allow')) ??
        options[0];
      if (allowOption) {
        this.log('info', `Auto-approved ACP tool permission: "${params.toolCall?.title ?? 'unknown'}" (${allowOption.optionId})`);
        return { outcome: { outcome: 'selected', optionId: allowOption.optionId } };
      }
      return { outcome: { outcome: 'cancelled' } };
    }

    this.log(
      'warn',
      `Denied non-Minecraft ACP tool permission: "${params.toolCall?.title ?? 'unknown'}" (set ACP_ALLOW_UNSAFE_TOOLS=true to override)`
    );
    const rejectOption =
      options.find((o) => o.kind === 'reject_once') ??
      options.find((o) => o.kind === 'reject_always') ??
      options.find((o) => (o.optionId ?? '').toLowerCase().includes('reject'));
    if (rejectOption) {
      return { outcome: { outcome: 'selected', optionId: rejectOption.optionId } };
    }
    return { outcome: { outcome: 'cancelled' } };
  }

  private handleAgentNotification(method: string, params: Record<string, unknown>): void {
    if (method !== 'session/update') {
      this.emit('notification', { method, params });
      return;
    }

    const payload = params as unknown as AcpSessionUpdateParams;
    const update = payload.update;
    if (!update) return;

    const kind = update.sessionUpdate;
    if (kind === 'agent_message_chunk' || kind === 'session_message_chunk') {
      const text = update.content?.text ?? '';
      if (text) {
        this.activeTurnText += text;
      }
    } else if (kind === 'tool_call') {
      const label = update.title ?? update.toolCallId ?? 'tool';
      this.activeTurnTools.push(label);
      const lower = label.toLowerCase();
      if (lower.includes('mc_chat') || lower.includes('mc_whisper')) {
        this.activeTurnCalledChat = true;
      }
    }

    this.emit('update', payload);
  }

  private rejectAllPending(err: Error): void {
    for (const [, p] of this.pending) {
      if (p.timer) clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
  }

  private log(level: 'info' | 'warn' | 'error' | 'debug', message: string): void {
    this.options.onLog?.(level, message);
  }
}
