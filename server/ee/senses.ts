// What a led survivor can see from where they stand.

import type { ItemDef } from "../../shared/content/defs.ts";
import { CHUNK_SIZE } from "../../shared/coords.ts";
import { MF_DOWN, MF_OUT, stanceEye } from "../../shared/sim/character.ts";
import { F_ALIVE, F_HELD, F_PLAYER, F_PROP } from "../../shared/sim/entities.ts";
import { ACT_DRAW, ACT_HOLD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { HIT_NODE, HIT_NONE, castWorld, rayHit } from "../../shared/world/ray.ts";
import { TEMPER_HUNTS } from "../behavior.ts";
import type { Client } from "../game.ts";
import type { ServerWorld } from "../world.ts";
import type { CareContext } from "./care.ts";

const SIGHT = 24;
const TAU = Math.PI * 2;

export interface Spot {
  x: number;
  z: number;
}

export interface Source extends Spot {
  y: number;
  kind: "plant" | "shore" | "box";
  key: number;
}

/** A meal must be edible without side effects, including doses and buffs. */
export function safeFood(def: ItemDef): boolean {
  const eat = def.eat, use = def.use;
  if (def.class !== "consumable" || !eat || !((eat.food ?? 0) > 0) || def.dose || use?.holds || use?.buffs?.length) return false;
  if ((eat.health ?? 0) < 0 || (eat.water ?? 0) < 0) return false;
  return !(use?.adds ?? []).some((a) => (a.stat === "torpidity" ? a.amount > 0 : a.amount < 0));
}

/** A nearby hunter, a pursuer, or an opposing player making an attack in our direction. */
export function danger(ctx: CareContext, c: Client): Spot | null {
  const { world, mind } = ctx, { ents, dims, trust } = world, me = c.ent;
  const x = ents.x[me]!, z = ents.z[me]!;
  const lo = (v: number): number => Math.max(0, Math.floor((v - SIGHT) / CHUNK_SIZE));
  const hi = (v: number, n: number): number => Math.min(n - 1, Math.floor((v + SIGHT) / CHUNK_SIZE));
  let best = SIGHT * SIGHT, found = -1;
  for (let cz = lo(z); cz <= hi(z, dims.chunksZ); cz++) {
    for (let cx = lo(x); cx <= hi(x, dims.chunksX); cx++) {
      for (let e = ents.chunkHead[cz * dims.chunksX + cx]!; e >= 0; e = ents.next[e]!) {
        if (e === me || (ents.flags[e]! & (F_ALIVE | F_HELD | F_PROP)) !== F_ALIVE || (ents.mflags[e]! & (MF_DOWN | MF_OUT))) continue;
        const dx = x - ents.x[e]!, dz = z - ents.z[e]!, d = dx * dx + dz * dz + (ents.y[e]! - ents.y[me]!) ** 2;
        if (d >= best || !trust.isTarget(ents.team[e]!, ents.team[me]!)) continue;
        if (ents.flags[e]! & F_PLAYER) {
          const a = ents.act[e]!, yaw = ents.yaw[e]! * TAU / 65536;
          if (!ctx.pvp() || !(a === ACT_SWING && d < 16 || a === ACT_DRAW || a === ACT_HOLD)) continue;
          if (dx * Math.sin(yaw) + dz * Math.cos(yaw) < 0.94 * Math.hypot(dx, dz)) continue;
        } else if (mind.targetOf(e) !== me && !(d < 64 && ents.team[e] === 0 && mind.temper(e) === TEMPER_HUNTS)) continue;
        if (!ctx.visible(c, e) || !mind.sees(me, e)) continue;
        best = d;
        found = e;
      }
    }
  }
  return found < 0 ? null : { x: ents.x[found]!, z: ents.z[found]! };
}

function sees(world: ServerWorld, e: number, x: number, y: number, z: number, node = -1): boolean {
  const { ents, reg } = world, eye = ents.y[e]! + stanceEye(reg.move[ents.kind[e]!]!, ents.stance[e]!);
  const dx = x - ents.x[e]!, dy = y - eye, dz = z - ents.z[e]!, d = Math.hypot(dx, dy, dz);
  if (d < 0.1) return true;
  const hit = castWorld(world, ents.x[e]!, eye, ents.z[e]!, dx / d, dy / d, dz / d, d);
  return hit === HIT_NONE || (node >= 0 && hit === HIT_NODE && rayHit.ref === (node >> 8) * 65536 + (node & 255));
}

/** Only standing, loaded plants which yield edible fruit count. */
export function berries(ctx: CareContext, e: number, origin: Spot, tried: Source[]): Source | null {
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
    return !sees(world, e, x, y, z, key);
  });
  return nearest < 0 ? null : fruit(nearest);
}

/** Sample nearby shorelines. Leave room to wade a step without swimming. */
export function shore(world: ServerWorld, e: number, origin: Spot, tried: Source[]): Source | null {
  const hf = world.hf;
  if (hf.seaLevel === -Infinity && !hf.water) return null;
  for (let r = 2; r <= 64; r += 2) {
    for (let i = 0; i < 24; i++) {
      const a = i * TAU / 24, x = origin.x + Math.sin(a) * r, z = origin.z + Math.cos(a) * r;
      if (x < 1 || z < 1 || x > hf.sizeX - 1 || z > hf.sizeZ - 1) continue;
      const y = hf.heightAt(x, z), top = hf.waterTop(x, y, z), depth = top - y;
      if (depth < 0.22 || depth > 0.8 || tried.some(t => t.kind === "shore" && Math.hypot(t.x - x, t.z - z) < 4)) continue;
      if (sees(world, e, x, top + 0.8, z)) return { kind: "shore", key: -1, x, y, z };
    }
  }
  return null;
}
