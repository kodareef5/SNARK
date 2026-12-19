import { IGUANODON_REGIONS } from "../../../../../content/creatures/iguanodon.ts";
import type { CreatureAsset, SocketSpec, ZoneName } from "../../../../../tools/art/spec.ts";
import { trail } from "../trail_tack.ts";
import gaits from "./gaits.json";

const loops = ["idle", "walk", "quad_idle", "quad_walk", "quad_run", "run", "swim", "swim_idle", "fall", "carried", "torpor_idle"];
const once = ["idle_look", "idle_graze", "biped", "quadruped", "attack_right", "jump", "attack", "land", "turn", "call", "startled", "flinch",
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

function pair(name: string, x: number, y: number, z: number): SocketSpec[] {
  return sides.map((side, i) => ({ name: name + "_" + side, bone: "chest", offset: [i ? -x : x, y - 1.78, z - .05] }));
}

function cells(names: string[]) {
  return Object.fromEntries(names.map(name => [name, [1, 1, 1] as const]));
}

export default {
  kind: "creature",
  modelCredit: "Tencent HY 3D 3.6 generated the sculpt. SNARK supplied the game mesh, maps, rig, motion and saddle.",
  source: { scripts: ["model.py", "saddle.py", "clips.py"] },
  scale: 1, skeleton: { id: "iguanodon", root: "pelvis", bones: 26 },
  clips: [...loops, ...once].map(name => ({ name, source: name, loop: loops.includes(name) })),
  feet: ["toes_l", "toes_r"],
  ground: { maxStep: .36, maxTilt: 22, probe: 1.1, legs },
  gaits: {
    ...Object.fromEntries(Object.entries({ ...gaits, quad_walk: gaits.walk, quad_run: gaits.run }).map(([name, step]) => [name, {
      stride: step.stride, speed: step.speed,
      footfalls: sides.map((s, i) => ({ foot: "toes_" + s, plant: i / 2, lift: (i / 2 + step.duty) % 1 })),
    }])),
    swim: { stride: 4.2, speed: 4.5, stated: "The legs kick clear of the bottom." },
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
    { name: "head", bone: "head", offset: [0, .114, .284] },
    { name: "mouth", bone: "jaw", offset: [0, -.262, .414] },
    { name: "bite", bone: "head", offset: [0, -.185, .798] },
    { name: "thumb", bone: "hand_l", offset: [-.183, .129, .073] },
    { name: "vent", bone: "pelvis", offset: [0, -.547, -.471] },
    { name: "overhead", bone: "chest", offset: [0, 1.32, -.12] },
    { name: "seat", bone: "chest", offset: [0, .705, -.035] },
    ...pair("grip", .168, 2.694, .308), ...pair("knee", .474, 2.324, .269),
    ...pair("rest", .582, 1.976, .146), ...pair("sole", .582, 1.879, .258),
    ...sides.map(side => ({ name: "palm_" + side, bone: "hand_" + side, offset: [0, -.323, .16] as const })),
    ...legs.map((l, i) => ({ name: l.socket, bone: "toes_" + sides[i], offset: [0, -.173, .14] as const })),
  ],
  ragdoll: { limp: 38, bodies: [
    { bone: "pelvis", mass: 143 }, { bone: "chest", mass: 90, swing: 25, twist: 20 },
    { bone: "neck_2", mass: 19, swing: 72, twist: 31 }, { bone: "head", mass: 12, swing: 82, twist: 43 },
    { bone: "tail_1", mass: 24, swing: 35, twist: 24 }, { bone: "tail_3", mass: 12, swing: 43, twist: 30 },
    { bone: "tail_5", mass: 5, swing: 55, twist: 34 },
    ...sides.flatMap(side => [
      { bone: "thigh_" + side, mass: 32, swing: 101, twist: 65 },
      { bone: "shank_" + side, mass: 16, swing: 112, twist: 61 },
      { bone: "hock_" + side, mass: 7, swing: 112, twist: 68 },
    ]),
  ] },
  regions: IGUANODON_REGIONS.map(r => ({ name: r.name, sample: r.colors[0][0] })),
  materials: { iguanodon: {
    regions: { mask: "tex/iguanodon_mask.png", mask2: "tex/iguanodon_mask2.png" },
    tops: { normal: 1024, mask: 512, mro: 256 },
    base: "tex/iguanodon_base.png", normal: "tex/iguanodon_normal.png", packed: "tex/iguanodon_packed.png",
    hurt: "tex/iguanodon_hurt.png", decay: "tex/iguanodon_decay.png",
  } },
  flat: 3,
  preserveBones: ["tail_6", "hand_l", "hand_r", "head", "toes_l", "toes_r"],
  budgets: { triangles: [10700, 4680, 1850, 754, 306, 124], texture: { top: 2048, megabytes: 16, layer: 256 } },
  worn: [{
    item: "core:saddle_iguanodon", object: "saddle", materials: { tack: trail },
    flat: 2, budgets: { triangles: [2680, 960, 367, 96] },
  }],
} satisfies CreatureAsset;
