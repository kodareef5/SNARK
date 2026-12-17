import type { MaterialSpec } from "../../../../../tools/art/spec.ts";

export const bodyMaterials = {
  pitbull: {
    dir: import.meta.dir,
    base: "tex/pitbull_base.png", normal: "tex/pitbull_normal.png",
    packed: "tex/pitbull_packed.png", regions: "tex/pitbull_mask.png",
    hurt: "tex/pitbull_hurt.png", decay: "tex/pitbull_decay.png",
    tops: { layer: 256 },
  },
} satisfies Record<string, MaterialSpec>;
