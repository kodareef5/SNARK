// A flight joins two real floors. The walking grid only knows the ground beneath them.

import { capsuleFree } from "../shared/world/collide.ts";
import { Found } from "../shared/world/structures.ts";
import { reachBarredTo } from "./place.ts";
import type { ServerWorld } from "./world.ts";

interface Point { x: number; y: number; z: number }
export interface Stair extends Point {
  entry: Point;
}

const APRON = 0.55;
const found = new Found(64);

/** A clear approach on this floor, without a gap, a closed door or an enemy shield. */
function crosses(world: ServerWorld, e: number, from: Point, to: Point): boolean {
  const { radius, height } = world.reg.tamedMove[world.ents.kind[e]!]!;
  if (reachBarredTo(world, e, from.x, from.y + height / 2, from.z, to.x, to.y + height / 2, to.z)) return false;
  const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
  const length = Math.hypot(dx, dz), steps = Math.max(1, Math.ceil(length / 0.45));
  const flat = Math.abs(dy) > 1 ? APRON : 0;
  for (let i = 1; i <= steps; i++) {
    const x = from.x + dx * i / steps, z = from.z + dz * i / steps;
    const t = flat ? Math.max(0, Math.min(1, (length * i / steps - flat) / (length - 2 * flat))) : i / steps;
    const y = from.y + dy * t;
    if (!capsuleFree(world, x, y + 0.2, z, radius, height) || capsuleFree(world, x, y - 0.25, z, radius, height)) return false;
  }
  return true;
}

export function landings(world: ServerWorld, e: number, radius: number, up = true): Stair[] {
  const { ents, structs, reg } = world, x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!;
  const out: Stair[] = [], dir = up ? 1 : -1;
  const n = structs.query(x - radius, z - radius, x + radius, z + radius, found, y - 0.25, y + 0.25);
  for (let i = 0; i < n; i++) {
    const ref = found.refs[i]!, t = structs.chunks[ref >>> 16]!, slot = ref & 0xffff;
    const kind = t.kind[slot]!, d = reg.defs[kind]!;
    if (d.type !== "structure" || !d.shape) continue;
    const shape = reg.defs[reg.index.get(d.shape)!];
    if (shape?.type !== "shape" || shape.role !== "stairs") continue;
    const rise = dir * reg.halfY[kind]!, run = dir * reg.halfZ[kind]!;
    const sx = t.x[slot]!, sy = t.y[slot]!, sz = t.z[slot]!;
    if (Math.abs(sy - rise - y) > 0.25 || Math.abs(rise) < 1) continue;
    const a = t.yaw[slot]! / 65536 * Math.PI * 2, dx = Math.sin(a), dz = Math.cos(a);
    const entry = { x: sx - dx * (run + dir * APRON), y: sy - rise, z: sz - dz * (run + dir * APRON) };
    const landing = { x: sx + dx * (run + dir * APRON), y: sy + rise, z: sz + dz * (run + dir * APRON), entry };
    if (Math.hypot(landing.x - x, landing.z - z) > radius) continue;
    if (crosses(world, e, { x, y, z }, entry) && crosses(world, e, entry, landing)) out.push(landing);
  }
  return out;
}
