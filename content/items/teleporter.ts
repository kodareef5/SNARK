import { shapeHalf, type Def, type ShapeBox, type ShapeDef, type StructureDef } from "../../shared/content/defs.ts";
import type { HullDef } from "../../shared/world/convex.ts";
import { making } from "../craft.ts";

// The large Tek teleporter (ark.wiki.gg/wiki/Tek_Teleporter, read 2026-11-28): a pad about eight foundations across, 15,000
// health, harmed as the tek tier is. ARK's needs Element, black pearls, crystal, ingots and polymer at the Tek Replicator;
// here silica pearls stand for black pearls and it is made at the fabricator, as the tek pieces are. A module binds it
// (modules/teleporter.ts); the engine keeps its cylinder clear and moves bodies (server/teleport.ts). Its lit twin is how
// clients see it powered. Drawn as tools/pack/teleporter.ts makes it, in the Tek kit's finishes; walked as a low disc
// with a bevel all round and the terminal post at its +Z side.

/** The pad's measures in metres, heights over the ground under it. The mesh, the collision and the show all read these. */
export const PAD = {
  /** The gather disc's radius: the boarding ring's line is centred on it. */
  radius: 12,
  /** Half the height from the ground to the post's top: the structure stands this far over the ground. */
  half: 0.7,
  /** The deck's top, where bodies stand. */
  deck: 0.3,
  /** Where the flat deck ends and the bevel begins; where the bevel turns down into the lit foot, and how high; where the foot meets the ground. */
  rim: 12.44,
  knee: 13.3,
  kneeUp: 0.1,
  foot: 13.45,
  /** The terminal post on the bevel at +Z: its middle's distance out, half its width across and its depth. */
  post: { at: 13.1, half: 0.42, depth: 0.35 },
} as const;

/** The deck's floor over the structure's origin. */
export const PAD_FLOOR = Math.round((PAD.deck - PAD.half) * 1e4) / 1e4;

/** Sectors of the walked disc, and the corners each has along its arc. */
const SECTORS = 12;
const ARC = 2;

/**
 * The walked disc: twelve sectors, each the deck's top, the bevel and the steeper foot round its arc, made with corners on a
 * polygon that holds the drawn circle, so a foot over a drawn edge never sinks.
 */
function disc(): HullDef[] {
  const out = 1 / Math.cos(Math.PI / (SECTORS * ARC));
  const y = (g: number): number => Math.round((g - PAD.half) * 1e4) / 1e4;
  return Array.from({ length: SECTORS }, (_, s) => {
    const arc = (r: number, g: number): [number, number, number][] => Array.from({ length: ARC + 1 }, (_, k) => {
      const a = ((s * ARC + k) / (SECTORS * ARC)) * Math.PI * 2;
      return [Math.round(Math.sin(a) * r * out * 1e4) / 1e4, y(g), Math.round(Math.cos(a) * r * out * 1e4) / 1e4];
    });
    return { corners: [[0, y(PAD.deck), 0], [0, y(0), 0], ...arc(PAD.rim, PAD.deck), ...arc(PAD.knee, PAD.kneeUp), ...arc(PAD.foot, 0)] };
  });
}

/** The terminal post, from the ground to the structure's top. */
const POST: ShapeBox = { at: [0, 0, PAD.post.at], half: [PAD.post.half, PAD.half, PAD.post.depth] };

function shape(id: string): ShapeDef {
  return { type: "shape", id, role: "thing", boxes: [POST], hulls: disc() };
}

function pads(): StructureDef[] {
  const s = shape("core:shape_teleporter_large");
  const both = {
    type: "structure", class: "station", shape: s.id, half: shapeHalf(s.boxes, s.hulls), hp: 15000, material: "core:mat_metal", made: "tek_field", decayDays: 16,
    device: { use: "Teleport", clear: { radius: PAD.radius, height: 12, floor: PAD_FLOOR } },
  } as const;
  return [
    { ...both, id: "core:teleporter_large", mesh: "core:teleporter_pad", color: 88 },
    { ...both, id: "core:teleporter_large_on", mesh: "core:teleporter_pad_on", color: 88 },
  ];
}

export const TELEPORTER: readonly Def[] = [
  shape("core:shape_teleporter_large"),
  ...pads(),
  { type: "item", class: "structure", id: "core:piece_teleporter_large", stack: 1, weight: 50, label: "large teleporter", color: 9, places: ["core:teleporter_large"] },
  // A tekgram, as in ARK: no engram points.
  ...making("piece_teleporter_large", "Large teleporter", 90, 0, 1, 10, [["element", 150], ["silica_pearls", 100], ["crystal", 800], ["ingot", 1500], ["polymer", 500]], 1300, "fabricator").map((d) =>
    d.type === "engram" ? { ...d, requires: ["core:engram-piece_fabricator", "core:engram-piece_tek_generator"] } : d,
  ),
];
