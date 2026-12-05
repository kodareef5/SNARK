// Structures: anything built or standing in the world that is not alive. A wall is a row in a chunk's table, not an entity.

import { REGION_BASE } from "../../pack/palette.ts";
import { DAMAGE_TYPES } from "../../sim/damage.ts";
import type { VehicleSurface } from "../../sim/vehicle.ts";
import { validVehicleSurface } from "../../world/vehicle-surface.ts";
import { boxEdges } from "../../world/grind.ts";
import { hullTable, type HullDef } from "../../world/convex.ts";
import { formFaults, formHalf, makeFormTable, setForm } from "../../world/lattice/forms.ts";
import { BREAK_FAMILIES, BREAK_FORMS, BREAK_VARIANTS, type BreakFamily, type BreakForm } from "../breaks.ts";
import type { Def } from "../defs.ts";
import { ID, drawnFaults, f, f32, i8, list, mesh, row, u16, u8, type Fields, type Kind, type Named } from "../kind.ts";
import { materialsById } from "./materials.ts";
import { MAX_STRUCTURE_HALF, PIECE_ROLES, shapeHalf, shapesById, type ShapeDef } from "./shapes.ts";
import { STATION_FIELDS, fuelFaults, type StationFields } from "./stations.ts";
import { faceFault, type ScreenFace } from "../../video/face.ts";
import { deviceFaults } from "./device-faults.ts";

/** The types of screen a structure may carry: every type but the Vegas ball's. */
const SCREEN_PROPS: readonly string[] = ["billboard", "tv", "laptop"];

/** Parts a moving static may move, and the farthest one may stand from it in metres. */
export const MAX_MOVING_PARTS = 32;
export const MAX_MOVING_REACH = 128;

/**
 * Where a moving part stands from its static's origin, in the static's frame: offset in metres, then a turn as a unit
 * quaternion (x, y, z, w), then a scale along the part's own axes. A turn or a scale left out is none. A part `away` at
 * one end is put away there and not drawn while it rests there: a headsail rolled on its stay, which a roll stands for.
 */
export interface PartPlacement {
  readonly at: readonly [number, number, number];
  readonly turn?: readonly [number, number, number, number];
  readonly scale?: readonly [number, number, number];
  readonly away?: true;
}

/**
 * Using the static moves its parts from one placement to the other over `seconds`, and back if used again, from where they
 * stand: a door with a travel time. Each part is a mesh of the pack, drawn as one piece and walked by nothing. A new
 * world has each at `from`. `say` is what using it does toward each state, the second and then the first, which the
 * prompt shows.
 */
export interface MotionFacet {
  readonly seconds: number;
  readonly parts: readonly { readonly mesh: string; readonly from: PartPlacement; readonly to: PartPlacement }[];
  readonly say: readonly [string, string];
}

/**
 * How a city piece breaks. Every kind of one shape, whole in any finish or in any broken form, names one `set`. A kind
 * a map places is "whole"; each other form in each variant is a kind of its own, which a piece's row is swapped to.
 */
export interface BreaksFacet {
  readonly set: string;
  readonly form: BreakForm;
  /** Which of a broken form's cuts it is. A whole kind has none. */
  readonly variant?: number;
  readonly family: BreakFamily;
  /** Its halves along its length, each breached alone: 1 or 2. */
  readonly halves: number;
  /** Whether a piece in this form holds up what rests on it. */
  readonly bears: boolean;
  /** On a whole kind with panes: their health, the top slice of the piece's, which goes first. */
  readonly glass?: number;
}

/**
 * How a street's wreck is salvaged. A survivor's blows take it down its rungs, the first to the last, and each rung gives
 * its list by the share of it struck away. Its health is shared out evenly among its rungs.
 */
export interface SalvageFacet {
  /** The work one rung takes: a tool strikes its power a blow, and bare hands 1. */
  readonly work: number;
  readonly rungs: readonly { readonly gives: readonly { readonly item: string; readonly count: number }[] }[];
}

/** Rungs a wreck may have. */
export const MAX_SALVAGE_RUNGS = 4;

/** A structure a module binds behaviour to (server/api/device.ts). */
export interface DeviceFacet {
  /** The word the use prompt shows, such as "Teleport". */
  readonly use: string;
  /**
   * A cylinder over its middle, in metres, that nothing may be built into: a pad's. It stands on `floor`, metres over the
   * structure's origin, where bodies stand on it; on the structure's top where that is not given.
   */
  readonly clear?: { readonly radius: number; readonly height: number; readonly floor?: number };
}

/** A generator: while lit it powers its tribe's devices within `radius` metres. */
export interface PowersFacet {
  readonly radius: number;
}

/** A chair at a desk (server/rest.ts), in the piece's own frame: one sits facing -Z, toward the piece's middle. */
export interface SeatFacet {
  /** Where the hips of one sitting go. */
  readonly at: readonly [number, number, number];
  /** Half the chair's width: one stands up beside it. */
  readonly side: number;
}

/** A structure that acquires and fires (server/api/mounts.ts). Places are in its own frame, in metres. */
export interface MountFacet {
  /** The weapon item whose rounds it fires. */
  readonly weapon: string;
  /** The item its magazine is filled with. */
  readonly ammo: string;
  /** Ticks between shots, in sixteenths of a tick. */
  readonly period: number;
  /** Ammunition items one shot spends. */
  readonly rounds: number;
  /** Where its head turns about, and where its shots leave from. */
  readonly pivot: readonly [number, number, number];
  readonly muzzle: readonly [number, number, number];
  /** The mesh its turning head is drawn as. */
  readonly head: string;
  /** The head in its parked pose while the mount is switched off or lacks power. */
  readonly parked?: string;
  /** Pitch in radians and rearward travel in metres baked into the parked head. */
  readonly parkMotion?: { readonly pitch: number; readonly retract: number };
  /** The powered head's luminous surfaces, on the same two bones. */
  readonly light?: string;
  /** Radians a second its head turns at most. */
  readonly turn: number;
  /** It shoots down rockets and grenades. */
  readonly intercepts: boolean;
  /** A round that bursts where it lands. */
  readonly blast?: { readonly radius: number; readonly damage: number };
}

export interface StructureDef extends Named, StationFields {
  /** A static whose parts move between two placements when it is used. */
  readonly motion?: MotionFacet;
  /** Consecutive points along a skateable edge, in local metres. Empty: none, not even the edges of its low boxes. */
  readonly grindLine?: import("../../world/structures.ts").GrindLine;
  /** Grip/resistance of its supporting faces; shared vehicle prediction reads this independently of artwork. */
  readonly vehicleSurface?: VehicleSurface;
  readonly type: "structure";
  readonly class: "piece" | "container" | "station" | "bed" | "static" | "defence";
  readonly id: string;
  /**
   * "box" for one made from its half extents, "shape" for one made from its shape's boxes, or a mesh of the pack. A mesh of
   * the pack with a shape is drawn at the shape's origin and walked as its boxes, so its origin may be on the ground under it.
   * "none" for a static drawn as nothing: a landmark's collision, which its cells draw.
   */
  readonly mesh: string;
  readonly color: number;
  /** A fixed palette colour for its faces that look down, drawn as its form (shared/world/city.ts): a slab's darker soffit. */
  readonly under?: number;
  /** The material made from a recipe its faces wear in place of its colour's painted finish (content/texgen/materials.ts), which its colour dyes. */
  readonly made?: string;
  /** The existing building kit returned by an alternate state. */
  readonly kit?: string;
  /** The mesh tier of its joints and skirts when it differs from its damage material. */
  readonly trimTier?: string;
  /** Drawn near only: a street piece or a building's small kit, left out of the far city's lattice and mass levels. */
  readonly near?: true;
  /**
   * Drawn bent along the street by its instance's bend (shared/world/bends.ts): a static of a pack's mesh, walked as
   * nothing, which the collision pieces a map lays under it are walked as; its shape is the box of the piece as modelled.
   */
  readonly bent?: true;
  /**
   * Paint on the ground: each vertex of its mesh is drawn its own height over the ground under it, wherever the frame holds
   * the ground's samples (packet.ts DRAW_GROUND), and it casts no shadow. It follows the ground alone, not what stands on it.
   */
  readonly paint?: true;
  /**
   * Burning where it stands, for good: flames and smoke over it and a fire's crackle near it, as a wreck in a harbour
   * has (client/core/render/fires.ts). A look and a sound only: it harms nothing and nothing puts it out.
   */
  readonly ablaze?: true;
  /**
   * Where the fire of one that burns stands (client/core/render/fires.ts), as it is modelled: for each flame, its foot
   * across, over the bottom of its boxes and along, and its height and width, in metres. One left out burns over its
   * boxes, as a wreck's hull does.
   */
  readonly flames?: readonly (readonly [number, number, number, number, number])[];
  /**
   * A static that holds loot (planning/workstreams/loot.md): its tag, which the drop book's sources go by, the seconds
   * the use key is held to search it, and the stacks it holds. It only gives.
   */
  readonly holds?: { readonly tag: string; readonly seconds: number; readonly slots: number };
  /**
   * Its mesh's levels are chosen as if it stood this many times as far off (1 to 16; client/core/render/scene.ts): for
   * scenery of many alike that a heavy mesh draws, a marina's moored hulls, finest only close by.
   */
  readonly coarse?: number;
  /**
   * Fixed palette colours of its mesh's colour regions after the first, which `color` gives: up to five, as a moored hull
   * takes its vessel's stripe and upholstery. Without it those regions draw as the missing colour.
   */
  readonly colors?: readonly number[];
  /** Half extents in metres of the box that holds all of it, centred on the structure's position. Without a shape, this box is its collider. */
  readonly half: readonly [number, number, number];
  /** A shape id, if it is more than one box or not centred on its origin. `half` must equal the box that holds the shape. */
  readonly shape?: string;
  readonly hp: number;
  /** A material id. The material says what each type of damage does to it. Omitted, nothing harms it. */
  readonly material?: string;
  /** Stacks it holds. */
  readonly slots?: number;
  /** Using it turns it into this other structure in the same place. A door and its open form name each other. */
  readonly opens?: string;
  /** Only its tribe may use it until the tribe unlocks it. Omitted, anyone may. */
  readonly locked?: boolean;
  /** When it loses its support it drops whole onto the ground under it instead of breaking. */
  readonly falls?: boolean;
  /** Days it lasts unvisited, in place of its material's. */
  readonly decayDays?: number;
  /** A fire. Lighting it turns it into this other structure in the same place, and putting that one out turns it back. */
  readonly lights?: string;
  /** The burning one of such a pair. */
  readonly lit?: boolean;
  /** Its tribe may respawn at it. */
  readonly bed?: boolean;
  /** A bed's seconds, after a survivor rises at it, before anyone may again. */
  readonly wait?: number;
  /** A sleeping bag: only the survivor who set it down may rise at it, and it is gone once one has. */
  readonly once?: boolean;
  /** It is set only on a foundation or a ceiling, never on open ground. */
  readonly floor?: boolean;
  /** Its back rests against a load-bearing wall. */
  readonly hangs?: "wall";
  /** Where a survivor rises from a bed, from its middle and turned with it. On top of it unless given. */
  readonly rise?: readonly [number, number, number];
  /** The middle of the sleeping surface, in bed coordinates with the pillow toward +Z. */
  readonly rest?: readonly [number, number, number];
  /** Sideways distance from the mattress middle to the hip of a survivor sitting on its edge. */
  readonly sitEdge?: number;
  /** The climber's root above the first rung and the top of the ladder, in bed coordinates. */
  readonly restLadder?: { foot: readonly [number, number, number]; top: readonly [number, number, number]; spacing: number };
  /** A city piece that breaks, or one of its broken forms. */
  readonly breaks?: BreaksFacet;
  /** A wreck a map places: what salvaging it takes and gives. */
  readonly salvage?: SalvageFacet;
  /** A screen on it: the rectangle in its own frame a picture is drawn on, and how (shared/video/face.ts). */
  readonly screen?: ScreenFace;
  /** A chair at it, where a survivor sits to use it. */
  readonly seat?: SeatFacet;
  /** A device: a module's behaviour is bound to it. */
  readonly device?: DeviceFacet;
  /** A generator's reach. */
  readonly powers?: PowersFacet;
  /** A turret's weapon and head. */
  readonly mount?: MountFacet;
}

const FIELDS = {
  motion: f("facet", "a door's swing, with a travel time"),
  grindLine: f("list"),
  vehicleSurface: f("facet"),
  mesh: f("text"),
  color: f("number"),
  under: f("number", "the colour of its faces that look down"),
  kit: f("text", "the item returned for this alternate state of a built piece", { refs: { "": "item" } }),
  trimTier: f("text", "the mesh tier of its joints and skirts"),
  made: f("text", "the material made from a recipe its faces wear, which its colour dyes"),
  near: f("switch", "drawn near only, left out of the far city's lattice and mass"),
  paint: f("switch", "paint on the ground: each vertex drawn its own height over the ground under it, casting no shadow"),
  ablaze: f("switch", "burning where it stands, for good: flames, smoke and a crackle, and no harm"),
  flames: f("list", "where its fire stands while it burns: each flame's foot, height and width in metres"),
  holds: f("facet", "a loot crate's inventory: the tag its loot goes by, the seconds to search it and its slots"),
  bent: f("switch", "drawn bent along the street by its instance's bend, walked as nothing: a bent kerb"),
  coarse: f("number", "its mesh's levels chosen as if it stood this many times as far off, 1 to 16: scenery of many alike"),
  colors: f("list", "the colours of its mesh's regions after the first, as a moored hull its vessel's"),
  half: f("vec3"),
  shape: f("text", "its boxes and convex parts, and for a built piece its form", { refs: { "": "shape" } }),
  hp: f("number", "Health"),
  material: f("text", "StructureSettingsClass", { refs: { "": "material" } }),
  slots: f("number", "an inventory component"),
  opens: f("text", "", { refs: { "": "structure" } }),
  locked: f("switch"),
  falls: f("switch"),
  decayDays: f("number", "DecayDestructionPeriod"),
  lights: f("text", "", { refs: { "": "structure" } }),
  lit: f("switch"),
  bed: f("switch"),
  wait: f("number"),
  once: f("switch"),
  floor: f("switch"),
  hangs: f("text", "the surface that holds this fixture"),
  rise: f("vec3"),
  rest: f("vec3"),
  sitEdge: f("number"),
  restLadder: f("facet"),
  breaks: f("facet"),
  salvage: f("facet", "", { refs: { "rungs[].gives[].item": "item" } }),
  screen: f("facet", "a screen: the rectangle a picture is drawn on, a billboard's, a TV's or a laptop's"),
  seat: f("facet", "a chair at it: where the hips of one sitting go, and half the chair's width"),
  device: f("facet", "a device: the word its use prompt shows, and the cylinder kept clear over a pad"),
  powers: f("facet", "a Tek Generator's range"),
  mount: f("facet", "a turret's weapon, ammunition, rate, head and reach", { refs: { weapon: "item/weapon", ammo: "item" } }),
  ...STATION_FIELDS,
} satisfies Fields<StructureDef>;

const BUILT = ["mesh", "color", "half", "hp"] as const;
const STRUCTURE_SLOTS = { mesh: mesh("must", "{mesh}", "{id}", "shape"), destroyed: mesh("may", "{id}/destroyed", "none"), preview: mesh("may", "{id}/preview", "#mesh") };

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

const columns = (n: number) => ({
  /** Per structure: the multiplier on each DMG_ type, from its material. Null for everything else, and for a structure nothing harms. */
  structTakes: list<Float32Array>(n),
  /** Per structure: its material's index, 0 for none. The material's own columns are read by it. */
  structMaterial: u16(n),
  /** Per structure with a shape: an index into PIECE_ROLES. -1 for everything else. */
  role: i8(n, -1),
  /** Per structure: 1 if it is a wall with a doorway. */
  doorway: u8(n),
  /** Per structure whose shape has a form: the slot it fills and its dimensions (shared/world/lattice/forms.ts). */
  forms: makeFormTable(n),
  /** Per structure: the stability of one that stands by itself, its material's or 4 (shared/world/support.ts). */
  stabilityCap: u8(n, 4),
  /** Per structure: the item that places it (0 if none), its full health, and the days it lasts unvisited (0 means for ever). */
  pieceItem: u16(n),
  maxHp: f32(n),
  decayDays: f32(n),
  /** Per structure: the stacks it holds, the structure it becomes when used (0 for none), whether it starts locked, and whether it drops whole. */
  structSlots: u16(n),
  opens: u16(n),
  /** Per static: what using it moves, and over how long (StructureDef.motion), or null. */
  motion: list<MotionFacet>(n),
  lockedAtFirst: u8(n),
  fallsWhole: u8(n),
  hangs: u8(n),
  /** Per structure: the structure it becomes when lit or put out (0 if it is no fire), whether it is the burning one, and whether it is a bed. */
  lights: u16(n),
  burning: u8(n),
  /** Per static: 1 where it burns where it stands (StructureDef.ablaze). */
  ablaze: u8(n),
  /** Per structure that says where its fire stands (StructureDef.flames): five numbers a flame, or null. */
  flames: list<Float32Array>(n),
  /** Per static that holds loot: its tag, and the seconds the use key is held to search it. Null and 0 for the rest. */
  holds: list<string>(n),
  holdSeconds: f32(n),
  isBed: u8(n),
  /** Per structure: its screen's face (StructureDef.screen), or null for one with none. */
  screenFace: list<ScreenFace>(n),
  /** Per structure that is a device (StructureDef.device), its facet, or null. */
  device: list<DeviceFacet>(n),
  /** Per structure with a chair (StructureDef.seat), its facet, or null. */
  seat: list<SeatFacet>(n),
  /**
   * Per structure that breaks (StructureDef.breaks): its break set's number, 0 for one that never breaks; its family
   * (BREAK_FAMILIES), halves, form (BREAK_FORMS) and variant; whether it bears in that form; and its panes' health.
   */
  breakSet: u16(n),
  breakFamily: u8(n),
  breakHalves: u8(n),
  breakForm: u8(n),
  breakVariant: u8(n),
  breakBears: u8(n),
  glassHp: f32(n),
  /** Per structure that breaks: its break set's name, which is the shape it is a form of. Null for everything else. */
  breakShape: list<string>(n),
  /**
   * Per structure that breaks: its set's kinds by form and variant, the kind at form * BREAK_VARIANTS + variant, 0 for
   * none. Every kind of a set holds the one table. Read it with `formKind`.
   */
  formKinds: list<Uint16Array>(n),
  /** The work each rung takes, or zero for anything but a wreck. */
  salvageWork: f32(n),
  /** Each item has its count in this rung and its total in all earlier rungs. */
  salvageYield: list<readonly (readonly { readonly item: number; readonly count: number; readonly before: number }[])[]>(n),
});

/** The break set each name is, numbered from 1 in the order of the names. */
const breakSets = (input: readonly Def[]): Map<string, number> => {
  const names = new Set(input.flatMap((d) => (d.type === "structure" && d.breaks ? [d.breaks.set] : [])));
  return new Map([...names].sort().map((name, at) => [name, at + 1]));
};

/** The box that holds each shape asked of it so far, by the shape's id. */
const heldBoxes = (): Map<string, [number, number, number] | null> => new Map();

/** The box about its origin that holds each sound form asked of it so far, by the shape's id. */
const heldForms = (): Map<string, [number, number, number] | null> => new Map();

/** The convex parts of the structure at `k`. A bent piece has none: it is walked as the pieces laid under it. */
const hullsOf = (defs: readonly (Def | null)[], shapes: ReadonlyMap<string, ShapeDef>) => (k: number): readonly HullDef[] => {
  const d = defs[k];
  return d?.type === "structure" && d.shape !== undefined && !d.bent ? (shapes.get(d.shape)!.hulls ?? []) : [];
};

export const structures: Kind<StructureDef, ReturnType<typeof columns>> = {
  type: "structure",
  fields: FIELDS,
  rows: [
    row("structure", "structure", FIELDS, { abstract: true, ark: "APrimalStructure", shelf: "structures", doc: "Anything built or standing in the world that is not alive." }),
    row("structure/piece", "structure", FIELDS, { parent: "structure", ark: "a structure with snap points", shelf: "structures/pieces", must: [...BUILT, "shape", "material"], may: ["opens", "locked", "decayDays", "falls", "grindLine", "vehicleSurface", "made", "trimTier", "kit"], slots: STRUCTURE_SLOTS, doc: "A foundation, wall, ceiling, pillar, door or stair: it joins others and holds them up. A tier with no pictures names the material made from a recipe that its faces in its own colour wear." }),
    row("structure/container", "structure", FIELDS, { parent: "structure", ark: "an item container", shelf: "structures/containers", must: [...BUILT, "slots"], may: ["shape", "material", "decayDays", "locked", "falls", "hangs", "keeps", "device"], slots: STRUCTURE_SLOTS, doc: "Holds stacks: a box, a vault." }),
    row("structure/station", "structure", FIELDS, { parent: "structure/container", ark: "a crafting inventory with its engrams and speed", status: "partial", waits: "stations", shelf: "structures/stations", must: BUILT, may: ["shape", "material", "decayDays", "locked", "falls", "hangs", "slots", "lights", "lit", "burns", "cooks", "keeps", "charges", "powered", "dry", "screen", "seat", "flames", "device", "powers", "made", "makesAs"], slots: STRUCTURE_SLOTS, doc: "Things are made or changed at it. An item whose craft names it in `at` is made from what lies in it, for whoever queued it, and lands in it; a lit station and the same station out are one station to that. One that `lights` burns fuel while lit: every item's own `fuel`, or only what it names in `burns`, at its own times. A `powered` one (the fabricator) makes things only while it burns: it takes no job while out, and a unit under way when its fuel runs out waits with its ticks left until it is lit again. A fire makes its `fired` recipes by itself while it burns, and cooks what has `cooks` unless `cooks` is false. One that names others in `makesAs` makes their recipes too, as the Tek Replicator does; a fire is never named there. How fast it makes things waits: every station makes at the recipe's seconds." }),
    row("structure/bed", "structure", FIELDS, { parent: "structure", ark: "a bed", shelf: "structures/beds", must: [...BUILT, "bed"], may: ["shape", "material", "decayDays", "falls", "wait", "once", "floor", "rise", "rest", "sitEdge", "restLadder"], slots: STRUCTURE_SLOTS, doc: "Its tribe may come back to life at it, after its wait, and travel to it from another; a sleeping bag once, and only for whoever set it down." }),
    row("structure/static", "structure", FIELDS, { parent: "structure", ark: "level geometry, ours", shelf: "structures/static", must: BUILT, may: ["material", "shape", "grindLine", "vehicleSurface", "opens", "motion", "under", "made", "near", "paint", "ablaze", "flames", "holds", "coarse", "colors", "bent", "breaks", "salvage", "screen"], slots: { mesh: mesh("must", "{mesh}", "{id}", "box", "shape") }, doc: "Part of a map: set there with the world and joined to nothing. A city piece that breaks names its break set, which its broken forms, each a kind of its own, name too. A wreck says what salvaging it takes and gives, a rung at a time. A ruin's piece may say the darker colour its faces looking down are drawn in, and a material made from a recipe its faces wear in place of its colour's painted finish, and a street piece or a building's small kit that it is drawn near only, and road paint that it is drawn on the ground, and scenery of many alike that its mesh's levels are chosen coarser and the colours of its mesh's other regions. With a shape it may be sloped, or drawn as a mesh of the pack, a wreck's, at the shape's origin, or as nothing where a landmark's cells draw it, or bent along the street by its instance's bend and walked as nothing (a bent kerb). A pair that opens each other is a public door. One with a motion moves its parts between two placements when used, as sails are set and struck." }),
    row("structure/defence", "structure", FIELDS, { parent: "structure", ark: "turrets and spikes", shelf: "structures/defences", must: BUILT, may: ["shape", "material", "decayDays", "falls", "slots", "device", "mount"], slots: STRUCTURE_SLOTS, doc: "Harms what comes near it. One with a mount turns its head on what comes in reach and fires from its magazine." }),
  ],
  check(d, cx) {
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
  },
  survey({ input, errors }) {
    // One kind to a set's form and variant, and one family and one count of halves to a set.
    const taken = new Set<string>(), said = new Map<string, string>();
    for (const d of input) {
      if (d.type !== "structure" || !d.breaks) continue;
      const b = d.breaks, row = `${b.family} ${b.halves}`;
      if ((said.get(b.set) ?? row) !== row) errors.push(`${d.id}: break set ${b.set} is given two families or counts of halves`);
      said.set(b.set, row);
      if (b.form === "whole") continue;
      const key = `${b.set} ${b.form} ${b.variant}`;
      if (taken.has(key)) errors.push(`${d.id}: break set ${b.set} has ${b.form} variant ${b.variant} twice`);
      taken.add(key);
    }
  },
  among(d, { errors, once }) {
    if (d.hangs !== undefined && (d.hangs !== "wall" || d.falls || d.floor || !d.shape || once(shapesById).get(d.shape)?.role !== "thing")) errors.push(`${d.id}: a wall fixture needs a thing shape and cannot fall or rest on a floor`);
    if (d.shape === undefined) return;
    // Many kinds share a shape, as a ruin's finishes do: the box that holds one is worked out once.
    const held = once(heldBoxes);
    if (!held.has(d.shape)) { const shape = once(shapesById).get(d.shape); held.set(d.shape, shape ? shapeHalf(shape.boxes, shape.hulls, shape.look) : null); }
    const holds = held.get(d.shape)!;
    if (holds && holds.some((v, a) => Math.abs(v - d.half[a]!) > 1e-6)) errors.push(`${d.id}: half must be [${holds.join(", ")}], the box that holds ${d.shape}`);
    // A form says the same box from its outline and thickness. What is drawn of a shape may reach past it.
    const forms = once(heldForms);
    if (!forms.has(d.shape)) { const shape = once(shapesById).get(d.shape); forms.set(d.shape, shape?.form && formFaults(shape.form).length === 0 ? formHalf(shape.form) : null); }
    const formed = forms.get(d.shape)!;
    if (formed && formed.some((v, a) => v - d.half[a]! > 1e-6 || (!once(shapesById).get(d.shape!)!.look && d.half[a]! - v > 1e-6))) errors.push(`${d.id}: half must be [${formed.join(", ")}], the box that holds the form of ${d.shape}`);
  },
  columns,
  fill(d, i, reg, { boxes, once }) {
    reg.halfX[i] = d.half[0];
    reg.halfY[i] = d.half[1];
    reg.halfZ[i] = d.half[2];
    // Collision parts are the shape's boxes, or else the one box.
    const shape = d.shape !== undefined ? once(shapesById).get(d.shape)! : null;
    // A bent piece is walked as the pieces laid under it, and has none of its own.
    if (d.bent) {
      // Nothing.
    } else if (shape) {
      // A map's static is joined to nothing, so it is no building piece whatever its shape's role: nothing snaps to it,
      // and it is never judged for support, as a static of one box is not.
      if (d.class !== "static") reg.role[i] = PIECE_ROLES.indexOf(shape.role);
      if (shape.doorway) reg.doorway[i] = 1;
      if (d.class !== "static" && shape.form) setForm(reg.forms, i, shape.form);
      for (const b of shape.boxes) boxes.push(b.at[0], b.at[1], b.at[2], b.half[0], b.half[1], b.half[2]);
    } else boxes.push(0, 0, 0, d.half[0], d.half[1], d.half[2]);
    reg.parts.grindLine[i] = d.grindLine ? (d.grindLine.length ? [d.grindLine] : undefined) :
      d.bent ? undefined : boxEdges(shape ? shape.boxes.map((b) => [b.at[0], b.at[1], b.at[2], b.half[0], b.half[1], b.half[2]]) : [[0, 0, 0, d.half[0], d.half[1], d.half[2]]]);
    if (d.vehicleSurface) reg.parts.vehicleSurface[i] = Object.freeze({ ...d.vehicleSurface });
    reg.maxHp[i] = d.hp;
    reg.structSlots[i] = d.slots ?? 0;
    if (d.locked) reg.lockedAtFirst[i] = 1;
    if (d.falls) reg.fallsWhole[i] = 1;
    if (d.hangs) reg.hangs[i] = 1;
    if (d.lit) reg.burning[i] = 1;
    if (d.ablaze) reg.ablaze[i] = 1;
    if (d.flames) reg.flames[i] = Float32Array.from(d.flames.flat());
    if (d.holds) {
      reg.holds[i] = d.holds.tag;
      reg.holdSeconds[i] = d.holds.seconds;
      reg.structSlots[i] = d.holds.slots;
      reg.takeOnly[i] = 1;
    }
    if (d.bed) reg.isBed[i] = 1;
    reg.screenFace[i] = d.screen ?? null;
    reg.device[i] = d.device ?? null;
    reg.seat[i] = d.seat ?? null;
    if (d.motion) reg.motion[i] = d.motion;
    const m = d.material !== undefined ? once(materialsById).get(d.material)! : null;
    if (m) reg.structTakes[i] = Float32Array.from(DAMAGE_TYPES, (t) => m.takes[t] ?? 0);
    reg.decayDays[i] = d.decayDays ?? m?.decayDays ?? 0;
    if (m?.stability !== undefined) reg.stabilityCap[i] = m.stability;
    if (d.breaks) {
      reg.breakSet[i] = once(breakSets).get(d.breaks.set)!;
      reg.breakShape[i] = d.breaks.set;
      reg.breakFamily[i] = BREAK_FAMILIES.indexOf(d.breaks.family);
      reg.breakHalves[i] = d.breaks.halves;
      reg.breakForm[i] = BREAK_FORMS.indexOf(d.breaks.form);
      reg.breakVariant[i] = d.breaks.variant ?? 0;
      reg.breakBears[i] = d.breaks.bears ? 1 : 0;
      reg.glassHp[i] = d.breaks.glass ?? 0;
    }
    if (d.salvage) reg.salvageWork[i] = d.salvage.work;
  },
  link(d, i, reg) {
    if (d.kit) reg.pieceItem[i] = reg.index.get(d.kit)!;
    if (d.salvage) {
      const totals = new Map<number, number>();
      reg.salvageYield[i] = d.salvage.rungs.map((rung) => {
        const counts = new Map<number, number>();
        for (const y of rung.gives) {
          const item = reg.index.get(y.item)!;
          counts.set(item, (counts.get(item) ?? 0) + y.count);
        }
        return [...counts].map(([item, count]) => {
          const before = totals.get(item) ?? 0;
          totals.set(item, before + count);
          return { item, count, before };
        });
      });
    }
    if (d.material !== undefined) reg.structMaterial[i] = reg.index.get(d.material)!;
    if (d.opens !== undefined) reg.opens[i] = reg.index.get(d.opens)!;
    if (d.lights !== undefined) reg.lights[i] = reg.index.get(d.lights)!;
  },
  finish(reg, { once }) {
    const n = reg.defs.length;
    const tables = Array.from({ length: once(breakSets).size + 1 }, () => new Uint16Array(BREAK_FORMS.length * BREAK_VARIANTS));
    for (let i = 1; i < n; i++) {
      if (reg.breakSet[i] === 0) continue;
      const table = (reg.formKinds[i] = tables[reg.breakSet[i]!]!);
      if (reg.breakForm[i] !== 0) table[reg.breakForm[i]! * BREAK_VARIANTS + reg.breakVariant[i]!] = i;
    }
    // A form cut once serves every place: its first variant stands in for those it lacks.
    for (const table of tables) {
      for (let at = 0; at < table.length; at++) if (table[at] === 0) table[at] = table[at - (at % BREAK_VARIANTS)]!;
    }
    // Convex parts, only if some shape has them, so content without them is compiled as it always was.
    const hulls = hullsOf(reg.defs, once(shapesById));
    if (reg.defs.some((_, k) => hulls(k).length > 0)) reg.parts.hulls = hullTable(n, hulls);
    // A store learns the forms with the parts it is made from.
    reg.parts.forms = reg.forms;
    // An open door maps back to the closed door's item.
    for (let i = 1; i < n; i++) if (reg.opens[i] !== 0 && reg.pieceItem[reg.opens[i]!] === 0) reg.pieceItem[reg.opens[i]!] = reg.pieceItem[i]!;
    // A burning fire maps back to the unlit fire's item.
    for (let i = 1; i < n; i++) if (reg.lights[i] !== 0 && reg.pieceItem[reg.lights[i]!] === 0) reg.pieceItem[reg.lights[i]!] = reg.pieceItem[i]!;
  },
};
