import type { Def, ShapeDef, StructureDef } from "../../shared/content/defs.ts";
import { making } from "../craft.ts";

// The large Tek teleporter (ark.wiki.gg/wiki/Tek_Teleporter, read 2026-11-28): a pad about eight foundations across, 15,000
// health, harmed as the tek tier is. ARK's needs Element, black pearls, crystal, ingots and polymer at the Tek Replicator;
// here silica pearls stand for black pearls and it is made at the fabricator, as the tek pieces are. A module binds it
// (modules/teleporter.ts); the engine keeps its cylinder clear and moves bodies (server/teleport.ts). Its lit twin is how
// clients see it powered. Drawn from its boxes: a stepped disc and eight rim lights just proud of it.

/** Metres from the middle to the rim, and the pad's thickness. */
const RADIUS = 12;
const HALF_UP = 0.15;
/** Strips of the disc, each 3 m deep, as the half width at its outer edge (the last at its middle). */
const STRIPS = [11.62, 10.39, 7.94, 5.81];

function shape(id: string, rim: number): ShapeDef {
  const boxes = STRIPS.flatMap((w, i) => [1, -1].map((side) => ({ at: [0, 0, side * (i * 3 + 1.5)] as const, half: [w, HALF_UP, 1.5] as const })));
  const lights = Array.from({ length: 8 }, (_, k) => {
    const a = (k / 8) * Math.PI * 2;
    const r = RADIUS - 0.9;
    return { at: [Math.round(Math.sin(a) * r * 100) / 100, HALF_UP - 0.03, Math.round(Math.cos(a) * r * 100) / 100] as const, half: [0.35, 0.04, 0.35] as const, color: rim };
  });
  return { type: "shape", id, role: "thing", boxes, look: { boxes: [...boxes, ...lights] } };
}

function pads(): StructureDef[] {
  const both = {
    type: "structure", class: "station", mesh: "shape", half: [11.62, HALF_UP + 0.01, RADIUS], hp: 15000, material: "core:mat_metal", decayDays: 16,
    device: { use: "Teleport", clear: { radius: RADIUS, height: 12 } },
  } as const;
  return [
    { ...both, id: "core:teleporter_large", shape: "core:shape_teleporter_large", color: 9 },
    { ...both, id: "core:teleporter_large_on", shape: "core:shape_teleporter_large_on", color: 9 },
  ];
}

export const TELEPORTER: readonly Def[] = [
  shape("core:shape_teleporter_large", 3),
  shape("core:shape_teleporter_large_on", 14),
  ...pads(),
  { type: "item", class: "structure", id: "core:piece_teleporter_large", stack: 1, weight: 50, label: "large teleporter", color: 9, places: ["core:teleporter_large"] },
  // A tekgram, as in ARK: no engram points.
  ...making("piece_teleporter_large", "Large teleporter", 90, 0, 1, 10, [["element", 150], ["silica_pearls", 100], ["crystal", 800], ["ingot", 1500], ["polymer", 500]], 1300, "fabricator").map((d) =>
    d.type === "engram" ? { ...d, requires: ["core:engram-piece_fabricator", "core:engram-piece_tek_generator"] } : d,
  ),
];
