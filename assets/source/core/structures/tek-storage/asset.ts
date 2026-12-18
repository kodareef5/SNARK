import { join } from "node:path";
import { shared, type PiecesAsset } from "../../../../../tools/art/spec.ts";
import energy from "../tek-energy/asset.ts";

const finish = (name: "machined" | "current") =>
  shared(join(import.meta.dir, "../tek-energy"), "core:tek-energy/" + name, energy.materials[name]);

export default {
  kind: "pieces",
  source: { scripts: ["model.py"] },
  pieces: [
    { id: "core:tek_vault", object: "tek_vault", icon: { around: Math.PI - .42, above: .17 } },
    {
      id: "core:tek_dedicated_storage", object: "tek_dedicated_storage",
      icon: { around: Math.PI - .59, above: .32 }, triangles: [4000, 1900, 850, 400],
    },
  ],
  materials: {
    machined: finish("machined"), current: finish("current"),
    display: {
      base: "tex/display_base.png", height: "tex/display_height.png",
      normal: "tex/display_normal.png", packed: "tex/display_orm.png",
      span: 1.25, flat: [34, 66, 74], emissive: .86, indicator: true, tops: { normal: 128 },
    },
  },
  budgets: { triangles: [6500, 3000, 1300, 550], texture: { top: 1024, megabytes: 9.3 } },
} satisfies PiecesAsset;
