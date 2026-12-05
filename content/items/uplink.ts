import { shapeHalf, type Def, type ShapeDef, type StructureDef } from "../../shared/content/defs.ts";
import { making } from "../craft.ts";

// The Tek Uplink: a small dish that gives its tribe signal under open sky (modules/uplink.ts, server/open-sky.ts,
// server/coverage.ts). It powers nothing. It is a station that burns element from its own slots, as the Tek Generator
// does, and needs no generator; lit is on. Drawn as tools/pack/uplink.ts makes it: a flat phased-array panel tilted on a
// short mast with a motor head, on a squat base.

/** Hours one element burns in a dish, as UplinkElementHours has it by default. */
export const UPLINK_HOURS = 6;

/** The dish's measures in metres, heights over the ground under it. The mesh and the collision both read these. */
export const DISH = {
  /** Half the height from the ground to the panel's top edge: the structure stands this far over the ground. */
  half: 0.5,
  /** The squat base: half its side, and its top. Too tall to step onto. */
  base: { half: 0.36, top: 0.44 },
  /** The mast's half side, up to the motor head's foot. */
  mast: { half: 0.07, top: 0.6 },
  /** The motor head: half its side, and its top, where the panel turns about. */
  head: { half: 0.12, top: 0.77 },
  /** The panel: half its width and half its length up its face, its thickness, and its lean back from upright, in degrees. */
  panel: { halfWidth: 0.46, halfLength: 0.34, thick: 0.05, lean: 40 },
} as const;

/** Heights over the ground, to the structure's frame, whose origin is DISH.half up. */
const Y = (g: number): number => Math.round((g - DISH.half) * 1e4) / 1e4;

function shape(): ShapeDef {
  const { base, mast, head, panel } = DISH;
  const lean = (panel.lean * Math.PI) / 180;
  // The panel leans back from upright, so it reaches up by its length's cosine and back by its sine.
  const up = panel.halfLength * Math.cos(lean) + (panel.thick / 2) * Math.sin(lean);
  const back = panel.halfLength * Math.sin(lean) + (panel.thick / 2) * Math.cos(lean);
  const pivot = head.top - 0.04;
  const top = Math.min(2 * DISH.half, pivot + up);
  return {
    type: "shape",
    id: "core:shape_uplink",
    role: "thing",
    boxes: [
      { at: [0, Y(base.top / 2), 0], half: [base.half, base.top / 2, base.half] },
      { at: [0, Y((base.top + mast.top) / 2), 0], half: [mast.half, (mast.top - base.top) / 2, mast.half] },
      { at: [0, Y((mast.top + head.top) / 2), 0], half: [head.half, (head.top - mast.top) / 2, head.half] },
      { at: [0, Y((pivot - up + top) / 2), 0], half: [panel.halfWidth, Math.round(((top - pivot + up) / 2) * 1e4) / 1e4, Math.round(back * 1e4) / 1e4] },
    ],
  };
}

function dishes(): StructureDef[] {
  const s = shape();
  const both = {
    type: "structure", class: "station", shape: s.id, half: shapeHalf(s.boxes), hp: 6000, material: "core:mat_metal", decayDays: 16, slots: 6,
    burns: [{ item: "core:element", seconds: UPLINK_HOURS * 3600 }], cooks: false, dry: true, device: { use: "Uplink" },
  } as const;
  return [
    { ...both, id: "core:uplink", mesh: "core:uplink_dish", color: 9, lights: "core:uplink_lit" },
    { ...both, id: "core:uplink_lit", mesh: "core:uplink_dish_lit", color: 8, lights: "core:uplink", lit: true },
  ];
}

/**
 * What an ion strike burns from its dish's slots (server/ion.ts). Its ammo facet says how the strike is drawn and named:
 * energy, burst as a Tek bolt's. Its damage and reach are the server's rows (UplinkIonCannonDamage, Radius), not these.
 */
const ION_CHARGE: Def = {
  type: "item", class: "resource", id: "core:ion_charge", stack: 5, weight: 4, label: "ion charge", color: 14,
  ammo: { damage: 0, type: "energy", blast: 10, burst: "energy" },
};

export const UPLINK: readonly Def[] = [
  shape(),
  ...dishes(),
  { type: "item", class: "structure", id: "core:piece_uplink", stack: 1, weight: 20, label: "tek uplink", color: 9, places: ["core:uplink"] },
  // A tekgram, as in ARK: no engram points.
  ...making("piece_uplink", "Tek uplink", 95, 0, 1, 10, [["ingot", 800], ["polymer", 250], ["crystal", 150], ["electronics", 120], ["silica_pearls", 60], ["element", 40]], undefined, "fabricator").map((d) =>
    d.type === "engram" ? { ...d, requires: ["core:engram-piece_workstation", "core:engram-element"] } : d,
  ),
  ION_CHARGE,
  // A tekgram too, made at the workstation, after the uplink.
  ...making("ion_charge", "Ion charge", 100, 0, 1, 30, [["element", 20], ["crystal", 100], ["polymer", 50], ["electronics", 20]], undefined, "workstation").map((d) =>
    d.type === "engram" ? { ...d, requires: ["core:engram-piece_uplink"] } : d,
  ),
];
