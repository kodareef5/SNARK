// The order a column lists its stacks in, and the small bars at the foot of a tile: how long food keeps and how worn
// gear is. A sort only orders what is shown: every tile keeps its slot, so a drag, a key or the hotbar acts on the slot
// it always did (planning/workstreams/ark-parity.md, ark-91).

import type { ItemDef } from "../../../shared/content/defs.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import { CHARGED, QUALITY_MUL, type Inventory } from "../../../shared/sim/items.ts";
import { itemLabel } from "./item-words.ts";
import { K_BAR, type UiFrame } from "./nodes.ts";
import { S_FOOD, S_HEALTH, S_OXYGEN } from "./style.ts";

/** ARK's sorts, and first the slots as they lie. A button steps through them. */
export const SORTS: readonly string[] = ["Slot", "Name", "Type", "Weight", "Spoil", "Quality"];
export const SORT_SLOT = 0,
  SORT_NAME = 1,
  SORT_TYPE = 2,
  SORT_WEIGHT = 3,
  SORT_SPOIL = 4,
  SORT_QUALITY = 5;

/** Item classes in the order the Type sort lists them; a class not named comes after these, by name. */
const TYPE_ORDER: readonly string[] = ["weapon", "ammo", "attachment", "armor", "garment", "shield", "saddle", "consumable", "egg", "resource", "structure", "vehicle"];

function typeRank(reg: Registry, item: number): number {
  const at = TYPE_ORDER.indexOf((reg.defs[item] as ItemDef | null)?.class ?? "");
  return at < 0 ? TYPE_ORDER.length : at;
}

/**
 * `slots` of `inv` in the order sort `mode` gives, in place. Empty slots go last, and ties keep slot order. Weight puts the
 * heaviest stack first, Spoil the soonest to spoil, Quality the best.
 */
export function sortSlots(reg: Registry, inv: Inventory, slots: number[], mode: number): number[] {
  if (mode === SORT_SLOT) return slots;
  const name = (s: number): string => itemLabel(reg, inv.item[s]!).toLowerCase();
  const spoil = (s: number): number => (inv.spoilAt[s] === 0 || inv.spoilAt[s] === CHARGED ? Infinity : inv.spoilAt[s]!);
  return slots.sort((a, b) => {
    const ia = inv.item[a]!, ib = inv.item[b]!;
    if (!ia || !ib) return +!ia - +!ib || a - b;
    let d = 0;
    if (mode === SORT_TYPE) d = typeRank(reg, ia) - typeRank(reg, ib) || ((reg.defs[ia] as ItemDef | null)?.class ?? "").localeCompare((reg.defs[ib] as ItemDef | null)?.class ?? "");
    else if (mode === SORT_WEIGHT) d = reg.weight[ib]! * inv.count[b]! - reg.weight[ia]! * inv.count[a]!;
    else if (mode === SORT_SPOIL) d = spoil(a) === spoil(b) ? 0 : spoil(a) < spoil(b) ? -1 : 1;
    else if (mode === SORT_QUALITY) d = inv.quality[b]! - inv.quality[a]!;
    return d || name(a).localeCompare(name(b)) || a - b;
  });
}

/** What is left of the stack in `slot`, 0 to 1: of its top item's keeping time, else of its durability; -1 for no bar. */
export function barOf(reg: Registry, inv: Inventory, slot: number, now: number): { left: number; spoils: boolean } | null {
  const item = inv.item[slot]!, at = inv.spoilAt[slot]!;
  if (!item) return null;
  const keeps = reg.spoilTicks[item]! * (inv.keep || 1);
  if (at > 0 && keeps > 0) return { left: at === CHARGED ? 1 : Math.max(0, Math.min(1, (at - now) / keeps)), spoils: true };
  const uses = reg.uses[item]!;
  if (uses > 0 && reg.stack[item] === 1) return { left: Math.max(0, Math.min(1, inv.dur[slot]! / (uses * (QUALITY_MUL[inv.quality[slot]!] ?? 1)))), spoils: false };
  return null;
}

/** The bar of `slot` at the foot of its tile from `x` to `x + w`, its top at `y`: orange for food, pale for wear, red under a quarter. */
export function tileBar(f: UiFrame, key: number, x: number, y: number, w: number, reg: Registry, inv: Inventory, slot: number, now: number): void {
  const bar = barOf(reg, inv, slot, now);
  if (!bar) return;
  const n = f.add(key, K_BAR, x, y, w, 3 / (f.unit || 1), bar.left < 0.25 ? S_HEALTH : bar.spoils ? S_FOOD : S_OXYGEN);
  n.value = bar.left;
  n.label = bar.spoils ? "Freshness" : "Durability";
}
