import type { MaterialSpec } from "../../../../tools/art/spec.ts";

export const castMaterials = {
  tek_shell: {
    base: "tex/shell_base.png", normal: "tex/shell_normal.png", packed: "tex/shell_mro.png",
    height: "tex/shell_height.png", regions: { mask: "tex/shell_mask.png", mask2: "tex/shell_mask2.png" },
    hurt: "tex/shell_hurt.png", decay: "tex/shell_decay.png", tops: { mask: 256, mask2: 256, layer: 128 },
  },
  tek_optic: {
    base: "tex/lamp_base.png", packed: "tex/lamp_mro.png",
    regions: { mask: "tex/lamp_mask.png", mask2: "tex/lamp_mask2.png" },
    emissive: 1.15, indicator: true, flat: "region4",
  },
} satisfies Record<string, MaterialSpec>;
