import type { CreatureAsset, SocketSpec, Vec3, ZoneName, ZoneSpec } from "../../../../../tools/art/spec.ts";
import { EQUUS_REGIONS } from "../../../../../content/creatures/equus.ts";
import { trail } from "../trail_tack.ts";
import steps from "./gaits.json";

const legs = (["fore","hind"] as const).flatMap(pair => (["l","r"] as const).map(side => ({
  top: pair+"_upper_"+side, upper: pair+"_lower_"+side, lower: pair+"_ankle_"+side, end: pair+"_foot_"+side,
  socket: pair+"_sole_"+side,
  leg: pair === "fore" ? side === "l" ? "armL" : "armR" : side === "l" ? "legL" : "legR",
  hoof: pair === "fore" ? side === "l" ? "handL" : "handR" : side === "l" ? "footL" : "footR",
} as const)));
const tail = ["tail_1","tail_2","tail_3","tail_4"];
const loops = ["idle",...Object.keys(steps),"swim","swim_idle","fall","torpor_idle"];
const once = ["idle_look","idle_graze","attack","attack_right","jump","land","turn","startled","flinch","call",
  "torpor_in","torpor_eat","torpor_out","death"];

function fit(zone: ZoneName, on: string, ...also: string[]): ZoneSpec {
  return { zone, on, covers: [on,...also] };
}

function tack(name: string, [x,y,z]: Vec3): SocketSpec {
  return { name, bone: "chest", offset: [x,y-1.50,z+.16] };
}

function pair(name: string, x: number, y: number, z: number): SocketSpec[] {
  return [tack(name+"_l",[x,y,z]),tack(name+"_r",[-x,y,z])];
}

export default {
  kind: "creature",
  modelCredit: "Tencent HY 3D 3.6 generated the sculpt. SNARK supplied the skin, textures, animations and riding tack.",
  source: { scripts: ["model.py","saddle.py","motions.py"] },
  scale: 1,
  skeleton: { id: "equus", root: "pelvis", bones: 28 },
  clips: [...loops,...once].map(name => ({ name, source: name, loop: loops.includes(name) })),
  feet: legs.map(l => l.end),
  ground: { maxStep: .25, maxTilt: 29, probe: .88, legs },
  gaits: {
    ...Object.fromEntries(Object.entries(steps).map(([name,g]) => [name, {
      stride: g.stride, speed: g.speed,
      footfalls: g.plant.map((plant,i) => ({ foot: legs[i]!.end, plant, lift: (plant+g.duty)%1 })),
    }])),
    swim: { stride: 5.4, stated: "All four hooves paddle underwater." },
  },
  zones: [
    fit("torso","pelvis"), fit("torso","chest"), fit("torso","neck_1"), fit("torso","neck_2"),
    fit("head","head","ear_l","ear_r"), fit("head","jaw"),
    ...tail.map(b => fit("tail",b)),
    ...legs.flatMap(l => [fit(l.leg,l.top),fit(l.leg,l.upper),fit(l.leg,l.lower),fit(l.hoof,l.end)]),
  ],
  hitSurfaces: [
    { zone: "torso", root: "pelvis", cells: { pelvis: [1,1,.44], chest: [1,1,.46], neck_1: [1,1,.4], neck_2: [1,1,.38] } },
    { zone: "head", root: "head", cells: { head: [1,.28,.24], jaw: [1,1,.32], ear_l: [1,1,1], ear_r: [1,1,1] } },
    { zone: "tail", root: "tail_1", cells: Object.fromEntries(tail.map(b => [b,[1,.34,1] as const])) },
    ...legs.flatMap(l => [
      { zone: l.leg, root: l.top, cells: { [l.top]: [1,.27,1] as const, [l.upper]: [1,.26,1] as const, [l.lower]: [1,.26,1] as const } },
      { zone: l.hoof, root: l.end, cells: { [l.end]: [1,1,1] as const } },
    ]),
  ],
  sockets: [
    { name: "head", bone: "head", offset: [0,.017,.204] },
    { name: "mouth", bone: "jaw", offset: [0,-.088,.413] },
    { name: "bite", bone: "head", offset: [0,-.30,.69] },
    { name: "breath_l", bone: "head", offset: [.06,-.184,.707] },
    { name: "breath_r", bone: "head", offset: [-.06,-.184,.707] },
    { name: "kick", bone: "hind_foot_l", offset: [-.305,-.121,.05] },
    { name: "vent", bone: "tail_1", offset: [0,-.315,-.074] },
    tack("overhead",[0,2.73,.06]),
    tack("bare_seat",[0,1.939,-.16]), ...pair("mane",.144,2.036,.204), ...pair("bare",.518,1.387,.061),
    tack("seat",[0,2.015,-.16]), ...pair("grip",.168,2.224,.133), ...pair("knee",.432,1.854,.094),
    ...pair("rest",.558,1.506,.084), ...pair("sole",.558,1.409,.196),
    ...legs.map(l => ({ name: l.socket, bone: l.end, offset: [0,-.17,.043] as const })),
  ],
  breath: ["breath_l", "breath_r"],
  ragdoll: { limp: 30, contacts: ["tail_2","tail_4","neck_2"], bodies: [
    { bone: "pelvis", mass: 170 }, { bone: "chest", mass: 175, swing: 42, twist: 30 },
    { bone: "neck_1", mass: 38, swing: 56, twist: 32 }, { bone: "head", mass: 38, swing: 66, twist: 40 },
    { bone: "tail_1", mass: 5, swing: 60, twist: 42 }, { bone: "tail_3", mass: 3, swing: 44, twist: 44 },
    ...legs.flatMap(l => [{ bone: l.top, mass: 13, swing: 130, twist: 54 },
      { bone: l.upper, mass: 6, swing: 135, twist: 52 }, { bone: l.lower, mass: 3, swing: 143, twist: 52 },
      { bone: l.end, mass: 1, swing: 135, twist: 58 }]),
  ] },
  regions: EQUUS_REGIONS.map(r => ({ name: r.name, sample: r.colors[0]![0] })),
  materials: { equus: {
    tops: { mask: 512, mask2: 512, mro: 512, normal: 1024 },
    base: "tex/base.png", normal: "tex/normal.png", packed: "tex/packed.png",
    regions: { mask: "tex/mask.png", mask2: "tex/mask2.png" },
    hurt: "tex/hurt.png", decay: "tex/decay.png",
  } },
  flat: 3,
  preserveBones: ["ear_l","ear_r","jaw","tail_4",...legs.map(l => l.end)],
  budgets: { triangles: [12000,5100,2110,830,360,136], texture: { top: 2048, megabytes: 18, layer: 256 } },
  worn: [{ item: "core:saddle_equus", object: "saddle", materials: { tack: trail }, flat: 2,
    budgets: { triangles: [2920,944,368,110] } }],
} satisfies CreatureAsset;
