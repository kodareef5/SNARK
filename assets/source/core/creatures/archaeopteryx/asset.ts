import { ARCHAEOPTERYX_REGIONS } from "../../../../../content/creatures/archaeopteryx.ts";
import type { CreatureAsset, ZoneName, ZoneSpec } from "../../../../../tools/art/spec.ts";
import gaits from "./gaits.json";

const loops = ["idle", "walk", "run", "swim", "swim_idle", "fall", "carried"];
const once = ["idle_look", "idle_groom", "attack", "land", "turn", "call", "startled", "flinch", "death"];
const sides = ["l", "r"] as const;
const legs = sides.map(s => ({
  upper: "leg_" + s, lower: "hock_" + s, end: "toes_" + s, socket: "foot_" + s, height: .032,
}));

function fit(zone: ZoneName, on: string, more: string[] = []): ZoneSpec {
  return { zone, on, covers: [on, ...more] };
}

export default {
  kind: "creature",
  modelCredit: "Tencent HY 3D 3.6 generated the sculpt. SNARK supplied the game mesh, maps, rig and motion.",
  source: { scripts: ["model.py", "clips.py"] },
  scale: 1, jointMotion: true, skeleton: { id: "archaeopteryx", root: "pelvis", bones: 23 },
  clips: [...loops, ...once].map(name => ({ name, source: name, loop: loops.includes(name) })),
  feet: legs.map(l => l.end),
  ground: { maxStep: .09, maxTilt: 26, probe: .29, legs },
  gaits: {
    ...Object.fromEntries(Object.entries(gaits).map(([name, gait]) => [name, {
      stride: gait.stride, speed: gait.speed,
      footfalls: legs.map((leg, i) => ({ foot: leg.end, plant: i / 2, lift: i / 2 + gait.duty })),
    }])),
    swim: { stride: 1.15, stated: "The feet paddle without ground contact." },
  },
  zones: [
    fit("torso", "pelvis"), fit("torso", "chest"), fit("torso", "neck"), fit("head", "head", ["jaw"]),
    ...[1, 2, 3, 4].map(i => fit("tail", "tail_" + i)),
    ...sides.flatMap((side, i) => {
      const s = side === "l" ? "L" : "R", leg = legs[i]!;
      return [
        fit(`arm${s}`, "arm_" + side), fit(`arm${s}`, "elbow_" + side),
        fit(`hand${s}`, "wrist_" + side), fit(`hand${s}`, "tips_" + side),
        fit(`leg${s}`, leg.upper), fit(`leg${s}`, leg.lower), fit(`foot${s}`, leg.end),
      ];
    }),
  ],
  sockets: [
    { name: "head", bone: "head", offset: [0, .033, .093] },
    { name: "mouth", bone: "jaw", offset: [0, -.079, .168] },
    { name: "vent", bone: "pelvis", offset: [0, -.047, -.128] },
    { name: "overhead", bone: "pelvis", offset: [0, .42, 0] },
    { name: "talons", bone: "toes_l", offset: [-.077, -.018, .084] },
    ...legs.map(l => ({ name: l.socket, bone: l.end, offset: [0, -l.height, 0] as const })),
  ],
  ragdoll: { limp: 26, bodies: [
    { bone: "pelvis", mass: 1.8 }, { bone: "chest", mass: .9, swing: 52, twist: 35 },
    { bone: "head", mass: .4, swing: 150, twist: 68 },
    { bone: "tail_1", mass: .3, swing: 65, twist: 45 },
    ...sides.map(s => ({ bone: "arm_" + s, mass: .3, swing: 135, twist: 95 })),
  ] },
  regions: ARCHAEOPTERYX_REGIONS.map(r => ({ name: r.name, sample: r.colors[0][0] })),
  materials: { archaeopteryx: {
    regions: "tex/archaeopteryx_mask.png",
    tops: { normal: 512, mask: 256, mro: 256 },
    base: "tex/archaeopteryx_base.png", normal: "tex/archaeopteryx_normal.png",
    packed: "tex/archaeopteryx_packed.png", hurt: "tex/archaeopteryx_hurt.png", decay: "tex/archaeopteryx_decay.png",
  } },
  flat: 3,
  preserveBones: ["tail_4", "tips_l", "tips_r"],
  budgets: { triangles: [7100, 2380, 920, 330, 114, 64], texture: { top: 1024, megabytes: 8, layer: 256 } },
} satisfies CreatureAsset;
