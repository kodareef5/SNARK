// The checks of a device's, a generator's, a turret's and a desk's chair's facets (structures.ts). The page's build leaves them out
// (tools/page-script.ts serverChecked): what a page compiles is the server's content, which they were run on.

import { ID } from "../kind.ts";
import { MAX_STRUCTURE_HALF } from "./shapes.ts";
import type { StructureDef } from "./structures.ts";

/** What is wrong with a structure's device, powers, mount and seat facets, if it has any. */
export function deviceFaults(d: StructureDef): string[] {
  const out: string[] = [];
  if (d.device !== undefined) out.push(...deviceFacet(d));
  if (d.powers !== undefined && !(d.powers.radius > 0 && d.powers.radius <= 1000 && d.lights !== undefined)) out.push(`${d.id}: powers is a station that lights, reaching more than 0 and at most 1000 m`);
  if (d.mount !== undefined) out.push(...mountFacet(d));
  if (d.seat !== undefined && !(Array.isArray(d.seat.at) && d.seat.at.length === 3 && d.seat.at.every((v, i) => Number.isFinite(v) && Math.abs(v) <= d.half[i]!) && d.seat.side > 0 && d.seat.side <= 1)) out.push(`${d.id}: a seat is a point inside the piece and half a chair's width, more than 0 and at most 1 m`);
  return out;
}

function deviceFacet(d: StructureDef): string[] {
  const v = d.device!, out: string[] = [];
  if (typeof v.use !== "string" || v.use.length < 1 || v.use.length > 24) out.push(`${d.id}: a device's use word is 1 to 24 characters`);
  if (v.clear !== undefined && !(v.clear.radius > 0 && v.clear.radius <= 32 && v.clear.height > 0 && v.clear.height <= 32)) out.push(`${d.id}: a device keeps clear a cylinder more than 0 and at most 32 m across and high`);
  if (v.clear?.floor !== undefined && !(Math.abs(v.clear.floor) <= MAX_STRUCTURE_HALF)) out.push(`${d.id}: a kept cylinder's floor is within ${MAX_STRUCTURE_HALF} m of its middle`);
  return out;
}

function mountFacet(d: StructureDef): string[] {
  const m = d.mount!, out: string[] = [];
  const near = (v: unknown): boolean => Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === "number" && Math.abs(x) <= MAX_STRUCTURE_HALF);
  if (typeof m.weapon !== "string" || typeof m.ammo !== "string") out.push(`${d.id}: a mount names its weapon and its ammunition`);
  if (!(Number.isInteger(m.period * 16) && m.period >= 1 && m.period <= 3600)) out.push(`${d.id}: a mount fires every 1 to 3600 ticks, in sixteenths`);
  if (!(Number.isInteger(m.rounds) && m.rounds >= 1 && m.rounds <= 1000)) out.push(`${d.id}: a mount spends 1 to 1000 items a shot`);
  if (!near(m.pivot) || !near(m.muzzle)) out.push(`${d.id}: a mount's pivot and muzzle are within ${MAX_STRUCTURE_HALF} m of its middle`);
  if (typeof m.head !== "string" || !ID.test(m.head)) out.push(`${d.id}: a mount's head is a mesh`);
  for (const mesh of [m.parked, m.light]) {
    if (mesh !== undefined && (typeof mesh !== "string" || !ID.test(mesh))) out.push(`${d.id}: a mount's parked head and light name meshes`);
  }
  if (m.parkMotion && (!m.parked || !(Math.abs(m.parkMotion.pitch) <= Math.PI && m.parkMotion.retract >= 0 && m.parkMotion.retract <= MAX_STRUCTURE_HALF))) {
    out.push(`${d.id}: a parking motion needs a parked head, a pitch within half a turn and a valid travel`);
  }
  if (!(m.turn > 0 && m.turn <= 100)) out.push(`${d.id}: a mount's head turns more than 0 and at most 100 radians a second`);
  if (typeof m.intercepts !== "boolean") out.push(`${d.id}: a mount says whether it shoots rockets down`);
  if (m.blast !== undefined && !(m.blast.radius > 0 && m.blast.radius <= 50 && m.blast.damage > 0)) out.push(`${d.id}: a mount's blast reaches more than 0 and at most 50 m, and harms`);
  return out;
}
