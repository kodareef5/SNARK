// The griffin's built rig and skin for its clip tests, and what they measure on a posed frame.

import { readFileSync } from "node:fs";
import { Pose, sampleClip, type Clip } from "../../shared/anim/clip.ts";
import { buildRigs, type Rig } from "../../shared/anim/rigs.ts";
import { Solved, boneToModel, solve } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";
import { fromArt } from "./needs-art.ts";

const made = fromArt(() => {
  const pack = parsePack(new Uint8Array(readFileSync("assets/source/core/creatures/griffin/griffin.snpk")));
  const levels = unpackMeshes(pack).find((m) => m.id === "core:griffin")!.lods;
  // The first flat level: a vertex follows one bone, which is enough to say where the wings are.
  return { rig: buildRigs(pack.header.rigs, pack.clips).get("core:griffin")!, lod: levels[2]!, fine: levels[0]! };
});
export const rig: Rig = made?.rig;
export const fine = made?.fine;

/** The clips a standing griffin plays that start and end on the idle's first frame. */
export const FROM_STANDING = ["idle_tilt", "idle_scent", "idle_sentry", "idle_mantle", "idle_preen_l", "idle_preen_r", "idle_sway", "attack", "call", "startled", "turn", "beak_high", "beak_mid", "beak_low", "talon_l", "talon_r", "pounce"];
/** Every clip it plays on the ground. */
export const GROUND = ["idle", "walk", "run", "amble", "stalk", "strut", ...FROM_STANDING];
export const GAITS = ["walk", "run", "amble", "stalk", "strut"];
export const SOLES = ["fore_sole_l", "fore_sole_r", "hind_sole_l", "hind_sole_r"];

const pose = fromArt(() => new Pose(rig.bones)), solved = fromArt(() => new Solved(rig.bones));

export const clip = (name: string): Clip => {
  const c = rig.clips.get(name);
  if (!c) throw new Error(`the griffin has no clip ${name}`);
  return c;
};

/** The rig posed at `frame` of a clip. The same object every call. */
export function posed(name: string, frame: number): Solved {
  sampleClip(clip(name), frame, pose);
  solve(rig, pose, solved);
  return solved;
}

/** Every joint's place at a frame of a clip, in metres. */
export function joints(name: string, frame: number): Float32Array {
  return posed(name, frame).pos.slice();
}

/** The farthest any joint is between two sets of joints, in metres. */
export function apart(a: Float32Array, b: Float32Array): number {
  let far = 0;
  for (let i = 0; i < a.length; i += 3) far = Math.max(far, Math.hypot(a[i]! - b[i]!, a[i + 1]! - b[i + 1]!, a[i + 2]! - b[i + 2]!));
  return far;
}

/** Where a socket is on the rig as it was last posed. */
export function socketAt(name: string): [number, number, number] {
  const s = rig.sockets.get(name);
  if (!s) throw new Error(`the griffin has no socket ${name}`);
  const out: [number, number, number] = [0, 0, 0];
  boneToModel(solved, s.bone, s.x, s.y, s.z, out);
  return out;
}

const wingVertices = fromArt(() => {
  const out: number[] = [];
  for (let v = 0; v < made.lod.bones!.length; v++) if (rig.names[made.lod.bones![v]!]!.startsWith("wing_")) out.push(v);
  return out;
});

/**
 * How near the wings' skin comes to a rider on a seat, on the rig as it was last posed, in metres. The rider is a
 * trunk and head: a capsule 0.22 m thick from the seat to 0.85 m up it. Under 0 the wing is inside the rider.
 */
export function wingClearance(seat: string): number {
  const s = rig.sockets.get(seat)!, a = [0, 0, 0], b = [0, 0, 0], p = [0, 0, 0];
  boneToModel(solved, s.bone, s.x, s.y + 0.1, s.z, a);
  boneToModel(solved, s.bone, s.x, s.y + 0.85, s.z, b);
  const d = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!], length2 = d[0]! * d[0]! + d[1]! * d[1]! + d[2]! * d[2]!;
  const { positions, bones } = made.lod;
  let near = Infinity;
  for (const v of wingVertices) {
    const bone = bones![v]!;
    boneToModel(solved, bone, positions[v * 3]! - rig.rest[bone * 3]!, positions[v * 3 + 1]! - rig.rest[bone * 3 + 1]!, positions[v * 3 + 2]! - rig.rest[bone * 3 + 2]!, p);
    const t = Math.max(0, Math.min(1, ((p[0]! - a[0]!) * d[0]! + (p[1]! - a[1]!) * d[1]! + (p[2]! - a[2]!) * d[2]!) / length2));
    near = Math.min(near, Math.hypot(p[0]! - a[0]! - d[0]! * t, p[1]! - a[1]! - d[1]! * t, p[2]! - a[2]! - d[2]! * t));
  }
  return near - 0.22;
}
