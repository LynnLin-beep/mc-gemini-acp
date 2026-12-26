import minecraftData from 'minecraft-data';

export interface NormalizedRecipe {
  result: { id: number; count: number; metadata: number | null };
  requiresTable: boolean;
  delta: Array<{ id: number; count: number }>;
  raw?: unknown;
}

export interface CraftPlanStep {
  itemId: number;
  itemName: string;
  batches: number;
  outputCount: number;
  requiresTable: boolean;
  recipe: NormalizedRecipe;
}

export interface RecursiveCraftPlan {
  ok: boolean;
  steps: CraftPlanStep[];
  withdrawFromChests: Array<{ itemId: number; itemName: string; count: number }>;
  needsCraftingTable: boolean;
  needsPlaceTable: boolean;
  missingItemName?: string;
}

interface PlanFlags {
  hasTable: boolean;
  needsTable: boolean;
  needsPlaceTable: boolean;
}

function normalizeMcDataRecipes(mcData: ReturnType<typeof minecraftData>, itemId: number): NormalizedRecipe[] {
  const rawList = (
    mcData.recipes as unknown as Record<number, Array<Record<string, unknown>>> | undefined
  )?.[itemId];
  if (!Array.isArray(rawList)) return [];

  return rawList.map((raw) => {
    const deltaMap = new Map<number, number>();
    let slotsUsed = 0;
    let requiresTable = false;

    const inShape = raw.inShape as Array<Array<number | { id: number } | null>> | undefined;
    if (Array.isArray(inShape)) {
      if (inShape.length > 2) requiresTable = true;
      for (const row of inShape) {
        if (row.length > 2) requiresTable = true;
        for (const cell of row) {
          const id = typeof cell === 'object' && cell !== null ? cell.id : cell;
          if (typeof id === 'number' && id !== -1) {
            slotsUsed += 1;
            deltaMap.set(id, (deltaMap.get(id) ?? 0) - 1);
          }
        }
      }
    }

    const ingredients = raw.ingredients as Array<number | { id: number }> | undefined;
    if (Array.isArray(ingredients)) {
      slotsUsed += ingredients.length;
      for (const ing of ingredients) {
        const id = typeof ing === 'object' && ing !== null ? ing.id : ing;
        if (typeof id === 'number' && id !== -1) {
          deltaMap.set(id, (deltaMap.get(id) ?? 0) - 1);
        }
      }
    }

    if (slotsUsed > 4) requiresTable = true;

    const res = raw.result as { id?: number; count?: number; metadata?: number | null } | undefined;
    const resultId = res?.id ?? itemId;
    const resultCount = Math.max(1, res?.count ?? 1);
    deltaMap.set(resultId, (deltaMap.get(resultId) ?? 0) + resultCount);

    return {
      result: { id: resultId, count: resultCount, metadata: res?.metadata ?? null },
      requiresTable,
      delta: Array.from(deltaMap.entries()).map(([id, count]) => ({ id, count })),
      raw,
    };
  });
}

function scoreRecipe(
  recipe: NormalizedRecipe,
  simBot: Map<number, number>,
  simChest: Map<number, number>,
  hasTable: boolean
): number {
  let score = 0;
  if (recipe.requiresTable && !hasTable) score -= 5;
  for (const d of recipe.delta) {
    if (d.count >= 0) continue;
    const need = -d.count;
    const inBot = simBot.get(d.id) ?? 0;
    const inChest = simChest.get(d.id) ?? 0;
    score += Math.min(need, inBot) * 4 + Math.min(need, inChest) * 2;
    if (inBot + inChest === 0) score -= 1;
  }
  return score;
}

/**
 * Pure, testable bottom-up recursive recipe planner (depth <= 4).
 * Inspired by mc-geminicat-companion's recursiveCraft.js:
 * expands logs -> planks -> crafting_table -> sticks -> tools in a single call,
 * reusing inventory items and optionally borrowing missing ingredients from shared chests.
 */
export function buildRecursiveCraftPlan(params: {
  mcVersion: string;
  targetItemName: string;
  count: number;
  inventoryCounts: Record<string, number>;
  sharedChestCounts?: Record<string, number>;
  hasNearbyTable: boolean;
  maxDepth?: number;
}): RecursiveCraftPlan {
  const mcData = minecraftData(params.mcVersion);
  const normalizedTarget = params.targetItemName.trim().toLowerCase().replace(/^minecraft:/, '');
  const targetDef = mcData.itemsByName[normalizedTarget];

  if (!targetDef) {
    return {
      ok: false,
      steps: [],
      withdrawFromChests: [],
      needsCraftingTable: false,
      needsPlaceTable: false,
      missingItemName: normalizedTarget,
    };
  }

  const simBot = new Map<number, number>();
  for (const [name, qty] of Object.entries(params.inventoryCounts)) {
    const def = mcData.itemsByName[name.replace(/^minecraft:/, '')];
    if (def && qty > 0) simBot.set(def.id, (simBot.get(def.id) ?? 0) + qty);
  }

  const simChest = new Map<number, number>();
  for (const [name, qty] of Object.entries(params.sharedChestCounts ?? {})) {
    const def = mcData.itemsByName[name.replace(/^minecraft:/, '')];
    if (def && qty > 0) simChest.set(def.id, (simChest.get(def.id) ?? 0) + qty);
  }

  const tableItemId = mcData.itemsByName.crafting_table?.id;
  const hasTableInInv = Boolean(tableItemId && (simBot.get(tableItemId) ?? 0) > 0);
  const flags: PlanFlags = {
    hasTable: params.hasNearbyTable || hasTableInInv,
    needsTable: false,
    needsPlaceTable: !params.hasNearbyTable && hasTableInInv,
  };

  const withdrawNeeds = new Map<number, number>();
  const maxDepth = Math.min(5, Math.max(1, params.maxDepth ?? 4));

  function resolve(
    itemId: number,
    qty: number,
    depth: number,
    curBot: Map<number, number>,
    curChest: Map<number, number>,
    curWithdraw: Map<number, number>,
    curFlags: PlanFlags,
    visited: Set<number>
  ): {
    ok: boolean;
    steps: CraftPlanStep[];
    bot: Map<number, number>;
    chest: Map<number, number>;
    withdraw: Map<number, number>;
    flags: PlanFlags;
    missingId?: number;
  } {
    if (qty <= 0) {
      return { ok: true, steps: [], bot: curBot, chest: curChest, withdraw: curWithdraw, flags: curFlags };
    }

    let need = qty;
    if (depth > 0) {
      const haveBot = curBot.get(itemId) ?? 0;
      if (haveBot >= need) {
        curBot.set(itemId, haveBot - need);
        return { ok: true, steps: [], bot: curBot, chest: curChest, withdraw: curWithdraw, flags: curFlags };
      }
      if (haveBot > 0) {
        curBot.set(itemId, 0);
        need -= haveBot;
      }

      const haveChest = curChest.get(itemId) ?? 0;
      if (haveChest > 0) {
        const take = Math.min(haveChest, need);
        curChest.set(itemId, haveChest - take);
        curWithdraw.set(itemId, (curWithdraw.get(itemId) ?? 0) + take);
        need -= take;
        if (need <= 0) {
          return { ok: true, steps: [], bot: curBot, chest: curChest, withdraw: curWithdraw, flags: curFlags };
        }
      }
    }

    if (depth >= maxDepth || visited.has(itemId)) {
      return {
        ok: false,
        steps: [],
        bot: curBot,
        chest: curChest,
        withdraw: curWithdraw,
        flags: curFlags,
        missingId: itemId,
      };
    }

    const recipes = normalizeMcDataRecipes(mcData, itemId);
    if (recipes.length === 0) {
      return {
        ok: false,
        steps: [],
        bot: curBot,
        chest: curChest,
        withdraw: curWithdraw,
        flags: curFlags,
        missingId: itemId,
      };
    }

    const ranked = [...recipes].sort(
      (a, b) => scoreRecipe(b, curBot, curChest, curFlags.hasTable) - scoreRecipe(a, curBot, curChest, curFlags.hasTable)
    );

    const nextVisited = new Set(visited);
    nextVisited.add(itemId);
    let lastMissingId = itemId;

    for (const recipe of ranked.slice(0, 12)) {
      const outCount = Math.max(1, recipe.result.count);
      const batches = Math.ceil(need / outCount);

      let branchBot = new Map(curBot);
      let branchChest = new Map(curChest);
      let branchWithdraw = new Map(curWithdraw);
      let branchFlags: PlanFlags = { ...curFlags };
      const branchSteps: CraftPlanStep[] = [];
      let branchOk = true;

      if (recipe.requiresTable) {
        branchFlags.needsTable = true;
        if (!branchFlags.hasTable) {
          if (!tableItemId) {
            branchOk = false;
          } else {
            const tableRes = resolve(
              tableItemId,
              1,
              depth + 1,
              branchBot,
              branchChest,
              branchWithdraw,
              branchFlags,
              nextVisited
            );
            if (!tableRes.ok) {
              branchOk = false;
              lastMissingId = tableRes.missingId ?? tableItemId;
            } else {
              branchSteps.push(...tableRes.steps);
              branchBot = tableRes.bot;
              branchChest = tableRes.chest;
              branchWithdraw = tableRes.withdraw;
              branchFlags = { ...tableRes.flags, hasTable: true, needsPlaceTable: true, needsTable: true };
            }
          }
        }
      }

      if (branchOk) {
        for (const d of recipe.delta) {
          if (d.count >= 0) continue;
          const ingQty = -d.count * batches;
          const sub = resolve(
            d.id,
            ingQty,
            depth + 1,
            branchBot,
            branchChest,
            branchWithdraw,
            branchFlags,
            nextVisited
          );
          if (!sub.ok) {
            branchOk = false;
            lastMissingId = sub.missingId ?? d.id;
            break;
          }
          branchSteps.push(...sub.steps);
          branchBot = sub.bot;
          branchChest = sub.chest;
          branchWithdraw = sub.withdraw;
          branchFlags = sub.flags;
        }
      }

      if (!branchOk) continue;

      const produced = batches * outCount;
      const surplus = produced - need;
      if (surplus > 0) {
        branchBot.set(itemId, (branchBot.get(itemId) ?? 0) + surplus);
      }

      branchSteps.push({
        itemId,
        itemName: mcData.items[itemId]?.name ?? String(itemId),
        batches,
        outputCount: produced,
        requiresTable: recipe.requiresTable,
        recipe,
      });

      return {
        ok: true,
        steps: branchSteps,
        bot: branchBot,
        chest: branchChest,
        withdraw: branchWithdraw,
        flags: branchFlags,
      };
    }

    return {
      ok: false,
      steps: [],
      bot: curBot,
      chest: curChest,
      withdraw: curWithdraw,
      flags: curFlags,
      missingId: lastMissingId,
    };
  }

  const finalRes = resolve(
    targetDef.id,
    Math.max(1, params.count),
    0,
    simBot,
    simChest,
    withdrawNeeds,
    flags,
    new Set()
  );

  if (!finalRes.ok) {
    return {
      ok: false,
      steps: [],
      withdrawFromChests: [],
      needsCraftingTable: false,
      needsPlaceTable: false,
      missingItemName:
        finalRes.missingId !== undefined
          ? mcData.items[finalRes.missingId]?.name ?? String(finalRes.missingId)
          : normalizedTarget,
    };
  }

  return {
    ok: true,
    steps: finalRes.steps,
    withdrawFromChests: Array.from(finalRes.withdraw.entries()).map(([itemId, count]) => ({
      itemId,
      itemName: mcData.items[itemId]?.name ?? String(itemId),
      count,
    })),
    needsCraftingTable: finalRes.flags.needsTable,
    needsPlaceTable: finalRes.flags.needsPlaceTable,
  };
}
