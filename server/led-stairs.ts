// A flight joins two real floors. The walking grid only knows the ground beneath them.

import { LADDER_SPACE } from "../shared/sim/ladder.ts";
import { TICK_RATE } from "../shared/coords.ts";
import { BTN_CROUCH, BTN_JUMP, BTN_SPRINT, MF_LADEN, MF_NO_JUMP, MF_ROOTED } from "../shared/sim/character.ts";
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
  /**
   * A flight whose foot is shut, boarded from beside its low end (`aside`): the place on the flight between `entry`,
   * on the floor beside it, and the far end. `jump`: within that many metres of it, going up, he jumps onto it.
   */
  hop?: Point & { jump: number };
  /** Found from a floor the walking grid does not know, as an upper floor: the way to `entry` is the one found along it. */
  upper?: boolean;
  /** A flight's building (its frame, structures `fr`). */
  fr?: number;
}

/**
 * Past his own radius: how far in from its foot a flight is boarded from its side; and the places beside it he may stand,
 * how far in along it and how far out from it, the first clear one taken. He stands clear of the wall at its foot, or the
 * walking grid ends his way on that wall's far side; and nearer the flight where a thing stands beside it, as the
 * generator in an armed tower.
 */
const HOP_IN = 0.15, BESIDE_IN = [0.65, 0.95] as const, BESIDE = [0.45, 0.3, 0.15] as const;
/** A place beside a flight where a body this much wider fits is taken before one where it does not. */
const ROOMY = 0.25;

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
  const { radius, height, climbs } = reg.tamedMove[ents.kind[e]!]!;
  if (!climbs) return;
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

const flights = new Found(64), floor = new Found(64);

/** Whether `at` stands on a floor of the building of the flight `stair` reaches: a piece of it under it or at its side. */
export function within(world: ServerWorld, stair: Stair, at: Point): boolean {
  if (!stair.fr) return true;
  const { structs } = world, n = structs.query(at.x - 1.6, at.z - 1.6, at.x + 1.6, at.z + 1.6, floor, at.y - 1, at.y + .3);
  for (let i = 0; i < n; i++) {
    const ref = floor.refs[i]!;
    if (structs.chunks[ref >>> 16]!.fr?.[ref & 0xffff] === stair.fr) return true;
  }
  return false;
}

function isFlight(world: ServerWorld, kind: number): boolean {
  const { reg } = world, d = reg.defs[kind]!;
  if (d.type !== "structure" || !d.shape) return false;
  const shape = reg.defs[reg.index.get(d.shape)!];
  return shape?.type === "shape" && shape.role === "stairs";
}

/** The flight `e` stands on, over its own cell between its foot and its head (a ref), or -1. */
export function flightUnder(world: ServerWorld, e: number): number {
  const { ents, structs, reg } = world, x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!;
  const n = structs.query(x - 3, z - 3, x + 3, z + 3, flights, y - 3.5, y + .5);
  for (let i = 0; i < n; i++) {
    const ref = flights.refs[i]!, t = structs.chunks[ref >>> 16]!, slot = ref & 0xffff, kind = t.kind[slot]!;
    if (!isFlight(world, kind)) continue;
    const sx = t.x[slot]!, sy = t.y[slot]!, sz = t.z[slot]!, rise = reg.halfY[kind]!;
    const a = t.yaw[slot]! / 65536 * Math.PI * 2, dx = Math.sin(a), dz = Math.cos(a);
    const along = (x - sx) * dx + (z - sz) * dz, across = (x - sx) * dz - (z - sz) * dx;
    if (Math.abs(along) <= reg.halfZ[kind]! && Math.abs(across) <= reg.halfX[kind]! && y > sy - rise + .1 && y < sy + rise + .1) return ref;
  }
  return -1;
}

/**
 * The ways down off the flight `e` stands on, from where it stands: down it to its foot, or where that is shut, off its
 * side at the bottom. A body that slid down a flight whose foot is at a wall stands in a corner it cannot walk out of:
 * walls on two sides and, on the third, the floor above too low to stand under (seed 7, 2026-12-18: 28 minutes).
 */
function off(world: ServerWorld, e: number, ref: number): Stair[] {
  const { ents, structs, reg } = world, here = { x: ents.x[e]!, y: ents.y[e]!, z: ents.z[e]! };
  const t = structs.chunks[ref >>> 16]!, slot = ref & 0xffff, kind = t.kind[slot]!;
  const sx = t.x[slot]!, sy = t.y[slot]!, sz = t.z[slot]!, rise = reg.halfY[kind]!, run = reg.halfZ[kind]!;
  const a = t.yaw[slot]! / 65536 * Math.PI * 2, dx = Math.sin(a), dz = Math.cos(a);
  const foot = { x: sx - dx * (run + APRON), y: sy - rise, z: sz - dz * (run + APRON) };
  if (crosses(world, e, here, foot)) return [{ ...foot, entry: here }];
  return aside(world, e, ref, false).map(way => ({ ...way, entry: here }));
}

/** The flights `e` could take from the floor it stands on, each with its far end. `seen`: only those it can walk straight to. */
export function landings(world: ServerWorld, e: number, radius: number, up = true, seen = true): Stair[] {
  const { ents, structs, reg } = world, x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!;
  if (ents.mflags[e]! & MF_LADEN) return [];
  if (!up) {
    const under = flightUnder(world, e);
    if (under >= 0) return off(world, e, under);
  }
  const out: Stair[] = [], dir = up ? 1 : -1;
  const dy = up && !seen ? 1.25 : .25;
  const n = structs.query(x - radius, z - radius, x + radius, z + radius, found, y - dy, y + dy);
  for (let i = 0; i < n; i++) {
    const ref = found.refs[i]!, t = structs.chunks[ref >>> 16]!, slot = ref & 0xffff;
    const kind = t.kind[slot]!;
    if (structs.forms?.def[kind]?.hangs?.includes("ladder")) {
      const way = ladder(world, e, ref, up);
      if (way && (!seen || crosses(world, e, { x, y, z }, way.entry))) out.push(way);
      continue;
    }
    if (!isFlight(world, kind)) continue;
    const rise = dir * reg.halfY[kind]!, run = dir * reg.halfZ[kind]!;
    const sx = t.x[slot]!, sy = t.y[slot]!, sz = t.z[slot]!;
    if (Math.abs(sy - rise - y) > dy || Math.abs(rise) < 1) continue;
    const a = t.yaw[slot]! / 65536 * Math.PI * 2, dx = Math.sin(a), dz = Math.cos(a);
    const entry = { x: sx - dx * (run + dir * APRON), y: sy - rise, z: sz - dz * (run + dir * APRON) };
    const landing = { x: sx + dx * (run + dir * APRON), y: sy + rise, z: sz + dz * (run + dir * APRON), entry };
    if (Math.hypot(landing.x - x, landing.z - z) > radius) continue;
    const fr = t.fr?.[slot];
    if ((!seen || crosses(world, e, { x, y, z }, entry)) && crosses(world, e, entry, landing)) {
      out.push({ ...landing, fr });
      continue;
    }
    for (const side of aside(world, e, ref, up, seen ? { x, y, z } : undefined)) if (Math.hypot(side.x - x, side.z - z) <= radius) out.push({ ...side, fr });
  }
  return out;
}

/**
 * A flight whose foot is shut boarded from beside its low end, as a player does: up, a jump onto it from the floor beside
 * it; down, off its side at the bottom. A flight takes one cell and comes up over the next, so in a room two cells wide
 * one of its ends is at the outer wall. Miami, 2026-12-18: every flight of his towers and his keep began at a wall, he
 * found no way up any of them, and went up by the suit, or not at all. A body steps 0.5 m up and its footprint spans 0.8 m
 * of a flight as steep as it is long, so beside it he cannot step on: it is a jump. `from`: the walk to the beside place
 * is checked from there. Each clear place, the roomiest first: the walk to one may be found where to another it is not
 * (led-route stairFor), and stepping off the flight onto a place a hand's breadth from a generator he met its side.
 */
function aside(world: ServerWorld, e: number, ref: number, up: boolean, from?: Point): Stair[] {
  const { ents, structs, reg } = world, t = structs.chunks[ref >>> 16]!, slot = ref & 0xffff, kind = t.kind[slot]!;
  const { radius, height, stepUp } = reg.tamedMove[ents.kind[e]!]!;
  const ways: Stair[] = [], roomy: Stair[] = [];
  if (up && ents.mflags[e]! & (MF_NO_JUMP | MF_ROOTED)) return ways;
  const sx = t.x[slot]!, sy = t.y[slot]!, sz = t.z[slot]!, run = reg.halfZ[kind]!, rise = reg.halfY[kind]!, wide = reg.halfX[kind]!;
  const a = t.yaw[slot]! / 65536 * Math.PI * 2, dx = Math.sin(a), dz = Math.cos(a);
  // The flight's own slope `d` along it from its middle, and past its top the floor it comes up to. Its steps stand up to
  // 0.3 m over that line and a body on it has the slope ahead under it, so as `crosses` does he is checked a step over it.
  const along = (d: number): Point => ({ x: sx + dx * d, y: sy + Math.max(-1, Math.min(1, d / run)) * rise, z: sz + dz * d });
  const on = -run + radius + HOP_IN, hop = along(on), head = along(run + APRON), floor = sy - rise;
  if (!capsuleFree(world, hop.x, hop.y + stepUp, hop.z, radius, height) || capsuleFree(world, hop.x, hop.y - .25, hop.z, radius, height)) return ways;
  for (let d = on + .3; d <= run + APRON; d += .3) {
    const p = along(d);
    if (!capsuleFree(world, p.x, p.y + stepUp, p.z, radius, height) || capsuleFree(world, p.x, p.y - .25, p.z, radius, height)) return ways;
  }
  if (reachBarredTo(world, e, hop.x, hop.y + height / 2, hop.z, head.x, head.y + height / 2, head.z)) return ways;
  const step = { ...hop, jump: up ? wide + radius + BESIDE[0] + .35 : 0 };
  for (const s of [1, -1]) for (const inward of BESIDE_IN) for (const outward of BESIDE) {
    const out = wide + radius + outward, stand = along(-run + radius + inward);
    const beside = { x: stand.x + dz * s * out, y: floor, z: stand.z - dx * s * out };
    // He stands there, and has room to rise from there onto the flight; no wall or door is between, on his way to its edge.
    if (!capsuleFree(world, beside.x, floor + .03, beside.z, radius, height) || capsuleFree(world, beside.x, floor - .15, beside.z, radius, height) ||
        !capsuleFree(world, beside.x, hop.y + .15, beside.z, radius, height) ||
        reachBarredTo(world, e, beside.x, hop.y + height / 2, beside.z, hop.x, hop.y + height / 2, hop.z)) continue;
    // A wall along the flight's side stands on its edge. A thin probe to that edge, over the low end's steps and under the
    // floor above, meets the wall and not the flight. (reachBarredTo sees doors and shields, not walls.)
    let walled = false;
    for (let off = out - .1; off >= wide - .05 && !walled; off -= .1) {
      const t = (out - off) / out, p = { x: beside.x + (hop.x - beside.x) * t, z: beside.z + (hop.z - beside.z) * t };
      walled = !capsuleFree(world, p.x, floor + 1.5, p.z, .1, 1);
    }
    if (walled) continue;
    if (from && !crosses(world, e, from, up ? beside : head)) continue;
    const way: Stair = up ? { ...head, entry: beside, hop: step } : { ...beside, entry: head, hop: step };
    (capsuleFree(world, beside.x, floor + .03, beside.z, radius + ROOMY, height) ? roomy : ways).push(way);
  }
  return [...roomy, ...ways];
}

/** Walk squarely onto the flight before turning toward the landing. */
export class StairWalk implements KeySource {
  private at = 0;
  private best = Infinity;
  private last = 0;
  private readonly world: ServerWorld;
  private readonly path: Point[];
  private readonly ladder?: Stair["ladder"];
  private readonly hop?: Stair["hop"];

  constructor(world: ServerWorld, stair: Stair, goal: Point) {
    this.world = world;
    this.ladder = stair.ladder;
    this.hop = stair.hop;
    this.path = stair.hop ? [stair.entry, stair.hop, stair, goal] : [stair.entry, stair, goal];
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
      // On the flight's low end he stands where its steps put him: a body on a slope as steep as this rests a sixth of a
      // metre over its line, and the steps' noses stand up to 0.3 m more. Walking down to it he stood 0.53 m over it.
      const onto = this.hop && this.at === 1, over = ents.y[e]! - p.y;
      const d = onto ? Math.hypot(p.x - ents.x[e]!, p.z - ents.z[e]!) / .35 * .25 + (over < -.3 || over > .8 ? 1 : 0)
        : Math.hypot(p.x - ents.x[e]!, p.z - ents.z[e]!, p.y - ents.y[e]!);
      // At its end he stands: stepped off the side of a flight's foot he is still in the air, and the trip goes on from
      // where he stands, as by the next flight down.
      const air = !(ents.flags[e]! & F_GROUNDED);
      if (d > 0.25 || air && ((this.ladder || onto) && this.at === 1 || this.at === this.path.length - 1)) {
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
    // At the side of the flight, below it: up onto it.
    if (this.hop?.jump && this.at === 1 && d < this.hop.jump && ents.y[e]! < this.hop.y - .2 && ents.flags[e]! & F_GROUNDED) keys.buttons |= BTN_JUMP;
    // Off the side of its low end, down: on its lowest step he stands a metre over the floor beside it, and the floor
    // over that is less than his height above that step. Stooped, as a player goes. (Up, he jumps under its open well.)
    if (this.hop && !this.hop.jump && this.at === 2) keys.buttons |= BTN_CROUCH;
  }

  stop(): void {}
}
