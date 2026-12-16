// A flight joins two real floors. The walking grid only knows the ground beneath them.

import { LADDER_SPACE } from "../shared/sim/ladder.ts";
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
  ladder?: { up: boolean; yaw: number };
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

const stack = new Found(16);

/** Only real adjoining ladders count. Check both ends and the entire shaft with the walking capsule. */
function ladder(world: ServerWorld, e: number, ref: number, up: boolean): Stair | undefined {
  const { structs, reg, ents } = world, t = structs.chunks[ref >>> 16]!, slot = ref & 65535;
  const kind = t.kind[slot]!, form = structs.forms!.def[kind]!;
  const { radius, height, lowStance } = reg.tamedMove[ents.kind[e]!]!;
  if (!lowStance) return;
  const x = t.x[slot]!, z = t.z[slot]!, yaw = t.yaw[slot]!, half = structs.halfY[kind]!;
  let bottom = t.y[slot]! - half, top = bottom + 2 * half;
  if (Math.abs((up ? bottom : top) - ents.y[e]!) > .28) return;
  const a = yaw * Math.PI / 32768, nx = Math.sin(a), nz = Math.cos(a);
  const out = (form.off ?? 0) + form.thick / 2 + radius + LADDER_SPACE;
  const at = (d: number, y: number) => ({ x: x + d * nx, y, z: z + d * nz });
  const open = (p: Point) => capsuleFree(world, p.x, p.y + .03, p.z, radius, height);
  const stands = (p: Point) => open(p) && !capsuleFree(world, p.x, p.y - .15, p.z, radius, height);
  for (let rung = 0; rung < 12; rung++) {
    const foot = at(out, bottom), deck = at(-.65, top);
    if (stands(foot) && stands(deck)) {
      for (let y = bottom; y <= top; y += radius) if (!open(at(out, y))) return;
      for (let d = -.65; d <= out; d += radius) if (!open(at(d, top))) return;
      if (reachBarredTo(world, e, foot.x, bottom + height / 2, foot.z, foot.x, top + height / 2, foot.z) ||
          reachBarredTo(world, e, foot.x, top + height / 2, foot.z, deck.x, top + height / 2, deck.z)) return;
      return { ...(up ? deck : foot), entry: up ? foot : deck, ladder: { yaw: (yaw + 32768) & 65535, up } };
    }
    const next = up ? top + half : bottom - half;
    const n = structs.query(x - .1, z - .1, x + .1, z + .1, stack, next - .1, next + .1);
    let more = false;
    for (let i = 0; i < n; i++) {
      const r = stack.refs[i]!, row = structs.chunks[r >>> 16]!, j = r & 65535;
      if (row.yaw[j] === yaw && Math.abs(row.y[j]! - next) < .03 && Math.hypot(row.x[j]! - x, row.z[j]! - z) < .03 &&
          structs.forms?.def[row.kind[j]!]?.hangs?.includes("ladder")) { more = true; break; }
    }
    if (!more) break;
    if (up) top += 2 * half;
    else bottom -= 2 * half;
  }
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
    if (structs.forms?.def[kind]?.hangs?.includes("ladder")) {
      const way = ladder(world, e, ref, up);
      if (way && (!seen || crosses(world, e, { x, y, z }, way.entry))) out.push(way);
      continue;
    }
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
  private readonly ladder?: Stair["ladder"];

  constructor(world: ServerWorld, stair: Stair, goal: Point) {
    this.world = world;
    this.ladder = stair.ladder;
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
      if (d > 0.25 || this.ladder && this.at === 1 && !(ents.flags[e]! & F_GROUNDED)) {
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
    if (this.ladder && this.at === 1) {
      keys.yaw = this.ladder.yaw;
      keys.moveZ = this.ladder.up ? 127 : -90;
      keys.buttons = 0;
      return;
    }
    keys.moveZ = d < 0.1 ? 0 : d < 1 ? 75 : 127;
    keys.yaw = Math.round(Math.atan2(dx, dz) * 32768 / Math.PI) & 0xffff;
    keys.buttons = d > 2 && l.urgent && (ents.flags[e]! & F_GROUNDED) ? BTN_SPRINT : 0;
  }

  stop(): void {}
}
