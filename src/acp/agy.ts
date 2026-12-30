import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export type AcpAgentPreset = 'auto' | 'agy' | 'gemini';

export interface AgyEnvInfo {
  available: boolean;
  command: string;
  version: string | null;
  configDir: string;
  configDirExists: boolean;
}

export interface ResolveAgentOptions {
  preset?: AcpAgentPreset;
  command?: string;
  explicitArgs?: string[];
  rawEnvArgs?: string;
  splitArgsFn: (raw: string | undefined) => string[];
  autoDetectedCommand?: string;
}

export interface ResolvedAgentInvocation {
  preset: AcpAgentPreset | 'custom';
  command: string;
  args: string[];
  isAgy: boolean;
}

/**
 * Returns true if the executable name/path points to the Google Antigravity CLI (`agy`).
 */
export function isAgyCommand(command: string | undefined): boolean {
  if (!command) return false;
  const base = path.basename(command.trim()).toLowerCase();
  return (
    base === 'agy' ||
    base === 'agy.exe' ||
    base === 'agy.cmd' ||
    base === 'antigravity' ||
    base === 'antigravity.exe'
  );
}

/**
 * Resolves the ACP agent executable and arguments with smart defaults for
 * Google Antigravity (`agy acp --stdio`) vs Gemini CLI (`gemini --acp`).
 */
export function resolveAgentInvocation(opts: ResolveAgentOptions): ResolvedAgentInvocation {
  const preset = opts.preset;
  let command = opts.command?.trim();

  if (!command) {
    if (preset === 'agy') {
      command = 'agy';
    } else if (preset === 'gemini') {
      command = 'gemini';
    } else if (preset === 'auto') {
      command = opts.autoDetectedCommand || 'gemini';
    } else {
      command = 'gemini';
    }
  }

  const agy = isAgyCommand(command);

  let args: string[];
  if (opts.explicitArgs && opts.explicitArgs.length > 0) {
    args = [...opts.explicitArgs];
  } else if (opts.rawEnvArgs && opts.rawEnvArgs.trim().length > 0) {
    args = opts.splitArgsFn(opts.rawEnvArgs);
  } else {
    args = agy ? ['acp', '--stdio'] : ['--acp'];
  }

  const resolvedPreset: AcpAgentPreset | 'custom' = agy
    ? 'agy'
    : path.basename(command).toLowerCase().startsWith('gemini')
      ? 'gemini'
      : 'custom';

  return {
    preset: resolvedPreset,
    command,
    args,
    isAgy: agy,
  };
}

/**
 * Probes whether the Google Antigravity CLI (`agy`) is installed on this host.
 */
export async function detectAgyCli(command = 'agy'): Promise<AgyEnvInfo> {
  const configDir = path.join(os.homedir(), '.gemini', 'antigravity-cli');
  let configDirExists = false;
  try {
    const st = await fs.stat(configDir);
    configDirExists = st.isDirectory();
  } catch {
    configDirExists = false;
  }

  try {
    const { stdout, stderr } = await execFileAsync(command, ['--version'], { timeout: 5000 });
    const combined = `${stdout}\n${stderr}`.trim();
    const versionMatch = combined.match(/(\d+\.\d+\.\d+[0-9a-zA-Z._-]*)/);
    return {
      available: true,
      command,
      version: versionMatch ? versionMatch[1] : combined.split('\n')[0]?.trim() || 'installed',
      configDir,
      configDirExists,
    };
  } catch {
    return {
      available: false,
      command,
      version: null,
      configDir,
      configDirExists,
    };
  }
}

export interface AgyMcpSnippetOptions {
  name?: string;
  baseUrl: string;
  token: string;
  usePathToken?: boolean;
}

/**
 * Builds the exact `agy mcp add` shell command to attach this daemon's
 * Streamable HTTP MCP server to Google Antigravity CLI / App / IDE.
 */
export function buildAgyMcpAddCommand(options: AgyMcpSnippetOptions): string {
  const serverName = (options.name?.trim() || 'minecraft').replace(/[^a-zA-Z0-9_-]/g, '-');
  const cleanBase = options.baseUrl.replace(/\/+$/, '');
  if (options.usePathToken) {
    const url = `${cleanBase}/mcp/${encodeURIComponent(options.token)}`;
    return `agy mcp add ${serverName} ${url}`;
  }
  const url = `${cleanBase}/mcp`;
  return `agy mcp add --header "Authorization: Bearer ${options.token}" ${serverName} ${url}`;
}

/**
 * Builds a ready-to-paste `mcp_config.json` snippet for Antigravity IDE / App / CLI
 * (`~/.gemini/antigravity/mcp_config.json` or `~/.gemini/config/mcp_config.json`).
 */
export function buildAgyMcpConfigSnippet(options: AgyMcpSnippetOptions): Record<string, unknown> {
  const serverName = (options.name?.trim() || 'minecraft').replace(/[^a-zA-Z0-9_-]/g, '-');
  const cleanBase = options.baseUrl.replace(/\/+$/, '');
  if (options.usePathToken) {
    return {
      mcpServers: {
        [serverName]: {
          serverUrl: `${cleanBase}/mcp/${encodeURIComponent(options.token)}`,
        },
      },
    };
  }
  return {
    mcpServers: {
      [serverName]: {
        serverUrl: `${cleanBase}/mcp`,
        headers: {
          Authorization: `Bearer ${options.token}`,
        },
      },
    },
  };
}

/**
 * Runs `agy mcp add` to register either a remote Streamable HTTP MCP endpoint
 * or a local stdio `mc-gemini-acp mcp --daemon` server into Antigravity.
 */
export async function registerAgyMcpServer(options: {
  agyCommand?: string;
  name?: string;
  httpUrl?: string;
  token?: string;
  usePathToken?: boolean;
  stdioDaemonUrl?: string;
  cliEntryPath?: string;
}): Promise<{ ok: boolean; commandLine: string; output: string }> {
  const bin = options.agyCommand ?? 'agy';
  const serverName = (options.name?.trim() || 'minecraft').replace(/[^a-zA-Z0-9_-]/g, '-');

  let args: string[];
  if (options.httpUrl) {
    const clean = options.httpUrl.replace(/\/+$/, '');
    if (options.token && options.usePathToken) {
      const url = clean.includes('/mcp/')
        ? clean
        : `${clean.replace(/\/mcp$/, '')}/mcp/${encodeURIComponent(options.token)}`;
      args = ['mcp', 'add', '--type', 'http', serverName, url];
    } else if (options.token) {
      const url = clean.endsWith('/mcp') ? clean : `${clean}/mcp`;
      args = [
        'mcp',
        'add',
        '--type',
        'http',
        '--header',
        `Authorization: Bearer ${options.token}`,
        serverName,
        url,
      ];
    } else {
      args = ['mcp', 'add', '--type', 'http', serverName, clean];
    }
  } else {
    const entry = options.cliEntryPath ?? path.resolve(process.cwd(), 'dist/cli.js');
    const daemonUrl = options.stdioDaemonUrl ?? 'http://127.0.0.1:38475';
    args = ['mcp', 'add', '--type', 'stdio', '--env', `MC_DAEMON_URL=${daemonUrl}`];
    if (options.token) {
      args.push('--env', `MC_DAEMON_TOKEN=${options.token}`);
    }
    args.push(serverName, process.execPath, entry, 'mcp', '--daemon');
  }

  const commandLine = `${bin} ${args.map((a) => (a.includes(' ') ? `"${a}"` : a)).join(' ')}`;
  try {
    const { stdout, stderr } = await execFileAsync(bin, args, { timeout: 15_000 });
    return {
      ok: true,
      commandLine,
      output: `${stdout}\n${stderr}`.trim(),
    };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      commandLine,
      output: [e.stdout, e.stderr, e.message].filter(Boolean).join('\n').trim(),
    };
  }
}

export async function unregisterAgyMcpServer(options: {
  agyCommand?: string;
  name?: string;
}): Promise<{ ok: boolean; output: string }> {
  const bin = options.agyCommand ?? 'agy';
  const serverName = (options.name?.trim() || 'minecraft').replace(/[^a-zA-Z0-9_-]/g, '-');
  try {
    const { stdout, stderr } = await execFileAsync(bin, ['mcp', 'remove', serverName], {
      timeout: 10_000,
    });
    return { ok: true, output: `${stdout}\n${stderr}`.trim() };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      output: [e.stdout, e.stderr, e.message].filter(Boolean).join('\n').trim(),
    };
  }
}

/**
 * Runs interactive terminal OAuth login (`agy acp --login`) with inherited stdio.
 */
export async function runAgyAcpLogin(agyCommand = 'agy'): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(agyCommand, ['acp', '--login'], {
      stdio: 'inherit',
    });
    child.on('error', reject);
    child.on('close', (code) => resolve(code ?? 0));
  });
}
