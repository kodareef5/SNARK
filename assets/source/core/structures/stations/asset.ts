import { join } from "node:path";
import { shared, type MaterialSpec, type PiecesAsset } from "../../../../../tools/art/spec.ts";
import tools from "../../items/stone-tools/asset.ts";
import { HIDE } from "../../items/weapons/materials.ts";
import camp from "../camp/asset.ts";
import stone from "../stone/asset.ts";
import wood from "../wood/asset.ts";

const TOOLS = join(import.meta.dir, "../../items/stone-tools");
const fromTools = (name: "lashing" | "stone"): MaterialSpec => shared(TOOLS, `core:stone-tools/${name}`, tools.materials[name]);

/**
 * A layer set of this asset under tex/<name>/, at its 1,024 set: over the kiln's 2 m and the plate's 1.5 m that is 512
 * and 683 pixels a metre, about the building tiers' density (2,048 over 3 m), which a station seen from a step or two
 * away shares. The 2,048 sets are rebuilt by their scripts and not kept.
 */
function own(name: string, tiles: number): MaterialSpec {
  const at = (layer: string): string => `tex/${name}/${name}_${layer}_1024.png`;
  return { base: at("base"), normal: at("normal"), packed: at("orm"), height: at("height"), tiles };
}

/**
 * The view a station's inventory picture is drawn from (tools/pack/icons.ts draws a structure's item from the mesh it
 * places): from its front, which faces the engine's -Z, a little to its right and above, standing upright. The usual
 * view would turn a station longer than it is tall onto the picture's diagonal, as it does a held tool.
 */
const ICON = { around: Math.PI - 0.6, above: 0.42, roll: 0 };

// Only the draft cowl turns about the flue.
const hearth = {
  joint: (_x: number, y: number) => y > .596 ? 1 : 0,
  triangles: [6000, 540, 220],
  errors: [.0036, .017],
};

export default {
  kind: "pieces",
  source: { scripts: ["model.py"] },
  pieces: [
    { id: "core:mortar", object: "mortar", icon: ICON },
    { id: "core:smithy", object: "smithy", icon: ICON },
    { id: "core:forge", object: "forge", icon: ICON, ...hearth },
    { id: "core:forge_lit", object: "forge_lit", icon: ICON, ...hearth },
    { id: "core:fabricator", object: "fabricator", icon: ICON },
    { id: "core:fabricator_lit", object: "fabricator_lit", icon: ICON },
    { id: "core:preserving_bin", object: "preserving_bin", icon: ICON },
    { id: "core:preserving_bin_lit", object: "preserving_bin_lit", icon: ICON },
  ],
  // Metres a picture spans, as kit.py's TILE lays them.
  materials: {
    stone: fromTools("stone"),
    lashing: fromTools("lashing"),
    hide: HIDE,
    boards: shared(join(import.meta.dir, "../wood"), "core:wood/boards", wood.materials.boards),
    iron: shared(join(import.meta.dir, "../stone"), "core:stone/iron", { ...stone.materials.iron, tiles: 3 }),
    kiln: own("kiln", 2.0),
    masonry: { base: "tex/masonry_base.png", normal: "tex/masonry_normal.png",
      height: "tex/masonry_height.png", packed: "tex/masonry_orm.png", span: .95 },
    wrought: { ...camp.materials.iron, id: "core:stations/wrought", tint: [.78, .66, .54], flat: [62, 56, 49] },
    coals: shared(join(import.meta.dir, "../camp"), "core:camp/ember", camp.materials.ember),
    charcoal: shared(join(import.meta.dir, "../../items/hand-tools"), "core:camp/coal", camp.materials.coal),
    // Under the sky the plate's grey-green reads blue-grey, so it is warmed toward the green its brief asked for, and is
    // drawn flat in that colour.
    plate: { ...own("plate", 1.5), tint: [0.98, 1.08, 0.82], flat: [98, 110, 92] },
  },
  // The forge keeps a denser first level for the individual voussoirs, fire bed and rotating cowl.
  flat: 2,
  budgets: { triangles: [3000, 1200, 300, 120], texture: { top: 2048, megabytes: 80 } },
} satisfies PiecesAsset;
