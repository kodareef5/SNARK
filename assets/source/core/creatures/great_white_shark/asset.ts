import { GREAT_WHITE_REGIONS } from "../../../../../content/creatures/great_white_shark.ts";
import type { CreatureAsset, Vec3, ZoneName, ZoneSpec } from "../../../../../tools/art/spec.ts";
import { distanceLods } from "./distance.ts";
import { armorDistance } from "./tek-distance.ts";
import { clips, gaits } from "./motion.ts";

function capsule(zone: ZoneName, on: string, a: Vec3, b: Vec3, radius: number): ZoneSpec {
  return { zone, on, a, b, radius };
}

const chest = [0, 1.228, .780] as const;
function tack(name: string, x: number, y: number, z: number) {
  return { name, bone: "chest", offset: [x, y - chest[1], z - chest[2]] as Vec3 };
}

export default {
  kind: "creature",
  modelCredit: "Great White Shark by Mateus Schwaab (https://sketchfab.com/3d-models/great-white-shark-26553d5c257d47cdae217c269fb3da6c), CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). SNARK refit, saddle, materials and animation.",
  source: { scripts: ["rig.py", "model.py", "saddle.py", "tek_saddle.py", "clips.py"] },
  skeleton: { id: "great_white_shark", root: "body", bones: 15 },
  scale: 1,
  zones: [
    capsule("torso","body",[0,-.04,-.30],[0,-.04,.59],.36),
    capsule("torso","chest",[0,-.04,-.15],[0,-.08,.71],.415),
    // One capsule a bone: its round end reaches the snout's tip.
    capsule("head","skull",[0,-.04,-.20],[0,.03,.50],.238),
    capsule("head","jaw",[0,-.01,.02],[0,-.04,.36],.141),
    capsule("torso","dorsal",[0,.05,.0],[0,.425,-.18],.067),
    capsule("tail","tail_1",[0,-.025,-.04],[0,.006,-.81],.252),
    capsule("tail","tail_2",[0,0,.04],[0,0,-.39],.131),
    capsule("tail","tail_3",[0,0,.03],[0,0,-.23],.073),
    capsule("tail","caudal",[0,0,.02],[0,0,-.22],.068),
    capsule("tail","caudal_upper",[0,0,0],[0,.595,-.455],.065),
    capsule("tail","caudal_lower",[0,0,0],[0,-.423,-.330],.065),
    ...(["l","r"] as const).flatMap(side => {
      const s = side === "l" ? 1 : -1;
      return [
        capsule(side === "l" ? "armL" : "armR","pectoral_"+side,[s*.03,-.02,.02],[s*.82,-.80,-.25],.086),
        capsule(side === "l" ? "legL" : "legR","pelvic_"+side,[0,-.01,0],[s*.07,-.17,-.15],.051),
      ];
    }),
  ],
  sockets: [
    tack("seat",0,1.745,.995), tack("overhead",0,2.48,.11),
    { name:"head", bone:"skull", offset:[0,.142,.30] },
    { name:"bite", bone:"jaw", offset:[0,.004,.463] },
    { name:"mouth", bone:"jaw", offset:[0,-.013,.411] },
    { name:"vent", bone:"tail_1", offset:[0,-.33,-.25] },
    ...(["l","r"] as const).flatMap(side => {
      const s = side === "l" ? 1 : -1;
      return [tack("grip_"+side,s*.265,1.825,1.795), tack("rest_"+side,s*.525,1.395,.518),
        tack("sole_"+side,s*.525,1.330,.638), tack("knee_"+side,s*.445,1.555,1.09),
        tack("plasma_"+side,s*.514,1.245,1.880)];
    }),
  ],
  regions: GREAT_WHITE_REGIONS.map(r => ({ name:r.name, sample:r.colors[0]![0] })),
  materials: { white_shark_skin: { base:"tex/skin_base.png", normal:"tex/skin_normal.png", packed:"tex/skin_mro.png",
    regions:{ mask:"tex/skin_mask.png", mask2:"tex/skin_mask2.png" }, hurt:"tex/skin_hurt.png", decay:"tex/skin_decay.png" } },
  clips, gaits, feet: [],
  ragdoll: { limp:48, bodies:[
    {bone:"body",mass:.36}, {bone:"chest",mass:.17,swing:16,twist:7}, {bone:"skull",mass:.10,swing:10,twist:6},
    {bone:"jaw",mass:.025,swing:27,twist:4}, {bone:"tail_1",mass:.12,swing:17,twist:7},
    {bone:"tail_2",mass:.075,swing:26,twist:8}, {bone:"tail_3",mass:.045,swing:32,twist:9},
    {bone:"caudal",mass:.04,swing:29,twist:8}, {bone:"caudal_upper",mass:.015,swing:12,twist:9},
    {bone:"caudal_lower",mass:.015,swing:12,twist:9}, {bone:"pectoral_l",mass:.0175,swing:16,twist:7},
    {bone:"pectoral_r",mass:.0175,swing:16,twist:7},
  ] },
  preserveBones: ["caudal_upper", "caudal_lower", "dorsal", "pectoral_l", "pectoral_r"],
  distanceLods, flat: 4,
  budgets: { triangles:[24000,7600,2900,1150,600,265,105], texture:{ top:2048, megabytes:43, layer:256 } },
  worn: [{item:"core:saddle_great_white_shark",object:"saddle",materials:{shark_tack:{
    base:"tex/tack_base.png",normal:"tex/tack_normal.png",packed:"tex/tack_mro.png",tops:{normal:64}}},
    flat:3,budgets:{triangles:[11700,3300,1150,530,250,110,54]}},
    { item: "core:saddle_great_white_shark_tek", object: "saddle_tek",
      materials: {
        tek_shark_shell: {base:"tex/tek_base.png",normal:"tex/tek_normal.png",packed:"tex/tek_mro.png"},
        tek_shark_optic: {tint:[.015,.62,.92],emissive:1.65,indicator:true,flat:[40,211,246]},
      },
      flat: 3, distanceLods: armorDistance, budgets: {triangles:[25000,9200,4900,1600,780,490,215]},
    }],
} satisfies CreatureAsset;
