import { chunkAt, chunkCx, chunkCz, STRUCT_UNITS } from "../coords.ts";
import { HEAD_POST } from "../grayzer.ts";
import type { StructureStore } from "../world/structures.ts";
import { detCos, detSin } from "../math/scalar.ts";
import type { Pose } from "./clip.ts";
import type { Rig } from "./rigs.ts";

// A lowered tail seats inside the sloping bed. At full extension the vehicle
// deck is level and the outer tip stops just above the ground.
const TILT = [0, -4, -11, -7, 1, 5, 2, 6];
export function lockGrayzer(rig: Rig, pose: Pose, drive: number, crown: boolean): void {
  for (let i = 1; i < rig.bones; i++) {
    const name = rig.names[i]!, at = i*4;
    const neck = crown && (name.startsWith("neck_") || name === "skull");
    if (!neck && (!drive || (name !== "hull" && !name.startsWith("tail_")))) continue;
    const w = neck ? 1 : drive;
    const angle = name.startsWith("tail_") ? (TILT[Number(name.slice(5))] ?? 0) * Math.PI / 360 : 0;
    const q = pose.rot, sign = q[at+3]! < 0 ? -w : w;
    q[at] = (1-w)*q[at]! + sign*detSin(angle);
    q[at+1]! *= 1-w;
    q[at+2]! *= 1-w;
    q[at+3] = (1-w)*q[at+3]! + sign*detCos(angle);
    const h = Math.sqrt(q[at]!*q[at]! + q[at+1]!*q[at+1]! + q[at+2]!*q[at+2]! + q[at+3]!*q[at+3]!);
    for(let j=0;j<4;j++)q[at+j]! /= h;
    if(pose.joint)for(let j=0;j<3;j++)pose.joint[at+j]! *= 1-w;
  }
}

// The head post or the two rear supports can be the only rows left across a chunk boundary.
export function grayzerLock(store: StructureStore, x: number, z: number): number {
  const d = store.dims, reach = HEAD_POST + 2;
  const lo = chunkAt(d, x - reach, z - reach), hi = chunkAt(d, x + reach, z + reach);
  const left = chunkCx(d, lo), right = chunkCx(d, hi), end = chunkCz(d, hi);
  for (let j = chunkCz(d, lo); j <= end; j++) for (let i = left; i <= right; i++) {
    for (const f of store.frames.listed(j * d.chunksX + i)) {
      if (!f.mount) continue;
      const dx = x - f.ox / STRUCT_UNITS, dz = z - f.oz / STRUCT_UNITS;
      if (dx * dx + dz * dz <= 4) return f.mount & 3;
    }
  }
  return 0;
}
