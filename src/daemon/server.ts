import crypto from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { listToolMetadata, validateToolInput } from '../bot/tool-registry.js';
import {
  buildAgyMcpAddCommand,
  buildAgyMcpConfigSnippet,
  detectAgyCli,
} from '../acp/agy.js';
import type { ModLoaderName } from '../bridge/version-compat.js';
import {
  applyMcpCorsHeaders,
  StreamableHttpMcpSessionManager,
  type McpHttpSessionMode,
} from '../mcp/http-handler.js';
import type { BotEvent, IBotBackend } from '../types.js';
import type {
  ConnectionSwitchRequest,
  ManagedBotBackend,
} from './connection-manager.js';
import {
  analyzeModpackUpload,
  generateCompanionBridgeBundle,
} from './modpack-analyzer.js';
import {
  BridgeBuildManager,
  type BridgeAdaptMode,
  type BridgeOutputFormat,
} from './bridge-builder.js';
import { CONTROL_PANEL_HTML } from './panel-html.js';
import { probeMinecraftServer } from './server-probe.js';

export interface WebPromptResult {
  ok: boolean;
  reply: string;
  engine?: string;
  toolCalls?: string[];
  sessionId?: string | null;
}

export type DaemonLogScope =
  | 'connection'
  | 'ai'
  | 'mcp'
  | 'tool'
  | 'bridge'
  | 'bot'
  | 'probe'
  | 'system';

export type DaemonLogLevel = 'info' | 'ok' | 'warn' | 'error';

export interface DaemonLogEntry {
  id: number;
  ts: number;
  scope: DaemonLogScope;
  level: DaemonLogLevel;
  message: string;
  detail?: string;
}

export interface BotDaemonOptions {
  host: string;
  port: number;
  token: string;
  corsOrigin?: string;
  mcpSessionMode?: McpHttpSessionMode;
  mcpFixedSessionId?: string;
  geyserPrefix?: string;
  controller: IBotBackend;
  manager?: ManagedBotBackend;
  bridgeBuilder?: BridgeBuildManager;
  promptHandler?: (
    text: string,
    persona?: { name: string; prompt: string } | null
  ) => Promise<WebPromptResult>;
  telemetryProvider?: () => Record<string, unknown>;
}

const MAX_BODY_BYTES = 1024 * 1024;
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

function safeTokenEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('Request body exceeds 1MB limit'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          resolve(parsed as Record<string, unknown>);
        } else {
          reject(new Error('JSON body must be an object'));
        }
      } catch {
        reject(new Error('Invalid JSON request body'));
      }
    });
    req.on('error', reject);
  });
}

async function readRawBody(req: IncomingMessage, maxBytes = MAX_UPLOAD_BYTES): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error(`Upload exceeds ${Math.round(maxBytes / (1024 * 1024))}MB limit`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  const payload = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

/**
 * Local IPC HTTP + SSE server exposing the persistent Mineflayer BotController
 * to MCP tool subprocesses (spawned by Gemini CLI over ACP) and external clients.
 */
export class BotDaemonServer {
  private server: http.Server | null = null;
  private sseClients = new Set<ServerResponse>();
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private boundPort: number;
  private readonly startedAt = Date.now();
  private readonly eventListener: (event: BotEvent) => void;
  private readonly mcpManager: StreamableHttpMcpSessionManager;
  private readonly bridgeBuilder: BridgeBuildManager;
  private readonly activityLogs: DaemonLogEntry[] = [];
  private nextLogId = 1;
  private mcpTotalCalls = 0;
  private mcpLastCallAt: number | null = null;
  private mcpLastTool: string | null = null;
  private activeAiPrompts = 0;

  constructor(private readonly options: BotDaemonOptions) {
    this.boundPort = options.port;
    const defaultCacheDir = options.manager
      ? path.join(path.dirname(path.resolve(options.manager.config.memoryPath)), 'bridge-cache')
      : undefined;
    this.bridgeBuilder = options.bridgeBuilder ?? new BridgeBuildManager({ cacheDir: defaultCacheDir });
    this.mcpManager = new StreamableHttpMcpSessionManager(
      {
        getState: async () => this.options.controller.getSnapshot(),
        callTool: async (name, args) => {
          const t0 = Date.now();
          const argKeys = Object.keys(args ?? {});
          const argPreview = argKeys.length
            ? JSON.stringify(args).slice(0, 120)
            : '{}';
          this.recordLog('mcp', 'info', `Web/Remote MCP 调用 ${name}`, argPreview);
          try {
            const result = await this.options.controller.executeTool(name, args);
            const ms = Date.now() - t0;
            this.mcpTotalCalls += 1;
            this.mcpLastCallAt = Date.now();
            this.mcpLastTool = name;
            this.recordLog(
              'mcp',
              result.ok ? 'ok' : 'warn',
              `MCP ${name} ${result.ok ? '完成' : '返回警告'} (${ms}ms)`,
              result.message?.slice(0, 220)
            );
            return result;
          } catch (err) {
            const ms = Date.now() - t0;
            const errMsg = err instanceof Error ? err.message : String(err);
            this.mcpTotalCalls += 1;
            this.mcpLastCallAt = Date.now();
            this.mcpLastTool = name;
            this.recordLog('mcp', 'error', `MCP ${name} 异常 (${ms}ms)`, errMsg);
            throw err;
          }
        },
        getActivePersona: this.options.manager
          ? async () => {
              const p = await this.options.manager!.getActivePersona();
              return p ? { name: p.name, prompt: p.prompt } : null;
            }
          : undefined,
      },
      {
        corsOrigin: options.corsOrigin,
        sessionMode: options.mcpSessionMode ?? 'stateful',
        fixedSessionId: options.mcpFixedSessionId,
        geyserPrefix: options.geyserPrefix,
      }
    );
    this.eventListener = (event: BotEvent) => {
      const connTypes = new Set([
        'spawn',
        'kicked',
        'error',
        'end',
        'auth_required',
        'auto_login',
        'mod_bridge_connected',
        'mod_bridge_disconnected',
      ]);
      const scope: DaemonLogScope = connTypes.has(event.type) ? 'connection' : 'bot';
      const level: DaemonLogLevel =
        event.type === 'kicked' || event.type === 'error' || event.type === 'death' || event.type === 'task_failed'
          ? 'error'
          : event.type === 'auth_required' ||
              event.type === 'mod_bridge_disconnected' ||
              event.type === 'end' ||
              event.type === 'low_health' ||
              event.type === 'low_food' ||
              event.type === 'hurt'
            ? 'warn'
            : event.type === 'spawn' ||
                event.type === 'mod_bridge_connected' ||
                event.type === 'task_completed' ||
                event.type === 'auto_login'
              ? 'ok'
              : 'info';
      this.recordLog(scope, level, `[${event.type}] ${event.summary}`);

      const data = `event: bot_event\ndata: ${JSON.stringify(event)}\n\n`;
      for (const client of this.sseClients) {
        try {
          client.write(data);
        } catch {
          this.sseClients.delete(client);
        }
      }
    };
  }

  recordLog(
    scope: DaemonLogScope,
    level: DaemonLogLevel,
    message: string,
    detail?: string
  ): DaemonLogEntry {
    const entry: DaemonLogEntry = {
      id: this.nextLogId++,
      ts: Date.now(),
      scope,
      level,
      message: message.slice(0, 320),
      ...(detail ? { detail: detail.slice(0, 480) } : {}),
    };
    this.activityLogs.push(entry);
    if (this.activityLogs.length > 300) {
      this.activityLogs.splice(0, this.activityLogs.length - 300);
    }
    const payload = `event: log_entry\ndata: ${JSON.stringify(entry)}\n\n`;
    for (const client of this.sseClients) {
      try {
        client.write(payload);
      } catch {
        this.sseClients.delete(client);
      }
    }
    return entry;
  }

  getLogs(options: { scope?: string; limit?: number } = {}): DaemonLogEntry[] {
    const limit = Math.min(300, Math.max(1, options.limit ?? 120));
    const scopes = options.scope
      ? options.scope
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
    const filtered = scopes.length
      ? this.activityLogs.filter((l) => scopes.includes(l.scope))
      : this.activityLogs;
    return filtered.slice(-limit);
  }

  get baseUrl(): string {
    const rawHost = this.options.host;
    const connectHost =
      rawHost === '0.0.0.0'
        ? '127.0.0.1'
        : rawHost === '::' || rawHost === '[::]'
          ? '[::1]'
          : rawHost.includes(':') && !rawHost.startsWith('[')
            ? `[${rawHost}]`
            : rawHost;
    return `http://${connectHost}:${this.boundPort}`;
  }

  get token(): string {
    return this.options.token;
  }

  async start(): Promise<{ url: string; port: number }> {
    this.options.controller.on('bot_event', this.eventListener);

    this.server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });

    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(this.options.port, this.options.host, () => {
        const addr = this.server!.address() as AddressInfo | null;
        if (addr) {
          this.boundPort = addr.port;
        }
        resolve();
      });
    });

    this.heartbeatTimer = setInterval(() => {
      for (const client of this.sseClients) {
        try {
          client.write(': heartbeat\n\n');
        } catch {
          this.sseClients.delete(client);
        }
      }
    }, 20_000);

    this.recordLog(
      'system',
      'ok',
      `控制面板与守护进程已就绪 (${this.options.host}:${this.boundPort})`,
      `backend=${this.options.controller.getSnapshot().backend}, mcpSessionMode=${this.mcpManager.sessionMode}`
    );

    return { url: this.baseUrl, port: this.boundPort };
  }

  async stop(): Promise<void> {
    this.options.controller.off('bot_event', this.eventListener);
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const client of this.sseClients) {
      try {
        client.end();
      } catch {
        // ignore
      }
    }
    this.sseClients.clear();
    await this.mcpManager.closeAll();

    if (this.server) {
      const srv = this.server;
      this.server = null;
      await new Promise<void>((resolve) => {
        srv.close(() => resolve());
        srv.closeAllConnections?.();
      });
    }
  }

  private isAuthorized(req: IncomingMessage, url: URL): boolean {
    const authHeader = req.headers.authorization;
    const bearer = authHeader?.match(/^Bearer\s+(.+)$/i);
    if (bearer) {
      return safeTokenEquals(bearer[1].trim(), this.options.token);
    }
    const queryToken = url.searchParams.get('token');
    if (queryToken) {
      return safeTokenEquals(queryToken, this.options.token);
    }
    return false;
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://127.0.0.1');
    } catch {
      sendJson(res, 400, { ok: false, message: 'Malformed request URL', errorCode: 'BAD_REQUEST' });
      return;
    }
    const method = (req.method ?? 'GET').toUpperCase();
    const pathname = url.pathname;

    // Handle CORS preflight cleanly for remote/web MCP clients hitting /mcp or /mcp/<token>
    const isMcpPath = pathname === '/mcp' || pathname.startsWith('/mcp/');
    if (method === 'OPTIONS' && isMcpPath) {
      applyMcpCorsHeaders(res, this.options.corsOrigin ?? '*');
      res.writeHead(204);
      res.end();
      return;
    }

    // MCP OAuth discovery probes should cleanly return 404 (not 401) when OAuth is not used,
    // so Web MCP clients (e.g. Gemini Web) proceed directly with URL/Bearer token auth.
    if (method === 'GET' && pathname.startsWith('/.well-known/')) {
      applyMcpCorsHeaders(res, this.options.corsOrigin ?? '*');
      sendJson(res, 404, { ok: false, message: 'No OAuth metadata configured on this MCP server' });
      return;
    }

    // Serve the static Web Control Panel shell at "/" (all API/SSE calls inside still require Bearer token)
    if (method === 'GET' && (pathname === '/' || pathname === '/panel')) {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': Buffer.byteLength(CONTROL_PANEL_HTML),
      });
      res.end(CONTROL_PANEL_HTML);
      return;
    }

    // Support path-embedded secret `/mcp/<token>` for Web MCP clients that strip query params
    // or do not allow custom Authorization headers (e.g. Gemini Web custom MCP connectors).
    let pathTokenAuthorized = false;
    if (pathname.startsWith('/mcp/')) {
      let rawSeg = pathname.slice('/mcp/'.length);
      try {
        rawSeg = decodeURIComponent(rawSeg);
      } catch {
        // leave as-is; safeTokenEquals will reject
      }
      if (rawSeg.length > 0 && !rawSeg.includes('/') && safeTokenEquals(rawSeg, this.options.token)) {
        pathTokenAuthorized = true;
      }
    }

    if (!pathTokenAuthorized && !this.isAuthorized(req, url)) {
      if (isMcpPath) {
        applyMcpCorsHeaders(res, this.options.corsOrigin ?? '*');
      }
      sendJson(res, 401, { ok: false, message: 'Unauthorized daemon request', errorCode: 'UNAUTHORIZED' });
      return;
    }

    // Standard Streamable HTTP Remote/Web MCP endpoint (POST/GET/DELETE /mcp or /mcp/<token>)
    if (isMcpPath) {
      await this.mcpManager.handleRequest(req, res);
      return;
    }

    try {
      if (method === 'GET' && pathname === '/health') {
        const snap = this.options.controller.getSnapshot();
        sendJson(res, 200, {
          ok: true,
          connected: snap.connected,
          username: snap.username,
          activeTask: snap.activeTask,
          mcpSessionMode: this.mcpManager.sessionMode,
          activeMcpSessions: this.mcpManager.activeSessionIds.length,
        });
        return;
      }

      if (method === 'GET' && pathname === '/telemetry') {
        const snap = this.options.controller.getSnapshot();
        sendJson(res, 200, {
          ok: true,
          telemetry: {
            ...(this.options.telemetryProvider?.() ?? {}),
            startedAt: this.startedAt,
            uptimeSec: Math.max(0, Math.floor((Date.now() - this.startedAt) / 1000)),
            sseClients: this.sseClients.size,
            mcpSessionMode: this.mcpManager.sessionMode,
            activeMcpSessions: this.mcpManager.activeSessionIds.length,
            mcpTotalCalls: this.mcpTotalCalls,
            mcpLastCallAt: this.mcpLastCallAt,
            mcpLastTool: this.mcpLastTool,
            activeAiPrompts: this.activeAiPrompts,
            loadedModsCount: snap.loadedMods?.length ?? 0,
            waypointsCount: snap.waypoints?.length ?? 0,
            notesCount: snap.notes?.length ?? 0,
            episodesCount: snap.episodes?.length ?? 0,
          },
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/logs') {
        const scope = url.searchParams.get('scope') ?? undefined;
        const limitRaw = url.searchParams.get('limit');
        const limit = limitRaw ? Number.parseInt(limitRaw, 10) : 120;
        sendJson(res, 200, {
          ok: true,
          logs: this.getLogs({ scope, limit: Number.isFinite(limit) ? limit : 120 }),
          startedAt: this.startedAt,
          uptimeSec: Math.max(0, Math.floor((Date.now() - this.startedAt) / 1000)),
        });
        return;
      }

      if (method === 'DELETE' && pathname === '/api/logs') {
        this.activityLogs.length = 0;
        this.recordLog('system', 'info', '日志缓冲区已清空');
        sendJson(res, 200, { ok: true });
        return;
      }

      if (method === 'GET' && pathname === '/state') {
        sendJson(res, 200, { ok: true, state: this.options.controller.getSnapshot() });
        return;
      }

      if (method === 'GET' && pathname === '/tools') {
        sendJson(res, 200, { ok: true, tools: listToolMetadata() });
        return;
      }

      if (method === 'POST' && pathname.startsWith('/tools/')) {
        let toolName: string;
        try {
          toolName = decodeURIComponent(pathname.slice('/tools/'.length));
        } catch {
          sendJson(res, 400, { ok: false, message: 'Invalid percent-encoding in tool name', errorCode: 'BAD_REQUEST' });
          return;
        }
        const body = await readJsonBody(req);
        const validated = validateToolInput(toolName, body);
        if (!validated.ok) {
          sendJson(
            res,
            validated.result.errorCode === 'UNKNOWN_TOOL' ? 404 : 400,
            validated.result
          );
          return;
        }
        const t0 = Date.now();
        this.recordLog('tool', 'info', `手动触发工具 ${toolName}`);
        const result = await this.options.controller.executeTool(toolName, validated.data);
        const ms = Date.now() - t0;
        this.recordLog(
          'tool',
          result.ok ? 'ok' : 'warn',
          `工具 ${toolName} ${result.ok ? '成功' : '失败'} (${ms}ms)`,
          result.message?.slice(0, 200)
        );
        sendJson(res, result.errorCode === 'UNKNOWN_TOOL' ? 404 : 200, result);
        return;
      }

      if (method === 'GET' && pathname === '/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });
        res.write(': connected\n\n');
        this.sseClients.add(res);
        req.on('close', () => {
          this.sseClients.delete(res);
        });
        return;
      }

      // ==================== Extended WebUI Management APIs ====================

      if (method === 'POST' && pathname === '/api/probe') {
        const body = await readJsonBody(req);
        const host = typeof body.host === 'string' ? body.host : '';
        const port =
          typeof body.port === 'number'
            ? body.port
            : typeof body.port === 'string'
              ? Number.parseInt(body.port, 10)
              : 25565;
        const targetPort = Number.isFinite(port) ? port : 25565;
        this.recordLog('probe', 'info', `开始探测服务器 ${host}:${targetPort}`);
        const probe = await probeMinecraftServer(host, targetPort);
        this.recordLog(
          'probe',
          probe.online ? 'ok' : 'error',
          probe.online
            ? `探测成功 ${host}:${targetPort} · ${probe.versionName || 'unknown'} · ${probe.latencyMs ?? 0}ms`
            : `探测失败 ${host}:${targetPort} 不可达`,
          probe.online
            ? `onlineMode=${String(probe.onlineMode)}, modLoader=${probe.modLoader}`
            : probe.error || probe.recommendation
        );
        sendJson(res, 200, { ok: true, probe });
        return;
      }

      if (method === 'POST' && pathname === '/api/modpack/analyze') {
        const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
        let fileName = 'modpack.zip';
        let fileBuf: Buffer;
        if (contentType.includes('application/json')) {
          const body = await readJsonBody(req);
          fileName = typeof body.fileName === 'string' && body.fileName.trim() ? body.fileName.trim() : fileName;
          const b64 = typeof body.base64 === 'string' ? body.base64 : '';
          fileBuf = Buffer.from(b64, 'base64');
        } else {
          const rawHeader = req.headers['x-filename'];
          const headerName = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
          if (headerName) {
            try {
              fileName = decodeURIComponent(headerName);
            } catch {
              fileName = headerName;
            }
          }
          fileBuf = await readRawBody(req, MAX_UPLOAD_BYTES);
        }
        if (fileBuf.length === 0) {
          sendJson(res, 400, { ok: false, message: 'Empty modpack upload.' });
          return;
        }
        const analysis = analyzeModpackUpload(fileName, fileBuf);
        sendJson(res, 200, { ok: true, analysis });
        return;
      }

      if (method === 'GET' && pathname === '/api/agy/info') {
        const agy = await detectAgyCli();
        const forwardedProto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0]?.trim();
        const proto = forwardedProto || 'http';
        const hostHdr = String(req.headers.host ?? `127.0.0.1:${this.boundPort}`);
        const origin = `${proto}://${hostHdr}`;
        sendJson(res, 200, {
          ok: true,
          agy,
          mcpAddCommand: buildAgyMcpAddCommand({
            name: 'minecraft',
            baseUrl: origin,
            token: this.options.token,
            usePathToken: false,
          }),
          mcpAddPathCommand: buildAgyMcpAddCommand({
            name: 'minecraft',
            baseUrl: origin,
            token: this.options.token,
            usePathToken: true,
          }),
          mcpConfigSnippet: buildAgyMcpConfigSnippet({
            name: 'minecraft',
            baseUrl: origin,
            token: this.options.token,
            usePathToken: false,
          }),
          acpLaunchCommand: 'mc-gemini-acp play --agy',
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/mod-bridge/env') {
        const envInfo = await this.bridgeBuilder.inspectBuildEnvironment();
        sendJson(res, 200, { ok: true, env: envInfo });
        return;
      }

      if (method === 'POST' && pathname === '/api/mod-bridge/jobs') {
        const body = await readJsonBody(req);
        const format: BridgeOutputFormat = body.format === 'zip' ? 'zip' : 'jar';
        const rawAdapt = typeof body.adaptMode === 'string' ? body.adaptMode.toLowerCase() : 'standard';
        const adaptMode: BridgeAdaptMode =
          rawAdapt === 'runtime_probe' || rawAdapt === 'auto_generate' ? rawAdapt : 'standard';
        const modpackName =
          typeof body.modpackName === 'string' && body.modpackName.trim() ? body.modpackName.trim() : undefined;
        const modpackMods = Array.isArray(body.modpackMods)
          ? body.modpackMods.filter((m): m is string => typeof m === 'string' && m.trim().length > 0).slice(0, 300)
          : undefined;
        const rawLoader = typeof body.loader === 'string' ? body.loader.toLowerCase() : 'neoforge';
        const loader: ModLoaderName =
          rawLoader === 'fabric' || rawLoader === 'forge' || rawLoader === 'neoforge'
            ? rawLoader
            : 'neoforge';
        const mcVersion =
          typeof body.mcVersion === 'string' && body.mcVersion.trim() ? body.mcVersion.trim() : '1.21.1';
        const connInfo = this.options.manager ? await this.options.manager.getConnectionInfo() : null;
        const reqHostHeader = String(req.headers.host ?? '').split(':')[0] || '127.0.0.1';
        const defaultWsPort = connInfo?.modBridgeWsUrl?.match(/:(\d+)\/ws$/)?.[1] ?? '38476';
        const defaultWsUrl = `ws://${reqHostHeader}:${defaultWsPort}/ws`;
        const wsUrl =
          typeof body.wsUrl === 'string' && body.wsUrl.trim() ? body.wsUrl.trim() : defaultWsUrl;
        const token =
          typeof body.token === 'string' && body.token.trim()
            ? body.token.trim()
            : connInfo?.modBridgeToken ?? this.options.token;
        const botUsername =
          typeof body.botUsername === 'string' && body.botUsername.trim()
            ? body.botUsername.trim()
            : connInfo?.username ?? this.options.controller.getSnapshot().username;

        const job = this.bridgeBuilder.startJob({
          format,
          adaptMode,
          loader,
          mcVersion,
          wsUrl,
          token,
          botUsername,
          modpackName,
          modpackMods,
        });
        this.recordLog(
          'bridge',
          'info',
          `已创建 Bridge 生成任务 #${job.id} (${loader.toUpperCase()} ${mcVersion} · ${adaptMode} · .${format})`,
          `wsUrl=${wsUrl}, bot=${botUsername}`
        );
        sendJson(res, 202, { ok: true, job });
        return;
      }

      if (method === 'GET' && pathname.startsWith('/api/mod-bridge/jobs/')) {
        const tail = pathname.slice('/api/mod-bridge/jobs/'.length);
        if (tail.endsWith('/download')) {
          const jobId = decodeURIComponent(tail.slice(0, -'/download'.length));
          const artifact = this.bridgeBuilder.getJobArtifact(jobId);
          if (!artifact) {
            sendJson(res, 404, { ok: false, message: 'Bridge build artifact not ready or expired.' });
            return;
          }
          res.writeHead(200, {
            'Content-Type': artifact.contentType,
            'Content-Disposition': `attachment; filename="${artifact.fileName}"`,
            'Content-Length': artifact.buffer.length,
          });
          res.end(artifact.buffer);
          return;
        }
        const jobId = decodeURIComponent(tail);
        const job = this.bridgeBuilder.getJob(jobId);
        if (!job) {
          sendJson(res, 404, { ok: false, message: 'Bridge build job not found.' });
          return;
        }
        sendJson(res, 200, { ok: true, job });
        return;
      }

      if (method === 'POST' && pathname === '/api/mod-bridge/bundle') {
        const body = await readJsonBody(req);
        const rawLoader = typeof body.loader === 'string' ? body.loader.toLowerCase() : 'neoforge';
        const loader: ModLoaderName =
          rawLoader === 'fabric' || rawLoader === 'forge' || rawLoader === 'neoforge'
            ? rawLoader
            : 'neoforge';
        const mcVersion = typeof body.mcVersion === 'string' && body.mcVersion.trim() ? body.mcVersion.trim() : '1.21.1';
        const connInfo = this.options.manager ? await this.options.manager.getConnectionInfo() : null;
        const reqHostHeader = String(req.headers.host ?? '').split(':')[0] || '127.0.0.1';
        const defaultWsPort = connInfo?.modBridgeWsUrl?.match(/:(\d+)\/ws$/)?.[1] ?? '38476';
        const defaultWsUrl = `ws://${reqHostHeader}:${defaultWsPort}/ws`;
        const wsUrl =
          typeof body.wsUrl === 'string' && body.wsUrl.trim() ? body.wsUrl.trim() : defaultWsUrl;
        const token =
          typeof body.token === 'string' && body.token.trim()
            ? body.token.trim()
            : connInfo?.modBridgeToken ?? this.options.token;
        const botUsername =
          typeof body.botUsername === 'string' && body.botUsername.trim()
            ? body.botUsername.trim()
            : connInfo?.username ?? this.options.controller.getSnapshot().username;

        const bundle = await generateCompanionBridgeBundle({
          loader,
          mcVersion,
          wsUrl,
          token,
          botUsername,
        });
        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="${bundle.fileName}"`,
          'Content-Length': bundle.buffer.length,
        });
        res.end(bundle.buffer);
        return;
      }

      if (method === 'GET' && pathname === '/api/connection') {
        if (this.options.manager) {
          const [connection, servers] = await Promise.all([
            this.options.manager.getConnectionInfo(),
            this.options.manager.listSavedServers(),
          ]);
          sendJson(res, 200, { ok: true, managed: true, connection, servers });
        } else {
          const snap = this.options.controller.getSnapshot();
          sendJson(res, 200, {
            ok: true,
            managed: false,
            connection: {
              backend: snap.backend,
              host: '127.0.0.1',
              port: 25565,
              username: snap.username,
              auth: 'offline',
              version: snap.version,
              owners: [],
              connected: snap.connected,
              disconnectedManually: false,
              modBridgeWsUrl: null,
              modBridgeToken: this.options.token,
              lastKickReason: null,
              lastAuthPrompt: null,
            },
            servers: [],
          });
        }
        return;
      }

      if (method === 'POST' && pathname === '/api/connection/connect') {
        if (!this.options.manager) {
          sendJson(res, 501, { ok: false, message: 'Dynamic connection management is not enabled on this instance.' });
          return;
        }
        const body = await readJsonBody(req);
        const reqData: ConnectionSwitchRequest = {
          backend:
            body.backend === 'mineflayer' || body.backend === 'mod_bridge' ? body.backend : undefined,
          host: typeof body.host === 'string' ? body.host : undefined,
          port:
            typeof body.port === 'number'
              ? body.port
              : typeof body.port === 'string'
                ? Number.parseInt(body.port, 10)
                : undefined,
          username: typeof body.username === 'string' ? body.username : undefined,
          auth: body.auth === 'offline' || body.auth === 'microsoft' ? body.auth : undefined,
          version: typeof body.version === 'string' ? body.version : undefined,
          owners: Array.isArray(body.owners)
            ? body.owners.map(String)
            : typeof body.owners === 'string'
              ? body.owners
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean)
              : undefined,
          autoLoginPassword:
            typeof body.autoLoginPassword === 'string' ? body.autoLoginPassword : undefined,
          saveName: typeof body.saveName === 'string' ? body.saveName : undefined,
        };
        const targetSummary =
          reqData.backend === 'mod_bridge'
            ? `mod_bridge (等待服务端伴生 Mod 连入, bot=${reqData.username || 'default'})`
            : `${reqData.host || 'default'}:${reqData.port || 25565} (${reqData.backend || 'mineflayer'}, auth=${reqData.auth || 'default'}, user=${reqData.username || 'default'})`;
        this.recordLog('connection', 'info', `正在发起连接：${targetSummary}`);
        const t0 = Date.now();
        try {
          const connection = await this.options.manager.connectTo(reqData);
          const servers = await this.options.manager.listSavedServers();
          const ms = Date.now() - t0;
          if (connection.backend === 'mod_bridge') {
            this.recordLog(
              'connection',
              connection.connected ? 'ok' : 'info',
              connection.connected
                ? `ModBridge 已在线 (${ms}ms)`
                : `ModBridge WebSocket 已启动监听 (${ms}ms)，等待 MC 服务端伴生 Mod 接入`,
              connection.modBridgeWsUrl ?? undefined
            );
          } else {
            this.recordLog(
              'connection',
              connection.connected ? 'ok' : 'info',
              `已发起 Mineflayer 握手 (${ms}ms) -> ${connection.host}:${connection.port}`,
              `auth=${connection.auth}, user=${connection.username}${connection.version ? ', ver=' + connection.version : ''}`
            );
          }
          sendJson(res, 200, { ok: true, connection, servers });
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          this.recordLog('connection', 'error', `连接初始化失败：${targetSummary}`, errMsg);
          throw err;
        }
        return;
      }

      if (method === 'POST' && pathname === '/api/connection/disconnect') {
        this.recordLog('connection', 'warn', '正在断开当前服务器连接...');
        if (this.options.manager) {
          const connection = await this.options.manager.disconnectCurrent();
          this.recordLog('connection', 'ok', 'Bot 已安全退出当前服务器');
          sendJson(res, 200, { ok: true, connection });
        } else {
          await this.options.controller.disconnect();
          this.recordLog('connection', 'ok', 'Bot 已安全退出当前服务器');
          sendJson(res, 200, { ok: true });
        }
        return;
      }

      if (method === 'POST' && pathname === '/api/servers') {
        if (!this.options.manager) {
          sendJson(res, 501, { ok: false, message: 'Server bookmarks not enabled.' });
          return;
        }
        const body = await readJsonBody(req);
        const saved = await this.options.manager.saveServer({
          id: typeof body.id === 'string' ? body.id : undefined,
          name: typeof body.name === 'string' ? body.name : `${String(body.host ?? 'server')}`,
          backend: body.backend === 'mod_bridge' ? 'mod_bridge' : 'mineflayer',
          host: String(body.host ?? '127.0.0.1'),
          port: Number(body.port || 25565),
          username: String(body.username ?? 'GeminiPlayer'),
          auth: body.auth === 'microsoft' ? 'microsoft' : 'offline',
          version: typeof body.version === 'string' ? body.version : undefined,
          owners: Array.isArray(body.owners)
            ? body.owners.map(String)
            : typeof body.owners === 'string'
              ? body.owners.split(',').map((s) => s.trim()).filter(Boolean)
              : [],
        });
        const servers = await this.options.manager.listSavedServers();
        sendJson(res, 200, { ok: true, server: saved, servers });
        return;
      }

      if (method === 'DELETE' && pathname.startsWith('/api/servers/')) {
        if (!this.options.manager) {
          sendJson(res, 501, { ok: false, message: 'Server bookmarks not enabled.' });
          return;
        }
        const id = decodeURIComponent(pathname.slice('/api/servers/'.length));
        const deleted = await this.options.manager.deleteServer(id);
        const servers = await this.options.manager.listSavedServers();
        sendJson(res, 200, { ok: deleted, servers });
        return;
      }

      if (method === 'GET' && pathname === '/api/personas') {
        if (!this.options.manager) {
          sendJson(res, 200, { ok: true, personas: [], activePersonaId: null });
          return;
        }
        const result = await this.options.manager.listPersonas();
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (method === 'POST' && pathname === '/api/personas') {
        if (!this.options.manager) {
          sendJson(res, 501, { ok: false, message: 'Persona manager not enabled.' });
          return;
        }
        const body = await readJsonBody(req);
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
        if (!name || !prompt) {
          sendJson(res, 400, { ok: false, message: 'Persona name and prompt are required.' });
          return;
        }
        const saved = await this.options.manager.savePersona({
          id: typeof body.id === 'string' ? body.id : undefined,
          name,
          prompt,
          activate: Boolean(body.activate),
        });
        const list = await this.options.manager.listPersonas();
        sendJson(res, 200, { ok: true, persona: saved, ...list });
        return;
      }

      if (method === 'POST' && pathname === '/api/personas/activate') {
        if (!this.options.manager) {
          sendJson(res, 501, { ok: false, message: 'Persona manager not enabled.' });
          return;
        }
        const body = await readJsonBody(req);
        const id = typeof body.id === 'string' ? body.id : '';
        const active = await this.options.manager.activatePersona(id);
        if (!active) {
          sendJson(res, 404, { ok: false, message: 'Persona not found.' });
          return;
        }
        const list = await this.options.manager.listPersonas();
        sendJson(res, 200, { ok: true, persona: active, ...list });
        return;
      }

      if (method === 'DELETE' && pathname.startsWith('/api/personas/')) {
        if (!this.options.manager) {
          sendJson(res, 501, { ok: false, message: 'Persona manager not enabled.' });
          return;
        }
        const id = decodeURIComponent(pathname.slice('/api/personas/'.length));
        const deleted = await this.options.manager.deletePersona(id);
        const list = await this.options.manager.listPersonas();
        sendJson(res, 200, { ok: deleted, ...list });
        return;
      }

      if (method === 'POST' && pathname === '/api/acp/prompt') {
        const body = await readJsonBody(req);
        const text = typeof body.text === 'string' ? body.text.trim() : '';
        if (!text) {
          sendJson(res, 400, { ok: false, message: 'Prompt text is required.' });
          return;
        }
        if (!this.options.promptHandler) {
          sendJson(res, 503, {
            ok: false,
            reply:
              '当前运行在纯 Daemon 模式且未配置 AI 引擎。请切换到 mc-gemini-acp（内置 Gemini CLI ACP 会话）或在 .env 中配置 GEMINI_API_KEY / OpenAI 兼容密钥。',
          });
          return;
        }
        const activePersona = this.options.manager
          ? await this.options.manager.getActivePersona()
          : null;
        this.activeAiPrompts += 1;
        const t0 = Date.now();
        this.recordLog(
          'ai',
          'info',
          `收到 AI 指挥指令：${text.slice(0, 80)}${text.length > 80 ? '…' : ''}`,
          activePersona ? `当前人格: ${activePersona.name}` : '默认系统提示词'
        );
        try {
          const result = await this.options.promptHandler(
            text,
            activePersona ? { name: activePersona.name, prompt: activePersona.prompt } : null
          );
          const ms = Date.now() - t0;
          this.recordLog(
            'ai',
            result.ok ? 'ok' : 'warn',
            `AI 引擎${result.ok ? '执行完成' : '返回提示'} (${ms}ms · ${result.engine || 'planner'})`,
            result.toolCalls?.length
              ? `调用工具: ${result.toolCalls.join(', ')}`
              : result.reply?.slice(0, 180)
          );
          sendJson(res, 200, result);
        } catch (err) {
          const ms = Date.now() - t0;
          const errMsg = err instanceof Error ? err.message : String(err);
          this.recordLog('ai', 'error', `AI 指令执行出错 (${ms}ms)`, errMsg);
          throw err;
        } finally {
          this.activeAiPrompts = Math.max(0, this.activeAiPrompts - 1);
        }
        return;
      }

      sendJson(res, 404, { ok: false, message: `Route not found: ${method} ${pathname}` });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
        errorCode: 'DAEMON_ERROR',
      });
    }
  }
}
