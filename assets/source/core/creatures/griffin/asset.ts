// The griffin, built from the owner's kit (ref/DESIGN.md). The plan is planning/workstreams/griffin.md.
import type { CreatureAsset } from "../../../../../tools/art/spec.ts";
import { budgets, flat, materials, regions } from "./materials.ts";
import { rigSpec } from "./rig-spec.ts";
import { sockets } from "./sockets.ts";

export default {
  kind: "creature",
  source: { scripts: ["import.py", "gaits.py", "clips.py"] },
  // import.py scales the kit, so the scene is already in metres.
  scale: 1,
  ...rigSpec,
  sockets,
  // The skin: one atlas baked from the kit's generation, on the close mesh mesh.py puts in place of the kit's
  // (ref/README.md). materials.ts holds the four.
  regions,
  materials,
  flat,
  budgets,
} satisfies CreatureAsset;
