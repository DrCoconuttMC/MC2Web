// Stack, inventory, crafting and smelting helpers (pure functions over plain arrays).

import { ITEMS, BLOCK_BY_ID, RECIPES, SMELTING, FUEL, getItemDef, getMaxStack } from './constants.js';

export function makeStack(id, count = 1, extra = null) {
  const def = getItemDef(id);
  if (!def) return null;
  const max = getMaxStack(id);
  const n = Math.min(count, max);
  const stack = { id, count: n };
  if (def.tool) stack.dur = def.tool.durability;
  if (extra && typeof extra === 'object') Object.assign(stack, extra);
  return stack;
}

export function cloneStack(s) {
  return s ? { ...s } : null;
}

export function durabilityMax(stack) {
  const def = stack ? ITEMS[stack.id] : null;
  return def && def.tool ? def.tool.durability : 0;
}

/**
 * Add items to an inventory array. Returns the leftover count (0 if everything fit).
 * Stack metadata such as tool durability is preserved.
 */
export function addItem(inv, idOrStack, count = null, preferredSlot = -1) {
  const stack = typeof idOrStack === 'object' ? { ...idOrStack } : makeStack(idOrStack, count ?? 1);
  if (!stack || stack.count <= 0) return 0;
  const max = getMaxStack(stack.id);
  const from = typeof idOrStack === 'object' ? null : count;

  // 1. Merge into existing stacks (prefer hotbar first, then storage)
  if (max > 1) {
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < inv.length; i++) {
        if (pass === 0 && i > 8) continue;
        if (pass === 1 && i <= 8) continue;
        const s = inv[i];
        if (!s || s.id !== stack.id || s.count >= max) continue;
        const room = max - s.count;
        const take = Math.min(room, stack.count);
        s.count += take;
        stack.count -= take;
        if (stack.count <= 0) return 0;
      }
    }
  }

  // 2. Put into an empty preferred slot first
  const trySlots = [];
  if (preferredSlot >= 0 && preferredSlot < inv.length) trySlots.push(preferredSlot);
  for (let i = 0; i < inv.length; i++) if (i !== preferredSlot) trySlots.push(i);
  for (const i of trySlots) {
    if (inv[i]) continue;
    const put = Math.min(max, stack.count);
    inv[i] = { ...stack, count: put };
    stack.count -= put;
    if (stack.count <= 0) return 0;
  }
  if (from !== null && stack.count > 0) {
    // Callers using addItem(inv, id, count) rely on remainder as return value.
    return stack.count;
  }
  return stack.count;
}

export function canFitItem(inv, id, count = 1) {
  const test = inv.map((s) => (s ? { ...s } : null));
  return addItem(test, id, count) === 0;
}

export function countItem(inv, id) {
  let n = 0;
  for (const s of inv) if (s && s.id === id) n += s.count;
  return n;
}

/** Remove up to `count` items with `id`. Returns how many were actually removed. */
export function removeItem(inv, id, count = 1) {
  let left = count;
  // Prefer taking from storage before the hotbar so held tools stay usable.
  for (let pass = 0; pass < 2 && left > 0; pass++) {
    for (let i = 0; i < inv.length && left > 0; i++) {
      if (pass === 0 && i <= 8) continue;
      if (pass === 1 && i > 8) continue;
      const s = inv[i];
      if (!s || s.id !== id) continue;
      const take = Math.min(s.count, left);
      s.count -= take;
      left -= take;
      if (s.count <= 0) inv[i] = null;
    }
  }
  return count - left;
}

export function consumeOne(inv, slot) {
  const s = inv[slot];
  if (!s) return false;
  s.count--;
  if (s.count <= 0) inv[slot] = null;
  return true;
}

export function recipeStationOk(recipe, hasTable) {
  return recipe.station !== 'table' || !!hasTable;
}

export function canCraft(inv, recipe, hasTable) {
  if (!recipeStationOk(recipe, hasTable)) return false;
  for (const ing of recipe.ingredients) {
    if (countItem(inv, ing.id) < ing.count) return false;
  }
  const test = inv.map((s) => (s ? { ...s } : null));
  for (const ing of recipe.ingredients) removeItem(test, ing.id, ing.count);
  return addItem(test, recipe.result.id, recipe.result.count) === 0;
}

/**
 * Craft a recipe. Returns an array of leftover stack(s) if the inventory was
 * almost full, or an empty array on success (or null if ingredients missing).
 */
export function craft(inv, recipe, hasTable) {
  if (!recipeStationOk(recipe, hasTable)) return null;
  for (const ing of recipe.ingredients) {
    if (countItem(inv, ing.id) < ing.count) return null;
  }
  const backup = inv.map((s) => (s ? { ...s } : null));
  for (const ing of recipe.ingredients) {
    const removed = removeItem(inv, ing.id, ing.count);
    if (removed !== ing.count) {
      restoreInventory(inv, backup);
      return null;
    }
  }
  let remaining = addItem(inv, recipe.result.id, recipe.result.count);
  const leftover = [];
  if (remaining > 0) {
    const max = getMaxStack(recipe.result.id);
    while (remaining > 0) {
      const n = Math.min(max, remaining);
      leftover.push(makeStack(recipe.result.id, n));
      remaining -= n;
    }
  }
  return leftover;
}

export function restoreInventory(inv, backup) {
  for (let i = 0; i < inv.length; i++) inv[i] = backup[i] ? { ...backup[i] } : null;
}

export function recipesFor(inv, hasTable = true) {
  return RECIPES.map((r) => ({ recipe: r, can: canCraft(inv, r, hasTable) }));
}

export function smeltResult(id) {
  return SMELTING[id] ?? null;
}

export function fuelTime(id) {
  return FUEL[id] ?? 0;
}

export function isFood(id) {
  const d = getItemDef(id);
  return !!(d && d.food);
}

export function isBlockItem(id) {
  return id > 0 && id < 256 && !!BLOCK_BY_ID[id];
}

export function emptyInventory(size = 36) {
  return new Array(size).fill(null);
}
