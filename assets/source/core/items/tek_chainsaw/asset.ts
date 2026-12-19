import guide from "../../../../../client/core/render/chainsaw.json";
import type { PiecesAsset } from "../../../../../tools/art/spec.ts";

// Measure distance along the upper run, nose, return and drive sprocket.
function link(_x: number, y: number, z: number) {
  const { hub, nose, radius, height, links } = guide;
  const straight = nose - hub, half = straight + Math.PI * radius;
  const d = z > nose ? straight + Math.atan2(z - nose, y - height) * radius
    : z < hub ? half + straight + Math.atan2(hub - z, height - y) * radius
    : y > height ? z - hub : half + nose - z;
  return Math.round(d * links / (2 * half)) % links;
}

export default {
  kind: "pieces",
  modelCredit: "SNARK built the machined case, surface maps, grips and travelling cutters.",
  source: { scripts: ["model.py"] },
  pieces: [
    { id: "core:tek_chainsaw", object: "tek_chainsaw", hold: "prop_r", dropped: "auto",
      icon: { around: -1.02, above: .52, roll: 1.03, zoom: .94 } },
    { id: "core:tek_chainsaw/chain", object: "cutters", joint: link, triangles: [1200, 600, 300, 150, 75] },
  ],
  iconMeshes: { "core:tek_chainsaw/icon": "core:tek_chainsaw" },
  materials: {
    tek_chainsaw: { base: "tex/tek_chainsaw_base.png", normal: "tex/tek_chainsaw_normal.png",
      regions: "tex/tek_chainsaw_light.png", emissive: 2.4, glowRegion: 0,
      packed: "tex/tek_chainsaw_packed.png", tops: { normal: 512, mro: 512, mask: 256 } },
  },
  flat: 2,
  budgets: { triangles: [6400, 2150, 750, 232, 72], texture: { top: 1024, megabytes: 10 } },
} satisfies PiecesAsset;
