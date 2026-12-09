// The griffin, built from the owner's kit (ref/DESIGN.md). The plan is planning/workstreams/griffin.md.
import type { CreatureAsset } from "../../../../../tools/art/spec.ts";
import { rigSpec } from "./rig-spec.ts";
import { sockets } from "./sockets.ts";

export default {
  kind: "creature",
  source: { scripts: ["import.py", "gaits.py", "clips.py"] },
  // import.py scales the kit, so the scene is already in metres.
  scale: 1,
  ...rigSpec,
  sockets,
  // The skin lane's from here to `budgets`: the kit's own mesh and maps stand in until its atlas and levels land.
  regions: [],
  materials: { griffin: { base: "kit/base.png", normal: "kit/normal.png", packed: "kit/packed.png" } },
  // The kit's 14,915 texture islands hold the simplifier above 29,000 triangles, so only two levels keep the pictures.
  flat: 2,
  budgets: { triangles: [43000, 30000, 5200, 1000, 650], texture: { top: 2048, megabytes: 35 } },
} satisfies CreatureAsset;
