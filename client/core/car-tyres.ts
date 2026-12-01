import { TICK_RATE } from "../../shared/coords.ts";
import { TAU } from "../../shared/math/scalar.ts";
import { POS_UNITS, type EntityView } from "../../shared/net/view.ts";
import type { Body } from "../../shared/sim/character.ts";
import type { RemoteSample } from "./session.ts";

/** Metres per second across the tread at the front or rear axle, whichever is slipping more. */
export function tyreSlip(vx: number, vz: number, yaw: number, turn: number, steer: number, wheelbase: number): number {
  const sn = Math.sin(yaw), cs = Math.cos(yaw), side = vx * cs - vz * sn, fore = vx * sn + vz * cs;
  const swing = turn * wheelbase / 2;
  return Math.max(Math.abs(side - swing), Math.abs((side + swing) * Math.cos(steer) - fore * Math.sin(steer)));
}

export function sampleTyres(out: RemoteSample, row: number, wheelbase: number, own: Body | null, a: EntityView | null, i: number, b: EntityView, j: number): void {
  if (!(own ? own.grounded : out.vehicleGrounded[row]) || (!own && !a)) return;
  const qx = own ? own.vehicleQx : out.vehicleQx[row]!, qz = own ? own.vehicleQz : out.vehicleQz[row]!;
  if (1 - 2 * (qx * qx + qz * qz) <= .6) return;
  let vx: number, vz: number, yaw: number, turn: number, steer: number;
  if (own) {
    vx = own.vx; vz = own.vz; yaw = own.yaw * TAU / 65536; turn = own.vehicleYawRate; steer = own.steering;
  } else {
    const rate = TICK_RATE / (b.tick - a!.tick);
    vx = (b.qx[j]! - a!.qx[i]!) * rate / POS_UNITS;
    vz = (b.qz[j]! - a!.qz[i]!) * rate / POS_UNITS;
    yaw = out.yaw[row]!; steer = out.steering[row]!;
    turn = (((b.yaw[j]! - a!.yaw[i]! + 1536) % 1024) - 512) * TAU / 1024 * rate;
  }
  const speed = Math.hypot(vx, vz);
  if (speed >= 140) return;
  out.tyreSpeed[row] = speed;
  out.tyreSlip[row] = tyreSlip(vx, vz, yaw, turn, steer, wheelbase);
}
