import type { CreatureAsset } from "../../../../../tools/art/spec.ts";
import { CARBONEMYS_REGIONS } from "../../../../../content/creatures/carbonemys.ts";
import { bodyMaterials } from "./materials.ts";
import { rigSpec } from "./rig-spec.ts";
import { sockets } from "./sockets.ts";

export default {
  kind: "creature",
  source: { scripts: ["rig.py", "model.py", "saddle.py", "clips.py"] },
  scale: 1,
  ...rigSpec,
  authoredTurn: true,
  sockets,
  regions: CARBONEMYS_REGIONS.map(region => ({ name: region.name, sample: region.colors[0]![0] })),
  materials: bodyMaterials,
  preserveBones: ["socket_liners"],
  flat: 3,
  budgets: {
    triangles: [43000, 12500, 5200, 1000, 650],
    texture: { top: 2048, megabytes: 35, layer: 256 },
  },
  worn: [{
    item: "core:saddle_carbonemys", object: "saddle",
    materials: { turtle_saddle: {
      base: "tex/turtle_saddle_base.png", normal: "tex/turtle_saddle_normal.png",
      packed: "tex/turtle_saddle_packed.png", height: "tex/turtle_saddle_height.png",
    } },
    flat: 2, budgets: { triangles: [4800, 1500, 600, 170] },
  }],
} satisfies CreatureAsset;
