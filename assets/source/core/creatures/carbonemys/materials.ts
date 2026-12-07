import type { MaterialSpec } from "../../../../../tools/art/spec.ts";

export const bodyMaterials = {
  razorback: {
    base: "tex/razorback_base.png", normal: "tex/razorback_normal.png",
    packed: "tex/razorback_packed.png",
    regions: { mask: "tex/razorback_mask.png", mask2: "tex/razorback_mask2.png" },
    hurt: "tex/razorback_hurt.png", decay: "tex/razorback_decay.png",
  },
} satisfies Record<string, MaterialSpec>;
