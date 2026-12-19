import { distanceLods } from "./distance.ts";
import { KARKINOS_ARMS, KARKINOS_REGIONS } from "../../../../../content/creatures/karkinos.ts";
import type { CreatureAsset, SocketSpec, ZoneName } from "../../../../../tools/art/spec.ts";
import { trail } from "../trail_tack.ts";
import gaits from "./gaits.json";

const loops = ["idle", "walk", "trot", "run", "swim", "swim_idle", "fall", "hold_l", "hold_r", "torpor_idle"];
const once = ["idle_look", "idle_groom", "attack", "attack_right", "jump", "land", "turn", "call", "startled",
  "grab_l", "grab_r", "throw_l", "throw_r", "flinch", "torpor_in", "torpor_out", "torpor_eat", "death"];
const sides = ["l", "r"] as const;
const legs = sides.flatMap((side, index) => [0, 1, 2, 3].map(i => {
  const suffix = "_" + i + "_" + side;
  return {
    upper: "hip" + suffix, lower: "shin" + suffix, end: "toe" + suffix, socket: "foot" + suffix,
    plant: (i + index) % 2 / 2, part: side === "l" ? "legL" : "legR", foot: side === "l" ? "footL" : "footR",
  } as const;
}));

function fit(zone: ZoneName, on: string) {
  return { zone, on, covers: [on] };
}

function tack(name: string, x: number, y: number, z: number): SocketSpec {
  return { name, bone: "shell", offset: [x, y - 3.8, z] };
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
  scale: 1, skeleton: { id: "karkinos", root: "shell", bones: 36 },
  clips: [...loops, ...once].map(name => ({ name, source: name, loop: loops.includes(name) })),
  feet: legs.map(l => l.end),
  ground: { maxStep: .52, maxTilt: 24, probe: 1.8, legs },
  gaits: {
    ...Object.fromEntries(Object.entries(gaits).map(([name, step]) => [name, {
      stride: step.stride, speed: step.speed,
      footfalls: legs.map(l => ({ foot: l.end, plant: l.plant, lift: (l.plant + step.duty) % 1 })),
    }])),
    swim: { stride: 3.6, speed: 3, stated: "The tips of the legs paddle freely." },
  },
  zones: [
    fit("torso", "shell"), fit("head", "head"),
    ...sides.flatMap(side => KARKINOS_ARMS[side].map((name, i) => fit(
      side === "l" ? i < 3 ? "armL" : "handL" : i < 3 ? "armR" : "handR", name))),
    ...legs.flatMap(l => [fit(l.part, l.upper), fit(l.part, l.lower), fit(l.foot, l.end)]),
  ],
  hitSurfaces: [
    { zone: "torso", root: "shell", cells: { shell: [.69, 1, .71] } },
    { zone: "head", root: "head", cells: { head: [.58, 1, 1] } },
    ...sides.flatMap(side => [
      { zone: side === "l" ? "armL" : "armR", root: "arm_" + side, cells: cells(KARKINOS_ARMS[side].slice(0, 3)) },
      { zone: side === "l" ? "handL" : "handR", root: "hand_" + side, cells: cells(KARKINOS_ARMS[side].slice(3)) },
    ] as const),
    ...legs.flatMap(l => [
      { zone: l.part, root: l.upper, cells: cells([l.upper, l.lower]) },
      { zone: l.foot, root: l.end, cells: cells([l.end]) },
    ]),
  ],
  sockets: [
    { name: "head", bone: "head", offset: [0, .1, .21] },
    { name: "mouth", bone: "head", offset: [0, -.17, .42] },
    { name: "bite", bone: "head", offset: [0, -.17, .49] },
    ...sides.flatMap((side, i) => {
      const s = i ? -1 : 1;
      return [
        { name: "claw_" + side, bone: "hand_" + side, offset: [-s * .93, -.77, 1.28] },
        { name: "carry_" + side, bone: "hand_" + side, offset: [-s * .74, -.56, .92] },
        { name: "tip_" + side, bone: "finger_" + side, offset: [-s * 1.12, -.88, 1.27] },
      ] as const;
    }),
    tack("vent", 0, 3.53, -1.12), tack("overhead", 0, 5.3, .18),
    tack("seat", 0, 4.346, .646), ...pair("grip", .172, 4.53, .939), ...pair("knee", .426, 4.251, .957),
    ...pair("rest", .642, 4.094, .914), ...pair("sole", .642, 4.009, 1.032),
    ...legs.map(l => ({ name: l.socket, bone: l.end, offset: [0, -.22, 0] as const })),
  ],
  ragdoll: { limp: 36, bodies: [
    { bone: "shell", mass: 920 }, { bone: "head", mass: 40, swing: 28, twist: 22 },
    ...sides.flatMap(side => [
      { bone: "arm_" + side, mass: 52, swing: 76, twist: 44 },
      { bone: "forearm_" + side, mass: 64, swing: 86, twist: 55 },
      { bone: "hand_" + side, mass: 74, swing: 82, twist: 55 },
    ]),
    ...legs.map(l => ({ bone: l.upper, mass: 48, swing: 104, twist: 68 })),
  ] },
  regions: KARKINOS_REGIONS.map(r => ({ name: r.name, sample: r.colors[0][0] })),
  materials: { karkinos: {
    regions: { mask: "tex/mask.png", mask2: "tex/mask2.png" },
    tops: { normal: 1024, mask: 512, mask2: 512, mro: 512 },
    base: "tex/base.png", normal: "tex/normal.png", packed: "tex/packed.png",
    hurt: "tex/hurt.png", decay: "tex/decay.png",
  } },
  flat: 3, distanceLods,
  preserveBones: ["finger_l", "finger_r", ...legs.map(l => l.end)],
  budgets: { triangles: [17700, 7400, 3320, 1530, 770, 370], texture: { top: 2048, megabytes: 18, layer: 256 } },
  worn: [{
    item: "core:saddle_karkinos", object: "saddle", materials: { tack: trail },
    flat: 2, budgets: { triangles: [4100, 1370, 422, 92] },
  }],
} satisfies CreatureAsset;
