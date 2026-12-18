import { join } from "node:path";
import { shared, type MaterialSpec, type PiecesAsset } from "../../../../../tools/art/spec.ts";
import later from "../../items/later-weapons/asset.ts";
import projectiles from "../../items/projectile-drops/asset.ts";

const front = { around: Math.PI - 0.59, above: 0.47, roll: 0 };
const taller = { ...front, above: 0.37 };
const views = {
  generator: front, refrigerator: taller, air_conditioner: front, grinder: front, vault: taller,
  forge_industrial: taller, forge_industrial_lit: taller, chemistry_bench: { ...front, above: 0.55 },
  cooker_industrial: front,
};

const own = (name: string, tiles?: number): MaterialSpec => ({
  base: `tex/${name}_base.png`, normal: `tex/${name}_normal.png`,
  height: `tex/${name}_height.png`, packed: `tex/${name}_orm.png`, tiles,
});
const enamel: MaterialSpec = { ...own("enamel", 0.38), tops: { normal: 128 } };
const inherited = (name: "iron" | "steel"): MaterialSpec => {
  const source: MaterialSpec = projectiles.materials[name];
  return shared(source.dir ?? join(import.meta.dir, "../../items/projectile-drops"), source.id ?? `core:projectile-drops/${name}`, source);
};

// The impeller turns inside the fixed intake ring.
const impeller = (x: number, y: number, z: number) =>
  Math.hypot(x, y - .96) < .286 && z < -1.225 ? 1 : 0;

export default {
  kind: "pieces",
  source: { scripts: ["model.py"] },
  pieces: Object.entries(views).map(([object, icon]) => ({
    id: `core:${object}`, object, icon,
    ...(object.startsWith("forge_industrial") ? {
      joint: impeller, errors: [.008, .022, .05], triangles: [9500, 4450, 2100, 950],
    } : {}),
    // A few projecting bolts and corners overstate the change to the silhouette.
    ...(object === "vault" ? { errors: [.003, .014, .029], triangles: [7000, 2600, 800, 340] } : {}),
  })),
  materials: {
    scale: { ...own("scale", .93), tops: { normal: 256 } },
    foundry: { ...own("foundry"), span: .95, tops: { normal: 256 } },
    cinder: { ...own("cinder", .48), tops: { normal: 128 } },
    molten: { ...own("molten", .48), emissive: 1.32, tops: { normal: 128 } },
    satin: { ...own("satin", .32), tops: { normal: 128 } },
    lockwork: { ...own("lockwork"), tops: { normal: 512, mro: 512 } },
    blued: { ...own("blued", 0.46), tops: { normal: 128, mro: 128 } },
    steel: inherited("steel"), iron: inherited("iron"),
    enamel, cream: { ...enamel, base: "tex/cream_base.png" },
    polymer: { ...later.materials.polymer, dir: join(import.meta.dir, "../../items/later-weapons"), tiles: 0.16 },
    glass: { ...own("glass", 0.18), tops: { normal: 64 } },
  },
  budgets: { triangles: [3800, 1900, 900, 440], texture: { top: 1024, megabytes: 15.5 } },
} satisfies PiecesAsset;
