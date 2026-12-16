// A flight joins two real floors. The walking grid only knows the ground beneath them.

import { TICK_RATE } from "../shared/coords.ts";
import { BTN_SPRINT, MF_LADEN } from "../shared/sim/character.ts";
import { F_GROUNDED } from "../shared/sim/entities.ts";
import { capsuleFree } from "../shared/world/collide.ts";
import { Found } from "../shared/world/structures.ts";
import type { LedKeys } from "./game.ts";
import type { KeySource, Lead } from "./led.ts";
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
  const { radius, height, stepUp } = world.reg.tamedMove[world.ents.kind[e]!]!;
  if (reachBarredTo(world, e, from.x, from.y + height / 2, from.z, to.x, to.y + height / 2, to.z)) return false;
  const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
  const length = Math.hypot(dx, dz), steps = Math.max(1, Math.ceil(length / 0.45));
  const flat = Math.abs(dy) > 1 ? APRON : 0;
  for (let i = 1; i <= steps; i++) {
    const x = from.x + dx * i / steps, z = from.z + dz * i / steps;
    const t = flat ? Math.max(0, Math.min(1, (length * i / steps - flat) / (length - 2 * flat))) : i / steps;
    const y = from.y + dy * t;
    if (!capsuleFree(world, x, y + (flat ? stepUp : 0.2), z, radius, height) || capsuleFree(world, x, y - 0.25, z, radius, height)) return false;
  }
  return true;
}

/** The flights `e` could take from the floor it stands on, each with its far end. `seen`: only those it can walk straight to. */
export function landings(world: ServerWorld, e: number, radius: number, up = true, seen = true): Stair[] {
  const { ents, structs, reg } = world, x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!;
  if (ents.mflags[e]! & MF_LADEN) return [];
  const out: Stair[] = [], dir = up ? 1 : -1;
  const dy = up && !seen ? 1.25 : .25;
  const n = structs.query(x - radius, z - radius, x + radius, z + radius, found, y - dy, y + dy);
  for (let i = 0; i < n; i++) {
    const ref = found.refs[i]!, t = structs.chunks[ref >>> 16]!, slot = ref & 0xffff;
    const kind = t.kind[slot]!, d = reg.defs[kind]!;
    if (d.type !== "structure" || !d.shape) continue;
    const shape = reg.defs[reg.index.get(d.shape)!];
    if (shape?.type !== "shape" || shape.role !== "stairs") continue;
    const rise = dir * reg.halfY[kind]!, run = dir * reg.halfZ[kind]!;
    const sx = t.x[slot]!, sy = t.y[slot]!, sz = t.z[slot]!;
    if (Math.abs(sy - rise - y) > dy || Math.abs(rise) < 1) continue;
    const a = t.yaw[slot]! / 65536 * Math.PI * 2, dx = Math.sin(a), dz = Math.cos(a);
    const entry = { x: sx - dx * (run + dir * APRON), y: sy - rise, z: sz - dz * (run + dir * APRON) };
    const landing = { x: sx + dx * (run + dir * APRON), y: sy + rise, z: sz + dz * (run + dir * APRON), entry };
    if (Math.hypot(landing.x - x, landing.z - z) > radius) continue;
    if ((!seen || crosses(world, e, { x, y, z }, entry)) && crosses(world, e, entry, landing)) out.push(landing);
  }
  return out;
}

/** Walk squarely onto the flight before turning toward the landing. */
export class StairWalk implements KeySource {
  private at = 0;
  private best = Infinity;
  private last = 0;
  private readonly world: ServerWorld;
  private readonly path: Point[];

  constructor(world: ServerWorld, stair: Stair, goal: Point) {
    this.world = world;
    this.path = [stair.entry, stair, goal];
  }

  static plan(world: ServerWorld, l: Lead): StairWalk | null {
    const goal = { x: l.gx, y: l.gy, z: l.gz }, up = l.gy > world.ents.y[l.e]!;
    let best = Infinity, choice: Stair | null = null;
    for (const s of landings(world, l.e, 32, up)) {
      if (Math.abs(s.y - l.gy) > 0.25 || !crosses(world, l.e, s, goal)) continue;
      const d = Math.hypot(s.x - goal.x, s.z - goal.z) + Math.hypot(s.entry.x - world.ents.x[l.e]!, s.entry.z - world.ents.z[l.e]!);
      if (d < best) {
        choice = s;
        best = d;
      }
    }
    return choice ? new StairWalk(world, choice, goal) : null;
  }

  advance(l: Lead, tick: number): boolean | null {
    const { ents } = this.world, e = l.e;
    while (this.at < this.path.length) {
      const p = this.path[this.at]!;
      const d = Math.hypot(p.x - ents.x[e]!, p.z - ents.z[e]!, p.y - ents.y[e]!);
      if (d > 0.25) {
        if (d < this.best - 0.4) {
          this.best = d;
          this.last = tick;
        }
        return tick - this.last > 2 * TICK_RATE ? false : null;
      }
      this.best = Infinity;
      this.at++;
    }
    return true;
  }

  keys(l: Lead, _tick: number, keys: LedKeys): void {
    const { ents } = this.world, e = l.e, p = this.path[this.at]!;
    const dx = p.x - ents.x[e]!, dz = p.z - ents.z[e]!, d = Math.hypot(dx, dz);
    keys.moveX = keys.pitch = 0;
    keys.moveZ = d < 0.1 ? 0 : d < 1 ? 75 : 127;
    keys.yaw = Math.round(Math.atan2(dx, dz) * 32768 / Math.PI) & 0xffff;
    keys.buttons = d > 2 && l.urgent && (ents.flags[e]! & F_GROUNDED) ? BTN_SPRINT : 0;
  }

  stop(): void {}
}
