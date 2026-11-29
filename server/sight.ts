// What of a base a stranger can see into: the rooms an eye reaches through the base's open portals (a window, an open
// doorway, a hatch, a breach) with a line of sight, rough and forgiving. Which way the eye looks is not asked: turning is
// instant and the client says where it looks, so the eye's place and what stands in the way decide. A trusted eye (the
// base's tribe, an admin) sees every room; an eye in a room sees that room. Errors go toward seen: a line that grazes a
// joint passes, an eye a few metres from an open portal sees through it whatever the line says.

import { CHUNK_SIZE } from "../shared/coords.ts";
import type { CollisionWorld } from "../shared/world/collide.ts";
import type { BaseRegions, Portal } from "../shared/world/lattice/regions.ts";
import { OUTSIDE } from "../shared/world/lattice/regions.ts";
import { HIT_NONE, HIT_STRUCTURE, castWorld, rayHit } from "../shared/world/ray.ts";

/** Metres an eye sees a portal from at most: the reach of a session's chunks and a chunk more. */
export const SIGHT_REACH = 4 * CHUNK_SIZE;
/** Metres from an open portal's middle within which an eye on its outer side always sees through it. */
export const SIGHT_NEAR = 6;
/** Portals deep a line may pass through: out of one room into the next. */
const DEPTH_MOST = 3;
/** Metres a portal's quad is grown for a line passing through it, and the line is stopped short of its end. */
const THROUGH_PAD = 0.3;
const SHORT = 0.35;
/** Of a portal's half sides, where its four corner samples stand. */
const CORNER = 0.6;
/** Metres from a portal within which a second eye (a camera over the shoulder) is tried where the first sees nothing. */
export const CAMERA_NEAR = 30;
/** Times a line goes on past a piece it may see through: a portal's own frame, a door's leaf. */
const PASSES_MOST = 4;

/** An eye: its place in metres, and whether it sees everything (its tribe's base, an admin). */
export interface Eye {
  x: number;
  y: number;
  z: number;
}

/** What a line may see through: the pieces of the portals it passes and of a door's leaf. */
export interface SeeThrough {
  (ref: number): boolean;
}

/** Counts of the last answers, for the bench. */
export const sightStats = { lines: 0, near: 0, bases: 0 };

const samples = new Float64Array(15);

/** The five points of a portal a line is drawn to: its middle and its corners drawn in. */
function pointsOf(p: Portal): Float64Array {
  let k = 0;
  for (const [a, b] of [[0, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
    samples[k++] = p.cx + (p.ux * a * p.hu + p.vx * b * p.hv) * CORNER;
    samples[k++] = p.cy + (p.uy * a * p.hu + p.vy * b * p.hv) * CORNER;
    samples[k++] = p.cz + (p.uz * a * p.hu + p.vz * b * p.hv) * CORNER;
  }
  return samples;
}

/** Whether the line from `e` to (x, y, z) passes through portal `q`'s quad, grown a little. */
function through(e: Eye, x: number, y: number, z: number, q: Portal): boolean {
  const dx = x - e.x, dy = y - e.y, dz = z - e.z;
  const across = dx * q.nx + dy * q.ny + dz * q.nz;
  if (Math.abs(across) < 1e-9) return false;
  const t = ((q.cx - e.x) * q.nx + (q.cy - e.y) * q.ny + (q.cz - e.z) * q.nz) / across;
  if (t < 0 || t > 1) return false;
  const px = e.x + dx * t - q.cx, py = e.y + dy * t - q.cy, pz = e.z + dz * t - q.cz;
  return Math.abs(px * q.ux + py * q.uy + pz * q.uz) <= q.hu + THROUGH_PAD && Math.abs(px * q.vx + py * q.vy + pz * q.vz) <= q.hv + THROUGH_PAD;
}

export class Sight {
  private readonly world: CollisionWorld;
  /** Whether a line passes a structure it meets: a portal's own piece, a leaf. */
  passes: SeeThrough;

  constructor(world: CollisionWorld, passes: SeeThrough) {
    this.world = world;
    this.passes = passes;
  }

  /** Whether nothing stands between `e` and (x, y, z) but what a line may see through. */
  clear(e: Eye, x: number, y: number, z: number, portal: number): boolean {
    const dx = x - e.x, dy = y - e.y, dz = z - e.z, d = Math.hypot(dx, dy, dz);
    if (d <= SHORT) return true;
    const ux = dx / d, uy = dy / d, uz = dz / d;
    let from = 0;
    sightStats.lines++;
    for (let k = 0; k <= PASSES_MOST; k++) {
      const hit = castWorld(this.world, e.x + ux * from, e.y + uy * from, e.z + uz * from, ux, uy, uz, d - SHORT - from);
      if (hit === HIT_NONE) return true;
      if (hit !== HIT_STRUCTURE || !(rayHit.ref === portal || this.passes(rayHit.ref))) return false;
      from += rayHit.t + 0.05;
      if (from >= d - SHORT) return true;
    }
    return false;
  }

  /** Whether `e` sees through portal `p` from the side of `side`, along a line through every portal of `chain`. */
  looks(e: Eye, p: Portal, side: number, chain: readonly Portal[]): boolean {
    const off = (e.x - p.cx) * p.nx + (e.y - p.cy) * p.ny + (e.z - p.cz) * p.nz;
    // An eye on the portal's plane, or a hair past it, counts as on either side.
    if (p.front === side ? off < -0.05 : off > 0.05) return false;
    const far = Math.hypot(e.x - p.cx, e.y - p.cy, e.z - p.cz);
    if (far > SIGHT_REACH) return false;
    if (far <= SIGHT_NEAR && chain.length === 0) {
      sightStats.near++;
      return true;
    }
    const pts = pointsOf(p);
    for (let k = 0; k < 15; k += 3) {
      const x = pts[k]!, y = pts[k + 1]!, z = pts[k + 2]!;
      if (!chain.every((q) => through(e, x, y, z, q))) continue;
      if (this.clear(e, x, y, z, p.ref)) return true;
    }
    return false;
  }

  /**
   * The rooms of base `b` eye `e` sees into, a 1 a room, into `out` (grown as needed), which it returns. From outside air
   * the eye looks through every open portal it can see; from a room it is in, the same from there. A `camera` is tried
   * too at a portal CAMERA_NEAR from it, which sees over a sill the eye does not.
   */
  rooms(e: Eye, b: BaseRegions, out: Uint8Array, camera: Eye | null = null): Uint8Array {
    sightStats.bases++;
    if (out.length < b.rooms) out = new Uint8Array(Math.max(b.rooms, out.length * 2));
    out.fill(0, 0, b.rooms);
    const start = b.roomAt(e.x, e.y, e.z);
    if (start !== OUTSIDE) out[start] = 1;
    const seenOutside = { yes: start === OUTSIDE };
    const queue: { side: number; chain: Portal[] }[] = [{ side: start, chain: [] }];
    while (queue.length > 0) {
      const { side, chain } = queue.shift()!;
      for (const p of b.portals) {
        if (!p.open || (p.front !== side && p.back !== side) || chain.includes(p)) continue;
        const other = p.front === side ? p.back : p.front;
        if (other === OUTSIDE ? seenOutside.yes : out[other] === 1) continue;
        const near = camera !== null && Math.hypot(camera.x - p.cx, camera.y - p.cy, camera.z - p.cz) <= CAMERA_NEAR;
        if (!this.looks(e, p, side, chain) && !(near && this.looks(camera!, p, side, chain))) continue;
        if (other === OUTSIDE) seenOutside.yes = true;
        else out[other] = 1;
        if (chain.length + 1 < DEPTH_MOST) queue.push({ side: other, chain: [...chain, p] });
      }
    }
    return out;
  }
}
