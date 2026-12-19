import { GIGA_REGIONS } from "../../../../../content/creatures/giga.ts";
import type { CreatureAsset, SocketSpec, ZoneName } from "../../../../../tools/art/spec.ts";
import { trail } from "../trail_tack.ts";
import gaits from "./gaits.json";

const loops = ["idle", "walk", "trot", "run", "swim", "swim_idle", "fall", "carried", "torpor_idle"];
const once = ["idle_look", "idle_scent", "attack", "land", "turn", "roar", "rage", "call", "startled", "flinch",
  "torpor_in", "torpor_out", "torpor_eat", "death"];
const sides = ["l", "r"] as const;
const legs = sides.map(side => ({
  upper: "thigh_" + side, lower: "shank_" + side, end: "hock_" + side, socket: "foot_" + side,
}));
const trunk = ["pelvis", "chest", "neck_1", "neck_2"];
const tail = Array.from({ length: 6 }, (_, i) => "tail_" + (i + 1));

function fit(zone: ZoneName, on: string) {
  return { zone, on, covers: [on] };
}

function tack(name: string, x: number, y: number, z: number): SocketSpec {
  return { name, bone: "chest", offset: [x, y - 5.05, z - 1.7] };
}

function pair(name: string, x: number, y: number, z: number) {
  return [tack(name + "_l", x, y, z), tack(name + "_r", -x, y, z)];
}

function cells(names: string[]) {
  return Object.fromEntries(names.map(name => [name, [1, 1, 1] as const]));
}

export default {
  kind: "creature",
  modelCredit: "Tencent HY 3D 3.6 generated the sculpt. SNARK supplied the game mesh, maps, rig, motion and saddle.",
  source: { scripts: ["model.py", "saddle.py", "clips.py"] },
  scale: 1, skeleton: { id: "giga", root: "pelvis", bones: 26 },
  clips: [...loops, ...once].map(name => ({ name, source: name, loop: loops.includes(name) })),
  feet: ["toes_l", "toes_r"],
  ground: { maxStep: .74, maxTilt: 20, probe: 2.5, legs },
  gaits: {
    ...Object.fromEntries(Object.entries(gaits).map(([name, step]) => [name, {
      stride: step.stride, speed: step.speed,
      footfalls: sides.map((s, i) => ({ foot: "toes_" + s, plant: i / 2, lift: (i / 2 + step.duty) % 1 })),
    }])),
    swim: { stride: 4.693, speed: 3.2, stated: "The legs kick clear of the bottom." },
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
    { zone: "head", root: "head", cells: { head: [1, 1, .46], jaw: [1, 1, .42] } },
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
    { name: "head", bone: "head", offset: [0, .68, .99] },
    { name: "mouth", bone: "jaw", offset: [0, -1.49, 3.06] },
    { name: "bite", bone: "head", offset: [0, -.22, 3.08] },
    { name: "vent", bone: "pelvis", offset: [0, -1.57, -1.2] },
    { name: "overhead", bone: "chest", offset: [0, 3.61, .29] },
    tack("seat", 0, 6.928, 3.04), ...pair("grip", .179, 7.134, 3.331), ...pair("knee", .441, 6.862, 3.342),
    ...pair("rest", .681, 6.669, 3.203), ...pair("sole", .681, 6.584, 3.321),
    ...legs.map((l, i) => ({ name: l.socket, bone: "toes_" + sides[i], offset: [0, -.388, .39] as const })),
  ],
  ragdoll: { limp: 38, bodies: [
    { bone: "pelvis", mass: 5577 }, { bone: "chest", mass: 3510, swing: 25, twist: 20 },
    { bone: "neck_2", mass: 741, swing: 55, twist: 31 }, { bone: "head", mass: 468, swing: 82, twist: 43 },
    { bone: "tail_1", mass: 936, swing: 35, twist: 24 }, { bone: "tail_3", mass: 468, swing: 43, twist: 30 },
    { bone: "tail_5", mass: 195, swing: 55, twist: 34 },
    ...sides.flatMap(side => [
      { bone: "thigh_" + side, mass: 1248, swing: 101, twist: 65 },
      { bone: "shank_" + side, mass: 624, swing: 112, twist: 61 },
      { bone: "hock_" + side, mass: 273, swing: 112, twist: 68 },
    ]),
  ] },
  regions: GIGA_REGIONS.map(r => ({ name: r.name, sample: r.colors[0][0] })),
  materials: { giga: {
    regions: { mask: "tex/mask.png", mask2: "tex/mask2.png" },
    tops: { normal: 1024, mask: 512, mask2: 512, mro: 512 },
    base: "tex/base.png", normal: "tex/normal.png", packed: "tex/packed.png",
    hurt: "tex/hurt.png", decay: "tex/decay.png",
  } },
  flat: 3,
  preserveBones: ["tail_6", "hand_l", "hand_r", "head", "toes_l", "toes_r"],
  budgets: { triangles: [16800, 6800, 2760, 1190, 590, 288], texture: { top: 2048, megabytes: 18, layer: 256 } },
  worn: [{
    item: "core:saddle_giga", object: "saddle", materials: { tack: trail },
    flat: 2, budgets: { triangles: [5200, 1580, 410, 96] },
  }],
} satisfies CreatureAsset;
