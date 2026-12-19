import type { CreatureAsset, ZoneName, ZoneSpec } from "../../../../../tools/art/spec.ts";
import { HYAENODON_REGIONS } from "../../../../../content/creatures/hyaenodon.ts";
import { trail } from "../trail_tack.ts";
import steps from "./gaits.json";

const legs = (["fore","hind"] as const).flatMap(pair => (["l","r"] as const).map(side => ({
  top: pair+"_upper_"+side, upper: pair+"_lower_"+side, lower: pair+"_ankle_"+side, end: pair+"_foot_"+side,
  socket: pair+"_sole_"+side,
  leg: pair === "fore" ? side === "l" ? "armL" : "armR" : side === "l" ? "legL" : "legR",
  paw: pair === "fore" ? side === "l" ? "handL" : "handR" : side === "l" ? "footL" : "footR",
} as const)));
const tail = ["tail_1","tail_2","tail_3","tail_4"];
const loops = ["idle",...Object.keys(steps),"swim","swim_idle","fall","torpor_idle"];
const once = ["idle_look","idle_graze","attack","jump","land","turn","startled","flinch","call",
  "torpor_in","torpor_eat","torpor_out","death"];

function fit(zone: ZoneName, on: string, ...also: string[]): ZoneSpec {
  return { zone, on, covers: [on,...also] };
}

export default {
  kind: "creature",
  modelCredit: "Tencent HY 3D 3.6 generated the sculpt. SNARK supplied the skin, textures, animations and panniers.",
  source: { scripts: ["model.py","pack.py","motions.py"] },
  scale: 1,
  skeleton: { id: "hyaenodon", root: "pelvis", bones: 28 },
  clips: [...loops,...once].map(name => ({ name, source: name, loop: loops.includes(name) })),
  feet: legs.map(l => l.end),
  ground: { maxStep: .14, maxTilt: 29, probe: .38, legs },
  gaits: {
    ...Object.fromEntries(Object.entries(steps).map(([name,g]) => [name, {
      stride: g.stride, speed: g.speed,
      footfalls: g.plant.map((plant,i) => ({ foot: legs[i]!.end, plant, lift: (plant+g.duty)%1 })),
    }])),
    swim: { stride: 2.4, stated: "All four paws paddle underwater." },
  },
  zones: [
    fit("torso","pelvis"), fit("torso","chest"), fit("torso","neck_1"), fit("torso","neck_2"),
    fit("head","head","ear_l","ear_r"),
    { ...fit("head","jaw"), a: [0,-.036,-.006], b: [0,-.024,.15], radius: .048 },
    ...tail.map(b => fit("tail",b)),
    ...legs.flatMap(l => [fit(l.leg,l.top),fit(l.leg,l.upper),fit(l.leg,l.lower),fit(l.paw,l.end)]),
  ],
  hitSurfaces: [
    { zone: "torso", root: "pelvis", cells: { pelvis: [1,1,.44], chest: [1,1,.46], neck_1: [1,1,.4], neck_2: [1,1,.38] } },
    { zone: "head", root: "head", cells: { head: [1,.28,.24], jaw: [1,1,.32], ear_l: [1,1,1], ear_r: [1,1,1] } },
    { zone: "tail", root: "tail_1", cells: Object.fromEntries(tail.map(b => [b,[1,.34,1] as const])) },
    ...legs.flatMap(l => [
      { zone: l.leg, root: l.top, cells: { [l.top]: [1,.27,1] as const, [l.upper]: [1,.26,1] as const, [l.lower]: [1,.26,1] as const } },
      { zone: l.paw, root: l.end, cells: { [l.end]: [1,1,1] as const } },
    ]),
  ],
  sockets: [
    { name: "head", bone: "head", offset: [0,.043,.163] },
    { name: "mouth", bone: "jaw", offset: [0,.013,.183] },
    { name: "bite", bone: "head", offset: [0,-.075,.317] },
    { name: "breath_l", bone: "head", offset: [.027,-.028,.371] },
    { name: "breath_r", bone: "head", offset: [-.027,-.028,.371] },
    { name: "vent", bone: "tail_1", offset: [0,-.088,-.021] },
    { name: "overhead", bone: "chest", offset: [0,.55,.139] },
    ...legs.map(l => ({ name: l.socket, bone: l.end, offset: [0,-.064,.033] as const })),
  ],
  breath: ["breath_l", "breath_r"],
  ragdoll: { limp: 30, contacts: ["tail_2","tail_4","neck_2"], bodies: [
    { bone: "pelvis", mass: 19 }, { bone: "chest", mass: 20, swing: 42, twist: 30 },
    { bone: "neck_1", mass: 4, swing: 56, twist: 32 }, { bone: "head", mass: 4, swing: 66, twist: 40 },
    { bone: "tail_1", mass: 0.7, swing: 60, twist: 42 }, { bone: "tail_3", mass: 0.38, swing: 44, twist: 44 },
    ...legs.flatMap(l => [{ bone: l.top, mass: 2, swing: 130, twist: 54 },
      { bone: l.upper, mass: 0.7, swing: 135, twist: 83 }, { bone: l.lower, mass: 0.38, swing: 157, twist: 52 },
      { bone: l.end, mass: 0.17, swing: 135, twist: 58 }]),
  ] },
  regions: HYAENODON_REGIONS.map(r => ({ name: r.name, sample: r.colors[0]![0] })),
  materials: { hyaenodon: {
    tops: { mask: 512, mask2: 512, mro: 512, normal: 1024 },
    base: "tex/base.png", normal: "tex/normal.png", packed: "tex/packed.png",
    regions: { mask: "tex/mask.png", mask2: "tex/mask2.png" },
    hurt: "tex/hurt.png", decay: "tex/decay.png",
  } },
  flat: 3,
  preserveBones: ["ear_l","ear_r","jaw","tail_4",...legs.map(l => l.end)],
  budgets: { triangles: [8400,3560,1420,640,265,108], texture: { top: 2048, megabytes: 18, layer: 256 } },
  worn: [{ item: "core:meat_pack", object: "pack", materials: { tack: trail }, flat: 2,
    budgets: { triangles: [2100,716,294,94] } }],
} satisfies CreatureAsset;
