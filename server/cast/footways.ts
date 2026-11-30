// Walkers borrow the sliced route grid only when turret coverage cuts across their normal walk.
import { GridSearch } from "./drive.ts";
import type { CastPoint, CastWorld } from "./world.ts";

type Exposure = (from: CastPoint, to?: CastPoint) => number;
type Leg = CastPoint | "wait" | null;
const CELL = 6, MARGIN = 144, MAX_CELLS = 48_000;
const SLICE = 24, PER_TICK = 72, SEARCHES = 4;
const distance = (a: CastPoint, b: CastPoint) => Math.hypot(a.x - b.x, a.z - b.z);

interface Walk {
  goal: CastPoint;
  probe: number;
  route?: CastPoint[];
  next: number;
  seek?: { grid: GridSearch; at(i: number): CastPoint };
}

function dry(w: CastWorld, x: number, z: number, radius: number): boolean {
  return w.ground(x, z) >= 0 && w.water(x, z) <= 0.2 && !w.blocked(x, z, radius);
}

function open(w: CastWorld, a: CastPoint, b: CastPoint, radius: number): boolean {
  const steps = Math.max(1, Math.ceil(distance(a, b) / 1.5));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    if (!dry(w, a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t, radius)) return false;
  }
  return true;
}

/** A trapped walker picks a clear stretch along which its exposure falls. */
export function wayOut(w: CastWorld, at: CastPoint, risk: number, exposure: Exposure, radius: number): CastPoint | null {
  let best: CastPoint | null = null, least = risk;
  for (const reach of [8, 20]) {
    for (let k = 0; k < 12; k++) {
      const angle = 2 * Math.PI * k / 12;
      const to = { x: at.x + Math.cos(angle) * reach, z: at.z + Math.sin(angle) * reach };
      const depth = exposure(to);
      if (depth >= least || !open(w, at, to, radius) || exposure(at, to) > risk + 0.01) continue;
      best = to;
      least = depth;
    }
    if (best) break;
  }
  return best;
}

export class Footways {
  private readonly walks = new Map<number, Walk>();
  private searching = 0;
  private tick = -1;
  private left = 0;

  forget(pid: number): void {
    if (this.walks.get(pid)?.seek) this.searching--;
    this.walks.delete(pid);
  }

  detouring(pid: number): boolean {
    const walk = this.walks.get(pid);
    return !!walk && (walk.probe < 0 || !!walk.route);
  }

  /** A waypoint, a wait for the shared search budget, or a refusal of this trip. */
  next(w: CastWorld, pid: number, from: CastPoint, goal: CastPoint, tick: number, exposure: Exposure, radius: number): Leg {
    let walk = this.walks.get(pid);
    if (!walk || distance(walk.goal, goal) > 1) {
      this.forget(pid);
      this.walks.set(pid, walk = { goal, probe: 0, next: 0 });
    }
    if (walk.route) {
      while (walk.next < walk.route.length && distance(from, walk.route[walk.next]!) < 1.2) walk.next++;
      const next = walk.route[walk.next] ?? goal;
      if (exposure(from, next) === 0) return next;
      delete walk.route;
      walk.probe = 0;
    }
    if (walk.probe >= 0) {
      if (tick < walk.probe) return goal;
      if (exposure(from, goal) === 0) {
        walk.probe = tick + Math.max(1, Math.floor(w.rate / 3));
        return goal;
      }
      if (exposure(goal) > 0) return null;
      walk.probe = -1;
    }
    if (this.tick !== tick) {
      this.tick = tick;
      this.left = PER_TICK;
    }
    if (this.left <= 0) return "wait";
    if (!walk.seek) {
      if (this.searching >= SEARCHES) return "wait";
      const seek = this.search(w, from, goal, exposure, radius);
      if (!seek) return null;
      walk.seek = seek;
      this.searching++;
    }
    const { grid, at } = walk.seek, before = grid.looked;
    const done = grid.run(Math.min(SLICE, this.left));
    this.left -= grid.looked - before;
    if (!done) return "wait";
    delete walk.seek;
    this.searching--;
    const path = grid.path();
    if (!path) return null;
    walk.route = path.slice(1).map(at);
    walk.next = 0;
    const next = walk.route[0] ?? goal;
    return exposure(from, next) === 0 ? next : null;
  }

  private search(w: CastWorld, from: CastPoint, goal: CastPoint, exposure: Exposure, radius: number) {
    const x0 = Math.max(0, Math.min(from.x, goal.x) - MARGIN), z0 = Math.max(0, Math.min(from.z, goal.z) - MARGIN);
    const cols = 1 + Math.ceil((Math.min(w.sizeX, Math.max(from.x, goal.x) + MARGIN) - x0) / CELL);
    const rows = 1 + Math.ceil((Math.min(w.sizeZ, Math.max(from.z, goal.z) + MARGIN) - z0) / CELL);
    if (cols * rows > MAX_CELLS) return null;
    const index = (p: CastPoint) => Math.round((p.z - z0) / CELL) * cols + Math.round((p.x - x0) / CELL);
    const start = index(from), end = index(goal);
    if (start === end) return null;
    const at = (i: number): CastPoint => i === start ? from : i === end ? goal : { x: x0 + i % cols * CELL, z: z0 + Math.floor(i / cols) * CELL };
    const cost = (i: number) => {
      const p = at(i);
      return dry(w, p.x, p.z, radius) && exposure(p) === 0 ? 1 : Infinity;
    };
    const edge = (a: number, b: number) => open(w, at(a), at(b), radius) && exposure(at(a), at(b)) === 0;
    return { grid: new GridSearch(cols, rows, start, end, cost, true, edge), at };
  }
}
