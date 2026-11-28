import type { Def, StructureDef } from "../../shared/content/defs.ts";
import { making } from "../craft.ts";

// The Tek Shield generator: a device whose dome the tekshield module raises (modules/tekshield.ts). It holds the
// element it burns, and swaps to its `_on` twin while a lit Tek Generator of its tribe reaches it (server/tekpower.ts).

const engram = (name: string): string => `core:engram-${name}`;

/** A wide block too tall to step onto, a column and a ring, under 1.5 m a side. */
const SHAPE = { type: "shape", id: "core:shape_tek_shield", role: "thing", boxes: [{ at: [0, -0.35, 0], half: [0.7, 0.4, 0.7] }, { at: [0, 0.3, 0], half: [0.25, 0.3, 0.25] }, { at: [0, 0.65, 0], half: [0.55, 0.1, 0.55] }] } as const;

function generators(): StructureDef[] {
  const both = {
    type: "structure", class: "container", mesh: "shape", shape: SHAPE.id, half: [0.7, 0.75, 0.7], hp: 5000, material: "core:mat_metal", decayDays: 16, slots: 4,
    device: { use: "Shield" },
  } as const;
  return [
    { ...both, id: "core:tek_shield", color: 9 },
    { ...both, id: "core:tek_shield_on", color: 8 },
  ];
}

export const TEK_SHIELD: readonly Def[] = [
  SHAPE,
  ...generators(),
  { type: "item", class: "structure", id: "core:piece_tek_shield", stack: 1, weight: 20, label: "tek shield", color: 9, places: ["core:tek_shield"] },
  ...making("piece_tek_shield", "Tek shield", 90, 30, 1, 10, [["ingot", 300], ["polymer", 150], ["crystal", 75], ["electronics", 50], ["element", 25]], undefined, "fabricator").map((d) =>
    d.type === "engram" ? { ...d, requires: [engram("piece_tek_generator")] } : d,
  ),
];
