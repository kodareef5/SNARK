// A truck, the middle of the deck or a pair of wheels bears the rider's weight through each ground trick.
import { quatAxis, quatMul, type Numbers } from "../math/quat.ts";
import { clamp, detSin, PI, TAU } from "../math/scalar.ts";
import { BAIL, MANUAL, REVERT, SLIDE, type SkateMotionState } from "../sim/skate-state.ts";
import { T_5050, T_BOARDSLIDE, T_MANUAL, trickOf } from "../sim/skate-tricks.ts";
import { blendPose, Pose, sampleClip, type Clip } from "./clip.ts";
import { B_CHEST, B_HEAD, B_HIPS, B_NECK, B_SPINE, B_UPPER_ARM_L, B_UPPER_ARM_R, B_UPPER_LEG_L, HUMAN_BONES } from "./human.ts";
import { fist, hand } from "./limb-pose.ts";
import { clip } from "./pose-builder.ts";

const poses = new Map<number, Clip>();
const target = new Pose(HUMAN_BONES), q = new Float64Array(4);
const smooth = (s: number): number => { const t = clamp(s, 0, 1); return t*t*(3-2*t); };

function balancePose(move: number, trick: number): Clip {
  const key = move*128 + trick;
  let motion = poses.get(key);
  if (motion) return motion;
  const row = trickOf(trick), manual = move === MANUAL, slide = move === SLIDE;
  motion = clip("human/skate/support/" + key, 5, false, (b, phase) => {
    const weight = phase*2-1, along = row.along, crooked = row.across;
    const press = manual ? .145 : slide ? .14 : .105;
    const twist = slide ? -27 : crooked * 13;
    b.hips(.012 + .063*weight - .029*crooked, (manual ? .80 : slide ? .735 : .77) - .034*Math.abs(weight),
      -.04 + press*along).turn(B_HIPS, -4*along, -68+twist*.42, -9*weight)
      .turn(B_SPINE, 10+5*along, 13+twist*.40, 8*weight)
      .turn(B_CHEST, 6, 13+twist*.28, 5*weight).turn(B_NECK, -8, 18-twist*.45).turn(B_HEAD, -6, 13-twist*.37);
    for (const side of [1,-1] as const) {
      const counter = side*weight, lead = side*along;
      const x = (.25 + (slide ? .105 : .055) - .10*counter) * side;
      const y = 1.08 + .18*counter - .14*lead + (slide ? .06 : 0);
      const z = side*(.36 + .10*lead) - .09*along - .075*crooked;
      hand(b,side,[x*side,y,z],[.65,-.55,side*.44]);
      fist(b,side,.15);
    }
  });
  poses.set(key, motion);
  return motion;
}

/** Add a local joint turn onto the sampled upper body. */
function turn(pose: Pose, bone: number, x: number, y: number, z: number, radians: number): void {
  quatAxis(q,0,x,y,z,radians);
  quatMul(pose.rot,bone*4,pose.rot,bone*4,q,0);
}

export function sampleGroundMove(move: number, trick: number, t: number, steer: number, body: Pose,
  feet?: Float64Array, state?: SkateMotionState): void {
  if (move === BAIL) {
    const fall = smooth(t/.66);
    body.root[0]! -= .13*fall; body.root[1]! -= .19 + .12*fall; body.root[2]! += .09 + .17*fall;
    turn(body,B_HIPS,1,0,0,.23 + .35*fall); turn(body,B_CHEST,1,0,0,.27);
    turn(body,B_UPPER_ARM_L,0,0,1,-.92-.4*fall); turn(body,B_UPPER_ARM_R,0,0,1,1.04+.32*fall);
    if (feet) { feet[1]! += .07+.11*fall; feet[4]! -= .12*fall; feet[5]! += .02+.24*fall; feet[6]! -= .18*fall; }
    return;
  }
  if (move === REVERT) {
    const wind = detSin(PI*t), unwind = detSin(TAU*t);
    const spin = Math.sign(state?.skateBalance || 1);
    body.root[1]! -= .08*wind + .045*detSin(PI*smooth(t));
    body.root[2]! -= .103*wind;
    turn(body,B_HIPS,0,1,0,-spin*.28*unwind); turn(body,B_CHEST,0,1,0,spin*(.57*unwind-.25*wind));
    turn(body,B_HEAD,0,1,0,-spin*.37*wind);
    turn(body,B_UPPER_ARM_L,0,0,1,-.7*wind); turn(body,B_UPPER_ARM_R,0,0,1,.86*wind);
    return;
  }
  const age = t*256, locked = smooth(age/5);
  const wobble = .10*detSin(age*.15) + .045*detSin(age*.31);
  const balance = clamp((state?.skateBalance ?? 0)*.82 + steer*.32 + wobble,-1,1);
  const id = trick || (move === MANUAL ? T_MANUAL : move === SLIDE ? T_BOARDSLIDE : T_5050);
  sampleClip(balancePose(move,id),2+2*balance,target);
  const load = detSin(PI*smooth(age/12));
  target.root[1]! -= (move === MANUAL ? .065 : .115)*load;
  target.root[2]! += .032*load;
  const arm = detSin(PI*smooth((age-1)/16))*.39;
  turn(target,B_CHEST,1,0,0,load*.13);
  turn(target,B_UPPER_ARM_L,0,0,1,-arm); turn(target,B_UPPER_ARM_R,0,0,1,arm*.76);
  blendPose(body,body,target,.94*locked,B_HIPS,B_UPPER_LEG_L);
}

export function groundDeckRotation(move: number, _trick: number, t: number, out: Numbers, translation?: Numbers): void {
  if (move !== BAIL) return;
  const flick = smooth(t/.72);
  quatAxis(out,0,0,1,0,.58*PI*detSin(PI*t));
  if (translation) translation[1] = .16*detSin(PI*smooth(t/.68)) + .035*detSin(PI*smooth((t-.68)/.32));
  quatAxis(q,0,0,0,1,TAU*flick + .16*detSin(PI*t));
  quatMul(out,0,out,0,q,0);
}
