// The deck carries the stance. The final leg solve uses the rider's own bind, proportions and worn soles.
import { TICK_RATE } from "../coords.ts";
import { quatAxis, quatMul, quatMulConj, quatNlerp, quatRotate } from "../math/quat.ts";
import { PI, TAU, clamp, detCos, detSin, wrapAngle } from "../math/scalar.ts";
import { vehicleRotation } from "../sim/vehicle-frame.ts";
import { PUSH_TICKS, PUSH_TOUCH, pushToeOff } from "../sim/skate-stroke.ts";
import { FLIP, GRAB, PUSH, ROLL, SPECIAL } from "../sim/skate-state.ts";
import { Pose, blendPose, type Clip } from "./clip.ts";
import { mirrorPose } from "./emote.ts";
import { B_SPINE, B_TOE_L, B_TOE_R, B_UPPER_ARM_L, B_UPPER_ARM_R, B_UPPER_LEG_L, B_UPPER_LEG_R, HUMAN, HUMAN_BONES } from "./human.ts";
import { legRotations, twoBone } from "./ik.ts";
import type { OccupantSeat } from "./occupant.ts";
import { carveHips, FOOT_PITCH, KNEE_YAW, PUSH_LANE, PUSH_TOUCH_Z, ROAD_SHARE, SKATE_FEET, TOE_FLEX, sampleSkater, type SkateReferences } from "./skate.ts";
import { airMove, airShoeRotation, DECK_PIVOT_HEIGHT, heldDeckOffset, INVERSION_HEIGHT, trickInversion } from "./skate-air.ts";
import { T_CHRIST_AIR, T_MCTWIST } from "../sim/skate-tricks.ts";
import { fitSkateGrip } from "./skate-grip.ts";
import { BoundSkeleton, type Solved } from "./skeleton.ts";

const BLEND_TICKS = 3.6;
const ankle = .154;
/** The grip surface at the sides of the deck over its trucks, where a flat sole first bears weight. */
const grip = .096;
// Ankle offsets keep the toe of each shoe clear of the rising kick at either end of the deck.
const frontSetback = .038, rearSetback = .017;

class SkateSample {
  readonly body = new Pose(HUMAN_BONES);
  readonly feet = new Float64Array(SKATE_FEET);

  copy(from: SkateSample): void {
    this.body.rot.set(from.body.rot); this.body.root.set(from.body.root);
    this.feet.set(from.feet);
  }
}

/** One history per visible skater. The observer clock advances the move fade and the weight shift into a turn. */
export class SkateBlend {
  private key = -1;
  private switched = false;
  private start = -Infinity;
  private tick = -Infinity;
  private lean = 0;
  private velocity = 0;
  private reference: Clip | null = null;
  private travel = 0;
  private phase = -1;
  private previousX = 0;
  private previousZ = 0;
  private previousYaw = 0;
  private plantedX = 0;
  private plantedZ = 0;
  private plantedYaw = 0;
  private readonly contact = new Float64Array(3);
  /** The renderer supplies absolute carrier coordinates when its seat is camera-relative. */
  worldX?: number;
  worldZ?: number;
  /** World speed observed by the rider's existing gait tracker, metres per second. */
  speed = 0;
  private readonly from = new SkateSample();
  readonly current = new SkateSample();

  readonly legs = new CarveLegs();
  readonly bind = new BoundSkeleton(HUMAN);

  reset(): void { this.key = -1; this.legs.reset(); this.bind.reset(); }

  advance(key: number, switched: boolean, tick: number, steer: number, reference: Clip | null): number {
    const dt = tick-this.tick, goal = .018*steer;
    if (this.key < 0 || this.switched !== switched || dt < 0 || dt > 8) {
      this.start = -Infinity; this.lean = goal; this.velocity = 0; this.travel = 0; this.phase = -1;
    } else {
      this.travel += Math.min(12,this.speed)*dt/TICK_RATE;
      if (this.key !== key) this.phase = -1;
      if (this.key !== key || this.reference !== reference) {
        this.from.copy(this.current);
        this.start = tick;
      }
      // The shoulders lead the turn while the hips settle by at most two centimetres.
      const steps = Math.ceil(dt);
      for (let i = 0; i < steps; i++) {
        const h = dt/steps;
        this.velocity += ((goal-this.lean)*.21-this.velocity*.63)*h;
        this.lean += this.velocity*h;
      }
    }
    this.tick = tick; this.key = key; this.switched = switched; this.reference = reference;
    return clamp(steer + clamp((this.lean-goal)*10,-.22,.22), -1, 1);
  }

  /** A planted shoe stays in street coordinates as the carrier translates and turns under it. */
  pushContact(seat: OccupantSeat, speed: number): Float64Array {
    const turns = (seat.wheelAngle ?? 0)/TAU, tick = (turns-Math.floor(turns))*PUSH_TICKS;
    const yaw = seat.yaw, sign = seat.switched ? -1 : 1;
    vehicleRotation(seat, carrier);
    quatRotate(carrier, 0, 0,seat.definition?.anchor[1] ?? .935,0, point, 0);
    const x = (this.worldX ?? seat.x)-point[0]!, z = (this.worldZ ?? seat.z)-point[2]!;
    const footZ = sign*(PUSH_TOUCH_Z-HUMAN.rest[2]!-rearSetback);
    const last = this.phase > tick ? -1 : this.phase, off = pushToeOff(speed);
    if (last < PUSH_TOUCH && tick >= PUSH_TOUCH) {
      const t = last < 0 ? 1 : (PUSH_TOUCH-last)/(tick-last);
      this.plantedYaw = last < 0 ? yaw : this.previousYaw+wrapAngle(yaw-this.previousYaw)*t;
      const sn = detSin(this.plantedYaw), cs = detCos(this.plantedYaw);
      const past = last < 0 ? Math.min(tick-PUSH_TOUCH,off-PUSH_TOUCH)*speed/TICK_RATE : 0;
      const ox = last < 0 ? x : this.previousX+(x-this.previousX)*t, oz = last < 0 ? z : this.previousZ+(z-this.previousZ)*t;
      this.plantedX = ox+cs*PUSH_LANE+sn*(footZ-sign*past);
      this.plantedZ = oz-sn*PUSH_LANE+cs*(footZ-sign*past);
    }
    if (tick < PUSH_TOUCH) this.contact.fill(0);
    else if (last <= off) {
      const t = last >= 0 && tick > off && tick > last ? clamp((off-last)/(tick-last),0,1) : 1;
      const dx = this.plantedX-(t === 1 ? x : this.previousX+(x-this.previousX)*t);
      const dz = this.plantedZ-(t === 1 ? z : this.previousZ+(z-this.previousZ)*t);
      const bearing = t === 1 ? yaw : this.previousYaw+wrapAngle(yaw-this.previousYaw)*t;
      const sn = detSin(bearing), cs = detCos(bearing);
      this.contact[0] = cs*dx-sn*dz-PUSH_LANE;
      this.contact[1] = sign*(footZ-sn*dx-cs*dz);
      this.contact[2] = sign*wrapAngle(this.plantedYaw-bearing);
    }
    this.phase = tick; this.previousX = x; this.previousZ = z; this.previousYaw = yaw;
    return this.contact;
  }

  /** Small changes of balance over distance follow the moving board. A parked rider holds the stance. */
  balance(pose: Pose, steer: number, switched: boolean): void {
    const share = clamp((this.speed-.12)/2.5, 0, 1)*(1-.6*Math.abs(steer));
    if (!share) return;
    const sway = share*(detSin(this.travel*1.37)*.042+detSin(this.travel*.54)*.024)*(switched ? -1 : 1);
    quatAxis(roll, 0, 1, 0, 0, sway*.55);
    quatMul(pose.rot, B_SPINE*4, pose.rot, B_SPINE*4, roll, 0);
    quatAxis(roll, 0, 0, 0, 1, sway);
    quatMul(pose.rot, B_UPPER_ARM_L*4, pose.rot, B_UPPER_ARM_L*4, roll, 0);
    quatMul(pose.rot, B_UPPER_ARM_R*4, pose.rot, B_UPPER_ARM_R*4, roll, 0);
  }

  apply(sample: SkateSample): boolean {
    const duration = this.key >>> 8 === FLIP ? 1.65 : BLEND_TICKS;
    const age = (this.tick-this.start)/duration;
    if (age < 1) {
      const t = age*age*(3-2*age);
      blendPose(sample.body, this.from.body, sample.body, t);
      for (let i = 0; i < SKATE_FEET; i++) sample.feet[i] = this.from.feet[i]! + (sample.feet[i]!-this.from.feet[i]!)*t;
    }
    return age < 1;
  }
}

const target = new SkateSample(), original = new Pose(HUMAN_BONES);
const halfTurn = new Float64Array([0, 1, 0, 0]), pitch = new Float64Array(4), roll = new Float64Array(4);
const point = new Float64Array(3), joints = new Float64Array(6), worldRot = new Float64Array(8);
const footTurn = new Float64Array(4), carrier = new Float64Array(4), road = new Float64Array(4);
const position = new Float64Array(3);
const upright = new Float64Array([0,0,0,1]);

/** The pavement frame relative to the banking deck, fading out as the shoe comes back on board. */
function roadRotation(seat: OccupantSeat, share: number): Float64Array | undefined {
  const bank = (seat.groundRoll ?? seat.roll)-seat.roll, slope = seat.groundPitch ?? seat.pitch;
  if (!share || (!bank && seat.pitch === slope)) return;
  quatAxis(road,0,1,0,0,seat.pitch);
  quatAxis(roll,0,0,0,1,bank);
  quatMul(road,0,road,0,roll,0);
  quatAxis(pitch,0,1,0,0,-slope);
  quatMul(road,0,road,0,pitch,0);
  if (share < 1) quatNlerp(road,0,upright,0,road,0,share);
  return road;
}

/** Compute both local leg rotations and the foot's local turn before the single full-body forward solve. */
function fitLeg(pose: Pose, rest: Float32Array, scale: Float32Array | null, upper: number, at: number, switched: boolean,
  anchorY: number, soles: Float64Array | null, feet: Float64Array, ground?: Float64Array, pivot = 0, shift?: Float64Array): void {
  const lower = upper+1, end = lower+1, u = upper*3, l = lower*3, e = end*3, side = upper === B_UPPER_LEG_L ? 0 : 3;
  quatRotate(pose.rot, 0, (rest[u]!-rest[0]!)*(scale?.[0] ?? 1), (rest[u+1]!-rest[1]!)*(scale?.[1] ?? 1),
    (rest[u+2]!-rest[2]!)*(scale?.[2] ?? 1), point, 0);
  const sx = rest[0]!+pose.root[0]!+point[0]!, sy = rest[1]!+pose.root[1]!+point[1]!, sz = rest[2]!+pose.root[2]!+point[2]!;
  const ux = (rest[l]!-rest[u]!)*(scale?.[u] ?? 1), uy = (rest[l+1]!-rest[u+1]!)*(scale?.[u+1] ?? 1), uz = (rest[l+2]!-rest[u+2]!)*(scale?.[u+2] ?? 1);
  const lx = (rest[e]!-rest[l]!)*(scale?.[l] ?? 1), ly = (rest[e+1]!-rest[l+1]!)*(scale?.[l+1] ?? 1), lz = (rest[e+2]!-rest[l+2]!)*(scale?.[l+2] ?? 1);
  const a = Math.sqrt(ux*ux+uy*uy+uz*uz), b = Math.sqrt(lx*lx+ly*ly+lz*lz);
  const sign = switched ? -1 : 1;
  let gx = rest[0]! + feet[at]! - HUMAN.rest[0]!, gz = rest[2]! + sign*(feet[at+2]!-HUMAN.rest[2]!-(at === 0 ? frontSetback : rearSetback));
  let gy = rest[1]!-anchorY + grip - (soles?.[side+1] ?? -rest[e+1]!) + feet[at+1]!-ankle;
  const yaw = switched ? -PI-feet[at+3]! : feet[at+3]!;
  const heel = feet[FOOT_PITCH+at/4]!, toeFlex = feet[TOE_FLEX+at/4]!, toe = side === 0 ? B_TOE_L : B_TOE_R;
  if (toeFlex) {
    // Raising the heel rotates about the toe joint. Its level forefoot stays at the original ground contact.
    const ty = (rest[toe*3+1]!-rest[e+1]!)*(scale?.[e+1] ?? 1), tz = (rest[toe*3+2]!-rest[e+2]!)*(scale?.[e+2] ?? 1);
    const sn = detSin(toeFlex), cs = detCos(toeFlex), ahead = tz*(1-cs)-ty*sn;
    gy += ty*(1-cs)+tz*sn; gx += detSin(yaw)*ahead; gz += detCos(yaw)*ahead;
  }
  const knee = yaw+sign*feet[KNEE_YAW+at/4]!;
  let px = detSin(knee), py = 0, pz = detCos(knee);
  if (ground) {
    quatRotate(ground,0,gx-rest[0]!,gy-rest[1]!+anchorY-pivot,gz-rest[2]!,point,0);
    gx = rest[0]!+point[0]!; gy = rest[1]!-anchorY+pivot+point[1]!; gz = rest[2]!+point[2]!;
    quatRotate(ground,0,px,py,pz,point,0);
    px = point[0]!; py = point[1]!; pz = point[2]!;
  }
  if (shift) { gx += shift[0]!; gy += shift[1]!; gz += shift[2]!; }
  if (twoBone(joints, 0, sx, sy, sz, gx, gy, gz, a, b, px, py, pz) < 0) return;
  legRotations(worldRot, ux, uy, uz, lx, ly, lz, joints[3]!-sx, joints[4]!-sy, joints[5]!-sz,
    joints[0]!-joints[3]!, joints[1]!-joints[4]!, joints[2]!-joints[5]!);
  quatMulConj(pose.rot, upper*4, pose.rot, 0, worldRot, 0);
  quatMulConj(pose.rot, lower*4, worldRot, 0, worldRot, 4);
  quatAxis(footTurn, 0, 0, 1, 0, yaw);
  if (heel) {
    quatAxis(pitch, 0, 1, 0, 0, heel);
    quatMul(footTurn, 0, footTurn, 0, pitch, 0);
    quatAxis(pose.rot, toe*4, 1, 0, 0, -toeFlex);
  }
  if (ground) quatMul(footTurn,0,ground,0,footTurn,0);
  quatMulConj(pose.rot, end*4, worldRot, 4, footTurn, 0);
}

const fitPose = new Pose(HUMAN_BONES);
const CURVE_STEPS = 64, LEG_ROTATIONS = 24;

function groundHips(steer: number, switched: boolean, pose: Pose): void {
  carveHips(steer, pose);
  if (switched) {
    pose.rot[1] = -pose.rot[1]!; pose.rot[2] = -pose.rot[2]!;
    quatMul(pose.rot, 0, halfTurn, 0, pose.rot, 0);
    pose.root[2] = -pose.root[2]!;
  }
}

/** Coasting has one continuous leg curve. Each key is fitted once to this survivor and footwear. */
class CarveLegs {
  private readonly ready = new Uint8Array(CURVE_STEPS+1);
  private readonly rotations = new Float32Array((CURVE_STEPS+1)*LEG_ROTATIONS);
  private bind?: Float32Array;
  private scales?: Float32Array | null;
  private left = 0;
  private right = 0;
  private switch = false;
  private anchor = 0;

  reset(): void { this.ready.fill(0); }

  sample(steer: number, switched: boolean, anchor: number, rest: Float32Array, scale: Float32Array | null, soles: Float64Array | null, pose: Pose, feet: Float64Array): void {
    const left = soles?.[1] ?? 0, right = soles?.[4] ?? 0;
    if (this.bind !== rest || this.scales !== scale || this.left !== left || this.right !== right || this.switch !== switched || this.anchor !== anchor) {
      this.reset(); this.bind = rest; this.scales = scale;
      this.left = left; this.right = right; this.switch = switched; this.anchor = anchor;
    }
    const f = (steer+1)*(.5*CURVE_STEPS), lo = Math.floor(f), hi = Math.min(lo+1, CURVE_STEPS), t = f-lo;
    const start = B_UPPER_LEG_L*4, offsets = this.rotations;
    for (let k = lo; k <= hi; k++) {
      if (this.ready[k]) continue;
      groundHips(k*2/CURVE_STEPS-1, switched, fitPose);
      fitLeg(fitPose, rest, scale, B_UPPER_LEG_L, switched ? 4 : 0, switched, anchor, soles, feet);
      fitLeg(fitPose, rest, scale, B_UPPER_LEG_R, switched ? 0 : 4, switched, anchor, soles, feet);
      for (let i = 0; i < LEG_ROTATIONS; i++) offsets[k*LEG_ROTATIONS+i] = fitPose.rot[start+i]!;
      this.ready[k] = 1;
    }
    const a = lo*LEG_ROTATIONS, b = hi*LEG_ROTATIONS;
    for (let i = 0; i < LEG_ROTATIONS; i += 4) quatNlerp(pose.rot, start+i, offsets, a+i, offsets, b+i, t);
  }
}

/** The current move in the board's frame. Move transitions cross ankle targets before the legs reach them. */
export function skateRig(seat: OccupantSeat, tick: number, rest: Float32Array, scale: Float32Array | null, pose: Pose,
  solved: Solved, pinOnly: boolean, history?: SkateBlend, soles: Float64Array | null = null, perturb?: (pose: Pose, solved: Solved) => void, ref?: SkateReferences): void {
  const move = seat.skateMove ?? ROLL, trick = seat.skateTrick ?? 0, switched = !!seat.switched;
  const steer = clamp(seat.steer,-1,1);
  const capture = move === ROLL && ref?.skateCarveLeft && ref.skateCarveRight ? ref.skateCoast : null;
  const load = history?.advance(move*256+trick, switched, tick, move === ROLL ? steer : 0, capture) ?? steer;
  const sample = history?.current ?? target, body = sample.body, feet = sample.feet;
  const speed = seat.skateSpeed ?? history?.speed ?? 0;
  sampleSkater(move, trick, seat.wheelAngle ?? 0, seat.steer, switched ? original : body, seat.crouch ?? 0, pinOnly ? undefined : feet, ref, speed, seat.boardFrom, move === PUSH ? history?.pushContact(seat, speed) : undefined, rest, scale, seat);
  if (switched) {
    mirrorPose(original, body);
    quatMul(body.rot, 0, halfTurn, 0, body.rot, 0);
    body.root[0] = original.root[0]!; body.root[2] = -original.root[2]!;
  }
  const riding = move === ROLL && seat.skateAir === undefined && !seat.crouch && !seat.skateLanding;
  if (riding) {
    if (load !== steer) groundHips(load, switched, body);
    history?.balance(body, steer, switched);
  }
  if (move === ROLL && (seat.roll || seat.pitch)) {
    // The pelvis banks above the ankles. The spine counter-rotates against the slope to keep the chest upright.
    quatAxis(roll, 0, 0, 0, 1, -clamp(seat.roll, -.5, .5));
    quatAxis(pitch, 0, 1, 0, 0, clamp(seat.pitch, -.5, .5));
    quatMul(roll, 0, pitch, 0, roll, 0);
    quatMul(roll, 0, roll, 0, body.rot, 0);
    quatMulConj(roll, 0, body.rot, 0, roll, 0);
    quatMul(body.rot, B_SPINE*4, roll, 0, body.rot, B_SPINE*4);
  }
  const crossing = history?.apply(sample);
  pose.rot.set(body.rot); pose.root.set(body.root);
  perturb?.(pose, solved);
  if (pinOnly && move !== GRAB && move !== SPECIAL) return;
  const anchorY = seat.definition?.anchor[1] ?? .935;
  if (history && riding && !crossing && !perturb) {
    history.legs.sample(load, switched, anchorY, rest, scale, soles, pose, feet);
    return;
  }
  if (airMove(move,seat)) {
    const turns = (seat.wheelAngle ?? 0)/TAU, t = turns-Math.floor(turns);
    airShoeRotation(move,trick,t,carrier,seat);
    const held = move === GRAB || move === SPECIAL && trick !== T_CHRIST_AIR;
    if (held) heldDeckOffset(move,trick,t,position,seat);
    const shift = held ? position : undefined;
    if (!pinOnly) {
      fitLeg(pose,rest,scale,B_UPPER_LEG_L,switched ? 4 : 0,switched,anchorY,soles,feet,carrier,DECK_PIVOT_HEIGHT,shift);
      fitLeg(pose,rest,scale,B_UPPER_LEG_R,switched ? 0 : 4,switched,anchorY,soles,feet,carrier,DECK_PIVOT_HEIGHT,shift);
    }
    if (move === GRAB || move === SPECIAL) fitSkateGrip(move,trick,t,seat,pose,rest,scale,anchorY);
    if (move === SPECIAL && trick === T_MCTWIST) {
      trickInversion(t,carrier,seat);
      quatRotate(carrier,0,pose.root[0]!,pose.root[1]!+anchorY-INVERSION_HEIGHT,pose.root[2]!,point,0);
      pose.root[0] = point[0]!; pose.root[1] = point[1]!+INVERSION_HEIGHT-anchorY; pose.root[2] = point[2]!;
      quatMul(pose.rot,0,carrier,0,pose.rot,0);
    }
    return;
  }
  const ground = feet[ROAD_SHARE] ? roadRotation(seat,feet[ROAD_SHARE]!) : undefined;
  fitLeg(pose, rest, scale, B_UPPER_LEG_L, switched ? 4 : 0, switched, anchorY, soles, feet, switched ? ground : undefined);
  fitLeg(pose, rest, scale, B_UPPER_LEG_R, switched ? 0 : 4, switched, anchorY, soles, feet, switched ? undefined : ground);
}
