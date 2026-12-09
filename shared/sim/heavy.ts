// A thing too heavy to carry (ItemDef.heavy), as the server drags it (server/heavy.ts) and a client draws and names it
// (client/core/heavy-late.ts): how it lies, where a survivor's hand and a creature's mouth take it, and who may.
//
// It lies on a flat face. Its frame is turned by its yaw and pitch alone: +Z along its length, +X, the normal of its flats,
// as near straight up as the length allows, and +Y level across it.

import { Pose, sampleClip } from "../anim/clip.ts";
import { dragAside, layer, snoutOf, type CreatureAnim } from "../anim/creature.ts";
import type { Socket } from "../anim/human.ts";
import { Solved, boneToModel, solve } from "../anim/skeleton.ts";
import type { CreatureWieldDef } from "../content/defs.ts";
import type { Registry } from "../content/registry.ts";
import type { Heightfield } from "../world/heightfield.ts";
import { groundUnder } from "../world/collide.ts";
import { quatRotate } from "../math/quat.ts";
import { TAU, detAtan2, detCos, detSin } from "../math/scalar.ts";
import type { HeavyFacet } from "../content/kinds/items.ts";

/** Metres from a survivor's hand within which it takes a drag point. */
export const HAND_REACH = 2.2;
/** Metres from a creature's mouth within which it takes a drag point, across the ground: it stoops to it. */
export const MOUTH_REACH = 1.6;
/** A survivor's hand as it drags: this high over its feet, and this far out from its side toward what it drags. */
export const HAND_HEIGHT = 0.8;
export const HAND_OUT = 0.3;
/** Metres wider than its length's capsule that the use key's look still finds it. */
export const LOOK_PAD = 0.25;

/** Whether a creature of `kind` may drag one: a dodo's size class is too small. */
export function dragsBySize(reg: Registry, kind: number): boolean {
  return reg.bodySize[kind]! > 0;
}

/**
 * The frame of one lying or dragged at yaw and pitch (radians), into `out` as nine numbers: its +X, +Y and +Z in the
 * world, each three.
 */
export function heavyFrame(yaw: number, pitch: number, out: Float64Array): void {
  const sy = detSin(yaw), cy = detCos(yaw), sp = detSin(pitch), cp = detCos(pitch);
  out[0] = -sp * sy;
  out[1] = cp;
  out[2] = -sp * cy;
  out[3] = -cy;
  out[4] = 0;
  out[5] = sy;
  out[6] = cp * sy;
  out[7] = sp;
  out[8] = cp * cy;
}

/** Its yaw and pitch in 65536ths of a turn, as an entity keeps them, from the unit way its length points. */
export function yawOf(ax: number, az: number): number {
  return Math.round((detAtan2(ax, az) / TAU) * 65536) & 0xffff;
}
export function pitchOf(ay: number): number {
  const y = ay < -1 ? -1 : ay > 1 ? 1 : ay;
  return Math.round((detAtan2(y, Math.sqrt(1 - y * y)) / TAU) * 65536);
}

/**
 * Where a creature of `kind` takes it in its mouth, in its model space at rest (+Z ahead): its snout (snoutOf), as its
 * idle's first frame has it; without a head, the top of the front of its body. It makes a pose: keep it.
 */
export function mouthAt(anim: CreatureAnim | null | undefined, reg: Registry, kind: number, out: Float64Array): void {
  const socket = anim ? snoutOf(anim.rig) : null;
  if (anim && socket) {
    boneToModel(idleSolved(anim), socket.bone, socket.x, socket.y, socket.z, out);
    return;
  }
  out[0] = 0;
  out[1] = reg.bodyHeight[kind]! * 0.7;
  out[2] = reg.bodyRadius[kind]! + 0.3;
}

/** Creature anim `a` in its idle's first frame, solved in a pose of its own, not the rig's: a frame may be posing the rig. */
function idleSolved(a: CreatureAnim): Solved {
  const rig = a.rig, pose = new Pose(rig.bones), solved = new Solved(rig.bones);
  if (a.idle) sampleClip(a.idle, 0, pose);
  solve(rig, pose, solved);
  return solved;
}

/**
 * Where a creature of `kind` holds heavy item `item` in its mouth to drag it: the grip socket of its wield where it
 * wields that item, else its snout. Null without a rig or a head.
 */
export function dragSocket(anim: CreatureAnim | null | undefined, reg: Registry, kind: number, item: number): Socket | null {
  if (!anim) return null;
  const wield = reg.wield[kind];
  return (wield?.item === item ? anim.rig.sockets.get(wield.def.socket) : undefined) ?? snoutOf(anim.rig);
}

/**
 * Where a creature of `kind` holds heavy item `item` as it drags it on `side` (dragAside), in its model space in its
 * idle's first frame, into `out`. Without a rig or a head, mouthAt's place. It makes a pose: keep it.
 */
export function dragRest(anim: CreatureAnim | null | undefined, reg: Registry, kind: number, item: number, side: number, out: Float64Array): void {
  const socket = dragSocket(anim, reg, kind, item);
  if (!anim || !socket) return mouthAt(anim, reg, kind, out);
  const rig = anim.rig, pose = new Pose(rig.bones), solved = new Solved(rig.bones);
  if (anim.idle) sampleClip(anim.idle, 0, pose);
  solve(rig, pose, solved);
  dragAside(anim, pose, solved, side);
  boneToModel(solved, socket.bone, socket.x, socket.y, socket.z, out);
}

/** The mouth point (HeavyFacet.mouth) at the grip's centre, where a creature that wields it lifts it, or -1. */
export function liftPoint(facet: HeavyFacet): number {
  let best = -1, near = Infinity;
  for (let k = 0; k < facet.mouth.length; k++) {
    const [x, y, z] = facet.mouth[k]!, far = x * x + y * y + z * z;
    if (far < near) {
      near = far;
      best = k;
    }
  }
  return best;
}

/**
 * What a dragged blade keeps clear of, of a creature of `kind`: each capsule of its body but its neck and head, as its
 * idle's first frame holds it. Seven numbers each, in its model space: one end, the other, and its radius. Empty without
 * a rig.
 */
export function dragBody(anim: CreatureAnim | null | undefined): Float64Array {
  if (!anim) return new Float64Array(0);
  const rig = anim.rig, solved = idleSolved(anim), a = new Float64Array(3), b = new Float64Array(3);
  const { neck, head } = rig.sections, top = neck.length > 0 ? neck[0]! : head;
  const out: number[] = [];
  for (let k = 0; k < rig.bones; k++) {
    if (!(rig.capR[k]! > 0)) continue;
    // The neck, the head and all they hold turn to the blade.
    let p = k;
    while (p >= 0 && p !== top) p = rig.parent[p]!;
    if (top >= 0 && p === top) continue;
    boneToModel(solved, k, rig.capA[k * 3]!, rig.capA[k * 3 + 1]!, rig.capA[k * 3 + 2]!, a);
    boneToModel(solved, k, rig.capB[k * 3]!, rig.capB[k * 3 + 1]!, rig.capB[k * 3 + 2]!, b);
    out.push(a[0]!, a[1]!, a[2]!, b[0]!, b[1]!, b[2]!, rig.capR[k]!);
  }
  return Float64Array.from(out);
}

/** The share of its dragger's body radius a dragged blade keeps past that body (dragBody) and its own radius: it sways and leans. */
export const SIDE_PAD = 0.25;
/** Metres along a dragged blade from its held end within which it may come near the body: the jaws' own reach. */
export const SIDE_NEAR = 0.6;
/** Radians a blade trailing wide swings back in toward its dragger's body for each metre its held end moves. */
export const SIDE_PULL = 0.3;
/** Radians a blade swings in a tick at most when it is put back clear of the body or within SIDE_MOST. */
export const SIDE_SWING = 0.15;
/** Radians from straight back that a blade trails out to the side at most. */
export const SIDE_MOST = (100 / 180) * Math.PI;

/** A dragged blade's held end and its tip as they stand now (besideWay reads them), in the world. */
export interface Towed {
  gx: number;
  gy: number;
  gz: number;
  tx: number;
  ty: number;
  tz: number;
}

/** Of the last besideWay: the least angle out it found, and whether the blade was further from where it may trail than a tick swings it. */
export const beside = { least: 0, capped: false };

/**
 * The way a dragged blade trails across the ground, kept beside its dragger, into `out` as (x, z): from the way (dx, dz)
 * it trailed, as an angle out from straight behind toward `side` (1 its left, -1 its right). `blade` has its held end and
 * where its tip lies, `reach` across the ground from that end. The dragger stands at (bx, by, bz) facing `yaw` radians,
 * its body `body` (dragBody) grown to `size`. Past SIDE_NEAR the blade comes no nearer that than `clear`: it swings out
 * at once, by SIDE_SWING a tick, and back in by SIDE_PULL for each of the metres `moved` its held end went.
 */
export function besideWay(dx: number, dz: number, blade: Towed, reach: number, bx: number, by: number, bz: number, yaw: number, side: number, body: Float64Array, size: number, clear: number, moved: number, out: Float64Array): void {
  const s = detSin(yaw), c = detCos(yaw);
  // Ahead is (s, c) and its left (c, -s). The held end in its model space, its left +x.
  const rx = blade.gx - bx, rz = blade.gz - bz;
  const mx = (rx * c - rz * s) / size, mz = (rx * s + rz * c) / size;
  let angle = detAtan2(side * (dx * c - dz * s), -(dx * s + dz * c));
  const least = leastOut(mx, (blade.gy - by) / size, mz, reach / size, (blade.ty - by) / size, side, body, clear / size);
  beside.least = least;
  beside.capped = angle + SIDE_SWING < least || angle - SIDE_SWING > SIDE_MOST;
  if (angle < least) angle = Math.min(least, angle + SIDE_SWING);
  else if (angle > SIDE_MOST) angle = Math.max(SIDE_MOST, angle - SIDE_SWING);
  else angle = Math.max(least, angle - SIDE_PULL * moved);
  const co = detCos(angle), so = side * detSin(angle);
  out[0] = -s * co + c * so;
  out[1] = -c * co - s * so;
}

/**
 * The least angle out from straight behind toward `side`, from 0 to SIDE_MOST, at which a blade from (x, y, z) in the
 * dragger's model space to a tip `reach` across the ground at height `tip` stays `clear` of each capsule of `body` past
 * SIDE_NEAR; 0 where none does.
 */
function leastOut(x: number, y: number, z: number, reach: number, tip: number, side: number, body: Float64Array, clear: number): number {
  const along = Math.sqrt(reach * reach + (tip - y) * (tip - y)), near = along > SIDE_NEAR ? SIDE_NEAR / along : 0;
  const clearAt = (a: number): boolean => {
    const ux = side * detSin(a) * reach, uz = -detCos(a) * reach, uy = tip - y;
    const x0 = x + ux * near, y0 = y + uy * near, z0 = z + uz * near;
    for (let k = 0; k < body.length; k += 7) {
      if (apart(x0, y0, z0, x + ux, tip, z + uz, body, k) < body[k + 6]! + clear) return false;
    }
    return true;
  };
  if (clearAt(0) || !clearAt(SIDE_MOST)) return 0;
  let lo = 0, hi = SIDE_MOST;
  for (let k = 0; k < 12; k++) {
    const mid = (lo + hi) / 2;
    if (clearAt(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

/** How near the line from (ax, ay, az) to (bx, by, bz) comes to the line of the capsule at `k` of `caps` (dragBody). */
function apart(ax: number, ay: number, az: number, bx: number, by: number, bz: number, caps: Float64Array, k: number): number {
  const cx = caps[k]!, cy = caps[k + 1]!, cz = caps[k + 2]!;
  const ux = bx - ax, uy = by - ay, uz = bz - az, vx = caps[k + 3]! - cx, vy = caps[k + 4]! - cy, vz = caps[k + 5]! - cz;
  const wx = ax - cx, wy = ay - cy, wz = az - cz;
  const a = ux * ux + uy * uy + uz * uz, b = ux * vx + uy * vy + uz * vz, c = vx * vx + vy * vy + vz * vz;
  const d = ux * wx + uy * wy + uz * wz, e = vx * wx + vy * wy + vz * wz;
  const clamp = (t: number): number => (t < 0 ? 0 : t > 1 ? 1 : t);
  // The nearest points: t along the blade, u along the capsule.
  let t = a * c - b * b > 1e-12 ? clamp((b * e - c * d) / (a * c - b * b)) : 0;
  let u = c > 1e-12 ? (b * t + e) / c : 0;
  if (u < 0 || u > 1) {
    u = clamp(u);
    t = a > 1e-12 ? clamp((b * u - d) / a) : 0;
  }
  const px = wx + ux * t - vx * u, py = wy + uy * t - vy * u, pz = wz + uz * t - vz * u;
  return Math.sqrt(px * px + py * py + pz * pz);
}

/**
 * The pitch it is drawn at, from the coarse one the wire carries (six bits): where the tip's centre, `to` along its
 * length, would rest on the ground under it within a step of that, the ground's, else the wire's. A thing lying or
 * dragged has its tip on the ground but where something built holds it up.
 */
export function groundPitch(hf: Heightfield, x: number, y: number, z: number, yaw: number, coarse: number, to: number, radius: number, step: number): number {
  const reach = detCos(coarse) * to;
  const ground = groundUnder(hf, x + detSin(yaw) * reach, z + detCos(yaw) * reach, radius) + radius;
  const rise = (ground - y) / to;
  const fine = rise > -1 && rise < 1 ? detAtan2(rise, Math.sqrt(1 - rise * rise)) : NaN;
  pitched.coarse = !(Math.abs(fine - coarse) <= step);
  return pitched.coarse ? coarse : fine;
}

/** Whether the last groundPitch gave the wire's pitch, for want of the ground's within a step of it. */
export const pitched = { coarse: false };

const rayFrame = new Float64Array(9);

/**
 * How far along the ray from (ox, oy, oz), unit way (dx, dy, dz), it meets one lying with its grip's centre at (x, y, z)
 * at yaw and pitch (radians): its length's capsule, `pad` wider so that an eye finds it easily. Infinity for a miss.
 */
export function rayHeavy(facet: HeavyFacet, x: number, y: number, z: number, yaw: number, pitch: number, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, pad: number): number {
  heavyFrame(yaw, pitch, rayFrame);
  const ux = rayFrame[6]!, uy = rayFrame[7]!, uz = rayFrame[8]!;
  const { from, to, radius } = facet.capsule;
  const wx = x + ux * from - ox, wy = y + uy * from - oy, wz = z + uz * from - oz;
  const b = dx * ux + dy * uy + dz * uz;
  const d1 = dx * wx + dy * wy + dz * wz;
  const e1 = ux * wx + uy * wy + uz * wz;
  const len = to - from;
  const clamp = (t: number) => (t < 0 ? 0 : t > len ? len : t);
  // The nearest points of the ray and the length: s along the ray, t along the length from its pommel end.
  let t = clamp(1 - b * b > 1e-9 ? (b * d1 - e1) / (1 - b * b) : 0);
  const s = Math.max(0, d1 + t * b);
  t = clamp(s * b - e1);
  const cx = s * dx - t * ux - wx, cy = s * dy - t * uy - wy, cz = s * dz - t * uz - wz;
  const r = radius + pad;
  return cx * cx + cy * cy + cz * cz <= r * r ? s : Infinity;
}

/**
 * A survivor's hand as it reaches for one or drags it, into `out`: at its side toward (towardX, towardZ), HAND_OUT past
 * its body's `radius`; straight behind it, by its yaw in 65536ths, when that is where it stands.
 */
export function handAt(x: number, y: number, z: number, radius: number, yaw: number, towardX: number, towardZ: number, out: Float64Array): void {
  let dx = towardX - x, dz = towardZ - z;
  const flat = Math.sqrt(dx * dx + dz * dz);
  if (flat < 1e-6) {
    const a = (yaw / 65536) * TAU;
    dx = -detSin(a);
    dz = -detCos(a);
  } else {
    dx /= flat;
    dz /= flat;
  }
  out[0] = x + dx * (radius + HAND_OUT);
  out[1] = y + HAND_HEIGHT;
  out[2] = z + dz * (radius + HAND_OUT);
}

/** A creature's mouth in the world, into `out`: `m` from mouthAt, scaled by its `size` against a grown one, turned by its yaw in 65536ths. */
export function mouthIn(m: Float64Array, size: number, x: number, y: number, z: number, yaw: number, out: Float64Array): void {
  const a = (yaw / 65536) * TAU, s = detSin(a), c = detCos(a);
  out[0] = x + size * (c * m[0]! + s * m[2]!);
  out[1] = y + size * m[1]!;
  out[2] = z + size * (c * m[2]! - s * m[0]!);
}

/**
 * A creature's mouth in the world as it reaches for a thing at (tx, tz), into `out`. A creature whose wield has moves
 * (`either`) rests its blade out either side of its jaws, its head turned the other way for each: its mouth is `m`, or
 * `m` across its body, whichever is nearer the thing. Any other creature's is `m` (mouthIn).
 */
export function mouthToward(m: Float64Array, either: boolean, size: number, x: number, y: number, z: number, yaw: number, tx: number, tz: number, out: Float64Array): void {
  mouthIn(m, size, x, y, z, yaw, out);
  if (!either) return;
  const a = (yaw / 65536) * TAU, s = detSin(a), c = detCos(a);
  const ox = x + size * (s * m[2]! - c * m[0]!), oz = z + size * (c * m[2]! + s * m[0]!);
  const dx = out[0]! - tx, dz = out[2]! - tz;
  if ((ox - tx) * (ox - tx) + (oz - tz) * (oz - tz) >= dx * dx + dz * dz) return;
  out[0] = ox;
  out[2] = oz;
}

/** The distance nearestDrag found. */
export const nearest = { far: Infinity };
/** Metres farther than the nearest point a point preferred may be and still be taken (nearestDrag). */
export const PREFER_MARGIN = 0.3;

/**
 * Of `points` (HeavyFacet.hand or .mouth), the one nearest (hx, hy, hz) on one whose grip's centre is at (x, y, z), its
 * frame in `frame` (heavyFrame): across the ground alone with `flat`, as a mouth stoops to it. Point `prefer` is taken
 * while it is within `within` metres and no more than PREFER_MARGIN farther than the nearest: a wielder lifts by the
 * grip, though one let go may lie with its handle's end a little nearer. Its index, and its distance in `nearest.far`.
 */
export function nearestDrag(points: HeavyFacet["hand"], frame: Float64Array, x: number, y: number, z: number, hx: number, hy: number, hz: number, flat: boolean, prefer = -1, within = 0): number {
  let best = -1, kept = Infinity;
  nearest.far = Infinity;
  for (let k = 0; k < points.length; k++) {
    const p = points[k]!;
    const dx = x + frame[0]! * p[0] + frame[3]! * p[1] + frame[6]! * p[2] - hx;
    const dy = flat ? 0 : y + frame[1]! * p[0] + frame[4]! * p[1] + frame[7]! * p[2] - hy;
    const dz = z + frame[2]! * p[0] + frame[5]! * p[1] + frame[8]! * p[2] - hz;
    const far = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (k === prefer) kept = far;
    if (far < nearest.far) {
      nearest.far = far;
      best = k;
    }
  }
  if (kept > within || kept - nearest.far > PREFER_MARGIN) return best;
  nearest.far = kept;
  return prefer;
}

/** Where a creature holds a lifted item (heldLocal): its socket, and the item's +X, +Y and +Z in the socket bone's frame. */
export interface HeldLocal {
  readonly socket: Socket;
  readonly axes: Float64Array;
}

/**
 * Where creature anim `a` holds the item of wield `w` (SpeciesDef.wields): its grip's socket, and the item's axes in that
 * socket's bone, from `along` and `spine`. Null without the socket.
 */
export function heldLocal(a: CreatureAnim, w: CreatureWieldDef): HeldLocal | null {
  const socket = a.rig.sockets.get(w.socket);
  if (!socket) return null;
  // Its length, its spine made square to that, and the normal of its flats across both.
  const [zx, zy, zz] = w.along, zl = Math.sqrt(zx * zx + zy * zy + zz * zz);
  const ux = zx / zl, uy = zy / zl, uz = zz / zl;
  const [sx, sy, sz] = w.spine, along = sx * ux + sy * uy + sz * uz;
  let vx = sx - along * ux, vy = sy - along * uy, vz = sz - along * uz;
  const vl = Math.sqrt(vx * vx + vy * vy + vz * vz);
  vx /= vl;
  vy /= vl;
  vz /= vl;
  const axes = Float64Array.of(vy * uz - vz * uy, vz * ux - vx * uz, vx * uy - vy * ux, vx, vy, vz, ux, uy, uz);
  return { socket, axes };
}

/** Creature anim `a` in its held idle, solved in a pose of its own: its idle's first frame, with its hold. */
function heldIdle(a: CreatureAnim): Solved {
  const rig = a.rig, pose = new Pose(rig.bones), solved = new Solved(rig.bones);
  if (a.idle) sampleClip(a.idle, 0, pose);
  if (a.wieldHold) layer(pose, a.wieldHold, 0, a.wieldBones);
  solve(rig, pose, solved);
  return solved;
}

/** The held item in creature anim `a`'s model space in its held idle, into `out` as heldIn lays it out, which it returns. */
export function heldRest(a: CreatureAnim, h: HeldLocal, out: Float64Array): Float64Array {
  heldIn(heldIdle(a), h, out);
  return out;
}

const helds = new WeakMap<CreatureAnim, HeldLocal | null>();

/** heldLocal for creature anim `a`, worked out once. */
export function heldOf(a: CreatureAnim, w: CreatureWieldDef): HeldLocal | null {
  let h = helds.get(a);
  if (h === undefined) helds.set(a, (h = heldLocal(a, w)));
  return h;
}

/** The held item in a creature's model space in pose `solved`, into `out`: its grip's centre, then its +X, +Y and +Z. */
export function heldIn(solved: Solved, h: HeldLocal, out: Float64Array): void {
  const b = h.socket.bone, a = h.axes;
  boneToModel(solved, b, h.socket.x, h.socket.y, h.socket.z, out);
  quatRotate(solved.rot, b * 4, a[0]!, a[1]!, a[2]!, out, 3);
  quatRotate(solved.rot, b * 4, a[3]!, a[4]!, a[5]!, out, 6);
  quatRotate(solved.rot, b * 4, a[6]!, a[7]!, a[8]!, out, 9);
}

/**
 * `m` from heldIn on a creature at (x, y, z) facing `yaw` (radians), `size` against a grown one: the item in the world,
 * into `out` as heldIn lays it out. `out` may be `m`.
 */
export function heldWorld(m: Float64Array, size: number, x: number, y: number, z: number, yaw: number, out: Float64Array): void {
  const s = detSin(yaw), c = detCos(yaw);
  const px = m[0]!, pz = m[2]!;
  out[0] = x + size * (c * px + s * pz);
  out[1] = y + size * m[1]!;
  out[2] = z + size * (c * pz - s * px);
  for (let k = 3; k < 12; k += 3) {
    const ax = m[k]!, az = m[k + 2]!;
    out[k] = c * ax + s * az;
    out[k + 1] = m[k + 1]!;
    out[k + 2] = c * az - s * ax;
  }
}
