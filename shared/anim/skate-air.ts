// Deck +Z is the nose, +X the heel edge. The single cooked deck bone turns about its bind joint.
import { PI, TAU, clamp, detSin } from "../math/scalar.ts";
import { quatAxis, quatMul, quatRotate, type Numbers } from "../math/quat.ts";
import { FLIP, GRAB, OLLIE, ROLL, SPECIAL, type SkateMotionState } from "../sim/skate-state.ts";
import { T_CHRIST_AIR, T_MCTWIST, T_MELON, trickOf } from "../sim/skate-tricks.ts";
import { blendPose, Pose } from "./clip.ts";
import { B_CHEST, B_FOOT_L, B_FOOT_R, B_HAND_L, B_HAND_R, B_HEAD, B_HIPS, B_NECK, B_SPINE, HUMAN_BONES } from "./human.ts";
import { fist, foot, hand } from "./limb-pose.ts";
import { PoseBuilder } from "./pose-builder.ts";

export const DECK_PIVOT_HEIGHT = .08;
const unit = (n: number): number => clamp(n,0,1);
const ease = (n: number): number => { const t = unit(n); return t*t*(3-2*t); };
const bump = (n: number): number => { const s = detSin(PI*unit(n)); return s*s; };

export function airMove(move: number, state?: SkateMotionState): boolean {
  return move === ROLL && state?.skateAir !== undefined && !state.skateLanding || move === OLLIE || move === FLIP || move === GRAB || move === SPECIAL;
}

function flight(move: number, t: number, state?: SkateMotionState): number {
  return unit(state?.skateAir ?? (move === GRAB ? .5 : t));
}

function strength(state?: SkateMotionState): number {
  return unit(((state?.skatePop ?? 4.75)-3.6)/2.7);
}

/** The rear foot snaps the tail; the leading shoe guides the nose up, then levels it before descent. */
function olliePitch(air: number, pop: number): number {
  const nose = ease(air/.14)*(1-ease((air-.14)/.39));
  return -(.69+.18*pop)*nose + .10*bump((air-.49)/.41);
}

const axis = new Float64Array(4), somersault = new Float64Array(4);

function mirrorDeck(q: Numbers, state?: SkateMotionState): void {
  if (state?.switched) { q[0] = -q[0]!; q[1] = -q[1]!; }
}

// Roll, nose pitch, yaw, and the two shoe slides distinguish a straight grab from a boned or tweaked one.
const grabs = [
  [.32,-.04,.08,.022,-.018], [-.22,.08,-.055,0,-.017],
  [.04,-.64,.025,.031,.030], [-.045,.62,-.04,-.023,-.028],
  [-.76,.39,-.20,-.022,.015], [.53,.18,.18,-.006,-.024],
  [-.45,-.26,.26,.026,-.015], [.59,-.34,-.33,.030,-.030],
] as const;

/** The rider's feet follow the board on an ollie or a grab, and clear its independent rotation on a flip. */
export function airShoeRotation(move: number, id: number, t: number, out: Numbers, state?: SkateMotionState): void {
  const where = flight(move,t,state), row = trickOf(id);
  let nose = move === ROLL ? -.09*unit((state?.skatePop ?? 0)/5)*bump(where) : olliePitch(where,strength(state)), roll = 0, yaw = 0;
  if (move === GRAB || id === T_MCTWIST) {
    const hold = grabShare(move,t,state);
    const tweak = grabs[id-T_MELON];
    nose += (tweak?.[1] ?? -.17*row.along)*hold;
    roll = (tweak?.[0] ?? -.30*row.across)*hold;
    yaw = (tweak?.[2] ?? 0)*hold;
  }
  quatAxis(out,0,1,0,0,nose);
  if (roll) { quatAxis(axis,0,0,0,1,roll); quatMul(out,0,out,0,axis,0); }
  if (yaw) { quatAxis(axis,0,0,1,0,yaw); quatMul(out,0,axis,0,out,0); }
  mirrorDeck(out,state);
}

export function airDeckRotation(move: number, id: number, t: number, out: Numbers, state?: SkateMotionState): void {
  airShoeRotation(move,id,t,out,state);
  if (id === T_CHRIST_AIR && move === SPECIAL) {
    quatAxis(axis,0,0,0,1,1.17*specialShare(t,state));
    quatMul(out,0,axis,0,out,0);
  }
  if (id === T_MCTWIST && move === SPECIAL) {
    trickInversion(t,somersault,state);
    quatMul(out,0,somersault,0,out,0);
  }
  if (move !== FLIP) return;
  const row = trickOf(id), sign = state?.switched ? -1 : 1;
  const spin = ease((t-.06)/.77)*TAU;
  if (row.shove) { quatAxis(axis,0,0,1,0,sign*row.shove*spin); quatMul(out,0,out,0,axis,0); }
  if (row.flip) { quatAxis(axis,0,0,0,1,row.flip*spin); quatMul(out,0,out,0,axis,0); }
  if (row.pitch) { quatAxis(axis,0,1,0,0,sign*row.pitch*spin); quatMul(out,0,out,0,axis,0); }
}

function specialShare(t: number, state?: SkateMotionState): number {
  return ease((t-.035)/.24)*(1-ease((t-.67)/.27))*(1-ease((flight(SPECIAL,t,state)-.89)/.11));
}

/** The chassis already carries the special's 540 yaw. Its inversion and the board share one pivot. */
export function trickInversion(t: number, out: Numbers, state?: SkateMotionState): void {
  quatAxis(out,0,1,0,0,(state?.switched ? -1 : 1)*TAU*ease((t-.05)/.86));
}

export const INVERSION_HEIGHT = .68;

/** Deck translation relative to its normal trajectory, before the somersault acts on the whole group. */
export function heldDeckOffset(move: number, id: number, t: number, out: Numbers, state?: SkateMotionState): void {
  const row = trickOf(id), sign = state?.switched ? -1 : 1;
  if (move === SPECIAL && id === T_CHRIST_AIR) {
    const open = specialShare(t,state);
    out[0] = -.40*open; out[1] = 1.045*open; out[2] = -.13*sign*open;
  } else {
    const hold = move === GRAB || move === SPECIAL && id === T_MCTWIST ? grabShare(move,t,state) : 0;
    out[0] = -.035*row.across*hold; out[1] = (.245+.025*Math.abs(row.along))*hold;
    out[2] = -.055*row.along*sign*hold;
  }
}

export function airDeckOffset(move: number, id: number, t: number, out: Numbers, state?: SkateMotionState): void {
  heldDeckOffset(move,id,t,out,state);
  if (move !== SPECIAL || id !== T_MCTWIST) return;
  trickInversion(t,somersault,state);
  quatRotate(somersault,0,out[0]!,out[1]!+DECK_PIVOT_HEIGHT-INVERSION_HEIGHT,out[2]!,out,0);
  out[1]! += INVERSION_HEIGHT-DECK_PIVOT_HEIGHT;
}

/** Tuck, extension and arm follow-through follow mirrored CMU 134_05 frames 40–76. */
function bodyKey(height: number, ahead: number, bend: number, yaw: number, reach: number, raised: number): Pose {
  const b = new PoseBuilder();
  b.hips(.005,height,ahead).turn(B_HIPS,0,yaw).turn(B_SPINE,bend*.42,11).turn(B_CHEST,bend*.58,14)
    .turn(B_NECK,-bend*.65,20).level(B_HEAD).turn(B_HEAD,bend*.18,-10);
  for (const side of [1,-1] as const) {
    const x = side === 1 ? -.10 : -.38;
    hand(b,side,[x*side,height+.04+raised*(side === 1 ? 1 : .83),ahead+side*reach],[.55*side,-.54,side*.67]);
    b.straighten(side === 1 ? B_HAND_L : B_HAND_R);
    fist(b,side,.17);
  }
  foot(b,1,[.046,.154,.13],[-.85,0,.49]);
  foot(b,-1,[-.046,.154,-.22],[.98,0,.16]);
  b.turn(B_FOOT_L,0,-58).turn(B_FOOT_R,0,-80);
  return b.pose;
}

const load = bodyKey(.653,-.060,25,-79,.24,-.045);
const extend = bodyKey(.908,-.071,6,-79,.42,.07);
const gather = bodyKey(.704,-.015,16,-72,.53,.22);
const apex = bodyKey(.619,-.013,17,-70,.54,.30);
const catchPose = bodyKey(.793,-.036,7,-76,.43,.20);
const brace = bodyKey(.838,-.045,10,-78,.34,.09);
const squash = bodyKey(.571,-.005,32,-75,.39,.005);
function grabKey(front: boolean): Pose {
  const side = front ? 1 : -1, b = new PoseBuilder();
  b.hips(-.095,.580,-.009).turn(B_HIPS,0,-74).turn(B_SPINE,-side*22,8,-15)
    .turn(B_CHEST,-side*38,4,-24).turn(B_NECK,side*23,15,14).level(B_HEAD).turn(B_HEAD,14,-18);
  for (const s of [1,-1] as const) {
    hand(b,s,[-.16*s,.73,s*.46],[.6*s,-.42,s*.64]); b.straighten(s === 1 ? B_HAND_L : B_HAND_R);
    fist(b,s,s === side ? .34 : .13);
  }
  return b.pose;
}
const grabFront = grabKey(true), grabRear = grabKey(false);
const cross = bodyKey(.88,.005,-4,-58,.70,.40);
const transition = new Pose(HUMAN_BONES);

function interpolate(out: Pose, a: number, from: Pose, to: Pose, start: number, end: number): void {
  blendPose(out,from,to,ease((a-start)/(end-start)));
}

/** The flight clock belongs to the jump; starting or finishing a mid-air trick does not restart the legs. */
export function sampleAir(move: number, id: number, t: number, body: Pose, feet?: Float64Array, state?: SkateMotionState): void {
  const a = flight(move,t,state), pop = strength(state);
  if (move === ROLL) {
    const lift = unit((state?.skatePop ?? 0)/5), tuck = bump(a);
    blendPose(body,body,gather,(.23+.59*lift)*tuck);
    blendPose(body,body,brace,.42*ease((a-.57)/.43));
    return;
  }
  if (a < .12) interpolate(transition,a,load,extend,0,.12);
  else if (a < .29) interpolate(transition,a,extend,gather,.12,.29);
  else if (a < .5) interpolate(transition,a,gather,apex,.29,.5);
  else if (a < .82) interpolate(transition,a,apex,catchPose,.5,.82);
  else interpolate(transition,a,catchPose,brace,.82,1);
  blendPose(body,body,transition,.85+.15*pop,B_HIPS,HUMAN_BONES);
  if (feet) {
    const slide = ease(a/.25)*(1-ease((a-.30)/.37));
    feet[2]! += .042*slide;
    feet[1]! += .015*slide;
    feet[5]! += (.037+.024*pop)*bump((a-.09)/.31);
  }
  if (move === FLIP) {
    const row = trickOf(id), flick = bump((t-.04)/.49), scoop = bump((t-.025)/.42), clear = ease((t-.012)/.22)*(1-ease((t-.66)/.215));
    const p = .56*clear;
    blendPose(body,body,apex,p,B_HIPS,HUMAN_BONES);
    body.root[2]! -= .034*row.shove*scoop;
    if (feet) {
      feet[0]! -= .18*row.flip*flick+.085*row.pitch*clear;
      feet[4]! += .16*row.shove*scoop+.14*row.pitch*clear;
      feet[1]! += (.23+.28*Math.abs(row.pitch))*clear;
      feet[5]! += (.17+.34*Math.abs(row.pitch))*clear;
      feet[2]! += .09*flick*(Math.abs(row.flip)+.55*Math.abs(row.shove));
      feet[6]! -= .075*scoop*(Math.abs(row.shove)+row.pitch);
      feet[3]! += .34*row.flip*flick;
      feet[7]! += .48*row.shove*scoop;
      feet[8]! += .42*flick*Math.abs(row.flip);
      feet[9]! += .63*scoop*row.pitch;
    }
  } else if (move === SPECIAL && id === T_CHRIST_AIR) {
    const open = specialShare(t,state);
    blendPose(body,body,cross,open,B_HIPS,HUMAN_BONES);
    if (feet) {
      feet[0]! += .11*open; feet[4]! += .20*open;
      feet[2]! += .25*open; feet[6]! -= .14*open;
      feet[1]! += .13*open; feet[5]! += .29*open; feet[9]! += .60*open;
    }
  } else if (move === GRAB || move === SPECIAL) {
    const row = trickOf(id), hold = grabShare(move,t,state);
    blendPose(body,body,row.hand === 1 ? grabFront : grabRear,hold,B_HIPS,HUMAN_BONES);
    body.root[2]! += .12*row.along*hold;
    body.root[0]! -= .063*row.across*hold;
    if (feet) {
      const tweak = grabs[id-T_MELON];
      feet[2]! += (tweak?.[3] ?? 0)*hold;
      feet[6]! += (tweak?.[4] ?? 0)*hold;
    }
  }
}

export function sampleLanding(body: Pose, _feet: Float64Array | undefined, state?: SkateMotionState): void {
  const left = state?.skateLanding ?? 0;
  if (!(left > 0)) return;
  const elapsed = 1-unit(left), impact = unit(((state?.skateImpact ?? 4)-2)/5);
  const compress = ease(elapsed/.20)*(1-ease((elapsed-.20)/.80));
  blendPose(body,body,brace,.62*left,B_HIPS,HUMAN_BONES);
  blendPose(body,body,squash,compress*(.35+.65*impact),B_HIPS,HUMAN_BONES);
}

export function grabShare(move: number, t: number, state?: SkateMotionState): number {
  const a = flight(move,t,state);
  const gather = move === SPECIAL ? specialShare(t,state) : ease(t/.55);
  return gather*(1-ease((a-.88)/.12));
}
