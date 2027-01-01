import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  resolveVersionProfile,
  type ModLoaderName,
} from '../bridge/version-compat.js';
import {
  appendOrReplaceZipEntries,
  generateAutoModpackAdapterJava,
  generateCompanionBridgeBundle,
  type BridgeAdaptMode,
} from './modpack-analyzer.js';

const execFileAsync = promisify(execFile);

export type BridgeOutputFormat = 'jar' | 'zip';
export type { BridgeAdaptMode };

export interface BridgeBuildEnvInfo {
  javaAvailable: boolean;
  javaVersion: string | null;
  javaMajor: number | null;
  gradleAvailable: boolean;
  gradleVersion: string | null;
  canCompileJar: boolean;
  cachedJars: Array<{ loader: string; mcVersion: string; fileName: string; size: number }>;
}

export interface BridgeBuildJobPublic {
  id: string;
  format: BridgeOutputFormat;
  adaptMode: BridgeAdaptMode;
  loader: ModLoaderName;
  mcVersion: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  progress: number;
  stage: string;
  logs: string[];
  cacheHit: boolean;
  fileName: string | null;
  fileSize: number | null;
  downloadUrl: string | null;
  error: string | null;
  startedAt: number;
  finishedAt: number | null;
}

interface BridgeBuildJobInternal extends BridgeBuildJobPublic {
  artifactBuffer: Buffer | null;
  contentType: string;
}

export interface StartBridgeJobOptions {
  format: BridgeOutputFormat;
  adaptMode?: BridgeAdaptMode;
  loader: ModLoaderName;
  mcVersion: string;
  wsUrl: string;
  token: string;
  botUsername: string;
  syncIntervalTicks?: number;
  modpackName?: string;
  modpackMods?: string[];
}

async function copyDirRecursive(src: string, dst: string): Promise<void> {
  await fs.mkdir(dst, { recursive: true });
  const entries = await fs.readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === '.gradle' || entry.name === 'build' || entry.name === 'run') continue;
    const from = path.join(src, entry.name);
    const to = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      await copyDirRecursive(from, to);
    } else if (entry.isFile()) {
      await fs.copyFile(from, to);
    }
  }
}

function parseProxyJvmArgs(env: NodeJS.ProcessEnv): string[] {
  const args: string[] = [];
  const addProxy = (raw: string | undefined, proto: 'http' | 'https') => {
    if (!raw || !raw.trim()) return;
    try {
      const u = new URL(raw.trim());
      if (u.hostname) {
        args.push(`-D${proto}.proxyHost=${u.hostname}`);
        if (u.port) args.push(`-D${proto}.proxyPort=${u.port}`);
      }
    } catch {
      // ignore invalid proxy URL
    }
  };
  addProxy(env.HTTP_PROXY ?? env.http_proxy, 'http');
  addProxy(env.HTTPS_PROXY ?? env.https_proxy ?? env.HTTP_PROXY ?? env.http_proxy, 'https');
  return args;
}

/**
 * Manages asynchronous companion bridge builds (`.jar` via Gradle with embedded
 * pre-filled `mc-gemini-bridge-defaults.json`, or `.zip` source bundle), caching
 * compiled base JARs per `(loader, mcVersion)` and exposing live progress + logs.
 */
export class BridgeBuildManager {
  private readonly jobs = new Map<string, BridgeBuildJobInternal>();
  private readonly maxRetainedJobs = 16;
  private readonly modBridgeRoot: string;
  private readonly cacheDir: string;

  constructor(options: { modBridgeRoot?: string; cacheDir?: string } = {}) {
    const thisDir = path.dirname(fileURLToPath(import.meta.url));
    const repoRoot = path.resolve(thisDir, '../..');
    this.modBridgeRoot = options.modBridgeRoot ?? path.join(repoRoot, 'mod-bridge');
    this.cacheDir = options.cacheDir ?? path.join(repoRoot, '.bridge-cache');
  }

  async inspectBuildEnvironment(): Promise<BridgeBuildEnvInfo> {
    let javaAvailable = false;
    let javaVersion: string | null = null;
    let javaMajor: number | null = null;
    try {
      const { stdout, stderr } = await execFileAsync('java', ['-version'], { timeout: 6000 });
      const combined = `${stdout}\n${stderr}`;
      const m = combined.match(/version\s+"([^"]+)"/i);
      javaAvailable = true;
      javaVersion = m ? m[1] : combined.split('\n')[0]?.trim() || 'installed';
      const maj = javaVersion.match(/^1\.(\d+)|^(\d+)/);
      if (maj) javaMajor = Number.parseInt(maj[1] ?? maj[2], 10);
    } catch {
      // java not available
    }

    let gradleAvailable = false;
    let gradleVersion: string | null = null;
    try {
      const { stdout } = await execFileAsync('gradle', ['--version'], { timeout: 10000 });
      const m = stdout.match(/Gradle\s+([0-9][0-9a-zA-Z._-]*)/i);
      gradleAvailable = true;
      gradleVersion = m ? m[1] : 'installed';
    } catch {
      // gradle not available
    }

    const cachedJars: BridgeBuildEnvInfo['cachedJars'] = [];
    try {
      const files = await fs.readdir(this.cacheDir);
      for (const f of files) {
        const m = f.match(/^mc-gemini-bridge-(fabric|forge|neoforge)-([0-9.]+)\.jar$/);
        if (!m) continue;
        const stat = await fs.stat(path.join(this.cacheDir, f));
        cachedJars.push({
          loader: m[1],
          mcVersion: m[2],
          fileName: f,
          size: stat.size,
        });
      }
    } catch {
      // cache dir not yet created
    }

    return {
      javaAvailable,
      javaVersion,
      javaMajor,
      gradleAvailable,
      gradleVersion,
      canCompileJar: (javaAvailable && gradleAvailable) || cachedJars.length > 0,
      cachedJars,
    };
  }

  startJob(options: StartBridgeJobOptions): BridgeBuildJobPublic {
    const profile = resolveVersionProfile(options.mcVersion);
    const loader: ModLoaderName = profile.loaders.includes(options.loader)
      ? options.loader
      : profile.loaders[0] ?? 'neoforge';
    const mcVersion = profile.mcVersion;

    const adaptMode: BridgeAdaptMode = options.adaptMode ?? 'standard';
    const id = crypto.randomBytes(6).toString('hex');
    const job: BridgeBuildJobInternal = {
      id,
      format: options.format,
      adaptMode,
      loader,
      mcVersion,
      status: 'queued',
      progress: 4,
      stage: '已创建任务，准备环境...',
      logs: [],
      cacheHit: false,
      fileName: null,
      fileSize: null,
      downloadUrl: null,
      error: null,
      startedAt: Date.now(),
      finishedAt: null,
      artifactBuffer: null,
      contentType: options.format === 'jar' ? 'application/java-archive' : 'application/zip',
    };

    this.jobs.set(id, job);
    this.pruneOldJobs();

    void this.runJob(job, { ...options, adaptMode, loader, mcVersion });
    return this.toPublic(job);
  }

  getJob(id: string): BridgeBuildJobPublic | null {
    const job = this.jobs.get(id);
    return job ? this.toPublic(job) : null;
  }

  getJobArtifact(id: string): { fileName: string; buffer: Buffer; contentType: string } | null {
    const job = this.jobs.get(id);
    if (!job || job.status !== 'completed' || !job.artifactBuffer || !job.fileName) {
      return null;
    }
    return {
      fileName: job.fileName,
      buffer: job.artifactBuffer,
      contentType: job.contentType,
    };
  }

  private toPublic(job: BridgeBuildJobInternal): BridgeBuildJobPublic {
    return {
      id: job.id,
      format: job.format,
      adaptMode: job.adaptMode,
      loader: job.loader,
      mcVersion: job.mcVersion,
      status: job.status,
      progress: job.progress,
      stage: job.stage,
      logs: [...job.logs],
      cacheHit: job.cacheHit,
      fileName: job.fileName,
      fileSize: job.fileSize,
      downloadUrl: job.downloadUrl,
      error: job.error,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
    };
  }

  private pushLog(job: BridgeBuildJobInternal, line: string): void {
    const clean = line.trim();
    if (!clean) return;
    job.logs.push(clean.slice(0, 260));
    if (job.logs.length > 50) {
      job.logs.splice(0, job.logs.length - 50);
    }
  }

  private pruneOldJobs(): void {
    if (this.jobs.size <= this.maxRetainedJobs) return;
    const sorted = Array.from(this.jobs.values()).sort((a, b) => a.startedAt - b.startedAt);
    for (const j of sorted) {
      if (this.jobs.size <= this.maxRetainedJobs) break;
      if (j.status === 'completed' || j.status === 'failed') {
        this.jobs.delete(j.id);
      }
    }
  }

  private async runJob(
    job: BridgeBuildJobInternal,
    options: StartBridgeJobOptions & { adaptMode: BridgeAdaptMode; loader: ModLoaderName; mcVersion: string }
  ): Promise<void> {
    job.status = 'running';
    try {
      const adaptMode = options.adaptMode;
      if (options.format === 'zip') {
        job.progress = 20;
        job.stage =
          adaptMode === 'auto_generate'
            ? '正在按整合包生成定制适配器源码并打包...'
            : adaptMode === 'runtime_probe'
              ? '正在收集伴生 Mod 源码（启用路线 A 运行时自省）...'
              : '正在收集伴生 Mod 源码与预填配置...';
        this.pushLog(job, `Collecting mod-bridge/${options.loader} for MC ${options.mcVersion} (mode=${adaptMode})`);

        const bundle = await generateCompanionBridgeBundle({
          loader: options.loader,
          mcVersion: options.mcVersion,
          wsUrl: options.wsUrl,
          token: options.token,
          botUsername: options.botUsername,
          syncIntervalTicks: options.syncIntervalTicks,
          modBridgeRootDir: this.modBridgeRoot,
          adaptMode,
          modpackName: options.modpackName,
          modpackMods: options.modpackMods,
        });

        job.progress = 90;
        job.stage = '正在压缩打包 ZIP...';
        job.artifactBuffer = bundle.buffer;
        job.fileName = bundle.fileName;
        job.fileSize = bundle.buffer.length;
        job.downloadUrl = `/api/mod-bridge/jobs/${job.id}/download`;
        job.progress = 100;
        job.stage = '源码构建包已生成，可直接下载！';
        job.status = 'completed';
        job.finishedAt = Date.now();
        this.pushLog(job, `Bundle ready: ${bundle.fileName} (${bundle.buffer.length} bytes)`);
        return;
      }

      // === DIRECT .JAR OUTPUT ===
      let autoGenSource: { javaSource: string; reportMarkdown: string; generatedSlugs: string[] } | null = null;
      let cacheFileName = `mc-gemini-bridge-${options.loader}-${options.mcVersion}.jar`;
      let outputFileName =
        adaptMode === 'runtime_probe'
          ? `mc-gemini-bridge-${options.loader}-${options.mcVersion}-probe.jar`
          : cacheFileName;

      if (adaptMode === 'auto_generate' && options.loader === 'neoforge') {
        autoGenSource = generateAutoModpackAdapterJava(
          options.modpackName ?? 'Custom Modpack',
          options.modpackMods ?? []
        );
        const packHash = crypto
          .createHash('sha1')
          .update(autoGenSource.generatedSlugs.join(','))
          .digest('hex')
          .slice(0, 8);
        cacheFileName = `mc-gemini-bridge-${options.loader}-${options.mcVersion}-auto-${packHash}.jar`;
        outputFileName = cacheFileName;
        this.pushLog(
          job,
          `Route B auto-generated adapter for ${autoGenSource.generatedSlugs.length} mod(s): ${autoGenSource.generatedSlugs.slice(0, 12).join(', ')}`
        );
      }
      const cachedJarPath = path.join(this.cacheDir, cacheFileName);

      job.progress = 10;
      job.stage = '检查已编译 JAR 缓存...';
      let baseJarBuf: Buffer | null = null;
      try {
        baseJarBuf = await fs.readFile(cachedJarPath);
        job.cacheHit = true;
        job.progress = 72;
        job.stage = '命中预编译缓存 JAR，正在注入你的定制配置...';
        this.pushLog(job, `Cache hit: ${cachedJarPath} (${baseJarBuf.length} bytes)`);
      } catch {
        // Cache miss -> compile with Gradle
      }

      if (!baseJarBuf) {
        job.progress = 14;
        job.stage = '检查 Java 与 Gradle 编译环境...';
        const envInfo = await this.inspectBuildEnvironment();
        if (!envInfo.javaAvailable || !envInfo.gradleAvailable) {
          throw new Error(
            `当前宿主机/容器缺少编译工具（Java: ${envInfo.javaAvailable ? envInfo.javaVersion : '未安装'}, Gradle: ${envInfo.gradleAvailable ? envInfo.gradleVersion : '未安装'}）。请安装 JDK 17/21 + Gradle，或切换为「导出构建源码包 .zip」在本地一键编译。`
          );
        }
        this.pushLog(
          job,
          `Toolchain OK: Java ${envInfo.javaVersion ?? 'unknown'}, Gradle ${envInfo.gradleVersion ?? 'unknown'}`
        );

        baseJarBuf = await this.compileBaseJar(
          job,
          options.loader,
          options.mcVersion,
          autoGenSource?.javaSource ?? null
        );

        await fs.mkdir(this.cacheDir, { recursive: true });
        const tmpCache = `${cachedJarPath}.${process.pid}.${Date.now()}.tmp`;
        await fs.writeFile(tmpCache, baseJarBuf);
        await fs.rename(tmpCache, cachedJarPath);
        this.pushLog(job, `Cached compiled JAR for fast reuse: ${cacheFileName}`);
      }

      // Inject customized `mc-gemini-bridge-defaults.json` directly into the JAR so it is plug-and-play!
      job.progress = 92;
      job.stage = '正在将你的 WebSocket 地址、Token 与适配模式写入 JAR 内置配置...';
      const embeddedDefaults = JSON.stringify(
        {
          wsUrl: options.wsUrl,
          token: options.token,
          botUsername: options.botUsername,
          syncIntervalTicks: options.syncIntervalTicks ?? 20,
          adaptMode,
          enableRuntimeProbe: adaptMode === 'runtime_probe',
        },
        null,
        2
      );
      const patchedJar = appendOrReplaceZipEntries(baseJarBuf, [
        { name: 'mc-gemini-bridge-defaults.json', content: `${embeddedDefaults}\n` },
      ]);

      job.artifactBuffer = patchedJar;
      job.fileName = outputFileName;
      job.fileSize = patchedJar.length;
      job.downloadUrl = `/api/mod-bridge/jobs/${job.id}/download`;
      job.progress = 100;
      job.stage = job.cacheHit
        ? `已秒速生成定制 .jar（模式：${adaptMode}，丢进服务端 mods/ 即可）！`
        : `Gradle 编译成功！已生成定制 .jar（模式：${adaptMode}），丢进服务端 mods/ 即可！`;
      job.status = 'completed';
      job.finishedAt = Date.now();
    } catch (err) {
      job.status = 'failed';
      job.error = err instanceof Error ? err.message : String(err);
      job.stage = '生成失败';
      job.finishedAt = Date.now();
      this.pushLog(job, `[ERROR] ${job.error}`);
    }
  }

  private async compileBaseJar(
    job: BridgeBuildJobInternal,
    loader: ModLoaderName,
    mcVersion: string,
    autoAdapterJavaSource: string | null = null
  ): Promise<Buffer> {
    const workRoot = await fs.mkdtemp(path.join(os.tmpdir(), `mc-bridge-build-${loader}-`));
    try {
      job.progress = 20;
      job.stage = '正在准备隔离构建目录...';
      await copyDirRecursive(path.join(this.modBridgeRoot, 'common'), path.join(workRoot, 'common'));
      await copyDirRecursive(path.join(this.modBridgeRoot, loader), path.join(workRoot, loader));

      if (autoAdapterJavaSource && loader === 'neoforge') {
        const autoPath = path.join(
          workRoot,
          'neoforge/src/main/java/io/mcgemini/bridge/neoforge/AutoGeneratedModpackAdapter.java'
        );
        await fs.writeFile(autoPath, autoAdapterJavaSource, 'utf8');
        this.pushLog(job, 'Injected AutoGeneratedModpackAdapter.java into NeoForge build workspace');
      }

      const loaderDir = path.join(workRoot, loader);
      const gradleUserHome = path.join(this.cacheDir, '.gradle-home');
      await fs.mkdir(gradleUserHome, { recursive: true });

      const initScriptArgs: string[] = [];
      if (process.env.MC_BRIDGE_DISABLE_MIRROR !== '1') {
        const initScriptPath = path.join(workRoot, 'mirror-init.gradle');
        const initScript = [
          'void rewriteNeoForgeRepo(repo) {',
          '    if (repo instanceof MavenArtifactRepository) {',
          '        def u = repo.url.toString()',
          '        if (u.startsWith("https://maven.neoforged.net/releases")) {',
          '            repo.url = "https://neoforged.forgecdn.net/releases/"',
          '        } else if (u.startsWith("https://maven.neoforged.net/mojang-meta")) {',
          '            repo.url = "https://neoforged.forgecdn.net/mojang-meta/"',
          '        }',
          '    }',
          '}',
          'beforeSettings { settings ->',
          '    settings.pluginManagement.repositories.all { repo -> rewriteNeoForgeRepo(repo) }',
          '}',
          'allprojects {',
          '    repositories.all { repo -> rewriteNeoForgeRepo(repo) }',
          '    buildscript {',
          '        repositories.all { repo -> rewriteNeoForgeRepo(repo) }',
          '    }',
          '}',
          '',
        ].join('\n');
        await fs.writeFile(initScriptPath, initScript, 'utf8');
        initScriptArgs.push('-I', initScriptPath);
      }

      const proxyArgs = parseProxyJvmArgs(process.env);
      const gradleArgs = [
        'build',
        '--no-daemon',
        '--console=plain',
        ...initScriptArgs,
        `-Pmc_version=${mcVersion}`,
        ...proxyArgs,
      ];

      job.progress = 28;
      job.stage = `正在运行 Gradle 编译 ${loader.toUpperCase()} ${mcVersion}（首次需下载 MC/Mod 依赖）...`;
      this.pushLog(job, `$ gradle ${gradleArgs.join(' ')}`);

      await new Promise<void>((resolve, reject) => {
        const child = spawn('gradle', gradleArgs, {
          cwd: loaderDir,
          env: {
            ...process.env,
            GRADLE_USER_HOME: gradleUserHome,
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        });

        let lineBuf = '';
        const handleChunk = (chunk: Buffer) => {
          lineBuf += chunk.toString('utf8');
          const lines = lineBuf.split(/\r?\n/);
          lineBuf = lines.pop() ?? '';
          for (const line of lines) {
            this.pushLog(job, line);
            const lower = line.toLowerCase();
            if (lower.includes('> configure project') || lower.includes('> task :createminecraftartifacts')) {
              job.progress = Math.max(job.progress, 38);
              job.stage = 'Gradle 正在准备 Minecraft / Loader 依赖与开发工件...';
            } else if (lower.includes('started working on download')) {
              job.progress = Math.max(job.progress, 44);
              job.stage = '正在下载 Minecraft 核心与映射表...';
            } else if (lower.includes('started working on decompile') || lower.includes('started working on patch')) {
              job.progress = Math.max(job.progress, 54);
              job.stage = '正在反编译并应用 Mod Loader 补丁...';
            } else if (lower.includes('started working on recompile')) {
              job.progress = Math.max(job.progress, 64);
              job.stage = '正在重编译映射后的游戏环境...';
            } else if (lower.includes('download') || lower.includes('resolving')) {
              job.progress = Math.min(62, Math.max(job.progress + 1, 42));
            } else if (lower.includes('> task :compilejava')) {
              job.progress = Math.max(job.progress, 76);
              job.stage = '正在编译 Java 桥接源码...';
            } else if (lower.includes('> task :processresources')) {
              job.progress = Math.max(job.progress, 82);
              job.stage = '正在处理 Mod 元数据与资源文件...';
            } else if (lower.includes('> task :jar') || lower.includes('> task :remapjar')) {
              job.progress = Math.max(job.progress, 88);
              job.stage = '正在打包并重映射 Mod JAR...';
            } else if (lower.includes('build successful')) {
              job.progress = Math.max(job.progress, 91);
              job.stage = 'Gradle 编译完成，正在提取产物...';
            }
          }
        };

        child.stdout.on('data', handleChunk);
        child.stderr.on('data', handleChunk);
        child.on('error', (err) => reject(err));
        child.on('close', (code) => {
          if (lineBuf.trim()) this.pushLog(job, lineBuf);
          if (code === 0) resolve();
          else reject(new Error(`Gradle build exited with code ${code}. See build log for details.`));
        });
      });

      const libsDir = path.join(loaderDir, 'build', 'libs');
      const libFiles = (await fs.readdir(libsDir)).filter(
        (f) =>
          f.endsWith('.jar') &&
          !f.endsWith('-sources.jar') &&
          !f.endsWith('-javadoc.jar') &&
          !f.endsWith('-dev.jar') &&
          !f.endsWith('-slim.jar')
      );
      if (libFiles.length === 0) {
        throw new Error('Gradle succeeded but no output .jar was found in build/libs/.');
      }
      // Pick largest matching JAR (in Fabric/Forge builds, remapped main jar is the primary artifact)
      let chosen = libFiles[0];
      let chosenSize = -1;
      for (const f of libFiles) {
        const st = await fs.stat(path.join(libsDir, f));
        if (st.size > chosenSize) {
          chosenSize = st.size;
          chosen = f;
        }
      }
      this.pushLog(job, `Selected compiled JAR: ${chosen} (${chosenSize} bytes)`);
      return await fs.readFile(path.join(libsDir, chosen));
    } finally {
      await fs.rm(workRoot, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
