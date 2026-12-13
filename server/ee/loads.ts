// Plan for every possible drop before swinging. Harvest still rolls the yield and Items still owns every stack.

import type { ItemDef } from "../../shared/content/defs.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { JET_CAPACITY, JET_GREAVES, LADEN_PACE, MF_OUT, MF_ROOTED, MODE_WALK, STANCE_STAND } from "../../shared/sim/character.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { FLAG_BLUEPRINT, stackOf, type Inventory, type ItemTable } from "../../shared/sim/items.ts";
import { SUIT_STEP_DEFAULT } from "../../shared/sim/suit-params.ts";
import { groundUnder } from "../../shared/world/collide.ts";
import { PATH_FOUND, PATH_REACH, PathFinder, shapeStamp } from "../../shared/world/path.ts";
import type { StructureStore } from "../../shared/world/structures.ts";
import { PATH_TICK_CELLS, type Behavior } from "../behavior.ts";
import type { Harvest } from "../harvest.ts";
import { clearWalk } from "../led.ts";
import type { EntityRecord } from "../records.ts";
import type { ServerWorld } from "../world.ts";
import type { Job } from "./jobs.ts";

export function staged(job: Job, item: number): number {
  if (job.options.bag) return 0;
  return job.options.relay?.stacks.find(([id]) => id === item)?.[1] ?? 0;
}

/** Nothing in a hotbar or a blueprint slot is a load for the box. */
export function available(job: Job, item: number): number {
  const inv = job.rec.inv;
  if (!inv) return 0;
  let count = 0;
  for (let s = 0; s < inv.bag; s++) if (inv.item[s] === item && !(inv.flags[s]! & FLAG_BLUEPRINT)) count += inv.count[s]!;
  const spare = Math.min(count, Math.max(0, inv.total(item) - (job.reserve.get(item) ?? 0)));
  return item === job.keep[0] && !job.options.bulk ? Math.max(0, Math.min(job.remaining - staged(job, item), spare)) : spare;
}

/** Save only what still needs to move. A partial transfer already credited its accepted units. */
export function pending(job: Job): Map<number, number> {
  const cargo = new Map<number, number>();
  if (!job.options.bag || job.options.sweep) for (const item of job.keep) {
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
  const blows = def.material !== "plant" ? Math.min(field.store.chunks[chunk]!.hp[slot]!, Math.ceil(harvest.rules?.num("PlayerHarvestingDamageMultiplier") ?? 1)) : 1;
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

export function carrierWeight(world: ServerWorld, rec: EntityRecord, item: number): number {
  const reduction = world.reg.combat[rec.kind]?.weight?.find((r) => r.item === world.reg.ids[item]);
  return world.reg.weight[item]! * (reduction?.mult ?? 1);
}

/** A parked carrier keeps enough weight allowance to move away. */
export function carrierRoom(world: ServerWorld, rec: EntityRecord, item: number, kg: number): number {
  const limit = rec.carryWeight?.[1] ?? 0;
  const per = carrierWeight(world, rec, item);
  return per > 0 ? Math.max(0, Math.floor((0.95 * limit - kg) / per)) : Infinity;
}

/** The walker can swing authorised leaves. Preview that passage without changing the world. */
class HaulRoutes {
  private readonly paths: PathFinder;
  private readonly open = new Set<number>();
  private readonly denied = new Set<number>();
  private mayPass?: (ref: number) => boolean;
  private team = 0;
  private readonly world: ServerWorld;

  constructor(world: ServerWorld) {
    this.world = world;
    const structs: StructureStore = Object.create(world.structs);
    structs.query = (x0, z0, x1, z1, found, y0, y1) => {
      const n = world.structs.query(x0, z0, x1, z1, found, y0, y1);
      let kept = 0;
      for (let i = 0; i < n; i++) {
        const ref = found.refs[i]!, t = world.structs.chunks[ref >>> 16]!, slot = ref & 0xffff;
        if (world.reg.opens[t.kind[slot]!] && this.door(ref, t.kind[slot]!, t.owner[slot]!)) continue;
        found.refs[kept++] = ref;
      }
      return kept;
    };
    this.paths = new PathFinder({ hf: world.hf, structs, nodes: world.nodes }, world.reg.move[world.reg.index.get("core:survivor")!]!);
    this.paths.avoids = (x, z) => world.hf.waterAt(x, z) > world.hf.heightAt(x, z);
  }

  private door(ref: number, kind: number, owner: number): boolean {
    if (this.open.has(ref)) return true;
    if (this.denied.has(ref)) return false;
    const f = this.world.reg.forms.def[kind];
    const permitted = f?.layer === "leaf" && f.closes === "full" && f.plane === "upright" &&
      (this.mayPass ? this.mayPass(ref) : this.world.trust.sameTribe(this.team, owner));
    (permitted ? this.open : this.denied).add(ref);
    return permitted;
  }

  distance(e: number, x: number, z: number, gx: number, gz: number, reach: number, mayPass?: (ref: number) => boolean, mind?: Behavior): number {
    const { world, paths } = this, { ents, reg } = world;
    const d = Math.hypot(gx - x, gz - z);
    if (d <= reach) return 0;
    this.open.clear();
    this.denied.clear();
    this.mayPass = mayPass;
    this.team = ents.team[e]!;
    paths.body = reg.tamedMove[ents.kind[e]!]!;
    paths.doorways = reg.doorway;
    let status = -1;
    const search = (budget: number) => {
      paths.budget = budget;
      status = paths.find(x, z, gx, gz);
      return paths.expanded;
    };
    if (mind) mind.preview(world.tick, search);
    else search(PATH_TICK_CELLS);
    this.mayPass = undefined;
    if (status !== PATH_FOUND) return Infinity;
    const end = paths.count - 1;
    if (Math.hypot(paths.x[end]! - gx, paths.z[end]! - gz) > reach + paths.body.radius) return Infinity;
    let metres = 0;
    for (let i = 1; i <= end; i++) metres += Math.hypot(paths.x[i]! - paths.x[i - 1]!, paths.z[i]! - paths.z[i - 1]!);
    return metres;
  }
}

const routes = new WeakMap<ServerWorld, HaulRoutes>();

interface HaulCheck {
  node: number;
  pid: number;
  x: number;
  z: number;
  reach: number;
  stamp: number;
  metres: number;
}

const checks = new WeakMap<Job, HaulCheck>();

/** Include the approach to the next node before committing an overweight survivor to that walk. */
export function canHaul(world: ServerWorld, e: number, to: EntityRecord | Pick<Job, "x" | "z">, reach: number, mayPass?: (ref: number) => boolean, via?: { x: number; z: number }, job?: Job, mind?: Behavior): boolean {
  const { ents, reg, hf } = world;
  if ((ents.jetGear[e]! & JET_GREAVES) === 0 || (ents.flags[e]! & F_GROUNDED) === 0 || ents.mode[e] !== MODE_WALK) return false;
  const p = reg.tamedMove[ents.kind[e]!]!, suit = p.suit ?? SUIT_STEP_DEFAULT;
  const x = ents.x[e]!, z = ents.z[e]!, dx = to.x - x, dz = to.z - z, d = Math.hypot(dx, dz);
  const seconds = (JET_CAPACITY - ents.jetSpent[e]!) / (suit.haulCost * TICK_RATE);
  const range = seconds * p.walkSpeed * LADEN_PACE * (ents.speedQ[e]! / 1000);
  if (range <= 0 || Math.max(0, d - reach) > range || d > PATH_REACH) return false;
  const box = "pid" in to ? to : null;
  if (box) {
    if (Math.abs(box.y - reg.halfY[box.kind]! - groundUnder(hf, box.x, box.z, p.radius)) > p.stepUp) return false;
  } else {
    if (ents.stance[e] !== STANCE_STAND || (ents.mflags[e]! & (MF_ROOTED | MF_OUT)) !== 0 || seconds < 1) return false;
    if (hf.waterTop(x, ents.y[e]!, z) > ents.y[e]! || hf.waterAt(to.x, to.z) > hf.heightAt(to.x, to.z)) return false;
  }
  const from = via ?? { x, z }, ax = from.x, az = from.z;
  const stamp = job ? shapeStamp(world, Math.min(ax, to.x) - 3, Math.min(az, to.z) - 3, Math.max(ax, to.x) + 3, Math.max(az, to.z) + 3) : 0;
  const cached = job && checks.get(job);
  if (box && cached && cached.node === job.node && cached.pid === box.pid && cached.reach === reach && cached.stamp === stamp) {
    const moved = Math.hypot(x - cached.x, z - cached.z);
    if (!via && moved <= 1.25) return cached.metres + moved <= range;
  }
  let finder = routes.get(world);
  if (!finder) routes.set(world, finder = new HaulRoutes(world));
  const approach = via ? finder.distance(e, x, z, ax, az, 1, mayPass, mind) : 0;
  if (approach > range) return false;
  const direct = !via && (d <= reach || clearWalk(world, e, dx / d, dz / d, d - reach + p.radius, p.radius) >= d - reach);
  const metres = direct ? Math.max(0, d - reach) : finder.distance(e, ax, az, to.x, to.z, reach, mayPass, mind);
  if (box && job && metres < Infinity) checks.set(job, { node: job.node, pid: box.pid, x: ax, z: az, reach, stamp, metres });
  return approach + metres <= range;
}
