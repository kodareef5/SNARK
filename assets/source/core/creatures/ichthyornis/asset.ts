import { ICHTHYORNIS_REGIONS } from "../../../../../content/creatures/ichthyornis.ts";
import type { CreatureAsset, ZoneName } from "../../../../../tools/art/spec.ts";
import gaits from "./gaits.json";

const loops = ["idle", "walk", "run", "swim", "swim_idle", "fall", "carried", "held",
  "hover", "fly", "fly_fast", "glide", "dive", "torpor_fall", "torpor_idle"];
const once = ["idle_look", "idle_groom", "attack", "land", "turn", "call", "startled", "flinch", "death",
  "take_off", "attack_air", "torpor_in", "torpor_eat", "torpor_out", "death_air"];
const sides = ["l", "r"] as const;
const legs = sides.map(s => ({
  upper: "leg_" + s, lower: "hock_" + s, end: "toes_" + s, socket: "foot_" + s, height: .023,
}));

function fit(zone: ZoneName, on: string) {
  return { zone, on, covers: [on] };
}

export default {
  kind: "creature",
  modelCredit: "Tencent HY 3D 3.6 generated the sculpt. SNARK supplied the game mesh, maps, rig and motion.",
  source: { scripts: ["model.py", "clips.py"] },
  scale: 1, jointMotion: true, skeleton: { id: "ichthyornis", root: "pelvis", bones: 26 },
  clips: [...loops, ...once].map(name => ({ name, source: name, loop: loops.includes(name) })),
  feet: legs.map(l => l.end),
  ground: { maxStep: .06, maxTilt: 23, probe: .2, legs },
  gaits: {
    ...Object.fromEntries(Object.entries(gaits).map(([name, gait]) => [name, {
      stride: gait.stride, speed: gait.speed,
      footfalls: legs.map((leg, i) => ({ foot: leg.end, plant: i / 2, lift: i / 2 + gait.duty })),
    }])),
    fly: { stride: 2.4, stated: "One downstroke and recovery at cruising speed." },
    fly_fast: { stride: 2.6, stated: "One swept wingbeat at sprint speed." },
    swim: { stride: 1, stated: "The feet paddle without ground contact." },
  },
  zones: [
    fit("torso", "pelvis"), fit("torso", "chest"), fit("torso", "neck"), fit("head", "head"), fit("head", "jaw"),
    fit("tail", "tail_1"), fit("tail", "tail_2"), fit("head", "crest"),
    ...sides.flatMap((side, i) => {
      const s = side === "l" ? "L" : "R", leg = legs[i]!;
      return [
        fit(`arm${s}`, "arm_" + side), fit(`arm${s}`, "elbow_" + side),
        fit(`hand${s}`, "wrist_" + side), fit(`hand${s}`, "hand_" + side),
        fit(`hand${s}`, "primaries_" + side), fit(`hand${s}`, "tips_" + side),
        fit(`leg${s}`, leg.upper), fit(`leg${s}`, leg.lower), fit(`foot${s}`, leg.end),
      ];
    }),
  ],
  hitSurfaces: [
    { zone: "torso", root: "pelvis", cells: { pelvis: [1, 1, 1], chest: [1, 1, 1], neck: [1, 1, 1] } },
    { zone: "tail", root: "tail_1", cells: { tail_1: [1, 1, 1], tail_2: [1, 1, 1] } },
    { zone: "head", root: "head", cells: { head: [1, 1, .17], jaw: [1, 1, .112], crest: [1, 1, 1] } },
    ...sides.flatMap((side, i) => {
      const s = side === "l" ? "L" : "R";
      const arm = "arm_" + side, elbow = "elbow_" + side, wrist = "wrist_" + side, tips = "tips_" + side;
      const cell = [1, 1, 1] as const, leg = legs[i]!;
      return [
        { zone: `leg${s}` as const, root: leg.upper, cells: { [leg.upper]: cell, [leg.lower]: cell } },
        { zone: `foot${s}` as const, root: leg.end, cells: { [leg.end]: cell } },
        { zone: `arm${s}` as const, root: arm, cells: { [arm]: cell, [elbow]: cell } },
        { zone: `hand${s}` as const, root: wrist, cells: { [wrist]: [.174, 1, .119] as const, [tips]: cell,
          ["hand_" + side]: cell, ["primaries_" + side]: cell } },
      ];
    }),
  ],
  sockets: [
    { name: "head", bone: "head", offset: [0, .021, .051] },
    { name: "mouth", bone: "jaw", offset: [0, .001, .169] },
    { name: "vent", bone: "pelvis", offset: [0, -.041, -.057] },
    { name: "overhead", bone: "pelvis", offset: [0, .37, 0] },
    { name: "bite", bone: "head", offset: [0, -.013, .204] },
    { name: "hold_point", bone: "pelvis", offset: [-.231, -.611, .358] },
    { name: "carry_point", bone: "chest", offset: [0, .078, 0] },
    ...legs.map(l => ({ name: l.socket, bone: l.end, offset: [0, -l.height, 0] as const })),
  ],
  ragdoll: { limp: 26, bodies: [
    { bone: "pelvis", mass: 1.8 }, { bone: "chest", mass: .9, swing: 52, twist: 35 },
    { bone: "head", mass: .4, swing: 150, twist: 68 },
    { bone: "tail_1", mass: .3, swing: 65, twist: 45 },
    ...sides.map(s => ({ bone: "arm_" + s, mass: .3, swing: 135, twist: 127 })),
  ] },
  regions: ICHTHYORNIS_REGIONS.map(r => ({ name: r.name, sample: r.colors[0][0] })),
  materials: { ichthyornis: {
    regions: { mask: "tex/mask.png", mask2: "tex/mask2.png" },
    tops: { normal: 1024, mask: 512, mask2: 512, mro: 256 },
    base: "tex/base.png", normal: "tex/normal.png",
    packed: "tex/packed.png", hurt: "tex/hurt.png", decay: "tex/decay.png",
  } },
  flat: 3,
  preserveBones: ["tail_2", "tips_l", "tips_r", "crest", "jaw", ...legs.map(l => l.end)],
  budgets: { triangles: [6600, 2850, 1130, 483, 202, 86], texture: { top: 2048, megabytes: 18, layer: 256 } },
} satisfies CreatureAsset;
