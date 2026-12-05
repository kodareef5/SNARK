import type { CreatureAsset } from "../../../../../tools/art/spec.ts";
import { REGIONS } from "../../../../../content/creatures/tek_trike.ts";
import { castMaterials } from "../tek_castings.ts";

export default {
  kind: "creature",
  modelCredit: "SNARK authored the mechanical body and textures on the playable trike rig.",
  sharedRig: "core:trike",
  source: { scripts: ["model.py"] },
  scale: 1,
  skeleton: { id: "trike", root: "body", bones: 48 },
  zones: [], sockets: [], clips: [], feet: [], gaits: {},
  regions: REGIONS.map(region => ({ name: region.name, sample: region.colors[0]![0] })),
  materials: castMaterials,
  preserveBones: ["frill_l", "frill_r", "horn_l", "horn_r", "horn_nose", "tail_tip"],
  authoredSurface: true,
  flat: 3,
  budgets: { triangles: [32000, 11000, 5200, 2300, 960, 420], texture: { top: 1024, megabytes: 20, layer: 128 } },
} satisfies CreatureAsset;
