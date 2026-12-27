import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import prismarineAuth from 'prismarine-auth';
import type { MsaCodeData } from '../bot/bot-controller.js';
import type { ModBotIdentity, ModProfileProperty } from './mod-protocol.js';

const { Authflow } = prismarineAuth;
const execFileAsync = promisify(execFile);

export interface ResolveIdentityOptions {
  auth: 'offline' | 'microsoft';
  username: string;
  profilesFolder?: string;
  onMsaCode?: (data: MsaCodeData) => void;
  authflowFactory?: (
    username: string,
    cacheDir: string,
    onCode: (data: MsaCodeData) => void
  ) => {
    getMinecraftJavaToken: (opts?: { fetchProfile?: boolean }) => Promise<{
      profile?: { id?: string; name?: string };
    }>;
  };
  fetchImpl?: typeof fetch;
}

export function computeOfflinePlayerUuid(username: string): string {
  const hash = crypto.createHash('md5').update(`OfflinePlayer:${username}`, 'utf8').digest();
  hash[6] = (hash[6]! & 0x0f) | 0x30;
  hash[8] = (hash[8]! & 0x3f) | 0x80;
  return formatUuid(hash.toString('hex'));
}

export function formatUuid(raw: string): string {
  const clean = raw.replace(/-/g, '').trim().toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(clean)) {
    throw new Error(`Invalid Minecraft UUID: "${raw}"`);
  }
  return `${clean.slice(0, 8)}-${clean.slice(8, 12)}-${clean.slice(12, 16)}-${clean.slice(16, 20)}-${clean.slice(20)}`;
}

async function fetchJsonWithProxyFallback(
  url: string,
  fetchImpl?: typeof fetch
): Promise<Record<string, unknown> | null> {
  // When an explicit fetchImpl is provided (e.g. unit tests), use it directly.
  if (fetchImpl) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetchImpl(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!res.ok) return null;
      return (await res.json()) as Record<string, unknown>;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  // Node native fetch does not automatically honor HTTP_PROXY/HTTPS_PROXY.
  // If a proxy env var is configured, prefer curl (which honors proxy env cleanly),
  // falling back to native fetch otherwise.
  const proxy = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.ALL_PROXY;
  if (proxy) {
    try {
      const { stdout } = await execFileAsync(
        'curl',
        ['-sS', '-f', '-m', '10', '-x', proxy, '-H', 'Accept: application/json', url],
        { maxBuffer: 1024 * 1024 }
      );
      return JSON.parse(stdout) as Record<string, unknown>;
    } catch {
      // fall through to native fetch
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchMojangProfileByUsername(
  username: string,
  fetchImpl?: typeof fetch
): Promise<{ id: string; name: string } | null> {
  const clean = username.trim();
  if (!/^[A-Za-z0-9_]{3,16}$/.test(clean)) return null;
  const body = await fetchJsonWithProxyFallback(
    `https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(clean)}`,
    fetchImpl
  );
  if (body && typeof body.id === 'string' && typeof body.name === 'string') {
    return { id: body.id, name: body.name };
  }
  return null;
}

export async function fetchMojangSignedProperties(
  uuid: string,
  fetchImpl?: typeof fetch
): Promise<ModProfileProperty[]> {
  const compact = uuid.replace(/-/g, '').trim().toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(compact)) {
    return [];
  }

  const body = await fetchJsonWithProxyFallback(
    `https://sessionserver.mojang.com/session/minecraft/profile/${compact}?unsigned=false`,
    fetchImpl
  );
  if (!body || !Array.isArray(body.properties)) {
    return [];
  }

  const out: ModProfileProperty[] = [];
  for (const prop of body.properties as Array<{ name?: unknown; value?: unknown; signature?: unknown }>) {
    if (typeof prop.name === 'string' && typeof prop.value === 'string') {
      out.push({
        name: prop.name,
        value: prop.value,
        ...(typeof prop.signature === 'string' && prop.signature.length > 0
          ? { signature: prop.signature }
          : {}),
      });
    }
  }
  return out;
}

export async function resolveModBridgeIdentity(
  options: ResolveIdentityOptions
): Promise<ModBotIdentity> {
  const trimmedUsername = options.username.trim() || 'GeminiPlayer';

  if (options.auth === 'offline') {
    return {
      authMode: 'offline',
      username: trimmedUsername,
      uuid: computeOfflinePlayerUuid(trimmedUsername),
      properties: [],
    };
  }

  const cacheDir = options.profilesFolder?.trim() || './.mc-auth-cache';
  await fs.mkdir(cacheDir, { recursive: true }).catch(() => {});

  const handleMsaCode = (data: MsaCodeData) => {
    if (options.onMsaCode) {
      options.onMsaCode(data);
    } else {
      console.error(
        `[mc-gemini-acp][Microsoft Auth] 请在浏览器打开 ${data.verification_uri} 并输入验证码: ${data.user_code}`
      );
    }
  };

  let profileId: string | undefined;
  let profileName: string | undefined;

  // 1. Try Mojang official profile lookup first when username is already a valid MC Java IGN
  //    (instant, zero interactive prompt, works with HTTP_PROXY, and yields real Mojang UUID + signed skin).
  if (!options.authflowFactory) {
    const mojang = await fetchMojangProfileByUsername(trimmedUsername, options.fetchImpl);
    if (mojang) {
      profileId = mojang.id;
      profileName = mojang.name;
    }
  }

  // 2. Otherwise (e.g. email identifier or test authflowFactory), authenticate via prismarine-auth.
  if (!profileId || !profileName) {
    const flow = options.authflowFactory
      ? options.authflowFactory(trimmedUsername, cacheDir, handleMsaCode)
      : new Authflow(trimmedUsername, cacheDir, undefined, (res) => handleMsaCode(res));
    const authResult = await flow.getMinecraftJavaToken({ fetchProfile: true });
    profileId = authResult?.profile?.id;
    profileName = authResult?.profile?.name;
  }

  if (!profileId || !profileName) {
    throw new Error(
      'Microsoft authentication succeeded, but no Minecraft Java Edition profile was returned for this account.'
    );
  }

  const formattedUuid = formatUuid(profileId);
  const properties = await fetchMojangSignedProperties(formattedUuid, options.fetchImpl);

  return {
    authMode: 'microsoft',
    username: profileName,
    uuid: formattedUuid,
    properties,
  };
}
