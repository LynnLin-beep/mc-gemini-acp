import crypto from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { listToolMetadata, validateToolInput } from '../bot/tool-registry.js';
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
  private readonly eventListener: (event: BotEvent) => void;
  private readonly mcpManager: StreamableHttpMcpSessionManager;
  private readonly bridgeBuilder: BridgeBuildManager;

  constructor(private readonly options: BotDaemonOptions) {
    this.boundPort = options.port;
    const defaultCacheDir = options.manager
      ? path.join(path.dirname(path.resolve(options.manager.config.memoryPath)), 'bridge-cache')
      : undefined;
    this.bridgeBuilder = options.bridgeBuilder ?? new BridgeBuildManager({ cacheDir: defaultCacheDir });
    this.mcpManager = new StreamableHttpMcpSessionManager(
      {
        getState: async () => this.options.controller.getSnapshot(),
        callTool: (name, args) => this.options.controller.executeTool(name, args),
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
        sendJson(res, 200, {
          ok: true,
          telemetry: {
            ...(this.options.telemetryProvider?.() ?? {}),
            mcpSessionMode: this.mcpManager.sessionMode,
            activeMcpSessions: this.mcpManager.activeSessionIds.length,
          },
        });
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
        const result = await this.options.controller.executeTool(toolName, validated.data);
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
        const probe = await probeMinecraftServer(host, Number.isFinite(port) ? port : 25565);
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

      if (method === 'GET' && pathname === '/api/mod-bridge/env') {
        const envInfo = await this.bridgeBuilder.inspectBuildEnvironment();
        sendJson(res, 200, { ok: true, env: envInfo });
        return;
      }

      if (method === 'POST' && pathname === '/api/mod-bridge/jobs') {
        const body = await readJsonBody(req);
        const format: BridgeOutputFormat = body.format === 'zip' ? 'zip' : 'jar';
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
          loader,
          mcVersion,
          wsUrl,
          token,
          botUsername,
        });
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
        const connection = await this.options.manager.connectTo(reqData);
        const servers = await this.options.manager.listSavedServers();
        sendJson(res, 200, { ok: true, connection, servers });
        return;
      }

      if (method === 'POST' && pathname === '/api/connection/disconnect') {
        if (this.options.manager) {
          const connection = await this.options.manager.disconnectCurrent();
          sendJson(res, 200, { ok: true, connection });
        } else {
          await this.options.controller.disconnect();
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
        const result = await this.options.promptHandler(
          text,
          activePersona ? { name: activePersona.name, prompt: activePersona.prompt } : null
        );
        sendJson(res, 200, result);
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
