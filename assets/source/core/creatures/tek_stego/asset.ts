import type { CreatureAsset } from "../../../../../tools/art/spec.ts";
import { REGIONS } from "../../../../../content/creatures/tek_stego.ts";
import { castMaterials } from "../tek_castings.ts";

export default {
  kind: "creature",
  modelCredit: "SNARK authored the mechanical body and textures on the playable stego rig.",
  sharedRig: "core:stego",
  source: { scripts: ["model.py"] },
  scale: 1,
  skeleton: { id: "stego", root: "pelvis", bones: 64 },
  zones: [], sockets: [], clips: [], feet: [], gaits: {},
  regions: REGIONS.map(region => ({ name: region.name, sample: region.colors[0]![0] })),
  materials: castMaterials,
  preserveBones: [...Array.from({ length: 16 }, (_, i) => "plate_" + String(i).padStart(2, "0")),
    "spike_rear_l", "spike_rear_r", "spike_front_l", "spike_front_r"],
  authoredSurface: true,
  flat: 3,
  budgets: { triangles: [32000, 11000, 5200, 2300, 960, 420], texture: { top: 1024, megabytes: 20, layer: 128 } },
} satisfies CreatureAsset;
