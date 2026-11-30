import { BONE_FLOATS } from "../../client/core/render/packet.ts";
import { HUMAN } from "../../shared/anim/human.ts";
import { BODY_REACH_Y } from "../../shared/anim/zones.ts";
import { boneToModel, type Solved } from "../../shared/anim/skeleton.ts";
import type { SourceLod } from "../pack/write.ts";

export function joint(solved: Solved, bone: number): Float32Array {
  return solved.pos.slice(bone * 3, bone * 3 + 3);
}

export function gap(a: ArrayLike<number>, b: ArrayLike<number>): number {
  return Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
}

export function floor(vertices: Float64Array): number {
  let lowest = Infinity;
  for (let i = 1; i < vertices.length; i += 3) lowest = Math.min(lowest, vertices[i]!);
  return lowest;
}

/** A level skinned by a frame's bones into `out`, three numbers a vertex. */
export function skin(lod: SourceLod, m: Float32Array, out: Float64Array): void {
  const n = lod.positions.length / 3;
  for (let v = 0; v < n; v++) {
    const x = lod.positions[v * 3]!, y = lod.positions[v * 3 + 1]!, z = lod.positions[v * 3 + 2]!;
    let ox = 0, oy = 0, oz = 0;
    const four = lod.joints && lod.weights ? 4 : 1;
    for (let k = 0; k < four; k++) {
      const w = four === 4 ? lod.weights![v * 4 + k]! : 1;
      if (w === 0) continue;
      const b = (four === 4 ? lod.joints![v * 4 + k]! : lod.bones![v]!) * BONE_FLOATS;
      ox += w * (m[b]! * x + m[b + 1]! * y + m[b + 2]! * z + m[b + 3]!);
      oy += w * (m[b + 4]! * x + m[b + 5]! * y + m[b + 6]! * z + m[b + 7]!);
      oz += w * (m[b + 8]! * x + m[b + 9]! * y + m[b + 10]! * z + m[b + 11]!);
    }
    out[v * 3] = ox;
    out[v * 3 + 1] = oy;
    out[v * 3 + 2] = oz;
  }
}


export function poseReach(solved: Solved): number {
  const at = new Float64Array(3);
  let reach = 0;
  for (let b = 0; b < HUMAN.zoneBones; b++) for (const end of [HUMAN.capA, HUMAN.capB]) {
    boneToModel(solved, b, end[b * 3]!, end[b * 3 + 1]!, end[b * 3 + 2]!, at);
    reach = Math.max(reach, Math.hypot(at[0]!, at[1]! - BODY_REACH_Y, at[2]!) + HUMAN.capR[b]!);
  }
  return reach;
}
