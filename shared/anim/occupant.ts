// One seated pose for drawing, eyes and hit zones. Callers supply the clock and the carrier frame explicitly.
import { detAtan2, detCos, detSin } from "../math/scalar.ts";
import { quatAxis, quatMul, quatMulConj, quatRotate, quatUnrotate } from "../math/quat.ts";
import { vehiclePoint, vehicleRotation, type VehicleFrame } from "../sim/vehicle-frame.ts";
import { copySkateMotion } from "../sim/skate-state.ts";
import { isAircraft, type VehicleDefinition } from "../sim/vehicle.ts";
import type { Seat } from "../sim/seats.ts";
import type { PackMesh, PackRig } from "../pack/pack.ts";
import type { CollisionWorld } from "../world/collide.ts";
import { castWorld, HIT_NONE, rayHit } from "../world/ray.ts";
import { blendPose, Pose } from "./clip.ts";
import { B_HAND_L, B_HAND_R, B_HEAD, B_NECK, B_SPINE, HUMAN, HUMAN_BONES, SOCKET_EYE } from "./human.ts";
import { createMountMotion, mountOrigin, mountPose, type MountMotionProfile } from "./mount.ts";
import { AnimState, humanPose, PITCH_STEPS, type HumanAnim } from "./pose.ts";
import { skateRig, type SkateBlend } from "./skate-rig.ts";
import { fitRiderControls, riderHands } from "./rider-controls.ts";
import { JACK_HAUL, JACK_WIND, jackSettleFrom, jackSettleShare, packSeatMove, reactAge, seatMoveOf } from "./reactions.ts";
import { jackHeadDrop, jackStyle, seatApproach, fitSeatMove, seatMovePhase, seatMovePlace, seatMovePose } from "./seat-move.ts";
import { fitSeatControls } from "./seat-controls.ts";
import { fitSeated, passengerRest, seatFit } from "./seat-fit.ts";
import { SEAT_DROP, SEAT_FLOATS } from "./seat.ts";
import { boneToModel, rayZones, Solved, solve, type Skeleton } from "./skeleton.ts";
import { wieldAs } from "./wield.ts";

/** Vehicle x/y/z are the world pelvis target, not the chassis origin. */
export interface OccupantSeat extends VehicleFrame {
  driver: boolean;
  steer: number;
  skateMove?: number;
  wheelAngle?: number;
  steering: number;
  role?: Seat["pose"];
  vehicle?: VehicleDefinition;
  definition?: Seat;
  aimYaw?: number;
}

const motion = createMountMotion(), state = new AnimState();
const rotation = new Float64Array(4), turn = new Float64Array(4), direction = new Float64Array(3), sunk = new Float64Array(3);
const seatedPose = new Pose(HUMAN_BONES);
const doorPose = new Pose(HUMAN_BONES), startingPose = new Pose(HUMAN_BONES), movingHips = new Float64Array(3), wheel = new Float64Array(6);
// The hips through the head are the first chain in HUMAN. Only that chain can move the pin under a roof.
const spine = { ...HUMAN, bones: B_HEAD + 1 }, doorSpine = new Pose(spine.bones);
const driverPins = new WeakMap<Seat, { rest: Float32Array; room: Seat["room"]; input: Pose; hips: Float32Array; fit: typeof seatFit }>();

function sameJoints(saved: Float32Array, posed: Float32Array): boolean {
  for (let i = 0; i < saved.length; i++) if (saved[i] !== posed[i]) return false;
  return true;
}

/** The last ordinary driver with the same torso in this seat already measured its hip drop. */
function driverPin(pose: Pose, solved: Solved, rest: Float32Array, seat: Seat): number {
  let last = driverPins.get(seat);
  if (last && last.rest === rest && last.room === seat.room && sameJoints(last.input.rot, pose.rot) && sameJoints(last.input.root, pose.root)) {
    solved.pos.set(last.hips);
    Object.assign(seatFit, last.fit);
    return seatFit.drop;
  }
  if (!last) {
    last = { rest, room: seat.room, input: new Pose(spine.bones), hips: new Float32Array(3), fit: { ...seatFit } };
    driverPins.set(seat, last);
  }
  last.rest = rest;
  last.room = seat.room;
  last.input.rot.set(pose.rot.subarray(0, spine.bones * 4));
  last.input.root.set(pose.root);
  solve(spine, pose, solved, rest);
  fitSeated(pose, solved, rest, null, seat, rest, true);
  last.hips.set(solved.pos.subarray(0, 3));
  Object.assign(last.fit, seatFit);
  return seatFit.drop;
}

export function createOccupantSeat(): OccupantSeat {
  return { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, driver: false, steer: 0, steering: 0 };
}

/** Bind a definition's pelvis target to this carrier pose, independent of whether its art is loaded. */
export function occupantSeat(def: VehicleDefinition, seat: Seat, carrier: VehicleFrame, aimYaw: number | undefined, out: OccupantSeat): void {
  vehiclePoint(carrier, seat.anchor, direction);
  out.x = direction[0]!; out.y = direction[1]! + (seat.pose === "skate" ? carrier.rideOffset ?? 0 : 0); out.z = direction[2]!;
  out.yaw = carrier.yaw; out.pitch = carrier.pitch; out.roll = carrier.roll;
  out.qx = carrier.qx; out.qy = carrier.qy; out.qz = carrier.qz; out.qw = carrier.qw;
  out.steering = carrier.steering ?? 0; out.groundPitch = carrier.groundPitch; out.groundRoll = carrier.groundRoll;
  out.steer = isAircraft(def) ? 0 : out.steering / def.spec.maxSteer;
  copySkateMotion(out, carrier);
  out.boardFrom = carrier.boardFrom; out.skateSpeed = carrier.skateSpeed;
  out.skateMove = carrier.skateMove; out.skateTrick = carrier.skateTrick; out.crouch = carrier.crouch; out.switched = carrier.switched; out.wheelAngle = carrier.wheelAngle;
  out.driver = seat.driver === true; out.role = seat.pose; out.definition = seat; out.aimYaw = aimYaw;
  out.vehicle = def;
}

/**
 * Poses a body seated in a vehicle: its seat's motion and look, solved on `rest` and `scale`, fitted inside its seat's
 * room, its hands on any controls. `perturb` moves the pose before it is solved, as a blow's spring does. Returns the
 * metres its hips sink below the seat's anchor, which seatOrigin takes. Server and client pose seated bodies only here.
 */
export function poseSeated(anim: HumanAnim, st: AnimState, tick: number, seat: OccupantSeat, rest: Float32Array, scale: Float32Array | null,
  pose: Pose, solved: Solved, profile: MountMotionProfile = motion, perturb?: (pose: Pose, solved: Solved) => void, standard: Float32Array = rest, pinOnly = false, skate?: SkateBlend, soles: Float64Array | null = null): number {
  const rig = pinOnly && scale === null && standard === rest ? spine : HUMAN;
  if (seat.role === "skate" && !profile.clips.skate) {
    skateRig(seat, tick, rest, scale, pose, solved, rig === spine, skate, soles, perturb, anim);
    if (skate && rig === HUMAN) skate.bind.solve(pose, solved, rest, scale);
    else solve(rig, pose, solved, rest, scale);
    seatFit.recline = seatFit.level = seatFit.drop = seatFit.head = seatFit.feet = seatFit.side = seatFit.ahead = 0;
    return 0;
  }
  if (!st.react || !seatMoveOf(st.react)) return cabinPose(anim, st, tick, seat, rest, scale, pose, solved, profile, perturb, standard, 0, rig);
  const from = jackSettleFrom(st.react);
  if (from < 0) return fitSeatPose(anim, st, tick, seat, rest, scale, pose, solved, profile, perturb, standard, st.react, rig);
  const share = jackSettleShare(st.react, tick);
  if (share === 1) return cabinPose(anim, st, tick, seat, rest, scale, pose, solved, profile, perturb, standard, 0, rig);
  const began = tick - reactAge(st.react, tick), haul = packSeatMove(JACK_HAUL, began - from, 22);
  const drop = fitSeatPose(anim, st, began, seat, rest, scale, pose, solved, profile, perturb, standard, haul, rig);
  if (share === 0) return drop;
  const side = seatFit.side, ahead = seatFit.ahead;
  const seatedDrop = cabinPose(anim, st, tick, seat, rest, scale, seatedPose, solved, profile, perturb, standard, 0, rig);
  blendPose(pose, pose, seatedPose, share, 0, rig.bones);
  solve(rig, pose, solved, rest, scale);
  seatFit.side = side + (seatFit.side - side) * share;
  seatFit.ahead = ahead + (seatFit.ahead - ahead) * share;
  return drop + (seatedDrop - drop) * share;
}

function cabinPose(anim: HumanAnim, st: AnimState, tick: number, seat: OccupantSeat, rest: Float32Array, scale: Float32Array | null,
  pose: Pose, solved: Solved, profile: MountMotionProfile, perturb: ((pose: Pose, solved: Solved) => void) | undefined, standard: Float32Array, word: number, rig: Skeleton): number {
  occupantPose(anim, st, tick, pose, seat, null, 0, seat.aimYaw ?? seat.yaw, seat.driver, undefined, profile, 0, word);
  perturb?.(pose, solved);
  if (rig === spine && seat.driver && seat.definition?.room && (!st.react || !seatMoveOf(st.react))) return driverPin(pose, solved, rest, seat.definition);
  if (seat.definition?.room && !seat.driver) rest = passengerRest(rest, standard);
  solve(rig, pose, solved, rest, scale);
  if (!seat.definition) return 0;
  const drop = fitSeated(pose, solved, rest, scale, seat.definition, standard, rig === spine);
  if (rig !== spine) fitSeatControls(pose, solved, rest, scale, seat.definition, seat.steering ?? 0, drop, seatFit.side, seatFit.ahead);
  return drop;
}

function fitSeatPose(anim: HumanAnim, st: AnimState, tick: number, seat: OccupantSeat, rest: Float32Array, scale: Float32Array | null,
  pose: Pose, solved: Solved, profile: MountMotionProfile, perturb: ((pose: Pose, solved: Solved) => void) | undefined, standard: Float32Array, word: number, rig: Skeleton): number {
  const move = seatMoveOf(word), def = seat.definition;
  const door = move && def && seat.vehicle && jackStyle(seat.vehicle, def) ? seat.vehicle.doors[def.door!] : undefined;
  const t = door ? seatMovePhase(word, tick, door.openTicks) : 0;
  const movingPose = rig === spine ? doorSpine : doorPose;
  const weight = door ? seatMovePose(def!, word, tick, t, movingPose) : 0;
  let drop = 0;
  if (weight < 1) {
    drop = cabinPose(anim, st, tick, seat, rest, scale, pose, solved, profile, perturb, standard, word, rig);
    if (!def) return 0;
    if (rig !== spine && move === JACK_HAUL && weight > 0) {
      for (const [at, wrist] of [[0, B_HAND_L], [3, B_HAND_R]] as const) {
        wheel[at] = def.anchor[0] + seatFit.side + solved.pos[wrist * 3]! - solved.pos[0]!;
        wheel[at + 1] = def.anchor[1] - drop + solved.pos[wrist * 3 + 1]! - solved.pos[1]!;
        wheel[at + 2] = def.anchor[2] + seatFit.ahead + solved.pos[wrist * 3 + 2]! - solved.pos[2]!;
      }
    }
  }
  if (weight > 0 && seat.vehicle && def) {
    seatMovePlace(seat.vehicle, def, word, tick, movingHips, seat);
    const approach = move === JACK_WIND ? seatApproach(word, tick) : 0;
    if (approach > 0) {
      humanPose(anim, st, tick - reactAge(word, tick), startingPose);
      vehicleRotation(seat, rotation);
      quatAxis(turn, 0, 0, 1, 0, seat.aimYaw ?? seat.yaw);
      quatMulConj(turn, 0, rotation, 0, turn, 0);
      quatMul(startingPose.rot, 0, turn, 0, startingPose.rot, 0);
      quatRotate(turn, 0, rest[0]! + startingPose.root[0]!, rest[1]! + startingPose.root[1]!, rest[2]! + startingPose.root[2]!, direction, 0);
      movingHips[0]! += direction[0]! * approach;
      movingHips[1]! += (direction[1]! - HUMAN.rest[1]!) * approach;
      movingHips[2]! += direction[2]! * approach;
      blendPose(movingPose, movingPose, startingPose, approach);
    }
    blendPose(pose, pose, movingPose, weight, 0, rig.bones);
    solve(rig, pose, solved, rest, scale);
    seatFit.side = seatFit.side * (1 - weight) + movingHips[0]! - def.anchor[0];
    seatFit.ahead = seatFit.ahead * (1 - weight) + movingHips[2]! - def.anchor[2];
    drop = drop * (1 - weight) - (movingHips[1]! - def.anchor[1]);
    drop = jackHeadDrop(seat.vehicle, def, move, t, solved, scale, drop, seatFit.side, seatFit.ahead);
    if (rig === spine) return drop;
    movingHips[0] = def.anchor[0] + seatFit.side;
    movingHips[1] = def.anchor[1] - drop;
    movingHips[2] = def.anchor[2] + seatFit.ahead;
    fitSeatMove(seat.vehicle, def, seat, word, tick, t, movingHips, wheel, pose, solved, rest, scale);
  }
  return drop;
}

/**
 * Writes to `out` the body origin that pins a seated pose's hips `drop` below its seat's anchor, and `aside` and `ahead`
 * off it along the body's side and forward axes (shared/anim/seat-fit.ts), the vehicle turned by `rotation`
 * (vehicleRotation). A skater stands on its rest pelvis, `rest`, so its board stays under it as it crouches.
 */
export function seatOrigin(solved: Solved, seat: OccupantSeat, drop: number, rotation: Float64Array, out: Float64Array | number[], rest: Float32Array, aside = 0, ahead = 0): void {
  quatRotate(rotation, 0, aside, -drop, ahead, sunk, 0);
  sunk[0]! += seat.x; sunk[1]! += seat.y; sunk[2]! += seat.z;
  mountOrigin(solved, sunk, rotation, out, seat.role === "skate" ? rest : undefined);
}

/** A pin needs only the torso and roof fit. Eyes, hit zones and falls use the whole solved body. */
export function seatBody(anim: HumanAnim, st: AnimState, tick: number, seat: OccupantSeat, rest: Float32Array, scale: Float32Array | null,
  pose: Pose, solved: Solved, rotation: Float64Array, origin: Float64Array | number[], profile: MountMotionProfile = motion, pinOnly = false): number {
  const drop = poseSeated(anim, st, tick, seat, rest, scale, pose, solved, profile, undefined, rest, pinOnly);
  vehicleRotation(seat, rotation);
  seatOrigin(solved, seat, drop, rotation, origin, rest, seat.definition ? seatFit.side : 0, seat.definition ? seatFit.ahead : 0);
  return drop;
}

/** Riders may clip a roof, but cannot begin a shot beyond it. Entity hulls are handled by the cast's self/seat rules. */
export function clipSeatEye(world: CollisionWorld, anchor: Float64Array, eye: Float64Array): void {
  const dx = eye[0]! - anchor[0]!, dy = eye[1]! - anchor[1]!, dz = eye[2]! - anchor[2]!, length = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (length < 1e-6 || castWorld(world, anchor[0]!, anchor[1]!, anchor[2]!, dx / length, dy / length, dz / length, length) === HIT_NONE) return;
  const share = Math.max(0, rayHit.t - .01) / length;
  eye[0] = anchor[0]! + dx * share; eye[1] = anchor[1]! + dy * share; eye[2] = anchor[2]! + dz * share;
}

/** Preserves weapon/action pose on open passenger seats; world gaze is turned into the whole seat frame first. */
export function occupantPose(anim: HumanAnim, st: AnimState, tick: number, out: Pose, vehicle: OccupantSeat | undefined,
  saddle: Float64Array | null, offset: number, yaw: number, driver: boolean, posture: "ride" | "tuck" = "ride", profile: MountMotionProfile = motion, headTurn = 0, word = st.react): void {
  const role = vehicle?.role ?? (vehicle ? vehicle.driver ? "drive" : "passenger" : posture);
  // Cabins and a personal watercraft's saddle hold the torso still; only the neck and head follow a look.
  const fixedTorso = role === "pilot" || role === "cabin" || role === "pwc" || role === "tuck", steers = vehicle?.driver ?? driver;
  const aim = vehicle ? vehicle.aimYaw : yaw, looks = !steers || role === "pilot" || !!vehicle?.definition?.controls;
  let localYaw = 0, localPitch = 0;
  if (looks && aim !== undefined) {
    const pitch = st.pitch / PITCH_STEPS * Math.PI / 2, cp = detCos(pitch);
    const x = detSin(aim) * cp, y = detSin(pitch), z = detCos(aim) * cp;
    if (vehicle) {
      vehicleRotation(vehicle, rotation);
      quatUnrotate(rotation, 0, x, y, z, direction, 0);
    } else if (saddle) {
      const f = saddle, a = offset;
      direction[0] = f[a]! * x + f[a + 3]! * y + f[a + 6]! * z;
      direction[1] = f[a + 1]! * x + f[a + 4]! * y + f[a + 7]! * z;
      direction[2] = f[a + 2]! * x + f[a + 5]! * y + f[a + 8]! * z;
    }
    localYaw = detAtan2(direction[0]!, direction[2]!);
    localPitch = detAtan2(direction[1]!, Math.sqrt(direction[0]! * direction[0]! + direction[2]! * direction[2]!));
  }
  const upper = !fixedTorso && !steers;
  if (upper) {
    state.unpack(st.pack(), st.packCue(), 0, word && seatMoveOf(word) ? word : 0);
    // A seated body does not walk: the carrier's speed would turn its hips in a gait and its sighted arms with them.
    state.speed = 0;
    state.seed = st.seed;
    wieldAs(state, st);
    if (looks && aim !== undefined) state.pitch = localPitch / (Math.PI / 2) * PITCH_STEPS;
    humanPose(anim, state, tick, out);
  }
  mountPose(profile, { role, tick: vehicle ? tick : 0, startTick: 0, durationTicks: 1,
    skateAir: vehicle?.skateAir, skatePop: vehicle?.skatePop, skateLanding: vehicle?.skateLanding, skateImpact: vehicle?.skateImpact, skateBalance: vehicle?.skateBalance,
    boardFrom: vehicle?.boardFrom, skateSpeed: vehicle?.skateSpeed, skateMove: vehicle?.skateMove, skateTrick: vehicle?.skateTrick, crouch: vehicle?.crouch, skatePhase: vehicle?.wheelAngle, switched: vehicle?.switched, steering: vehicle?.steer, upper: upper ? out : undefined }, out);
  if (saddle && headTurn) {
    quatAxis(turn, 0, 0, 1, 0, headTurn * .35); quatMul(out.rot, B_NECK * 4, turn, 0, out.rot, B_NECK * 4);
    quatAxis(turn, 0, 0, 1, 0, headTurn * .65); quatMul(out.rot, B_HEAD * 4, turn, 0, out.rot, B_HEAD * 4);
  }
  if (looks && aim !== undefined) {
    if (fixedTorso) {
      const tilt = Math.max(-.75, Math.min(.75, localPitch));
      quatAxis(turn, 0, 1, 0, 0, -tilt * .35); quatMul(out.rot, B_NECK * 4, turn, 0, out.rot, B_NECK * 4);
      quatAxis(turn, 0, 1, 0, 0, -tilt * .65); quatMul(out.rot, B_HEAD * 4, turn, 0, out.rot, B_HEAD * 4);
    }
    const joint = fixedTorso ? B_HEAD : B_SPINE, limit = fixedTorso ? .8 : 1.2;
    quatAxis(turn, 0, 0, 1, 0, Math.max(-limit, Math.min(limit, localYaw)));
    quatMul(out.rot, joint * 4, turn, 0, out.rot, joint * 4);
  }
}

/** A reusable posed body. Capsules retain HUMAN's radii; their centres follow the actual seated binding. */
export class OccupantBody {
  readonly pose = new Pose(HUMAN_BONES);
  readonly solved = new Solved(HUMAN_BONES);
  readonly frame = new Float64Array(SEAT_FLOATS);
  readonly anchor = new Float64Array(3);
  private readonly rotation = new Float64Array(4);
  private readonly point = new Float64Array(3);
  private readonly origin = new Float64Array(3);
  private readonly rests = new Map<string, Float32Array>();

  constructor(rigs: readonly PackRig[] = [], meshes: readonly PackMesh[] = []) {
    for (const rig of rigs) if (rig.rest.length === HUMAN_BONES * 3) this.rests.set(rig.id, Float32Array.from(rig.rest));
    // Authored parts may explicitly bind to a rig whose id differs from the body's conventional name.
    for (const mesh of meshes) {
      if (mesh.skeleton !== HUMAN.id || mesh.rig === undefined || !mesh.id.endsWith("/head")) continue;
      const rest = this.rests.get(rigs[mesh.rig]?.id ?? "");
      if (rest) this.rests.set(mesh.id.slice(0, -5).replace(/^[^:]*:/, ""), rest);
    }
  }

  rest(mesh: string): Float32Array {
    return this.rests.get(mesh.replace(/^[^:]*:/, "") + "_m") ?? HUMAN.rest;
  }

  vehicle(anim: HumanAnim, st: AnimState, tick: number, seat: OccupantSeat, rest: Float32Array): void {
    seatBody(anim, st, tick, seat, rest, null, this.pose, this.solved, this.rotation, this.origin);
    this.anchor[0] = seat.x; this.anchor[1] = seat.y; this.anchor[2] = seat.z;
    if (seatMoveOf(st.react)) {
      quatRotate(this.rotation, 0, this.solved.pos[0]!, this.solved.pos[1]!, this.solved.pos[2]!, this.anchor, 0);
      for (let i = 0; i < 3; i++) this.anchor[i]! += this.origin[i]!;
    }
    this.frame.set(this.origin);
    for (let col = 0; col < 3; col++) {
      quatRotate(this.rotation, 0, col === 0 ? 1 : 0, col === 1 ? 1 : 0, col === 2 ? 1 : 0, this.point, 0);
      for (let row = 0; row < 3; row++) this.frame[3 + row * 3 + col] = this.point[row]!;
    }
  }

  /** `targets` are riderTargets' saddle contacts, with `soles` and `grips` the rider's own corrections, or null. */
  saddle(anim: HumanAnim, st: AnimState, tick: number, frame: Float64Array, seat: Pick<Seat, "driver" | "rider">, yaw: number, rest: Float32Array,
    targets: Float64Array | null = null, soles: Float64Array | null = null, grips: Float64Array | null = null): void {
    this.frame.set(frame);
    occupantPose(anim, st, tick, this.pose, undefined, frame, 3, yaw, !!seat.driver, seat.rider?.posture);
    solve(HUMAN, this.pose, this.solved, rest);
    if (targets && targets[0]) fitRiderControls(this.pose, this.solved, rest, null, targets, riderHands(!!seat.driver, targets, st), undefined, soles, grips);
    for (let axis = 0; axis < 3; axis++) this.anchor[axis] = frame[axis]! + frame[4 + axis * 3]! * SEAT_DROP;
  }

  eye(out: Float64Array): void {
    boneToModel(this.solved, SOCKET_EYE.bone, SOCKET_EYE.x, SOCKET_EYE.y, SOCKET_EYE.z, this.point);
    for (let axis = 0; axis < 3; axis++) {
      const row = 3 + axis * 3;
      out[axis] = this.frame[axis]! + this.frame[row]! * this.point[0]! + this.frame[row + 1]! * this.point[1]! + this.frame[row + 2]! * this.point[2]!;
    }
  }

  ray(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number, padding = 0, normal?: Float64Array): number {
    const f = this.frame, x = ox - f[0]!, y = oy - f[1]!, z = oz - f[2]!;
    const zone = rayZones(HUMAN, this.solved, f[3]! * x + f[6]! * y + f[9]! * z, f[4]! * x + f[7]! * y + f[10]! * z, f[5]! * x + f[8]! * y + f[11]! * z,
      f[3]! * dx + f[6]! * dy + f[9]! * dz, f[4]! * dx + f[7]! * dy + f[10]! * dz, f[5]! * dx + f[8]! * dy + f[11]! * dz,
      maxT, padding, normal ? "capsules" : "skin", normal);
    if (normal && zone) {
      const nx = normal[0]!, ny = normal[1]!, nz = normal[2]!;
      for (let axis = 0; axis < 3; axis++) {
        const row = 3 + axis * 3;
        normal[axis] = f[row]! * nx + f[row + 1]! * ny + f[row + 2]! * nz;
      }
    }
    return zone;
  }
}
