import type { Bot } from 'mineflayer';

const TEMPLATES: Record<string, string[]> = {
  thunder_start: [
    '打雷啦！离高处和树下远一点，或者找床睡一觉躲雷暴吧～',
    '哇开始打雷了，外面好吓人，注意防雷和苦力怕哦！',
  ],
  rain_start: [
    '下雨啦～雨天钓鱼爆率更高，不过视野变暗了注意脚下哦！',
    '淅淅沥沥下雨了，听着雨声一起生存还挺舒服的～',
  ],
  sunset: [
    '太阳快落山啦，外面马上刷怪咯，记得插火把或准备睡觉！',
    '黄昏到咯，咱们趁彻底天黑前收一下尾吧～',
  ],
  dawn: [
    '天亮啦！新的一天元气满满，今天去挖矿还是扩建基地呀？',
    '太阳升起来咯，平安度过一晚～',
  ],
};

export interface EventChatterOptions {
  isEnabled: () => boolean;
  getScale: () => number;
  say: (message: string) => void;
}

export interface EventChatterHandle {
  stop: () => void;
}

/**
 * 0ms local event chatter inspired by mc-geminicat-companion:
 * reacts to rain, thunder, sunset, and dawn with per-event cooldowns,
 * probability gating, and a 45s global anti-spam throttle (zero LLM cost).
 */
export function attachEventChatter(bot: Bot, opts: EventChatterOptions): EventChatterHandle {
  let stopped = false;
  let lastGlobalAt = 0;
  const lastEventAt = new Map<string, number>();

  let weatherInit = false;
  let prevRain = Boolean(bot.isRaining);
  let prevThunder = ((bot as unknown as { thunderState?: number }).thunderState ?? 0) > 0;

  let timeInit = false;
  let prevTod: number | null = null;
  let lastSunsetDay = -1;
  let lastDawnDay = -1;

  const trySay = (key: string, probability: number, cooldownMs: number): void => {
    if (stopped || !opts.isEnabled() || !bot.entity) return;
    const now = Date.now();
    if (now - lastGlobalAt < 45_000) return;
    if (now - (lastEventAt.get(key) ?? 0) < cooldownMs) return;

    const effProb = Math.max(0, Math.min(1, probability * opts.getScale()));
    lastEventAt.set(key, now);
    if (effProb <= 0 || Math.random() > effProb) return;

    const list = TEMPLATES[key];
    if (!list?.length) return;
    const line = list[Math.floor(Math.random() * list.length)];
    lastGlobalAt = now;
    try {
      opts.say(line);
    } catch {
      // ignore
    }
  };

  const onWeather = () => {
    if (stopped) return;
    const rain = Boolean(bot.isRaining);
    const thunder = Boolean(rain && ((bot as unknown as { thunderState?: number }).thunderState ?? 0) > 0);
    if (!weatherInit) {
      weatherInit = true;
      prevRain = rain;
      prevThunder = thunder;
      return;
    }
    if (thunder && !prevThunder) {
      trySay('thunder_start', 0.4, 180_000);
    } else if (rain && !prevRain && !thunder) {
      trySay('rain_start', 0.3, 180_000);
    }
    prevRain = rain;
    prevThunder = thunder;
  };

  const onTime = () => {
    if (stopped) return;
    const tod = bot.time?.timeOfDay;
    const day = Number.isFinite(bot.time?.day) ? bot.time.day : 0;
    if (typeof tod !== 'number' || !Number.isFinite(tod)) return;
    if (!timeInit) {
      timeInit = true;
      prevTod = tod;
      return;
    }
    if (tod >= 11800 && tod <= 12550 && (prevTod === null || prevTod < 11800) && lastSunsetDay !== day) {
      lastSunsetDay = day;
      trySay('sunset', 0.3, 300_000);
    }
    if (tod >= 0 && tod <= 600 && prevTod !== null && prevTod > 22000 && lastDawnDay !== day) {
      lastDawnDay = day;
      trySay('dawn', 0.25, 300_000);
    }
    prevTod = tod;
  };

  bot.on('rain', onWeather);
  bot.on('time', onTime);

  return {
    stop: () => {
      stopped = true;
      bot.off('rain', onWeather);
      bot.off('time', onTime);
    },
  };
}
