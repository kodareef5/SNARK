// The hips pass over the supporting hand and lead foot as a fallen survivor rises.
import { detCos, detSin, TAU } from "../math/scalar.ts";
import { STANCE_CROUCH, STANCE_PRONE } from "../sim/stance.ts";
import { Pose, blendPose } from "./clip.ts";
import { B_CHEST, B_HEAD, B_HIPS, B_NECK, B_SPINE, B_UPPER_ARM_L, B_UPPER_ARM_R } from "./human.ts";
import { arm, foot, hand, leg, type Side } from "./limb-pose.ts";
import { PoseBuilder } from "./pose-builder.ts";

type Point = [number, number, number];
interface Shape {
  hips: Point;
  /** Hip pitch, hip roll toward the support arm, and forward bend through the back. */
  back: Point;
  palms: [Point, Point];
  ankles: [Point, Point];
}
type Key = [tick: number, shape: Shape];

const sole = .087, palm = .036;
const leftPalm: Point = [.28, palm, .29], rightPalm: Point = [.26, palm, .32];
const behind: Point = [.34, palm, -.20], lead: Point = [.15, sole, .12];
const split: Shape = {
  hips: [.045, .50, -.08], back: [27, -6, 15],
  palms: [[.28, .48, .24], [.24, .51, .30]], ankles: [lead, [.17, .15, -.48]],
};
const step: Shape = {
  hips: [.07, .72, .015], back: [13, -4, 9],
  palms: [[.29, .73, .18], [.23, .82, .22]], ankles: [[.15, .135, .12], [.16, .20, -.31]],
};
const tall: Shape = {
  hips: [.015, .87, -.025], back: [2, -1, 4],
  palms: [[.28, .89, .10], [.25, .91, .14]], ankles: [[.15, .11, .12], [.14, .11, -.16]],
};
const elbows: Shape = {
  hips: [0, .195, .045], back: [82, 0, -27],
  palms: [[.22, .08, .65], [.23, .08, .64]], ankles: [[.18, .20, -.75], [.19, .20, -.74]],
};

const plant: Shape = {
  hips: [0, .15, .00], back: [86, 1, -7],
  palms: [leftPalm, rightPalm], ankles: [[.12, .17, -.81], [.12, .17, -.81]],
};
const push: Shape = {
  hips: [-.025, .225, -.045], back: [74, 5, -10],
  palms: [leftPalm, rightPalm], ankles: [[.24, .18, -.58], [.15, .17, -.75]],
};
const tuck: Shape = {
  hips: [-.045, .33, -.14], back: [65, 5, -5],
  palms: [leftPalm, [.28, .15, .29]], ankles: [[.23, .18, -.10], [.15, .17, -.75]],
};
const lunge: Shape = {
  hips: [.015, .41, -.13], back: [42, -3, 4],
  palms: [[.29, .24, .30], [.26, .32, .34]], ankles: [lead, [.15, .17, -.75]],
};
const lyingDown: Shape = {
  hips: [0, .13, 0], back: [90, 0, 0], palms: [[.328, .151, .029], [.328, .151, .029]],
  ankles: [[.109, .173, -.822], [.109, .173, -.822]],
};
const faceDown: Key[] = [[0, lyingDown], [3, plant], [7, push], [10, tuck], [14, lunge], [18, split], [23, step], [29, tall]];

const brace: Shape = {
  hips: [.02, .16, .00], back: [-80, -26, 18],
  palms: [behind, [.24, .20, -.14]], ankles: [[.18, .10, .68], [.16, .10, .78]],
};
const curl: Shape = {
  hips: [.045, .18, -.015], back: [-65, -32, 22],
  palms: [behind, [.15, .30, .0]], ankles: [[.19, sole, .37], [.23, .13, .53]],
};
const sit: Shape = {
  hips: [.055, .22, -.08], back: [-16, -27, 15],
  palms: [behind, [.17, .40, .21]], ankles: [lead, [.28, .15, .05]],
};
const kneel: Shape = {
  hips: [.045, .34, -.13], back: [18, -12, 12],
  palms: [[.33, .20, -.12], [.22, .42, .30]], ankles: [lead, [.27, .16, -.35]],
};
const lyingUp: Shape = {
  hips: [0, .13, 0], back: [-90, 0, 0], palms: [[.328, .109, -.029], [.328, .109, -.029]],
  ankles: [[.109, .087, .822], [.109, .087, .822]],
};
const faceUp: Key[] = [[0, lyingUp], [3, brace], [7, curl], [11, sit], [15, kneel], [18, split], [23, step], [29, tall]];

const side: Shape = {
  hips: [.02, .19, -.04], back: [-23, -74, 18],
  palms: [behind, [.23, .20, .06]], ankles: [[.22, .13, .20], [.35, .18, .10]],
};
const turnOver: Shape = {
  hips: [.01, .22, -.055], back: [43, -60, 6],
  palms: [[.40, .07, .06], [.15, .12, .26]], ankles: [[.27, .14, -.17], [.36, .14, -.29]],
};
const lowDown: Key[] = [[0, lyingDown], [3, plant], [9, { ...plant, back: [80, 0, -16] }], [18, elbows]];
const lowUp: Key[] = [[0, lyingUp], [3, brace], [7, curl], [12, side], [17, turnOver], [24, elbows]];

function mix(a: Point, b: Point, t: number): Point {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

const sides: Side[] = [1, -1];
const poses = new Map<readonly Key[], Pose[]>();
function frame(keys: readonly Key[], tick: number, up: boolean): Pose {
  let frames = poses.get(keys);
  if (!frames) poses.set(keys, frames = []);
  if (frames[tick]) return frames[tick]!;
  const b = new PoseBuilder();
  if (tick === 0) {
    b.hips(0, .13, 0).turn(B_HIPS, up ? -90 : 90)
      .local(B_UPPER_ARM_L, 0, 0, -1.3 * 180 / Math.PI).local(B_UPPER_ARM_R, 0, 0, 1.3 * 180 / Math.PI);
  } else {
    let i = 0;
    while (i + 2 < keys.length && tick > keys[i + 1]![0]) i++;
    const [start, a] = keys[i]!, [end, c] = keys[i + 1]!;
    const t = Math.min(1, (tick - start) / (end - start));
    const [pitch, roll, bend] = mix(a.back, c.back, t);
    b.hips(...mix(a.hips, c.hips, t)).turn(B_HIPS, pitch, 0, roll)
      .turn(B_SPINE, bend * .60).turn(B_CHEST, bend * .40);
    const plant = Math.min(1, tick / 3);
    const nod = plant * Math.max(-42, Math.min(38, -(pitch + bend) * .58));
    b.turn(B_NECK, nod * .55).turn(B_HEAD, nod * .45);
    for (const [index, s] of sides.entries()) {
      const wrist = mix(a.palms[index]!, c.palms[index]!, t);
      const ankle = mix(a.ankles[index]!, c.ankles[index]!, t);
      wrist[1] += .035 * 4 * plant * (1 - plant);
      ankle[1] += (up ? .015 : .060) * 4 * plant * (1 - plant);
      // An elbow stays above the wrist while the hand presses the floor.
      const sideRoll = Math.max(0, (-roll - 30) / 40);
      hand(b, s, wrist, [.7, .6 + sideRoll * 2, -.7]);
      const m = arm(s), startYaw = up ? -74.5 : 74.5;
      b.level(m.hand).turn(m.hand, 0, (startYaw + (-62 - startYaw) * plant) * s)
        .local(m.hand, (up ? -90 : 90) * (1 - plant) * s).local(m.thumb, 0, 0, 44 * s * plant);
      // A tucked knee swings out clear of the floor before the lead foot comes under it.
      const back = Math.min(1, Math.max(0, (-ankle[2] - .1) / .50));
      const tip = Math.max(0, (ankle[1] - sole) * 465) * Math.min(1, back + .18)
        * (up ? Math.max(-1, Math.min(1, (.32 - ankle[2]) * 5)) : 1);
      let angle = (up ? -90 : 90) * (1 - plant) + tip * plant;
      if (keys === lowDown || keys === lowUp) {
        const last = keys[keys.length - 1]![0], before = keys[keys.length - 2]![0];
        angle += (140 - angle) * Math.max(0, (tick - before) / (last - before));
      }
      // The toes sweep below the ankle while the heel lifts off the floor.
      const rad = angle * TAU / 360, sin = detSin(rad);
      const cos = detCos(rad);
      const clearance = Math.max(.082 * cos, .060 * cos + .189 * sin, .060 * cos - .052 * sin);
      ankle[1] = Math.max(ankle[1], clearance);
      const kneeDown = s < 0 && keys === faceDown ? Math.max(0, Math.min((tick - 5) / 3, 1 + (tick - 11) / 10, (20 - tick) / 3)) : 0;
      foot(b, s, ankle, [.14 + back * .65, sideRoll * .8 + Math.max(0, -pitch / 70) - back * (.35 + kneeDown * .48), 1]);
      b.turn(leg(s).foot, angle);
    }
  }
  return frames[tick] = b.pose;
}

/** Samples the floor contacts in the fall's frame and returns their weight over the player's current pose. */
export function getUpPose(out: Pose, up: boolean, phase: number, stance: number): number {
  const prone = stance === STANCE_PRONE, crouch = stance === STANCE_CROUCH;
  const keys = prone ? up ? lowUp : lowDown : up ? faceUp : faceDown;
  const clock = Math.max(0, Math.min(1, phase)) * 30;
  const tick = Math.min(clock, crouch ? 18 : keys[keys.length - 1]![0]), whole = Math.floor(tick);
  blendPose(out, frame(keys, whole, up), frame(keys, Math.ceil(tick), up), tick - whole);
  const release = prone ? up ? 20 : 8 : crouch ? 15 : 16;
  const t = Math.max(0, (clock - release) / (30 - release));
  return 1 - t * t * (3 - 2 * t);
}
