// Where a wielded sword is on any tick of a sword clip, the sweep's three heights, and the blade's path through a cut.
// Nothing here is wired into creaturePose or the server yet (planning/workstreams/greatsword.md, second pass).

import { quatMul, quatRotate, quatUnrotate } from "../math/quat.ts";
import { PI, detCos, detSin } from "../math/scalar.ts";
import type { HeldLocal } from "../sim/heavy.ts";
import { sampleClip, type Clip, type Pose } from "./clip.ts";
import { layer } from "./creature.ts";
import type { Rig } from "./rigs.ts";
import { boneToModel, solve, type Solved } from "./skeleton.ts";

/** A window in which the sword is out of the jaws. It is on its socket at both ends. */
export interface Flight {
  /** The tick it leaves the jaws, and the tick they catch it. */
  readonly from: number;
  readonly to: number;
  /** Half turns about its edge's axis. An odd count lands the blade out the other side. */
  readonly turns: number;
  /** Metres its grip is from the socket at the top of the flight: up from the jaw, and ahead along it. */
  readonly lift: number;
  readonly ahead: number;
}

/** A sweep height's lean, in degrees, up positive: the hips' pitch about the hip line, and the neck's further pitch. */
export interface Lean {
  readonly pelvis: number;
  readonly neck: number;
}

/** The timings of one sword clip. Ticks count from the clip's start, and a pair is its first and last tick. */
export interface SwordTiming {
  readonly frames: number;
  readonly loop?: boolean;
  /** Whether the blade ends out the other side. */
  readonly crosses?: boolean;
  /** The ticks its blow lands on. */
  readonly hit?: readonly [number, number];
  /** The ticks a press chains the next cut in time, and the tick that cut starts. */
  readonly press?: readonly [number, number];
  readonly join?: number;
  readonly regrip?: Flight;
  /** The ticks a glint starts. In a loop they count from the first turn's start, and `glintEvery` repeats the last. */
  readonly glints?: readonly number[];
  readonly glintEvery?: number;
  /** The ticks the sweep's lean comes in over, and goes out over. With neither, it leans throughout. */
  readonly lean?: { readonly in?: readonly [number, number]; readonly out?: readonly [number, number] };
}

/** What poses a wielder: its rig, and the clip that clamps its jaw on the grip over `wieldBones`. A CreatureAnim is one. */
export interface Wielder {
  readonly rig: Rig;
  readonly wieldHold: Clip | null;
  readonly wieldBones: Uint8Array;
}

/**
 * The sword in model space on `tick`, into `out` as heldIn lays it out: the grip's centre, then its +X, +Y and +Z.
 * `h` holds it blade out the left (heldLocal). `side` is the side the blade is out before `flight`: 0 left, 1 right.
 * Outside the flight it is exactly on the socket. `tick` may fall between ticks.
 */
export function wieldIn(solved: Solved, h: HeldLocal, side: number, flight: Flight | null, tick: number, out: Float64Array): void {
  const b = h.socket.bone, a = h.axes;
  const u = flight ? (tick - flight.from) / (flight.to - flight.from) : 0;
  let c = side ? -1 : 1, s = 0, up = 0, ahead = 0;
  if (flight && u >= 1) {
    if (flight.turns & 1) c = -c;
  } else if (flight && u > 0) {
    // From the left it turns backward, and from the right forward from a half turn: both lift the blade over the snout first.
    const angle = side ? PI * (1 + flight.turns * u) : -PI * flight.turns * u;
    c = detCos(angle);
    s = detSin(angle);
    const arc = 4 * u * (1 - u);
    up = flight.lift * arc;
    ahead = flight.ahead * arc;
  }
  boneToModel(solved, b, h.socket.x, h.socket.y + up, h.socket.z + ahead, out);
  quatRotate(solved.rot, b * 4, a[0]! * c - a[6]! * s, a[1]! * c - a[7]! * s, a[2]! * c - a[8]! * s, out, 3);
  quatRotate(solved.rot, b * 4, a[3]!, a[4]!, a[5]!, out, 6);
  quatRotate(solved.rot, b * 4, a[6]! * c + a[0]! * s, a[7]! * c + a[1]! * s, a[8]! * c + a[2]! * s, out, 9);
}

interface LeanBones {
  /** The hip line in the root's frame: its direction to the left, and a point on it from the root's joint. */
  readonly axis: readonly [number, number, number];
  readonly centre: readonly [number, number, number];
  readonly thighs: readonly number[];
  /** The first neck bone, then the bones that turn back and the share each takes. */
  readonly neck: number;
  readonly back: readonly (readonly [number, number])[];
}

const leans = new WeakMap<Rig, LeanBones | null>();

function leanBones(rig: Rig): LeanBones | null {
  let found = leans.get(rig);
  if (found !== undefined) return found;
  const { neck, head, legs } = rig.sections, rest = rig.rest;
  const thighs = legs.filter((l) => rig.parent[l[0]!] === 0 && l.some((bone) => rig.feet.includes(bone))).map((l) => l[0]!);
  found = null;
  if (thighs.length === 2 && neck.length >= 2 && head > 0) {
    const [p, q] = rest[thighs[0]! * 3]! > rest[thighs[1]! * 3]! ? thighs : [thighs[1]!, thighs[0]!];
    const d = [0, 1, 2].map((k) => rest[p! * 3 + k]! - rest[q! * 3 + k]!), l = Math.sqrt(d[0]! * d[0]! + d[1]! * d[1]! + d[2]! * d[2]!);
    const mid = [0, 1, 2].map((k) => (rest[p! * 3 + k]! + rest[q! * 3 + k]!) / 2 - rest[k]!);
    // The rest of the neck shares a third of the turn back, and the head takes two thirds.
    const rest2 = neck.slice(1);
    found = {
      axis: [d[0]! / l, d[1]! / l, d[2]! / l], centre: [mid[0]!, mid[1]!, mid[2]!], thighs, neck: neck[0]!,
      back: [...rest2.map((bone): [number, number] => [bone, 1 / 3 / rest2.length]), [head, 2 / 3]],
    };
  }
  leans.set(rig, found);
  return found;
}

const DEGREE = PI / 180;
const q = new Float64Array(4), world = new Float64Array(4), v = new Float64Array(3), axis = new Float64Array(3), local = new Float64Array(3);

/** `q` is the turn of `degrees` nose up about the unit axis (x, y, z), which points left. */
function about(x: number, y: number, z: number, degrees: number): void {
  const half = -degrees * DEGREE / 2, s = detSin(half);
  q[0] = x * s;
  q[1] = y * s;
  q[2] = z * s;
  q[3] = detCos(half);
}

/** The turn of `bone`'s parent in model space, from the pose's own turns, into `world`. */
function parentTurn(rig: Rig, pose: Pose, bone: number): void {
  world[0] = world[1] = world[2] = 0;
  world[3] = 1;
  for (let b = rig.parent[bone]!; b >= 0; b = rig.parent[b]!) quatMul(world, 0, pose.rot, b * 4, world, 0);
}

/** Turns `bone` by `degrees` nose up about the model-space `axis`, in its parent's frame. */
function pitchBone(rig: Rig, pose: Pose, bone: number, degrees: number): void {
  parentTurn(rig, pose, bone);
  quatUnrotate(world, 0, axis[0]!, axis[1]!, axis[2]!, local, 0);
  about(local[0]!, local[1]!, local[2]!, degrees);
  quatMul(pose.rot, bone * 4, q, 0, pose.rot, bone * 4);
}

/**
 * Leans `pose` for a sweep's height by the share `weight` of `lean`. The hips pitch about the hip line and the thighs
 * turn back, so the feet stay. The neck pitches further, and the rest of the neck and the head turn back by the sum.
 * The head, jaw and blade keep the turn the clip gave them and only move up or down.
 */
export function sweepTilt(rig: Rig, pose: Pose, lean: Lean, weight: number): void {
  const bones = leanBones(rig);
  if (!bones || weight <= 0) return;
  const hips = lean.pelvis * weight, neck = lean.neck * weight;
  const [ax, ay, az] = bones.axis, [cx, cy, cz] = bones.centre, rot = pose.rot;
  // The hip line in model space. Every turn below is about it, so it is the same line before and after each.
  quatRotate(rot, 0, ax, ay, az, axis, 0);
  // The neck is turned first, from the pose as the clip left it: each bone's turn is put in its parent's frame.
  for (let k = bones.back.length - 1; k >= 0; k--) pitchBone(rig, pose, bones.back[k]![0], -(hips + neck) * bones.back[k]![1]);
  pitchBone(rig, pose, bones.neck, neck);
  // The root turns in its own frame about the line, and moves so the line stays where it was.
  about(ax, ay, az, hips);
  quatRotate(q, 0, cx, cy, cz, v, 0);
  quatRotate(rot, 0, cx - v[0]!, cy - v[1]!, cz - v[2]!, v, 0);
  for (let k = 0; k < 3; k++) pose.root[k]! += v[k]!;
  quatMul(rot, 0, rot, 0, q, 0);
  q[0] = -q[0]!;
  q[1] = -q[1]!;
  q[2] = -q[2]!;
  for (const thigh of bones.thighs) quatMul(rot, thigh * 4, q, 0, rot, thigh * 4);
}

const smooth = (u: number): number => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));

/** How much of the sweep's lean clip `t` has on `tick`: 0 for a clip that does not lean. */
export function leanWeight(t: SwordTiming, tick: number): number {
  if (!t.lean) return 0;
  const { in: a, out: b } = t.lean;
  return (a ? smooth((tick - a[0]) / (a[1] - a[0])) : 1) * (b ? 1 - smooth((tick - b[0]) / (b[1] - b[0])) : 1);
}

/** Solves `a`'s rig on `tick` of sword clip `clip` into `out`: the clip, the jaw's clamp, then `lean` by `weight`. */
export function wieldPose(a: Wielder, clip: Clip, tick: number, lean: Lean | null, weight: number, pose: Pose, out: Solved): void {
  sampleClip(clip, tick, pose);
  if (a.wieldHold) layer(pose, a.wieldHold, 0, a.wieldBones);
  if (lean) sweepTilt(a.rig, pose, lean, weight);
  solve(a.rig, pose, out);
}

const m = new Float64Array(12);

/**
 * The blade's guard and tip in model space from tick `from` to `to` of `clip`, a sample every `step` ticks: six numbers
 * a sample, the guard then the tip. `blade` is the part of the sword's length that cuts (HeavyFacet.blade).
 */
export function bladePath(a: Wielder, clip: Clip, t: SwordTiming, h: HeldLocal, side: number, blade: { readonly from: number; readonly to: number }, from: number, to: number, step: number, lean: Lean | null = null): Float32Array {
  const count = Math.floor((to - from) / step) + 1, out = new Float32Array(count * 6);
  const rig = a.rig, pose = rig.f, solved = rig.solved;
  for (let i = 0; i < count; i++) {
    const tick = from + i * step;
    wieldPose(a, clip, tick, lean, leanWeight(t, tick), pose, solved);
    wieldIn(solved, h, side, t.regrip ?? null, tick, m);
    for (let k = 0; k < 3; k++) {
      out[i * 6 + k] = m[k]! + m[9 + k]! * blade.from;
      out[i * 6 + 3 + k] = m[k]! + m[9 + k]! * blade.to;
    }
  }
  return out;
}
