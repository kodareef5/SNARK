// One throw curve drives the survivor, the foreground hands and the center of the ball.
import { Pose } from "./clip.ts";
import { B_CHEST, B_FOOT_L, B_FOOT_R, B_HAND_L, B_HAND_R, B_HEAD, B_NECK, B_LOWER_ARM_L, B_LOWER_ARM_R, B_SHOULDER_L, B_SHOULDER_R, B_UPPER_ARM_L, B_UPPER_ARM_R, B_SPINE, B_UPPER_CHEST, B_UPPER_LEG_L, B_UPPER_LEG_R, HUMAN } from "./human.ts";
import { PoseBuilder } from "./pose-builder.ts";
import { compile, GRIP_PALM, gripRotation, poseArm, reachShoulder, SAMPLE, sampleMove, S_AT, S_EYE, S_BEND, S_CURL, S_LEFT, S_POLE, S_RIGHT, S_ROLL, S_TWIST, S_LEAN, type ArmKey, type Key } from "./strikes.ts";
import type { AnimState } from "./pose.ts";
import { clamp, detAtan2, detCos, detSin, len3 } from "../math/scalar.ts";
import { quatMulConj, quatNlerp } from "../math/quat.ts";
import { sportTimings } from "../sim/sport-action.ts";
import { sportGripOffset, SPORT_CHEST, SPORT_HEAVE, SPORT_OVERARM, SPORT_UNDERHAND } from "../sim/sport-profile.ts";
import { STANCE_CROUCH } from "../sim/character.ts";
import { ACT_COOL, ACT_DRAW, ACT_HOLD, ACT_SWING } from "../sim/weapon.ts";

type Point = [number, number, number];
type Vec = readonly [number, number, number];
const ballArm = (at: Vec, pole: Vec, roll: number, bend: number, curl: number): ArmKey => ({ at, pole, roll, bend, curl });
const offArm = (at: Vec, pole: Vec): ArmKey => ({ at, pole, roll: 18, curl: .34 });
const LOW: Vec = [-.52, -.85, -.38], WIDE: Vec = [-.92, -.20, -.24], BACK: Vec = [-.68, .10, -.90];
const BRACE: Vec = [.68, -.72, -.30], OUT: Vec = [.81, -.33, -.50];
const rest = ballArm([-.21, .69, .19], LOW, 66, 9, .52);
const free = offArm([.26, .65, .09], BRACE);

// Positions relative to the eye while carrying, loading, driving, releasing and following through.
const EYES: readonly (readonly Vec[])[] = [
  [[-.18,-.12,.40],[-.25,.005,.34],[-.22,.06,.39],[-.27,-.09,.36],[-.07,-.10,.45]],
  [[-.18,-.085,.42],[-.23,-.105,.41],[-.21,-.095,.42],[-.23,-.24,.44],[-.17,-.06,.44]],
  [[-.16,-.13,.45],[-.23,-.13,.43],[-.14,-.09,.44],[0,-.17,.47],[0,-.06,.49]],
  [[-.16,-.10,.44],[-.23,-.135,.43],[-.15,-.09,.45],[0,-.21,.48],[0,-.035,.45]],
];

function shot(style: number, name: string, carry: ArmKey, support: ArmKey, poised: Key, drive: Key, release: Key, follow: Key) {
  const keys: Key[] = [
    { t: 0, r: carry, l: support }, { ...poised, t: 1 }, { ...drive, t: 1.55 },
    { ...release, t: 2 }, { ...follow, t: 2.55 }, { t: 4, r: carry, l: support, twist: 0, lean: 0 },
  ];
  const eyes = EYES[style]!;
  for (let k = 0; k < keys.length; k++) keys[k]!.r = { ...keys[k]!.r, eye: eyes[k % eyes.length]! };
  return compile(name, GRIP_PALM, keys);
}

// The right hand's position keys the center; height is a share of the eye and forward is measured behind the radius.
const MOVES = [
  shot(SPORT_OVERARM, "human/sport_overarm", rest, free,
    { t: 1, r: ballArm([-.32,.96,-.13], BACK, 82, 28,.65), l: offArm([.20,.83,.32], OUT), twist: -24, lean: -5 },
    { t: 1.55, r: ballArm([-.29,1.04,.04], WIDE, 45, 32,.55), l: offArm([.30,.77,.20], BRACE), twist: -7 },
    { t: 2, r: ballArm([-.27,.93,.30], WIDE, 12,-8,.21), l: free, twist: 18, lean: 9 },
    { t: 2.55, r: ballArm([-.04,.75,.35], LOW,-18,-28,.12), twist: 27, lean: 12 }),
  shot(SPORT_UNDERHAND, "human/sport_underhand", rest, free,
    { t: 1, r: ballArm([-.31,.54,-.20], BACK, 84, 10,.68), l: offArm([.25,.76,.24], OUT), twist: -14, lean: 12 },
    { t: 1.55, r: ballArm([-.30,.47,-.02], LOW, 91, 18,.60), twist: -3, lean: 15 },
    { t: 2, r: ballArm([-.24,.85,.39], LOW, 74, 12,.28), l: free, twist: 9, lean: 12 },
    { t: 2.55, r: ballArm([-.21,.96,.42], WIDE, 47,-12,.11), twist: 14, lean: 6 }),
  shot(SPORT_CHEST, "human/sport_chest", ballArm([0,.76,.19], LOW, 47, 18,.46), free,
    { t: 1, r: ballArm([0,.78,.135], WIDE, 61, 32,.62), lean: -7 },
    { t: 1.55, r: ballArm([0,.79,.23], LOW, 39, 23,.52), lean: 2 },
    { t: 2, r: ballArm([0,.85,.40], LOW, 21,-4,.24), lean: 11 },
    { t: 2.55, r: ballArm([0,.84,.44], WIDE,-8,-25,.08), lean: 14 }),
  shot(SPORT_HEAVE, "human/sport_heave", ballArm([0,.64,.20], LOW, 77, 9,.58), free,
    { t: 1, r: ballArm([0,.46,.11], BACK, 91, 19,.71), lean: 16 },
    { t: 1.55, r: ballArm([0,.48,.21], LOW, 84, 24,.66), lean: 23 },
    { t: 2, r: ballArm([0,.85,.42], LOW, 70, 14,.31), lean: 14 },
    { t: 2.55, r: ballArm([0,.98,.40], WIDE, 31,-17,.13), lean: -4 }),
];
const row = new Float64Array(SAMPLE);
const builder = new PoseBuilder();
const palm = new Float64Array(4), freePalm = new Float64Array(4), twist = new Float64Array(4);
const limit = (n: number) => Math.max(0, Math.min(1, n));

export function sportPhase(st: AnimState, tick: number): number {
  const style = st.sportGrip - 1, timing = sportTimings(style);
  const age = ((Math.floor(tick) - st.actionStart) & 255) + tick - Math.floor(tick);
  switch (st.action & 7) {
    case ACT_DRAW: return limit(age / timing.draw);
    case ACT_HOLD: return 1;
    case ACT_SWING: {
      const start = st.sportPower / 255;
      return start + (2 - start) * limit(age / timing.release);
    }
    case ACT_COOL: return 2 + 2 * limit(age / timing.recover);
    default: return 0;
  }
}

export function sportEyeHeight(st: AnimState): number {
  return st.stance === STANCE_CROUCH ? 1.08 : 1.62;
}

export interface SportEye { y: number; ahead: number; pitch: number; }

/** The ball's center in the posed body, on the same hand marker the server releases from. */
export function sportCenter(st: AnimState, tick: number, out: Point, eye?: SportEye): void {
  const style = st.sportGrip - 1, phase = sportPhase(st, tick);
  sampleMove(MOVES[style]!, phase, row);
  const h = sportEyeHeight(st), radius = st.sportRadius;
  const release = sportGripOffset(style, h, radius);
  const anchor = MOVES[style]!.rows, offset = 3 * SAMPLE + S_AT;
  out[0] = -release.right + row[S_AT]! - anchor[offset]!;
  out[1] = release.up + (row[S_AT+1]! - anchor[offset+1]!) * h;
  out[2] = release.forward + row[S_AT+2]! - anchor[offset+2]!;
  if (eye) {
    // While carrying, keep the ball in the lower view. The scaled foreground arm meets the world marker at release.
    const t = limit(Math.abs(2 - phase) / .36), carry = t * t * (3 - 2 * t);
    const twoHanded = style >= SPORT_CHEST;
    const larger = twoHanded ? Math.max(0, radius - .11) : 0;
    const up = row[S_EYE+1]! + larger * .55, ahead = row[S_EYE+2]! + larger;
    // The load rests to the throwing side so even a beach ball leaves the trajectory visible down the center.
    const across = row[S_EYE]! - larger;
    out[0] += carry * (across - out[0]);
    const sin = detSin(eye.pitch), cos = detCos(eye.pitch);
    out[1] += carry * (eye.y + up * cos + ahead * sin - out[1]);
    out[2] += eye.ahead + carry * (ahead * cos - up * sin - out[2]);
  }
}

const center: Point = [0, 0, 0];
function normalized(x: number, y: number, z: number): Point {
  const n = len3(x, y, z);
  return [x / n, y / n, z / n];
}

/** A low throw lowers the hips while both soles stay where the walking pose put them. */
function dip(b: PoseBuilder, amount: number): void {
  if (amount <= .001) return;
  const left = b.joint(B_FOOT_L), right = b.joint(B_FOOT_R);
  b.pose.root[1]! -= amount;
  b.reach(B_UPPER_LEG_L, ...left, 0, .05, 1);
  b.reach(B_UPPER_LEG_R, ...right, 0, .05, 1);
}

/** The wrist sits behind the fingers touching the cover, with the elbow drawn toward its keyed pole. */
export function poseSportArms(out: Pose, st: AnimState, tick: number, rest = HUMAN.rest, eye?: SportEye): void {
  const style = st.sportGrip - 1, move = MOVES[style]!, phase = sportPhase(st, tick);
  sportCenter(st, tick, center, eye);
  const b = builder.from(out, rest);
  const two = style >= SPORT_CHEST, low = style === SPORT_HEAVE || style === SPORT_UNDERHAND;
  if (!eye) {
    if (low) dip(b, (st.stance === STANCE_CROUCH ? .11 : .23) * (.30 + .70 * detSin(Math.PI * phase / 4)));
    for (const bone of [B_SPINE, B_CHEST, B_UPPER_CHEST]) b.turn(bone, row[S_LEAN]! / 3, row[S_TWIST]! / 3);
    b.turn(B_NECK, -row[S_LEAN]! / 3, -row[S_TWIST]! / 3);
    b.turn(B_HEAD, -row[S_LEAN]! / 3, -row[S_TWIST]! / 3);
  }
  const h = sportEyeHeight(st);
  if (!two) {
    row[S_LEFT+S_AT+1]! *= h;
    if (eye) { row[S_LEFT+S_AT+1] = Math.max(eye.y - .45, row[S_LEFT+S_AT+1]!); row[S_LEFT+S_AT+2]! += eye.ahead; }
    poseArm(b, move, row, 1);
  }
  for (const side of two ? [-1,1] as const : [-1] as const) {
    const at = side < 0 ? S_RIGHT : S_LEFT, hand = side < 0 ? B_HAND_R : B_HAND_L;
    if (side > 0) {
      row[at+S_POLE] = -row[S_RIGHT+S_POLE]!;
      row[at+S_POLE+1] = row[S_RIGHT+S_POLE+1]!;
      row[at+S_POLE+2] = row[S_RIGHT+S_POLE+2]!;
      row[at+S_ROLL] = row[S_RIGHT+S_ROLL]!;
      row[at+S_CURL] = row[S_RIGHT+S_CURL]!;
      row[at+S_BEND] = row[S_RIGHT+S_BEND]!;
    }
    const upper = side < 0 ? B_UPPER_ARM_R : B_UPPER_ARM_L, lower = side < 0 ? B_LOWER_ARM_R : B_LOWER_ARM_L;
    const shoulder = side < 0 ? B_SHOULDER_R : B_SHOULDER_L;
    const preferred = normalized(-side * (two ? .86 : low ? .85 : .78), low ? .98 : .44, low ? .23 : .80);
    let inward = preferred, finger: Point = low ? [0,0,1] : [0,1,0];
    const spread = limit((phase-2)*2) * (two ? .13 : .025);
    const limb = (a: number, c: number) => len3(rest[a*3]! - rest[c*3]!, rest[a*3+1]! - rest[c*3+1]!, rest[a*3+2]! - rest[c*3+2]!);
    const reach = .91 * (limb(upper,lower) + limb(lower,hand));
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < 3; i++) row[at+S_AT+i] = center[i]! - inward[i]! * (st.sportRadius + .012) - finger[i]! * .097;
      row[at+S_AT]! += side * spread;
      reachShoulder(b, shoulder, upper, row[at+S_AT]!, row[at+S_AT+1]!, row[at+S_AT+2]!, reach);
      poseArm(b, move, row, side);
      if (pass === 2) break;
      // The contact runs along the forearm. Shift the palm on the cover before forcing the wrist into an extreme bend.
      const elbow = b.joint(lower), ray = normalized(center[0]-elbow[0],center[1]-elbow[1],center[2]-elbow[2]);
      const along = ray[0]*preferred[0] + ray[1]*preferred[1] + ray[2]*preferred[2];
      const toward = clamp(along, -.15, .61);
      const sideward = Math.sqrt((1-toward*toward) / Math.max(.000001, 1-along*along));
      inward = normalized(...preferred.map((n,i) => toward*ray[i]! + (n-along*ray[i]!)*sideward) as Point);
      const dot = ray[0]*inward[0] + ray[1]*inward[1] + ray[2]*inward[2];
      finger = normalized(ray[0]-dot*inward[0],ray[1]-dot*inward[1],ray[2]-dot*inward[2]);
    }
    // Local -Y is the palm normal, and fingers extend along signed X.
    const zx = side * (finger[2]*inward[1] - finger[1]*inward[2]);
    const zy = side * (finger[0]*inward[2] - finger[2]*inward[0]);
    const zz = side * (finger[1]*inward[0] - finger[0]*inward[1]);
    gripRotation(side,zx,zy,zz,...finger,palm);
    b.rotation(hand,freePalm,0);
    const held = 1 - Math.min(1, Math.max(0, (phase - 1.9) * 2.5));
    // Roll the forearm about its length before the wrist takes the remaining turn.
    b.rotation(lower,twist,0);
    quatMulConj(twist,0,twist,0,palm,0);
    const roll = 2 * detAtan2(twist[3]! < 0 ? -twist[0]! : twist[0]!, Math.abs(twist[3]!));
    b.local(lower, roll * 180 / Math.PI * .64 * held, 0, 0);
    quatNlerp(palm,0,freePalm,0,palm,0,held);
    b.rotate(hand,palm,0);
  }
  out.rot.set(b.pose.rot);
  out.root.set(b.pose.root);
}
