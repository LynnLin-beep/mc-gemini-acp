import type { Bot } from 'mineflayer';
import type { Entity } from 'prismarine-entity';
import { matchesPlayerName } from './geyser-compat.js';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface BodyLanguageOptions {
  isEnabled: () => boolean;
  isBusy: () => boolean;
  owners?: string[];
  geyserPrefix?: string;
}

export interface BodyLanguageHandle {
  stop: () => void;
  triggerNod: () => Promise<boolean>;
  triggerCelebrate: () => Promise<boolean>;
  triggerSneakGreet: () => Promise<boolean>;
}

/**
 * 0ms local body language controller inspired by mc-geminicat-companion:
 * idle eye tracking, random glance, crouch-greeting mirroring, nod & celebrate jump.
 * Strictly guarded by isStrictlyIdle() so it never fights pathfinding, digging, or combat.
 */
export function attachBodyLanguage(bot: Bot, opts: BodyLanguageOptions): BodyLanguageHandle {
  let stopped = false;
  let performing = false;
  let controlsDirty = false;
  let lastCrouchReplyAt = 0;
  let lastPlayerCrouching = false;
  let crouchTimestamps: number[] = [];
  let nextGlanceAt = Date.now() + 6000;

  const isStrictlyIdle = (): boolean => {
    if (stopped || !opts.isEnabled()) return false;
    if (!bot?.entity?.position) return false;
    if ((bot.health ?? 0) <= 0) return false;
    if (bot.isSleeping) return false;
    if (bot.targetDigBlock) return false;
    if ((bot as unknown as { pvp?: { target?: unknown } }).pvp?.target) return false;
    if ((bot as unknown as { pathfinder?: { isMoving?: () => boolean } }).pathfinder?.isMoving?.()) {
      return false;
    }
    if (opts.isBusy()) return false;
    return true;
  };

  const resetControls = (): void => {
    if (!controlsDirty) return;
    controlsDirty = false;
    try {
      bot.setControlState('sneak', false);
      bot.setControlState('jump', false);
    } catch {
      // ignore if disconnected
    }
  };

  const findNearestFriendlyPlayer = (maxDist = 12): Entity | null => {
    if (!bot.entity?.position) return null;
    const owners = opts.owners ?? [];
    let best: Entity | null = null;
    let bestDist = maxDist;

    for (const entity of Object.values(bot.entities ?? {})) {
      if (!entity || entity === bot.entity || entity.type !== 'player' || !entity.position) continue;
      if (owners.length > 0 && entity.username) {
        const isOwner = owners.some((o) =>
          matchesPlayerName(entity.username!, o, opts.geyserPrefix ?? '.')
        );
        if (!isOwner) continue;
      }
      const d = bot.entity.position.distanceTo(entity.position);
      if (d < bestDist) {
        bestDist = d;
        best = entity;
      }
    }
    return best;
  };

  const runGesture = async (fn: (canContinue: () => boolean) => Promise<void>): Promise<boolean> => {
    if (performing || !isStrictlyIdle()) return false;
    performing = true;
    try {
      await fn(() => !stopped && isStrictlyIdle());
      return true;
    } catch {
      return false;
    } finally {
      performing = false;
      resetControls();
    }
  };

  const triggerSneakGreet = (): Promise<boolean> =>
    runGesture(async (canContinue) => {
      const target = findNearestFriendlyPlayer(12);
      if (target?.position && canContinue()) {
        await bot.lookAt(target.position.offset(0, 1.62, 0), true).catch(() => undefined);
      }
      for (let i = 0; i < 2; i++) {
        if (!canContinue()) break;
        controlsDirty = true;
        bot.setControlState('sneak', true);
        await sleep(160);
        bot.setControlState('sneak', false);
        if (i === 0) await sleep(130);
      }
    });

  const triggerNod = (): Promise<boolean> =>
    runGesture(async (canContinue) => {
      const baseYaw = bot.entity.yaw ?? 0;
      const basePitch = Math.max(-0.5, Math.min(0.5, bot.entity.pitch ?? 0));
      for (const dp of [-0.24, 0.14, -0.2, 0]) {
        if (!canContinue()) break;
        await bot.look(baseYaw, basePitch + dp, true).catch(() => undefined);
        await sleep(95);
      }
    });

  const triggerCelebrate = (): Promise<boolean> =>
    runGesture(async (canContinue) => {
      for (let i = 0; i < 2; i++) {
        if (!canContinue()) break;
        controlsDirty = true;
        bot.setControlState('jump', true);
        await sleep(170);
        bot.setControlState('jump', false);
        if (i === 0) await sleep(380);
      }
    });

  // Detect player double-crouch greeting nearby and mirror it!
  const onEntityUpdate = (entity: Entity) => {
    if (stopped || !isStrictlyIdle() || entity.type !== 'player' || entity === bot.entity) return;
    if (!entity.position || !bot.entity?.position) return;
    if (bot.entity.position.distanceTo(entity.position) > 12) return;

    const meta0 = Number((entity.metadata as Array<unknown> | undefined)?.[0] ?? 0);
    const isCrouching = Number.isFinite(meta0) && (meta0 & 0x02) !== 0;

    if (isCrouching && !lastPlayerCrouching) {
      const now = Date.now();
      crouchTimestamps = crouchTimestamps.filter((t) => now - t <= 2500);
      crouchTimestamps.push(now);
      if (crouchTimestamps.length >= 2 && now - lastCrouchReplyAt > 15_000) {
        crouchTimestamps = [];
        lastCrouchReplyAt = now;
        void triggerSneakGreet();
      }
    }
    lastPlayerCrouching = isCrouching;
  };

  bot.on('entityUpdate', onEntityUpdate);

  const idleTimer = setInterval(() => {
    if (stopped || performing || !isStrictlyIdle()) return;
    const now = Date.now();
    const nearbyPlayer = findNearestFriendlyPlayer(9);
    if (nearbyPlayer?.position) {
      void bot.lookAt(nearbyPlayer.position.offset(0, 1.62, 0), false).catch(() => undefined);
      return;
    }
    if (now >= nextGlanceAt) {
      nextGlanceAt = now + 5000 + Math.random() * 6000;
      const yaw = (bot.entity.yaw ?? 0) + (Math.random() - 0.5) * 1.1;
      const pitch = (Math.random() - 0.5) * 0.35;
      void bot.look(yaw, pitch, false).catch(() => undefined);
    }
  }, 1500);

  return {
    stop: () => {
      stopped = true;
      clearInterval(idleTimer);
      bot.off('entityUpdate', onEntityUpdate);
      resetControls();
    },
    triggerNod,
    triggerCelebrate,
    triggerSneakGreet,
  };
}
