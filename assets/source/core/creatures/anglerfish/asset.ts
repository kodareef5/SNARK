import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { ANGLERFISH_REGIONS, ANGLERFISH_SEAT_ANCHOR } from "../../../../../content/creatures/anglerfish.ts";
import type { CreatureAsset, Vec3, ZoneName, ZoneSpec } from "../../../../../tools/art/spec.ts";
import { distanceLods } from "./distance.ts";
import { clips, gaits } from "./motion.ts";

const review = resolve(import.meta.dir, "../../../../../var/anglerfish");
const proxy = existsSync(resolve(review, "proxy.glb")) && !existsSync(resolve(import.meta.dir, "body.glb"));

function fit(zone: ZoneName, bone: string): ZoneSpec {
  return { zone, on: bone, covers: [bone] };
}

function tack(name: string, [x, y, z]: Vec3) {
  return { name, bone: "spine_1", offset: [x - .0013, y - .7212, z - .7068] as Vec3 };
}

export default {
  kind: "creature",
  modelCredit: "Tencent HY 3D 3.6 generated the anglerfish sculpt from the owner's five views. SNARK supplied the game mesh, skin, skeleton and motion.",
  source: { scripts: ["model.py", "clips.py"] },
  skeleton: { id: "anglerfish", root: "root", bones: 27 },
  scale: 1, jointMotion: true, feet: [], clips, gaits,
  zones: [
    ...["spine_1", "spine_2", "spine_3", "dorsal", "anal"].map(b => fit("torso", b)),
    ...["spine_4", "spine_5", "caudal_upper", "caudal_lower"].map(b => fit("tail", b)),
    ...["skull", "jaw", "eye_l", "eye_r", "lure",
      "stalk_1", "stalk_2", "stalk_3", "stalk_4", "stalk_5"].map(b => fit("head", b)),
    { zone: "head", on: "throat", a: [0, 0, 0], b: [0, -.06, .22], radius: .105 },
    ...(["l", "r"] as const).flatMap(s => [
      fit(s === "l" ? "armL" : "armR", "pectoral_" + s),
      fit(s === "l" ? "armL" : "armR", "pectoral_tip_" + s),
      // The small pelvic fins sit under the belly, inside the body's capsule as the fish rolls: they count as body.
      fit("torso", "pelvic_" + s),
    ]),
  ],
  sockets: [
    tack("seat", ANGLERFISH_SEAT_ANCHOR), tack("overhead", [0, 1.64, .26]),
    { name: "mouth", bone: "jaw", offset: [0, -.070, .375] },
    { name: "bite", bone: "jaw", offset: [0, -.12, .525] },
    { name: "head", bone: "skull", offset: [0, .11, .51] },
    ...(["l", "r"] as const).flatMap(s => {
      const sign = s === "l" ? 1 : -1;
      return [tack("grip_" + s, [sign * .235, 1.036, .83]), tack("knee_" + s, [sign * .37, 1.05, .48]),
        tack("rest_" + s, [sign * .52, .83, .25]), tack("sole_" + s, [sign * .52, .79, .28])];
    }),
  ],
  ragdoll: { limp: 57, bodies: [
    { bone: "spine_1", mass: 63 }, { bone: "skull", mass: 48, swing: 26, twist: 18 },
    { bone: "jaw", mass: 16, swing: 50, twist: 8 }, { bone: "spine_2", mass: 35, swing: 22, twist: 15 },
    { bone: "spine_3", mass: 24, swing: 28, twist: 15 }, { bone: "spine_4", mass: 12, swing: 33, twist: 17 },
    { bone: "spine_5", mass: 5, swing: 40, twist: 18 },
    ...["caudal_upper", "caudal_lower"].map(bone => ({ bone, mass: 2, swing: 51, twist: 28 })),
    ...["pectoral_l", "pectoral_r"].map(bone => ({ bone, mass: 2.5, swing: 55, twist: 34 })),
  ] },
  regions: ANGLERFISH_REGIONS.map(r => ({ name: r.name, sample: r.colors[0]![0] })),
  materials: { anglerfish: {
    ...(proxy ? { dir: review, base: "proxy_base.png", regions: "proxy_regions.png" } : {
      base: "tex/anglerfish_base.png", normal: "tex/anglerfish_normal.png", packed: "tex/anglerfish_packed.png",
      regions: "tex/anglerfish_mask.png", hurt: "tex/anglerfish_hurt.png", decay: "tex/anglerfish_decay.png",
    }),
    emissive: 1.6, glowRegion: 4,
  } },
  ...(!proxy ? { distanceLods } : {}),
  authoredSurface: !proxy, flat: proxy ? 1 : 4,
  budgets: { triangles: proxy ? [30000, 160, 60] : [8056, 3500, 1400, 500, 160, 60],
    texture: { top: 2048, megabytes: 28, layer: 256 } },
} satisfies CreatureAsset;
