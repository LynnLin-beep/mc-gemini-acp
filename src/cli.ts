#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, splitArgs, type CliOverrides } from './config.js';
import { BotController } from './bot/bot-controller.js';
import { listToolMetadata } from './bot/tool-registry.js';
import { ModBridgeController } from './bridge/mod-bridge-controller.js';
import { SUPPORTED_MOD_VERSION_MATRIX } from './bridge/version-compat.js';
import { BotDaemonServer } from './daemon/server.js';
import { ManagedBotBackend } from './daemon/connection-manager.js';
import {
  buildAgyMcpAddCommand,
  buildAgyMcpConfigSnippet,
  detectAgyCli,
  registerAgyMcpServer,
  runAgyAcpLogin,
  unregisterAgyMcpServer,
  type AcpAgentPreset,
} from './acp/agy.js';
import { FallbackPlanner } from './acp/fallback-planner.js';
import { startMcpStdioServer } from './mcp/server.js';
import { startMcpHttpServer } from './mcp/http-handler.js';
import { AcpMinecraftBridge } from './acp/bridge.js';
import type { BotBackendType, IBotBackend } from './types.js';

interface ParsedCli {
  command: string;
  subcommand?: string;
  flags: Record<string, string | boolean>;
}

function parseArgv(argv: string[]): ParsedCli {
  const args = argv.slice(2);
  let command = 'play';
  let subcommand: string | undefined;
  let startIdx = 0;

  if (args.length > 0 && !args[0].startsWith('-')) {
    command = args[0];
    startIdx = 1;
    if (command === 'agy' && args.length > 1 && !args[1].startsWith('-')) {
      subcommand = args[1];
      startIdx = 2;
    }
  }

  const flags: Record<string, string | boolean> = {};
  for (let i = startIdx; i < args.length; i++) {
    const token = args[i];
    if (!token.startsWith('--')) continue;
    const eqIdx = token.indexOf('=');
    if (eqIdx !== -1) {
      const key = token.slice(2, eqIdx);
      flags[key] = token.slice(eqIdx + 1);
    } else {
      const key = token.slice(2);
      const next = args[i + 1];
      if (next && !next.startsWith('--')) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    }
  }
  return { command, subcommand, flags };
}

function toOverrides(flags: Record<string, string | boolean>): CliOverrides {
  const str = (k: string) => (typeof flags[k] === 'string' ? (flags[k] as string) : undefined);
  const num = (k: string) => {
    const v = str(k);
    if (!v) return undefined;
    const n = Number.parseInt(v, 10);
    return Number.isNaN(n) ? undefined : n;
  };
  const agentArgsRaw = str('agent-args');

  return {
    backend: str('backend') as BotBackendType | undefined,
    host: str('host'),
    port: num('port'),
    username: str('username'),
    version: str('version'),
    auth: str('auth') as 'offline' | 'microsoft' | undefined,
    profilesFolder: str('profiles-folder'),
    profile: str('profile') as 'strict_survival' | 'operator' | undefined,
    owners: str('owners')?.split(',').map((s) => s.trim()).filter(Boolean),
    geyserPrefix: str('geyser-prefix'),
    autoLoginPassword: str('auto-login-password'),
    autoLoginCommand: str('auto-login-cmd'),
    autoRegister: flags['auto-register'] === true ? true : undefined,
    autoRegisterCommand: str('auto-register-cmd'),
    autoLoginDelayMs: num('auto-login-delay'),
    modBridgeHost: str('mod-bridge-host'),
    modBridgePort: num('mod-bridge-port'),
    modBridgeToken: str('mod-bridge-token'),
    agentPreset:
      flags.agy === true
        ? 'agy'
        : (str('agent') as AcpAgentPreset | undefined),
    agentCommand: str('agent-cmd'),
    agentArgs: agentArgsRaw ? splitArgs(agentArgsRaw) : undefined,
    mcpTransport: str('mcp-transport') as 'stdio' | 'http' | undefined,
    sessionCwd: str('cwd'),
    persistSession: flags['no-persist-session'] === true ? false : undefined,
    sessionId: str('session-id'),
    sessionFilePath: str('session-file'),
    daemonHost: str('daemon-host'),
    daemonPort: num('daemon-port'),
    daemonToken: str('daemon-token'),
    mcpHttpHost: str('mcp-host'),
    mcpHttpPort: num('mcp-port'),
    mcpCorsOrigin: str('cors-origin'),
    mcpSessionMode: str('mcp-session-mode') as 'stateful' | 'stateless' | undefined,
    mcpFixedSessionId: str('mcp-session-id'),
    autonomousTickSec: num('tick'),
    allowUnsafeTools: flags['allow-unsafe-tools'] === true ? true : undefined,
    persona: str('persona'),
    memoryPath: str('memory'),
  };
}

function printHelp(): void {
  console.log(`mc-gemini-acp — ACP & MCP bridge connecting Gemini to Minecraft (Vanilla & Modpacks)

Usage:
  mc-gemini-acp play [options]     Start Backend (Mineflayer or ModBridge) + Daemon + ACP bridge (Gemini / AGY)
  mc-gemini-acp daemon [options]   Start Backend + local HTTP/SSE control daemon only
  mc-gemini-acp agy <subcommand>   Google Antigravity (agy) integration: status | login | link | unlink
  mc-gemini-acp mcp [options]      Start MCP stdio/HTTP server (--daemon or --embedded)
  mc-gemini-acp tools              List all built-in Minecraft player tools
  mc-gemini-acp versions           Show supported Minecraft versions & Modpack build commands
  mc-gemini-acp help               Show this help message

Backend & Minecraft Options:
  --backend <type>          mineflayer (default) | mod_bridge (Fabric/NeoForge modpacks)
  --host <ip>               Minecraft server host (default: MC_HOST or 127.0.0.1)
  --port <num>              Minecraft server port (default: MC_PORT or 25565)
  --username <name>         Bot player username / Microsoft account label
  --version <ver>           Minecraft version, e.g. 1.21.1 (default: auto-detect)
  --auth <mode>             offline | microsoft (device-code auth, works on headless Linux)
  --profiles-folder <dir>   Microsoft OAuth token cache directory (default: ./.mc-auth-cache)
  --profile <mode>          strict_survival | operator (default: strict_survival)
  --owners <u1,u2>          Optional comma-separated owner usernames (auto-matches Geyser BE prefix)
  --geyser-prefix <str>     GeyserMC/Floodgate BE player prefix (default: ".")

Auto-Login Plugin Options (AuthMe / LoginSecurity / nLogin):
  --auto-login-password <p> Auto-login password (masked in logs; prefer MC_AUTO_LOGIN_PASSWORD env)
  --auto-login-cmd <tpl>    Login command template (default: "/login {password}")
  --auto-register           Also auto-register if server prompts to register
  --auto-register-cmd <tpl> Register command template (default: "/register {password} {password}")
  --auto-login-delay <ms>   Fallback delay after spawn before sending login (default: 1500)

Modpack Bridge Options (--backend mod_bridge):
  --mod-bridge-host <ip>    WebSocket bridge bind host (default: 127.0.0.1)
  --mod-bridge-port <port>  WebSocket bridge port (default: 38476)
  --mod-bridge-token <tok>  Bearer auth token shared with Fabric/NeoForge companion mod

ACP Options (for "play"):
  --agy                     Shorthand for --agent agy (uses Google Antigravity CLI: "agy acp --stdio")
  --agent <preset>          ACP agent preset: agy | gemini | auto (default: gemini)
  --agent-cmd <bin>         Custom ACP agent command (default: agy for --agy, else gemini)
  --agent-args "<args>"     ACP agent arguments (default: "acp --stdio" for agy, "--acp" for gemini)
  --mcp-transport <mode>    MCP transport passed to ACP session: stdio (default) | http (supported by agy)
  --session-id <id>         Pin/resume a specific ACP sessionId via session/load
  --session-file <path>     Path to persist the ACP sessionId across restarts
  --no-persist-session      Always start a fresh ACP session instead of resuming
  --tick <seconds>          Autonomous thinking interval in seconds (0 = event-driven only)
  --no-repl                 Disable interactive terminal prompt
  --allow-unsafe-tools      Also approve non-Minecraft ACP tool permissions (default: false)

MCP Options (for "mcp"):
  --daemon                  Proxy tools to running BotDaemonServer via MC_DAEMON_URL/TOKEN
  --embedded                Run backend directly inside the MCP server process
  --http                    Serve Streamable HTTP Remote/Web MCP at /mcp instead of stdio
  --mcp-host <ip>           HTTP MCP bind host (default: 127.0.0.1)
  --mcp-port <port>         HTTP MCP bind port (default: 38477)
  --mcp-session-mode <mode> stateful (default, persistent mcp-session-id + SSE) | stateless
  --mcp-session-id <id>     Optional pinned single mcp-session-id for reconnecting Web/CLI clients
  --cors-origin <origin>    CORS Allow-Origin header for Web MCP clients (default: "*")
`);
}

function registerShutdown(cleanup: () => Promise<void>): void {
  let closing = false;
  const handle = async (signal: string) => {
    if (closing) return;
    closing = true;
    console.error(`\n[mc-gemini-acp] Received ${signal}, shutting down cleanly...`);
    try {
      await cleanup();
    } finally {
      process.exit(0);
    }
  };
  process.once('SIGINT', () => void handle('SIGINT'));
  process.once('SIGTERM', () => void handle('SIGTERM'));
}

async function main(): Promise<void> {
  const { command, subcommand, flags } = parseArgv(process.argv);

  if (command === 'help' || flags.help === true) {
    printHelp();
    return;
  }

  if (command === 'agy') {
    const action = (subcommand ?? 'status').toLowerCase();
    const agyBin = typeof flags['agent-cmd'] === 'string' ? flags['agent-cmd'] : 'agy';
    const config = loadConfig(toOverrides(flags));
    const serverName = typeof flags.name === 'string' ? flags.name : 'minecraft';
    const baseUrl =
      typeof flags.url === 'string'
        ? flags.url
        : process.env.MC_DAEMON_URL || `http://127.0.0.1:${config.daemon.port}`;
    const token =
      typeof flags.token === 'string'
        ? flags.token
        : process.env.MC_DAEMON_TOKEN || config.daemon.token;

    if (action === 'status') {
      const envInfo = await detectAgyCli(agyBin);
      console.log('Google Antigravity (agy) Integration Status:\n');
      console.log(`  CLI binary : ${envInfo.available ? `${envInfo.command} v${envInfo.version} (ready)` : `${envInfo.command} (not found on PATH)`}`);
      console.log(`  Config dir : ${envInfo.configDir} (${envInfo.configDirExists ? 'exists' : 'not initialized'})`);
      console.log('\n1. Run full ACP bridge powered by Antigravity CLI:');
      console.log('   mc-gemini-acp play --agy');
      console.log('\n2. Register this daemon as an HTTP MCP server inside agy:');
      console.log(`   ${buildAgyMcpAddCommand({ name: serverName, baseUrl, token, usePathToken: false })}`);
      console.log('\n3. Or paste into Antigravity IDE/App mcp_config.json:');
      console.log(JSON.stringify(buildAgyMcpConfigSnippet({ name: serverName, baseUrl, token }), null, 2));
      return;
    }

    if (action === 'login') {
      console.log(`[AGY] Launching "${agyBin} acp --login" for interactive Google sign-in...`);
      const code = await runAgyAcpLogin(agyBin);
      process.exit(code);
    }

    if (action === 'link') {
      const useStdio = flags.stdio === true;
      const thisFile = fileURLToPath(import.meta.url);
      const cliEntry = path.resolve(path.dirname(thisFile), 'cli.js');
      const res = await registerAgyMcpServer({
        agyCommand: agyBin,
        name: serverName,
        httpUrl: useStdio ? undefined : baseUrl,
        token,
        usePathToken: flags['path-token'] === true,
        stdioDaemonUrl: baseUrl,
        cliEntryPath: cliEntry,
      });
      console.log(`[AGY] $ ${res.commandLine}`);
      if (res.output) console.log(res.output);
      if (!res.ok) process.exit(1);
      return;
    }

    if (action === 'unlink') {
      const res = await unregisterAgyMcpServer({ agyCommand: agyBin, name: serverName });
      if (res.output) console.log(res.output);
      if (!res.ok) process.exit(1);
      return;
    }

    console.error(`Unknown agy subcommand: "${action}". Use: status | login | link | unlink`);
    process.exit(1);
  }

  if (command === 'versions') {
    console.log('Supported Minecraft Multi-Version Matrix:\n');
    console.log('  - Mineflayer backend (vanilla/plugin): MC Java 1.8.8 ~ 1.21.4+ (auto-detect)');
    console.log('  - ModBridge backend (Fabric / Forge / NeoForge):\n');
    for (const entry of SUPPORTED_MOD_VERSION_MATRIX) {
      console.log(
        `    * MC ${entry.mcVersion.padEnd(7)} | Java ${entry.javaVersion} | Loaders: ${entry.loaders.join(', ').padEnd(18)} | ${entry.notes}`
      );
    }
    console.log('\nBuild a companion bridge JAR for any target version:');
    console.log('  cd mod-bridge/<fabric|forge|neoforge> && gradle build -Pmc_version=<mc_version>');
    return;
  }

  if (command === 'tools') {
    const tools = listToolMetadata();
    const byCat = new Map<string, typeof tools>();
    for (const t of tools) {
      const list = byCat.get(t.category) ?? [];
      list.push(t);
      byCat.set(t.category, list);
    }
    console.log(`Total Minecraft Player Tools: ${tools.length}\n`);
    for (const [cat, list] of byCat) {
      console.log(`[${cat.toUpperCase()}] (${list.length})`);
      for (const t of list) {
        console.log(`  - ${t.name}: ${t.description}`);
      }
      console.log('');
    }
    return;
  }

  const config = loadConfig(toOverrides(flags));

  if (command === 'mcp') {
    const isEmbedded =
      flags.embedded === true ||
      (!flags.daemon && !process.env.MC_DAEMON_URL);

    if (flags.http === true) {
      const { url, close } = await startMcpHttpServer({
        mode: isEmbedded ? 'embedded' : 'daemon',
        host: config.mcpHttp.host,
        port: config.mcpHttp.port,
        token: config.daemon.token,
        corsOrigin: config.mcpHttp.corsOrigin,
        sessionMode: config.mcpHttp.sessionMode,
        fixedSessionId: config.mcpHttp.fixedSessionId,
        geyserPrefix: config.mc.geyserPrefix,
        config: isEmbedded ? config : undefined,
        daemonUrl: process.env.MC_DAEMON_URL,
        daemonToken: process.env.MC_DAEMON_TOKEN,
      });
      console.log(
        `[Web/Remote MCP] Streamable HTTP listening at ${url} (sessionMode=${config.mcpHttp.sessionMode}${config.mcpHttp.fixedSessionId ? `, fixedSessionId=${config.mcpHttp.fixedSessionId}` : ''})`
      );
      console.log(`[Web/Remote MCP] Authorization: Bearer ${config.daemon.token}`);
      console.log(`[Web/Remote MCP] Or URL with token: ${url}?token=${config.daemon.token}`);
      registerShutdown(close);
      return;
    }

    const { close } = await startMcpStdioServer({
      mode: isEmbedded ? 'embedded' : 'daemon',
      config: isEmbedded ? config : undefined,
      daemonUrl: process.env.MC_DAEMON_URL,
      daemonToken: process.env.MC_DAEMON_TOKEN,
    });
    registerShutdown(close);
    return;
  }

  if (command === 'daemon') {
    const manager = new ManagedBotBackend(config);
    const planner = new FallbackPlanner(config);
    const daemon = new BotDaemonServer({
      host: config.daemon.host,
      port: config.daemon.port,
      token: config.daemon.token,
      corsOrigin: config.daemon.corsOrigin,
      mcpSessionMode: config.mcpHttp.sessionMode,
      mcpFixedSessionId: config.mcpHttp.fixedSessionId,
      geyserPrefix: config.mc.geyserPrefix,
      controller: manager,
      manager,
      promptHandler: async (text, persona) => {
        const snap = manager.getSnapshot();
        const fullPrompt = persona
          ? `【人格设定：${persona.name}】${persona.prompt}\n\n【用户指令】${text}`
          : text;
        const decision = await planner.plan(fullPrompt, [], snap);
        if (!decision) {
          return {
            ok: false,
            reply:
              '当前为纯 Daemon 模式且未配置可用的 Gemini/OpenAI API 密钥。你可以在 .env 配置 GEMINI_API_KEY，或切换到 mc-gemini-acp 模式直接共用容器内 Gemini CLI ACP 会话窗口。',
          };
        }
        await planner.executeDecision(manager, decision, () => false);
        return {
          ok: true,
          reply:
            decision.say ||
            `已执行工具：${decision.toolCalls.map((t) => t.name).join(', ') || '无'}`,
          engine: decision.engine,
          toolCalls: decision.toolCalls.map((t) => t.name),
          sessionId: null,
        };
      },
    });
    const { url } = await daemon.start();
    await manager.connect();
    console.log(`[Daemon] Ready at ${url} (backend=${config.backend})`);
    console.log(`[Web Panel] ${url}/?token=${daemon.token}`);
    console.log(`[Web/Remote MCP] ${url}/mcp`);
    console.log(`[Daemon] MC_DAEMON_URL=${url}`);
    console.log(`[Daemon] MC_DAEMON_TOKEN=${daemon.token}`);
    if (manager.activeBackend instanceof ModBridgeController) {
      console.log(`[ModBridge] WebSocket URL: ${manager.activeBackend.wsUrl}`);
      console.log(`[ModBridge] MOD_BRIDGE_TOKEN=${manager.activeBackend.token}`);
    }
    manager.on('bot_event', (ev) => {
      console.log(`[MC][${ev.type}] ${ev.summary}`);
    });
    registerShutdown(async () => {
      await manager.disconnect();
      await daemon.stop();
    });
    return;
  }

  if (command === 'play') {
    const bridge = new AcpMinecraftBridge({
      config,
      enableRepl: flags['no-repl'] !== true && Boolean(process.stdin.isTTY),
    });
    registerShutdown(() => bridge.stop());
    await bridge.start();
    return;
  }

  console.error(`Unknown command: "${command}". Run "mc-gemini-acp help" for usage.`);
  process.exit(1);
}

main().catch((err) => {
  console.error('[mc-gemini-acp] Fatal error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
