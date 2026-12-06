import type { CreatureAsset } from "../../../../../tools/art/spec.ts";
import { REGIONS } from "../../../../../content/creatures/tek_trike.ts";

export default {
  kind: "creature",
  modelCredit: "Tencent HY 3D generated this model from the owner's concept picture. SNARK adapted it.",
  sharedRig: "core:trike",
  source: { scripts: ["model.py"] },
  scale: 1,
  skeleton: { id: "trike", root: "body", bones: 48 },
  zones: [], sockets: [], clips: [], feet: [], gaits: {},
  regions: REGIONS.map(region => ({ name: region.name, sample: region.colors[0]![0] })),
  materials: { body: {
    base: "tex/body_base.png", normal: "tex/body_normal.png", packed: "tex/body_packed.png",
    normalSteps: Object.fromEntries(Array.from({ length: 12 }, (_, level) => {
      const side = 2 ** level;
      return [side, `tex/normal/${side}.png`];
    })),
    regions: { mask: "tex/body_mask.png", mask2: "tex/body_mask2.png" },
    emissive: 1.3, glowRegion: 4, glassRegion: 3,
    hurt: "tex/body_hurt.png", decay: "tex/body_decay.png",
    tops: { mask: 256, mask2: 512, mro: 256 },
  } },
  preserveBones: ["frill_l", "frill_r", "horn_l", "horn_r", "horn_nose", "tail_tip"],
  holdParts: true,
  flat: 1,
  budgets: { triangles: [32000, 11000, 5200, 2300, 960, 420], texture: { top: 2048, megabytes: 20, layer: 256 } },
} satisfies CreatureAsset;
