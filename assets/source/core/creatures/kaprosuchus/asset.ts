import { distanceLods } from "./distance.ts";
import { KAPROSUCHUS_REGIONS } from "../../../../../content/creatures/kaprosuchus.ts";
import type { CreatureAsset, SocketSpec, ZoneName } from "../../../../../tools/art/spec.ts";
import { trail } from "../trail_tack.ts";
import gaits from "./gaits.json";

const loops = ["idle", "walk", "trot", "run", "swim", "swim_idle", "swim_sprint", "swim_turn", "swim_ascend", "swim_descend",
  "fall", "carried", "torpor_idle", "impale_hold"];
const once = ["idle_look", "idle_scent", "attack_right", "jump", "attack", "impale_out", "land", "turn", "call", "startled",
  "flinch", "torpor_in", "torpor_out", "torpor_eat", "death"];
const sides = ["l", "r"] as const;
const arms = sides.map(side => ({
  upper: "arm_" + side, lower: "forearm_" + side, end: "hand_" + side, socket: "palm_" + side,
}));
const feet = ["hand_l", "hand_r", "toes_l", "toes_r"];
const legs = sides.map(side => ({
  upper: "thigh_" + side, lower: "shank_" + side, end: "hock_" + side, socket: "foot_" + side,
}));
const trunk = ["pelvis", "chest", "neck_1", "neck_2"];
const tail = Array.from({ length: 6 }, (_, i) => "tail_" + (i + 1));

function fit(zone: ZoneName, on: string) {
  return { zone, on, covers: [on] };
}

function pair(name: string, x: number, y: number, z: number): SocketSpec[] {
  return sides.map((side, i) => ({ name: name + "_" + side, bone: "chest", offset: [i ? -x : x, y - .848, z - .112] }));
}

function cells(names: string[]) {
  return Object.fromEntries(names.map(name => [name, [1, 1, 1] as const]));
}

export default {
  kind: "creature",
  modelCredit: "Tencent HY 3D 3.6 generated the sculpt. SNARK supplied the game mesh, maps, rig, motion and saddle.",
  source: { scripts: ["model.py", "saddle.py", "clips.py"] },
  scale: 1, skeleton: { id: "kaprosuchus", root: "pelvis", bones: 26 },
  clips: [...loops, ...once].map(name => ({ name, source: name, loop: loops.includes(name) })),
  feet,
  ground: { maxStep: .22, maxTilt: 26, probe: .74, legs: [...arms, ...legs] },
  gaits: {
    ...Object.fromEntries(Object.entries(gaits).map(([name, step]) => [name, {
      stride: step.stride, speed: step.speed,
      footfalls: step.plant.map((plant, i) => ({ foot: feet[i]!, plant, lift: (plant + step.duty) % 1 })),
    }])),
    swim: { stride: 2.2, speed: 2.2, stated: "The tail drives the stroke while the legs trail." },
    swim_sprint: { stride: 3.3, speed: 4.5, stated: "The limbs tuck back during the fast stroke." },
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
    { zone: "torso", root: "pelvis", cells: cells(trunk) },
    { zone: "tail", root: "tail_1", cells: cells(tail) },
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
    { name: "head", bone: "head", offset: [0, .17, .261] },
    { name: "mouth", bone: "jaw", offset: [0, -.225, .589] },
    { name: "bite", bone: "head", offset: [0, .073, .754] },
    { name: "grab", bone: "head", offset: [0, -.096, .681] },
    { name: "vent", bone: "pelvis", offset: [0, -.248, -.262] },
    { name: "overhead", bone: "chest", offset: [0, .907, -.13] },
    { name: "seat", bone: "chest", offset: [0, .497, -.184] },
    ...pair("grip", .168, 1.554, .221), ...pair("knee", .474, 1.184, .182),
    ...pair("rest", .603, .836, .059), ...pair("sole", .603, .739, .171),
    ...arms.map(arm => ({ name: arm.socket, bone: arm.end, offset: [0, -.103, .109] as const })),
    ...legs.map((l, i) => ({ name: l.socket, bone: "toes_" + sides[i], offset: [0, -.113, .093] as const })),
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
  regions: KAPROSUCHUS_REGIONS.map(r => ({ name: r.name, sample: r.colors[0][0] })),
  materials: { kaprosuchus: {
    regions: { mask: "tex/kaprosuchus_mask.png", mask2: "tex/kaprosuchus_mask2.png" },
    tops: { normal: 1024, mask: 512, mro: 256 },
    base: "tex/kaprosuchus_base.png", normal: "tex/kaprosuchus_normal.png", packed: "tex/kaprosuchus_packed.png",
    hurt: "tex/kaprosuchus_hurt.png", decay: "tex/kaprosuchus_decay.png",
  } },
  flat: 3, distanceLods,
  preserveBones: ["tail_6", "hand_l", "hand_r", "head", "jaw", "toes_l", "toes_r"],
  budgets: { triangles: [12200, 5220, 2100, 860, 372, 144], texture: { top: 2048, megabytes: 16, layer: 256 } },
  worn: [{
    item: "core:saddle_kaprosuchus", object: "saddle", materials: { tack: trail },
    flat: 2, budgets: { triangles: [2680, 960, 367, 96] },
  }],
} satisfies CreatureAsset;
