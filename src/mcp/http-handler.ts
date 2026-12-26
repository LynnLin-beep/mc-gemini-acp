import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import crypto from 'node:crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { BotController } from '../bot/bot-controller.js';
import { ModBridgeController } from '../bridge/mod-bridge-controller.js';
import type { AppConfig } from '../config.js';
import { BotDaemonClient } from '../daemon/client.js';
import type { ActionResult, BotSnapshot, IBotBackend } from '../types.js';
import { createMinecraftMcpServer } from './server.js';

export interface McpBackendAdapter {
  getState: () => Promise<BotSnapshot>;
  callTool: (name: string, args: Record<string, unknown>) => Promise<ActionResult>;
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
  options: { corsOrigin?: string } = {}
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

  const server = createMinecraftMcpServer(backend);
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

export interface McpHttpServerStartOptions {
  mode: 'daemon' | 'embedded';
  host: string;
  port: number;
  token: string;
  corsOrigin?: string;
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

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1'}`);
    applyMcpCorsHeaders(res, options.corsOrigin ?? '*');

    if ((req.method ?? '').toUpperCase() === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (url.pathname === '/health') {
      const payload = JSON.stringify({ ok: true, transport: 'streamable-http-mcp', endpoint: '/mcp' });
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(payload),
      });
      res.end(payload);
      return;
    }

    // Auth check: Authorization: Bearer <token> OR ?token=<token>
    const authHeader = req.headers.authorization;
    const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : null;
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
      void handleStreamableHttpMcpRequest(backend, req, res, { corsOrigin: options.corsOrigin });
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
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (embeddedController && !options.controller) {
        await embeddedController.disconnect();
      }
    },
  };
}
