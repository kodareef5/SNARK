// A vehicle's gun as it is drawn this frame: the emitter of SOURCE_VEHICLE (emitters.ts). A round from a vehicle's gun
// names the vehicle's entity as its shooter, and the server fires it from the gun's muzzle on the vehicle as it stood
// (server/vehicle-weapons.ts, vehiclePoint). Here the same point is taken on the vehicle as it is drawn: the pilot's own
// where its prediction puts it, another's where the remote sample does, so the flash rides the nose and the streak leaves
// it however far the drawn jet is from where the server fired. Loaded with the strikes (shot-strikes-late.ts).

import { HELD_MUZZLE } from "../../shared/content/kinds/weapons.ts";
import type { Registry } from "../../shared/content/registry.ts";
import { quatRotate } from "../../shared/math/quat.ts";
import type { VehicleDefinition } from "../../shared/sim/vehicle.ts";
import { vehiclePoint, vehicleRotation, type VehicleFrame } from "../../shared/sim/vehicle-frame.ts";
import type { Emitter, ShotSource } from "./emitters.ts";
import type { AppFrame } from "./frame.ts";
import type { VehicleRenderPose } from "./render/characters.ts";
import { remoteVehiclePose } from "./vehicle-view.ts";
import { frameOf } from "./view/director.ts";

/** What the emitter reads of the frame: the session, the bodies sampled, and the driven vehicle as it is drawn. */
export type VehicleView = Pick<AppFrame, "session" | "remote" | "reg" | "car" | "vehiclePose" | "bx" | "by" | "bz" | "carYaw">;

/** Every round a vehicle's gun fires, by content index. */
export function vehicleRounds(reg: Registry): number[] {
  const rounds = new Set<number>();
  for (const v of reg.vehicle) {
    const ammo = v?.weapons?.cannon ? reg.index.get(v.weapons.cannon.ammo) : undefined;
    if (ammo !== undefined) rounds.add(ammo);
  }
  return [...rounds];
}

export class VehicleEmitter implements Emitter {
  private readonly view: VehicleView;
  private readonly frame: VehicleFrame = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 };
  private readonly pose: VehicleRenderPose = { pitch: 0, roll: 0, steering: 0, wheelAngle: 0 };
  private readonly turn = new Float64Array(4);
  /** Where in the sample the last vehicle asked for was, looked at first. */
  private last = 0;

  constructor(view: VehicleView) {
    this.view = view;
  }

  firedFrom(source: ShotSource, which: number, out: Float64Array | number[], axis?: Float64Array | number[]): boolean {
    if (which !== HELD_MUZZLE) return false;
    const def = this.drawn(source.id);
    const gun = def?.weapons?.cannon;
    if (!gun || this.view.reg.index.get(gun.ammo) !== source.ammo) return false;
    vehiclePoint(this.frame, gun.muzzle, out);
    if (axis) {
      vehicleRotation(this.frame, this.turn);
      quatRotate(this.turn, 0, 0, 0, 1, axis, 0);
    }
    return true;
  }

  /** Vehicle entity `id` as it is drawn now, into `frame`, and its definition; null when it is not drawn. */
  private drawn(id: number): VehicleDefinition | null {
    const v = this.view, s = v.session;
    if (id < 0) return null;
    if (id === s.driving && v.car && v.vehiclePose) {
      frameOf(this.frame, v.vehiclePose, v.bx, v.by, v.bz, v.carYaw);
      return v.car;
    }
    const r = v.remote;
    let i = this.last < r.count && r.id[this.last] === id ? this.last : -1;
    for (let k = 0; i < 0 && k < r.count; k++) if (r.id[k] === id) i = k;
    const def = i >= 0 ? v.reg.vehicle[r.kind[i]!] : null;
    if (!def) return null;
    this.last = i;
    frameOf(this.frame, remoteVehiclePose(r, i, this.pose), r.x[i]!, r.y[i]!, r.z[i]!, r.yaw[i]!);
    return def;
  }
}
