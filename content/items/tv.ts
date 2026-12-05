import type { Def } from "../../shared/content/defs.ts";
import { making } from "../craft.ts";
import { TV_FACE, TV_HALF } from "../screens.ts";

export const TV: readonly Def[] = [
  { type: "shape", id: "core:shape_tv_wall", role: "thing", boxes: [{ at: [0, 0, 0], half: TV_HALF }] },
  {
    type: "structure", class: "station", id: "core:tv_wall", mesh: "core:tv_flat", shape: "core:shape_tv_wall", half: TV_HALF,
    hp: 600, color: 11, material: "core:mat_metal", hangs: "wall", screen: TV_FACE, device: { use: "Tune" },
  },
  { type: "item", class: "structure", id: "core:piece_tv_wall", stack: 1, weight: 4, label: "wall TV", color: 11, places: ["core:tv_wall"] },
  ...making("piece_tv_wall", "Wall TV", 55, 15, 1, 5, [["ingot", 40], ["polymer", 25], ["electronics", 30], ["crystal", 20]], undefined, "fabricator")
    .map((d) => d.type === "engram" ? { ...d, requires: ["core:engram-piece_fabricator"] } : d),
];
