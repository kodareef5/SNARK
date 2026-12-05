// Whether a dish sees the sky (server/sky.ts is the weather). Nine rays from its top: one straight up and eight round it
// at 10 degrees, 60 m, through pieces of every owner and the ground; a Tek shield is no piece and blocks nothing. Trees
// block it by a canopy test that answers alike whether their chunk is loaded or not.
//
// Nothing here runs per tick while nothing changes. A dish is indexed by the chunks its cone stands over; a change of shape
// there queues it, and the queue is worked within a budget a tick. A lit dish asks of its trees every five minutes by a
// deadline, and one on a moving base at most once a second.

import { CHUNK_SIZE, TICK_RATE } from "../shared/coords.ts";
import type { DeadlineHeap } from "../shared/sim/schedule.ts";
import { capsuleBox } from "../shared/world/collide.ts";
import { HIT_NONE, castWorld } from "../shared/world/ray.ts";
import { Found } from "../shared/world/structures.ts";
import { Signal } from "./signal.ts";
import type { ServerWorld } from "./world.ts";

/** Metres the rays reach: what a flyer needs open to take off (server/behavior.ts OPEN_SKY). */
export const SKY_REACH = 60;
/** The ring's lean from straight up, in degrees, and how many of its eight rays must be clear. */
export const SKY_LEAN = 10;
export const RING_NEEDS = 6;
/** Milliseconds a tick works the queue for, once one dish is checked. */
export const SKY_MS = 0.25;
/** Ticks between tree checks of a lit dish, and the least between two checks of one that moves. */
export const TREE_TICKS = 5 * 60 * TICK_RATE;
export const MOVE_TICKS = TICK_RATE;
/** The canopy test round a dish's top: its radius and height, as the supply drop's (server/supply/ground.ts). */
const GROWTH = 2.5;
const CANOPY = 30;

/** What the sky over a dish is: open, how many of the nine rays are clear, which of the ring's are blocked, and trees over it. */
export interface SkyAnswer {
  open: boolean;
  /** 0 to 9. */
  clear: number;
  /** Bit k set where the ray leaning toward heading k * 45 degrees (0 north, clockwise) is blocked. */
  sides: number;
  trees: boolean;
}

const LEAN = (SKY_LEAN * Math.PI) / 180;
/** The ring's directions: north is +z and east is -x (shared/world/coords.ts mapU, mapV). */
const RING: readonly (readonly [number, number, number])[] = Array.from({ length: 8 }, (_, k) => {
  const h = (k * Math.PI) / 4;
  return [-Math.sin(h) * Math.sin(LEAN), Math.cos(LEAN), Math.cos(h) * Math.sin(LEAN)] as const;
});
/** Metres the cone reaches sideways at its top. */
const SPREAD = SKY_REACH * Math.sin(LEAN) + 0.5;
const found = new Found();
/** Rays cast by every skyAt in the process, for tests and the bench. */
export const skyRays = { n: 0 };

/** Whether a node stands in the canopy over (x, y, z): loaded ones by the store, the rest as the map places them. */
function treesOver(world: ServerWorld, x: number, y: number, z: number): boolean {
  const nodes = world.nodes;
  if (nodes) {
    const reach = GROWTH + 8;
    const n = nodes.query(x - reach, z - reach, x + reach, z + reach, found, y, y + CANOPY);
    for (let i = 0; i < n; i++) if (capsuleBox(nodes, found.refs[i]!, x, y, z, GROWTH, CANOPY, 0)) return true;
  }
  return world.unloaded?.meets(x, y, z, GROWTH, CANOPY) ?? false;
}

/**
 * The sky over the point (x, y, z), a dish's top, leaving out the piece `skipRef`. Where nothing built stands higher within
 * the cone and the ground under its rim is lower, it is open with no ray cast.
 */
export function skyAt(world: ServerWorld, x: number, y: number, z: number, skipRef = -1, out: SkyAnswer = { open: false, clear: 0, sides: 0, trees: false }): SkyAnswer {
  const trees = treesOver(world, x, y, z);
  const { hf, structs } = world;
  let ground = hf.heightAt(x, z);
  for (const [dx, , dz] of RING) {
    const s = SKY_REACH / Math.cos(LEAN);
    ground = Math.max(ground, hf.heightAt(x + dx * s * 0.5, z + dz * s * 0.5), hf.heightAt(x + dx * s, z + dz * s));
  }
  let clear = 9, sides = 0;
  if (structs.topIn(x - SPREAD, z - SPREAD, x + SPREAD, z + SPREAD) > y + 0.01 || ground > y) {
    const bare = { hf, structs };
    const oy = y + 0.01;
    skyRays.n += 9;
    clear = castWorld(bare, x, oy, z, 0, 1, 0, SKY_REACH, true, skipRef) === HIT_NONE ? 1 : 0;
    const middle = clear === 1;
    for (let k = 0; k < 8; k++) {
      const [dx, dy, dz] = RING[k]!;
      if (castWorld(bare, x, oy, z, dx, dy, dz, SKY_REACH, true, skipRef) === HIT_NONE) clear++;
      else sides |= 1 << k;
    }
    out.open = middle && clear - 1 >= RING_NEEDS && !trees;
  } else out.open = !trees;
  out.clear = clear;
  out.sides = sides;
  out.trees = trees;
  return out;
}

/** A dish watched: where it stands (a structure ref, -1 while it stands nowhere), whether it is lit, and its last answer. */
interface Dish {
  readonly id: number;
  readonly at: () => number;
  readonly lit: () => boolean;
  ref: number;
  chunks: number[];
  answer: SkyAnswer | null;
  checkedAt: number;
  movedAt: number;
  /** The tick its tree deadline is set for, 0 for none; and a held recheck of one that moves. */
  treeDue: number;
  moveDue: number;
}

export class OpenSky {
  /** A dish's answer changed, or came for the first time. */
  readonly onSky = new Signal<[id: number, answer: SkyAnswer]>();
  /** Checks made, for tests and the bench. */
  checks = 0;
  /** Last tick's work: milliseconds and checks. */
  readonly stats = { ms: 0, checks: 0 };
  private readonly world: ServerWorld;
  private readonly deadlines: DeadlineHeap;
  private readonly dishes = new Map<number, Dish>();
  private readonly byChunk = new Map<number, Set<number>>();
  private readonly queue = new Set<number>();
  private readonly treeKind: number;
  private readonly moveKind: number;

  constructor(world: ServerWorld, deadlines: DeadlineHeap) {
    this.world = world;
    this.deadlines = deadlines;
    this.treeKind = deadlines.kind("sky-trees", (id, stamp) => {
      const d = this.dishes.get(id);
      if (d && d.treeDue === stamp) {
        d.treeDue = 0;
        if (d.lit()) this.queue.add(id);
      }
    });
    this.moveKind = deadlines.kind("sky-moved", (id, stamp) => {
      const d = this.dishes.get(id);
      if (d && d.moveDue === stamp) {
        d.moveDue = 0;
        this.queue.add(id);
      }
    });
    world.structs.onShape.push((chunk) => {
      const ids = this.byChunk.get(chunk);
      if (ids) for (const id of ids) this.ask(this.dishes.get(id)!);
    });
    world.structs.onFrameMoved.on((_gid, refs) => {
      for (const d of this.dishes.values()) {
        if (!refs.has(d.ref)) continue;
        d.movedAt = world.tick;
        d.ref = d.at();
        this.index(d);
        this.ask(d);
      }
    });
  }

  /** Watches a dish: it is checked at once, in the next step. */
  watch(id: number, at: () => number, lit: () => boolean): void {
    this.unwatch(id);
    const d: Dish = { id, at, lit, ref: at(), chunks: [], answer: null, checkedAt: -Infinity, movedAt: -Infinity, treeDue: 0, moveDue: 0 };
    this.dishes.set(id, d);
    this.index(d);
    this.queue.add(id);
  }

  unwatch(id: number): void {
    const d = this.dishes.get(id);
    if (!d) return;
    this.dishes.delete(id);
    this.queue.delete(id);
    for (const c of d.chunks) this.byChunk.get(c)?.delete(id);
  }

  /** Checks a dish again in the next step: it was lit, or set down again. */
  recheck(id: number): void {
    const d = this.dishes.get(id);
    if (!d) return;
    const ref = d.at();
    if (ref !== d.ref) {
      d.ref = ref;
      this.index(d);
    }
    this.queue.add(id);
  }

  /** A dish's last answer, or null before its first check. */
  answer(id: number): SkyAnswer | null {
    return this.dishes.get(id)?.answer ?? null;
  }

  get watched(): number {
    return this.dishes.size;
  }

  /** Works the queue while the tick's time lasts. */
  step(): void {
    if (this.queue.size === 0) {
      this.stats.ms = this.stats.checks = 0;
      return;
    }
    const began = performance.now();
    let n = 0;
    for (const id of this.queue) {
      if (n > 0 && performance.now() - began >= SKY_MS) break;
      this.queue.delete(id);
      const d = this.dishes.get(id);
      if (d) {
        this.check(d);
        n++;
      }
    }
    this.stats.checks = n;
    this.stats.ms = performance.now() - began;
  }

  /** Queues a dish, or holds one that moved within the last second to a second after its last check. */
  private ask(d: Dish): void {
    const tick = this.world.tick;
    if (tick - d.movedAt < MOVE_TICKS && tick - d.checkedAt < MOVE_TICKS) {
      if (d.moveDue === 0) {
        d.moveDue = d.checkedAt + MOVE_TICKS;
        this.deadlines.push(d.moveDue, this.moveKind, d.id, d.moveDue);
      }
      return;
    }
    this.queue.add(d.id);
  }

  private check(d: Dish): void {
    const { world } = this;
    const ref = d.at();
    if (ref !== d.ref) {
      d.ref = ref;
      this.index(d);
    }
    if (ref < 0) return;
    const t = world.structs.chunks[ref >>> 16]!, slot = ref & 65535, kind = t.kind[slot]!;
    const was = d.answer;
    const now = skyAt(world, t.x[slot]!, t.y[slot]! + world.structs.top[kind]!, t.z[slot]!, ref);
    this.checks++;
    d.checkedAt = world.tick;
    d.answer = now;
    if (d.lit() && d.treeDue === 0) {
      d.treeDue = world.tick + TREE_TICKS;
      this.deadlines.push(d.treeDue, this.treeKind, d.id, d.treeDue);
    }
    if (!was || was.open !== now.open || was.clear !== now.clear || was.sides !== now.sides || was.trees !== now.trees) this.onSky.emit(d.id, now);
  }

  /** Files a dish under the chunks its cone stands over. */
  private index(d: Dish): void {
    for (const c of d.chunks) this.byChunk.get(c)?.delete(d.id);
    d.chunks.length = 0;
    const ref = d.ref;
    const t = ref >= 0 ? this.world.structs.chunks[ref >>> 16] : undefined;
    if (!t) return;
    const { dims } = this.world;
    const x = t.x[ref & 65535]!, z = t.z[ref & 65535]!;
    const x0 = Math.max(0, Math.floor((x - SPREAD) / CHUNK_SIZE)), x1 = Math.min(dims.chunksX - 1, Math.floor((x + SPREAD) / CHUNK_SIZE));
    const z0 = Math.max(0, Math.floor((z - SPREAD) / CHUNK_SIZE)), z1 = Math.min(dims.chunksZ - 1, Math.floor((z + SPREAD) / CHUNK_SIZE));
    for (let cz = z0; cz <= z1; cz++) {
      for (let cx = x0; cx <= x1; cx++) {
        const c = cz * dims.chunksX + cx;
        d.chunks.push(c);
        let ids = this.byChunk.get(c);
        if (!ids) this.byChunk.set(c, (ids = new Set()));
        ids.add(d.id);
      }
    }
  }
}
