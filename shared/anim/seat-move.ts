import { quatAxis, quatCopy, quatMul, quatNlerp, quatRotate, quatUnrotate, type Numbers } from "../math/quat.ts";
import { clamp } from "../math/scalar.ts";
import type { Seat } from "../sim/seats.ts";
import { vehicleRotation, type VehicleFrame } from "../sim/vehicle-frame.ts";
import { isJetVehicle, isWheelVehicle, type VehicleDefinition } from "../sim/vehicle.ts";
import { Pose } from "./clip.ts";
import { B_HAND_L, B_HAND_R, B_PROP_L, B_PROP_R, B_UPPER_ARM_L, B_UPPER_ARM_R, B_UPPER_CHEST, HUMAN, HUMAN_BONES } from "./human.ts";
import { HAUL, HELD, jackPose, OUT, WIND } from "./jack-poses.ts";
import { fitDoorFeet, HEAD_MARGIN, headClearance, headDoorSide, reachSeatWrists } from "./seat-fit.ts";
import { gripRotation } from "./strikes.ts";
import { Solved, solve } from "./skeleton.ts";
import { JACK_FREE, JACK_HAUL, JACK_HELD, JACK_WIND, JACKED_OUT, heldRecoilOf, jackSettleFrom, jackSettleShare, reactAge, reactFrames, seatMoveOf, seatOffsetX, seatOffsetZ } from "./reactions.ts";

const q = new Float64Array(4), right = new Float64Array(3), up = new Float64Array(3), forward = new Float64Array(3);
const adjustment = new Float64Array(3);

function ease(t: number): number {
  const k = clamp(t, 0, 1);
  return k * k * (3 - 2 * k);
}

/** A zero-length wind word holds the grab after a pull outlasts its packed clock. */
function phase(word: number, tick: number, most = 126): number {
  const length = reactFrames(word);
  return length ? clamp(reactAge(word, tick) / Math.max(1, Math.min(most, length - 1)), 0, 1) : 1;
}

/** The handle beat ends as the door opens. A longer wind-up stretches the lean and grab that follow it. */
export function seatMovePhase(word: number, tick: number, openTicks: number): number {
  const from = jackSettleFrom(word);
  if (from >= 0) return from / 21;
  const end = reactFrames(word) - 1;
  if (end <= 0) return 1;
  const age = clamp(reactAge(word, tick), 0, end);
  if (seatMoveOf(word) !== JACK_WIND || end * .20 <= openTicks) return age / end;
  return age <= openTicks ? .20 * age / openTicks : .20 + .80 * (age - openTicks) / (end - openTicks);
}

/** A driver already recoiling when grabbed or let go starts the next move there. */
export function seatRecoil(word: number, tick: number): number {
  const move = seatMoveOf(word), from = clamp(seatOffsetX(word), 0, 1);
  if (move === JACK_HELD) {
    const recoil = heldRecoilOf(word);
    return recoil + (1 - recoil) * ease(phase(word, tick, 8));
  }
  return move === JACK_FREE ? from * (1 - ease(phase(word, tick))) : 0;
}

/** The share of the thief's starting position and turn still visible on the way to the door. */
export function seatApproach(word: number, tick: number): number {
  return 1 - ease(phase(word, tick, 6));
}

/** A low seat and a swinging door give the thief room to pull the driver across the sill. */
export function jackStyle(def: VehicleDefinition, seat: Seat): boolean {
  return seat.driver === true && isWheelVehicle(def) && seat.anchor[1] <= .95 && seat.door !== undefined && !!def.doors[seat.door]?.axis;
}

/** The grip and any offset from it ride the same hinge and axis as the door mesh. */
export function doorHandle(def: VehicleDefinition, seat: Seat, open: number, out: Numbers, across = 0, along = 0): void {
  const door = def.doors[seat.door!]!, side = seat.entry[0] >= 0 ? 1 : -1;
  const hinge = door.hinge ?? def.breakablePanels?.find(p => p.door === seat.door)?.hinge;
  const hx = hinge?.[0] ?? side * (def.spec.halfWidth - .06), hy = hinge?.[1] ?? def.beltline - .14;
  const hz = hinge?.[2] ?? seat.anchor[2] + .48;
  const x = door.handle?.[0] ?? hx + side * .035, y = door.handle?.[1] ?? def.beltline - .06;
  const z = door.handle?.[2] ?? Math.min(seat.anchor[2] + .02, hz - .28);
  quatAxis(q, 0, ...door.axis!, door.open! * clamp(open, 0, 1));
  quatRotate(q, 0, x - hx + across, y - hy, z - hz + along, out, 0);
  out[0]! += hx; out[1]! += hy; out[2]! += hz;
}

/** The foot position outside the door, in the car's frame. A rolled chassis can overhang its door. */
export function doorStand(def: VehicleDefinition, seat: Seat, radius = .4, out: Numbers = [0, 0, 0], carrier?: VehicleFrame): Numbers {
  const spec = def.spec, side = seat.entry[0] >= 0 ? 1 : -1;
  out[0] = side * (isJetVehicle(def) ? Math.abs(seat.entry[0]) : Math.max(Math.abs(seat.entry[0]), spec.halfWidth + radius + .08));
  out[1] = seat.entry[1]; out[2] = seat.entry[2];
  if (!carrier || !isWheelVehicle(def)) return out;
  vehicleRotation(carrier, q);
  quatRotate(q, 0, 1, 0, 0, right, 0); quatRotate(q, 0, 0, 1, 0, up, 0); quatRotate(q, 0, 0, 0, 1, forward, 0);
  const length = Math.sqrt(right[0]! * right[0]! + right[2]! * right[2]!);
  if (length <= .7 || up[1]! <= .7) return out;
  const nx = side * right[0]! / length, nz = side * right[2]! / length;
  const lean = up[0]! * nx + up[2]! * nz, along = forward[0]! * nx + forward[2]! * nz;
  const extent = spec.halfWidth * length + spec.halfLength * Math.abs(along) + spec.height * Math.max(0, lean);
  const extra = extent + radius + .08 - (side * length * out[0]! + lean * out[1]! + along * out[2]!);
  if (extra > 0) {
    quatUnrotate(q, 0, nx * extra, -lean * extra / up[1]!, nz * extra, adjustment, 0);
    out[0]! += adjustment[0]!; out[1]! += adjustment[1]!; out[2]! += adjustment[2]!;
  }
  return out;
}

type ExitPoint = [number, number, number];

interface JackExitPath {
  caught: ExitPoint;
  sill: ExitPoint;
  release: ExitPoint;
  landing: ExitPoint;
}

function emptyJackPath(): JackExitPath {
  return { caught: [0, 0, 0], sill: [0, 0, 0], release: [0, 0, 0], landing: [0, 0, 0] };
}

const drawnExit = emptyJackPath();

/** The driver crosses the sill, passes the thief along the flank, and falls toward the rear wheel. */
export function jackExitPath(def: VehicleDefinition, seat: Seat, carrier?: VehicleFrame, out = emptyJackPath()): JackExitPath {
  const side = Math.sign(seat.entry[0]), { caught, sill, release, landing } = out;
  doorStand(def, seat, .4, release, carrier);
  const across = Math.max(def.spec.halfWidth + .54, side * release[0]);
  const aft = seat.anchor[2] + release[2] - seat.entry[2];
  caught[0] = side * (def.spec.halfWidth - .28); caught[1] = seat.entry[1]; caught[2] = seat.anchor[2] + .06;
  sill[0] = side * (across - .31); sill[1] = release[1]; sill[2] = aft - .44;
  release[0] = side * across; release[2] = aft - 1.28;
  landing[0] = release[0] + side * .20; landing[1] = release[1]; landing[2] = aft - 1.94;
  return out;
}

/** The move's pelvis target in the chassis frame, before the seated body's cabin fit. */
export function seatMovePlace(def: VehicleDefinition, seat: Seat, word: number, tick: number, out: Numbers = [0, 0, 0], carrier?: VehicleFrame): Numbers {
  const move = seatMoveOf(word), a = seat.anchor, side = seat.entry[0] >= 0 ? 1 : -1;
  if (move !== JACK_WIND && move !== JACK_HAUL && move !== JACKED_OUT) {
    const recoil = seatRecoil(word, tick);
    out[0] = a[0] + (side * (def.spec.halfWidth - .28) - a[0]) * recoil;
    out[1] = a[1]; out[2] = a[2] + .06 * recoil;
    return out;
  }
  if (move === JACK_WIND || move === JACK_HAUL) {
    doorStand(def, seat, .4, out, carrier);
    out[1]! += HUMAN.rest[1]!;
    const t = seatMovePhase(word, tick, def.doors[seat.door!]!.openTicks);
    const sx = out[0]!, sy = out[1]!, sz = out[2]!;
    const grabX = side * (def.spec.halfWidth + .16), grabY = Math.min(sy - .12, a[1] + .09), grabZ = a[2] - .25;
    if (move === JACK_WIND) {
      const approach = seatApproach(word, tick), lean = ease((t - .32) / .50);
      const crouch = clamp(sy + .19 - def.beltline, 0, .30) * ease(t / .14) * (1 - lean);
      out[0] = sx + (grabX - sx) * lean + seatOffsetX(word) * approach;
      out[1] = sy + (grabY - sy) * lean - crouch;
      out[2] = sz + (grabZ - sz) * lean + seatOffsetZ(word) * approach + .05 * ease(t / .14) * (1 - lean);
      const door = def.doors[seat.door!]!, latch = ease(t / .14) * (1 - ease((t - .32) / .26));
      if (door.handle && latch) {
        // The near shoulder follows the painted face as the door turns across the car's side.
        doorHandle(def, seat, reactAge(word, tick) / door.openTicks, handle, side * .14, -.235);
        out[0]! += (side * Math.max(def.spec.halfWidth + .34, side * handle[0]!) - sx) * latch;
        out[1]! += (Math.min(sy - crouch, handle[1]! - .19) - sy + crouch) * latch;
        out[2]! += (handle[2]! - sz) * latch;
      }
    } else {
      const pull = ease(t * 21 / 6.6), round = ease((t * 21 - 3) / 5), enter = ease((t * 21 - 9) / 12);
      const x = grabX + (sx + side * .36 - grabX) * pull, y = grabY + (sy - .08 - grabY) * round;
      const z = grabZ + (sz - .30 - grabZ) * round;
      out[0] = x + (a[0] - x) * enter;
      out[1] = y + (a[1] - y) * enter - .10 * 4 * enter * (1 - enter);
      out[2] = z + (a[2] - z) * enter;
      if (jackSettleFrom(word) >= 0) {
        const share = jackSettleShare(word, tick);
        for (let i = 0; i < 3; i++) out[i]! += (a[i]! - out[i]!) * share;
      }
    }
  } else {
    ejectedHips(def, seat, phase(word, tick), out, carrier);
  }
  return out;
}

/** Hips clear the open doorway before the pull turns down the side of the car. */
function ejectedHips(def: VehicleDefinition, seat: Seat, t: number, out: Numbers, carrier?: VehicleFrame): void {
  const a = seat.anchor;
  const { caught, sill, release } = jackExitPath(def, seat, carrier, drawnExit);
  const across = ease(2 * t), aft = clamp(2 * t - 1, 0, 1);
  const swing = aft * aft * (2 - aft);
  out[0] = caught[0] + (sill[0] - caught[0]) * across + (release[0] - sill[0]) * swing;
  out[2] = caught[2] + (sill[2] - caught[2]) * across + (release[2] - sill[2]) * swing;
  const rise = ease((t - .46) / .54);
  out[1] = a[1] + (release[1] + HUMAN.rest[1]! - a[1]) * rise - .03 * across * (1 - rise);
}

/** The ordinary fitted seat supplies the first recoil and the last reach to the steering wheel. */
export function seatMovePose(seat: Seat, word: number, tick: number, t: number, out: Pose): number {
  const move = seatMoveOf(word), side = seat.entry[0] >= 0 ? 1 : -1;
  if (move === JACK_WIND) {
    jackPose(WIND, t, side, out);
    return 1;
  }
  if (move === JACK_HAUL) {
    jackPose(HAUL, 21 * t, side, out);
    return 1 - ease((21 * t - 15) / 6);
  }
  if (move === JACKED_OUT) {
    jackPose(OUT, 8 * t, side, out);
    return 1;
  }
  const recoil = seatRecoil(word, tick);
  jackPose(HELD, recoil, side, out);
  return ease(recoil / .65);
}

type GripKey = readonly [time: number, handle: number, chest: number, sleeve: number, wheel: number];
const windGrips: readonly GripKey[] = [
  [0,0,0,0,0], [.14,1,0,0,0], [.32,1,0,0,0], [.48,.10,.02,0,0],
  [.54,0,.16,0,0], [.66,0,.62,.38,0], [.82,0,1,1,0], [1,0,1,1,0],
];
const haulGrips: readonly GripKey[] = [
  [0,0,1,1,0], [4,0,1,1,0], [6,0,.35,.9,0], [8,0,0,0,0], [15,0,0,0,0], [19,0,0,0,.8], [21,0,0,0,1],
];
const weights = new Float64Array(4);
function gripWeights(keys: readonly GripKey[], time: number): void {
  let i = 0;
  while (i + 2 < keys.length && time > keys[i + 1]![0]) i++;
  const a = keys[i]!, b = keys[i + 1]!, k = ease((time - a[0]) / (b[0] - a[0]));
  for (let j = 0; j < 4; j++) weights[j] = a[j+1]! + (b[j+1]! - a[j+1]!) * k;
}

const driverPose = new Pose(HUMAN_BONES), driverJoints = new Solved(HUMAN_BONES);
const pavement = new Float64Array(3), driverHips = new Float64Array(3), contacts = new Float64Array(6), handle = new Float64Array(3), wrists = new Float64Array(6);

const palmTurns = new Float64Array(8), sleeveEdge = new Float64Array(3), pad = new Float64Array(3), hands = new Float64Array(8), gripping = new Float64Array(2);

// The near fingers cross the jacket and the far palm cups the sleeve from below.
const gripTurns = ([1, -1] as const).map(side => {
  const chest = new Float64Array(4), sleeve = new Float64Array(4);
  gripRotation(side, side * .30, .94, -.14, -side * .85, .33, .40, chest);
  gripRotation(side > 0 ? -1 : 1, side * -.93, -.32, -.17, -side * .14, .11, .98, sleeve);
  return [chest, sleeve] as const;
});

function driverContacts(def: VehicleDefinition, seat: Seat, side: 1 | -1, outPhase: number, carrier: VehicleFrame): void {
  jackPose(OUT, 8 * outPhase, side, driverPose);
  solve(HUMAN, driverPose, driverJoints);
  ejectedHips(def, seat, outPhase, driverHips, carrier);
  driverHips[1] = seat.anchor[1] - jackHeadDrop(def, seat, JACKED_OUT, outPhase, driverJoints, null, seat.anchor[1] - driverHips[1]!,
    driverHips[0]! - seat.anchor[0], driverHips[2]! - seat.anchor[2]);
  const sleeve = side > 0 ? B_UPPER_ARM_L : B_UPPER_ARM_R;
  const [jacket, cuff] = gripTurns[side > 0 ? 0 : 1]!;
  quatMul(palmTurns, 0, driverJoints.rot, B_UPPER_CHEST * 4, jacket, 0);
  quatMul(palmTurns, 4, driverJoints.rot, B_UPPER_CHEST * 4, cuff, 0);
  // The sleeve rolls across the supporting palm as the driver swings past the thief.
  quatAxis(q, 0, 0, 1, 0, side * 1.98 * ease((outPhase * 8 - 1.5) / 4));
  quatMul(palmTurns, 4, palmTurns, 4, q, 0);
  for (const [bone, at, x, y, z] of [[B_UPPER_CHEST,0,.10,.06,.08],[sleeve,3,.055,-.008,-.016]] as const) {
    quatRotate(driverJoints.rot, bone * 4, side * x, y, z, contacts, at);
    for (let j = 0; j < 3; j++) contacts[at+j]! += driverHips[j]! + driverJoints.pos[bone*3+j]! - driverJoints.pos[j]!;
  }
  quatRotate(palmTurns, 4, 0, .055, 0, sleeveEdge, 0);
  for (let j = 0; j < 3; j++) contacts[3 + j]! += sleeveEdge[j]!;
}

/** The thief bears weight through the pull and reaches from the latch to the driver and the wheel. */
export function fitSeatMove(def: VehicleDefinition, seat: Seat, carrier: VehicleFrame, word: number, tick: number, t: number, hips: Numbers, wheel: Float64Array,
  pose: Pose, solved: Solved, rest: Float32Array, scale: Float32Array | null): void {
  const move = seatMoveOf(word), side = seat.entry[0] >= 0 ? 1 : -1;
  if (move !== JACK_WIND && move !== JACK_HAUL) return;
  const wind = move === JACK_WIND, age = reactAge(word, tick);
  doorStand(def, seat, .4, pavement, carrier);
  pavement[0]! += side * .19;
  pavement[2]! -= .14;
  for (let j = 0; j < 3; j++) pavement[j]! += solved.pos[j]! - hips[j]!;
  const planted = wind ? ease((t - .56) / .26) : 1 - ease((21 * t - 9) / 4);
  const step = wind ? 0 : .08 * ease((21 * t - 1) / 3) * (1 - ease((21 * t - 5) / 3));
  fitDoorFeet(pose, solved, rest, scale, pavement, side < 0, planted, step);
  gripWeights(wind ? windGrips : haulGrips, wind ? t : 21 * t);
  const latch = weights[0]!, chest = weights[1]!, sleeve = weights[2]!, rim = weights[3]!;
  if (!latch && !chest && !sleeve && !rim) return;
  if (latch) doorHandle(def, seat, age / def.doors[seat.door!]!.openTicks, handle);
  if (chest || sleeve) driverContacts(def, seat, side, wind ? 0 : Math.min(1, 21 * t / 8), carrier);
  for (const s of [1, -1] as const) {
    const near = s === side, wrist = s > 0 ? B_HAND_L : B_HAND_R, at = s > 0 ? 0 : 3;
    const touch = near ? latch : 0, grab = near ? chest : sleeve;
    gripping[s > 0 ? 0 : 1] = grab;
    wrists[at] = NaN;
    if (!touch && !grab && !rim) continue;
    const turn = s > 0 ? 0 : 4;
    quatCopy(hands, turn, solved.rot, wrist * 4);
    if (grab) {
      const grip = near ? 0 : 4, prop = s > 0 ? B_PROP_L : B_PROP_R;
      quatNlerp(hands, turn, hands, turn, palmTurns, grip, grab);
      const offset = wrist * 3, socket = prop * 3;
      for (let j = 0; j < 3; j++) pad[j] = (rest[socket + j]! - rest[offset + j]!) * (scale?.[offset + j] ?? 1);
      quatRotate(hands, turn, pad[0]!, pad[1]!, pad[2]!, pad, 0);
    }
    for (let j = 0; j < 3; j++) {
      const place = hips[j]! + solved.pos[wrist * 3 + j]! - solved.pos[j]!;
      let target = place + (handle[j]! - place) * touch;
      if (grab) target += (contacts[(near ? 0 : 3) + j]! - pad[j]! - target) * grab;
      target += (wheel[at + j]! - target) * rim;
      wrists[at + j] = solved.pos[j]! - hips[j]! + target;
    }
  }
  reachSeatWrists(pose, solved, rest, scale, wrists, hands, gripping);
}

/** The capsule keeps its roof margin while under the rail, then the driver can unfold outside it. */
export function jackHeadDrop(def: VehicleDefinition, seat: Seat, move: number, t: number, solved: Solved, scale: Float32Array | null, drop: number, x: number, z: number): number {
  if (!seat.room) return drop;
  let under = 1;
  if (move === JACK_WIND) under = ease((t - .32) / .20);
  if (move === JACKED_OUT || move === JACK_HAUL || move === JACK_WIND) {
    const side = seat.entry[0] >= 0 ? 1 : -1;
    const edge = headDoorSide(solved, scale, seat.anchor[0] + x, side);
    under *= 1 - ease((edge - def.spec.halfWidth) / .08);
  }
  const [, sx, sz] = seat.room.roof;
  return drop + under * Math.max(0, HEAD_MARGIN - headClearance(solved, scale, seat.room, drop, x, z)) * Math.sqrt(1 + sx * sx + sz * sz);
}
