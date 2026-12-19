import { KAIRUKU_REGIONS } from "../../../../../content/creatures/kairuku.ts";
import type { CreatureAsset, ZoneName } from "../../../../../tools/art/spec.ts";
import gaits from "./gaits.json";

const loops = ["idle", "walk", "run", "swim", "swim_idle", "fall", "carried", "held", "torpor_fall", "torpor_idle"];
const once = ["idle_look", "idle_groom", "attack", "land", "turn", "call", "startled", "flinch", "death",
  "torpor_in", "torpor_eat", "torpor_out"];
const sides = ["l", "r"] as const;
const legs = sides.map(s => ({
  upper: "leg_" + s, lower: "hock_" + s, end: "toes_" + s, socket: "foot_" + s, height: .027,
}));

function fit(zone: ZoneName, on: string) {
  return { zone, on, covers: [on] };
}

export default {
  kind: "creature",
  modelCredit: "Tencent HY 3D 3.6 generated the sculpt. SNARK supplied the game mesh, maps, rig and motion.",
  source: { scripts: ["model.py", "clips.py"] },
  scale: 1, jointMotion: true, skeleton: { id: "kairuku", root: "pelvis", bones: 18 },
  clips: [...loops, ...once].map(name => ({ name, source: name, loop: loops.includes(name) })),
  feet: legs.map(l => l.end),
  ground: { maxStep: .065, maxTilt: 23, probe: .2, legs },
  gaits: {
    ...Object.fromEntries(Object.entries(gaits).map(([name, gait]) => [name, {
      stride: gait.stride, speed: gait.speed,
      footfalls: legs.map((leg, i) => ({ foot: leg.end, plant: i / 2, lift: (i / 2 + gait.duty) % 1 })),
    }])),
    swim: { stride: 3.15, speed: 4.5, stated: "The flippers drive the stroke while the webbed feet steer." },
  },
  zones: [
    { ...fit("torso", "pelvis"), a: [0, -.049, -.012], b: [0, .104, .006], radius: .154 },
    { ...fit("torso", "chest"), a: [0, -.015, -.017], b: [0, .13, 0], radius: .161 },
    { ...fit("torso", "neck"), a: [0, -.021, -.012], b: [0, .096, .008], radius: .117 },
    { ...fit("head", "head"), a: [0, .039, -.026], b: [0, .062, .021], radius: .099 },
    { ...fit("head", "jaw"), a: [0, 0, .003], b: [0, -.076, .192], radius: .021 },
    fit("tail", "tail"),
    ...sides.flatMap((side, i) => {
      const s = side === "l" ? "L" : "R", leg = legs[i]!;
      return [
        fit(`arm${s}`, "arm_" + side), fit(`arm${s}`, "elbow_" + side), fit(`arm${s}`, "tip_" + side),
        fit(`leg${s}`, leg.upper), fit(`leg${s}`, leg.lower), fit(`foot${s}`, leg.end),
      ];
    }),
  ],
  hitSurfaces: [
    { zone: "torso", root: "pelvis", cells: { pelvis: [1, 1, 1], chest: [1, 1, 1], neck: [1, 1, 1] } },
    { zone: "head", root: "head", cells: { head: [1, 1, .13], jaw: [1, 1, 1] } },
    { zone: "tail", root: "tail", cells: { tail: [1, 1, 1] } },
    ...sides.flatMap((side, i) => {
      const s = side === "l" ? "L" : "R", leg = legs[i]!;
      const cell = [1, 1, 1] as const;
      return [
        { zone: `leg${s}` as const, root: leg.upper, cells: { [leg.upper]: cell, [leg.lower]: cell } },
        { zone: `foot${s}` as const, root: leg.end, cells: { [leg.end]: cell } },
        { zone: `arm${s}` as const, root: "arm_" + side, cells: {
          ["arm_" + side]: cell, ["elbow_" + side]: cell, ["tip_" + side]: cell,
        } },
      ];
    }),
  ],
  sockets: [
    { name: "head", bone: "head", offset: [0, .102, .076] },
    { name: "mouth", bone: "jaw", offset: [0, -.053, .137] },
    { name: "vent", bone: "pelvis", offset: [0, -.184, -.068] },
    { name: "overhead", bone: "pelvis", offset: [0, .754, 0] },
    { name: "bite", bone: "head", offset: [0, .11, .334] },
    { name: "hold_point", bone: "chest", offset: [0, -.078, -.042] },
    { name: "carry_point", bone: "chest", offset: [0, .193, -.085] },
    ...legs.map(l => ({ name: l.socket, bone: l.end, offset: [0, -l.height, 0] as const })),
  ],
  ragdoll: { limp: 26, bodies: [
    { bone: "pelvis", mass: 10 }, { bone: "chest", mass: 8, swing: 46, twist: 35 },
    { bone: "head", mass: 3, swing: 109, twist: 68 },
    ...sides.map(s => ({ bone: "arm_" + s, mass: 1.5, swing: 110, twist: 72 })),
  ] },
  regions: KAIRUKU_REGIONS.map(r => ({ name: r.name, sample: r.colors[0][0] })),
  materials: { kairuku: {
    regions: { mask: "tex/kairuku_mask.png", mask2: "tex/kairuku_mask2.png" },
    tops: { normal: 512, mask: 256, mro: 256 },
    base: "tex/kairuku_base.png", normal: "tex/kairuku_normal.png", packed: "tex/kairuku_packed.png",
    hurt: "tex/kairuku_hurt.png", decay: "tex/kairuku_decay.png",
  } },
  flat: 3,
  preserveBones: ["tip_l", "tip_r", "head"],
  budgets: { triangles: [3400, 1410, 540, 210, 90, 48], texture: { top: 1024, megabytes: 8, layer: 256 } },
} satisfies CreatureAsset;
