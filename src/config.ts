import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { z } from 'zod';
import { resolveAgentInvocation, type AcpAgentPreset } from './acp/agy.js';
import type { BotBackendType, OperatingProfile } from './types.js';

dotenv.config();

const boolFromEnv = (defaultValue: boolean) =>
  z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((val) => {
      if (val === undefined || val === '') return defaultValue;
      if (typeof val === 'boolean') return val;
      return ['1', 'true', 'yes', 'on'].includes(val.trim().toLowerCase());
    });

const intFromEnv = (defaultValue: number, min = 0, max = 65535) =>
  z
    .union([z.number(), z.string()])
    .optional()
    .transform((val) => {
      if (val === undefined || val === '') return defaultValue;
      const parsed = typeof val === 'number' ? val : Number.parseInt(val, 10);
      if (Number.isNaN(parsed)) return defaultValue;
      return Math.min(max, Math.max(min, parsed));
    });

const optionalTrimmed = z
  .string()
  .optional()
  .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined));

const ConfigSchema = z.object({
  backend: z.enum(['mineflayer', 'mod_bridge']).default('mineflayer'),
  mc: z.object({
    host: z.string().min(1).default('127.0.0.1'),
    port: intFromEnv(25565, 1, 65535),
    username: z.string().min(1).max(64).default('GeminiPlayer'),
    version: optionalTrimmed,
    auth: z.enum(['offline', 'microsoft']).default('offline'),
    profilesFolder: optionalTrimmed,
    profile: z.enum(['strict_survival', 'operator']).default('strict_survival'),
    owners: z.array(z.string()).default([]),
    geyserPrefix: z.string().default('.'),
    reconnectDelayMs: intFromEnv(5000, 1000, 120000),
    fastCommands: boolFromEnv(true),
    bodyLanguage: boolFromEnv(true),
    eventChatter: boolFromEnv(true),
    eventChatterScale: z
      .union([z.number(), z.string()])
      .optional()
      .transform((v) => {
        if (v === undefined || v === '') return 1.0;
        const n = typeof v === 'number' ? v : Number(v);
        return Number.isFinite(n) ? Math.max(0, Math.min(3, n)) : 1.0;
      }),
    replantSaplings: boolFromEnv(true),
    autoLogin: z.object({
      password: optionalTrimmed,
      loginCommand: z.string().min(1).default('/login {password}'),
      autoRegister: boolFromEnv(false),
      registerCommand: z.string().min(1).default('/register {password} {password}'),
      delayMs: intFromEnv(1500, 200, 30000),
    }),
  }),
  modBridge: z.object({
    host: z.string().min(1).default('127.0.0.1'),
    port: intFromEnv(38476, 0, 65535),
    token: z.string().min(1),
    actionTimeoutMs: intFromEnv(60000, 3000, 300000),
  }),
  acp: z.object({
    agentPreset: z.enum(['auto', 'agy', 'gemini']).default('gemini'),
    agentCommand: z.string().min(1).default('gemini'),
    agentArgs: z.array(z.string()).default(['--acp']),
    mcpTransport: z.enum(['stdio', 'http']).default('stdio'),
    sessionCwd: z.string().min(1).default(process.cwd()),
    persistSession: boolFromEnv(true),
    sessionId: optionalTrimmed,
    sessionFilePath: z.string().min(1),
    allowUnsafeTools: boolFromEnv(false),
    autoChatFallback: boolFromEnv(true),
    autonomousTickSec: intFromEnv(0, 0, 3600),
    persona: z
      .string()
      .default(
        '你是一位热情、机智、靠谱的 Minecraft 联机伙伴，像真人玩家一样自然聊天、协作生存、挖矿、建家、打怪和探索。'
      ),
    promptTimeoutMs: intFromEnv(180000, 10000, 600000),
    fallback: z.object({
      geminiApiKey: optionalTrimmed,
      geminiModel: z.string().min(1).default('gemini-2.5-flash'),
      openaiApiKey: optionalTrimmed,
      openaiBaseUrl: z.string().min(1).default('https://api.deepseek.com/v1'),
      openaiModel: z.string().min(1).default('deepseek-chat'),
      enableLocalRules: boolFromEnv(true),
    }),
  }),
  daemon: z.object({
    host: z.string().min(1).default('127.0.0.1'),
    port: intFromEnv(38475, 0, 65535),
    token: z.string().min(1),
    corsOrigin: z.string().default('*'),
  }),
  mcpHttp: z.object({
    host: z.string().min(1).default('127.0.0.1'),
    port: intFromEnv(38477, 0, 65535),
    corsOrigin: z.string().default('*'),
    sessionMode: z.enum(['stateful', 'stateless']).default('stateful'),
    fixedSessionId: optionalTrimmed,
  }),
  memoryPath: z.string().min(1),
});

export type AppConfig = z.infer<typeof ConfigSchema>;

export interface CliOverrides {
  backend?: BotBackendType;
  host?: string;
  port?: number;
  username?: string;
  version?: string;
  auth?: 'offline' | 'microsoft';
  profilesFolder?: string;
  profile?: OperatingProfile;
  owners?: string[];
  geyserPrefix?: string;
  autoLoginPassword?: string;
  autoLoginCommand?: string;
  autoRegister?: boolean;
  autoRegisterCommand?: string;
  autoLoginDelayMs?: number;
  modBridgeHost?: string;
  modBridgePort?: number;
  modBridgeToken?: string;
  agentPreset?: AcpAgentPreset;
  agentCommand?: string;
  agentArgs?: string[];
  mcpTransport?: 'stdio' | 'http';
  sessionCwd?: string;
  persistSession?: boolean;
  sessionId?: string;
  sessionFilePath?: string;
  daemonHost?: string;
  daemonPort?: number;
  daemonToken?: string;
  mcpHttpHost?: string;
  mcpHttpPort?: number;
  mcpCorsOrigin?: string;
  mcpSessionMode?: 'stateful' | 'stateless';
  mcpFixedSessionId?: string;
  autonomousTickSec?: number;
  allowUnsafeTools?: boolean;
  persona?: string;
  memoryPath?: string;
  fastCommands?: boolean;
  bodyLanguage?: boolean;
  eventChatter?: boolean;
  replantSaplings?: boolean;
  geminiApiKey?: string;
  geminiModel?: string;
  openaiApiKey?: string;
  openaiBaseUrl?: string;
  openaiModel?: string;
}

function splitCsv(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function splitArgs(raw: string | undefined): string[] {
  if (!raw || !raw.trim()) return ['--acp'];
  const matches = raw.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g);
  if (!matches) return ['--acp'];
  return matches.map((token) => token.replace(/^['"]|['"]$/g, ''));
}

function findExecutableOnPathSync(bin: string): boolean {
  const pathEnv = process.env.PATH ?? '';
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  for (const dir of dirs) {
    for (const ext of exts) {
      const full = path.join(dir, bin + ext);
      try {
        fs.accessSync(full, fs.constants.X_OK);
        return true;
      } catch {
        // continue
      }
    }
  }
  return false;
}

export function loadConfig(overrides: CliOverrides = {}): AppConfig {
  const env = process.env;
  const resolvedCwd = path.resolve(
    overrides.sessionCwd ?? env.ACP_SESSION_CWD ?? process.cwd()
  );
  const daemonToken =
    overrides.daemonToken ??
    (env.DAEMON_TOKEN && env.DAEMON_TOKEN.trim().length > 0
      ? env.DAEMON_TOKEN.trim()
      : crypto.randomBytes(16).toString('hex'));

  const modBridgeToken =
    overrides.modBridgeToken ??
    (env.MOD_BRIDGE_TOKEN && env.MOD_BRIDGE_TOKEN.trim().length > 0
      ? env.MOD_BRIDGE_TOKEN.trim()
      : daemonToken);

  const authMode =
    overrides.auth ?? (env.MC_AUTH as 'offline' | 'microsoft' | undefined) ?? 'offline';
  const rawProfilesFolder = overrides.profilesFolder ?? env.MC_PROFILES_FOLDER;
  const resolvedProfilesFolder =
    rawProfilesFolder && rawProfilesFolder.trim().length > 0
      ? path.resolve(rawProfilesFolder.trim())
      : authMode === 'microsoft'
        ? path.join(resolvedCwd, '.mc-auth-cache')
        : undefined;

  const resolvedMemoryPath =
    overrides.memoryPath ??
    env.BOT_MEMORY_PATH ??
    path.join(resolvedCwd, 'memory.json');
  const resolvedSessionFilePath =
    overrides.sessionFilePath ??
    (env.ACP_SESSION_FILE && env.ACP_SESSION_FILE.trim().length > 0
      ? path.resolve(env.ACP_SESSION_FILE.trim())
      : path.join(path.dirname(path.resolve(resolvedMemoryPath)), '.mc-acp-session.json'));

  const rawPreset = (overrides.agentPreset ?? env.ACP_AGENT ?? '').trim().toLowerCase();
  const normalizedPreset: AcpAgentPreset | undefined =
    rawPreset === 'agy' || rawPreset === 'antigravity'
      ? 'agy'
      : rawPreset === 'gemini'
        ? 'gemini'
        : rawPreset === 'auto'
          ? 'auto'
          : undefined;
  const autoDetectedCmd =
    normalizedPreset === 'auto'
      ? findExecutableOnPathSync('agy')
        ? 'agy'
        : 'gemini'
      : undefined;
  const resolvedAgent = resolveAgentInvocation({
    preset: normalizedPreset,
    command: overrides.agentCommand ?? env.ACP_AGENT_COMMAND,
    explicitArgs: overrides.agentArgs,
    rawEnvArgs: env.ACP_AGENT_ARGS,
    splitArgsFn: splitArgs,
    autoDetectedCommand: autoDetectedCmd,
  });

  return ConfigSchema.parse({
    backend:
      overrides.backend ??
      (env.MC_BACKEND as BotBackendType | undefined) ??
      'mineflayer',
    mc: {
      host: overrides.host ?? env.MC_HOST ?? '127.0.0.1',
      port: overrides.port ?? env.MC_PORT ?? 25565,
      username: overrides.username ?? env.MC_USERNAME ?? 'GeminiPlayer',
      version: overrides.version ?? env.MC_VERSION,
      auth: authMode,
      profilesFolder: resolvedProfilesFolder,
      profile:
        overrides.profile ??
        (env.MC_PROFILE as OperatingProfile | undefined) ??
        'strict_survival',
      owners: overrides.owners ?? splitCsv(env.MC_OWNERS),
      geyserPrefix: overrides.geyserPrefix ?? env.MC_GEYSER_PREFIX ?? '.',
      reconnectDelayMs: env.MC_RECONNECT_DELAY_MS ?? 5000,
      fastCommands: overrides.fastCommands ?? env.MC_FAST_COMMANDS ?? true,
      bodyLanguage: overrides.bodyLanguage ?? env.MC_BODY_LANGUAGE ?? true,
      eventChatter: overrides.eventChatter ?? env.MC_EVENT_CHATTER ?? true,
      eventChatterScale: env.MC_EVENT_CHATTER_SCALE ?? 1.0,
      replantSaplings: overrides.replantSaplings ?? env.MC_REPLANT_SAPLINGS ?? true,
      autoLogin: {
        password: overrides.autoLoginPassword ?? env.MC_AUTO_LOGIN_PASSWORD,
        loginCommand:
          overrides.autoLoginCommand ?? env.MC_AUTO_LOGIN_COMMAND ?? '/login {password}',
        autoRegister: overrides.autoRegister ?? env.MC_AUTO_REGISTER ?? false,
        registerCommand:
          overrides.autoRegisterCommand ??
          env.MC_AUTO_REGISTER_COMMAND ??
          '/register {password} {password}',
        delayMs: overrides.autoLoginDelayMs ?? env.MC_AUTO_LOGIN_DELAY_MS ?? 1500,
      },
    },
    modBridge: {
      host: overrides.modBridgeHost ?? env.MOD_BRIDGE_HOST ?? '127.0.0.1',
      port: overrides.modBridgePort ?? env.MOD_BRIDGE_PORT ?? 38476,
      token: modBridgeToken,
      actionTimeoutMs: env.MOD_BRIDGE_TIMEOUT_MS ?? 60000,
    },
    acp: {
      agentPreset: normalizedPreset ?? (resolvedAgent.isAgy ? 'agy' : 'gemini'),
      agentCommand: resolvedAgent.command,
      agentArgs: resolvedAgent.args,
      mcpTransport:
        overrides.mcpTransport ??
        (env.ACP_MCP_TRANSPORT === 'http' ? 'http' : 'stdio'),
      sessionCwd: resolvedCwd,
      persistSession: overrides.persistSession ?? env.ACP_PERSIST_SESSION ?? true,
      sessionId: overrides.sessionId ?? env.ACP_SESSION_ID,
      sessionFilePath: resolvedSessionFilePath,
      allowUnsafeTools: overrides.allowUnsafeTools ?? env.ACP_ALLOW_UNSAFE_TOOLS ?? false,
      autoChatFallback: env.ACP_AUTO_CHAT_FALLBACK ?? true,
      autonomousTickSec: overrides.autonomousTickSec ?? env.ACP_AUTONOMOUS_TICK_SEC ?? 0,
      persona: overrides.persona ?? env.BOT_PERSONA,
      promptTimeoutMs: env.ACP_PROMPT_TIMEOUT_MS ?? 180000,
      fallback: {
        geminiApiKey: overrides.geminiApiKey ?? env.GEMINI_API_KEY,
        geminiModel: overrides.geminiModel ?? env.FALLBACK_GEMINI_MODEL ?? 'gemini-2.5-flash',
        openaiApiKey: overrides.openaiApiKey ?? env.FALLBACK_OPENAI_API_KEY,
        openaiBaseUrl:
          overrides.openaiBaseUrl ??
          env.FALLBACK_OPENAI_BASE_URL ??
          'https://api.deepseek.com/v1',
        openaiModel: overrides.openaiModel ?? env.FALLBACK_OPENAI_MODEL ?? 'deepseek-chat',
        enableLocalRules: env.FALLBACK_LOCAL_RULES ?? true,
      },
    },
    daemon: {
      host: overrides.daemonHost ?? env.DAEMON_HOST ?? '127.0.0.1',
      port: overrides.daemonPort ?? env.DAEMON_PORT ?? 38475,
      token: daemonToken,
      corsOrigin: overrides.mcpCorsOrigin ?? env.MCP_CORS_ORIGIN ?? '*',
    },
    mcpHttp: {
      host: overrides.mcpHttpHost ?? env.MCP_HTTP_HOST ?? '127.0.0.1',
      port: overrides.mcpHttpPort ?? env.MCP_HTTP_PORT ?? 38477,
      corsOrigin: overrides.mcpCorsOrigin ?? env.MCP_CORS_ORIGIN ?? '*',
      sessionMode:
        overrides.mcpSessionMode ??
        (env.MCP_HTTP_SESSION_MODE as 'stateful' | 'stateless' | undefined) ??
        'stateful',
      fixedSessionId: overrides.mcpFixedSessionId ?? env.MCP_HTTP_SESSION_ID,
    },
    memoryPath: resolvedMemoryPath,
  });
}
