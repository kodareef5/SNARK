// Where a flying creature goes for a place, as whoever sets its course finds it (server/courses.ts, the lab): somewhere to
// come down at the place, or a height to hold over it, and the way there round or over what stands between, as way points
// for the pilot. The pilot looks a second ahead; a cliff seventy metres tall or a wood is found here, once a leg, as a
// walker's way is found before it walks. Nothing here moves a body.

import { WORLD_MAX_Y } from "../coords.ts";
import { GATE_LAND, GATE_PASS, GATE_STOP, type Course } from "./course.ts";
import { capsuleFree, groundUnder, type CollisionWorld } from "../world/collide.ts";
import { castWorld, HIT_NODE, rayHit } from "../world/ray.ts";

/** The most metres above the ground a place to land is looked for from; and over a place with nowhere to land, how high it holds. */
const LAND_LOOK = 200;
export const HOLD_OVER = 3;
/** The least upward part of a face's normal it comes down on; metres of open air kept above a place to land. */
const FLOOR = 0.7, SHAFT = 12;
/** Metres over a landing it makes for before coming down (the craft's own approach, shared/flight/creature.ts). */
const APPROACH = 2;
/** Metres kept clear round the body on the way, and over the tops it goes over. */
const MARGIN = 2, OVER = 4;
/** Metres between the columns it looks along the way at, and between the ways round it tries; the farthest it goes round. */
const STEP = 2, AROUND = 6, AROUND_MOST = 160;
/** Half the width and the height of the opening a way point is flown through. */
const WAY_WIDE = 3, WAY_HIGH = 2;
/** Metres on from where it stands that a way point straight up from it is put. */
const UP_ON = 1.5;

/** Where a flyer comes down for a point: a place to land and its height, or the height of what is there to hold over. */
export interface Landing {
  land: boolean;
  x: number;
  y: number;
  z: number;
}

/**
 * Where a flyer of radius `r` and height `h` comes down for the point (x, z): the top of what is there seen from the sky,
 * turned up, with room and open air over it, at the point or within `radius` of it; else (`land` false) the height of what
 * it holds over: a tree's crown, water, a wall's edge. `out` is filled and returned.
 */
export function landing(w: CollisionWorld, x: number, z: number, radius: number, r: number, h: number, out: Landing): Landing {
  let top = groundUnder(w.hf, x, z, r);
  for (let k = 0; k <= (radius > 0 ? 8 : 0); k++) {
    const a = (k / 8) * 2 * Math.PI, d = k === 0 ? 0 : Math.min(radius, 2 * r) * 0.6;
    const px = x + Math.sin(a) * d, pz = z + Math.cos(a) * d;
    const from = Math.min(WORLD_MAX_Y - 1, groundUnder(w.hf, px, pz, r) + LAND_LOOK);
    if (castWorld(w, px, from, pz, 0, -1, 0, LAND_LOOK + 1, true) === 0) continue;
    const y = from - rayHit.t;
    if (k === 0) top = y;
    if (rayHit.kind === HIT_NODE || rayHit.ny < FLOOR || w.hf.waterAt(px, pz) > y) continue;
    let open = true;
    for (let up = 0.05; up < SHAFT && open; up += h) open = capsuleFree(w, px, y + up, pz, r, h);
    if (!open) continue;
    out.land = true;
    out.x = px;
    out.y = y;
    out.z = pz;
    return out;
  }
  out.land = false;
  out.x = x;
  out.y = Math.max(top, w.hf.waterAt(x, z));
  out.z = z;
  return out;
}

/** Whether a body of radius `r` and height `h` with its middle moving from (x0, y0, z0) to (x1, y1, z1) clears what stands. */
export function clearWay(w: CollisionWorld, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r: number, h: number): boolean {
  const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (d < 0.1) return true;
  const ux = dx / d, uy = dy / d, uz = dz / d, l = Math.sqrt(ux * ux + uz * uz);
  // Across the way, level: its side.
  const sx = l > 1e-6 ? -uz / l : 1, sz = l > 1e-6 ? ux / l : 0, side = r + MARGIN, up = h * 0.5 - 0.15;
  for (let k = 0; k < 5; k++) {
    const ox = k === 1 ? sx * side : k === 2 ? -sx * side : 0, oz = k === 1 ? sz * side : k === 2 ? -sz * side : 0;
    const oy = k === 3 ? up : k === 4 ? -up : 0;
    if (castWorld(w, x0 + ox, y0 + oy, z0 + oz, ux, uy, uz, d, true) !== 0) return false;
  }
  return true;
}

/** The highest top of what stands at (x, z) and a body's width about it, seen from the sky. */
function topAt(w: CollisionWorld, x: number, z: number, r: number): number {
  let top = groundUnder(w.hf, x, z, r);
  const from = Math.min(WORLD_MAX_Y - 1, top + LAND_LOOK);
  for (let k = 0; k < 5; k++) {
    const px = x + (k === 1 ? r : k === 2 ? -r : 0), pz = z + (k === 3 ? r : k === 4 ? -r : 0);
    if (castWorld(w, px, from, pz, 0, -1, 0, from - top + LAND_LOOK, true) !== 0 && from - rayHit.t > top) top = from - rayHit.t;
  }
  return top;
}

/**
 * Way points (their middles, as x, y, z in `out`) for a flyer of radius `r` and height `h` from feet (x0, y0, z0) to the
 * place it comes in over, (x1, y1, z1) its feet there: none where the straight way is clear, else over what stands or
 * round it, whichever is the shorter way. Returns how many.
 */
export function flightRoute(w: CollisionWorld, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r: number, h: number, out: number[]): number {
  out.length = 0;
  const sy = y0 + h * 0.5, tx = x1, ty = y1 + APPROACH + h * 0.5, tz = z1;
  if (clearWay(w, x0, sy, z0, tx, ty, tz, r, h)) return 0;
  const dx = tx - x0, dz = tz - z0, d = Math.sqrt(dx * dx + dz * dz) || 1, ux = dx / d, uz = dz / d;
  // Along the straight way: where what stands rises over the line, and how high it all is.
  let first = -1, last = -1, high = -Infinity;
  for (let s = 0; s <= d; s += STEP) {
    const px = x0 + ux * s, pz = z0 + uz * s, line = sy + ((ty - sy) * s) / d;
    const top = topAt(w, px, pz, r + MARGIN) + h * 0.5 + OVER;
    if (top > line) {
      if (first < 0) first = s;
      last = s;
    }
    if (top > high) high = top;
  }
  if (first < 0) {
    first = 0;
    last = d;
  }
  let best = Infinity;
  // Over: up to a height above it all, as late as the climb is clear, and down as early as the descent is.
  const y = Math.max(high, sy, ty);
  let ax = NaN, az = NaN, bx = NaN, bz = NaN;
  for (let s = first; s >= 0; s -= STEP * 2) {
    // Straight up where it stands, the way point a little on, so that going on through it crosses its face.
    const px = x0 + ux * Math.max(s, UP_ON), pz = z0 + uz * Math.max(s, UP_ON);
    if (clearWay(w, x0, sy, z0, px, y, pz, r, h)) {
      ax = px;
      az = pz;
      break;
    }
  }
  for (let s = last; s <= d; s += STEP * 2) {
    const px = x0 + ux * s, pz = z0 + uz * s;
    if (clearWay(w, px, y, pz, tx, ty, tz, r, h)) {
      bx = px;
      bz = pz;
      break;
    }
  }
  if (ax !== ax && clearWay(w, x0, sy, z0, x0, y, z0, r, h)) {
    ax = x0 + ux * UP_ON;
    az = z0 + uz * UP_ON;
  }
  if (bx !== bx) {
    bx = tx;
    bz = tz;
  }
  if (ax === ax && clearWay(w, ax, y, az, bx, y, bz, r, h)) {
    best = Math.hypot(ax - x0, y - sy, az - z0) + Math.hypot(bx - ax, bz - az) + Math.hypot(tx - bx, ty - y, tz - bz);
    out.push(ax, y, az, bx, y, bz);
  }
  // Round: to one side of the straight way at its middle, or past both ends of what stands, the nearer it fits.
  const mid = (first + last) / 2, my = (sy + ty) / 2;
  for (let side = -1; side <= 1; side += 2) {
    for (let off = AROUND; off <= AROUND_MOST; off += AROUND) {
      const lx = -uz * off * side, lz = ux * off * side;
      const px = x0 + ux * mid + lx, pz = z0 + uz * mid + lz;
      const one = Math.hypot(px - x0, my - sy, pz - z0) + Math.hypot(tx - px, ty - my, tz - pz);
      if (one >= best) break;
      if (clearWay(w, x0, sy, z0, px, my, pz, r, h) && clearWay(w, px, my, pz, tx, ty, tz, r, h)) {
        best = one;
        out.length = 0;
        out.push(px, my, pz);
        break;
      }
      const p1x = x0 + ux * first + lx, p1z = z0 + uz * first + lz, p2x = x0 + ux * last + lx, p2z = z0 + uz * last + lz;
      const two = Math.hypot(p1x - x0, my - sy, p1z - z0) + Math.hypot(p2x - p1x, p2z - p1z) + Math.hypot(tx - p2x, ty - my, tz - p2z);
      if (two < best && clearWay(w, x0, sy, z0, p1x, my, p1z, r, h) && clearWay(w, p1x, my, p1z, p2x, my, p2z, r, h) && clearWay(w, p2x, my, p2z, tx, ty, tz, r, h)) {
        best = two;
        out.length = 0;
        out.push(p1x, my, p1z, p2x, my, p2z);
        break;
      }
    }
  }
  return out.length / 3;
}

const spot: Landing = { land: false, x: 0, y: 0, z: 0 };
const way: number[] = [];

/**
 * Sets `c` to take a flyer of radius `r` and height `h` from feet (x0, y0, z0) to the point (x, z): by way points where
 * the straight way is not clear, then down onto the place to land within `radius` of the point, or holding over it where
 * there is none. Returns whether it lands.
 */
export function flyTo(c: Course, w: CollisionWorld, x0: number, y0: number, z0: number, x: number, z: number, radius: number, r: number, h: number): boolean {
  const at = landing(w, x, z, radius, r, h, spot);
  const feet = at.land ? at.y : at.y + HOLD_OVER - APPROACH;
  const n = flightRoute(w, x0, y0, z0, at.x, feet, at.z, r, h, way);
  c.clear();
  // Way points are gates flown through, so that the rest of the way counts from each.
  for (let i = 0; i < n; i++) c.add(GATE_PASS, way[3 * i]!, way[3 * i + 1]!, way[3 * i + 2]!, 0, 1, WAY_WIDE, WAY_HIGH, 0);
  if (at.land) c.add(GATE_LAND, at.x, at.y, at.z, 0, 1, radius, 2, radius);
  else c.add(GATE_STOP, at.x, at.y + h * 0.5 + HOLD_OVER, at.z, 0, 1, radius, 2, Math.max(1.5, radius));
  c.faceAlong(x0, z0);
  // Past a way point's face beside, over or under its opening, it goes back round to it.
  c.backPast = true;
  return at.land;
}
