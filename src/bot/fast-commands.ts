import type { IBotBackend } from '../types.js';

export interface FastCommandResult {
  handled: boolean;
  command?: string;
  reply?: string;
}

const STOP_RE = /^(?:停|停下|别动|stop|halt|待命)[!！。.～~]*$/i;
const FOLLOW_RE = /^(?:来|lai|过来|跟我来|跟着我|follow|come)[!！。.～~]*$/i;
const GUARD_RE = /^(?:护卫|保护我|守卫|guard|defend)[!！。.～~]*$/i;
const STATUS_RE = /^(?:背包|状态|bag|status|inv|stats)[?？!！。.～~]*$/i;
const STORE_RE = /^(?:存箱子|存东西|放箱子|整理背包|store)[!！。.～~]*$/i;
const SLEEP_RE = /^(?:睡觉|上床|sleep)[!！。.～~]*$/i;
const GEAR_RE = /^(?:穿甲|换装|装备|gear)[!！。.～~]*$/i;

/**
 * 0ms local shortcut command router inspired by mc-geminicat-companion.
 * Handles crisp high-frequency operational commands instantly without spending an LLM turn;
 * leaves conversational or complex requests to Gemini ACP.
 */
export function isStopFastCommand(rawMessage: string): boolean {
  const msg = rawMessage.trim();
  return Boolean(msg && msg.length <= 24 && STOP_RE.test(msg));
}

export async function tryHandleFastCommand(
  backend: IBotBackend,
  sender: string,
  rawMessage: string,
  options: { whisper?: boolean } = {}
): Promise<FastCommandResult> {
  const msg = rawMessage.trim();
  if (!msg || msg.length > 24) {
    return { handled: false };
  }

  const replyToSender = async (text: string): Promise<void> => {
    if (options.whisper) {
      await backend.executeTool('mc_whisper', { username: sender, message: text }).catch(() => undefined);
    } else {
      await backend.sendChat(text).catch(() => undefined);
    }
  };

  if (STOP_RE.test(msg)) {
    await backend.stopAll();
    const reply = '好的，停下来原地待命啦！';
    await replyToSender(reply);
    return { handled: true, command: 'stop', reply };
  }

  if (FOLLOW_RE.test(msg)) {
    const res = await backend.executeTool('mc_set_mode', {
      mode: 'follow',
      enabled: true,
      targetPlayer: sender,
    });
    const reply = res.ok ? `来啦！马上跟紧 ${sender}～` : `开启跟随失败：${res.message}`;
    await replyToSender(reply);
    return { handled: true, command: 'follow', reply };
  }

  if (GUARD_RE.test(msg)) {
    const res = await backend.executeTool('mc_set_mode', {
      mode: 'guard',
      enabled: true,
      guardRadius: 12,
    });
    const reply = res.ok ? '进入守卫模式，这片交给我看护！' : `守卫模式启动失败：${res.message}`;
    await replyToSender(reply);
    return { handled: true, command: 'guard', reply };
  }

  if (STATUS_RE.test(msg)) {
    const snap = backend.getSnapshot();
    const topItems =
      snap.inventory.length === 0
        ? '背包空'
        : snap.inventory
            .slice(0, 6)
            .map((i) => `${i.name}x${i.count}`)
            .join(', ');
    const planText = snap.activePlan ? ` | 计划:${snap.activePlan.goal}` : '';
    const reply = `HP:${snap.health}/20 饱食:${snap.food}/20 坐标:(${Math.round(snap.position.x)},${Math.round(snap.position.y)},${Math.round(snap.position.z)}) | ${topItems}${planText}`;
    await replyToSender(reply);
    return { handled: true, command: 'status', reply };
  }

  if (STORE_RE.test(msg)) {
    const res = await backend.executeTool('mc_store_shared', { radius: 24 });
    const reply = res.ok ? `整理完毕：${res.message.slice(0, 140)}` : `暂时存不了：${res.message.slice(0, 140)}`;
    await replyToSender(reply);
    return { handled: true, command: 'store', reply };
  }

  if (SLEEP_RE.test(msg)) {
    const res = await backend.executeTool('mc_sleep', {});
    const reply = res.ok ? '找到床啦，晚安～' : `睡不着：${res.message.slice(0, 120)}`;
    await replyToSender(reply);
    return { handled: true, command: 'sleep', reply };
  }

  if (GEAR_RE.test(msg)) {
    const res = await backend.executeTool('mc_equip_best_gear', {});
    const reply = res.ok ? `换好最强装备啦：${res.message}` : `换装失败：${res.message}`;
    await replyToSender(reply);
    return { handled: true, command: 'gear', reply };
  }

  return { handled: false };
}
