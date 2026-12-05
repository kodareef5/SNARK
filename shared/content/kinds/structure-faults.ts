import { REGION_BASE } from "../../pack/palette.ts";
import { faceFault } from "../../video/face.ts";
import { validVehicleSurface } from "../../world/vehicle-surface.ts";
import { BREAK_FAMILIES, BREAK_FORMS, BREAK_VARIANTS } from "../breaks.ts";
import { drawnFaults, ID, type Checking } from "../kind.ts";
import { deviceFaults } from "./device-faults.ts";
import { MAX_STRUCTURE_HALF } from "./shapes.ts";
import { fuelFaults } from "./stations.ts";
import { MAX_MOVING_PARTS, MAX_MOVING_REACH, MAX_SALVAGE_RUNGS, type PartPlacement, type StructureDef } from "./structures.ts";

/** The types of screen a structure may carry: every type but the Vegas ball's. */
const SCREEN_PROPS: readonly string[] = ["billboard", "tv", "laptop"];

function motionFaults(d: StructureDef): string[] {
  const t = d.motion!, out: string[] = [];
  const at = (v: unknown, n: number, ok: (x: number) => boolean): boolean => Array.isArray(v) && v.length === n && v.every((x) => typeof x === "number" && ok(x));
  const placed = (p: PartPlacement | undefined): boolean => !!p && at(p.at, 3, (x) => Math.abs(x) <= MAX_MOVING_REACH) && (p.turn === undefined || (at(p.turn, 4, Number.isFinite) && Math.abs(Math.hypot(...p.turn) - 1) < 1e-4)) && (p.scale === undefined || at(p.scale, 3, (x) => x > 0 && x <= 16)) && (p.away === undefined || p.away === true);
  if (d.class !== "static" || d.opens !== undefined || d.slots !== undefined || d.locked !== undefined || d.material !== undefined) out.push(`${d.id}: a moving static is a public one that nothing harms, with no door, lock or slots`);
  if (!(t.seconds >= 0.5 && t.seconds <= 600)) out.push(`${d.id}: a motion takes 0.5 to 600 seconds`);
  if (!Array.isArray(t.say) || t.say.length !== 2 || t.say.some((w) => typeof w !== "string" || w.length < 1 || w.length > 40)) out.push(`${d.id}: a motion says what it does toward each state, in at most 40 characters`);
  if (!Array.isArray(t.parts) || t.parts.length < 1 || t.parts.length > MAX_MOVING_PARTS) out.push(`${d.id}: a motion moves 1 to ${MAX_MOVING_PARTS} parts`);
  else for (const p of t.parts) if (typeof p?.mesh !== "string" || !ID.test(p.mesh) || !placed(p.from) || !placed(p.to)) out.push(`${d.id}: a moving part is a mesh with two placements within ${MAX_MOVING_REACH} m, each turn a unit quaternion and each scale from 0 to 16`);
  return out;
}

export function checkStructure(d: StructureDef, cx: Checking): void {
  const { errors, positive } = cx;
  if (d.under !== undefined && !(Number.isInteger(d.under) && d.under > 0 && d.under < REGION_BASE)) errors.push(`${d.id}: under must be a fixed palette colour`);
  if (d.near !== undefined && d.near !== true) errors.push(`${d.id}: near is true or left out`);
  if (d.paint !== undefined && d.paint !== true) errors.push(`${d.id}: paint is true or left out`);
  if (d.ablaze !== undefined && d.ablaze !== true) errors.push(`${d.id}: ablaze is true or left out`);
  if (d.flames !== undefined && !(Array.isArray(d.flames) && d.flames.length >= 1 && d.flames.length <= 6 && d.flames.every((f) => Array.isArray(f) && f.length === 5 && f.every(Number.isFinite) && f[3] > 0 && f[3] <= 10 && f[4] > 0 && f[4] <= 5))) errors.push(`${d.id}: flames are one to six of a foot, a height to 10 m and a width to 5 m`);
  if (d.holds !== undefined && !(typeof d.holds.tag === "string" && /^[a-z][a-z0-9_/-]{0,31}$/.test(d.holds.tag) && d.holds.seconds >= 0 && d.holds.seconds <= 60 && Number.isInteger(d.holds.slots) && d.holds.slots >= 1 && d.holds.slots <= 60)) errors.push(`${d.id}: holds is a tag of small letters, 0 to 60 seconds and 1 to 60 slots`);
  if (d.coarse !== undefined && !(d.coarse >= 1 && d.coarse <= 16)) errors.push(`${d.id}: coarse is from 1 to 16`);
  if (d.colors !== undefined && !(Array.isArray(d.colors) && d.colors.length <= 5 && d.colors.every((c) => Number.isInteger(c) && c > 0 && c < REGION_BASE))) errors.push(`${d.id}: colors are up to five fixed palette colours`);
  if (d.motion !== undefined) errors.push(...motionFaults(d));
  if (d.sitEdge !== undefined && (!d.rest || !(d.sitEdge > 0 && d.sitEdge <= d.half[0]))) errors.push(`${d.id}: the seat must lie on its mattress`);
  if (d.rest && !d.rest.every((v, i) => Number.isFinite(v) && Math.abs(v) <= d.half[i]!)) errors.push(`${d.id}: the resting surface must lie inside the bed`);
  if (d.grindLine !== undefined && (!Array.isArray(d.grindLine) || d.grindLine.length === 1 || d.grindLine.length > 64 || !d.grindLine.every(p => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite)))) errors.push(`${d.id}: invalid grindLine`);
  if (d.vehicleSurface !== undefined && !validVehicleSurface(d.vehicleSurface)) errors.push(`${d.id}: invalid vehicleSurface grip/resistance`);
  if (d.screen !== undefined) {
    if (!SCREEN_PROPS.includes(d.screen.type)) errors.push(`${d.id}: a screen is a billboard, a tv or a laptop`);
    else if (!Array.isArray(d.screen.face) || d.screen.face.length !== 5) errors.push(`${d.id}: a screen's face is x0, x1, y0, y1 and z`);
    else if (faceFault(d.screen)) errors.push(`${d.id}: ${faceFault(d.screen)}`);
  }
  positive(d, "half[0]", d.half[0], MAX_STRUCTURE_HALF);
  positive(d, "half[1]", d.half[1], MAX_STRUCTURE_HALF);
  positive(d, "half[2]", d.half[2], MAX_STRUCTURE_HALF);
  positive(d, "hp", d.hp, 1e9);
  // A mesh of the pack may come with a shape, which it is walked and seen far off as, its origin the mesh's.
  if (d.mesh === "shape" && d.shape === undefined) errors.push(`${d.id}: a mesh of "shape" needs a shape`);
  if (d.mesh === "box" && d.shape !== undefined) errors.push(`${d.id}: a mesh of "box" is its half extents, and takes no shape`);
  if (d.mesh === "none" && (d.class !== "static" || d.shape === undefined)) errors.push(`${d.id}: only a static with a shape is drawn as nothing`);
  if (d.bent !== undefined && (d.bent !== true || d.class !== "static" || d.shape === undefined || ["box", "shape", "none"].includes(d.mesh))) errors.push(`${d.id}: only a static of a pack's mesh with a shape is drawn bent`);
  fuelFaults(d, cx);
  if (d.breaks !== undefined) {
    const b = d.breaks, form = BREAK_FORMS.indexOf(b.form);
    if (typeof b.set !== "string" || b.set === "" || form < 0 || !BREAK_FAMILIES.includes(b.family) || b.family === "none" || (b.halves !== 1 && b.halves !== 2) || typeof b.bears !== "boolean") errors.push(`${d.id}: breaks names a set, a form, a family that breaks, 1 or 2 halves and whether it bears`);
    else if (form === 0 ? b.variant !== undefined : !(Number.isInteger(b.variant) && b.variant! >= 0 && b.variant! < BREAK_VARIANTS)) errors.push(`${d.id}: a broken form says which of its ${BREAK_VARIANTS} variants it is, and a whole kind says none`);
    else if (b.glass !== undefined && !(form === 0 && b.glass > 0)) errors.push(`${d.id}: only a whole kind has panes, and their health is more than 0`);
  }
  const wreck = d.breaks?.family === "wreck" && d.breaks.form === "whole";
  if ((d.salvage !== undefined) !== wreck) errors.push(`${d.id}: a whole wreck says how it is salvaged, and nothing else does`);
  if (d.salvage !== undefined) {
    const v = d.salvage;
    if (!(v.work > 0) || !Array.isArray(v.rungs) || v.rungs.length < 1 || v.rungs.length > MAX_SALVAGE_RUNGS) errors.push(`${d.id}: salvage takes work, over 1 to ${MAX_SALVAGE_RUNGS} rungs`);
    else if (v.rungs.some((r) => !Array.isArray(r?.gives) || r.gives.some((y: { count?: number }) => !(Number.isInteger(y?.count) && y.count! > 0)))) errors.push(`${d.id}: a rung gives whole numbers of items, more than 0`);
  }
  if (d.keeps !== undefined) positive(d, "keeps", d.keeps, 1000);
  errors.push(...deviceFaults(d));
  drawnFaults(d, cx);
}
