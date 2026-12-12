// Plan for every possible drop before swinging. Harvest still rolls the yield and Items still owns every stack.

import type { ItemDef } from "../../shared/content/defs.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { JET_CAPACITY, JET_GREAVES, LADEN_PACE, MODE_WALK } from "../../shared/sim/character.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { FLAG_BLUEPRINT, stackOf, type Inventory, type ItemTable } from "../../shared/sim/items.ts";
import { SUIT_STEP_DEFAULT } from "../../shared/sim/suit-params.ts";
import { groundUnder } from "../../shared/world/collide.ts";
import type { Harvest } from "../harvest.ts";
import { clearWalk } from "../led.ts";
import type { EntityRecord } from "../records.ts";
import type { ServerWorld } from "../world.ts";
import type { Job } from "./jobs.ts";

/** Nothing in a hotbar or a blueprint slot is a load for the box. */
export function available(job: Job, item: number): number {
  const inv = job.rec.inv;
  if (!inv) return 0;
  let count = 0;
  for (let s = 0; s < inv.bag; s++) if (inv.item[s] === item && !(inv.flags[s]! & FLAG_BLUEPRINT)) count += inv.count[s]!;
  const spare = Math.min(count, Math.max(0, inv.total(item) - (job.reserve.get(item) ?? 0)));
  return item === job.keep[0] ? Math.min(job.remaining, spare) : spare;
}

/** Save only what still needs to move. A partial transfer already credited its accepted units. */
export function pending(job: Job): Map<number, number> {
  const cargo = new Map<number, number>();
  if (!job.options.bag) for (const item of job.keep) {
    const n = available(job, item);
    if (n > 0) cargo.set(item, n);
  }
  return cargo;
}

/** A tool can earn several rolls of the same resource, each rounded separately. */
export function nextYield(world: ServerWorld, harvest: Harvest, node: number, tool: number): Map<number, number> {
  const field = harvest.field, chunk = node >> 8, slot = node & 255;
  const def = world.reg.defs[field.standing(chunk, slot)], out = new Map<number, number>();
  if (def?.type !== "node") return out;
  const power = tool ? (world.reg.defs[tool] as ItemDef).tool!.power : 1;
  const blows = tool ? Math.min(field.store.chunks[chunk]!.hp[slot]!, Math.ceil(harvest.rules?.num("PlayerHarvestingDamageMultiplier") ?? 1)) : 1;
  const amount = harvest.rules?.num("HarvestAmountMultiplier") ?? 1;
  const each = harvest.lists?.multipliers("HarvestResourceItemAmountClassMultipliers");
  for (const y of def.yields) {
    if (y.tool && !tool) continue;
    const item = world.reg.index.get(y.item)!;
    const n = Math.round(blows * y.max * (y.flat ? 1 : power) * amount * (each?.get(item) ?? 1));
    if (n > 0) out.set(item, (out.get(item) ?? 0) + n);
  }
  return out;
}

/** A free slot can take only one kind of item. Count all matching partial stacks first. */
export function fits(inv: Inventory, table: ItemTable, load: Map<number, number>): boolean {
  let empty = 0, need = 0;
  for (let s = 0; s < inv.bag; s++) if (inv.item[s] === 0) empty++;
  for (const [item, count] of load) {
    const stack = stackOf(item, 0, table);
    if (!stack) return false;
    const partial = inv.room(item, 0, table) - empty * stack;
    need += Math.ceil(Math.max(0, count - partial) / stack);
    if (need > empty) return false;
  }
  return true;
}

export function kilograms(table: ItemTable, load: Map<number, number>): number {
  let kg = 0;
  for (const [item, count] of load) kg += count * table.weight[item]!;
  return kg;
}

/** A parked carrier keeps enough weight allowance to move away. */
export function carrierRoom(world: ServerWorld, rec: EntityRecord, item: number, kg: number): number {
  const limit = rec.carryWeight?.[1] ?? 0;
  const reduction = world.reg.combat[rec.kind]?.weight?.find((r) => r.item === world.reg.ids[item]);
  const per = world.reg.weight[item]! * (reduction?.mult ?? 1);
  return per > 0 ? Math.max(0, Math.floor((0.95 * limit - kg) / per)) : Infinity;
}

/** The greaves need dry, continuous footing to the box and reserve for corrections. */
export function canHaul(world: ServerWorld, e: number, box: EntityRecord, reach: number): boolean {
  const { ents, reg, hf } = world;
  if ((ents.jetGear[e]! & JET_GREAVES) === 0 || (ents.flags[e]! & F_GROUNDED) === 0 || ents.mode[e] !== MODE_WALK) return false;
  const p = reg.tamedMove[ents.kind[e]!]!, suit = p.suit ?? SUIT_STEP_DEFAULT;
  const x = ents.x[e]!, z = ents.z[e]!, dx = box.x - x, dz = box.z - z, d = Math.hypot(dx, dz);
  const seconds = (JET_CAPACITY - ents.jetSpent[e]!) / (suit.haulCost * TICK_RATE);
  const pace = p.walkSpeed * LADEN_PACE * Math.min(1, ents.speedQ[e]! / 1000);
  if (d > Math.min(36, seconds * pace * 0.75)) return false;
  const walk = Math.max(0, d - reach);
  const clear = walk ? clearWalk(world, e, dx / d, dz / d, walk + p.radius, p.radius) : 0;
  if (clear < walk) return false;
  const y = clear ? groundUnder(hf, x + dx * clear / d, z + dz * clear / d, p.radius) : ents.y[e]!;
  return Math.abs(box.y - reg.halfY[box.kind]! - y) <= p.stepUp;
}
