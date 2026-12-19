import { distanceLods } from "./distance.ts";
import { GALLIMIMUS_REGIONS } from "../../../../../content/creatures/gallimimus.ts";
import type { CreatureAsset, SocketSpec, ZoneName } from "../../../../../tools/art/spec.ts";
import { trail } from "../trail_tack.ts";
import gaits from "./gaits.json";
import riders from "./riders.json";

const loops = ["idle", "walk", "trot", "run", "swim", "swim_idle", "fall", "carried", "torpor_idle"];
const once = ["idle_look", "idle_scent", "attack", "land", "turn", "call", "startled", "flinch",
  "torpor_in", "torpor_out", "torpor_eat", "death"];
const sides = ["l", "r"] as const;
const legs = sides.map(side => ({
  upper: "thigh_" + side, lower: "shank_" + side, end: "hock_" + side, socket: "foot_" + side,
}));
const trunk = ["pelvis", "chest", "neck_1", "neck_2", "neck_3", "neck_4"];
const tail = Array.from({ length: 6 }, (_, i) => "tail_" + (i + 1));

function fit(zone: ZoneName, on: string) {
  return { zone, on, covers: [on] };
}

function contacts({ prefix, seat, grip, knee, sole }: typeof riders[number]): SocketSpec[] {
  const facing = prefix === "rear_" ? -1 : 1;
  const seatSocket = (name: string, side: number, p: number[]): SocketSpec => ({
    name: prefix + name, bone: "chest",
    offset: [p[0]! * side * facing, seat[1]! + p[1]! - 2.34, seat[2]! + p[2]! * facing - .57],
  });
  const rest = [sole[0]!, sole[1]! + .085, sole[2]! - .118];
  return [seatSocket("seat", 0, [0, 0, 0]), ...Object.entries({ grip, knee, sole, rest }).flatMap(([name, p]) => [
    seatSocket(name + "_l", 1, p), seatSocket(name + "_r", -1, p),
  ])];
}

function cells(names: string[]) {
  return Object.fromEntries(names.map(name => [name, [1, 1, 1] as const]));
}

export default {
  kind: "creature",
  modelCredit: "Tencent HY 3D 3.6 generated the sculpt. SNARK supplied the game mesh, maps, rig, motion and saddle.",
  source: { scripts: ["model.py", "clips.py"] },
  scale: 1, skeleton: { id: "gallimimus", root: "pelvis", bones: 28 },
  clips: [...loops, ...once].map(name => ({ name, source: name, loop: loops.includes(name) })),
  feet: ["toes_l", "toes_r"],
  ground: { maxStep: .36, maxTilt: 22, probe: 1.1, legs },
  gaits: {
    ...Object.fromEntries(Object.entries(gaits).map(([name, step]) => [name, {
      stride: step.stride, speed: step.speed,
      footfalls: sides.map((s, i) => ({ foot: "toes_" + s, plant: i / 2, lift: (i / 2 + step.duty) % 1 })),
    }])),
    swim: { stride: 5.2, speed: 6, stated: "The legs kick clear of the bottom." },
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
    { name: "head", bone: "head", offset: [0, .155, .284] },
    { name: "mouth", bone: "jaw", offset: [0, -.137, .285] },
    { name: "bite", bone: "head", offset: [0, .022, .693] },
    { name: "vent", bone: "pelvis", offset: [0, -.35, -.336] },
    { name: "overhead", bone: "chest", offset: [0, 1.65, -.41] },
    ...riders.flatMap(contacts),
    ...legs.map((l, i) => ({ name: l.socket, bone: "toes_" + sides[i], offset: [0, -.104, .14] as const })),
  ],
  ragdoll: { limp: 38, bodies: [
    { bone: "pelvis", mass: 143 }, { bone: "chest", mass: 90, swing: 25, twist: 20 },
    { bone: "neck_2", mass: 19, swing: 55, twist: 31 }, { bone: "head", mass: 12, swing: 82, twist: 43 },
    { bone: "tail_1", mass: 24, swing: 35, twist: 24 }, { bone: "tail_3", mass: 12, swing: 43, twist: 30 },
    { bone: "tail_5", mass: 5, swing: 55, twist: 34 },
    ...sides.flatMap(side => [
      { bone: "thigh_" + side, mass: 32, swing: 101, twist: 65 },
      { bone: "shank_" + side, mass: 16, swing: 112, twist: 61 },
      { bone: "hock_" + side, mass: 7, swing: 112, twist: 68 },
    ]),
  ] },
  regions: GALLIMIMUS_REGIONS.map(r => ({ name: r.name, sample: r.colors[0][0] })),
  materials: { gallimimus: {
    regions: { mask: "tex/gallimimus_mask.png", mask2: "tex/gallimimus_mask2.png" },
    tops: { normal: 1024, mask: 512, mro: 256 },
    base: "tex/gallimimus_base.png", normal: "tex/gallimimus_normal.png", packed: "tex/gallimimus_packed.png",
    hurt: "tex/gallimimus_hurt.png", decay: "tex/gallimimus_decay.png",
  } },
  flat: 3, distanceLods,
  preserveBones: ["tail_6", "hand_l", "hand_r", "head", "toes_l", "toes_r"],
  budgets: { triangles: [8200, 3800, 1420, 610, 238, 98], texture: { top: 2048, megabytes: 16, layer: 256 } },
  worn: [{
    item: "core:saddle_gallimimus", object: "saddle", materials: { tack: trail },
    flat: 2, budgets: { triangles: [5200, 1580, 410, 96] },
  }],
} satisfies CreatureAsset;
