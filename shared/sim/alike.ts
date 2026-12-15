// ARK's alternative ingredients: a recipe that asks for chitin is made from keratin too, and one that asks for
// keratin from chitin (ItemDef.standsFor, Registry.alike). The recipe keeps naming one material. Whoever asks whether
// an inventory holds enough of an ingredient, or spends it, counts and spends the whole group through here, so the
// hands, a station, a repair and Sir. EE agree on what "4 chitin" means.

import type { Inventory } from "./items.ts";

/** What these read of a registry. */
export interface AlikeBook {
  readonly alike: readonly (Uint16Array | null)[];
  readonly standsFor: Uint16Array;
}

/** The one name a group is counted under: what the item stands for, or itself. Chitin for keratin. */
export function canon(reg: AlikeBook, item: number): number {
  for (let hop = 0; hop < 4 && reg.standsFor[item]; hop++) item = reg.standsFor[item]!;
  return item;
}

/** How many of `item` an inventory holds for a recipe: its own, and of what stands for it. Never a blueprint (Inventory.total). */
export function holds(reg: AlikeBook, inv: Inventory, item: number): number {
  let n = inv.total(item);
  const others = reg.alike[item];
  if (others) for (let i = 0; i < others.length; i++) n += inv.total(others[i]!);
  return n;
}

/** `item` and what stands for it, the item itself first: the order they are spent in. */
export function group(reg: AlikeBook, item: number): readonly number[] {
  const others = reg.alike[item];
  return others ? [item, ...others] : [item];
}

/**
 * How `n` of `item` come out of an inventory: the item itself first, then what stands for it, each a pair of item and
 * count in `out`. False when all of them together are too few, and then `out` is left empty.
 */
export function shares(reg: AlikeBook, inv: Inventory, item: number, n: number, out: number[]): boolean {
  out.length = 0;
  let left = n;
  const own = Math.min(left, inv.total(item));
  if (own > 0) out.push(item, own);
  left -= own;
  const others = reg.alike[item];
  for (let i = 0; others && i < others.length && left > 0; i++) {
    const k = others[i]!, take = Math.min(left, inv.total(k));
    if (take > 0) out.push(k, take);
    left -= take;
  }
  if (left > 0) out.length = 0;
  return left <= 0;
}
