// The plane a blade cuts a tree on (planning/workstreams/tree-cut.md, "The blade"). From where a blade was a tick ago and
// where it is now, and a tree's row, it gives the cut's word (nodes.ts cutWord). The server's blows call it, and a
// rider's client does on its predicted blade (client/core/wield-late.ts): the same blade gives the same word on both.
// Both walk a field's trees with fellSweep, so both try the same trees in the same order.

import type { Registry } from "../content/registry.ts";
import { TAU, detAtan2 } from "../math/scalar.ts";
import { frame, frameOf } from "./frame.ts";
import { CUT_HEIGHT_UNITS, CUT_LOW, cutWord, type NodeField, type NodeForms } from "./nodes.ts";
import type { Found } from "./structures.ts";

/** A point as three numbers: x, y, z. */
export type FellPoint = ArrayLike<number>;

/** The steepest a cut's face slopes: 60 degrees. */
export const FELL_STEEPEST = 1.732;
/** Metres a cut's face may rise from the tree's upright axis to the far edge of its trunk: a cut tree's boxes end level. */
export const FELL_RISE = 0.75;
/** Times the blade's nearest point and a box's middle line's are each found from the other. */
const ROUNDS = 4;
/** A blade's line or a point's travel shorter than a millimetre is none, in metres squared. */
const NONE = 1e-6;
/** What a blade sweeps counts as upright where it slopes more than 10 in 1: this is the square of 1 in 10. */
const UPRIGHT = 0.01;

// The blade's root (a) and tip (b), a tick ago (0) and now (1), as fellCut was given them.
let a0x = 0, a0y = 0, a0z = 0, b0x = 0, b0y = 0, b0z = 0;
let a1x = 0, a1y = 0, a1z = 0, b1x = 0, b1y = 0, b1z = 0;
// A point of what the blade swept: its share of the blade from the root, its share of the tick, and where it is.
let qt = 0.5, qs = 0.5, qx = 0, qy = 0, qz = 0;
// What it sweeps there is square to this: the blade's line crossed with the point's travel.
let qnx = 0, qny = 0, qnz = 0;
// The travel in plan of the blade's point at the last cut, or the way its face slopes down where that point only fell.
let pushX = 0, pushZ = 1;
// The share of the tick at which the blade made the last cut.
let cutShare = 0;

/** Moves the swept point nearer (tx, ty, tz): along the blade as it was at its share of the tick, then along that blade point's travel. */
function nearer(tx: number, ty: number, tz: number): void {
  const ax = a0x + (a1x - a0x) * qs, ay = a0y + (a1y - a0y) * qs, az = a0z + (a1z - a0z) * qs;
  const ux = b0x + (b1x - b0x) * qs - ax, uy = b0y + (b1y - b0y) * qs - ay, uz = b0z + (b1z - b0z) * qs - az;
  const uu = ux * ux + uy * uy + uz * uz;
  qt = uu > 0 ? Math.min(1, Math.max(0, ((tx - ax) * ux + (ty - ay) * uy + (tz - az) * uz) / uu)) : 0.5;
  const px = a0x + (b0x - a0x) * qt, py = a0y + (b0y - a0y) * qt, pz = a0z + (b0z - a0z) * qt;
  const vx = a1x + (b1x - a1x) * qt - px, vy = a1y + (b1y - a1y) * qt - py, vz = a1z + (b1z - a1z) * qt - pz;
  const vv = vx * vx + vy * vy + vz * vz;
  qs = vv > 0 ? Math.min(1, Math.max(0, ((tx - px) * vx + (ty - py) * vy + (tz - pz) * vz) / vv)) : 0.5;
  qx = px + vx * qs;
  qy = py + vy * qs;
  qz = pz + vz * qs;
  qnx = uy * vz - uz * vy;
  qny = uz * vx - ux * vz;
  qnz = ux * vy - uy * vx;
}

/**
 * The word of the cut a blade makes in a tree, or 0 where what it swept in the tick is nowhere within `radius` of it.
 * `a` is the blade's root and `b` its tip, a tick ago (0) and now (1). The tree stands as `form` at (x, y, z), turned
 * `yaw` as its row holds it. A blade that did not move or moved along its own line, and a form no blade cuts, give 0.
 */
export function fellCut(a0: FellPoint, b0: FellPoint, a1: FellPoint, b1: FellPoint, radius: number, forms: NodeForms, form: number, x: number, y: number, z: number, yaw: number): number {
  if (forms.cutSteps[form] === 0) return 0;
  a0x = a0[0]!; a0y = a0[1]!; a0z = a0[2]!; b0x = b0[0]!; b0y = b0[1]!; b0z = b0[2]!;
  a1x = a1[0]!; a1y = a1[1]!; a1z = a1[2]!; b1x = b1[0]!; b1y = b1[1]!; b1z = b1[2]!;
  const lowX = Math.min(a0x, b0x, a1x, b1x) - radius, highX = Math.max(a0x, b0x, a1x, b1x) + radius;
  const lowY = Math.min(a0y, b0y, a1y, b1y) - radius, highY = Math.max(a0y, b0y, a1y, b1y) + radius;
  const lowZ = Math.min(a0z, b0z, a1z, b1z) - radius, highZ = Math.max(a0z, b0z, a1z, b1z) + radius;
  const middle = (a0y + b0y + a1y + b1y) / 4;
  frameOf(yaw, 0);
  const c = frame.cos, s = frame.sin, wide = frame.stretch;
  const box = forms.parts.box, from = forms.parts.start[form]! * 6, to = forms.parts.start[form + 1]! * 6;
  // The least gap to a box, squared, and the swept point there. Of boxes it passes through, the one nearest the blade's own height.
  let best = Infinity, mx = 0, my = 0, mz = 0, mt = 0, ms = 0, away = Infinity;
  let top = -Infinity, topAt = from;
  for (let b = from; b <= to; b += 6) {
    // After the boxes, the column: as wide as the highest box, from its top to the tree's height.
    const column = b === to, at = column ? topAt : b, tall = forms.tall[form]!;
    if (column && (to === from || !(tall > top))) break;
    const cx = box[at]! * wide, cz = box[at + 2]! * wide, hx = box[at + 3]! * wide, hz = box[at + 5]! * wide;
    const cy = column ? (top + tall) / 2 : box[at + 1]!, hy = column ? (tall - top) / 2 : box[at + 4]!;
    if (!column && cy + hy > top) {
      top = cy + hy;
      topAt = b;
    }
    const wx = x + c * cx + s * cz, wz = z + c * cz - s * cx, reach = hx + hz;
    if (y + cy + hy < lowY || y + cy - hy > highY || wx + reach < lowX || wx - reach > highX || wz + reach < lowZ || wz - reach > highZ) continue;
    // The swept point nearest the box's upright middle line, and the line's point nearest it, each found from the other.
    let ty = Math.min(y + cy + hy, Math.max(y + cy - hy, middle));
    qt = 0.5;
    qs = 0.5;
    for (let k = 0; k < ROUNDS; k++) {
      nearer(wx, ty, wz);
      // The line's point is where what is swept there crosses it, unless that stands upright.
      const rise = qny * qny > UPRIGHT * (qnx * qnx + qnz * qnz) ? (qnx * (qx - wx) + qnz * (qz - wz)) / qny : 0;
      ty = Math.min(y + cy + hy, Math.max(y + cy - hy, qy + rise));
    }
    // How far that point is from the box, in the box's frame.
    const dx = qx - x, dz = qz - z;
    const lx = Math.abs(c * dx - s * dz - cx) - hx, ly = Math.abs(qy - y - cy) - hy, lz = Math.abs(s * dx + c * dz - cz) - hz;
    const gap = (lx > 0 ? lx * lx : 0) + (ly > 0 ? ly * ly : 0) + (lz > 0 ? lz * lz : 0);
    const off = Math.abs(qy - middle);
    if (gap > best || (gap === best && off >= away)) continue;
    best = gap;
    away = off;
    mx = qx; my = qy; mz = qz; mt = qt; ms = qs;
  }
  if (!(best <= radius * radius)) return 0;
  // The plane holds the blade's line as it was at that share of the tick, and the travel of its point there. Its normal points up.
  const ux = b0x + (b1x - b0x) * ms - (a0x + (a1x - a0x) * ms), uy = b0y + (b1y - b0y) * ms - (a0y + (a1y - a0y) * ms), uz = b0z + (b1z - b0z) * ms - (a0z + (a1z - a0z) * ms);
  const vx = a1x + (b1x - a1x) * mt - (a0x + (b0x - a0x) * mt), vy = a1y + (b1y - a1y) * mt - (a0y + (b0y - a0y) * mt), vz = a1z + (b1z - a1z) * mt - (a0z + (b0z - a0z) * mt);
  const uu = ux * ux + uy * uy + uz * uz, vv = vx * vx + vy * vy + vz * vz;
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  if (uu < NONE || vv < NONE || nx * nx + ny * ny + nz * nz <= NONE * uu * vv) return 0;
  if (ny < 0) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }
  // The stem in the word's own units, rounded down, as Harvest.fell keeps it.
  const stem = Math.floor(forms.stem[form]! * CUT_HEIGHT_UNITS) / CUT_HEIGHT_UNITS;
  const flat = Math.sqrt(nx * nx + nz * nz);
  // The height the plane crosses the tree's axis at, held to the trunk. At first, the height the blade met the tree at.
  let sx = 0, sz = 0, height = Math.min(stem, Math.max(CUT_LOW, my - y));
  if (flat > 0) {
    // The way the face rises in plan, and its slope.
    const ex = -nx / flat, ez = -nz / flat;
    let slope = Math.min(flat / ny, FELL_STEEPEST);
    // The rise is held over the box at that height, then over the box at the height that gives.
    for (let pass = 0; pass < 2; pass++) {
      let off = Infinity, at = from;
      for (let b = from; b < to; b += 6) {
        const o = Math.max(0, Math.abs(height - box[b + 1]!) - box[b + 4]!);
        if (o < off) {
          off = o;
          at = b;
        }
      }
      // How far the box reaches up the face from the tree's axis.
      const cx = box[at]! * wide, cz = box[at + 2]! * wide;
      const far = Math.abs(ex * (c * cx + s * cz) + ez * (c * cz - s * cx)) + Math.abs(c * ex - s * ez) * box[at + 3]! * wide + Math.abs(s * ex + c * ez) * box[at + 5]! * wide;
      slope = Math.min(slope, FELL_RISE / far);
      sx = ex * slope;
      sz = ez * slope;
      height = Math.min(stem, Math.max(CUT_LOW, my - y + sx * (x - mx) + sz * (z - mz)));
    }
  }
  // The top is pushed the way the blade's point went, or down the face where it only fell.
  const moved = vx * vx + vz * vz >= NONE;
  pushX = moved ? vx : nx;
  pushZ = moved ? vz : nz;
  cutShare = ms;
  return cutWord(height, sx, sz);
}

/** The way the top of the tree fellCut last cut is pushed, in 256ths of a turn from +z toward +x: its blade's travel in plan. */
export function fellPush(): number {
  return Math.round((detAtan2(pushX, pushZ) / TAU) * 256) & 255;
}

/** The share of its tick, 0 to 1, at which the blade of fellCut's last cut was nearest the tree. */
export function fellShare(): number {
  return cutShare;
}

/** The most trees a felling blade tries a tick, and the most a swing and a crescent fell. They bound the pass, not the clock (server/lane.ts). */
export const FELL_ROWS = 16;
export const FELL_SWING = 20;
export const FELL_CRESCENT = 8;

/**
 * Whether a blade's end went from `was` to `now` as no blade goes in a tick: further than `reach`, or to further than
 * that from its wielder at (x, y, z). Such a tick is a jump, and fells nothing.
 */
export function fellJumped(was: FellPoint, now: FellPoint, x: number, y: number, z: number, reach: number): boolean {
  const ox = now[0]! - x, oy = now[1]! - y, oz = now[2]! - z, vx = now[0]! - was[0]!, vy = now[1]! - was[1]!, vz = now[2]! - was[2]!;
  return ox * ox + oy * oy + oz * oz > (reach + 0.05) * (reach + 0.05) || vx * vx + vy * vy + vz * vz > reach * reach;
}

/** Whether the tree of node `ref` at (x, y, z) falls to the cut `word`, its top pushed along `push` (fellPush). Asked of each tree a blade met. */
export type FellTake = (ref: number, word: number, push: number, x: number, y: number, z: number) => boolean;

/**
 * The trees of `field` a blade met in a tick: its root and tip a tick ago (`a0`, `b0`) and now (`a1`, `b1`). One node
 * query into `found`. FELL_ROWS trees are tried at most, the lowest ref first. A tree met goes into `met`, taken or not,
 * and none in `met` is tried: a swing meets a tree once. A cut stump is tried as the tree it stood as. `take` is asked
 * of each tree met until it has taken `room`. Returns how many it took.
 */
export function fellSweep(field: NodeField, found: Found, a0: FellPoint, b0: FellPoint, a1: FellPoint, b1: FellPoint, radius: number, met: Set<number>, room: number, take: FellTake): number {
  if (room <= 0) return 0;
  const forms = field.forms, store = field.store;
  // No band below: a blade over a tree's boxes still meets the column above them.
  const n = store.query(Math.min(a0[0]!, b0[0]!, a1[0]!, b1[0]!) - radius, Math.min(a0[2]!, b0[2]!, a1[2]!, b1[2]!) - radius, Math.max(a0[0]!, b0[0]!, a1[0]!, b1[0]!) + radius, Math.max(a0[2]!, b0[2]!, a1[2]!, b1[2]!) + radius, found, -Infinity, Math.max(a0[1]!, b0[1]!, a1[1]!, b1[1]!) + radius);
  // Sorted where they lie: no list is made.
  const refs = found.refs;
  for (let i = 1; i < n; i++) {
    const ref = refs[i]!;
    let j = i - 1;
    for (; j >= 0 && refs[j]! > ref; j--) refs[j + 1] = refs[j]!;
    refs[j + 1] = ref;
  }
  let tried = 0, taken = 0;
  for (let i = 0; i < n && tried < FELL_ROWS && taken < room; i++) {
    const ref = refs[i]!;
    if (met.has(ref)) continue;
    const chunk = Math.floor(ref / 65536), slot = ref & 65535, table = store.chunks[chunk]!;
    // A cut stump is tried as the tree it stood as: a second cut is taken only lower.
    const held = table.kind[slot]!, form = forms.cut[held] !== 0 ? forms.whole[held]! : forms.depleted[held] === 1 ? 0 : held;
    if (form === 0 || forms.cutSteps[form] === 0) continue;
    tried++;
    const x = table.x[slot]!, y = table.y[slot]!, z = table.z[slot]!;
    const word = fellCut(a0, b0, a1, b1, radius, forms, form, x, y, z, table.yaw[slot]!);
    if (word === 0) continue;
    // Met, it is this swing's once: a tree out of sight or a stump not cut lower is not tried again.
    met.add(ref);
    if (take(ref, word, fellPush(), x, y, z)) taken++;
  }
  return taken;
}

const wood = new WeakMap<NodeForms, Uint8Array>();

/** Per form of `forms`, 1 for a tree's: standing, cut or a stump. A ray given it passes over them (ray.ts castWorld). */
export function woodForms(forms: NodeForms, reg: Registry): Uint8Array {
  let made = wood.get(forms);
  if (!made) {
    made = new Uint8Array(forms.count);
    for (let f = 1; f < forms.count; f++) {
      const def = reg.defs[forms.kind[f]!];
      if (def?.type === "node" && def.material === "wood") made[f] = 1;
    }
    wood.set(forms, made);
  }
  return made;
}
