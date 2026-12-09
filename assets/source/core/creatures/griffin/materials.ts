// The griffin's skin as asset.ts takes it: its one material, its dye regions, its levels and its texture budget.
// tex/bake.py makes the pictures from the kit's scan, on the close mesh mesh.py puts in place of the kit's.
import { GRIFFIN_REGIONS } from "../../../../../content/creatures/griffin-skin.ts";
import type { CreatureAsset, MaterialSpec } from "../../../../../tools/art/spec.ts";

const tops = { normal: 2048 };
// tex/bake.py writes each normal step conditioned for the player's BC5.
const normalSteps = Object.fromEntries(Array.from({ length: Math.log2(tops.normal) + 1 }, (_, level) => [2 ** level, `tex/normal/${2 ** level}.png`]));

export const materials = {
  griffin: {
    base: "tex/griffin_base.png", normal: "tex/griffin_normal.png", packed: "tex/griffin_packed.png",
    normalSteps,
    regions: { mask: "tex/griffin_mask.png", mask2: "tex/griffin_mask2.png" },
    hurt: "tex/griffin_hurt.png", decay: "tex/griffin_decay.png",
  },
} satisfies Record<string, MaterialSpec>;

// Each region is drawn on the review sheet in the kit's own colour, which is its first.
export const regions: CreatureAsset["regions"] = GRIFFIN_REGIONS.map((region) => ({ name: region.name, sample: region.colors[0]![0] }));

/** The first level drawn flat. */
export const flat = 2;

export const budgets = {
  triangles: [60000, 20000, 7000, 2400, 800],
  texture: { top: 2048, megabytes: 35, layer: 256 },
} satisfies CreatureAsset["budgets"];
