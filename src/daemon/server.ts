import crypto from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { listToolMetadata, validateToolInput } from '../bot/tool-registry.js';
import {
  applyMcpCorsHeaders,
  StreamableHttpMcpSessionManager,
  type McpHttpSessionMode,
} from '../mcp/http-handler.js';
import type { BotEvent, IBotBackend } from '../types.js';
import { CONTROL_PANEL_HTML } from './panel-html.js';

export interface BotDaemonOptions {
  host: string;
  port: number;
  token: string;
  corsOrigin?: string;
  mcpSessionMode?: McpHttpSessionMode;
  mcpFixedSessionId?: string;
  geyserPrefix?: string;
  controller: IBotBackend;
  telemetryProvider?: () => Record<string, unknown>;
}

const MAX_BODY_BYTES = 1024 * 1024;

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

  constructor(private readonly options: BotDaemonOptions) {
    this.boundPort = options.port;
    this.mcpManager = new StreamableHttpMcpSessionManager(
      {
        getState: async () => this.options.controller.getSnapshot(),
        callTool: (name, args) => this.options.controller.executeTool(name, args),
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

    // Handle CORS preflight cleanly for remote/web MCP clients hitting /mcp
    if (method === 'OPTIONS' && pathname === '/mcp') {
      applyMcpCorsHeaders(res, this.options.corsOrigin ?? '*');
      res.writeHead(204);
      res.end();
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

    if (!this.isAuthorized(req, url)) {
      if (pathname === '/mcp') {
        applyMcpCorsHeaders(res, this.options.corsOrigin ?? '*');
      }
      sendJson(res, 401, { ok: false, message: 'Unauthorized daemon request', errorCode: 'UNAUTHORIZED' });
      return;
    }

    // Standard Streamable HTTP Remote/Web MCP endpoint (POST/GET/DELETE /mcp)
    if (pathname === '/mcp') {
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
