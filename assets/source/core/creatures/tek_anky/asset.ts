import { ANKY_HULL } from "../../../../../shared/anim/rigs.ts";
import type { CreatureAsset, ZoneSpec } from "../../../../../tools/art/spec.ts";
import { ankyDistance } from "./distance.ts";
import { ANKY_FINISHES } from "../../../../../content/creatures/tek_anky.ts";

const legs = ["front_l","back_r","front_r","back_l"];
const feet = legs.map(key => key + "_foot");
const gait = (stride: number, duty: number) => ({ stride, footfalls: feet.map((foot,i) => {
  const plant = [0,.08,.50,.58][i]!;
  return { foot, plant, lift: (plant+duty)%1 };
}) });
const zones: ZoneSpec[] = [
  { zone: "torso", on: "hull", covers: ["hull"], ...ANKY_HULL },
  ...["neck","head","jaw"].map(on => ({ zone: "head" as const, on, covers: [on] })),
  ...Array.from({ length: 5 }, (_,i) => ({ zone: "tail" as const, on: "tail_"+(i+1), covers: ["tail_"+(i+1)] })),
  ...legs.flatMap(key => ["upper","shin","foot"].map(part => ({ zone: key.endsWith("l") ? "legL" as const : "legR" as const,
    on: key+"_"+part, covers: [key+"_"+part] }))),
];
const looped = new Set(["idle","walk","run","swim","swim_idle","torpor_idle","fall"]);
const tack = (name: string, x: number, y: number, z: number) => ({
  name, bone: "hull", offset: [x,y-1.18,z+.34] as [number,number,number],
});

export default {
  kind: "creature", modelCredit: "SNARK designed and animated this mechanical Ankylosaurus.",
  source: { scripts: ["rig.py","model.py","clips.py"] }, scale: 1,
  skeleton: { id: "tek_anky", root: "hull", bones: 21 },
  regions: ANKY_FINISHES.map(r => ({ name: r.name, sample: r.colors[0][0] })),
  materials: {
    carapace: { base: "tex/shell_base.png", normal: "tex/shell_normal.png", height: "tex/shell_height.png",
      packed: "tex/shell_packed.png", regions: { mask: "tex/shell_mask.png" } },
    signals: { tint: [.98,.32,.035], emissive: 1.6, indicator: true, flat: [247,133,48] },
  },
  zones, feet, sockets: [
    tack("seat",0,1.89,.04), tack("overhead",0,2.38,.18), tack("vent",0,1,-1.28),
    { name: "head", bone: "head", offset: [0,.12,.32] },
    { name: "mouth", bone: "jaw", offset: [0,-.008,.65] },
    { name: "club_contact", bone: "tail_5", offset: [-.78,.026,-.40] },
    ...["l","r"].flatMap((side,i) => {
      const s = 1-2*i;
      return [tack("grip_"+side,s*.23,2.08,.56), tack("knee_"+side,s*.39,1.69,.58),
        tack("rest_"+side,s*.48,1.36,.51), tack("sole_"+side,s*.48,1.263,.62)];
    }),
    ...feet.map(bone => ({ name: bone, bone, offset: [0,-.185,.19] as [number,number,number] })),
  ],
  clips: ["idle","idle_look","walk","run","turn","club","attack","swim","swim_idle","call","flinch",
    "startled","fall","land","torpor_in","torpor_idle","torpor_eat","torpor_out","death"]
    .map(name => ({ name, source: name, loop: looped.has(name) })),
  gaits: { walk: gait(.92,.64), run: gait(1.10,.54), swim: { stride: 1.96, stated: "The legs paddle with no planted contact." } },
  ground: { maxTilt: 37, maxStep: .44, probe: 2, legs: legs.map(key => ({
    upper: key+"_upper", lower: key+"_shin", end: key+"_foot", socket: key+"_foot",
  })) },
  ragdoll: { limp: 38, bodies: [{ bone: "hull", mass: .74 },{ bone: "head", mass: .07, swing: 35, twist: 30 },
    { bone: "tail_1", mass: .06, swing: 42, twist: 25 },{ bone: "tail_3", mass: .05, swing: 40, twist: 25 },
    { bone: "tail_5", mass: .08, swing: 40, twist: 25 }] },
  budgets: { triangles: [16000,7000,3500,1300,550,230,105], texture: { top: 1024, megabytes: 18 } },
  authoredSurface: true, distanceLods: ankyDistance, flat: 3, preserveBones: ["tail_5","jaw",...feet],
} satisfies CreatureAsset;
