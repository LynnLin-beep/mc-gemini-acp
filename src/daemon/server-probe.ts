import net from 'node:net';
import zlib from 'node:zlib';

export interface ServerProbeResult {
  online: boolean;
  host: string;
  port: number;
  latencyMs: number | null;
  versionName: string | null;
  protocolVersion: number | null;
  motd: string;
  players: { online: number; max: number; sample: string[] } | null;
  onlineMode: boolean | null;
  onlineModeHint: string;
  modded: boolean;
  modLoader: 'vanilla' | 'plugin' | 'forge' | 'neoforge' | 'fabric' | 'quilt' | 'unknown';
  modLoaderVersion: string | null;
  modCount: number | null;
  sampleMods: string[];
  geyserDetected: boolean;
  recommendedBackend: 'mineflayer' | 'mod_bridge';
  recommendation: string;
  loginProbeMessage?: string;
  error?: string;
}

function encodeVarInt(value: number): Buffer {
  const bytes: number[] = [];
  let v = value >>> 0;
  do {
    let temp = v & 0x7f;
    v >>>= 7;
    if (v !== 0) temp |= 0x80;
    bytes.push(temp);
  } while (v !== 0);
  return Buffer.from(bytes);
}

function decodeVarInt(buf: Buffer, offset = 0): { value: number; bytesRead: number } | null {
  let numRead = 0;
  let result = 0;
  while (offset + numRead < buf.length) {
    const read = buf[offset + numRead];
    result |= (read & 0x7f) << (7 * numRead);
    numRead++;
    if (numRead > 5) {
      throw new Error('VarInt is too big');
    }
    if ((read & 0x80) === 0) {
      return { value: result | 0, bytesRead: numRead };
    }
  }
  return null;
}

function encodeMcString(str: string): Buffer {
  const utf8 = Buffer.from(str, 'utf8');
  return Buffer.concat([encodeVarInt(utf8.length), utf8]);
}

function framePacket(packetId: number, payload: Buffer = Buffer.alloc(0)): Buffer {
  const idBuf = encodeVarInt(packetId);
  const body = Buffer.concat([idBuf, payload]);
  return Buffer.concat([encodeVarInt(body.length), body]);
}

function buildHandshakePacket(protocolVersion: number, host: string, port: number, nextState: 1 | 2): Buffer {
  const portBuf = Buffer.alloc(2);
  portBuf.writeUInt16BE(port, 0);
  const payload = Buffer.concat([
    encodeVarInt(protocolVersion),
    encodeMcString(host),
    portBuf,
    encodeVarInt(nextState),
  ]);
  return framePacket(0x00, payload);
}

function buildLoginStartPacket(protocolVersion: number, username: string): Buffer {
  const nameBuf = encodeMcString(username);
  // 1.20.2+ (protocol >= 764): username + 16-byte UUID
  if (protocolVersion >= 764) {
    const uuidBuf = Buffer.alloc(16);
    uuidBuf[6] = 0x30;
    uuidBuf[8] = 0x80;
    return framePacket(0x00, Buffer.concat([nameBuf, uuidBuf]));
  }
  // 1.19.3 - 1.20.1 (protocol 761..763): username + boolean hasUuid(false)
  if (protocolVersion >= 761) {
    return framePacket(0x00, Buffer.concat([nameBuf, Buffer.from([0x00])]));
  }
  // 1.19.1 - 1.19.2 (protocol 760): username + hasSigData(false) + hasUuid(false)
  if (protocolVersion === 760) {
    return framePacket(0x00, Buffer.concat([nameBuf, Buffer.from([0x00, 0x00])]));
  }
  // 1.19 (protocol 759): username + hasSigData(false)
  if (protocolVersion === 759) {
    return framePacket(0x00, Buffer.concat([nameBuf, Buffer.from([0x00])]));
  }
  // <= 1.18.2: username only
  return framePacket(0x00, nameBuf);
}

/** Recursively extracts plain text from a Minecraft JSON chat component and strips § color codes. */
export function extractMcChatText(component: unknown): string {
  if (component === null || component === undefined) return '';
  if (typeof component === 'string') {
    return component.replace(/§[0-9a-fk-or]/gi, '');
  }
  if (Array.isArray(component)) {
    return component.map((item) => extractMcChatText(item)).join('');
  }
  if (typeof component === 'object') {
    const obj = component as Record<string, unknown>;
    let out = '';
    if (typeof obj.text === 'string') out += obj.text;
    if (typeof obj.translate === 'string') {
      const withArgs = Array.isArray(obj.with)
        ? obj.with.map((w) => extractMcChatText(w)).filter(Boolean)
        : [];
      out += withArgs.length > 0 ? `${obj.translate} (${withArgs.join(', ')})` : obj.translate;
    }
    if (Array.isArray(obj.extra)) {
      out += obj.extra.map((e) => extractMcChatText(e)).join('');
    }
    return out.replace(/§[0-9a-fk-or]/gi, '');
  }
  return String(component);
}

interface RawPacket {
  packetId: number;
  data: Buffer;
}

function tryReadOnePacket(buffer: Buffer, compressionThreshold: number): {
  packet: RawPacket;
  consumed: number;
} | null {
  const lenRes = decodeVarInt(buffer, 0);
  if (!lenRes) return null;
  const packetLength = lenRes.value;
  if (packetLength < 0 || packetLength > 2 * 1024 * 1024) {
    throw new Error(`Invalid packet length: ${packetLength}`);
  }
  const totalNeeded = lenRes.bytesRead + packetLength;
  if (buffer.length < totalNeeded) return null;

  let body = buffer.subarray(lenRes.bytesRead, totalNeeded);
  if (compressionThreshold >= 0) {
    const dataLenRes = decodeVarInt(body, 0);
    if (!dataLenRes) throw new Error('Invalid compressed packet header');
    const rest = body.subarray(dataLenRes.bytesRead);
    if (dataLenRes.value > 0) {
      body = zlib.inflateSync(rest);
    } else {
      body = rest;
    }
  }

  const idRes = decodeVarInt(body, 0);
  if (!idRes) throw new Error('Empty packet body');
  return {
    packet: {
      packetId: idRes.value,
      data: body.subarray(idRes.bytesRead),
    },
    consumed: totalNeeded,
  };
}

async function runSlpPing(
  host: string,
  port: number,
  timeoutMs: number
): Promise<{ status: Record<string, unknown>; latencyMs: number }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let recv = Buffer.alloc(0);
    let statusObj: Record<string, unknown> | null = null;
    let pingSentAt = 0;

    const socket = net.createConnection({ host, port });
    const timer = setTimeout(() => {
      finish(new Error(`TCP status ping timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    const finish = (err: Error | null, res?: { status: Record<string, unknown>; latencyMs: number }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (err) reject(err);
      else resolve(res!);
    };

    const connectStartedAt = Date.now();
    socket.on('connect', () => {
      socket.write(buildHandshakePacket(767, host, port, 1));
      socket.write(framePacket(0x00));
    });

    socket.on('data', (chunk: Buffer) => {
      recv = Buffer.concat([recv, chunk]);
      try {
        while (true) {
          const parsed = tryReadOnePacket(recv, -1);
          if (!parsed) break;
          recv = recv.subarray(parsed.consumed);

          if (parsed.packet.packetId === 0x00 && !statusObj) {
            const strLen = decodeVarInt(parsed.packet.data, 0);
            if (!strLen) throw new Error('Malformed SLP JSON string');
            const jsonText = parsed.packet.data
              .subarray(strLen.bytesRead, strLen.bytesRead + strLen.value)
              .toString('utf8');
            statusObj = JSON.parse(jsonText) as Record<string, unknown>;

            // Send ping packet to measure RTT
            const pingPayload = Buffer.alloc(8);
            pingSentAt = Date.now();
            pingPayload.writeBigInt64BE(BigInt(pingSentAt), 0);
            socket.write(framePacket(0x01, pingPayload));
          } else if (parsed.packet.packetId === 0x01 && statusObj) {
            const rtt = Math.max(1, Date.now() - pingSentAt);
            finish(null, { status: statusObj, latencyMs: rtt });
            return;
          }
        }
      } catch (err) {
        finish(err instanceof Error ? err : new Error(String(err)));
      }
    });

    socket.on('error', (err) => finish(err));
    socket.on('close', () => {
      if (!settled) {
        if (statusObj) {
          finish(null, { status: statusObj, latencyMs: Math.max(1, Date.now() - connectStartedAt) });
        } else {
          finish(new Error('Connection closed before SLP response'));
        }
      }
    });
  });
}

interface LoginProbeOutcome {
  onlineMode: boolean | null;
  hint: string;
  disconnectMessage?: string;
  loginPluginChannel?: string;
  brandHint?: string;
}

async function runLoginProbe(
  host: string,
  port: number,
  protocolVersion: number,
  timeoutMs: number
): Promise<LoginProbeOutcome> {
  return new Promise((resolve) => {
    let settled = false;
    let recv = Buffer.alloc(0);
    let compressionThreshold = -1;
    let inConfigState = false;
    let detectedOnlineMode: boolean | null = null;
    let detectedBrand: string | undefined;
    let configTimer: NodeJS.Timeout | null = null;

    const socket = net.createConnection({ host, port });
    const timer = setTimeout(() => {
      finish({
        onlineMode: detectedOnlineMode,
        hint:
          detectedOnlineMode === false
            ? '服务端直接返回 Login Success，未强制正版验证 (离线/外置登录服)'
            : '登录探测超时（无法确认是否开启正版验证）',
        brandHint: detectedBrand,
      });
    }, timeoutMs);

    const finish = (outcome: LoginProbeOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (configTimer) clearTimeout(configTimer);
      socket.destroy();
      resolve(outcome);
    };

    const writePacket = (pkt: Buffer) => {
      if (compressionThreshold >= 0) {
        // Packet format with compression enabled and uncompressed payload: [VarInt(len)][VarInt(0)][body]
        const lenRes = decodeVarInt(pkt, 0);
        const body = lenRes ? pkt.subarray(lenRes.bytesRead) : pkt;
        const inner = Buffer.concat([encodeVarInt(0), body]);
        socket.write(Buffer.concat([encodeVarInt(inner.length), inner]));
      } else {
        socket.write(pkt);
      }
    };

    socket.on('connect', () => {
      socket.write(buildHandshakePacket(protocolVersion, host, port, 2));
      socket.write(buildLoginStartPacket(protocolVersion, 'McProbeBot'));
    });

    socket.on('data', (chunk: Buffer) => {
      recv = Buffer.concat([recv, chunk]);
      try {
        while (true) {
          const parsed = tryReadOnePacket(recv, compressionThreshold);
          if (!parsed) break;
          recv = recv.subarray(parsed.consumed);
          const { packetId, data } = parsed.packet;

          if (inConfigState) {
            // MC 1.20.2+ Configuration state:
            // 0x01 = Clientbound Custom Payload (brand / neoforge / fabric channels)
            // 0x02 = Disconnect (e.g. NeoForge version requirement kick)
            if (packetId === 0x01) {
              const chLen = decodeVarInt(data, 0);
              if (chLen) {
                const channel = data
                  .subarray(chLen.bytesRead, chLen.bytesRead + chLen.value)
                  .toString('utf8');
                const rest = data.subarray(chLen.bytesRead + chLen.value);
                if (channel === 'minecraft:brand') {
                  const brandLen = decodeVarInt(rest, 0);
                  if (brandLen) {
                    detectedBrand = rest
                      .subarray(brandLen.bytesRead, brandLen.bytesRead + brandLen.value)
                      .toString('utf8');
                  }
                } else if (/neoforge|fml|forge|fabric|quilt/i.test(channel)) {
                  finish({
                    onlineMode: detectedOnlineMode,
                    hint: '服务端直接返回 Login Success，未强制正版验证 (离线/外置登录服)',
                    loginPluginChannel: channel,
                    brandHint: detectedBrand,
                  });
                  return;
                }
              }
              continue;
            }
            if (packetId === 0x02) {
              // Configuration Disconnect can be NBT string/compound or JSON text
              const ascii = data.toString('utf8').replace(/[\x00-\x1f]+/g, ' ').trim();
              let text = ascii;
              const jsonStart = ascii.indexOf('{');
              if (jsonStart >= 0) {
                try {
                  text = extractMcChatText(JSON.parse(ascii.slice(jsonStart)));
                } catch {
                  // keep cleaned text
                }
              }
              finish({
                onlineMode: detectedOnlineMode,
                hint: '服务端直接返回 Login Success，未强制正版验证 (离线/外置登录服)',
                disconnectMessage: text,
                brandHint: detectedBrand,
              });
              return;
            }
            continue;
          }

          if (packetId === 0x01) {
            finish({
              onlineMode: true,
              hint: '服务端请求加密握手 (Encryption Request)，已开启正版验证 (online-mode=true)',
            });
            return;
          }
          if (packetId === 0x02) {
            detectedOnlineMode = false;
            // On MC 1.20.2+ (protocol >= 764), send Login Acknowledged (0x03) to briefly inspect
            // Configuration-phase brand/mod channels (NeoForge 21.1+ kicks/channels occur here!)
            if (protocolVersion >= 764) {
              inConfigState = true;
              writePacket(framePacket(0x03));
              configTimer = setTimeout(() => {
                finish({
                  onlineMode: false,
                  hint: '服务端直接返回 Login Success，未强制正版验证 (离线/外置登录服)',
                  brandHint: detectedBrand,
                });
              }, 800);
              continue;
            }
            finish({
              onlineMode: false,
              hint: '服务端直接返回 Login Success，未强制正版验证 (离线/外置登录服)',
            });
            return;
          }
          if (packetId === 0x03) {
            const thresh = decodeVarInt(data, 0);
            compressionThreshold = thresh ? thresh.value : 256;
            // Continue reading the next login packet (0x01 / 0x02 / 0x00 / 0x04)
            continue;
          }
          if (packetId === 0x04) {
            const msgId = decodeVarInt(data, 0);
            let channel = '';
            if (msgId) {
              const chLen = decodeVarInt(data, msgId.bytesRead);
              if (chLen) {
                channel = data
                  .subarray(msgId.bytesRead + chLen.bytesRead, msgId.bytesRead + chLen.bytesRead + chLen.value)
                  .toString('utf8');
              }
            }
            finish({
              onlineMode: null,
              hint: `服务端发起了自定义登录插件握手 (${channel || 'login_plugin_request'})，通常为 Mod/代理服`,
              loginPluginChannel: channel || 'unknown',
            });
            return;
          }
          if (packetId === 0x00) {
            const strLen = decodeVarInt(data, 0);
            let rawReason = '';
            if (strLen) {
              rawReason = data
                .subarray(strLen.bytesRead, strLen.bytesRead + strLen.value)
                .toString('utf8');
            }
            let text = rawReason;
            try {
              text = extractMcChatText(JSON.parse(rawReason));
            } catch {
              // raw plain string
            }
            const lower = text.toLowerCase();
            if (lower.includes('failed to verify') || lower.includes('invalid session')) {
              finish({
                onlineMode: true,
                hint: '服务端拒绝未验证会话，已开启正版验证 (online-mode=true)',
                disconnectMessage: text,
              });
              return;
            }
            finish({
              onlineMode: compressionThreshold >= 0 ? false : null,
              hint:
                compressionThreshold >= 0
                  ? '服务端在登录阶段返回了断开提示（跳过加密握手，疑似离线/代理或 Mod 校验拒绝）'
                  : '服务端在登录阶段返回了断开提示（可能因 Mod 校验、白名单或版本不匹配）',
              disconnectMessage: text,
            });
            return;
          }
        }
      } catch {
        finish({
          onlineMode: detectedOnlineMode,
          hint:
            detectedOnlineMode === false
              ? '服务端直接返回 Login Success，未强制正版验证 (离线/外置登录服)'
              : '登录探测响应解析中断',
          brandHint: detectedBrand,
        });
      }
    });

    socket.on('error', () => {
      finish({
        onlineMode: detectedOnlineMode,
        hint:
          detectedOnlineMode === false
            ? '服务端直接返回 Login Success，未强制正版验证 (离线/外置登录服)'
            : '登录探测连接被服务端重置',
        brandHint: detectedBrand,
      });
    });
    socket.on('close', () => {
      if (!settled) {
        finish({
          onlineMode: detectedOnlineMode ?? (compressionThreshold >= 0 ? false : null),
          hint:
            detectedOnlineMode === false
              ? '服务端直接返回 Login Success，未强制正版验证 (离线/外置登录服)'
              : compressionThreshold >= 0
                ? '服务端开启压缩后关闭连接（通常为离线/代理或白名单拦截）'
                : '服务端关闭了探测连接（无法确认正版验证状态）',
          brandHint: detectedBrand,
        });
      }
    });
  });
}

/**
 * Probes any Minecraft Java server over raw TCP (SLP Status Ping + Login Probe)
 * to detect online status, latency, MC version, online-mode (正版验证), and
 * modded loader (NeoForge / Forge / Fabric / Plugin).
 */
export async function probeMinecraftServer(
  host: string,
  port = 25565,
  timeoutMs = 6000
): Promise<ServerProbeResult> {
  const cleanHost = host.trim();
  const cleanPort = Math.min(65535, Math.max(1, Math.floor(port || 25565)));

  if (!cleanHost) {
    return {
      online: false,
      host: cleanHost,
      port: cleanPort,
      latencyMs: null,
      versionName: null,
      protocolVersion: null,
      motd: '',
      players: null,
      onlineMode: null,
      onlineModeHint: '请输入有效的服务器地址',
      modded: false,
      modLoader: 'unknown',
      modLoaderVersion: null,
      modCount: null,
      sampleMods: [],
      geyserDetected: false,
      recommendedBackend: 'mineflayer',
      recommendation: '请输入服务器地址后再探测。',
      error: 'Host is required',
    };
  }

  let status: Record<string, unknown>;
  let latencyMs: number;
  try {
    const slp = await runSlpPing(cleanHost, cleanPort, timeoutMs);
    status = slp.status;
    latencyMs = slp.latencyMs;
  } catch (err) {
    return {
      online: false,
      host: cleanHost,
      port: cleanPort,
      latencyMs: null,
      versionName: null,
      protocolVersion: null,
      motd: '',
      players: null,
      onlineMode: null,
      onlineModeHint: '无法连接到服务器',
      modded: false,
      modLoader: 'unknown',
      modLoaderVersion: null,
      modCount: null,
      sampleMods: [],
      geyserDetected: false,
      recommendedBackend: 'mineflayer',
      recommendation: '服务器离线、端口错误或防火墙未放行（若 MC 服在宿主机上，Docker 内请填 host.docker.internal）。',
      error: err instanceof Error ? err.message : String(err),
    };
  }

  const versionObj = (status.version ?? {}) as { name?: unknown; protocol?: unknown };
  const versionName = typeof versionObj.name === 'string' ? versionObj.name.replace(/§[0-9a-fk-or]/gi, '') : null;
  const protocolVersion = typeof versionObj.protocol === 'number' ? versionObj.protocol : null;
  const motd = extractMcChatText(status.description).trim();

  const playersObj = (status.players ?? null) as {
    online?: unknown;
    max?: unknown;
    sample?: Array<{ name?: unknown }>;
  } | null;
  const players = playersObj
    ? {
        online: typeof playersObj.online === 'number' ? playersObj.online : 0,
        max: typeof playersObj.max === 'number' ? playersObj.max : 0,
        sample: Array.isArray(playersObj.sample)
          ? playersObj.sample
              .map((p) => (typeof p?.name === 'string' ? p.name.replace(/§[0-9a-fk-or]/gi, '') : ''))
              .filter(Boolean)
              .slice(0, 15)
          : [],
      }
    : null;

  let modded = false;
  let modLoader: ServerProbeResult['modLoader'] = 'vanilla';
  let modLoaderVersion: string | null = null;
  let modCount: number | null = null;
  let sampleMods: string[] = [];

  // 1. Check NeoForge / Forge SLP metadata
  const forgeData = (status.forgeData ?? status.neoForgeData) as
    | { fmlNetworkVersion?: number; mods?: Array<{ modId?: string; modmarker?: string }> }
    | undefined;
  if (forgeData && typeof forgeData === 'object') {
    modded = true;
    modLoader =
      status.neoForgeData || forgeData.fmlNetworkVersion === 3 || (protocolVersion ?? 0) >= 766
        ? 'neoforge'
        : 'forge';
    if (Array.isArray(forgeData.mods)) {
      modCount = forgeData.mods.length;
      sampleMods = forgeData.mods
        .map((m) => m.modId)
        .filter((id): id is string => Boolean(id && id !== 'minecraft'))
        .slice(0, 15);
      if (sampleMods.includes('neoforge')) modLoader = 'neoforge';
    }
  }

  const modinfo = status.modinfo as { type?: string; modList?: Array<{ modid?: string }> } | undefined;
  if (modinfo && typeof modinfo === 'object') {
    modded = true;
    modLoader = (modinfo.type ?? '').toLowerCase().includes('neoforge') ? 'neoforge' : 'forge';
    if (Array.isArray(modinfo.modList)) {
      modCount = modinfo.modList.length;
      sampleMods = modinfo.modList
        .map((m) => m.modid)
        .filter((id): id is string => Boolean(id))
        .slice(0, 15);
    }
  }

  // 2. Check version brand / MOTD hints
  const combinedHint = `${versionName ?? ''} ${motd}`.toLowerCase();
  if (!modded) {
    if (combinedHint.includes('neoforge')) {
      modded = true;
      modLoader = 'neoforge';
    } else if (combinedHint.includes('forge') || combinedHint.includes('arclight') || combinedHint.includes('mohist')) {
      modded = true;
      modLoader = 'forge';
    } else if (combinedHint.includes('fabric')) {
      modded = true;
      modLoader = 'fabric';
    } else if (combinedHint.includes('quilt')) {
      modded = true;
      modLoader = 'quilt';
    } else if (
      combinedHint.includes('paper') ||
      combinedHint.includes('spigot') ||
      combinedHint.includes('purpur') ||
      combinedHint.includes('folia') ||
      combinedHint.includes('velocity') ||
      combinedHint.includes('waterfall')
    ) {
      modLoader = 'plugin';
    }
  }

  const geyserDetected =
    combinedHint.includes('geyser') ||
    combinedHint.includes('floodgate') ||
    (players?.sample.some((name) => name.startsWith('.')) ?? false);

  // 3. Run lightweight login probe to detect online-mode & modded handshake kicks (like NeoForge 21.1.x!)
  const loginProbe = await runLoginProbe(
    cleanHost,
    cleanPort,
    protocolVersion ?? 767,
    Math.min(4000, timeoutMs)
  );

  if (loginProbe.brandHint) {
    const brand = loginProbe.brandHint.toLowerCase();
    if (brand.includes('neoforge')) {
      modded = true;
      modLoader = 'neoforge';
    } else if (brand.includes('forge') || brand.includes('fml')) {
      modded = true;
      modLoader = 'forge';
    } else if (brand.includes('fabric')) {
      modded = true;
      modLoader = 'fabric';
    } else if (brand.includes('quilt')) {
      modded = true;
      modLoader = 'quilt';
    } else if (
      !modded &&
      (brand.includes('paper') || brand.includes('spigot') || brand.includes('purpur') || brand.includes('velocity'))
    ) {
      modLoader = 'plugin';
    }
  }

  if (loginProbe.loginPluginChannel) {
    const ch = loginProbe.loginPluginChannel.toLowerCase();
    if (ch.includes('neoforge')) {
      modded = true;
      modLoader = 'neoforge';
    } else if (ch.includes('fml') || ch.includes('forge')) {
      modded = true;
      modLoader = 'forge';
    } else if (ch.includes('fabric')) {
      modded = true;
      modLoader = 'fabric';
    }
  }

  if (loginProbe.disconnectMessage) {
    const msg = loginProbe.disconnectMessage;
    const neoMatch = msg.match(/neoforge(?:\s+version)?[:\s]+([0-9]+\.[0-9]+(?:\.[0-9]+)?)/i);
    const forgeMatch = msg.match(/\bforge(?:\s+version)?[:\s]+([0-9]+\.[0-9]+(?:\.[0-9]+)?)/i);
    if (/neoforge/i.test(msg)) {
      modded = true;
      modLoader = 'neoforge';
      if (neoMatch) modLoaderVersion = neoMatch[1];
    } else if (/\bforge\b|\bfml\b/i.test(msg)) {
      modded = true;
      modLoader = 'forge';
      if (forgeMatch) modLoaderVersion = forgeMatch[1];
    } else if (/fabric/i.test(msg)) {
      modded = true;
      modLoader = 'fabric';
    }
  }

  const recommendedBackend: 'mineflayer' | 'mod_bridge' = modded ? 'mod_bridge' : 'mineflayer';
  let recommendation: string;
  if (modded) {
    recommendation = `检测到 ${modLoader.toUpperCase()}${modLoaderVersion ? ` ${modLoaderVersion}` : ''} 模组服！建议使用 mod_bridge 模式，并在服务端安装对应的伴生桥接 Mod。`;
  } else if (loginProbe.onlineMode === true) {
    recommendation = '原版/插件服且开启了正版验证，推荐使用 mineflayer 模式 + MC_AUTH=microsoft 微软正版登录。';
  } else if (loginProbe.onlineMode === false) {
    recommendation = '原版/插件离线服，推荐使用 mineflayer 模式 + MC_AUTH=offline 直接进服。';
  } else {
    recommendation = '原版/插件服，推荐使用 mineflayer 模式直连（若服开启了正版验证，将认证改为 microsoft 即可）。';
  }

  return {
    online: true,
    host: cleanHost,
    port: cleanPort,
    latencyMs,
    versionName,
    protocolVersion,
    motd,
    players,
    onlineMode: loginProbe.onlineMode,
    onlineModeHint: loginProbe.hint,
    modded,
    modLoader,
    modLoaderVersion,
    modCount,
    sampleMods,
    geyserDetected,
    recommendedBackend,
    recommendation,
    loginProbeMessage: loginProbe.disconnectMessage,
  };
}
