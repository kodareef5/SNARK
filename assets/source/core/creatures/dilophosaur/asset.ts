import { distanceLods } from "./distance.ts";
import { DILOPHOSAUR_REGIONS } from "../../../../../content/creatures/dilophosaur.ts";
import type { CreatureAsset, ZoneName } from "../../../../../tools/art/spec.ts";
import gaits from "./gaits.json";

const loops = ["idle", "walk", "trot", "run", "swim", "swim_idle", "fall", "carried", "torpor_idle"];
const once = ["idle_look", "idle_scent", "attack", "spit", "land", "turn", "call", "startled", "flinch",
  "torpor_in", "torpor_out", "torpor_eat", "death"];
const sides = ["l", "r"] as const;
const legs = sides.map(s => ({
  upper: "thigh_" + s, lower: "shank_" + s, end: "hock_" + s, socket: "foot_" + s, toes: "toes_" + s,
}));

function fit(zone: ZoneName, on: string) {
  return { zone, on, covers: [on] };
}

export default {
  kind: "creature",
  modelCredit: "Tencent HY 3D 3.6 generated the sculpt. SNARK supplied the game mesh, maps, rig and motion.",
  source: { scripts: ["model.py", "clips.py"] },
  scale: 1, skeleton: { id: "dilophosaur", root: "pelvis", bones: 32 },
  clips: [...loops, ...once].map(name => ({ name, source: name, loop: loops.includes(name) })),
  feet: legs.map(l => l.toes),
  ground: { maxStep: .15, maxTilt: 26, probe: .4, legs },
  gaits: {
    ...Object.fromEntries(Object.entries(gaits).map(([name, gait]) => [name, {
      stride: gait.stride, speed: gait.speed,
      footfalls: legs.map((leg, i) => ({ foot: leg.toes, plant: i / 2, lift: (i / 2 + gait.duty) % 1 })),
    }])),
    swim: { stride: 2.6, stated: "The feet paddle without ground contact." },
  },
  zones: [
    ...["pelvis", "chest", "neck_1", "neck_2"].map(name => fit("torso", name)),
    fit("head", "head"), fit("head", "jaw"),
    ...[1, 2, 3, 4].map(i => fit("tail", "tail_" + i)),
    { ...fit("tail", "tail_5"), a: [0, 0, -.012], b: [0, 0, -.309], radius: .022 },
    { ...fit("tail", "tail_6"), a: [-.005, -.003, -.005], b: [-.005, -.026, -.313], radius: .011 },
    ...sides.flatMap((side, i) => {
      const s = side === "l" ? "L" : "R", leg = legs[i]!;
      return [
        ...["high", "mid", "low"].map(ray => fit("torso", "frill_" + ray + "_" + side)),
        fit(`arm${s}`, "arm_" + side), fit(`arm${s}`, "forearm_" + side), fit(`hand${s}`, "hand_" + side),
        fit(`leg${s}`, leg.upper), fit(`leg${s}`, leg.lower), fit(`leg${s}`, leg.end), fit(`foot${s}`, leg.toes),
      ];
    }),
  ],
  hitSurfaces: [
    { zone: "torso", root: "pelvis", cells: {
      pelvis: [1, 2, 2], chest: [1, 2, 2], neck_1: [1, 2, 2], neck_2: [1, 2, 2],
    } },
    ...legs.flatMap((l, i) => {
      const s = i === 0 ? "L" : "R";
      const cell = [1, 1, 1] as const;
      return [
        { zone: `arm${s}` as const, root: "arm_" + sides[i], cells: {
          ["arm_" + sides[i]]: cell, ["forearm_" + sides[i]]: cell,
        } },
        { zone: `hand${s}` as const, root: "hand_" + sides[i], cells: { ["hand_" + sides[i]]: cell } },
        { zone: `leg${s}` as const, root: l.upper, cells: { [l.upper]: cell, [l.lower]: cell, [l.end]: cell } },
        { zone: `foot${s}` as const, root: l.toes, cells: { [l.toes]: cell } },
      ];
    }),
    { zone: "tail", root: "tail_1", cells: {
      tail_1: [1, 1, 1], tail_2: [1, 1, 1], tail_3: [1, 1, 1],
      tail_4: [1, 1, 1], tail_5: [1, 1, 1], tail_6: [1, 1, 1],
    } },
    { zone: "head", root: "head", cells: { head: [1, .19, .19], jaw: [1, 1, .18] } },
    ...sides.flatMap(side => ["high", "mid", "low"].map(ray => {
      const root = "frill_" + ray + "_" + side;
      return { zone: "torso" as const, root, cells: { [root]: [1, .215, 2] as const }, padding: { [root]: .002 } };
    })),
  ],
  sockets: [
    { name: "head", bone: "head", offset: [0, .063, .104] },
    { name: "mouth", bone: "head", offset: [0, -.047, .303] },
    { name: "bite", bone: "head", offset: [0, -.025, .291] },
    { name: "vent", bone: "tail_1", offset: [0, -.114, .015] },
    { name: "overhead", bone: "pelvis", offset: [0, .56, 0] },
    ...legs.map(l => ({ name: l.socket, bone: l.toes, offset: [0, -.043, .052] as const })),
  ],
  ragdoll: { limp: 31, bodies: [
    { bone: "pelvis", mass: 12 }, { bone: "chest", mass: 7, swing: 33, twist: 26 },
    { bone: "head", mass: 3, swing: 88, twist: 54 },
    { bone: "tail_1", mass: 2, swing: 42, twist: 35 }, { bone: "tail_4", mass: 1, swing: 56, twist: 48 },
    ...sides.flatMap(side => [
      { bone: "thigh_" + side, mass: 3, swing: 115, twist: 65 },
      { bone: "shank_" + side, mass: 2, swing: 105, twist: 54 },
    ]),
  ] },
  regions: DILOPHOSAUR_REGIONS.map(r => ({ name: r.name, sample: r.colors[0][0] })),
  materials: { dilophosaur: {
    regions: { mask: "tex/dilophosaur_dyes1.png", mask2: "tex/dilophosaur_dyes2.png" },
    tops: { mask: 512, mask2: 512, mro: 256 },
    base: "tex/dilophosaur_base.png", normal: "tex/dilophosaur_normal.png",
    packed: "tex/dilophosaur_packed.png", hurt: "tex/dilophosaur_hurt.png", decay: "tex/dilophosaur_decay.png",
  } },
  flat: 3, distanceLods,
  preserveBones: ["tail_6", "frill_mid_l", "frill_mid_r"],
  budgets: { triangles: [8300, 2940, 1100, 560, 224, 96], texture: { top: 1024, megabytes: 12, layer: 256 } },
} satisfies CreatureAsset;
