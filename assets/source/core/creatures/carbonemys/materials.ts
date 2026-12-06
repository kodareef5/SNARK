import type { MaterialSpec } from "../../../../../tools/art/spec.ts";

function armor(name: string, top?: number): MaterialSpec {
  const image = (role: string) => `tex/${name}_${role}.png`;
  return {
    base: image("base"), normal: image("normal"), packed: image("packed"),
    regions: { mask: image("mask"), mask2: image("mask2") },
    hurt: image("hurt"), decay: image("decay"),
    ...(top ? { tops: { base: top, normal: top, mro: top/2, mask: top/2, layer: Math.min(128, top/2) } } : {}),
  };
}

export const bodyMaterials = {
  razorback: armor("razorback"),
  mouth_lining: {
    base: "tex/mouth_base.png", packed: "tex/mouth_packed.png", twoSided: true,
  },
  socket_scutes: {
    base: "tex/closure_base.png", packed: "tex/closure_packed.png", twoSided: true,
    regions: { mask: "tex/closure_mask.png", mask2: "tex/closure_mask2.png" },
  },
  razorback_03: armor("razorback_03", 512),
  razorback_06: armor("razorback_06", 256),
  razorback_09: armor("razorback_09", 128),
} satisfies Record<string, MaterialSpec>;
