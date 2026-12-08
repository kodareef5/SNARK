// A thing too heavy to carry (ItemDef.heavy), as the server drags it (server/heavy.ts) and a client draws and names it
// (client/core/heavy-late.ts): how it lies, where a survivor's hand and a creature's mouth take it, and who may.
//
// It lies on a flat face. Its frame is turned by its yaw and pitch alone: +Z along its length, +X, the normal of its flats,
// as near straight up as the length allows, and +Y level across it.

import { Pose, sampleClip } from "../anim/clip.ts";
import { layer, type CreatureAnim } from "../anim/creature.ts";
import type { Socket } from "../anim/human.ts";
import { Solved, boneToModel, solve } from "../anim/skeleton.ts";
import type { CreatureWieldDef } from "../content/defs.ts";
import type { Registry } from "../content/registry.ts";
import type { Heightfield } from "../world/heightfield.ts";
import { groundUnder } from "../world/collide.ts";
import { quatRotate, quatUnrotate } from "../math/quat.ts";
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
 * Where a creature of `kind` takes it in its mouth, in its model space at rest (+Z ahead): its `mouth` socket, else its
 * `bite`, as its idle's first frame has it; without either, the top of the front of its body. It makes a pose: keep it.
 */
export function mouthAt(anim: CreatureAnim | null | undefined, reg: Registry, kind: number, out: Float64Array): void {
  const rig = anim?.rig;
  const socket = rig?.sockets.get("mouth") ?? rig?.sockets.get("bite");
  if (rig && socket) {
    // A pose of its own, not the rig's: a frame may be posing the rig.
    const pose = new Pose(rig.bones), solved = new Solved(rig.bones);
    if (anim!.idle) sampleClip(anim!.idle, 0, pose);
    solve(rig, pose, solved);
    boneToModel(solved, socket.bone, socket.x, socket.y, socket.z, out);
    return;
  }
  out[0] = 0;
  out[1] = reg.bodyHeight[kind]! * 0.7;
  out[2] = reg.bodyRadius[kind]! + 0.3;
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
  if (!(rise > -1 && rise < 1)) return coarse;
  const fine = detAtan2(rise, Math.sqrt(1 - rise * rise));
  return Math.abs(fine - coarse) <= step ? fine : coarse;
}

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

/** The distance nearestDrag found. */
export const nearest = { far: Infinity };

/**
 * Of `points` (HeavyFacet.hand or .mouth), the one nearest (hx, hy, hz) on one whose grip's centre is at (x, y, z), its
 * frame in `frame` (heavyFrame): across the ground alone with `flat`, as a mouth stoops to it. Its index, and its
 * distance in `nearest.far`.
 */
export function nearestDrag(points: HeavyFacet["hand"], frame: Float64Array, x: number, y: number, z: number, hx: number, hy: number, hz: number, flat: boolean): number {
  let best = -1;
  nearest.far = Infinity;
  for (let k = 0; k < points.length; k++) {
    const p = points[k]!;
    const dx = x + frame[0]! * p[0] + frame[3]! * p[1] + frame[6]! * p[2] - hx;
    const dy = flat ? 0 : y + frame[1]! * p[0] + frame[4]! * p[1] + frame[7]! * p[2] - hy;
    const dz = z + frame[2]! * p[0] + frame[5]! * p[1] + frame[8]! * p[2] - hz;
    const far = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (far < nearest.far) {
      nearest.far = far;
      best = k;
    }
  }
  return best;
}

/** Where a creature holds a lifted item (heldLocal): its socket, and the item's +X, +Y and +Z in the socket bone's frame. */
export interface HeldLocal {
  readonly socket: Socket;
  readonly axes: Float64Array;
}

/**
 * Where creature anim `a` holds the item of wield `w` (SpeciesDef.wields): its grip's socket, and the item's axes in that
 * socket's bone, from `along` and `spine` in the held idle (the idle's first frame, with its hold). Null without the socket.
 */
export function heldLocal(a: CreatureAnim, w: CreatureWieldDef): HeldLocal | null {
  const socket = a.rig.sockets.get(w.socket);
  if (!socket) return null;
  const solved = heldIdle(a);
  // Its length, its spine made square to that, and the normal of its flats across both.
  const [zx, zy, zz] = w.along, zl = Math.sqrt(zx * zx + zy * zy + zz * zz);
  const ux = zx / zl, uy = zy / zl, uz = zz / zl;
  const [sx, sy, sz] = w.spine, along = sx * ux + sy * uy + sz * uz;
  let vx = sx - along * ux, vy = sy - along * uy, vz = sz - along * uz;
  const vl = Math.sqrt(vx * vx + vy * vy + vz * vz);
  vx /= vl;
  vy /= vl;
  vz /= vl;
  const axes = new Float64Array(9), q = socket.bone * 4;
  quatUnrotate(solved.rot, q, vy * uz - vz * uy, vz * ux - vx * uz, vx * uy - vy * ux, axes, 0);
  quatUnrotate(solved.rot, q, vx, vy, vz, axes, 3);
  quatUnrotate(solved.rot, q, ux, uy, uz, axes, 6);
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
