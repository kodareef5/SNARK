// Each key places the ankles and wrists from the hips, in chassis axes, for the left-hand door.
import { detCos, detSin, TAU } from "../math/scalar.ts";
import { blendPose, Pose } from "./clip.ts";
import { B_CHEST, B_HEAD, B_HIPS, B_NECK, B_SPINE, HUMAN } from "./human.ts";
import { arm, fist, foot, leg, type Side } from "./limb-pose.ts";
import { PoseBuilder } from "./pose-builder.ts";

type Point = readonly [number, number, number];
interface Stance {
  yaw: number;
  tip: number;
  fold?: number;
  twist: number;
  nod: number;
  look?: number;
  leadYaw?: number;
  trailYaw?: number;
  leadKnee?: Point;
  trailKnee?: Point;
  lead: Point;
  trail: Point;
  near: Point;
  far: Point;
  grip: number;
}
const ready: Stance = {
  yaw: -48, tip: 3, twist: -4, nod: 1,
  lead: [-.12,-.81,.12], trail: [.12,-.81,-.10], near: [.08,.00,.21], far: [.14,-.01,-.18], grip: .12,
};
const step = { ...ready, yaw: -58, tip: -5, twist: -12, lead: [-.18,-.72,.13], far: [.20,.02,-.19] } satisfies Stance;
const catchHandle = { ...step, yaw: -99, tip: 17, nod: 32, lead: [-.27,-.67,.15], trail: [.14,-.66,-.12], near: [-.18,.12,.28], grip: .6 } satisfies Stance;
const open = { ...catchHandle, tip: 12, twist: 5, nod: 25, lead: [-.26,-.67,.17], far: [.13,.20,-.12] } satisfies Stance;
const brace = { ...open, yaw: -65, tip: 18, twist: -10, nod: 4, trail: [.26,-.65,-.17], far: [-.17,.22,-.20] } satisfies Stance;
const reach = { ...brace, leadYaw: -70, trailYaw: -60, yaw: -60, tip: 23, twist: -12, nod: 10, lead: [.15,-.57,.14], leadKnee: [.90,-.35,-.45], trailKnee: [.30,-.2,-.85], trail: [.46,-.57,-.14], near: [-.39,.23,.12] } satisfies Stance;
const grab = { ...reach, tip: 24, twist: -5, nod: 10, near: [-.35,.22,.12], far: [-.30,.28,-.07], grip: .92 } satisfies Stance;
const weighted = { ...grab, yaw: -68, tip: 18, twist: -3, lead: [.20,-.58,-.03], trail: [.43,-.59,-.21], nod: 8 } satisfies Stance;
const pull = { ...weighted, yaw: -95, tip: 12, twist: -8, lead: [.22,-.64,-.08], trail: [.29,-.66,-.18] } satisfies Stance;
const guide = { ...pull, lead: [-.23,-.67,.02], leadKnee: [-.74,-.42,.11], yaw: -130, tip: 21, twist: -18, nod: 5, near: [-.36,.27,-.16], far: [-.26,.28,-.31], grip: .58 } satisfies Stance;
const pivot = { ...guide, yaw: -112, tip: 16, twist: -12, lead: [-.18,-.78,-.28], leadKnee: [.12,-.35,.18] } satisfies Stance;
const give = { ...guide, yaw: -146, tip: 12, twist: -8, nod: 3, near: [-.28,.25,-.29], far: [-.18,.26,-.39], grip: .12 } satisfies Stance;
const duck = { ...give, leadYaw: -85, leadKnee: [-.90,.0,-.44], yaw: -58, tip: 48, twist: -28, nod: 23, lead: [-.30,-.17,-.20], trail: [.26,-.59,-.28], near: [-.30,.26,-.02], far: [.17,.15,-.14] } satisfies Stance;
const swing = { ...duck, leadYaw: -40, trailYaw: -50, leadKnee: [-.3,.08,.83], trailKnee: [-.6,.05,.55], yaw: -15, tip: 21, twist: -8, nod: 12, lead: [-.07,-.35,.15], trail: [-.22,-.31,-.05], far: [.13,.27,.28] } satisfies Stance;
const wheel = { ...swing, leadYaw: 0, trailYaw: 0, leadKnee: [.03,.05,1], trailKnee: [-.12,.05,1], yaw: 0, tip: 4, twist: 1, nod: 1, lead: [.11,-.37,.41], trail: [-.11,-.30,.33], near: [.13,.33,.34], far: [-.13,.30,.36], grip: .65 } satisfies Stance;

const startle: Stance = {
  yaw: 2, tip: 2, twist: 6, nod: -9, lead: [.13,-.43,.4], trail: [-.13,-.43,.36],
  near: [.19,.30,.31], far: [-.17,.32,.30], grip: .28,
};
const flinch = { ...startle, tip: 9, twist: 15, nod: -6, look: 26, near: [.21,.47,.24], far: [-.13,.43,.23], grip: .06 } satisfies Stance;
const shield = { ...flinch, tip: 13, twist: 20, nod: -4, look: 44, near: [.22,.56,.16], far: [-.12,.52,.22] } satisfies Stance;
const caught = { ...shield, leadKnee: [-.16,.06,1], trailKnee: [-.45,.03,.9], tip: 11, twist: 16, nod: 2, look: 48, lead: [.15,-.41,.40], near: [.23,.52,.12] } satisfies Stance;
const unseat = { ...caught, yaw: 12, tip: 25, fold: 12, twist: 3, look: 55, lead: [-.13,-.36,.31], leadKnee: [-.20,.02,.95], trailKnee: [-.95,.03,.36], trail: [-.23,-.31,.39] } satisfies Stance;
const sill = { ...unseat, yaw: 27, tip: 44, fold: 36, nod: 11, lead: [-.16,-.29,.23], leadKnee: [-.22,.05,.95], trailKnee: [-1,.08,.19], trail: [-.36,-.23,.26], near: [.19,.26,.23], far: [-.37,.38,.10] } satisfies Stance;
const spill = { ...sill, leadKnee: [.06,.04,1], yaw: 14, tip: 32, fold: 37, twist: -16, lead: [-.18,-.36,.31], trail: [-.40,-.17,.17], near: [.23,.18,.25], far: [-.47,.35,.05] } satisfies Stance;
const clear = { ...spill, yaw: 14, tip: 16, fold: 16, nod: 8 } satisfies Stance;
const thrown = { ...spill, yaw: 3, tip: 7, fold: -24, twist: 13, nod: 5, look: 32, lead: [-.06,-.51,.30], trail: [-.24,-.30,.28], near: [.30,.32,.08], far: [-.41,.37,.03] } satisfies Stance;

type Key = readonly [time: number, stance: Stance];
export const WIND: readonly Key[] = [[0,ready],[.10,step],[.20,catchHandle],[.32,open],[.48,brace],[.66,reach],[.82,grab],[1,weighted]];
export const HAUL: readonly Key[] = [[0,weighted],[3,pull],[4.5,pivot],[6,guide],[8,give],[12,duck],[16,swing],[19,wheel],[21,wheel]];
export const HELD: readonly Key[] = [[0,startle],[.23,startle],[.53,flinch],[.78,shield],[1,caught]];
export const OUT: readonly Key[] = [[0,caught],[2,unseat],[4,sill],[6,spill],[7,clear],[8,thrown]];

const mirrors = [new WeakMap<Stance, Pose>(), new WeakMap<Stance, Pose>()] as const;

function keyPose(k: Stance, side: Side): Pose {
  const cache = mirrors[side > 0 ? 0 : 1], kept = cache.get(k);
  if (kept) return kept;
  const b = new PoseBuilder(), yaw = k.yaw * side * TAU / 360, pelvis = HUMAN.rest;
  b.turn(B_HIPS, 0, k.yaw * side, k.tip * side * .24)
    .turn(B_SPINE, (k.fold ?? 0) * .55, k.twist * side * .45, k.tip * side * .42)
    .turn(B_CHEST, (k.fold ?? 0) * .45, k.twist * side * .55, k.tip * side * .34)
    .turn(B_NECK, k.nod * .6, ((k.look ?? 0) * .45 - k.twist * .2) * side, -k.tip * side * .22)
    .turn(B_HEAD, k.nod * .4, ((k.look ?? 0) * .55 - k.twist * .3) * side, -k.tip * side * .15);
  for (const which of [1, -1] as const) {
    const s = side * which as Side, ankle = which > 0 ? k.lead : k.trail, wrist = which > 0 ? k.near : k.far;
    const knee = which > 0 ? k.leadKnee : k.trailKnee;
    foot(b, s, [which * ankle[0], pelvis[1]! + ankle[1], pelvis[2]! + ankle[2]],
      knee ? [which * knee[0], knee[1], knee[2]] : [s * detSin(yaw) + .16, .04, detCos(yaw)]);
    const footYaw = which > 0 ? k.leadYaw : k.trailYaw;
    if (footYaw) b.turn(leg(s).foot, 0, side * footYaw);
    const elbowX = s * .55 * detCos(yaw) - .35 * detSin(yaw);
    const elbowZ = -s * .55 * detSin(yaw) - .35 * detCos(yaw);
    b.reach(arm(s).upper, side * wrist[0], pelvis[1]! + wrist[1], pelvis[2]! + wrist[2], elbowX, -.8, elbowZ);
    fist(b, s, k.grip);
  }
  cache.set(k, b.pose);
  return b.pose;
}

export function jackPose(keys: readonly Key[], time: number, side: Side, out: Pose): void {
  let i = 0;
  while (i + 2 < keys.length && time > keys[i + 1]![0]) i++;
  const [start, a] = keys[i]!, [end, b] = keys[i + 1]!;
  const t = Math.max(0, Math.min(1, (time - start) / (end - start)));
  blendPose(out, keyPose(a, side), keyPose(b, side), t * t * (3 - 2 * t));
}
