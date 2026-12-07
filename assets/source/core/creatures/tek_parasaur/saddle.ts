import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parsePack } from "../../../../../shared/pack/pack.ts";
import type { Vec3 } from "../../../../../tools/art/spec.ts";
import { unpackMeshes, type SourceMesh } from "../../../../../tools/pack/write.ts";

/** Metres the scan's back stands above the Parasaur's under the seat. */
export const SEAT_LIFT = 0.04;

/** How far a point of the saddle or rider at this side offset moves out, past the scan's wider hip armour. */
export function spread(x: number): number {
  const share = Math.min(1, Math.max(0, (Math.abs(x) - 0.2) / 0.15));
  return Math.sign(x) * 0.07 * share;
}

const donor = parsePack(readFileSync(join(import.meta.dir, "../parasaur/parasaur.snpk")));
const rig = donor.header.rigs.find(r => r.id === "core:parasaur")!;

/** A joint of the Parasaur's bind, where its trunk sockets and saddle were made. */
export function nativeHead(bone: string): Vec3 {
  const k = rig.names!.indexOf(bone);
  if (k < 0) throw new Error(`The Parasaur has no joint ${bone}`);
  return [rig.rest[3 * k]!, rig.rest[3 * k + 1]!, rig.rest[3 * k + 2]!];
}

/** The Parasaur saddle at every level, raised onto the scan's back and widened below. Its trunk joints keep their turns, so it rides them. */
export function fitSaddle(names: readonly string[]): SourceMesh {
  if (JSON.stringify(names.slice(0, rig.names!.length)) !== JSON.stringify(rig.names)) throw new Error("The Tek Parasaur rig must keep the Parasaur's joints first");
  const worn = unpackMeshes(donor).find(m => m.id === "core:saddle_parasaur/worn")!;
  const lods = worn.lods.map(lod => {
    const positions = Float32Array.from(lod.positions);
    for (let i = 0; i < positions.length; i += 3) {
      positions[i] += spread(positions[i]!);
      positions[i + 1] += SEAT_LIFT;
    }
    return { ...lod, positions };
  });
  return { ...worn, lods, bounds: undefined };
}
