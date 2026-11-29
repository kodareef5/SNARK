// Seat geometry at the sample's explicit presentation clock. No camera cache and no predicted carrier extrapolation.
import type { Registry } from "../../shared/content/registry.ts";
import { creatureAnims } from "../../shared/anim/creature.ts";
import { HumanAnim, AnimState, bodySeed } from "../../shared/anim/pose.ts";
import { OccupantBody, clipSeatEye, createOccupantSeat, occupantSeat } from "../../shared/anim/occupant.ts";
import { buildRigs } from "../../shared/anim/rigs.ts";
import { saddleSeat, seatOn, SEAT_FLOATS } from "../../shared/anim/seat.ts";
import { wield } from "../../shared/anim/wield.ts";
import { zoneHit } from "../../shared/anim/skeleton.ts";
import { B_HEAD } from "../../shared/anim/human.ts";
import { quatRotate } from "../../shared/math/quat.ts";
import type { Pack } from "../../shared/pack/pack.ts";
import { seatIndexOf } from "../../shared/sim/seats.ts";
import { GEAR_COUNT, GEAR_HELD, GEAR_WORN } from "../../shared/sim/entities.ts";
import { rayVehicleCover } from "../../shared/sim/vehicle-frame.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";
import type { RemoteSample } from "./session.ts";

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
