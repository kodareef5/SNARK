import { join } from "node:path";
import { shared, type PiecesAsset } from "../../../../../tools/art/spec.ts";
import energy from "../tek-energy/asset.ts";

const surface = (name: string, flat: [number, number, number]) => ({
  base: `tex/${name}_base.png`, normal: `tex/${name}_normal.png`,
  height: `tex/${name}_height.png`, packed: `tex/${name}_orm.png`,
  flat, tops: { normal: 128 },
});

export default {
  kind: "pieces",
  source: { scripts: ["model.py"] },
  pieces: ["soul_vault", "soul_vault_lit", "soul_vault_tek", "soul_vault_tek_lit"].map(object => ({
    object, id: "core:" + object, icon: { around: Math.PI - .41, above: .19 },
    errors: [.0035, .011, .023],
  })),
  materials: {
    machined: shared(join(import.meta.dir, "../tek-energy"), "core:tek-energy/machined", energy.materials.machined),
    porcelain: { ...surface("porcelain", [208, 211, 206]), tiles: .48, tops: { base: 256, normal: 128 } },
    standby: { ...surface("standby", [23, 43, 53]), span: 1 },
    active: { ...surface("active", [142, 205, 235]), span: 1, emissive: .98, indicator: true },
  },
  budgets: { triangles: [8500, 3950, 1800, 800], texture: { top: 1024, megabytes: 12 } },
} satisfies PiecesAsset;
