// Seat geometry at the sample's explicit presentation clock. No camera cache and no predicted carrier extrapolation.
import type { Registry } from "../../shared/content/registry.ts";
import { creatureAnims } from "../../shared/anim/creature.ts";
import { HumanAnim, AnimState, bodySeed, smooth } from "../../shared/anim/pose.ts";
import { OccupantBody, clipSeatEye, createOccupantSeat, occupantSeat } from "../../shared/anim/occupant.ts";
import { buildRigs } from "../../shared/anim/rigs.ts";
import { doorHandle, seatMovePhase } from "../../shared/anim/seat-move.ts";
import { JACK_HAUL, jackSettleFrom, jackSettleShare, seatMoveOf } from "../../shared/anim/reactions.ts";
import { saddleSeat, seatOn, SEAT_FLOATS } from "../../shared/anim/seat.ts";
import { wield } from "../../shared/anim/wield.ts";
import { zoneHit } from "../../shared/anim/skeleton.ts";
import { B_HAND_L, B_HAND_R, B_HEAD } from "../../shared/anim/human.ts";
import { quatRotate } from "../../shared/math/quat.ts";
import type { Pack } from "../../shared/pack/pack.ts";
import { seatIndexOf } from "../../shared/sim/seats.ts";
import { GEAR_COUNT, GEAR_HELD, GEAR_WORN } from "../../shared/sim/entities.ts";
import { rayVehicleCover, vehiclePoint, type VehicleFrame } from "../../shared/sim/vehicle-frame.ts";
import { vehicleDoor } from "../../shared/sim/vehicle-panels.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";
import type { RemoteSample } from "./session.ts";

/** The road driver's resting eye leaves the hands and rim in the lower part of the windscreen. */
export const WHEEL_DIP = .22;
const shift = new Float64Array(3);
export function wheelEye(frame: VehicleFrame, eye: Float64Array, share: number): void {
  vehiclePoint(frame, [0, -.035, -.14], shift);
  eye[0]! += share * (shift[0]! - frame.x);
  eye[1]! += share * (shift[1]! - frame.y);
  eye[2]! += share * (shift[2]! - frame.z);
}

export class SeatedAim {
  private readonly reg: Registry;
  private readonly human: HumanAnim;
  private readonly creatures;
  private readonly body: OccupantBody;
  private readonly seat = createOccupantSeat();
  private readonly frame = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, qx: 0, qy: 0, qz: 0, qw: 1, steering: 0, doors: 0, missingPanels: 0 };
  private readonly saddle = new Float64Array(SEAT_FLOATS);
  private readonly st = new AnimState();
  private readonly hostState = new AnimState();
  private readonly partnerEye = new Float64Array(3);
  private readonly pullHands = new Float64Array(6);

  constructor(reg: Registry, pack: Pack) {
    this.reg = reg;
    this.human = new HumanAnim(pack.clips);
    const rigs = buildRigs(pack.header.rigs, pack.clips);
    this.creatures = creatureAnims(reg, d => rigs.get(d.mesh));
    this.body = new OccupantBody(pack.header.rigs, pack.header.meshes);
  }

  private carrier(r: RemoteSample, i: number): void {
    const f = this.frame;
    f.x = r.x[i]!; f.y = r.y[i]!; f.z = r.z[i]!; f.yaw = r.yaw[i]!;
    f.doors = r.vehicleDoors[i]!; f.missingPanels = r.vehicleMissingPanels[i]!;
    f.pitch = r.vehiclePitch[i]!; f.roll = r.vehicleRoll[i]!; f.steering = r.steering[i]!;
    f.qx = r.vehicleQx[i]!; f.qy = r.vehicleQy[i]!; f.qz = r.vehicleQz[i]!; f.qw = r.vehicleQw[i]!;
  }

  /** The own pose is current prediction; its carrier is exactly the remote sample that the input reports seeing. */
  pose(r: RemoteSample, kind: number, parent: number, generation: number, slot: number, st: AnimState, yaw: number, poseTick: number): boolean {
    if (!parent || !slot) return false;
    let host = -1;
    for (let i = 0; i < r.count; i++) if (r.id[i] === parent - 1 && r.gen[i] === generation) { host = i; break; }
    if (host < 0) return false;
    const def = this.reg.defs[kind], rest = this.body.rest(def?.type === "species" ? def.mesh : "human");
    const vehicle = this.reg.vehicle[r.kind[host]!];
    if (vehicle) {
      const seat = vehicle.seats[seatIndexOf(slot)];
      if (!seat) return false;
      this.carrier(r, host);
      occupantSeat(vehicle, seat, this.frame, yaw, this.seat);
      this.body.vehicle(this.human, st, poseTick, this.seat, rest);
    } else {
      const seat = saddleSeat(this.reg, r.gear[host * GEAR_COUNT + GEAR_WORN]!, slot);
      if (!seat) return false;
      const ms = this.hostState; ms.unpack(r.anim[host]!, r.cue[host]!); ms.seed = bodySeed(r.id[host]!);
      seatOn(this.creatures[r.kind[host]!] ?? null, seat, ms, r.tick, r.x[host]!, r.y[host]!, r.z[host]!, r.yaw[host]!, this.saddle);
      this.body.saddle(this.human, st, poseTick, this.saddle, seat.driver === true, yaw, rest);
    }
    return true;
  }

  eye(world: CollisionWorld, out: Float64Array, clip = true): void {
    this.body.eye(out);
    if (clip) clipSeatEye(world, this.body.anchor, out);
  }

  /** The face's direction on the same posed body as the eye. */
  facing(out: Float64Array): void {
    quatRotate(this.body.solved.rot, B_HEAD * 4, 0, 0, 1, out, 0);
    const x = out[0]!, y = out[1]!, z = out[2]!, f = this.body.frame;
    const fx = f[3]! * x + f[4]! * y + f[5]! * z, fy = f[6]! * x + f[7]! * y + f[8]! * z, fz = f[9]! * x + f[10]! * y + f[11]! * z;
    out[0] = Math.atan2(fx, fz); out[1] = Math.atan2(fy, Math.hypot(fx, fz));
  }

  private remote(r: RemoteSample, i: number): boolean {
    const st = this.st; st.unpack(r.anim[i]!, r.cue[i]!, r.emote[i]!, r.react[i]!, r.stride[i]!); st.seed = bodySeed(r.id[i]!);
    wield(st, this.reg, r.gear[i * GEAR_COUNT + GEAR_HELD]!);
    return this.pose(r, r.kind[i]!, r.seat[i]!, r.seatGen[i]!, r.seatSlot[i]!, st, r.yaw[i]!, r.tick);
  }

  remoteEye(world: CollisionWorld, r: RemoteSample, i: number, out: Float64Array): boolean {
    if (!this.remote(r, i)) return false;
    this.eye(world, out); return true;
  }

  /** The collar of the other body at the door, as it appears in this frame. */
  partnerLook(r: RemoteSample, host: number, generation: number, slot: number, eye: Float64Array, look: Float64Array): boolean {
    for (let i = 0; i < r.count; i++) {
      if (r.seat[i] !== host + 1 || r.seatGen[i] !== generation || r.seatSlot[i] !== slot || !this.remote(r, i)) continue;
      const target = this.partnerEye;
      this.body.eye(target);
      const x = target[0]! - eye[0]!, z = target[2]! - eye[2]!;
      look[0] = Math.atan2(x, z);
      look[1] = Math.atan2(target[1]! - .12 - eye[1]!, Math.hypot(x, z));
      return true;
    }
    return false;
  }

  /** The thief looks across the shoulder, then follows the hands as they swing toward the rear. */
  pullLook(word: number, tick: number, eye: Float64Array, look: Float64Array, fovY: number): number {
    const def = this.seat.vehicle, seat = this.seat.definition;
    if (!def || seat?.door === undefined) return 0;
    const t = seatMovePhase(word, tick, def.doors[seat.door]!.openTicks);
    const returning = jackSettleFrom(word) >= 0 ? jackSettleShare(word, tick) : 0;
    const share = seatMoveOf(word) === JACK_HAUL ? smooth((12 - 21 * t) / 5) * (1 - returning) : smooth((t - .48) / .34);
    if (!share) return 0;
    const frame = this.body.frame, joints = this.body.solved.pos, side = Math.sign(seat.entry[0]);
    const turn = seatMoveOf(word) === JACK_HAUL ? smooth((21 * t - 1) / 4) : 0;
    const target = this.partnerEye, hands = this.pullHands;
    for (let axis = 0; axis < 3; axis++) {
      const row = 3 + axis * 3;
      eye[axis]! += share * ((.105 - .055 * turn) * side * frame[row]! + (.05 - .10 * turn) * frame[row + 1]! + (.11 - .10 * turn) * frame[row + 2]!);
      hands[axis] = hands[axis + 3] = frame[axis]! - eye[axis]!;
      for (let j = 0; j < 3; j++) {
        hands[axis]! += joints[B_HAND_L * 3 + j]! * frame[row + j]!;
        hands[axis + 3]! += joints[B_HAND_R * 3 + j]! * frame[row + j]!;
      }
      target[axis] = .5 * (hands[axis]! + hands[axis + 3]!) + (.24 - .07 * turn) * frame[row + 1]!;
    }
    look[0] = Math.atan2(target[0]!, target[2]!);
    look[1] = Math.atan2(target[1]!, Math.hypot(target[0]!, target[2]!));
    const sx = Math.sin(look[0]!), sz = Math.cos(look[0]!), below = Math.atan(.88 * Math.tan(fovY / 2));
    for (let i = 0; i < 6; i += 3) {
      const wrist = Math.atan2(hands[i + 1]!, sx * hands[i]! + sz * hands[i + 2]!);
      look[1] = Math.min(look[1]!, wrist + below);
    }
    return share;
  }

  /** The thief sights across the lever into the opening, with room to see the reaching hand. */
  latchLook(word: number, tick: number, eye: Float64Array, look: Float64Array): number {
    const def = this.seat.vehicle, seat = this.seat.definition;
    if (!def || seat?.door === undefined) return 0;
    const phase = seatMovePhase(word, tick, def.doors[seat.door]!.openTicks);
    const weight = Math.max(0, Math.min(1, phase / .12, (.45 - phase) / .13));
    if (!weight) return 0;
    const share = weight * weight * (3 - 2 * weight), target = this.partnerEye, frame = this.frame;
    const basis = this.body.frame, side = Math.sign(seat.entry[0]);
    for (let axis = 0; axis < 3; axis++) {
      const row = 3 + axis * 3;
      eye[axis]! += share * (.42 * side * basis[row]! + .06 * basis[row + 1]! + .31 * basis[row + 2]!);
    }
    doorHandle(def, seat, vehicleDoor(frame.doors, seat.door), target);
    vehiclePoint(frame, target, target);
    const hx = target[0]! - eye[0]!, hy = target[1]! - eye[1]!, hz = target[2]! - eye[2]!;
    const handle = .56 / (Math.hypot(hx, hy, hz) || 1);
    target.set(seat.anchor); target[1]! += .64;
    vehiclePoint(frame, target, target);
    const dx = target[0]! - eye[0]!, dy = target[1]! - eye[1]!, dz = target[2]! - eye[2]!;
    const driver = .44 / (Math.hypot(dx, dy, dz) || 1);
    const x = hx * handle + dx * driver, y = hy * handle + dy * driver, z = hz * handle + dz * driver;
    look[0] = Math.atan2(x, z); look[1] = Math.atan2(y, Math.hypot(x, z));
    return share;
  }

  /** null means an ordinary unseated target; Infinity means a posed seated/vehicle target was missed. */
  ray(r: RemoteSample, i: number, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number): number | null {
    const vehicle = this.reg.vehicle[r.kind[i]!];
    if (vehicle) {
      this.carrier(r, i);
      return rayVehicleCover(vehicle, this.frame.x, this.frame.y, this.frame.z, this.frame.yaw, ox, oy, oz, dx, dy, dz, this.frame);
    }
    if (!this.remote(r, i)) return null;
    return this.body.ray(ox, oy, oz, dx, dy, dz, maxT) ? zoneHit.t : Infinity;
  }
}
