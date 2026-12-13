import type { Def, StructureDef } from "../../shared/content/defs.ts";
import { making } from "../craft.ts";

// Element and the Tek Generator. ARK's element comes from bosses and is joined from
// shards at the Tek Replicator; here it is made at the fabricator of the rarest things the game has, as the plasma cells
// are (content/items/plasma.ts). A lit generator powers its tribe's devices within its reach (server/tekpower.ts).

// Tekgrams, as in ARK: a level and what comes before, and no engram points.
const engram = (name: string): string => `core:engram-${name}`;
type Needs = readonly (readonly [item: string, count: number])[];
/** `making` at the fabricator, with the engrams it comes after. */
const made = (name: string, label: string, level: number, cost: number, count: number, seconds: number, needs: Needs, after: readonly string[], xp?: number): Def[] =>
  making(name, label, level, cost, count, seconds, needs, xp, "fabricator").map((d) => (d.type === "engram" ? { ...d, requires: after.map(engram) } : d));

/** Hours one element burns in a generator, as TekGeneratorElementHours has it by default. */
export const ELEMENT_HOURS = 18;

/** A plinth too tall to step onto, a core and a cap, under 1.5 m a side. */
const SHAPE = { type: "shape", id: "core:shape_tek_generator", role: "thing", boxes: [{ at: [0, -0.3, 0], half: [0.75, 0.45, 0.75] }, { at: [0, 0.35, 0], half: [0.45, 0.2, 0.45] }, { at: [0, 0.65, 0], half: [0.6, 0.1, 0.6] }] } as const;

/** The generator out and lit: alike but for the colour, as the fabricator's pair. */
function generators(): StructureDef[] {
  const both = {
    type: "structure", class: "station", mesh: "shape", shape: SHAPE.id, half: [0.75, 0.75, 0.75], hp: 10000, material: "core:mat_metal", decayDays: 16, slots: 10,
    burns: [{ item: "core:element", seconds: ELEMENT_HOURS * 3600 }], cooks: false, wet: true, powers: { radius: 60 },
  } as const;
  return [
    { ...both, id: "core:tek_generator", color: 9, lights: "core:tek_generator_lit" },
    { ...both, id: "core:tek_generator_lit", color: 8, lights: "core:tek_generator", lit: true },
  ];
}

export const TEK_POWER: readonly Def[] = [
  { type: "item", class: "resource", id: "core:element", label: "element", stack: 100, weight: 0.5, color: 14, travels: false },
  { type: "item", class: "resource", id: "core:element_shard", label: "element shard", stack: 1000, weight: 0.01, color: 14, travels: false },
  ...made("element", "Element", 90, 0, 1, 20, [["crystal", 20], ["electronics", 10], ["silica_pearls", 10], ["polymer", 5]], ["piece_fabricator"]),
  // One element breaks into a hundred shards. Only one recipe makes an item, so shards are not joined back.
  ...made("element_shard", "Element shards", 90, 0, 100, 5, [["element", 1]], ["element"], 1),
  SHAPE,
  ...generators(),
  { type: "item", class: "structure", id: "core:piece_tek_generator", stack: 1, weight: 15, label: "tek generator", color: 9, places: ["core:tek_generator"] },
  ...made("piece_tek_generator", "Tek generator", 90, 0, 1, 10, [["ingot", 500], ["polymer", 100], ["crystal", 50], ["electronics", 25], ["silica_pearls", 35], ["element", 10]], ["piece_fabricator", "element"]),
];
