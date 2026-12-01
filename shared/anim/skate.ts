// The rider's poses on the board, written as code. Model space: +Z the deck's nose, +X its heel edge, the rider turned
// side-on with the left foot forward. Each trick's pose comes from its row in the trick table (shared/sim/skate-tricks.ts).
// Mirrored CMU subject 134, Go Forward (02) and Push Turn (06/07), supplies the loading, arm swing and trailing heel.

import { TICK_RATE } from "../coords.ts";
import { quatAxis, quatMul, quatRotate, type Numbers } from "../math/quat.ts";
import { PI, TAU, clamp, detAtan2, detCos, detSin } from "../math/scalar.ts";
import { BAIL, BOARD_ON, FLIP, GRAB, GRIND, MANUAL, OLLIE, PUSH, REVERT, SLIDE, SPECIAL } from "../sim/skate-state.ts";
import { PUSH_TICKS, PUSH_TOUCH, PUSH_TOE_OFF, pushToeOff } from "../sim/skate-stroke.ts";
import { FAM_FLIP, FAM_GRAB, FAM_GRIND, FAM_MANUAL, FAM_SLIDE, FAM_SPECIAL, SKATE_TRICKS, T_5050, T_BOARDSLIDE, T_MANUAL, trickOf } from "../sim/skate-tricks.ts";
import { sampleBoardOn } from "./skate-board-on.ts";
import { clip, type PoseBuilder } from "./pose-builder.ts";
import { blendPose, type Clip, Pose, sampleClip } from "./clip.ts";
import { solve, Solved } from "./skeleton.ts";
import { fist, foot, hand } from "./limb-pose.ts";
import {
  B_CHEST, B_FOOT_L, B_FOOT_R, B_HAND_L, B_HAND_R, B_HEAD, B_HIPS, B_LOWER_ARM_L,
  B_LOWER_ARM_R, B_NECK, B_SPINE, B_TOE_R, B_UPPER_ARM_L, B_UPPER_ARM_R, B_UPPER_LEG_L, HUMAN, HUMAN_BONES,
} from "./human.ts";

interface Weight {
  /** Hips down, ahead along the deck, and the torso bent forward (+) or back, in degrees. */
  drop?: number; forward?: number; bend?: number;
  /** Lean toward the heel edge (+) for balance, the torso's twist, and the arms out (0 down to 1 wide). */
  tilt?: number; twist?: number; arms?: number; armsUp?: number;
  /** A grab: how far in (0 to 1), which hand (1 front, -1 back), where on the deck (along: nose +1; across: toe +1). */
  grab?: number; hand?: number; along?: number; across?: number;
  backX?: number; backY?: number; backZ?: number; frontX?: number; frontY?: number; frontZ?: number;
}

function stance(b: PoseBuilder, w: Weight): void {
  const tilt = w.tilt ?? 0, spread = w.arms ?? 0, grab = w.grab ?? 0, twist = w.twist ?? 0, bend = w.bend ?? 0;
  const front = grab > 0 && w.hand === 1, back = grab > 0 && w.hand === -1;
  b.hips(.02 + tilt*.05, .87 - (w.drop ?? 0), -.041 + (w.forward ?? 0))
    .turn(B_HIPS, 0, -74, -tilt*7).turn(B_SPINE, 6 + bend*.5, 14 + twist, -24*grab)
    .turn(B_CHEST, 5 + bend*.5, 12, -28*grab).turn(B_NECK, -4 - bend*.4, 23 - twist*.5).turn(B_HEAD, -4 - bend*.3, 22);
  // Deck + ankle height in the model frame. The heels sit over the bolts with toes across the board.
  const ankle = .154;
  foot(b, 1, [.046 + (w.frontX ?? 0), ankle + (w.frontY ?? 0), .13 + (w.frontZ ?? 0)], [-.9, 0, .45]);
  foot(b, -1, [-.046 - (w.backX ?? 0), ankle + (w.backY ?? 0), -.22 + (w.backZ ?? 0)], [.9, 0, -.08]);
  b.turn(B_FOOT_L, 0, -58).turn(B_FOOT_R, 0, -80 + 62*Math.min(1, Math.abs(w.backX ?? 0)*5));
  const up = w.armsUp ?? 0;
  for (const side of [1, -1] as const) {
    const left = side === 1;
    if ((left && front) || (!left && back)) continue;
    b.aim(left ? B_UPPER_ARM_L : B_UPPER_ARM_R, -.25 + up*.25, -.78 + spread*.62 + side*tilt*.22 + up, side*(.54 + spread*.5) + twist*.012);
    b.aim(left ? B_LOWER_ARM_L : B_LOWER_ARM_R, -.33 + up*.3, -.66 + spread*.48 + up*1.1, side*.72 + twist*.014);
  }
  if (front || back) {
    // The hand meets the deck: +X is the heel edge, so a toe-side grab reaches to -X.
    const s = front ? 1 : -1, x = -(w.across ?? 0) * .095, z = .03 + (w.along ?? 0) * .36;
    hand(b, s, [x * s, .69 - .46*grab, z], [-1, .2, .65 * s]);
    b.level(front ? B_HAND_L : B_HAND_R).turn(front ? B_HAND_L : B_HAND_R, 0, 0, -86*grab*s);
  }
}

/** Streamed, mirrored CMU subject 134 keys in deck space. */
export interface SkateReferences {
  readonly idle?: Clip | null;
  readonly skateCoast: Clip | null;
  readonly skateCarveLeft: Clip | null;
  readonly skateCarveRight: Clip | null;
}

/** The wrists hang below the shoulders on a straight run. Turning lifts the outside arm and loads the inside leg. */
function carve(b: PoseBuilder, steer: number, reference?: Clip | null): void {
  const load = Math.abs(steer), reach = steer > 0 ? .7 : 1;
  b.hips(.008 + steer*(steer < 0 ? .088 : .055), .856 - load*.052, -.043 + load*.012)
    .turn(B_HIPS, 0, -78 + steer*7, -steer*5)
    .turn(B_SPINE, 1, 13 + steer*5, -steer*2).turn(B_CHEST, 4, 17 + steer*5, steer*4)
    .turn(B_NECK, -3, 23 - steer*3, steer*2);
  b.level(B_HEAD).turn(B_HEAD, 4, steer*8-2);
  foot(b, 1, [.046, .154, .13], [-.93, 0, .38]);
  foot(b, -1, [-.046, .154, -.22], [.99, 0, .12]);
  b.turn(B_FOOT_L, 0, -58).turn(B_FOOT_R, 0, -80);
  for (const side of [1, -1] as const) {
    const lift = reach*Math.max(0, -side*steer);
    const x = -.16 + steer*.035 - lift*.07, z = side*(.235 + lift*.26);
    hand(b, side, [x*side, .89 + .016*side + lift*.22 - load*.025, z], [.6*side, -.67, side*.7]);
    b.straighten(side === 1 ? B_HAND_L : B_HAND_R);
    fist(b, side, .16);
  }
  if (!reference) return;
  sampleClip(reference, 0, bindPose);
  solve(HUMAN, bindPose, bindSolved);
  // The recorded back and shoulder frame carries the arms; knees and shoe contacts belong to the rider.
  blendPose(b.pose, b.pose, bindPose, .68, B_SPINE, B_NECK);
  b.from(b.pose);
  const hips = b.joint(B_HIPS);
  for (const side of [1, -1] as const) {
    const wrist = side === 1 ? B_HAND_L : B_HAND_R;
    const elbow = side === 1 ? B_LOWER_ARM_L : B_LOWER_ARM_R;
    const upper = side === 1 ? B_UPPER_ARM_L : B_UPPER_ARM_R;
    const recorded = bindSolved.pos, start = b.joint(wrist);
    const target = [0, 1, 2].map(k => start[k]! + .8*(hips[k]! + recorded[wrist*3+k]! - recorded[k]! - start[k]!));
    b.reach(upper, target[0]!, target[1]!, target[2]!,
      recorded[elbow*3]!-recorded[upper*3]!, recorded[elbow*3+1]!-recorded[upper*3+1]!, recorded[elbow*3+2]!-recorded[upper*3+2]!);
    b.straighten(wrist);
  }
  quatRotate(bindSolved.rot, B_HEAD*4, 0, 0, 1, referenceForward, 0);
  const gaze = detAtan2(referenceForward[0]!, referenceForward[2]!)*180/PI;
  b.level(B_HEAD).turn(B_HEAD, 4, clamp(gaze*.38, -24, 12)+steer*6);
}

// Tick, hips XYZ and yaw, forward bend, leading and trailing wrist XYZ. CMU 134_02 frames 0, 14, 20, 24, 26, 32 and 40.
const pushKeys = [
  [0, .008, .856, -.043, -78, 4, -.16,.906,.235, -.16,.874,-.235],
  [3, -.047,.846, .012, -52, 7, -.015,.922,.32, -.38,.948,-.05],
  [6, -.087,.779, .060, -34, 15, .046,.816,.34, -.426,.841,.135],
  [10,-.090,.708, .015, -28, 22, .072,.732,.30, -.447,.773,.070],
  [14,-.094,.670,-.036, -32, 23, .090,.728,.32, -.452,.848,.170],
  [17,-.079,.731,-.012, -45, 14, .035,.842,.43, -.455,1.03,.230],
  [20,-.028,.818, .009, -66, 7, -.090,.914,.34, -.320,.976,.015],
  [22, .008,.856,-.043, -78, 4, -.16,.906,.235, -.16,.874,-.235],
] as const;

/** Each shoulder carries its loose wrist as the pelvis opens to face down the road. */
function pushBody(b: PoseBuilder, phase: number): void {
  const tick = phase*PUSH_TICKS;
  let i = 0;
  while (i < pushKeys.length-2 && tick > pushKeys[i+1]![0]) i++;
  const a = pushKeys[i]!, z = pushKeys[i+1]!, t = (tick-a[0])/(z[0]-a[0]);
  const v = (k: number) => a[k]!+(z[k]!-a[k]!)*t;
  b.hips(v(1),v(2),v(3)).turn(B_HIPS, 0, v(4)).turn(B_SPINE, v(5)*.45, 6)
    .turn(B_CHEST, v(5)*.55, 10).turn(B_NECK, -v(5)*.5, 8);
  b.level(B_HEAD).turn(B_HEAD, v(5)*.18, -9);
  hand(b, 1, [v(6),v(7),v(8)], [.65,-.65,.62]);
  hand(b,-1, [-v(9),v(10),v(11)], [-.35,-.55,-.8]);
  b.straighten(B_HAND_L).straighten(B_HAND_R);
  fist(b,1,.16); fist(b,-1,.16);
  // The standalone mount clip uses the same stroke at an ordinary rolling speed on the canonical rig.
  const feet = new Float64Array([.046,.154,.13,-58*PI/180, .046,.154,-.22,-80*PI/180, 0,0,0,0,0,0,0]);
  pushFeet(tick,2.4,feet);
  for (const side of [1,-1] as const) {
    const i = side === 1 ? 0 : 4, yaw = feet[i+3]!, knee = yaw+feet[KNEE_YAW+i/4]!;
    foot(b,side,[feet[i]!*side,feet[i+1]!,feet[i+2]!],[detSin(knee)*side,0,detCos(knee)]);
    b.turn(side === 1 ? B_FOOT_L : B_FOOT_R,feet[FOOT_PITCH+i/4]!*180/PI,yaw*180/PI);
  }
  b.local(B_TOE_R,-feet[TOE_FLEX+1]!*180/PI);
}

const smooth = (t: number): number => t*t*(3-2*t);
const deck = .096;
export const PUSH_LANE = -.255, PUSH_TOUCH_Z = .102;

/** At touchdown the pushing sole stays in one road spot until the board has rolled past. */
function pushFeet(tick: number, speed: number, feet: Float64Array, contact?: Float64Array): void {
  const off = pushToeOff(speed), ground = .154-deck, lane = PUSH_LANE, touchZ = PUSH_TOUCH_Z;
  const travel = contact?.[1] ?? Math.min(Math.max(tick-PUSH_TOUCH,0),off-PUSH_TOUCH)*speed/TICK_RATE;
  const side = contact?.[0] ?? 0, turn = contact?.[2] ?? 0;
  // The support knee opens toward the nose and the stepping knee passes outside it on the toe edge.
  const open = smooth(clamp(Math.min(tick/4,(PUSH_TICKS-tick)/5),0,1));
  feet[KNEE_YAW] = .38*open; feet[KNEE_YAW+1] = -.34*open;
  feet[ROAD_SHARE] = smooth(clamp(Math.min(tick/PUSH_TOUCH,(PUSH_TICKS-tick)/5),0,1));
  const backX = feet[4]!, backY = feet[5]!, backZ = feet[6]!, backYaw = feet[7]!;
  if (tick < PUSH_TOUCH) {
    const t = tick/PUSH_TOUCH, u = smooth(t), lift = detSin(PI*t);
    feet[4] = backX+(lane-backX)*u;
    feet[5] = backY+(ground-backY)*u+.14*lift*lift;
    feet[6] = backZ+(touchZ-backZ)*u+Math.min(speed,4)*PUSH_TOUCH/TICK_RATE*t*t*(1-t);
    feet[7] = backYaw*(1-u);
    feet[FOOT_PITCH+1] = -.24*lift*lift;
  } else if (tick <= off) {
    const heel = smooth(clamp(((tick-PUSH_TOUCH)/(off-PUSH_TOUCH)-.44)/.56,0,1))*.48;
    feet[4] = lane+side; feet[5] = ground; feet[6] = touchZ-travel; feet[7] = turn;
    feet[FOOT_PITCH+1] = heel; feet[TOE_FLEX+1] = heel;
  } else {
    const t = (tick-off)/(PUSH_TICKS-off), u = smooth(t), lift = detSin(PI*t);
    const outside = smooth(clamp((t-.2)/.8,0,1)), trailing = touchZ-travel;
    const swing = smooth(clamp((t-.23)/.77,0,1));
    feet[4] = lane+side+(backX-lane-side)*outside;
    feet[5] = ground+(backY-ground)*u+.202*lift*lift;
    feet[6] = trailing+(backZ-trailing)*swing-.16*detSin(PI*clamp(t/.68,0,1));
    feet[7] = turn+(backYaw-turn)*smooth(clamp((t-.16)/.84,0,1));
    feet[FOOT_PITCH+1] = .48*(1-u)+.20*lift*lift;
    feet[TOE_FLEX+1] = .48*(1-smooth(clamp(t/.24,0,1)));
  }
}

function flipClip(id: number): Clip {
  const t = trickOf(id), frames = Math.max(2, t.ticks);
  return clip(`human/skate/${id}`, frames, false, (b, phase) => {
    const tuck = detSin(phase*PI), flick = Math.max(0, detSin(phase*TAU));
    // A flip flicks the front foot off the toe edge (heelflip off the heel); a shove-it scoops the back foot.
    stance(b, {
      drop: .14*tuck, frontY: (.16 + .06*Math.abs(t.flip))*tuck, backY: (.12 + .08*Math.abs(t.pitch))*tuck*tuck, arms: tuck,
      frontX: -.14*flick*t.flip, backX: .1*flick*Math.min(1, Math.abs(t.shove)), backZ: -.06*flick*t.pitch,
    });
  });
}

function grabClip(id: number): Clip {
  const t = trickOf(id);
  return clip(`human/skate/${id}`, 8, false, (b, p) => {
    const hold = Math.min(1, p*2);
    stance(b, { drop: .5*hold, grab: hold, hand: t.hand, along: t.along, across: t.across,
      frontY: (.045 + (t.along > 0 ? .06 : 0))*hold, backY: (.035 + (t.along < 0 ? .06 : 0))*hold, arms: .65*hold,
      frontX: t.id % 2 ? -.06*hold : 0 });
  });
}

/** A balance pose over three frames, from leaning to the toe edge to leaning to the heel edge. */
function balanceClip(id: number, w: Weight): Clip {
  return clip(`human/skate/${id}`, 3, false, (b, p) => stance(b, { ...w, tilt: p*2-1 }));
}

function makeClips() {
  const byTrick: Clip[] = [];
  for (const t of SKATE_TRICKS) {
    if (t.family === FAM_FLIP) byTrick[t.id] = flipClip(t.id);
    else if (t.family === FAM_GRAB) byTrick[t.id] = grabClip(t.id);
    else if (t.family === FAM_GRIND) {
      byTrick[t.id] = balanceClip(t.id, { drop: .12 + .04*Math.abs(t.along), forward: .08*t.along, bend: 10*t.along, arms: 1,
        frontY: t.along < 0 ? .05 : 0, backY: t.along > 0 ? .05 : 0, twist: 8*t.across });
    } else if (t.family === FAM_SLIDE) {
      byTrick[t.id] = balanceClip(t.id, { drop: .16, forward: .06*t.along, bend: 6 + 8*t.along, arms: .9, twist: 12 });
    } else if (t.family === FAM_MANUAL) {
      byTrick[t.id] = balanceClip(t.id, { drop: .1, forward: .12*t.along, bend: 14*t.along, arms: .8 });
    } else if (t.family === FAM_SPECIAL) byTrick[t.id] = t.hand === 2
      ? clip(`human/skate/${t.id}`, 8, false, (b, p) => {
        const open = Math.min(1, p*2.5);
        stance(b, { drop: -.04*open, arms: 1, armsUp: .55*open, frontY: .05*open, backY: .05*open, bend: -10*open });
      })
      : grabClip(t.id);
  }
  return {
    byTrick,
    ride: clip("human/skate/ride", 1, false, b => carve(b, 0)),
    carve: clip("human/skate/carve", 3, false, (b, phase) => carve(b, phase*2-1)),
    crouch: clip("human/skate/crouch", 1, false, b => stance(b, { drop: .24, bend: 16, arms: .25, forward: .02 })),
    push: clip("human/skate/push", PUSH_TICKS+1, false, pushBody),
    air: clip("human/skate/ollie", 13, false, (b, phase) => {
      const tuck = detSin(phase*PI);
      stance(b, { drop: .14*tuck, frontY: .16*tuck, backY: .12*tuck*tuck, arms: tuck });
    }),
    revert: clip("human/skate/revert", 8, false, (b, p) => {
      const lean = detSin(p*PI);
      stance(b, { drop: .1 + .08*lean, bend: 12*lean, arms: .7*lean, twist: -18*lean, backY: .03*lean });
    }),
    bail: clip("human/skate/bail", 8, false, (b, p) => {
      const fall = Math.min(1, p*1.6);
      stance(b, { drop: .1*fall, bend: -26*fall, arms: 1, armsUp: .8*fall, tilt: .8*fall, frontY: .1*fall, backY: .2*fall });
    }),
  };
}

let clips: ReturnType<typeof makeClips> | undefined;
export function skateClips() { return clips ??= makeClips(); }

const crouched = new Pose(HUMAN_BONES);
const fraction = (angle: number): number => angle / TAU - Math.floor(angle / TAU);

/** XYZ/yaw for each ankle, then left/right foot pitch, toe flex, knee yaw and the rear foot's share of road tilt. */
export const FOOT_PITCH = 8, TOE_FLEX = 10, KNEE_YAW = 12, ROAD_SHARE = 14, SKATE_FEET = 15;
const contacts = new WeakMap<Clip, Float32Array>();
const bindPose = new Pose(HUMAN_BONES), bindSolved = new Solved(HUMAN_BONES), lowFeet = new Float64Array(SKATE_FEET);

function clipFeet(motion: Clip, frame: number, out: Float64Array): void {
  let values = contacts.get(motion);
  if (!values) {
    values = new Float32Array(SKATE_FEET * motion.frames);
    for (let f = 0; f < motion.frames; f++) {
      sampleClip(motion, f, bindPose);
      solve(HUMAN, bindPose, bindSolved);
      for (let side = 0; side < 2; side++) {
        const foot = side === 0 ? B_FOOT_L : B_FOOT_R, at = f*SKATE_FEET + side*4;
        for (let k = 0; k < 3; k++) values[at+k] = bindSolved.pos[foot*3+k]!;
        const q = foot*4;
        values[at+3] = 2*detAtan2(bindSolved.rot[q+1]!, bindSolved.rot[q+3]!);
        if (values[at+3]! > PI) values[at+3]! -= TAU;
        if (values[at+3]! < -PI) values[at+3]! += TAU;
      }
    }
    contacts.set(motion, values);
  }
  const first = Math.floor(frame), a = first*SKATE_FEET, b = Math.min(first+1, motion.frames-1)*SKATE_FEET, t = frame-first;
  for (let i = 0; i < SKATE_FEET; i++) out[i] = values[a+i]! + (values[b+i]!-values[a+i]!)*t;
}

// Dense samples keep the two adjacent rotations virtually coincident, including at the change of turn.
const CARVE_STEPS = 128;
let rideCurve: Pose[] | undefined;
const referenceForward = new Float64Array(3);
const referenceCurves = new WeakMap<Clip, Pose[]>();
const rideFeet = new Float64Array(SKATE_FEET);

function keysOf(motion: Clip): Pose[] {
  return Array.from({ length: CARVE_STEPS+1 }, (_, i) => {
    const p = new Pose(HUMAN_BONES);
    sampleClip(motion, i*(motion.frames-1)/CARVE_STEPS, p);
    return p;
  });
}

function carveCurve(ref?: SkateReferences): Pose[] {
  if (ref?.skateCoast && ref.skateCarveLeft && ref.skateCarveRight) {
    let keys = referenceCurves.get(ref.skateCoast);
    if (!keys) {
      const motion = clip("human/skate/turn", 3, false, (b, phase) =>
        carve(b, phase*2-1, phase === 0 ? ref.skateCarveRight : phase === 1 ? ref.skateCarveLeft : ref.skateCoast));
      keys = keysOf(motion);
      referenceCurves.set(ref.skateCoast, keys);
    }
    return keys;
  }
  return rideCurve ??= keysOf(skateClips().carve);
}

/** The weight-bearing pelvis from the same curve as the upper body, sampled at the hips' response to the turn. */
export function carveHips(steer: number, out: Pose): void {
  const curve = carveCurve(), frame = (clamp(steer,-1,1)+1)*(.5*CARVE_STEPS), at = Math.floor(frame), t = frame-at;
  const a = curve[at]!, b = curve[Math.min(at+1,CARVE_STEPS)]!;
  for (let i = 0; i < 4; i++) out.rot[i] = a.rot[i]!+(b.rot[i]!-a.rot[i]!)*t;
  for (let k = 0; k < 3; k++) out.root[k] = a.root[k]!+(b.root[k]!-a.root[k]!)*t;
}

function sampleCarve(steer: number, out: Pose, feet?: Float64Array, ref?: SkateReferences): void {
  const curve = carveCurve(ref);
  const frame = (clamp(steer,-1,1)+1)*(.5*CARVE_STEPS), at = Math.floor(frame), t = frame-at;
  const a = curve[at]!, b = curve[Math.min(at+1,CARVE_STEPS)]!;
  out.rot.set(a.rot);
  // Only the first twenty joints turn across the stance curve. The fitted legs get their turns below.
  const end = feet ? B_UPPER_LEG_L*4 : (B_FOOT_R+1)*4;
  if (t > 0) for (let i = 0; i < end; i++) out.rot[i] = a.rot[i]!+(b.rot[i]!-a.rot[i]!)*t;
  for (let k = 0; k < 3; k++) out.root[k] = a.root[k]!+(b.root[k]!-a.root[k]!)*t;
  if (feet) {
    if (!rideFeet[1]) clipFeet(skateClips().ride, 0, rideFeet);
    feet.set(rideFeet);
  }
}

/** The rider's pose for a move and trick at the phase the board's wheel angle carries, crouched by `crouch` (0 to 1). */
export function sampleSkater(move: number, trick: number, angle: number, steer: number, out: Pose, crouch = 0, feet?: Float64Array, ref?: SkateReferences, speed = 0, boardFrom = 0, contact?: Float64Array, rest = HUMAN.rest, scale: Float32Array | null = null): void {
  if (move === BOARD_ON) {
    sampleCarve(0, out, feet, ref);
    sampleBoardOn(fraction(angle), boardFrom, out, feet, ref?.idle, rest, scale);
    return;
  }
  const c = skateClips();
  let motion: Clip, t = fraction(angle);
  switch (move) {
    case PUSH: motion = c.push; break;
    case FLIP: case GRAB: case SPECIAL: motion = c.byTrick[trick] ?? c.air; break;
    case GRIND: case SLIDE: case MANUAL:
      motion = c.byTrick[trick] ?? c.byTrick[move === GRIND ? T_5050 : move === SLIDE ? T_BOARDSLIDE : T_MANUAL]!;
      t = .5 + clamp(steer, -1, 1)*.5;
      break;
    case OLLIE: motion = c.air; break;
    case REVERT: motion = c.revert; break;
    case BAIL: motion = c.bail; break;
    default: motion = c.ride;
  }
  const frame = t*(motion.frames - 1);
  if (motion === c.push) {
    const at = t*PUSH_TICKS, off = pushToeOff(speed);
    const key = at <= PUSH_TOUCH ? at : at <= off ? PUSH_TOUCH+(at-PUSH_TOUCH)*(PUSH_TOE_OFF-PUSH_TOUCH)/(off-PUSH_TOUCH)
      : PUSH_TOE_OFF+(at-off)*(PUSH_TICKS-PUSH_TOE_OFF)/(PUSH_TICKS-off);
    sampleCarve(steer, out, feet, ref);
    sampleClip(motion, key, crouched);
    const share = smooth(clamp(Math.min(key/3,(PUSH_TICKS-key)/3),0,1));
    blendPose(out, out, crouched, share, B_HIPS, feet ? B_UPPER_LEG_L : HUMAN_BONES);
    if (feet) pushFeet(at, speed, feet, contact);
  } else if (motion === c.ride) sampleCarve(steer, out, feet, ref);
  else {
    sampleClip(motion, frame, out);
    if (feet) clipFeet(motion, frame, feet);
  }
  if (crouch > 0) {
    sampleClip(c.crouch, 0, crouched);
    const share = Math.min(1, crouch) * (move === GRIND || move === SLIDE || move === MANUAL ? .6 : 1);
    blendPose(out, out, crouched, share);
    if (feet && move !== PUSH) {
      clipFeet(c.crouch, 0, lowFeet);
      for (let i = 0; i < feet.length; i++) feet[i]! += (lowFeet[i]!-feet[i]!)*share;
    }
  }
}

const axis = new Float64Array(4);
/** The deck's own turn within its frame: a flip's, a shove-it's and an impossible's, a grab's tweak, a bail's tumble. */
export function skateDeckRotation(move: number, trick: number, angle: number, out: Numbers): void {
  const t = fraction(angle), row = trickOf(trick);
  if (move === FLIP) {
    quatAxis(out, 0, 0, 1, 0, row.shove * t * TAU);
    if (row.flip) { quatAxis(axis, 0, 0, 0, 1, row.flip * t * TAU); quatMul(out, 0, out, 0, axis, 0); }
    if (row.pitch) { quatAxis(axis, 0, 1, 0, 0, row.pitch * t * TAU); quatMul(out, 0, out, 0, axis, 0); }
  } else if (move === GRAB || move === SPECIAL) quatAxis(out, 0, 0, 0, 1, -.28 * Math.min(1, t*2) * (row.across || 1));
  else if (move === OLLIE) quatAxis(out, 0, 1, 0, 0, -.24 * detSin(t*TAU));
  else if (move === BAIL) {
    quatAxis(out, 0, 0, 0, 1, t * TAU);
    quatAxis(axis, 0, 0, 1, 0, t * PI); quatMul(out, 0, axis, 0, out, 0);
  }
}
