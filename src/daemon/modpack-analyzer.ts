import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import {
  getModBuildCommand,
  resolveVersionProfile,
  type ModLoaderName,
} from '../bridge/version-compat.js';

export type BridgeAdaptMode = 'standard' | 'runtime_probe' | 'auto_generate';

export interface ModpackAnalysisResult {
  fileName: string;
  packName: string | null;
  packFormat: 'modrinth_mrpack' | 'curseforge_zip' | 'prism_mmc' | 'mods_zip' | 'single_mod_jar' | 'manifest_json' | 'unknown';
  mcVersion: string | null;
  modLoader: ModLoaderName | null;
  modLoaderVersion: string | null;
  modCount: number;
  sampleMods: string[];
  allMods: string[];
  supportedByMatrix: boolean;
  recommendedBuildVersion: string;
  javaVersion: number;
  buildCommand: string | null;
  notes: string[];
}

interface ZipEntryMeta {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

const MAX_ZIP_ENTRIES = 5000;
const MAX_METADATA_BYTES = 2 * 1024 * 1024;

function readZipDirectory(buf: Buffer): ZipEntryMeta[] {
  // Locate End of Central Directory (EOCD) signature 0x06054b50 from end
  const minPos = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Not a valid ZIP/MRPACK/JAR archive (missing EOCD signature).');
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  const count = Math.min(totalEntries, MAX_ZIP_ENTRIES);

  const entries: ZipEntryMeta[] = [];
  let cursor = cdOffset;
  for (let i = 0; i < count && cursor + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(cursor) !== 0x02014b50) break;
    const compressionMethod = buf.readUInt16LE(cursor + 10);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const uncompressedSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);
    const name = buf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    entries.push({
      name,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
    cursor += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function readZipEntryContent(buf: Buffer, entry: ZipEntryMeta): Buffer | null {
  if (entry.uncompressedSize > MAX_METADATA_BYTES || entry.compressedSize > MAX_METADATA_BYTES) {
    return null;
  }
  const off = entry.localHeaderOffset;
  if (off + 30 > buf.length || buf.readUInt32LE(off) !== 0x04034b50) {
    return null;
  }
  const nameLen = buf.readUInt16LE(off + 26);
  const extraLen = buf.readUInt16LE(off + 28);
  const dataStart = off + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > buf.length) return null;

  const slice = buf.subarray(dataStart, dataEnd);
  if (entry.compressionMethod === 0) return slice;
  if (entry.compressionMethod === 8) {
    return zlib.inflateRawSync(slice, { maxOutputLength: MAX_METADATA_BYTES });
  }
  return null;
}

function normalizeLoader(raw: string | undefined | null): ModLoaderName | null {
  if (!raw) return null;
  const s = raw.toLowerCase();
  if (s.includes('neoforge')) return 'neoforge';
  if (s.includes('forge')) return 'forge';
  if (s.includes('fabric') || s.includes('quilt')) return 'fabric';
  return null;
}

function parseJsonManifest(
  text: string,
  fileName: string
): Partial<ModpackAnalysisResult> | null {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;

  // 1. Modrinth modrinth.index.json
  if (parsed.dependencies && typeof parsed.dependencies === 'object') {
    const deps = parsed.dependencies as Record<string, unknown>;
    const mcVersion = typeof deps.minecraft === 'string' ? deps.minecraft : null;
    let modLoader: ModLoaderName | null = null;
    let modLoaderVersion: string | null = null;
    if (typeof deps.neoforge === 'string') {
      modLoader = 'neoforge';
      modLoaderVersion = deps.neoforge;
    } else if (typeof deps.forge === 'string') {
      modLoader = 'forge';
      modLoaderVersion = deps.forge;
    } else if (typeof deps['fabric-loader'] === 'string') {
      modLoader = 'fabric';
      modLoaderVersion = deps['fabric-loader'];
    }
    const files = Array.isArray(parsed.files)
      ? (parsed.files as Array<{ path?: string; env?: { server?: string } }>)
      : [];
    const mods = files
      .filter((f) => f?.env?.server !== 'unsupported')
      .map((f) => (typeof f?.path === 'string' ? path.basename(f.path) : ''))
      .filter((n) => n.endsWith('.jar'));
    const allJarMods = files
      .map((f) => (typeof f?.path === 'string' ? path.basename(f.path) : ''))
      .filter((n) => n.endsWith('.jar'));
    return {
      packFormat: fileName.endsWith('.mrpack') ? 'modrinth_mrpack' : 'manifest_json',
      packName: typeof parsed.name === 'string' ? parsed.name : null,
      mcVersion,
      modLoader,
      modLoaderVersion,
      modCount: allJarMods.length,
      sampleMods: mods.slice(0, 20),
      allMods: mods,
    };
  }

  // 2. CurseForge manifest.json
  if (parsed.minecraft && typeof parsed.minecraft === 'object') {
    const mc = parsed.minecraft as {
      version?: unknown;
      modLoaders?: Array<{ id?: string; primary?: boolean }>;
    };
    const mcVersion = typeof mc.version === 'string' ? mc.version : null;
    const primaryLoader =
      (Array.isArray(mc.modLoaders)
        ? mc.modLoaders.find((l) => l.primary) ?? mc.modLoaders[0]
        : undefined)?.id ?? '';
    const modLoader = normalizeLoader(primaryLoader);
    const verMatch = primaryLoader.match(/-([0-9][0-9a-zA-Z._-]*)$/);
    const files = Array.isArray(parsed.files) ? parsed.files : [];
    return {
      packFormat: fileName.endsWith('.zip') ? 'curseforge_zip' : 'manifest_json',
      packName: typeof parsed.name === 'string' ? parsed.name : null,
      mcVersion,
      modLoader,
      modLoaderVersion: verMatch ? verMatch[1] : null,
      modCount: files.length,
      sampleMods: [],
    };
  }

  // 3. PrismLauncher / MultiMC mmc-pack.json
  if (Array.isArray(parsed.components)) {
    const comps = parsed.components as Array<{ uid?: string; version?: string; cachedName?: string }>;
    const mcComp = comps.find((c) => c.uid === 'net.minecraft');
    const neoComp = comps.find((c) => c.uid === 'net.neoforged');
    const forgeComp = comps.find((c) => c.uid === 'net.minecraftforge');
    const fabricComp = comps.find((c) => c.uid === 'net.fabricmc.fabric-loader');
    const loaderComp = neoComp ?? forgeComp ?? fabricComp;
    return {
      packFormat: 'prism_mmc',
      packName: fileName.replace(/\.(zip|json)$/i, ''),
      mcVersion: mcComp?.version ?? null,
      modLoader: neoComp ? 'neoforge' : forgeComp ? 'forge' : fabricComp ? 'fabric' : null,
      modLoaderVersion: loaderComp?.version ?? null,
      modCount: 0,
      sampleMods: [],
    };
  }

  // 4. fabric.mod.json
  if (typeof parsed.schemaVersion === 'number' && typeof parsed.id === 'string') {
    const depends = (parsed.depends ?? {}) as Record<string, unknown>;
    const rawMc = typeof depends.minecraft === 'string' ? depends.minecraft : null;
    const mcMatch = rawMc?.match(/1\.\d+(?:\.\d+)?/);
    return {
      packFormat: 'single_mod_jar',
      packName: typeof parsed.name === 'string' ? parsed.name : String(parsed.id),
      mcVersion: mcMatch ? mcMatch[0] : null,
      modLoader: 'fabric',
      modLoaderVersion: typeof depends.fabricloader === 'string' ? depends.fabricloader : null,
      modCount: 1,
      sampleMods: [String(parsed.id)],
    };
  }

  return null;
}

function finalizeAnalysis(
  fileName: string,
  partial: Partial<ModpackAnalysisResult>,
  extraNotes: string[] = []
): ModpackAnalysisResult {
  const profile = resolveVersionProfile(partial.mcVersion ?? undefined);
  const notes = [...extraNotes];

  // Pick best loader (prefer detected, otherwise first supported loader for that MC version)
  let modLoader: ModLoaderName | null = partial.modLoader ?? null;
  if (!modLoader && profile.loaders.length > 0) {
    notes.push('未在上传文件中直接识别到加载器字段，请在下方手动确认 Fabric / Forge / NeoForge。');
  }

  const supportedByMatrix = Boolean(
    modLoader && profile.loaders.includes(modLoader)
  );
  if (modLoader && !supportedByMatrix) {
    notes.push(
      `检测到 MC ${partial.mcVersion ?? '未知'} + ${modLoader}，已自动匹配最接近的构建矩阵版本 ${profile.mcVersion}（支持加载器：${profile.loaders.join('/')}）。`
    );
  }
  if (!partial.mcVersion) {
    notes.push(`未在文件中检测到明确 MC 版本，默认按 ${profile.mcVersion} 模板生成，生成前可手动修改。`);
  }

  const effectiveLoader: ModLoaderName = modLoader ?? profile.loaders[0] ?? 'neoforge';
  const buildCommand = getModBuildCommand(effectiveLoader, profile.mcVersion);

  return {
    fileName,
    packName: partial.packName ?? fileName.replace(/\.(mrpack|zip|jar|json)$/i, ''),
    packFormat: partial.packFormat ?? 'unknown',
    mcVersion: partial.mcVersion ?? null,
    modLoader,
    modLoaderVersion: partial.modLoaderVersion ?? null,
    modCount: partial.modCount ?? 0,
    sampleMods: partial.sampleMods ?? [],
    allMods: partial.allMods ?? partial.sampleMods ?? [],
    supportedByMatrix,
    recommendedBuildVersion: profile.mcVersion,
    javaVersion: profile.javaVersion,
    buildCommand,
    notes,
  };
}

/**
 * Analyzes an uploaded modpack archive (`.mrpack`, CurseForge `.zip`, Prism `mmc-pack.json`,
 * `mods/` ZIP, `.jar` mod, or `manifest.json`) without any external dependencies.
 */
export function analyzeModpackUpload(fileName: string, content: Buffer): ModpackAnalysisResult {
  const lowerName = fileName.toLowerCase();

  // Direct JSON upload (manifest.json / modrinth.index.json / mmc-pack.json / fabric.mod.json)
  if (lowerName.endsWith('.json') || content.subarray(0, 1).toString('utf8') === '{') {
    const parsed = parseJsonManifest(content.toString('utf8'), fileName);
    if (parsed) return finalizeAnalysis(fileName, parsed);
  }

  // Plain text mod list or instance.cfg
  if (lowerName.endsWith('.txt') || lowerName.endsWith('.cfg')) {
    const text = content.toString('utf8');
    const mcMatch = text.match(/1\.(?:18|19|20|21)(?:\.\d+)?/);
    const loader = normalizeLoader(text);
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.endsWith('.jar'));
    return finalizeAnalysis(fileName, {
      packFormat: 'unknown',
      mcVersion: mcMatch ? mcMatch[0] : null,
      modLoader: loader,
      modCount: lines.length,
      sampleMods: lines.slice(0, 20),
    });
  }

  // ZIP-based archive (.mrpack / CurseForge .zip / Prism .zip / mods .zip / single .jar)
  let entries: ZipEntryMeta[];
  try {
    entries = readZipDirectory(content);
  } catch (err) {
    return finalizeAnalysis(fileName, { packFormat: 'unknown' }, [
      err instanceof Error ? err.message : '无法解析压缩包结构，请上传 .mrpack / CurseForge .zip / manifest.json / .jar。',
    ]);
  }

  const jarEntries = entries
    .map((e) => e.name)
    .filter((n) => n.toLowerCase().endsWith('.jar'))
    .map((n) => path.basename(n));

  // Priority metadata lookup inside ZIP
  const findEntry = (matcher: (lower: string) => boolean) =>
    entries.find((e) => matcher(e.name.toLowerCase()));

  const modrinthEntry = findEntry((n) => n === 'modrinth.index.json' || n.endsWith('/modrinth.index.json'));
  if (modrinthEntry) {
    const raw = readZipEntryContent(content, modrinthEntry);
    const parsed = raw ? parseJsonManifest(raw.toString('utf8'), fileName) : null;
    if (parsed) {
      return finalizeAnalysis(fileName, {
        ...parsed,
        packFormat: 'modrinth_mrpack',
        modCount: Math.max(parsed.modCount ?? 0, jarEntries.length),
        sampleMods: (parsed.sampleMods?.length ? parsed.sampleMods : jarEntries).slice(0, 20),
      });
    }
  }

  const cfEntry = findEntry((n) => n === 'manifest.json' || n.endsWith('/manifest.json'));
  if (cfEntry) {
    const raw = readZipEntryContent(content, cfEntry);
    const parsed = raw ? parseJsonManifest(raw.toString('utf8'), fileName) : null;
    if (parsed) {
      return finalizeAnalysis(fileName, {
        ...parsed,
        packFormat: 'curseforge_zip',
        modCount: Math.max(parsed.modCount ?? 0, jarEntries.length),
        sampleMods: jarEntries.slice(0, 20),
      });
    }
  }

  const mmcEntry = findEntry((n) => n === 'mmc-pack.json' || n.endsWith('/mmc-pack.json'));
  if (mmcEntry) {
    const raw = readZipEntryContent(content, mmcEntry);
    const parsed = raw ? parseJsonManifest(raw.toString('utf8'), fileName) : null;
    if (parsed) {
      return finalizeAnalysis(fileName, {
        ...parsed,
        packFormat: 'prism_mmc',
        modCount: Math.max(parsed.modCount ?? 0, jarEntries.length),
        sampleMods: jarEntries.slice(0, 20),
      });
    }
  }

  // Single mod JAR inspection (META-INF/neoforge.mods.toml, META-INF/mods.toml, fabric.mod.json)
  const neoToml = findEntry((n) => n === 'meta-inf/neoforge.mods.toml');
  const forgeToml = findEntry((n) => n === 'meta-inf/mods.toml');
  const fabricJson = findEntry((n) => n === 'fabric.mod.json');

  if (neoToml || forgeToml) {
    const raw = readZipEntryContent(content, (neoToml ?? forgeToml)!);
    const text = raw?.toString('utf8') ?? '';
    const mcMatch = text.match(/modId\s*=\s*"minecraft"[\s\S]{0,200}?versionRange\s*=\s*"[^"]*?(1\.\d+(?:\.\d+)?)/i);
    const idMatch = text.match(/modId\s*=\s*"([^"]+)"/i);
    return finalizeAnalysis(fileName, {
      packFormat: 'single_mod_jar',
      packName: idMatch?.[1] ?? fileName,
      mcVersion: mcMatch?.[1] ?? fileName.match(/1\.(?:18|19|20|21)(?:\.\d+)?/)?.[0] ?? null,
      modLoader: neoToml || /modId\s*=\s*"neoforge"/i.test(text) ? 'neoforge' : 'forge',
      modCount: 1,
      sampleMods: [fileName],
    });
  }

  if (fabricJson) {
    const raw = readZipEntryContent(content, fabricJson);
    const parsed = raw ? parseJsonManifest(raw.toString('utf8'), fileName) : null;
    if (parsed) return finalizeAnalysis(fileName, parsed);
  }

  // Generic mods/ ZIP fallback: infer MC version & loader from JAR filenames
  const allNames = jarEntries.join(' ');
  const mcMatch = allNames.match(/1\.(?:18|19|20|21)(?:\.\d+)?/);
  const inferredLoader = normalizeLoader(allNames);
  return finalizeAnalysis(fileName, {
    packFormat: 'mods_zip',
    mcVersion: mcMatch ? mcMatch[0] : null,
    modLoader: inferredLoader,
    modCount: jarEntries.length,
    sampleMods: jarEntries.slice(0, 20),
  });
}

// ==================== PURE NODE ZIP WRITER (CRC32 + DEFLATE) ====================

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function createZipBuffer(
  files: Array<{ name: string; content: Buffer | string }>
): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name.replace(/\\/g, '/'), 'utf8');
    const raw = typeof file.content === 'string' ? Buffer.from(file.content, 'utf8') : file.content;
    const compressed = zlib.deflateRawSync(raw);
    const checksum = crc32(raw);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const cdHeader = Buffer.alloc(46);
    cdHeader.writeUInt32LE(0x02014b50, 0);
    cdHeader.writeUInt16LE(20, 4);
    cdHeader.writeUInt16LE(20, 6);
    cdHeader.writeUInt16LE(0x0800, 8);
    cdHeader.writeUInt16LE(8, 10);
    cdHeader.writeUInt16LE(0, 12);
    cdHeader.writeUInt16LE(0, 14);
    cdHeader.writeUInt32LE(checksum, 16);
    cdHeader.writeUInt32LE(compressed.length, 20);
    cdHeader.writeUInt32LE(raw.length, 24);
    cdHeader.writeUInt16LE(nameBuf.length, 28);
    cdHeader.writeUInt16LE(0, 30);
    cdHeader.writeUInt16LE(0, 32);
    cdHeader.writeUInt16LE(0, 34);
    cdHeader.writeUInt16LE(0, 36);
    cdHeader.writeUInt32LE(0, 38);
    cdHeader.writeUInt32LE(offset, 42);

    centralParts.push(cdHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

/**
 * Appends or replaces entries in an existing ZIP/JAR archive without re-compressing
 * untouched entries (preserves META-INF/MANIFEST.MF and all compiled .class bytes verbatim).
 */
export function appendOrReplaceZipEntries(
  baseZip: Buffer,
  extraEntries: Array<{ name: string; content: Buffer | string }>
): Buffer {
  const existing = readZipDirectory(baseZip);
  const replaceNames = new Set(extraEntries.map((e) => e.name.replace(/\\/g, '/')));

  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  let totalCount = 0;

  // Locate original central directory to copy untouched entries verbatim
  const minPos = Math.max(0, baseZip.length - 65557);
  let eocdOffset = -1;
  for (let i = baseZip.length - 22; i >= minPos; i--) {
    if (baseZip.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  const cdStart = baseZip.readUInt32LE(eocdOffset + 16);
  let cdCursor = cdStart;

  for (const meta of existing) {
    if (cdCursor + 46 > baseZip.length || baseZip.readUInt32LE(cdCursor) !== 0x02014b50) break;
    const nameLen = baseZip.readUInt16LE(cdCursor + 28);
    const extraLen = baseZip.readUInt16LE(cdCursor + 30);
    const commentLen = baseZip.readUInt16LE(cdCursor + 32);
    const cdLen = 46 + nameLen + extraLen + commentLen;
    const cdEntryCopy = Buffer.from(baseZip.subarray(cdCursor, cdCursor + cdLen));
    cdCursor += cdLen;

    const normName = meta.name.replace(/\\/g, '/');
    if (replaceNames.has(normName)) continue;

    const lfh = meta.localHeaderOffset;
    if (lfh + 30 > baseZip.length || baseZip.readUInt32LE(lfh) !== 0x04034b50) continue;
    const lNameLen = baseZip.readUInt16LE(lfh + 26);
    const lExtraLen = baseZip.readUInt16LE(lfh + 28);
    const flags = baseZip.readUInt16LE(lfh + 6);
    const dataEnd = lfh + 30 + lNameLen + lExtraLen + meta.compressedSize;
    if (dataEnd > baseZip.length) continue;

    // Copy local header + payload; clear data-descriptor bit if set and fill known sizes from CD
    const localSlice = Buffer.from(baseZip.subarray(lfh, dataEnd));
    if ((flags & 0x08) !== 0) {
      localSlice.writeUInt16LE(flags & ~0x08, 6);
      localSlice.writeUInt32LE(cdEntryCopy.readUInt32LE(16), 14); // crc32
      localSlice.writeUInt32LE(meta.compressedSize, 18);
      localSlice.writeUInt32LE(meta.uncompressedSize, 22);
      cdEntryCopy.writeUInt16LE(cdEntryCopy.readUInt16LE(8) & ~0x08, 8);
    }

    cdEntryCopy.writeUInt32LE(offset, 42);
    localParts.push(localSlice);
    centralParts.push(cdEntryCopy);
    offset += localSlice.length;
    totalCount += 1;
  }

  for (const file of extraEntries) {
    const nameBuf = Buffer.from(file.name.replace(/\\/g, '/'), 'utf8');
    const raw = typeof file.content === 'string' ? Buffer.from(file.content, 'utf8') : file.content;
    const compressed = zlib.deflateRawSync(raw);
    const checksum = crc32(raw);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);

    const cdHeader = Buffer.alloc(46);
    cdHeader.writeUInt32LE(0x02014b50, 0);
    cdHeader.writeUInt16LE(20, 4);
    cdHeader.writeUInt16LE(20, 6);
    cdHeader.writeUInt16LE(0x0800, 8);
    cdHeader.writeUInt16LE(8, 10);
    cdHeader.writeUInt32LE(checksum, 16);
    cdHeader.writeUInt32LE(compressed.length, 20);
    cdHeader.writeUInt32LE(raw.length, 24);
    cdHeader.writeUInt16LE(nameBuf.length, 28);
    cdHeader.writeUInt32LE(offset, 42);

    localParts.push(localHeader, nameBuf, compressed);
    centralParts.push(cdHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
    totalCount += 1;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(totalCount, 8);
  eocd.writeUInt16LE(totalCount, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

async function collectDirFiles(
  rootDir: string,
  zipPrefix: string,
  out: Array<{ name: string; content: Buffer }>
): Promise<void> {
  let entries;
  try {
    entries = await fs.readdir(rootDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name === '.gradle' || entry.name === 'build' || entry.name === 'run') continue;
    const full = path.join(rootDir, entry.name);
    const rel = `${zipPrefix}/${entry.name}`;
    if (entry.isDirectory()) {
      await collectDirFiles(full, rel, out);
    } else if (entry.isFile()) {
      out.push({ name: rel, content: await fs.readFile(full) });
    }
  }
}

export interface GenerateBridgeBundleOptions {
  loader: ModLoaderName;
  mcVersion: string;
  wsUrl: string;
  token: string;
  botUsername: string;
  syncIntervalTicks?: number;
  modBridgeRootDir?: string;
  adaptMode?: BridgeAdaptMode;
  modpackName?: string;
  modpackMods?: string[];
}

const BUILTIN_COVERED_TOKENS = [
  'create', 'railways', 'yes_steve_model', 'ysm', 'touhou', 'maid',
  'farmersdelight', 'culturaldelights', 'mynethersdelight', 'oceansdelight', 'kaleidoscope',
  'confluence', 'tacz', 'lrtactical', 'irons_spellbooks', 'irons_lib', 'slashblade',
  'playerrevive', 'beyonddimensions', 'ftb-quests', 'ftbquests', 'ftb-teams', 'ftb-library',
  'netmusic', 'immersive_melodies', 'backpack',
];

const LIBRARY_OR_PERF_TOKENS = [
  'architectury', 'balm', 'caelus', 'cloth-config', 'creativecore', 'curios',
  'ferritecore', 'fzzy_config', 'geckolib', 'konkrete', 'kotlinforforge', 'ldlib',
  'lionfishapi', 'lithium', 'modernfix', 'moonlight', 'photon', 'player-animation',
  'rhino', 'thedragonlib', 'fdlib', 'nmbl', 'appleskin', 'kilagraph', 'kubejs', 'lootjs',
  'sodium', 'iris', 'jei', 'xaero', 'fancymenu', 'yacl', 'yet_another_config', 'puzzleslib',
];

function extractModSlug(raw: string): string {
  const base = raw
    .replace(/\.jar$/i, '')
    .replace(/[-_+]?(neoforge|forge|fabric|mc|v)?[-_+]?\d+(\.\d+)*.*$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return base.slice(0, 32);
}

function escapeJavaString(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ');
}

export function generateAutoModpackAdapterJava(
  packName: string,
  rawMods: string[]
): { javaSource: string; reportMarkdown: string; generatedSlugs: string[] } {
  const seen = new Set<string>();
  const generatedSlugs: string[] = [];
  const builtinMatched: string[] = [];
  const libSkipped: string[] = [];

  for (const raw of rawMods) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (BUILTIN_COVERED_TOKENS.some((t) => lower.includes(t))) {
      builtinMatched.push(trimmed);
      continue;
    }
    if (LIBRARY_OR_PERF_TOKENS.some((t) => lower.includes(t))) {
      libSkipped.push(trimmed);
      continue;
    }
    const slug = extractModSlug(trimmed);
    if (!slug || slug.length < 2 || seen.has(slug)) continue;
    seen.add(slug);
    generatedSlugs.push(slug);
    if (generatedSlugs.length >= 24) break;
  }

  const slugArrayLiteral = generatedSlugs.map((s) => `"${escapeJavaString(s)}"`).join(', ');
  const safePack = escapeJavaString(packName || 'Custom Modpack');

  const javaSource = `package io.mcgemini.bridge.neoforge;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.InteractionHand;
import net.minecraft.world.InteractionResult;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.player.Inventory;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.world.phys.Vec3;

/**
 * Auto-generated Route B modpack adapter for "${safePack}".
 * Provides namespace-scoped scan, block/entity interact, and item use actions
 * for pack mods not already covered by built-in adapters.
 */
public final class AutoGeneratedModpackAdapter {
    public static final String PACK_NAME = "${safePack}";
    public static final Set<String> GENERATED_MODS = Set.of(${slugArrayLiteral});

    private AutoGeneratedModpackAdapter() {}

    public static ModpackAdapters.AdapterResult dispatch(
            MinecraftServer server,
            ServerPlayer player,
            String action,
            JsonObject params
    ) {
        String act = action == null ? "" : action.trim().toLowerCase(Locale.ROOT);
        if ("auto_pack_manifest".equals(act)) {
            JsonArray mods = new JsonArray();
            JsonArray actions = new JsonArray();
            for (String m : GENERATED_MODS) {
                mods.add(m);
                actions.add("auto_" + m + "_scan");
                actions.add("auto_" + m + "_interact");
                actions.add("auto_" + m + "_use");
            }
            JsonObject data = new JsonObject();
            data.addProperty("packName", PACK_NAME);
            data.add("generatedMods", mods);
            data.add("actions", actions);
            return ModpackAdapters.AdapterResult.ok(
                    "Auto-generated Route B adapter for '" + PACK_NAME + "' covering " + GENERATED_MODS.size() + " mod(s).",
                    data
            );
        }
        if (!act.startsWith("auto_")) return null;
        String rest = act.substring(5);
        String op;
        String modSlug;
        if (rest.endsWith("_scan")) {
            op = "scan";
            modSlug = rest.substring(0, rest.length() - 5);
        } else if (rest.endsWith("_interact")) {
            op = "interact";
            modSlug = rest.substring(0, rest.length() - 9);
        } else if (rest.endsWith("_use")) {
            op = "use";
            modSlug = rest.substring(0, rest.length() - 4);
        } else {
            return null;
        }
        if (!GENERATED_MODS.contains(modSlug)) return null;

        return switch (op) {
            case "scan" -> scanModNamespace(player, modSlug, params);
            case "interact" -> interactModNamespace(player, modSlug, params);
            case "use" -> useModItem(player, modSlug);
            default -> null;
        };
    }

    private static ModpackAdapters.AdapterResult scanModNamespace(ServerPlayer player, String slug, JsonObject params) {
        int radius = params != null && params.has("radius") ? Math.max(2, Math.min(20, params.get("radius").getAsInt())) : 12;
        ServerLevel level = player.serverLevel();
        BlockPos origin = player.blockPosition();
        JsonArray blocks = new JsonArray();
        for (int dx = -radius; dx <= radius && blocks.size() < 25; dx++) {
            for (int dy = -6; dy <= 6 && blocks.size() < 25; dy++) {
                for (int dz = -radius; dz <= radius && blocks.size() < 25; dz++) {
                    BlockPos bp = origin.offset(dx, dy, dz);
                    BlockState st = level.getBlockState(bp);
                    if (st.isAir()) continue;
                    String id = BuiltInRegistries.BLOCK.getKey(st.getBlock()).toString().toLowerCase(Locale.ROOT);
                    if (id.contains(slug)) {
                        JsonObject o = new JsonObject();
                        o.addProperty("block", id);
                        o.addProperty("x", bp.getX());
                        o.addProperty("y", bp.getY());
                        o.addProperty("z", bp.getZ());
                        blocks.add(o);
                    }
                }
            }
        }
        List<Entity> ents = level.getEntities(player, player.getBoundingBox().inflate(radius), e -> {
            if (!e.isAlive() || e == player) return false;
            return BuiltInRegistries.ENTITY_TYPE.getKey(e.getType()).toString().toLowerCase(Locale.ROOT).contains(slug);
        });
        ents.sort(Comparator.comparingDouble(e -> e.distanceToSqr(player)));
        JsonArray entities = new JsonArray();
        for (Entity e : ents) {
            entities.add(ModpackAdapters.inspectEntity(e));
            if (entities.size() >= 15) break;
        }
        JsonObject data = new JsonObject();
        data.addProperty("mod", slug);
        data.add("blocks", blocks);
        data.add("entities", entities);
        return ModpackAdapters.AdapterResult.ok(
                "Scanned '" + slug + "': " + blocks.size() + " block(s), " + entities.size() + " entity(ies).",
                data
        );
    }

    private static ModpackAdapters.AdapterResult interactModNamespace(ServerPlayer player, String slug, JsonObject params) {
        ServerLevel level = player.serverLevel();
        List<Entity> ents = level.getEntities(player, player.getBoundingBox().inflate(10.0), e -> {
            if (!e.isAlive() || e == player) return false;
            return BuiltInRegistries.ENTITY_TYPE.getKey(e.getType()).toString().toLowerCase(Locale.ROOT).contains(slug);
        });
        ents.sort(Comparator.comparingDouble(e -> e.distanceToSqr(player)));
        if (!ents.isEmpty()) {
            Entity target = ents.get(0);
            if (player instanceof GeminiBotPlayer bot) bot.lookAtPos(target.getEyePosition());
            InteractionResult res = player.interactOn(target, InteractionHand.MAIN_HAND);
            return ModpackAdapters.AdapterResult.ok(
                    "Interacted with '" + slug + "' entity " + target.getName().getString() + " -> " + res.name(),
                    ModpackAdapters.inspectEntity(target)
            );
        }
        BlockPos origin = player.blockPosition();
        BlockPos best = null;
        double bestDist = Double.MAX_VALUE;
        for (int dx = -8; dx <= 8; dx++) {
            for (int dy = -4; dy <= 4; dy++) {
                for (int dz = -8; dz <= 8; dz++) {
                    BlockPos bp = origin.offset(dx, dy, dz);
                    BlockState st = level.getBlockState(bp);
                    if (st.isAir()) continue;
                    String id = BuiltInRegistries.BLOCK.getKey(st.getBlock()).toString().toLowerCase(Locale.ROOT);
                    if (id.contains(slug)) {
                        double d = bp.distSqr(origin);
                        if (d < bestDist) {
                            bestDist = d;
                            best = bp.immutable();
                        }
                    }
                }
            }
        }
        if (best != null) {
            Vec3 center = Vec3.atCenterOf(best);
            if (player instanceof GeminiBotPlayer bot) bot.lookAtPos(center);
            BlockHitResult hit = new BlockHitResult(center, Direction.UP, best, false);
            InteractionResult res = player.gameMode.useItemOn(player, level, player.getMainHandItem(), InteractionHand.MAIN_HAND, hit);
            if (!res.consumesAction()) res = level.getBlockState(best).useWithoutItem(level, player, hit);
            return ModpackAdapters.AdapterResult.ok(
                    "Interacted with '" + slug + "' block at (" + best.toShortString() + ") -> " + res.name(),
                    null
            );
        }
        return ModpackAdapters.AdapterResult.fail("No nearby block or entity matching '" + slug + "'.", "NOT_FOUND");
    }

    private static ModpackAdapters.AdapterResult useModItem(ServerPlayer player, String slug) {
        Inventory inv = player.getInventory();
        for (int i = 0; i < inv.items.size(); i++) {
            ItemStack st = inv.getItem(i);
            if (st.isEmpty()) continue;
            String id = BuiltInRegistries.ITEM.getKey(st.getItem()).toString().toLowerCase(Locale.ROOT);
            if (!id.contains(slug)) continue;
            if (i < 9) {
                inv.selected = i;
            } else {
                ItemStack cur = inv.getItem(inv.selected);
                inv.setItem(inv.selected, st);
                inv.setItem(i, cur);
            }
            InteractionResult res = player.gameMode.useItem(player, player.serverLevel(), player.getMainHandItem(), InteractionHand.MAIN_HAND);
            return ModpackAdapters.AdapterResult.ok("Used '" + id + "' -> " + res.name(), null);
        }
        return ModpackAdapters.AdapterResult.fail("No inventory item matching '" + slug + "'.", "ITEM_NOT_FOUND");
    }
}
`;

  const reportMarkdown = [
    `# Route B Auto-Generated Adapter Report (${packName || 'Custom Modpack'})`,
    '',
    `- Built-in adapters matched: ${builtinMatched.length}`,
    `- Library / client / perf mods skipped: ${libSkipped.length}`,
    `- Auto-generated namespace adapters: ${generatedSlugs.length}`,
    '',
    '## Generated Mod Actions',
    ...generatedSlugs.map((s) => `- \`${s}\`: \`auto_${s}_scan\`, \`auto_${s}_interact\`, \`auto_${s}_use\``),
    '',
  ].join('\n');

  return { javaSource, reportMarkdown, generatedSlugs };
}

/**
 * Generates a ready-to-build & pre-configured Companion Mod Bridge ZIP bundle
 * containing `config/mc-gemini-bridge.json`, tailored `mod-bridge/<loader>` + `common`
 * source tree, and 1-click build scripts for Linux/macOS/Windows.
 */
export async function generateCompanionBridgeBundle(
  options: GenerateBridgeBundleOptions
): Promise<{ fileName: string; buffer: Buffer }> {
  const profile = resolveVersionProfile(options.mcVersion);
  const loader: ModLoaderName = profile.loaders.includes(options.loader)
    ? options.loader
    : profile.loaders[0] ?? 'neoforge';
  const targetVersion = profile.mcVersion;

  const thisDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(thisDir, '../..');
  const modBridgeRoot = options.modBridgeRootDir ?? path.join(repoRoot, 'mod-bridge');

  const files: Array<{ name: string; content: Buffer | string }> = [];

  const adaptMode: BridgeAdaptMode = options.adaptMode ?? 'standard';
  const bridgeConfig = {
    wsUrl: options.wsUrl,
    token: options.token,
    botUsername: options.botUsername,
    syncIntervalTicks: options.syncIntervalTicks ?? 20,
    adaptMode,
    enableRuntimeProbe: adaptMode === 'runtime_probe',
  };
  files.push({
    name: 'config/mc-gemini-bridge.json',
    content: `${JSON.stringify(bridgeConfig, null, 2)}\n`,
  });

  const buildCmd = getModBuildCommand(loader, targetVersion);
  files.push({
    name: 'README-INSTALL.txt',
    content: [
      `MC Gemini ACP 伴生桥接 Mod 定制包 (${loader.toUpperCase()} / MC ${targetVersion})`,
      '========================================================================',
      '',
      '1. 构建 JAR（需要安装 Java ' + profile.javaVersion + ' + Gradle，或用 Docker openjdk' + profile.javaVersion + '）：',
      `   Linux / macOS:  chmod +x build-bridge.sh && ./build-bridge.sh`,
      `   Windows:        双击或终端运行 build-bridge.bat`,
      `   手动命令:        ${buildCmd}`,
      '',
      '2. 安装到你的 Mod 服务端：',
      `   - 将编译产物 mod-bridge/${loader}/build/libs/*.jar 复制到服务端的 mods/ 目录`,
      '   - 将本压缩包里的 config/mc-gemini-bridge.json 复制到服务端的 config/mc-gemini-bridge.json',
      '',
      '3. 启动 MC 服务端：',
      `   - 服务端启动后会自动连接 WebSocket: ${options.wsUrl}`,
      `   - 监控角色名: ${options.botUsername}`,
      '   - 在 mc-gemini-acp Web 控制面板里即可实时看到状态、聊天与模组信息！',
      '',
    ].join('\n'),
  });

  files.push({
    name: 'build-bridge.sh',
    content: [
      '#!/usr/bin/env bash',
      'set -euo pipefail',
      'cd "$(dirname "$0")/mod-bridge/' + loader + '"',
      `gradle build -Pmc_version=${targetVersion}`,
      'echo "Done! JAR is located in: $(pwd)/build/libs/"',
      '',
    ].join('\n'),
  });

  files.push({
    name: 'build-bridge.bat',
    content: [
      '@echo off',
      `cd /d "%~dp0mod-bridge\\${loader}"`,
      `gradle build -Pmc_version=${targetVersion}`,
      'echo Done! Check build\\libs\\ for your JAR file.',
      'pause',
      '',
    ].join('\r\n'),
  });

  const collected: Array<{ name: string; content: Buffer }> = [];
  await collectDirFiles(path.join(modBridgeRoot, 'common'), 'mod-bridge/common', collected);
  await collectDirFiles(path.join(modBridgeRoot, loader), `mod-bridge/${loader}`, collected);
  for (const f of collected) {
    files.push(f);
  }

  if (adaptMode === 'auto_generate' && loader === 'neoforge') {
    const autoGen = generateAutoModpackAdapterJava(
      options.modpackName ?? 'Custom Modpack',
      options.modpackMods ?? []
    );
    files.push({
      name: 'mod-bridge/neoforge/src/main/java/io/mcgemini/bridge/neoforge/AutoGeneratedModpackAdapter.java',
      content: autoGen.javaSource,
    });
    files.push({
      name: 'AUTO_ADAPTER_REPORT.md',
      content: autoGen.reportMarkdown,
    });
  }

  const modeSuffix = adaptMode === 'standard' ? '' : `-${adaptMode}`;
  return {
    fileName: `mc-gemini-bridge-${loader}-${targetVersion}${modeSuffix}.zip`,
    buffer: createZipBuffer(files),
  };
}
