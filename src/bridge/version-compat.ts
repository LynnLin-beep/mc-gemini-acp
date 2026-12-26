export type ModLoaderName = 'fabric' | 'forge' | 'neoforge';

export interface McVersionSupportEntry {
  mcVersion: string;
  javaVersion: 17 | 21;
  mineflayerSupported: boolean;
  loaders: ModLoaderName[];
  notes: string;
}

export interface ParsedMcVersion {
  major: number;
  minor: number;
  patch: number;
  raw: string;
}

export const SUPPORTED_MOD_VERSION_MATRIX: McVersionSupportEntry[] = [
  {
    mcVersion: '1.19.2',
    javaVersion: 17,
    mineflayerSupported: true,
    loaders: ['fabric', 'forge'],
    notes: '经典大型整合包版本（Java 17），支持 Fabric & Forge 桥接构建',
  },
  {
    mcVersion: '1.20.1',
    javaVersion: 17,
    mineflayerSupported: true,
    loaders: ['fabric', 'forge'],
    notes: '目前生态最庞大的整合包黄金版本（Java 17），支持 Fabric & Forge 桥接构建',
  },
  {
    mcVersion: '1.20.4',
    javaVersion: 17,
    mineflayerSupported: true,
    loaders: ['fabric', 'neoforge'],
    notes: 'NeoForge 过渡期主流版本（Java 17），支持 Fabric & NeoForge 桥接构建',
  },
  {
    mcVersion: '1.21.1',
    javaVersion: 21,
    mineflayerSupported: true,
    loaders: ['fabric', 'neoforge'],
    notes: '新一代整合包主力版本（Java 21），支持 Fabric & NeoForge 桥接构建',
  },
  {
    mcVersion: '1.21.4',
    javaVersion: 21,
    mineflayerSupported: true,
    loaders: ['fabric', 'neoforge'],
    notes: '最新 1.21.x 分支（Java 21），支持 Fabric & NeoForge 桥接构建',
  },
];

export function parseMcVersion(version: string | undefined): ParsedMcVersion | null {
  if (!version) return null;
  const match = version.trim().match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!match) return null;
  return {
    major: Number.parseInt(match[1], 10),
    minor: Number.parseInt(match[2], 10),
    patch: match[3] ? Number.parseInt(match[3], 10) : 0,
    raw: version.trim(),
  };
}

export function compareMcVersion(a: string, b: string): number {
  const pa = parseMcVersion(a);
  const pb = parseMcVersion(b);
  if (!pa || !pb) return 0;
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  return pa.patch - pb.patch;
}

export function isVersionAtLeast(version: string | undefined, target: string): boolean {
  if (!version) return true; // default to modern semantics when unknown
  const p = parseMcVersion(version);
  if (!p) return true;
  return compareMcVersion(p.raw, target) >= 0;
}

export function resolveVersionProfile(mcVersion?: string): McVersionSupportEntry {
  const parsed = parseMcVersion(mcVersion);
  if (!parsed) {
    return SUPPORTED_MOD_VERSION_MATRIX.find((e) => e.mcVersion === '1.21.1') ?? SUPPORTED_MOD_VERSION_MATRIX[0];
  }
  const exact = SUPPORTED_MOD_VERSION_MATRIX.find((e) => e.mcVersion === `${parsed.major}.${parsed.minor}.${parsed.patch}`);
  if (exact) return exact;

  // Pick closest supported version by minor/patch distance
  let best = SUPPORTED_MOD_VERSION_MATRIX[0];
  let bestDist = Infinity;
  for (const entry of SUPPORTED_MOD_VERSION_MATRIX) {
    const ep = parseMcVersion(entry.mcVersion)!;
    const dist = Math.abs((ep.major - parsed.major) * 10000 + (ep.minor - parsed.minor) * 100 + (ep.patch - parsed.patch));
    if (dist < bestDist) {
      bestDist = dist;
      best = entry;
    }
  }
  return best;
}

export function getModBuildCommand(loader: ModLoaderName, mcVersion: string): string {
  return `cd mod-bridge/${loader} && gradle build -Pmc_version=${mcVersion}`;
}

/**
 * Normalizes block/item aliases across Minecraft versions so skills work consistently
 * across 1.16.5 ~ 1.21.4+ (e.g., grass <-> short_grass, deepslate ores >=1.17, cherry/bamboo >=1.20).
 */
export function expandVersionAwareBlockAliases(
  baseNames: string[],
  mcVersion?: string
): string[] {
  const set = new Set<string>();
  const hasDeepslate = isVersionAtLeast(mcVersion, '1.17.0');
  const hasShortGrass = isVersionAtLeast(mcVersion, '1.20.3');

  for (const raw of baseNames) {
    const name = raw.trim().toLowerCase();
    if (!hasDeepslate && name.startsWith('deepslate_')) {
      continue;
    }
    set.add(name);
    if (name === 'short_grass' && !hasShortGrass) {
      set.add('grass');
    } else if (name === 'grass' && hasShortGrass) {
      set.add('short_grass');
    }
  }
  return Array.from(set);
}

/**
 * Generates a concise Minecraft-version hint for Gemini's system prompt so it
 * doesn't suggest items/mechanics from newer MC versions when playing on older modpacks.
 */
export function buildVersionPromptHint(mcVersion: string | undefined, modLoader?: string): string {
  const parsed = parseMcVersion(mcVersion);
  if (!parsed) {
    return `当前服务端版本：自动探测${modLoader ? ` (${modLoader})` : ''}。请以 mc_get_state 和 mc_list_mods 返回的实际方块/物品 ID 为准。`;
  }
  const eraNotes: string[] = [];
  if (compareMcVersion(parsed.raw, '1.21.0') < 0) {
    eraNotes.push('此版本低于 1.21（无重锤 mace / 自动合成器 crafter / 试炼密室）');
  }
  if (compareMcVersion(parsed.raw, '1.20.3') < 0) {
    eraNotes.push('矮草方块 ID 为 grass 而非 short_grass');
  }
  if (compareMcVersion(parsed.raw, '1.17.0') < 0) {
    eraNotes.push('无深板岩矿石与粗矿（raw_iron），铁/金矿直接掉落原矿方块');
  }
  const suffix = eraNotes.length > 0 ? `；版本注意点：${eraNotes.join('，')}` : '';
  return `当前服务端版本：Minecraft ${parsed.raw}${modLoader ? ` (${modLoader})` : ''}${suffix}。`;
}
