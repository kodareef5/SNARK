// Where a held weapon's muzzle socket lies on its cooked mesh: the art packs' pieces over the code-made boxes, as the
// core pack draws them (tools/pack/build.ts withArt).

import { CORE_CONTENT } from "../../content/core.ts";
import { join } from "node:path";
import { parsePack } from "../../shared/pack/pack.ts";
import { SOURCE } from "../../tools/art/source.ts";
import { weaponMeshes } from "../../tools/pack/weapons.ts";
import { unpackMeshes, type SourceMesh } from "../../tools/pack/write.ts";

/** The weapon art's packs, read where they lie: finding every asset takes seconds. */
export const WEAPON_ART = ["items/weapons/firearms/firearms", "items/weapons/bows/bows", "items/later-weapons/later-weapons", "items/weapons/plasma/plasma", "items/weapons/launcher/launcher"];

/** Every held weapon's mesh by id, art over boxes, from the art assets `from`. Needs the art. */
export async function heldMeshes(from = WEAPON_ART): Promise<Map<string, SourceMesh>> {
  const out = new Map(weaponMeshes().map((m) => [m.id, m]));
  for (const at of from) for (const m of unpackMeshes(parsePack(await Bun.file(join(SOURCE, "core", `${at}.snpk`)).bytes()))) out.set(m.id, m);
  return out;
}

/** Each weapon with a muzzle: its id, its mesh's id, its hold and its socket. */
export const SOCKETS = CORE_CONTENT.flatMap((d) =>
  d.type === "item" && d.weapon?.muzzle ? [{ id: d.id, mesh: d.weapon.mesh!, hold: d.weapon.hold, muzzle: d.weapon.muzzle }] : []);

/** Metres a mesh reaches past its socket where something is ahead of its muzzle: the crossbow's stirrup. */
const BEYOND: Record<string, number> = { "core:crossbow": 0.11 };

/**
 * What is wrong with a socket on its mesh. A gun's lies on the front rim of its barrel along +Z: within 2.5 cm of its
 * front, and inside the slice of the mesh 6 mm either side of it. A bow's, which shoots along +X, lies at its rest,
 * within 4 cm of the mesh and between its string and its front.
 */
export function socketFaults(mesh: SourceMesh, muzzle: readonly number[], hold: string | undefined, id = mesh.id): string[] {
  const p = mesh.lods[0]!.positions, faults: string[] = [];
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) lo[k] = Math.min(lo[k]!, p[i + k]!), hi[k] = Math.max(hi[k]!, p[i + k]!);
  if (hold === "bow") {
    let near = Infinity;
    for (let i = 0; i < p.length; i += 3) near = Math.min(near, Math.hypot(p[i]! - muzzle[0]!, p[i + 1]! - muzzle[1]!, p[i + 2]! - muzzle[2]!));
    if (near > 0.04) faults.push(`${id}: its socket is ${near.toFixed(3)} m from its mesh`);
    if (!(muzzle[0]! > lo[0]! && muzzle[0]! <= hi[0]!)) faults.push(`${id}: its socket is not between its string and its front`);
    return faults;
  }
  // The barrel lies along +Z, longest that way.
  if (!(hi[2]! > 0 && hi[2]! - lo[2]! > Math.max(hi[0]! - lo[0]!, hi[1]! - lo[1]!))) faults.push(`${id}: its mesh is not longest along +Z`);
  const ahead = hi[2]! - muzzle[2]!;
  if (!(ahead > -0.006 && ahead < 0.025 + (BEYOND[id] ?? 0))) faults.push(`${id}: its front is ${ahead.toFixed(3)} m past its socket`);
  let left = Infinity, right = -Infinity, low = Infinity, high = -Infinity;
  for (let i = 0; i < p.length; i += 3) {
    if (Math.abs(p[i + 2]! - muzzle[2]!) > 0.006) continue;
    left = Math.min(left, p[i]!); right = Math.max(right, p[i]!);
    low = Math.min(low, p[i + 1]!); high = Math.max(high, p[i + 1]!);
  }
  if (!(muzzle[0]! > left && muzzle[0]! < right && muzzle[1]! > low && muzzle[1]! < high)) {
    faults.push(`${id}: its socket is outside its rim, x ${left.toFixed(3)}..${right.toFixed(3)}, y ${low.toFixed(3)}..${high.toFixed(3)}`);
  }
  return faults;
}
