import type { MaterialSpec } from "../../../../../tools/art/spec.ts";

export const TEK_MATERIALS = {
  tek_shell: {
    base: "tex/shell_base.png", normal: "tex/shell_normal.png", height: "tex/shell_height.png",
    packed: "tex/shell_mro.png", regions: { mask: "tex/shell_mask.png", mask2: "tex/shell_mask2.png" },
    hurt: "tex/shell_hurt.png", decay: "tex/shell_decay.png", tops: { layer: 128 },
  },
  tek_lens: {
    base: "tex/lens_base.png", packed: "tex/lens_mro.png",
    regions: { mask: "tex/lens_mask.png", mask2: "tex/lens_mask2.png" },
    emissive: 1.4, indicator: true, flat: "region4",
  },
} satisfies Record<string, MaterialSpec>;
