// What he keeps on him. The rest goes into the boxes each time he comes home (Production.putAway), so that a death out
// there costs his player a kit and not a month of finds. What his player protects (ee protect) stays on him whatever it is.
import { FLAG_BLUEPRINT, HOTBAR_SLOTS, type Inventory, type ItemTable } from "../../shared/sim/items.ts";
import { W_BOW, W_GUN } from "../../shared/sim/weapon.ts";
import type { EntityRecord } from "../records.ts";
import type { ServerWorld } from "../world.ts";
import { safeFood } from "./senses.ts";

/** Servings of food, vessels of water and empty soul balls that stay on him, and rounds of each kind his weapons take. */
export const MEALS_KEPT = 10, VESSELS_KEPT = 2, BALLS_KEPT = 1, ROUNDS_KEPT = 200;

export interface Spare { slot: number; item: number; count: number }

/**
 * What of his pack is not of his kit, slot by slot. The hotbar is his player's to lay out: of it only balls are spare,
 * since an animal in a ball is safe in the vault and is lost with him. With `only`, nothing but those items is spare: so
 * it is for one whose player does not let him at the pack.
 */
export function spares(world: ServerWorld, table: ItemTable, me: EntityRecord, inv: Inventory, keep: readonly string[], only?: ReadonlySet<number>): Spare[] {
  const { reg } = world, out: Spare[] = [];
  const bar = inv.hotbar < 0 ? [] : Array.from({ length: HOTBAR_SLOTS }, (_, i) => inv.hotbar + i);
  const real = (s: number) => inv.item[s] !== 0 && !(inv.flags[s]! & FLAG_BLUEPRINT);
  const def = (s: number) => {
    const d = reg.defs[inv.item[s]!];
    return d?.type === "item" ? d : undefined;
  };
  const shoots = (s: number) => {
    const kind = reg.weapon[inv.item[s]!]?.kind;
    return kind === W_GUN || kind === W_BOW;
  };
  const pack = Array.from({ length: inv.bag }, (_, s) => s).filter(s => inv.item[s] !== 0 && (!only || only.has(inv.item[s]!) && !inv.flags[s]));
  const held = (s: number) => keep.includes(reg.ids[inv.item[s]!]!);

  // The balls first, wherever they are.
  let balls = 0;
  for (const s of [...bar, ...pack]) {
    if (!real(s) || held(s) || only) continue;
    if (reg.ballEmpty[inv.item[s]!]) out.push({ slot: s, item: inv.item[s]!, count: inv.count[s]! });
    else if (reg.ballFull[inv.item[s]!] && ++balls > BALLS_KEPT) out.push({ slot: s, item: inv.item[s]!, count: inv.count[s]! });
  }
  const bags = pack.filter(s => !held(s) && (!real(s) || only || !reg.ballEmpty[inv.item[s]!] && !reg.ballFull[inv.item[s]!]));

  // Of each sort of tool the best he carries, broken or not: the one he has is mended. And one thing that shoots.
  const kept = new Set<number>();
  const worth = (s: number) => Number(inv.dur[s]! > 0) * 1000 + (def(s)?.tool?.power ?? 0) * 100 + inv.quality[s]!;
  const works = new Set(bags.flatMap(s => def(s)?.tool?.on ?? []));
  for (const on of works) {
    const all = [...bar, ...pack].filter(s => real(s) && def(s)?.tool?.on === on).sort((a, b) => worth(b) - worth(a));
    if (all[0] !== undefined) kept.add(all[0]);
  }
  const hammer = reg.index.get("core:template_hammer") ?? 0;
  if (hammer && !bar.some(s => inv.item[s] === hammer)) {
    const s = pack.find(s => inv.item[s] === hammer && real(s));
    if (s !== undefined) kept.add(s);
  }
  const feeds = (s: number) => (def(s)?.weapon?.ammo ?? []).map(id => reg.index.get(id) ?? 0).filter(Boolean);
  let guns = bar.filter(s => real(s) && shoots(s));
  if (!guns.length) {
    guns = pack.filter(s => real(s) && shoots(s) && inv.dur[s]! > 0)
      .sort((a, b) => Number(feeds(b).some(k => inv.total(k) > 0)) - Number(feeds(a).some(k => inv.total(k) > 0)) || reg.damage[inv.item[b]!]! - reg.damage[inv.item[a]!]!).slice(0, 1);
    for (const s of guns) kept.add(s);
    // With nothing that shoots, the best blade he has.
    const blade = (s: number) => real(s) && !!reg.weapon[inv.item[s]!] && !def(s)?.tool;
    const best = guns.length || bar.some(blade) ? undefined : pack.filter(blade).sort((a, b) => reg.damage[inv.item[b]!]! - reg.damage[inv.item[a]!]!)[0];
    if (best !== undefined) kept.add(best);
  }
  const rounds = new Map<number, number>(guns.flatMap(feeds).map(item => [item, ROUNDS_KEPT]));

  // Water and food: the fullest vessels, and what feeds him best. What lies on the hotbar counts.
  const vessel = (s: number) => real(s) && !!def(s)?.use?.holds;
  let vessels = VESSELS_KEPT - bar.filter(vessel).length;
  for (const s of bags.filter(vessel).sort((a, b) => inv.dur[b]! - inv.dur[a]!)) if (vessels-- > 0) kept.add(s);
  const food = (s: number) => {
    const d = def(s);
    return real(s) && !!d && safeFood(d);
  };
  let meals = MEALS_KEPT;
  for (const s of bar) if (food(s)) meals -= inv.count[s]!;
  const eats = new Map<number, number>();
  for (const s of bags.filter(food).sort((a, b) => (def(b)!.eat!.food ?? 0) - (def(a)!.eat!.food ?? 0))) {
    if (meals <= 0) break;
    const n = Math.min(meals, inv.count[s]!);
    eats.set(s, n);
    meals -= n;
  }

  for (const s of bags) {
    const item = inv.item[s]!, count = inv.count[s]!;
    if (only) {
      out.push({ slot: s, item, count });
      continue;
    }
    if (kept.has(s)) continue;
    let stays = 0;
    if (real(s)) {
      // Armor for a place he wears nothing on is his to put on, as after a death.
      if (def(s)?.wear && inv.hotbar >= 0 && table.wearSlot[item]! < 5 && !inv.item[inv.hotbar + HOTBAR_SLOTS + table.wearSlot[item]!]) continue;
      stays = eats.get(s) ?? Math.min(count, rounds.get(item) ?? 0);
      if (rounds.has(item)) rounds.set(item, rounds.get(item)! - stays);
    }
    if (count > stays) out.push({ slot: s, item, count: count - stays });
  }
  return out;
}

/** Whether a box takes some of it. Whatever tells the stack apart from a plain one counts. */
export function roomFor(inv: Inventory, table: ItemTable, from: Inventory, slot: number): number {
  return inv.room(from.item[slot]!, from.quality[slot]!, table, from.flags[slot]!, from.editionOf(slot), from.dyeOf(slot));
}

/** An empty soul ball on him, in his pack or on the hotbar. */
export function emptyBall(world: ServerWorld, inv: Inventory): boolean {
  for (let s = 0; s < inv.cap; s++) if (inv.item[s] && world.reg.ballFull[inv.item[s]!] && !(inv.flags[s]! & FLAG_BLUEPRINT)) return true;
  return false;
}
