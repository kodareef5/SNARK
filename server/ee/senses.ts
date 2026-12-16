// What a led survivor can see from where they stand.

import type { ItemDef } from "../../shared/content/defs.ts";
import { CHUNK_SIZE, TICK_RATE } from "../../shared/coords.ts";
import { MF_DOWN, MF_OUT, stanceEye } from "../../shared/sim/character.ts";
import { F_ALIVE, F_HELD, F_PLAYER, F_PROP } from "../../shared/sim/entities.ts";
import { ACT_DRAW, ACT_HOLD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { HIT_NODE, HIT_NONE, HIT_STRUCTURE, castWorld, rayHit } from "../../shared/world/ray.ts";
import { TEMPER_HUNTS } from "../behavior.ts";
import type { Client } from "../game.ts";
import type { ServerWorld } from "../world.ts";
import type { CareContext } from "./care.ts";

const SIGHT = 72;
const MEMORY_TICKS = 45 * TICK_RATE;
const CLEAR_TICKS = 30 * TICK_RATE;
const MAX_THREATS = 8;
const TAU = Math.PI * 2;

export interface Spot {
  x: number;
  z: number;
}

/** A seat can be reused before the next look. */
export function carrier(world: ServerWorld, c: Client): number {
  const { ents } = world;
  if (c.ent < 0) return -1;
  if (c.drive >= 0 && ents.gen[c.drive] === c.driveGen) return c.drive;
  const e = ents.seat[c.ent]! - 1;
  return e >= 0 && ents.gen[e] === ents.seatGen[c.ent] ? e : -1;
}

export interface Source extends Spot {
  y: number;
  kind: "plant" | "shore" | "box" | "cook";
  key: number;
}

/** A meal must be edible without side effects, including doses and buffs. */
export function safeFood(def: ItemDef): boolean {
  const eat = def.eat, use = def.use;
  if (def.class !== "consumable" || !eat || !((eat.food ?? 0) > 0) || def.dose || use?.holds || use?.buffs?.length) return false;
  if ((eat.health ?? 0) < 0 || (eat.water ?? 0) < 0) return false;
  return !(use?.adds ?? []).some((a) => (a.stat === "torpidity" ? a.amount > 0 : a.amount < 0));
}

interface Threat extends Spot {
  pid: number;
  y: number;
  radius: number;
  last: number;
}

/** A wall between a pursuer and the survivor's destination makes a close hut worth entering. */
export function covered(world: ServerWorld, from: Spot, to: Spot, floor: number, ref: number): boolean {
  const y = world.hf.heightAt(from.x, from.z) + 1.3;
  const dx = to.x - from.x, dz = to.z - from.z, dy = floor + 1.3 - y, d = Math.hypot(dx, dy, dz);
  return d > 2 && castWorld(world, from.x, y, from.z, dx / d, dy / d, dz / d, d) === HIT_STRUCTURE && rayHit.ref !== ref;
}

/** Only sightings update a predator's position. An unseen site stays suspect longer than one seen clear. */
export class Watch {
  private readonly known: Threat[] = [];

  get last(): Spot | undefined {
    return this.known.at(-1);
  }

  /** The ranges of the threats he remembers now, for his ways to keep out of. */
  ranges(tick: number): { x: number; z: number; radius: number }[] {
    return this.known.filter(p => tick - p.last < (p.pid ? MEMORY_TICKS : CLEAR_TICKS));
  }

  /** Never take a shortcut across a hunter's range to a safe point beyond it. */
  unsafe(ax: number, az: number, x: number, z: number, tick: number, escaping = false): boolean {
    const dx = x - ax, dz = z - az, length2 = dx * dx + dz * dz;
    for (const p of this.known) {
      if (tick - p.last >= (p.pid ? MEMORY_TICKS : CLEAR_TICKS)) continue;
      const near = length2 ? Math.min(1, Math.max(0, ((p.x - ax) * dx + (p.z - az) * dz) / length2)) : 0;
      // Leave room for a sidestep past an immediate pursuer.
      const start = (ax - p.x) ** 2 + (az - p.z) ** 2;
      const limit = escaping && start < p.radius ** 2 ? 0.8 * start : p.radius ** 2;
      if ((ax + dx * near - p.x) ** 2 + (az + dz * near - p.z) ** 2 < limit) return true;
    }
    return false;
  }

  /** A blow gives a direction even if its source cannot be seen. */
  hit(from: Spot, tick: number): void {
    this.remember(0, from.x, NaN, from.z, 14, tick);
  }

  private remember(pid: number, x: number, y: number, z: number, radius: number, tick: number): void {
    const i = this.known.findIndex(p => p.pid === pid);
    const p = i < 0 ? { pid, x, y, z, radius, last: tick } : this.known.splice(i, 1)[0]!;
    p.x = x;
    p.y = y;
    p.z = z;
    p.last = tick;
    this.known.push(p);
    if (this.known.length > MAX_THREATS) this.known.shift();
  }

  sighting(pid: number, tick: number): Readonly<Threat> | undefined {
    return this.known.find(p => p.pid === pid && tick - p.last < MEMORY_TICKS);
  }

  /** Give a moving hunter room to turn before it spots prey. Only active attacks count for other players. */
  scan(ctx: Pick<CareContext, "world" | "mind" | "visible" | "pvp"> & { spared?(c: Client, e: number): boolean }, c: Client): (Spot & { wild?: number }) | null {
    const { world, mind } = ctx, { ents, dims, trust, reg, tick } = world, me = c.ent;
    const x = ents.x[me]!, z = ents.z[me]!, ride = carrier(world, c);
    const lo = (v: number): number => Math.max(0, Math.floor((v - SIGHT) / CHUNK_SIZE));
    const hi = (v: number, n: number): number => Math.min(n - 1, Math.floor((v + SIGHT) / CHUNK_SIZE));
    let best = SIGHT * SIGHT, found = -1;
    for (let cz = lo(z); cz <= hi(z, dims.chunksZ); cz++) {
      for (let cx = lo(x); cx <= hi(x, dims.chunksX); cx++) {
        for (let e = ents.chunkHead[cz * dims.chunksX + cx]!; e >= 0; e = ents.next[e]!) {
          if (e === me || e === ride || (ents.flags[e]! & (F_ALIVE | F_HELD | F_PROP)) !== F_ALIVE || (ents.mflags[e]! & (MF_DOWN | MF_OUT))) continue;
          const dx = x - ents.x[e]!, dz = z - ents.z[e]!, d = dx * dx + dz * dz + (ents.y[e]! - ents.y[me]!) ** 2;
          if (d > SIGHT * SIGHT || !trust.isTarget(ents.team[e]!, ents.team[me]!)) continue;
          const player = ents.flags[e]! & F_PLAYER, kind = ents.kind[e]!, prey = mind.targetOf(e);
          const chasing = prey === me || ride >= 0 && prey === ride;
          if (player) {
            const a = ents.act[e]!, yaw = ents.yaw[e]! * TAU / 65536;
            if (!ctx.pvp() || d > 24 * 24 || !(a === ACT_SWING && d < 16 || a === ACT_DRAW || a === ACT_HOLD)) continue;
            if (dx * Math.sin(yaw) + dz * Math.cos(yaw) < 0.94 * Math.hypot(dx, dz)) continue;
          } else if (!chasing && !(ents.team[e] === 0 && mind.temper(e) === TEMPER_HUNTS)) continue;
          // What he has penned and shoots at has him for its prey, and cannot come at him: no threat to run from.
          if (!player && ctx.spared?.(c, e)) continue;
          if (!ctx.visible(c, e) || !mind.sees(me, e)) continue;
          const radius = player ? 24 : Math.max(16, reg.sight[kind]! + 10);
          this.remember(ents.pid[e]!, ents.x[e]!, ents.y[e]! + reg.bodyHeight[kind]! * 0.55, ents.z[e]!, radius, tick);
          if ((chasing || d < radius * radius) && d < best) (best = d), (found = e);
        }
      }
    }
    for (let i = this.known.length - 1; i >= 0; i--) {
      const p = this.known[i]!, since = tick - p.last;
      if (since < CLEAR_TICKS) continue;
      if (since >= MEMORY_TICKS || !p.pid || (Math.hypot(p.x - x, p.z - z) <= SIGHT && sees(world, me, p.x, p.y, p.z))) this.known.splice(i, 1);
    }
    return found < 0 ? null : { x: ents.x[found]!, z: ents.z[found]!,
      ...(!ents.team[found] && !(ents.flags[found]! & F_PLAYER) && { wild: ents.pid[found]! }) };
  }
}

/** Distance to the first solid obstruction between two standing bodies. */
export function barrier(world: ServerWorld, a: Spot, b: Spot): number {
  const y = world.hf.heightAt(a.x, a.z) + 1.3;
  const dx = b.x - a.x, dy = world.hf.heightAt(b.x, b.z) + 1.3 - y, dz = b.z - a.z;
  const d = Math.hypot(dx, dy, dz);
  return d > 0 && castWorld(world, a.x, y, a.z, dx / d, dy / d, dz / d, d, true) !== HIT_NONE ? rayHit.t : Infinity;
}

/** Check a few ways out on each new escape, steering round the near end of a wall. */
export function hidingPlace(world: ServerWorld, watch: Watch, here: Spot, from: Spot, yaw: number): (Spot & { via?: Spot }) | null {
  const { hf, tick } = world;
  const safe = (p: Spot): boolean => {
    if (p.x < 1 || p.z < 1 || p.x > hf.sizeX - 1 || p.z > hf.sizeZ - 1) return false;
    const y = hf.heightAt(p.x, p.z);
    return y >= hf.waterTop(p.x, y, p.z) && !watch.unsafe(here.x, here.z, p.x, p.z, tick, true);
  };
  // A walker can finish a metre off centre. Require cover on either side too.
  const hidden = (p: Spot): boolean => {
    if (!safe(p) || barrier(world, from, p) === Infinity) return false;
    const dx = p.x - from.x, dz = p.z - from.z, k = 1.5 / Math.max(1, Math.hypot(dx, dz));
    return barrier(world, from, { x: p.x - dz * k, z: p.z + dx * k }) < Infinity &&
      barrier(world, from, { x: p.x + dz * k, z: p.z - dx * k }) < Infinity;
  };
  for (const turn of [0, 1, -1, 2, -2]) {
    const a = yaw + turn * TAU / 12, dx = Math.sin(a), dz = Math.cos(a);
    const step = (along: number, side = 0): Spot => ({ x: here.x + along * dx + side * dz, z: here.z + along * dz - side * dx });
    const far = step(20), wall = barrier(world, here, far);
    if (wall === Infinity) {
      if (hidden(far)) return far;
      continue;
    }
    for (const shift of [0, -2.5, 2.5]) {
      const behind = step(wall + 6, shift);
      if (!hidden(behind)) continue;
      for (const side of [4, -4, 7, -7, 12, -12]) {
        const via = step(wall + 2, side);
        if (safe(via) && barrier(world, here, via) === Infinity && barrier(world, via, behind) === Infinity) return { ...behind, via };
      }
      break;
    }
  }
  return null;
}

function sees(world: ServerWorld, e: number, x: number, y: number, z: number, node = -1): boolean {
  const { ents, reg } = world, eye = ents.y[e]! + stanceEye(reg.move[ents.kind[e]!]!, ents.stance[e]!);
  const dx = x - ents.x[e]!, dy = y - eye, dz = z - ents.z[e]!, d = Math.hypot(dx, dy, dz);
  if (d < 0.1) return true;
  const hit = castWorld(world, ents.x[e]!, eye, ents.z[e]!, dx / d, dy / d, dz / d, d);
  return hit === HIT_NONE || (node >= 0 && hit === HIT_NODE && rayHit.ref === (node >> 8) * 65536 + (node & 255));
}

/** Only standing, loaded plants which yield edible fruit count. */
export function berries(ctx: CareContext, e: number, origin: Spot, tried: Source[], unsafe: (x: number, z: number) => boolean): Source | null {
  const { world, harvest } = ctx;
  if (!harvest) return null;
  const { field } = harvest, reg = world.reg;
  function fruit(key: number): Source {
    const t = field.store.chunks[key >> 8]!, i = key & 255;
    return { kind: "plant", key, x: t.x[i]!, y: t.y[i]! + field.forms.halfY[t.kind[i]!]! * 0.5, z: t.z[i]! };
  }
  const nearest = harvest.nearest(origin.x, origin.z, 45, "fiber", key => {
    if (tried.some(t => t.kind === "plant" && t.key === key)) return true;
    const def = reg.defs[field.standing(key >> 8, key & 255)];
    if (def?.type !== "node" || !def.yields.some(y => {
      const item = reg.defs[reg.index.get(y.item) ?? 0];
      return y.max > 0 && item?.type === "item" && safeFood(item);
    })) return true;
    const { x, y, z } = fruit(key);
    return unsafe(x, z) || !sees(world, e, x, y, z, key);
  });
  return nearest < 0 ? null : fruit(nearest);
}

/** Prefer a shoreline in sight. A past drink or the public terrain map can point the way over a rise. */
export function shore(world: ServerWorld, e: number, origin: Spot, tried: Source[], unsafe: (x: number, z: number) => boolean, remembered?: Spot, radius = 250): Source | null {
  const hf = world.hf;
  if (hf.seaLevel === -Infinity && !hf.water) return null;
  const skip = (x: number, z: number): boolean => tried.some(t => t.kind === "shore" && Math.hypot(t.x - x, t.z - z) < 4) || unsafe(x, z);
  let known: Source | null = null, mapped: Source | null = null;
  if (remembered && Math.hypot(remembered.x - origin.x, remembered.z - origin.z) <= radius && !skip(remembered.x, remembered.z)) {
    const { x, z } = remembered, y = hf.heightAt(x, z);
    if (hf.waterTop(x, y, z) > y) known = { kind: "shore", x, y, z, key: -1 };
  }
  for (let r = 2; r <= radius; r += r < 24 ? 1 : 2) {
    for (let i = 0; i < 32; i++) {
      const a = i * TAU / 32, x = origin.x + Math.sin(a) * r, z = origin.z + Math.cos(a) * r;
      if (x < 1 || z < 1 || x > hf.sizeX - 1 || z > hf.sizeZ - 1) continue;
      const y = hf.heightAt(x, z), top = hf.waterTop(x, y, z), depth = top - y;
      if (depth < 0.1 || depth > 0.8 || skip(x, z)) continue;
      const source: Source = { kind: "shore", key: -1, x, y, z };
      if (r <= SIGHT && sees(world, e, x, top + 0.8, z)) return source;
      mapped ??= source;
    }
    if (r >= SIGHT && (known || mapped)) break;
  }
  return known ?? mapped;
}
