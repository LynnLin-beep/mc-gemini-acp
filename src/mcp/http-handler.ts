import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import crypto from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { BotController } from '../bot/bot-controller.js';
import { ModBridgeController } from '../bridge/mod-bridge-controller.js';
import type { AppConfig } from '../config.js';
import { BotDaemonClient } from '../daemon/client.js';
import type { ActionResult, BotSnapshot, IBotBackend } from '../types.js';
import { createMinecraftMcpServer } from './server.js';

export type McpHttpSessionMode = 'stateful' | 'stateless';

export interface McpBackendAdapter {
  getState: () => Promise<BotSnapshot>;
  callTool: (name: string, args: Record<string, unknown>) => Promise<ActionResult>;
  getActivePersona?: () => Promise<{ name: string; prompt: string } | null>;
}

export interface StreamableHttpMcpOptions {
  corsOrigin?: string;
  sessionMode?: McpHttpSessionMode;
  fixedSessionId?: string;
  maxSessions?: number;
  geyserPrefix?: string;
}

function safeTokenEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function applyMcpCorsHeaders(res: ServerResponse, corsOrigin = '*'): void {
  res.setHeader('Access-Control-Allow-Origin', corsOrigin);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, Accept, mcp-session-id, mcp-protocol-version, Last-Event-ID'
  );
  res.setHeader('Access-Control-Expose-Headers', 'mcp-session-id, mcp-protocol-version');
}

/**
 * Handles a single Streamable HTTP MCP request (`POST`/`GET`/`DELETE /mcp`) in
 * stateless mode so multiple remote/web MCP clients (Gemini CLI HTTP, Gemini Enterprise,
 * Open WebUI, LobeChat, MCP Inspector) can connect reliably without stale session errors.
 */
export async function handleStreamableHttpMcpRequest(
  backend: McpBackendAdapter,
  req: IncomingMessage,
  res: ServerResponse,
  options: { corsOrigin?: string; geyserPrefix?: string } = {}
): Promise<void> {
  applyMcpCorsHeaders(res, options.corsOrigin ?? '*');

  const method = (req.method ?? 'GET').toUpperCase();
  if (method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  // Stateless Streamable HTTP transport only processes POST JSON-RPC requests;
  // cleanly return 405 for standalone GET/DELETE per MCP Streamable HTTP spec.
  if (method !== 'POST') {
    const body = JSON.stringify({
      jsonrpc: '2.0',
      error: {
        code: -32000,
        message: 'Method not allowed on stateless Streamable HTTP MCP endpoint. Use POST /mcp.',
      },
      id: null,
    });
    res.writeHead(405, {
      'Content-Type': 'application/json; charset=utf-8',
      Allow: 'POST, OPTIONS',
      'Content-Length': Buffer.byteLength(body),
    });
    res.end(body);
    return;
  }

  const server = createMinecraftMcpServer(backend, { geyserPrefix: options.geyserPrefix });
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  res.on('close', () => {
    void transport.close().catch(() => undefined);
    void server.close().catch(() => undefined);
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res);
  } catch (err) {
    if (!res.headersSent) {
      const body = JSON.stringify({
        jsonrpc: '2.0',
        error: {
          code: -32603,
          message: err instanceof Error ? err.message : String(err),
        },
        id: null,
      });
      res.writeHead(500, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
      });
      res.end(body);
    }
  }
}

interface ActiveMcpSession {
  sessionId: string;
  transport: StreamableHTTPServerTransport;
  server: McpServer;
  lastUsedAt: number;
}

/**
 * Manages Streamable HTTP MCP sessions in either `stateful` mode (persistent
 * `mcp-session-id`, GET SSE streams, DELETE teardown, optional pinned `fixedSessionId`)
 * or `stateless` mode (per-request ephemeral transport).
 */
export class StreamableHttpMcpSessionManager {
  private readonly sessions = new Map<string, ActiveMcpSession>();
  private readonly maxSessions: number;

  constructor(
    private readonly backend: McpBackendAdapter,
    private readonly options: StreamableHttpMcpOptions = {}
  ) {
    this.maxSessions = Math.max(1, options.maxSessions ?? 32);
  }

  get sessionMode(): McpHttpSessionMode {
    return this.options.sessionMode ?? 'stateful';
  }

  get activeSessionIds(): string[] {
    return Array.from(this.sessions.keys());
  }

  async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    applyMcpCorsHeaders(res, this.options.corsOrigin ?? '*');

    const method = (req.method ?? 'GET').toUpperCase();
    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (this.sessionMode === 'stateless') {
      await handleStreamableHttpMcpRequest(this.backend, req, res, {
        corsOrigin: this.options.corsOrigin,
        geyserPrefix: this.options.geyserPrefix,
      });
      return;
    }

    const rawHeader = req.headers['mcp-session-id'];
    const sessionId = (Array.isArray(rawHeader) ? rawHeader[0] : rawHeader)?.trim();

    if (sessionId) {
      const existing = this.sessions.get(sessionId);
      if (!existing) {
        this.writeJsonRpcError(
          res,
          404,
          -32001,
          'MCP session not found or expired. Re-initialize with POST /mcp.'
        );
        return;
      }
      existing.lastUsedAt = Date.now();
      try {
        await existing.transport.handleRequest(req, res);
      } catch (err) {
        if (!res.headersSent) {
          this.writeJsonRpcError(
            res,
            500,
            -32603,
            err instanceof Error ? err.message : String(err)
          );
        }
      }
      return;
    }

    if (method !== 'POST') {
      this.writeJsonRpcError(
        res,
        400,
        -32000,
        'Missing mcp-session-id header. Initialize a session with POST /mcp first.'
      );
      return;
    }

    const fixedId = this.options.fixedSessionId?.trim();
    if (fixedId) {
      await this.closeSession(fixedId);
    }
    await this.evictIfFull();

    const server = createMinecraftMcpServer(this.backend, {
      geyserPrefix: this.options.geyserPrefix,
    });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => fixedId || crypto.randomUUID(),
      enableJsonResponse: true,
      onsessioninitialized: (sid) => {
        this.sessions.set(sid, {
          sessionId: sid,
          transport,
          server,
          lastUsedAt: Date.now(),
        });
      },
      onsessionclosed: (sid) => {
        const entry = this.sessions.get(sid);
        if (entry?.transport === transport) {
          this.sessions.delete(sid);
          void server.close().catch(() => undefined);
        }
      },
    });

    transport.onclose = () => {
      const sid = transport.sessionId;
      if (sid && this.sessions.get(sid)?.transport === transport) {
        this.sessions.delete(sid);
      }
      void server.close().catch(() => undefined);
    };

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res);
    } catch (err) {
      if (!res.headersSent) {
        this.writeJsonRpcError(
          res,
          500,
          -32603,
          err instanceof Error ? err.message : String(err)
        );
      }
    } finally {
      // Clean up uninitialized transports (e.g., rejected non-initialize POST without session ID)
      const sid = transport.sessionId;
      if (!sid || this.sessions.get(sid)?.transport !== transport) {
        void transport.close().catch(() => undefined);
        void server.close().catch(() => undefined);
      }
    }
  }

  async closeAll(): Promise<void> {
    const entries = Array.from(this.sessions.values());
    this.sessions.clear();
    await Promise.allSettled(
      entries.map(async (entry) => {
        await entry.transport.close().catch(() => undefined);
        await entry.server.close().catch(() => undefined);
      })
    );
  }

  private async closeSession(sessionId: string): Promise<void> {
    const existing = this.sessions.get(sessionId);
    if (!existing) return;
    this.sessions.delete(sessionId);
    await existing.transport.close().catch(() => undefined);
    await existing.server.close().catch(() => undefined);
  }

  private async evictIfFull(): Promise<void> {
    while (this.sessions.size >= this.maxSessions) {
      let oldest: ActiveMcpSession | null = null;
      for (const entry of this.sessions.values()) {
        if (!oldest || entry.lastUsedAt < oldest.lastUsedAt) {
          oldest = entry;
        }
      }
      if (!oldest) break;
      await this.closeSession(oldest.sessionId);
    }
  }

  private writeJsonRpcError(
    res: ServerResponse,
    status: number,
    code: number,
    message: string
  ): void {
    const body = JSON.stringify({
      jsonrpc: '2.0',
      error: { code, message },
      id: null,
    });
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
    });
    res.end(body);
  }
}

export interface McpHttpServerStartOptions {
  mode: 'daemon' | 'embedded';
  host: string;
  port: number;
  token: string;
  corsOrigin?: string;
  sessionMode?: McpHttpSessionMode;
  fixedSessionId?: string;
  geyserPrefix?: string;
  daemonUrl?: string;
  daemonToken?: string;
  config?: AppConfig;
  controller?: IBotBackend;
}

/**
 * Standalone Streamable HTTP Remote/Web MCP server (`mc-gemini-acp mcp --http`).
 */
export async function startMcpHttpServer(options: McpHttpServerStartOptions): Promise<{
  url: string;
  port: number;
  close: () => Promise<void>;
}> {
  let embeddedController: IBotBackend | null = null;
  let backend: McpBackendAdapter;

  if (options.mode === 'daemon') {
    const url = options.daemonUrl ?? process.env.MC_DAEMON_URL;
    const token = options.daemonToken ?? process.env.MC_DAEMON_TOKEN;
    if (!url || !token) {
      throw new Error(
        'Daemon HTTP MCP mode requires MC_DAEMON_URL and MC_DAEMON_TOKEN (or pass --embedded).'
      );
    }
    const client = new BotDaemonClient({ baseUrl: url, token });
    backend = {
      getState: () => client.getState(),
      callTool: (name, args) => client.callTool(name, args),
    };
  } else {
    if (options.controller) {
      embeddedController = options.controller;
    } else {
      if (!options.config) {
        throw new Error('Embedded HTTP MCP mode requires AppConfig.');
      }
      embeddedController =
        options.config.backend === 'mod_bridge'
          ? new ModBridgeController(options.config)
          : new BotController({ config: options.config });
      await embeddedController.connect();
    }
    const ctrl = embeddedController;
    backend = {
      getState: async () => ctrl.getSnapshot(),
      callTool: (name, args) => ctrl.executeTool(name, args),
    };
  }

  const sessionManager = new StreamableHttpMcpSessionManager(backend, {
    corsOrigin: options.corsOrigin,
    sessionMode: options.sessionMode ?? 'stateful',
    fixedSessionId: options.fixedSessionId,
    geyserPrefix: options.geyserPrefix ?? options.config?.mc.geyserPrefix,
  });

  const server = http.createServer((req, res) => {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://127.0.0.1');
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, message: 'Malformed request URL' }));
      return;
    }
    applyMcpCorsHeaders(res, options.corsOrigin ?? '*');

    if ((req.method ?? '').toUpperCase() === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (url.pathname === '/health') {
      const payload = JSON.stringify({
        ok: true,
        transport: 'streamable-http-mcp',
        endpoint: '/mcp',
        sessionMode: sessionManager.sessionMode,
        activeSessions: sessionManager.activeSessionIds.length,
      });
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(payload),
      });
      res.end(payload);
      return;
    }

    // Auth check: Authorization: Bearer <token> OR ?token=<token>
    const authHeader = req.headers.authorization;
    const bearer = authHeader?.match(/^Bearer\s+(.+)$/i)?.[1].trim() ?? null;
    const queryToken = url.searchParams.get('token');
    const provided = bearer ?? queryToken;
    if (!provided || !safeTokenEquals(provided, options.token)) {
      const payload = JSON.stringify({
        jsonrpc: '2.0',
        error: { code: -32001, message: 'Unauthorized: provide Bearer token or ?token=...' },
        id: null,
      });
      res.writeHead(401, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(payload),
      });
      res.end(payload);
      return;
    }

    if (url.pathname === '/mcp' || url.pathname === '/') {
      void sessionManager.handleRequest(req, res);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, message: 'Not Found. Connect MCP client to /mcp' }));
  });

  let boundPort = options.port;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, options.host, () => {
      const addr = server.address() as AddressInfo | null;
      if (addr) boundPort = addr.port;
      resolve();
    });
  });

  return {
    url: `http://${options.host}:${boundPort}/mcp`,
    port: boundPort,
    close: async () => {
      await sessionManager.closeAll();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
      if (embeddedController && !options.controller) {
        await embeddedController.disconnect();
      }
    },
  };
}
