// Each key places the ankles and wrists from the hips, in chassis axes, for the left-hand door.
import { detCos, detSin, TAU } from "../math/scalar.ts";
import { blendPose, Pose } from "./clip.ts";
import { B_CHEST, B_HEAD, B_HIPS, B_NECK, B_SPINE, HUMAN } from "./human.ts";
import { arm, fist, foot, type Side } from "./limb-pose.ts";
import { PoseBuilder } from "./pose-builder.ts";

type Point = readonly [number, number, number];
interface Stance {
  yaw: number;
  tip: number;
  fold?: number;
  twist: number;
  nod: number;
  look?: number;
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
const reach = { ...brace, yaw: -60, tip: 23, twist: -12, nod: 10, lead: [.11,-.57,.18], trail: [.46,-.57,-.14], near: [-.39,.23,.12] } satisfies Stance;
const grab = { ...reach, tip: 24, twist: -5, nod: 10, near: [-.35,.22,.12], far: [-.30,.28,-.07], grip: .92 } satisfies Stance;
const weighted = { ...grab, yaw: -68, tip: 18, twist: -3, lead: [.09,-.58,.20], trail: [.43,-.59,-.21], nod: 8 } satisfies Stance;
const pull = { ...weighted, yaw: -79, tip: 19, twist: 6, lead: [-.31,-.64,.19], trail: [.29,-.66,-.18] } satisfies Stance;
const give = { ...pull, yaw: -45, tip: -13, twist: 25, nod: -4, near: [-.30,.28,.05], far: [-.18,.18,-.24], grip: .25 } satisfies Stance;
const duck = { ...give, yaw: -32, tip: 48, twist: -28, nod: 23, lead: [-.26,-.10,.23], trail: [.26,-.59,-.09], near: [-.23,.26,.25], far: [.17,.15,-.14] } satisfies Stance;
const swing = { ...duck, yaw: -15, tip: 21, twist: -8, nod: 12, lead: [.08,-.32,.38], trail: [.24,-.16,.12], far: [.13,.27,.28] } satisfies Stance;
const wheel = { ...swing, yaw: 0, tip: 4, twist: 1, nod: 1, lead: [.13,-.37,.44], trail: [-.11,-.30,.33], near: [.13,.33,.34], far: [-.13,.30,.36], grip: .65 } satisfies Stance;

const startle: Stance = {
  yaw: 2, tip: 2, twist: 6, nod: -9, lead: [.13,-.43,.4], trail: [-.13,-.43,.36],
  near: [.19,.30,.31], far: [-.17,.32,.30], grip: .28,
};
const flinch = { ...startle, tip: 9, twist: 15, nod: -6, look: 26, near: [.21,.47,.24], far: [-.13,.43,.23], grip: .06 } satisfies Stance;
const shield = { ...flinch, tip: 13, twist: 20, nod: -4, look: 44, near: [.22,.56,.16], far: [-.12,.52,.22] } satisfies Stance;
const caught = { ...shield, tip: 11, twist: 16, nod: 2, look: 48, lead: [.15,-.41,.40], near: [.23,.52,.12] } satisfies Stance;
const unseat = { ...caught, yaw: 12, tip: 25, fold: 12, twist: 3, look: 55, lead: [.06,-.36,.34], trail: [-.23,-.31,.39] } satisfies Stance;
const sill = { ...unseat, yaw: 27, tip: 44, fold: 36, nod: 11, lead: [-.06,-.24,.29], trail: [-.36,-.23,.26], near: [.19,.26,.23], far: [-.37,.38,.10] } satisfies Stance;
const spill = { ...sill, yaw: 46, tip: 29, fold: 48, twist: -20, lead: [-.18,-.36,.31], trail: [-.40,-.17,.17], near: [.23,.18,.25], far: [-.47,.35,.05] } satisfies Stance;
const clear = { ...spill, yaw: 51, tip: 19, fold: 55, nod: 8 } satisfies Stance;
const thrown = { ...spill, yaw: 55, tip: 33, fold: 28, nod: 4, look: 46, lead: [-.20,-.44,.26], trail: [-.38,-.21,.09], near: [.24,.20,.15], far: [-.52,.31,-.02] } satisfies Stance;

type Key = readonly [time: number, stance: Stance];
export const WIND: readonly Key[] = [[0,ready],[.10,step],[.20,catchHandle],[.32,open],[.48,brace],[.66,reach],[.82,grab],[1,weighted]];
export const HAUL: readonly Key[] = [[0,weighted],[3,pull],[6,give],[9,{ ...give, yaw: -38, twist: 8 }],[12,duck],[16,swing],[19,wheel],[21,wheel]];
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
    foot(b, s, [which * ankle[0], pelvis[1]! + ankle[1], pelvis[2]! + ankle[2]],
      [s * detSin(yaw) + .16, .04, detCos(yaw)]);
    b.reach(arm(s).upper, side * wrist[0], pelvis[1]! + wrist[1], pelvis[2]! + wrist[2], s * .30, -.9, -which * .35);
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
