import { distanceLods } from "./distance.ts";
import { DIMORPH_REGIONS } from "../../../../../content/creatures/dimorph.ts";
import type { CreatureAsset, ZoneName } from "../../../../../tools/art/spec.ts";
import gaits from "./gaits.json";

const loops = ["idle", "walk", "run", "swim", "swim_idle", "fall", "carried", "held",
  "hover", "fly", "fly_fast", "glide", "dive", "torpor_fall", "torpor_idle"];
const once = ["idle_look", "idle_groom", "attack", "land", "turn", "call", "startled", "flinch", "death",
  "take_off", "attack_air", "torpor_in", "torpor_eat", "torpor_out", "death_air"];
const sides = ["l", "r"] as const;
const legs = sides.map(s => ({
  upper: "leg_" + s, lower: "hock_" + s, end: "toes_" + s, socket: "foot_" + s, height: .021,
}));

function fit(zone: ZoneName, on: string) {
  return { zone, on, covers: [on] };
}

export default {
  kind: "creature",
  modelCredit: "Tencent HY 3D 3.6 generated the sculpt. SNARK supplied the game mesh, maps, rig and motion.",
  source: { scripts: ["model.py", "clips.py"] },
  scale: 1, jointMotion: true, skeleton: { id: "dimorph", root: "pelvis", bones: 23 },
  clips: [...loops, ...once].map(name => ({ name, source: name, loop: loops.includes(name) })),
  feet: legs.map(l => l.end),
  ground: { maxStep: .06, maxTilt: 23, probe: .2, legs },
  gaits: {
    ...Object.fromEntries(Object.entries(gaits).map(([name, gait]) => [name, {
      stride: gait.stride, speed: gait.speed,
      footfalls: legs.map((leg, i) => ({ foot: leg.end, plant: i / 2, lift: i / 2 + gait.duty })),
    }])),
    fly: { stride: 2.4, stated: "One downstroke and recovery at cruising speed." },
    fly_fast: { stride: 4, stated: "One swept wingbeat at sprint speed." },
    swim: { stride: 1, stated: "The feet paddle without ground contact." },
  },
  zones: [
    fit("torso", "pelvis"), fit("torso", "chest"), fit("torso", "neck"), fit("head", "head"), fit("head", "jaw"),
    { ...fit("tail", "tail_1"), a: [0, .003, 0], b: [0, .003, -.164], radius: .019 },
    { ...fit("tail", "tail_2"), a: [0, 0, 0], b: [0, 0, -.201], radius: .011 },
    { ...fit("tail", "tail_3"), a: [0, 0, 0], b: [0, 0, -.206], radius: .008 },
    { ...fit("tail", "tail_4"), a: [0, 0, 0], b: [0, 0, -.181], radius: .006 },
    ...sides.flatMap((side, i) => {
      const s = side === "l" ? "L" : "R", leg = legs[i]!;
      return [
        fit(`arm${s}`, "arm_" + side), fit(`arm${s}`, "elbow_" + side),
        fit(`hand${s}`, "wrist_" + side), fit(`hand${s}`, "tips_" + side),
        fit(`leg${s}`, leg.upper), fit(`leg${s}`, leg.lower), fit(`foot${s}`, leg.end),
      ];
    }),
  ],
  hitSurfaces: [
    { zone: "torso", root: "pelvis", cells: { pelvis: [1, 1, 1], chest: [1, 1, 1], neck: [1, 1, 1] } },
    { zone: "head", root: "head", cells: { head: [1, 1, .17], jaw: [1, 1, 1] } },
    ...sides.flatMap((side, i) => {
      const s = side === "l" ? "L" : "R";
      const arm = "arm_" + side, elbow = "elbow_" + side, wrist = "wrist_" + side, tips = "tips_" + side;
      const cell = [1, 1, 1] as const, leg = legs[i]!;
      return [
        { zone: `leg${s}` as const, root: leg.upper, cells: { [leg.upper]: cell, [leg.lower]: cell } },
        { zone: `foot${s}` as const, root: leg.end, cells: { [leg.end]: cell } },
        { zone: `arm${s}` as const, root: arm, cells: { [arm]: cell, [elbow]: cell } },
        { zone: `hand${s}` as const, root: wrist, cells: { [wrist]: [.174, 1, .119] as const, [tips]: [.18, 1, 1] as const } },
      ];
    }),
  ],
  sockets: [
    { name: "head", bone: "head", offset: [0, .036, .097] },
    { name: "mouth", bone: "jaw", offset: [0, -.061, .168] },
    { name: "vent", bone: "pelvis", offset: [0, -.041, -.057] },
    { name: "overhead", bone: "pelvis", offset: [0, .37, 0] },
    { name: "bite", bone: "head", offset: [0, -.007, .194] },
    { name: "hold_point", bone: "chest", offset: [0, -.07, -.035] },
    { name: "carry_point", bone: "chest", offset: [0, .065, 0] },
    ...legs.map(l => ({ name: l.socket, bone: l.end, offset: [0, -l.height, 0] as const })),
  ],
  ragdoll: { limp: 26, bodies: [
    { bone: "pelvis", mass: 1.8 }, { bone: "chest", mass: .9, swing: 52, twist: 35 },
    { bone: "head", mass: .4, swing: 150, twist: 68 },
    { bone: "tail_1", mass: .3, swing: 65, twist: 45 },
    ...sides.map(s => ({ bone: "arm_" + s, mass: .3, swing: 135, twist: 112 })),
  ] },
  regions: DIMORPH_REGIONS.map(r => ({ name: r.name, sample: r.colors[0][0] })),
  materials: { dimorph: {
    regions: { mask: "tex/dimorph_dyes1.png", mask2: "tex/dimorph_dyes2.png" },
    tops: { normal: 512, mask: 512, mro: 256 },
    base: "tex/dimorph_base.png", normal: "tex/dimorph_normal.png",
    packed: "tex/dimorph_packed.png", hurt: "tex/dimorph_hurt.png", decay: "tex/dimorph_decay.png",
  } },
  flat: 2, distanceLods,
  preserveBones: ["tail_4", "tips_l", "tips_r"],
  budgets: { triangles: [4250, 1790, 650, 285, 64], texture: { top: 1024, megabytes: 10, layer: 256 } },
} satisfies CreatureAsset;
