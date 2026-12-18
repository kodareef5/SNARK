import { join } from "node:path";
import { shared, type PiecesAsset } from "../../../../../tools/art/spec.ts";
import energy from "../tek-energy/asset.ts";
import cryo from "../soul-vault/asset.ts";

const lens = (name: string, flat: [number, number, number]) => ({
  base: `tex/${name}_base.png`, normal: `tex/${name}_normal.png`,
  height: `tex/${name}_height.png`, packed: `tex/${name}_orm.png`,
  flat, span: 1, tops: { normal: 128 },
});

// The induction shoes and the suspended charge each have an uninterrupted clearance envelope.
const joint = (x: number, y: number, z: number) => {
  const radius = Math.hypot(x, z);
  if (radius < .2 && Math.abs(y + .62) < .18) return 2;
  return Math.abs(y - .07) < .17 && radius < .815 ? 1 : 0;
};

export default {
  kind: "pieces",
  source: { scripts: ["model.py"] },
  pieces: ["forge_tek", "forge_tek_lit"].map(object => ({
    object, id: "core:" + object, joint, icon: { around: Math.PI - .39, above: .20 },
    errors: [.004, .012, .03],
  })),
  materials: {
    machined: shared(join(import.meta.dir, "../tek-energy"), "core:tek-energy/machined", energy.materials.machined),
    porcelain: shared(join(import.meta.dir, "../soul-vault"), "core:soul-vault/porcelain", cryo.materials.porcelain),
    dark: lens("dark", [19, 37, 42]),
    hot: { ...lens("hot", [221, 98, 35]), emissive: 1.45, indicator: true },
  },
  budgets: { triangles: [8500, 3950, 1800, 800], texture: { top: 1024, megabytes: 12 } },
} satisfies PiecesAsset;
