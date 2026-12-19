import { distanceLods } from "./distance.ts";
import { KENTROSAURUS_REGIONS } from "../../../../../content/creatures/kentrosaurus.ts";
import type { CreatureAsset, ZoneName } from "../../../../../tools/art/spec.ts";
import gaits from "./gaits.json";

const loops = ["idle", "walk", "trot", "run", "swim", "swim_idle", "fall", "carried", "torpor_idle"];
const once = ["idle_look", "idle_graze", "attack_right", "attack", "impale_in", "impale_hold", "impale_out",
  "land", "turn", "call", "startled", "flinch", "torpor_in", "torpor_out", "torpor_eat", "death"];
const sides = ["l", "r"] as const;
const arms = sides.map(side => ({
  upper: "arm_" + side, lower: "forearm_" + side, end: "hand_" + side, socket: "palm_" + side,
}));
const feet = ["hand_l", "hand_r", "toes_l", "toes_r"];
const legs = sides.map(side => ({
  upper: "thigh_" + side, lower: "shank_" + side, end: "hock_" + side, socket: "foot_" + side,
}));
const trunk = ["pelvis", "chest", "neck_1", "neck_2"];
const tail = Array.from({ length: 7 }, (_, i) => "tail_" + (i + 1));

function fit(zone: ZoneName, on: string) {
  return { zone, on, covers: [on] };
}

function cells(names: string[]) {
  return Object.fromEntries(names.map(name => [name, [1, 1, 1] as const]));
}

export default {
  kind: "creature",
  modelCredit: "Tencent HY 3D 3.6 generated the sculpt. SNARK supplied the game mesh, maps, rig and motion.",
  source: { scripts: ["model.py", "clips.py"] },
  scale: 1, skeleton: { id: "kentrosaurus", root: "pelvis", bones: 27 },
  clips: [...loops, ...once].map(name => ({ name, source: name, loop: loops.includes(name) })),
  feet,
  ground: { maxStep: .22, maxTilt: 26, probe: .74, legs: [...arms, ...legs] },
  gaits: {
    ...Object.fromEntries(Object.entries(gaits).map(([name, step]) => [name, {
      stride: step.stride, speed: step.speed,
      footfalls: step.plant.map((plant, i) => ({ foot: feet[i]!, plant, lift: (plant + step.duty) % 1 })),
    }])),
    swim: { stride: 3.2, speed: 3, stated: "All four feet paddle clear of the bottom." },
  },
  zones: [
    ...trunk.map(name => fit("torso", name)), fit("head", "head"), fit("head", "jaw"),
    ...tail.map(name => fit("tail", name)),
    ...sides.flatMap((side, i) => {
      const s = side === "l" ? "L" : "R", leg = legs[i]!;
      return [
        fit(`arm${s}`, "arm_" + side), fit(`arm${s}`, "forearm_" + side), fit(`hand${s}`, "hand_" + side),
        fit(`leg${s}`, leg.upper), fit(`leg${s}`, leg.lower), fit(`leg${s}`, leg.end), fit(`foot${s}`, "toes_" + side),
      ];
    }),
  ],
  hitSurfaces: [
    { zone: "torso", root: "pelvis", cells: Object.fromEntries(trunk.map(name => [name, [.33, .34, .36] as const])) },
    { zone: "tail", root: "tail_1", cells: Object.fromEntries(tail.map(name => [name, [.275, .27, .375] as const])) },
    { zone: "head", root: "head", cells: { head: [1, 1, .29], jaw: [1, 1, .22] } },
    ...sides.flatMap((side, i) => {
      const s = side === "l" ? "L" : "R", leg = legs[i]!;
      return [
        { zone: `leg${s}` as const, root: leg.upper, cells: cells([leg.upper, leg.lower, leg.end]) },
        { zone: `foot${s}` as const, root: "toes_" + side, cells: cells(["toes_" + side]) },
        { zone: `arm${s}` as const, root: "arm_" + side, cells: cells(["arm_" + side, "forearm_" + side]) },
        { zone: `hand${s}` as const, root: "hand_" + side, cells: cells(["hand_" + side]) },
      ];
    }),
  ],
  sockets: [
    { name: "head", bone: "head", offset: [0, .052, .157] },
    { name: "mouth", bone: "jaw", offset: [0, -.064, .163] },
    { name: "bite", bone: "head", offset: [0, -.083, .39] },
    { name: "tail_tip", bone: "tail_7", offset: [0, .004, -.46] },
    { name: "impale", bone: "tail_6", offset: [.263, .121, -.461] },
    { name: "vent", bone: "pelvis", offset: [0, -.42, -.319] },
    { name: "overhead", bone: "chest", offset: [0, 1.47, -.31] },
    ...arms.map(arm => ({ name: arm.socket, bone: arm.end, offset: [0, -.103, .076] as const })),
    ...legs.map((l, i) => ({ name: l.socket, bone: "toes_" + sides[i], offset: [0, -.128, .087] as const })),
  ],
  ragdoll: { limp: 38, bodies: [
    { bone: "pelvis", mass: 143 }, { bone: "chest", mass: 90, swing: 25, twist: 20 },
    { bone: "neck_2", mass: 19, swing: 72, twist: 31 }, { bone: "head", mass: 12, swing: 82, twist: 43 },
    { bone: "tail_1", mass: 24, swing: 35, twist: 24 }, { bone: "tail_3", mass: 12, swing: 43, twist: 30 },
    { bone: "tail_5", mass: 5, swing: 55, twist: 34 },
    ...sides.flatMap(side => [
      { bone: "arm_" + side, mass: 14, swing: 96, twist: 83 },
      { bone: "forearm_" + side, mass: 9, swing: 106, twist: 68 },
      { bone: "thigh_" + side, mass: 32, swing: 101, twist: 65 },
      { bone: "shank_" + side, mass: 16, swing: 112, twist: 61 },
      { bone: "hock_" + side, mass: 7, swing: 112, twist: 68 },
    ]),
  ] },
  regions: KENTROSAURUS_REGIONS.map(r => ({ name: r.name, sample: r.colors[0][0] })),
  materials: { kentrosaurus: {
    regions: { mask: "tex/kentrosaurus_mask.png", mask2: "tex/kentrosaurus_mask2.png" },
    tops: { normal: 1024, mask: 512, mro: 256 },
    base: "tex/kentrosaurus_base.png", normal: "tex/kentrosaurus_normal.png", packed: "tex/kentrosaurus_packed.png",
    hurt: "tex/kentrosaurus_hurt.png", decay: "tex/kentrosaurus_decay.png",
  } },
  flat: 3, distanceLods,
  preserveBones: ["tail_7", "tail_6", "hand_l", "hand_r", "head", "jaw", "toes_l", "toes_r"],
  budgets: { triangles: [13400, 5920, 2490, 1040, 434, 184], texture: { top: 2048, megabytes: 16, layer: 256 } },
} satisfies CreatureAsset;
