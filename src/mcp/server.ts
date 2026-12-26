import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { BotController } from '../bot/bot-controller.js';
import { formatSnapshotCompact } from '../bot/perception.js';
import { MC_TOOLS } from '../bot/tool-registry.js';
import { ModBridgeController } from '../bridge/mod-bridge-controller.js';
import type { AppConfig } from '../config.js';
import { BotDaemonClient } from '../daemon/client.js';
import type { ActionResult, BotSnapshot, IBotBackend } from '../types.js';

export interface McpServerStartOptions {
  mode: 'daemon' | 'embedded';
  daemonUrl?: string;
  daemonToken?: string;
  config?: AppConfig;
  controller?: IBotBackend;
}

export function createMinecraftMcpServer(
  backend: {
    getState: () => Promise<BotSnapshot>;
    callTool: (name: string, args: Record<string, unknown>) => Promise<ActionResult>;
    getActivePersona?: () => Promise<{ name: string; prompt: string } | null>;
  },
  options: { geyserPrefix?: string } = {}
): McpServer {
  const server = new McpServer({
    name: 'mc-gemini-acp',
    version: '1.0.0',
  });

  // Expose live Minecraft state as an MCP Resource
  server.resource('minecraft-state', 'minecraft://state', async (uri) => {
    const snapshot = await backend.getState();
    return {
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: JSON.stringify(
            {
              summary: formatSnapshotCompact(snapshot, options.geyserPrefix),
              snapshot,
            },
            null,
            2
          ),
        },
      ],
    };
  });

  // Expose cross-client shared persistent memory (waypoints, notes, episodes, active plan,
  // shared chests, mood, active persona, and recent chat) so Web MCP and CLI sessions share one continuous context.
  server.resource('minecraft-memory', 'minecraft://memory', async (uri) => {
    const [snapshot, activePersona] = await Promise.all([
      backend.getState(),
      backend.getActivePersona?.().catch(() => null) ?? Promise.resolve(null),
    ]);
    return {
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: JSON.stringify(
            {
              continuityHint:
                'Shared persistent Minecraft memory synced across ACP, CLI MCP, and Web Streamable HTTP MCP. Follow activePersona (if set) and continue seamlessly from this context without re-introducing yourself.',
              activePersona,
              bot: {
                username: snapshot.username,
                connected: snapshot.connected,
                dimension: snapshot.dimension,
                position: snapshot.position,
                activeTask: snapshot.activeTask,
                mood: snapshot.mood,
              },
              activePlan: snapshot.activePlan,
              waypoints: snapshot.waypoints,
              sharedChests: snapshot.sharedChests,
              notes: snapshot.notes,
              episodes: snapshot.episodes,
              recentChat: snapshot.recentChat,
            },
            null,
            2
          ),
        },
      ],
    };
  });

  // Register every player skill from MC_TOOLS
  for (const tool of MC_TOOLS) {
    server.tool(tool.name, tool.description, tool.shape, async (args) => {
      try {
        const result = await backend.callTool(tool.name, (args ?? {}) as Record<string, unknown>);
        const payloadText =
          result.data !== undefined
            ? `${result.message}\n\n${JSON.stringify(result.data, null, 2)}`
            : result.message;
        return {
          content: [{ type: 'text', text: payloadText }],
          isError: !result.ok,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          content: [{ type: 'text', text: `Tool "${tool.name}" error: ${msg}` }],
          isError: true,
        };
      }
    });
  }

  return server;
}

export async function startMcpStdioServer(options: McpServerStartOptions): Promise<{
  server: McpServer;
  close: () => Promise<void>;
}> {
  let embeddedController: IBotBackend | null = null;
  let backend: {
    getState: () => Promise<BotSnapshot>;
    callTool: (name: string, args: Record<string, unknown>) => Promise<ActionResult>;
  };

  if (options.mode === 'daemon') {
    const url = options.daemonUrl ?? process.env.MC_DAEMON_URL;
    const token = options.daemonToken ?? process.env.MC_DAEMON_TOKEN;
    if (!url || !token) {
      throw new Error(
        'Daemon MCP mode requires MC_DAEMON_URL and MC_DAEMON_TOKEN (or pass --embedded to run bot inside MCP server).'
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
        throw new Error('Embedded MCP mode requires AppConfig.');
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

  const server = createMinecraftMcpServer(backend, {
    geyserPrefix: options.config?.mc.geyserPrefix,
  });
  const transport = new StdioServerTransport();
  await server.connect(transport);

  return {
    server,
    close: async () => {
      await server.close();
      if (embeddedController && !options.controller) {
        await embeddedController.disconnect();
      }
    },
  };
}
