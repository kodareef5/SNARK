// Sir. EE's projects (shared/autopilot/projects.ts) as the game's own blueprints: a layout's pieces as keys on the
// building lattice, the bytes a plan is set down from, and where on a standing frame each cell and each fitting is.

import { compile, type Laid } from "../../shared/autopilot/layout.ts";
import type { Fitting, Project } from "../../shared/autopilot/projects.ts";
import type { Registry } from "../../shared/content/registry.ts";
import { STRUCT_UNITS as U, YAW_UNITS } from "../../shared/coords.ts";
import { encodeBlueprint, makeBlueprint, type BlueprintPiece } from "../../shared/world/blueprint.ts";
import { FORM_LAYERS, SLOT_CLASSES } from "../../shared/world/lattice/forms.ts";
import { poseOf, type Frame } from "../../shared/world/lattice/frames.ts";
import { key0, key1 } from "../../shared/world/lattice/module.ts";
import { pieceBook, placePieces, type PieceBook, type Placed } from "../../shared/world/plan.ts";

const TIERS = { thatch: 0, wood: 1, stone: 2, metal: 3, tek: 4 } as const;
/** Half a wall's thickness and the air left behind a thing that stands against it, in metres. */
const WALL_HALF = 0.1, GAP = 0.04;
/** Half the side of a cell. */
const HALF_CELL = 1.5;

/** A project drawn for a registry: its blueprint, and the layout's cells it stands on. */
export interface Drawn {
  project: Project;
  tier: number;
  bytes: Uint8Array;
  placed: Placed;
  /** The layout's bounds, which its keys are counted from. */
  east: number;
  south: number;
  /** The cells of its ground floor. */
  ground: [number, number][];
}

/**
 * A layout's piece as a blueprint's: the layout counts cells east and south, the lattice half sides west and north from
 * the front right corner (as tools/grunt/templates.ts turns grunt's layouts into hammer templates).
 */
function keyed(book: PieceBook, tier: number, p: Laid, east: number, south: number): BlueprintPiece {
  const { form, cell, side, level } = p, shape = book.forms[form];
  if (!shape || !book.kindOf(form, tier)) throw new Error(`No ${form} of tier ${tier} to build`);
  const x = east - cell[0] + Number(side === "w" || form === "pillar");
  const z = south - cell[1] + Number(side === "n" || form === "pillar");
  const lvl = 4 * (level + Number(form === "ceiling"));
  const dir = side === "w" || side === "e" ? 3 : 0;
  // A piece that looks the same from both sides (a fence foundation) has one way to stand, and a key says no other.
  const turn = (p.up ? { n: 0, w: 1, s: 2, e: 3 }[p.up] : Number(side === "s" || side === "w")) % shape.turns;
  return { form, tier, k0: key0(SLOT_CLASSES.indexOf(shape.cls), 2 * x, 0, 0), k1: key1(2 * z, lvl, dir, FORM_LAYERS.indexOf(shape.layer), turn, 0) };
}

const drawings = new WeakMap<Registry, Map<string, Drawn>>();

/** A project as a blueprint of this registry's pieces. It is drawn once. */
export function draw(reg: Registry, project: Project): Drawn {
  let known = drawings.get(reg);
  if (!known) drawings.set(reg, known = new Map());
  const had = known.get(project.key);
  if (had) return had;
  const book = pieceBook(reg), tier = TIERS[project.tier], layout = compile(project.layout);
  if (layout.problems.length) throw new Error(`${project.key}: ${layout.problems.join(", ")}`);
  const [, , east, south] = layout.bounds;
  // A fitting's place is read off two cells side by side each way (fittingAt).
  if (project.fittings.length && (east < 1 || south < 1)) throw new Error(`${project.key}: a layout with fittings is two cells or more each way`);
  const laid = layout.pieces.filter(p => p.form !== "thing");
  const blueprint = makeBlueprint(project.title, "Sir. EE", "", laid.map(p => keyed(book, tier, p, east, south)));
  const encoded = encodeBlueprint(blueprint, book.forms), read = placePieces(book, blueprint, false, 0, [0, 0, 0, 0], 0);
  if (!encoded.ok) throw new Error(`${project.key}: ${JSON.stringify(encoded.fault)}`);
  if (!read.ok) throw new Error(`${project.key}: ${JSON.stringify(read.fault)}`);
  const ground = laid.filter(p => p.form === "foundation").map(p => p.cell);
  const drawn: Drawn = { project, tier, bytes: encoded.bytes, placed: read.placed, east, south, ground };
  known.set(project.key, drawn);
  return drawn;
}

/** The middle of a cell's ground floor in a frame the drawing stands in, in metres. */
export function cellAt(reg: Registry, frame: Frame, d: Drawn, cell: readonly [number, number]): { x: number; y: number; z: number } {
  const book = pieceBook(reg), p = keyed(book, d.tier, { form: "foundation", cell: [cell[0], cell[1]], level: 0 }, d.east, d.south);
  const pose = { x: 0, y: 0, z: 0, yaw: 0, tw: 0 };
  poseOf(frame, p.k0, p.k1, reg.forms, book.kindOf("foundation", d.tier), pose);
  return { x: pose.x / U, y: pose.y / U, z: pose.z / U };
}

/**
 * Where a fitting of `kind` stands in the frame: against its wall with its long side along it, moved along the wall as
 * it says, or in the middle of its cell. `yaw` is in the lattice's units.
 */
export function fittingAt(reg: Registry, frame: Frame, d: Drawn, f: Fitting, kind: number): { x: number; z: number; yaw: number } {
  const [i, j] = f.cell, c = cellAt(reg, frame, d, f.cell);
  // In the middle of its cell it needs no wall's way: a one-cell building (a generator bunker) has no pair to read.
  if (f.side === "c") return { x: c.x, z: c.z, yaw: frame.yaw };
  // A metre east and a metre south, as they lie in the world: read off two cells of the layout that are side by side.
  // The lattice's keys do not run past the layout's own corner, so the pair is taken inside it.
  const i0 = Math.min(i, d.east - 1), j0 = Math.min(j, d.south - 1);
  const west = cellAt(reg, frame, d, [i0, j]), east = cellAt(reg, frame, d, [i0 + 1, j]), north = cellAt(reg, frame, d, [i, j0]), south = cellAt(reg, frame, d, [i, j0 + 1]);
  const ex = (east.x - west.x) / (2 * HALF_CELL), ez = (east.z - west.z) / (2 * HALF_CELL), sx = (south.x - north.x) / (2 * HALF_CELL), sz = (south.z - north.z) / (2 * HALF_CELL);
  const out = HALF_CELL - WALL_HALF - GAP - reg.halfZ[kind]!, along = f.along ?? 0;
  // Toward its wall, and along it.
  const [nx, nz] = f.side === "n" ? [-sx, -sz] : f.side === "s" ? [sx, sz] : f.side === "e" ? [ex, ez] : [-ex, -ez];
  const [tx, tz] = f.side === "n" || f.side === "s" ? [ex, ez] : [sx, sz];
  // A thing's own +X lies along (cos yaw, -sin yaw) in the world (server/keep-clear.ts).
  const yaw = Math.round(Math.atan2(-tz, tx) / (2 * Math.PI) * YAW_UNITS) & (YAW_UNITS - 1);
  return { x: c.x + nx * out + tx * along, z: c.z + nz * out + tz * along, yaw };
}
