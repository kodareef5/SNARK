import type { PiecesAsset } from "../../../../../tools/art/spec.ts";

const cuts = ["meat_fish", "meat_fish_cooked"];
export default {
  kind: "pieces",
  source: { scripts: ["model.py"] },
  pieces: cuts.map(object => ({ id: `core:${object}/dropped`, object, icon: { around: .24, above: 1.07, roll: -.32 } })),
  materials: Object.fromEntries(cuts.map(name => [name, {
    base: `tex/${name}_base.png`, normal: `tex/${name}_normal.png`, packed: `tex/${name}_packed.png`,
    tops: { normal: 128, mro: 128 },
  }])),
  budgets: { triangles: [264, 120, 60], texture: { top: 256, megabytes: 1 } },
} satisfies PiecesAsset;
