import { Pose, sampleClip, type Clip } from "../../shared/anim/clip.ts";
import { B_FOOT_L, B_FOOT_R, B_HAND_L, B_HAND_R, B_HIPS, B_TOE_L, B_TOE_R, HUMAN, HUMAN_BONES } from "../../shared/anim/human.ts";
import { SWIM_LIFT } from "../../shared/anim/pose.ts";
import { reachAnkles, reachSeatWrists } from "../../shared/anim/seat-fit.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { BODY_REACH } from "../../shared/anim/zones.ts";

import { poseReach } from "../art/measure.ts";
import { artModule } from "../art/source.ts";

const { RIGS } = await artModule("core/humans/human-bodies/rigs.ts") as { RIGS: readonly (readonly number[])[] };
// A single take serves both sets of limb lengths; each body takes half the residual.
const fitRest = Float32Array.from(HUMAN.rest, (_, i) => (RIGS[0]![i]! + RIGS[1]![i]!) / 2);

const limbs = { leftFoot: B_FOOT_L, rightFoot: B_FOOT_R, leftHand: B_HAND_L, rightHand: B_HAND_R } as const;
type Limb = keyof typeof limbs;
const names = Object.keys(limbs) as Limb[];

export interface ContactFit {
  lying?: boolean;
  /** The seat surface above the floor, in metres. */
  seat?: number;
  /** A uniform upward correction measured on the two skinned bodies. */
  clearance?: number;
  /** Align the first hip joint with the neighbouring phase in model space. */
  rootXZ?: readonly [number, number];
  pins?: readonly { bone: Limb; from: number; to: number; at: readonly [number, number, number] }[];
}

interface Plant {
  limb: Limb;
  from: number;
  to: number;
  at: readonly [number, number, number];
}

function positions(clip: Clip, rest: Float32Array): Float32Array[] {
  const pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
  return Array.from({ length: clip.frames }, (_, f) => {
    sampleClip(clip, f, pose);
    solve(HUMAN, pose, solved, rest);
    return solved.pos.slice();
  });
}

function plantRuns(frames: Float32Array[], loop: boolean): Plant[] {
  const runs: Plant[] = [];
  for (const limb of names) {
    const b = limbs[limb] * 3;
    const low = Math.min(...frames.map(p => p[b + 1]!));
    if (low > (limb.endsWith("Hand") ? .105 : .17)) continue;
    const n = frames.length;
    const planted = frames.map((p, i) => {
      const prev = frames[i > 0 ? i - 1 : loop ? n - 1 : 0]!;
      const speed = Math.hypot(p[b]! - prev[b]!, p[b + 1]! - prev[b + 1]!, p[b + 2]! - prev[b + 2]!);
      return p[b + 1]! < low + .03 && speed < .016;
    });
    // Start on a gap so a footprint that spans a loop seam stays one footprint.
    const first = loop ? Math.max(0, planted.indexOf(false)) : 0;
    let start = first;
    for (let i = first; i <= first + n; i++) {
      if (i < first + n && planted[i % n]) continue;
      if (i - start >= 4) runs.push({ limb, from: start, to: i - 1, at: [0, 0, 0] });
      start = i + 1;
    }
  }
  return runs;
}

/** The worst separation in each footprint, with the planted intervals taken from the original motion. */
export function plantedDrift(clip: Clip, reference: Clip = clip, rest: Float32Array = HUMAN.rest): number {
  const frames = positions(clip, rest);
  const runs = plantRuns(clip === reference && rest === HUMAN.rest ? frames : positions(reference, HUMAN.rest), reference.loop);
  let worst = 0;
  for (const run of runs) {
    const b = limbs[run.limb] * 3;
    for (let i = run.from; i <= run.to; i++) for (let j = i + 1; j <= run.to; j++) {
      const a = frames[i % frames.length]!, z = frames[j % frames.length]!;
      worst = Math.max(worst, Math.hypot(a[b]! - z[b]!, a[b + 1]! - z[b + 1]!, a[b + 2]! - z[b + 2]!));
    }
  }
  return worst;
}

/** Includes capsule radii, matching the sphere the shot broad phase uses. */
export function clipReach(clip: Clip): number {
  const pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
  let reach = 0;
  const lift = clip.id === "human/swim" || clip.id === "human/swim_idle" ? SWIM_LIFT : 0;
  for (let f = 0; f < clip.frames; f++) {
    sampleClip(clip, f, pose);
    pose.root[1]! += lift;
    solve(HUMAN, pose, solved);
    reach = Math.max(reach, poseReach(solved));
  }
  return reach;
}

export function fitContacts(clip: Clip, fit: ContactFit): Clip {
  const out = { ...clip, root: clip.root.slice(), rot: clip.rot.slice() };
  const frames = positions(clip, HUMAN.rest);
  const rise = frames.map(p => {
    const limbs = Math.max(0, .087 - Math.min(p[B_FOOT_L * 3 + 1]!, p[B_FOOT_R * 3 + 1]!),
      .014 - Math.min(p[B_TOE_L * 3 + 1]!, p[B_TOE_R * 3 + 1]!), .036 - Math.min(p[B_HAND_L * 3 + 1]!, p[B_HAND_R * 3 + 1]!));
    if (!fit.lying) return limbs;
    const hips = p[B_HIPS * 3 + 1]!, planted = Math.max(0, Math.min(1, (.105 - hips) / .04));
    return limbs + (Math.max(0, .13 - hips) - limbs) * planted;
  });
  const runs = plantRuns(frames, clip.loop);
  const anchors = positions(clip, fitRest);
  for (let f = 0; f < clip.frames; f++) {
    const before = rise[Math.max(0, f - 1)]!, after = rise[Math.min(clip.frames - 1, f + 1)]!;
    const lift = Math.max(rise[f]!, (before + 2 * rise[f]! + after) / 4);
    out.root[f * 3 + 1]! += lift;
    for (let i = 1; i < anchors[f]!.length; i += 3) anchors[f]![i]! += lift;
  }
  if (fit.seat !== undefined) {
    if (!Number.isFinite(fit.seat) || fit.seat <= 0) throw new Error(`${clip.id}: invalid seat height`);
    const seated = Math.min(...frames.map((_, f) => HUMAN.rest[B_HIPS * 3 + 1]! + out.root[f * 3 + 1]!));
    // The cushion supports the seat bones 5.5 cm below the pelvis joint.
    const adjustment = fit.seat + .055 - seated;
    for (let f = 0; f < clip.frames; f++) {
      const y = HUMAN.rest[B_HIPS * 3 + 1]! + out.root[f * 3 + 1]!;
      const weight = Math.max(0, Math.min(1, (.85 - y) / Math.max(.01, .85 - seated)));
      out.root[f * 3 + 1]! += adjustment * weight * weight * (3 - 2 * weight);
    }
  }
  for (const run of runs) {
    const at: [number, number, number] = [0, 0, 0];
    for (let f = run.from; f <= run.to; f++) for (let k = 0; k < 3; k++) at[k]! += anchors[f % clip.frames]![limbs[run.limb] * 3 + k]! / (run.to - run.from + 1);
    if (fit.lying && run.limb.endsWith("Foot")) at[1] = Math.max(at[1], .087);
    if (fit.lying && run.limb.endsWith("Hand")) at[1] = Math.max(at[1], .036);
    run.at = at;
  }
  for (const pin of fit.pins ?? []) {
    if (pin.from < 0 || pin.to >= clip.frames || pin.from > pin.to) throw new Error(`${clip.id}: pin outside clip`);
    runs.push({ ...pin, limb: pin.bone });
  }
  const pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
  const ankles = new Float64Array(6), wrists = new Float64Array(6);
  for (let f = 0; f < clip.frames; f++) {
    sampleClip(out, f, pose);
    solve(HUMAN, pose, solved, fitRest);
    ankles.fill(NaN);
    wrists.fill(NaN);
    if (fit.seat !== undefined) {
      // A foot between planted runs still follows its original path above the floor.
      for (const [side, bone] of [B_FOOT_L, B_FOOT_R].entries()) ankles.set(anchors[f]!.subarray(bone * 3, bone * 3 + 3), side * 3);
    }
    for (const run of runs) {
      const phase = clip.loop ? f + Math.round(((run.from + run.to) / 2 - f) / clip.frames) * clip.frames : f;
      const weight = Math.max(0, Math.min(1, (phase - run.from + 4) / 4, (run.to - phase + 4) / 4));
      if (weight <= 0) continue;
      const dst = run.limb.endsWith("Foot") ? ankles : wrists;
      const side = run.limb.startsWith("left") ? 0 : 3, b = limbs[run.limb] * 3;
      for (let k = 0; k < 3; k++) dst[side + k] = solved.pos[b + k]! + (run.at[k]! - solved.pos[b + k]!) * weight;
    }
    if (Number.isFinite(ankles[0]!) || Number.isFinite(ankles[3]!)) reachAnkles(pose, solved, fitRest, ankles);
    if (Number.isFinite(wrists[0]!) || Number.isFinite(wrists[3]!)) reachSeatWrists(pose, solved, fitRest, null, wrists);
    out.rot.set(pose.rot, f * HUMAN_BONES * 4);
  }
  if (fit.clearance !== undefined) {
    if (!Number.isFinite(fit.clearance) || fit.clearance < 0) throw new Error(`${clip.id}: invalid clearance`);
    for (let f = 0; f < clip.frames; f++) out.root[f * 3 + 1]! += fit.clearance;
  }
  if (fit.rootXZ) {
    const dx = fit.rootXZ[0] - HUMAN.rest[B_HIPS * 3]! - out.root[0]!;
    const dz = fit.rootXZ[1] - HUMAN.rest[B_HIPS * 3 + 2]! - out.root[2]!;
    for (let f = 0; f < clip.frames; f++) {
      out.root[f * 3]! += dx;
      out.root[f * 3 + 2]! += dz;
    }
  }
  return out;
}

export function checkReach(clip: Clip): void {
  const reach = clipReach(clip);
  if (reach > BODY_REACH) throw new Error(`${clip.id}: hit capsules reach ${reach.toFixed(3)} m outside ${BODY_REACH} m`);
}
