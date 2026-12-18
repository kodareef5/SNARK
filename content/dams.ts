import { shapeHalf, type Def, type ShapeBox } from "../shared/content/defs.ts";

const boxes: ShapeBox[] = [
  { at: [0, .26, 0], half: [1.29, .26, .70] },
  { at: [0, .67, 0], half: [1.05, .15, .52] },
  { at: [0, .92, 0], half: [.73, .10, .34] },
];

export const DAMS: readonly Def[] = [
  { type: "shape", id: "core:beaver_dam_shape", role: "thing", boxes },
  { type: "structure", class: "static", id: "core:beaver_dam", mesh: "core:beaver_dam", shape: "core:beaver_dam_shape",
    half: shapeHalf(boxes), color: 119, hp: 800, material: "core:mat_wood", holds: { tag: "beaver_dam", seconds: 1, slots: 16 } },
];
