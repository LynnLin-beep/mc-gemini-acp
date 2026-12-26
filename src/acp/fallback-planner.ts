import type { AppConfig } from '../config.js';
import { validateToolInput } from '../bot/tool-registry.js';
import type { BotEvent, BotSnapshot, IBotBackend } from '../types.js';

export interface FallbackToolCall {
  name: string;
  args: Record<string, unknown>;
}

export interface FallbackDecision {
  engine: 'gemini_api' | 'openai_compatible' | 'local_rules';
  say?: string;
  toolCalls: FallbackToolCall[];
}

export interface PlannerTelemetry {
  lastEngine: 'acp' | 'fast_command' | 'gemini_api' | 'openai_compatible' | 'local_rules' | null;
  lastLatencyMs: number | null;
  lastAt: number | null;
  lastError: string | null;
  totalTurns: number;
  fallbackTurns: number;
  fastCommandHits: number;
}

function extractFirstJson(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    const direct = JSON.parse(trimmed);
    if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
      return direct as Record<string, unknown>;
    }
  } catch {
    // continue
  }
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) {
    try {
      const parsed = JSON.parse(fence[1].trim());
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // continue
    }
  }
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try {
      const parsed = JSON.parse(trimmed.slice(start, end + 1));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

function parseDecisionJson(
  rawText: string,
  engine: 'gemini_api' | 'openai_compatible'
): FallbackDecision | null {
  const obj = extractFirstJson(rawText);
  if (!obj) return null;
  const say =
    typeof obj.say === 'string'
      ? obj.say.replace(/[\r\n]+/g, ' ').trim().slice(0, 220)
      : undefined;
  const rawCalls = Array.isArray(obj.toolCalls) ? obj.toolCalls : [];
  const toolCalls: FallbackToolCall[] = [];
  for (const call of rawCalls.slice(0, 4)) {
    if (!call || typeof call !== 'object') continue;
    const name = String((call as { name?: unknown }).name ?? '').trim();
    const args =
      (call as { args?: unknown }).args &&
      typeof (call as { args?: unknown }).args === 'object' &&
      !Array.isArray((call as { args?: unknown }).args)
        ? ((call as { args: Record<string, unknown> }).args)
        : {};
    if (name.startsWith('mc_')) {
      toolCalls.push({ name, args });
    }
  }
  if (!say && toolCalls.length === 0) return null;
  return { engine, say, toolCalls };
}

const FALLBACK_SYSTEM_INSTRUCTIONS = [
  '你是 Minecraft 联机伙伴 AI。请只输出一行合法 JSON（不要 Markdown 代码块或多余解释），格式：',
  '{"say":"可选简短口语回复","toolCalls":[{"name":"mc_collect_block","args":{"blockName":"log","count":8}}]}',
  '常用工具：mc_go_to_player, mc_go_to, mc_collect_block, mc_craft, mc_smelt, mc_store_shared, mc_build_structure, mc_attack, mc_eat, mc_sleep, mc_farm_crops, mc_fish, mc_set_mode, mc_save_waypoint, mc_go_to_waypoint, mc_plan, mc_stop。',
].join('\n');

export function buildLocalRuleFallback(events: BotEvent[], _snapshot: BotSnapshot): FallbackDecision {
  const chatEvent = [...events].reverse().find((e) => e.type === 'chat' || e.type === 'whisper');
  const sender = String(chatEvent?.payload?.sender ?? '');
  const msg = String(chatEvent?.payload?.message ?? '');

  if (msg) {
    if (/砍树|木头|原木/.test(msg)) {
      return {
        engine: 'local_rules',
        say: '主引擎暂时繁忙，我先帮你去砍 8 根木头！',
        toolCalls: [{ name: 'mc_collect_block', args: { blockName: 'log', count: 8 } }],
      };
    }
    if (/挖煤|煤矿/.test(msg)) {
      return {
        engine: 'local_rules',
        say: '收到，先去附近挖点煤矿～',
        toolCalls: [{ name: 'mc_collect_block', args: { blockName: 'coal_ore', count: 6 } }],
      };
    }
    if (/挖铁|铁矿/.test(msg)) {
      return {
        engine: 'local_rules',
        say: '收到，这就去找铁矿！',
        toolCalls: [{ name: 'mc_collect_block', args: { blockName: 'iron_ore', count: 6 } }],
      };
    }
    if (/挖石|圆石/.test(msg)) {
      return {
        engine: 'local_rules',
        say: '我去敲点圆石回来～',
        toolCalls: [{ name: 'mc_collect_block', args: { blockName: 'stone', count: 12 } }],
      };
    }
    if (/种田|收菜|小麦/.test(msg)) {
      return {
        engine: 'local_rules',
        say: '交给我，我去收成熟庄稼并补种！',
        toolCalls: [{ name: 'mc_farm_crops', args: { radius: 20, replant: true } }],
      };
    }
    if (/钓鱼|fish/i.test(msg)) {
      return {
        engine: 'local_rules',
        say: '去水边甩几杆试试手气～',
        toolCalls: [{ name: 'mc_fish', args: { catches: 3 } }],
      };
    }
    if (/跟|过来/.test(msg) && sender) {
      return {
        engine: 'local_rules',
        say: `来啦 ${sender}，我马上过来！`,
        toolCalls: [{ name: 'mc_go_to_player', args: { username: sender, range: 2 } }],
      };
    }
    if (/存箱|整理/.test(msg)) {
      return {
        engine: 'local_rules',
        say: '好的，我去把多余物资分类存进共享箱！',
        toolCalls: [{ name: 'mc_store_shared', args: { radius: 24 } }],
      };
    }
  }

  const hurtEvent = events.find((e) => e.type === 'low_health' || e.type === 'hurt');
  if (hurtEvent) {
    return {
      engine: 'local_rules',
      toolCalls: [
        { name: 'mc_eat', args: {} },
        { name: 'mc_flee', args: { distance: 12 } },
      ],
    };
  }

  return {
    engine: 'local_rules',
    say: msg ? '主规划模型暂时有点忙，你可以发「来」「停」「存箱子」「砍树」等指令哦～' : undefined,
    toolCalls: [],
  };
}

/**
 * Multi-provider fallback chain inspired by mc-geminicat-companion:
 * Primary ACP failure -> Gemini Official API -> OpenAI-Compatible API (DeepSeek/GLM/MiMo/Ollama) -> Local Rules.
 */
export class FallbackPlanner {
  constructor(private readonly config: AppConfig) {}

  async plan(prompt: string, events: BotEvent[], snapshot: BotSnapshot): Promise<FallbackDecision | null> {
    const fb = this.config.acp.fallback;

    if (fb.geminiApiKey) {
      const res = await this.callGeminiApi(fb.geminiApiKey, fb.geminiModel, prompt).catch(() => null);
      if (res) return res;
    }

    if (fb.openaiApiKey) {
      const res = await this.callOpenAiCompatible(
        fb.openaiBaseUrl,
        fb.openaiApiKey,
        fb.openaiModel,
        prompt
      ).catch(() => null);
      if (res) return res;
    }

    if (fb.enableLocalRules) {
      return buildLocalRuleFallback(events, snapshot);
    }
    return null;
  }

  async executeDecision(
    backend: IBotBackend,
    decision: FallbackDecision,
    isStale: () => boolean
  ): Promise<void> {
    if (isStale()) return;
    if (decision.say && backend.isConnected()) {
      await backend.sendChat(decision.say).catch(() => undefined);
    }
    for (const call of decision.toolCalls) {
      if (isStale()) return;
      const validated = validateToolInput(call.name, call.args);
      if (!validated.ok) continue;
      await backend.executeTool(call.name, validated.data).catch(() => undefined);
    }
  }

  private async callGeminiApi(
    apiKey: string,
    model: string,
    userPrompt: string
  ): Promise<FallbackDecision | null> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25_000);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: FALLBACK_SYSTEM_INSTRUCTIONS }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.4,
          },
        }),
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = json.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
      return parseDecisionJson(text, 'gemini_api');
    } finally {
      clearTimeout(timer);
    }
  }

  private async callOpenAiCompatible(
    baseUrl: string,
    apiKey: string,
    model: string,
    userPrompt: string
  ): Promise<FallbackDecision | null> {
    const url = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25_000);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.4,
          messages: [
            { role: 'system', content: FALLBACK_SYSTEM_INSTRUCTIONS },
            { role: 'user', content: userPrompt },
          ],
        }),
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const text = json.choices?.[0]?.message?.content ?? '';
      return parseDecisionJson(text, 'openai_compatible');
    } finally {
      clearTimeout(timer);
    }
  }
}
