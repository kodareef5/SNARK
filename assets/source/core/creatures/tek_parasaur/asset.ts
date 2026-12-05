import type { CreatureAsset } from "../../../../../tools/art/spec.ts";
import { TEK_PARASAUR_REGIONS } from "../../../../../content/creatures/tek_parasaur.ts";
import { distanceLods } from "./distance.ts";
import { TEK_MATERIALS } from "./materials.ts";

export default {
  kind: "creature",
  modelCredit: "Mechanical body and surfaces by SNARK. Animated on the SNARK Parasaur rig. The Tek Parasaur concept originates in ARK by Studio Wildcard.",
  sharedRig: "core:parasaur",
  source: { scripts: ["rig.py", "model.py"] },
  scale: 1,
  skeleton: { id: "parasaur", root: "pelvis", bones: 27 },
  zones: [], sockets: [], feet: [], clips: [], gaits: {},
  regions: TEK_PARASAUR_REGIONS.map(region => ({ name: region.name, sample: region.colors[0]![0] })),
  materials: TEK_MATERIALS,
  authoredSurface: true,
  distanceLods,
  flat: 4,
  budgets: { triangles: [23000, 7800, 4500, 2700, 900, 450, 240], texture: { top: 1024, megabytes: 18, layer: 128 } },
} satisfies CreatureAsset;
