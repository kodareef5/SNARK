// Local routes start on the actual floor, including floors outside the terrain pathfinder's height band.
// Each search belongs to one lead. No shared pathfinder scratch state survives between ticks.
import { CHUNK_SIZE, TICK_RATE } from "../shared/coords.ts";
import { BTN_JUMP, BTN_SPRINT, JET_CAPACITY, MF_LADEN, MF_NO_JUMP, MODE_SWIM, type MoveParams } from "../shared/sim/character.ts";
import { F_ALIVE, F_GROUNDED, F_PLAYER } from "../shared/sim/entities.ts";
import { capsuleFree, groundUnder, stepOnto, type CollisionWorld } from "../shared/world/collide.ts";
import { shapeStamp } from "../shared/world/path.ts";
import { castWorld, HIT_STRUCTURE, rayHit } from "../shared/world/ray.ts";
import { Found } from "../shared/world/structures.ts";
import { openSky } from "./behavior.ts";
import type { LedKeys } from "./game.ts";
import type { KeySource, Lead } from "./led.ts";
import type { LedWays } from "./led-route.ts";
import type { ServerWorld } from "./world.ts";

export const OUT_LIMIT = 6000;
const PER_TICK = 64, CELL = 0.5;
const DIR = [[1,0], [0,1], [-1,0], [0,-1], [1,1], [-1,1], [-1,-1], [1,-1]] as const;
export interface Foot { x: number; y: number; z: number }
interface Cell extends Foot { parent: Cell | null; cost: number; drop: boolean }
const distance = (a: Foot, x: number, z: number) => Math.hypot(a.x - x, a.z - z);

export class FloorSearch {
  missed: readonly Foot[] = [];
  wide = false;
  private readonly queue: Cell[][] = [];
  private first = Infinity;
  private readonly toward: Foot;
  private readonly low: boolean;
  private added = 0;
  unsafe = false;
  private readonly seen = new Set<number>();
  private readonly directions: (readonly [number, number])[];
  private best: Cell | null = null;
  private price = Infinity;
  searched = 0;

  private readonly world: ServerWorld;
  private readonly space: CollisionWorld;
  readonly start: Foot;
  private readonly p: MoveParams;
  private readonly lift: number;
  private readonly gx: number;
  private readonly gz: number;
  private readonly gy: number;
  private readonly ground: boolean;
  private readonly launch: boolean;
  private readonly exact: boolean;
  /**
   * An exact walk along the floor it starts on, to a place on that floor: every step stays on it. Off the landing of his
   * keep's stairs, the way to a box on that floor went down onto the flight's slope, through the stairwell, and up to the
   * box's floor with a jump. He missed the jump and slid into the corner at the flight's foot, a nook with walls on two
   * sides and a ceiling too low to stand under on the third, and stayed there for the rest of the run (seed 7, 2026-12-18).
   */
  private readonly level: boolean;
  private readonly descent: number;

  constructor(world: ServerWorld, space: CollisionWorld,
    start: Foot, p: MoveParams, lift: number,
    gx: number, gz: number, gy: number,
    ground: boolean, launch: boolean, descent: number, exact = false) {
    this.exact = exact;
    this.level = exact && Math.abs(gy - start.y) < p.stepUp;
    this.descent = descent;
    this.world = world;
    this.space = space;
    this.start = start;
    this.p = p;
    this.lift = lift;
    this.gx = gx;
    this.gz = gz;
    this.gy = gy;
    this.ground = ground;
    this.launch = launch;
    this.low = start.y - world.hf.heightAt(start.x, start.z) <= 2.5;
    this.toward = exact ? { x: gx, z: gz, y: gy } : this.edge();
    this.enqueue({ ...start, parent: null, cost: 0, drop: false });
    this.seen.add(this.key(start.x, start.y, start.z));
    const dot = ([x, z]: readonly [number, number]) => x * (gx - start.x) + z * (gz - start.z);
    this.directions = [...DIR].sort((a, b) => dot(b) - dot(a));
  }

  // A rough direction only. Every step is still checked, including steps over a parapet.
  private edge(): Foot {
    const { start, gx, gz, p, space } = this, { y } = start;
    let best = Infinity, to = { x: gx, y, z: gz };
    if (this.ground) return to;
    for (let d = 3; d <= 48; d += 3) {
      if (d + (distance(start, gx, gz) - d) * 0.55 > best) break;
      for (let j = 0; j < 16; j++) {
        const a = j * Math.PI / 8, x = start.x + d * Math.sin(a), z = start.z + d * Math.cos(a);
        const price = d + 0.55 * Math.hypot(gx - x, gz - z);
        if (price >= best || !capsuleFree(space, x, y - 1.5, z, p.radius, p.height + 1.5)) continue;
        best = price;
        to = { x, y, z };
      }
    }
    return to;
  }

  private enqueue(a: Cell): void {
    const rank = Math.round((a.cost + 0.95 * distance(a, this.toward.x, this.toward.z)) * 8);
    (this.queue[rank] ??= []).push(a);
    this.first = Math.min(rank, this.first);
    this.added++;
  }

  private key(x: number, y: number, z: number): number {
    return (Math.round((x - this.start.x) / CELL) * 16384 + Math.round((z - this.start.z) / CELL)) * 2048 + Math.round(y);
  }

  /** On level floors two cheap probes suffice. At a change of height, settle with the player's collision test. */
  private next(a: Cell, x: number, z: number): Cell | null {
    const w = this.space, { radius: r, height: h, stepUp, slopeCos } = this.p;
    let y = a.y, drop = false;
    const level = capsuleFree(w, x, y + 0.035, z, r, h);
    if (!level || capsuleFree(w, x, y - 0.045, z, r, h)) {
      const low = y - 0.8;
      // On a low fixture under a ceiling, stepping *down* fits even when a full step up would hit the roof.
      // A ramp can press a standing survivor right up to a ceiling. At his actual
      // height he still fits and can go down the slope, without room for extra lift.
      const tight = !level && capsuleFree(w, x, y, z, r, h);
      let top = tight ? y : y + (level ? 0.035 : stepUp);
      while (!capsuleFree(w, x, top, z, r, h)) {
        if (top >= y + this.lift) return null;
        top = Math.min(y + this.lift, top + 0.25);
      }
      y = stepOnto(w, x, z, low, top, r, h, slopeCos);
      // A waist-high platform is too high for a normal step down but too low to
      // count as a free shaft. Check that landing before ruling the edge out.
      if (!Number.isFinite(y) && this.descent > .8 && capsuleFree(w, x, low, z, r, h))
        y = stepOnto(w, x, z, a.y - Math.min(1.5, this.descent), low, r, h, slopeCos);
      if (!Number.isFinite(y)) {
        // A free shaft must fit the entire body below the edge. Never mistake the side of rubble for an exit.
        if (!capsuleFree(w, x, a.y - 1.5, z, r, h + 1.5)) return null;
        if (a.y - groundUnder(w.hf, x, z, r) > this.descent) {
          // Momentum carries a walker past a narrow ledge. He needs room to stop on the lower floor.
          const d = distance(a, x, z), dx = (x - a.x) / d, dz = (z - a.z) / d;
          let floor = true;
          for (const m of [0.25, 1.5, 3, 4.5]) {
            const bx = x + dx * m, bz = z + dz * m;
            if (castWorld(w, bx, a.y - 0.1, bz, 0, -1, 0, this.descent - 0.1, true) !== HIT_STRUCTURE ||
                rayHit.t < 1.4 || !capsuleFree(w, bx, a.y - rayHit.t, bz, r, h)) {
              floor = false;
              break;
            }
          }
          if (!floor) {
            this.unsafe = true;
            return null;
          }
        }
        y = a.y;
        drop = true;
      }
    }
    if (this.level && (drop || Math.abs(y - this.start.y) > stepUp)) return null;
    // Give the walker room for a missed step as well as the planned landing. A rubble path can
    // cross an open shaft diagonally even though the bearing straight ahead has a floor.
    if (Number.isFinite(this.descent) && y - groundUnder(w.hf, x, z, r) > this.descent * 2) {
      for (const [i, j] of DIR) {
        const bx = x + i, bz = z + j;
        if (castWorld(w, bx, y + 0.6, bz, 0, -1, 0, this.descent + 0.6, true) !== HIT_STRUCTURE) {
          this.unsafe = true;
          return null;
        }
      }
    }
    const high = Math.max(a.y, y) + 0.03;
    const mx = (x + a.x) / 2, mz = (z + a.z) / 2;
    if (!capsuleFree(w, mx, high, mz, r, h) && (y > a.y || !capsuleFree(w, mx, a.y, mz, r, h))) return null;
    if (y > a.y + stepUp && !capsuleFree(w, a.x, high, a.z, r, h)) return null;
    return { x, y, z, parent: a, cost: a.cost + distance(a, x, z) + (y > a.y + stepUp ? 1 : 0), drop };
  }

  /** null while looking, [] if no exit. Prefer a nearby exit in the direction of the job. */
  slice(): Foot[] | null {
    const until = Math.min(OUT_LIMIT, this.searched + (this.wide ? PER_TICK / 2 : PER_TICK));
    while (this.searched < this.added && this.searched < until) {
      while (!this.queue[this.first]?.length) this.first++;
      const a = this.queue[this.first]!.pop()!;
      this.searched++;
      if (this.best && a.cost > this.best.cost + 3) continue;
      for (const [i, j] of this.directions) {
        // An enormous floor can use up the search budget before the first opening. On
        // another attempt pair straight half-metre steps. Both are checked and walked.
        const stride = this.wide ? 2 : 1;
        let x = a.x + i * CELL * stride, z = a.z + j * CELL * stride;
        const key = this.key(x, a.y, z);
        if (this.seen.has(key)) continue;
        this.seen.add(key);
        let b = this.next(a, a.x + i * CELL, a.z + j * CELL);
        if (!b) continue;
        if (this.wide && !b.drop) {
          b = this.next(b, x, z);
          if (!b) continue;
        }
        x = b.x; z = b.z;
        this.seen.add(this.key(x, b.y, z));
        const left = distance(b, this.gx, this.gz);
        const at = left <= 0.8 && (this.ground && Number.isNaN(this.gy) || Math.abs(this.gy - b.y) < 1);
        const out = this.ground ? distance(b, this.start.x, this.start.z) >= 5 && left + 2 < distance(this.start, this.gx, this.gz)
          : b.y <= groundUnder(this.world.hf, x, z, this.p.radius) + (this.low && distance(this.start, x, z) >= 2 ? 2.5 : 0.5) ||
            (this.launch && openSky(this.world, this.p.radius + 0.55, x, b.y + 0.1, z));
        if (this.exact && b.drop) continue;
        if (this.exact ? left <= .45 && Math.abs(this.gy - b.y) < .5 : b.drop || out || at) {
          // A capsule can balance on the lip of a window even when a moving survivor cannot.
          // Treat a failed landing as an unsuitable exit, never as proof of a sealed room.
          if (!this.exact && this.missed.some(p => Math.abs(p.y - b.y) < 1 && distance(p, b.x, b.z) < 1)) {
            this.unsafe = true;
            if (!b.drop && this.added < OUT_LIMIT) this.enqueue(b);
            continue;
          }
          const price = b.cost + left * 0.55;
          if (price < this.price) {
            this.price = price;
            this.best = b;
          }
        } else if (this.added < OUT_LIMIT) this.enqueue(b);
      }
    }
    if (this.searched < this.added && this.searched < OUT_LIMIT) return null;
    const path: Foot[] = [];
    for (let b = this.best; b; b = b.parent) path.push({ x: b.x, y: b.y, z: b.z });
    return path.reverse();
  }
}

/** Local checks only. Nobody's identity or position is added to what the player knows. */
export function occupied(world: ServerWorld, me: number, x: number, z: number, radius: number): boolean {
  const { ents, dims } = world;
  for (let j = Math.max(0, Math.floor((z - radius) / CHUNK_SIZE)); j < dims.chunksZ && j * CHUNK_SIZE <= z + radius; j++) {
    for (let i = Math.max(0, Math.floor((x - radius) / CHUNK_SIZE)); i < dims.chunksX && i * CHUNK_SIZE <= x + radius; i++) {
      for (let e = ents.chunkHead[j * dims.chunksX + i]!; e >= 0; e = ents.next[e]!) {
        if (e !== me && (ents.flags[e]! & (F_PLAYER | F_ALIVE)) === (F_PLAYER | F_ALIVE) &&
            Math.hypot(ents.x[e]! - x, ents.z[e]! - z) <= radius) return true;
      }
    }
  }
  return false;
}

export function isolated(world: ServerWorld, me: number, x: number, z: number): boolean {
  if (occupied(world, me, x, z, 150)) return false;
  const found = new Found(), store = world.structs;
  const n = store.query(x - 20, z - 20, x + 20, z + 20, found);
  for (let i = 0; i < n; i++) {
    const ref = found.refs[i]!;
    if (store.chunks[ref >>> 16]!.owner[ref & 65535]) return false;
  }
  return true;
}

// Only cache actual ways out, never a blocked door or a guess. Physics and permissions still apply on every step.
const exhausted = new WeakMap<Lead["c"], Foot & { until: number }>();
const missed = new WeakMap<Lead["c"], (Foot & { until: number })[]>();
const exits = new WeakMap<Lead["c"], { path: Foot[]; until: number; stamp: number; suit: boolean; descent: number }>();
function stamp(world: ServerWorld, a: Foot): number {
  return shapeStamp(world, a.x - 64, a.z - 64, a.x + 64, a.z + 64);
}

export class LedOut implements KeySource {
  private search?: FloorSearch;
  path: Foot[] = [];
  index = 1;
  door = -1;
  private last = 0;
  private yaw = 0;
  private move = 0;
  private jump = 0;
  private hover = false;
  private landing = false;
  private readonly p: MoveParams;
  readonly start: Foot;

  private readonly world: ServerWorld;
  private readonly ways: LedWays;
  readonly suit: boolean;
  readonly ground: boolean;
  readonly exact: boolean;
  private readonly descent: number;

  constructor(world: ServerWorld, ways: LedWays, l: Lead,
    suit: boolean, ground: boolean, descent: number, exact = false) {
    this.exact = exact;
    this.descent = descent;
    this.world = world;
    this.ways = ways;
    this.suit = suit;
    this.ground = ground;
    const { ents, reg } = world, e = l.e;
    this.p = reg.tamedMove[ents.kind[e]!]!;
    this.start = { x: ents.x[e]!, y: ents.y[e]!, z: ents.z[e]! };
    this.last = world.tick;
    const saved = exits.get(l.c);
    if (saved && !exact && !ground && !l.closed.size && saved.until > world.tick && saved.suit === suit && descent >= saved.descent) {
      const i = saved.path.findIndex(b => distance(b, this.start.x, this.start.z) < 0.32 && Math.abs(b.y - this.start.y) < 0.2);
      if (i >= 0 && i + 1 < saved.path.length && stamp(world, saved.path[0]!) === saved.stamp) this.path = saved.path.slice(i);
    }
    this.yaw = ents.yaw[e]!;
  }

  private landed(l: Lead, tick: number, x: number, y: number, z: number): boolean {
    const end = this.path.at(-1)!;
    if (!this.exact && !this.ground && y < end.y - this.p.stepUp && Math.abs(this.start.y - y) < this.p.stepUp &&
        distance(this.start, x, z) < 1.25) {
      // We jumped, reached the waypoint in the air and fell straight back into the same room.
      // The next order must search past this ledge instead of starting from the saved approach.
      const avoid = (missed.get(l.c) ?? []).filter(p => p.until > tick);
      avoid.unshift({ ...end, until: tick + 180 * TICK_RATE });
      missed.set(l.c, avoid.slice(0, 8));
      exits.delete(l.c);
    }
    return true;
  }

  get sealed(): boolean {
    return !this.exact && !!this.search && !this.search.wide && !this.ground && !this.search.unsafe && this.search.searched < OUT_LIMIT && !this.path.length;
  }

  advance(l: Lead, tick: number): boolean | null {
    const { ents } = this.world, e = l.e, p = this.p;
    const x = ents.x[e]!, z = ents.z[e]!, y = ents.y[e]!, grounded = !!(ents.flags[e]! & F_GROUNDED);
    this.move = 0;
    if (ents.mode[e] === MODE_SWIM) return true;
    if (tick - this.last > 20 * TICK_RATE) return false;
    if (!this.path.length) {
      if (!grounded) return null;
      if (!this.search) {
        if (!this.exact && !this.ground && this.ways.knows(l.c, e, l.tx, l.gy, l.tz)) return true;
        const constrained = !!(ents.mflags[e]! & (MF_LADEN | MF_NO_JUMP));
        const up = constrained ? p.stepUp : this.suit ? 2 : 0.93 * p.jumpSpeed ** 2 / (2 * p.gravity);
        this.search = new FloorSearch(this.world, this.ways.room(l), { x, y, z }, p, up,
          l.tx, l.tz, l.gy, this.ground, this.suit && l.tryFlight && !l.flew, this.descent, this.exact);
        const last = exhausted.get(l.c);
        this.search.wide = !this.exact && !!last && !this.ground && tick < last.until && distance(last, x, z) < 2 && Math.abs(last.y - y) < 1;
      }
      if (!this.ground) this.search.missed = missed.get(l.c)?.filter(p => p.until > tick) ?? [];
      const answer = this.search.slice();
      if (!answer) return null;
      if (!answer.length) {
        if (!this.exact && !this.ground && this.search.searched >= OUT_LIMIT)
          exhausted.set(l.c, { x, y, z, until: tick + 60 * TICK_RATE });
        return false;
      }
      if (!this.exact && !this.ground && !l.closed.size && answer.every(a => distance(a, x, z) < 60 && this.ways.roomDoor(a, p) < 0)) {
        exits.set(l.c, { path: answer, stamp: stamp(this.world, answer[0]!), until: tick + 60 * TICK_RATE,
          suit: this.suit, descent: this.descent });
      }
      this.path = answer;
      this.last = tick;
    }
    if (!grounded && y < this.path[this.index - 1]!.y - 0.75) this.landing = true;
    if (this.landing) return grounded ? this.landed(l, tick, x, y, z) : null;
    while (this.index < this.path.length) {
      const b = this.path[this.index]!;
      if (distance(b, x, z) > (this.index === this.path.length - 1 ? 0.12 : 0.29) || y < b.y - p.stepUp) break;
      this.index++;
      this.last = tick;
    }
    if (this.index === this.path.length) {
      if (!grounded) this.landing = true;
      return grounded ? true : null;
    }
    if (tick - this.last > 2 * TICK_RATE) {
      exits.delete(l.c);
      return false;
    }
    const b = this.path[this.index]!;
    for (let i = this.index; i < Math.min(this.index + 3, this.path.length); i++) {
      const a = this.path[i]!;
      if (distance(a, x, z) > 1.25) break;
      this.door = this.ways.roomDoor(a, p);
      if (this.door >= 0) return null;
      if (grounded && a.y > y + p.stepUp && tick >= this.jump) {
        if (this.suit && ents.jetSpent[e]! > JET_CAPACITY * 0.6) return null;
        this.jump = tick + Math.ceil(0.7 * TICK_RATE);
        this.hover = this.suit;
      }
    }
    if (grounded && tick > this.jump - 0.5 * TICK_RATE) this.hover = false;
    this.yaw = Math.round(Math.atan2(b.x - x, b.z - z) * 32768 / Math.PI) & 0xffff;
    this.move = !this.ground && !this.suit && this.index + 2 >= this.path.length ? 65 : 127;
    return null;
  }

  keys(l: Lead, tick: number, keys: LedKeys): void {
    keys.yaw = this.yaw;
    keys.moveX = keys.pitch = 0;
    keys.moveZ = this.move;
    keys.buttons = 0;
    const { vx, vy, vz } = l.c.body;
    if (this.landing || !this.path.length) {
      if (this.suit && (vy < -5 || Math.hypot(vx, vz) > 1.5)) keys.buttons = BTN_JUMP | BTN_SPRINT;
    } else if (tick + Math.ceil(0.7 * TICK_RATE) === this.jump) keys.buttons = BTN_JUMP;
    else if (this.hover) {
      const b = this.path[this.index]!, y = this.world.ents.y[l.e]!;
      keys.buttons = BTN_JUMP | (y + Math.max(vy, 0) ** 2 / 40 < b.y + 0.12 ? 0 : BTN_SPRINT);
    }
  }

  stop(): void {}
}
