import { distanceLods, platformLods } from "./distance.ts";
import { BRONTO_REGIONS } from "../../../../../content/creatures/bronto.ts";
import type { CreatureAsset, SocketSpec, ZoneName, ZoneSpec } from "../../../../../tools/art/spec.ts";
import steps from "./gaits.json";
import rider from "./rider.json";

const legs = (["fore", "hind"] as const).flatMap(pair => (["l", "r"] as const).map(side => ({
  upper: `${pair}_upper_${side}`, lower: `${pair}_lower_${side}`, end: `${pair}_paw_${side}`,
  socket: `${pair}_foot_${side}`, height: pair === "fore" ? .53 : .62,
  limb: pair === "fore" ? side === "l" ? "armL" : "armR" : side === "l" ? "legL" : "legR",
  paw: pair === "fore" ? side === "l" ? "handL" : "handR" : side === "l" ? "footL" : "footR",
} as const)));

function fit(zone: ZoneName, on: string): ZoneSpec {
  return { zone, on, covers: [on] };
}

function tack(name: string, at: number[], sign = 1): SocketSpec {
  return { name, bone: "chest", offset: [sign * at[0]!, at[1]! - 3.42, at[2]! - .22] };
}

const loops = ["idle", "walk", "trot", "run", "swim", "swim_idle", "fall", "torpor_idle"];
const once = ["idle_look", "idle_groom", "attack", "attack_right", "land", "turn", "call", "startled", "flinch",
  "torpor_in", "torpor_out", "torpor_eat", "death"];

export default {
  kind: "creature",
  modelCredit: "Tencent HY 3D 3.6 generated the sculpt. SNARK supplied the game mesh, maps, rig, motion and saddle.",
  source: { scripts: ["model.py", "saddle.py", "clips.py"] },
  scale: 1, skeleton: { id: "bronto", root: "pelvis", bones: 33 }, jointMotion: true,
  clips: [...loops, ...once].map(name => ({ name, source: name, loop: loops.includes(name) })),
  feet: legs.map(l => l.end),
  ground: { maxStep: .76, maxTilt: 33, probe: 2.6, legs },
  gaits: {
    ...Object.fromEntries(Object.entries(steps).map(([name, g]) => [name, {
      stride: g.stride, speed: g.speed,
      footfalls: g.plant.map((plant, i) => ({ foot: legs[i]!.end, plant, lift: (plant + g.duty) % 1 })),
    }])),
    swim: { stride: 66 * 2.2 / 30, stated: "The feet paddle without ground contact." },
  },
  zones: [
    fit("torso", "pelvis"), fit("torso", "chest"),
    ...Array.from({ length: 7 }, (_, i) => fit("torso", "neck_" + (i + 1))),
    fit("head", "head"), fit("head", "jaw"),
    ...Array.from({ length: 9 }, (_, i) => fit("tail", "tail_" + (i + 1))),
    ...legs.flatMap(l => [fit(l.limb, l.upper), fit(l.limb, l.lower), fit(l.paw, l.end)]),
  ],
  hitSurfaces: [
    { zone: "torso", root: "pelvis", cells: {
      pelvis: [2, 3.2, 2.2], chest: [2, 3.2, 2.2],
      ...Object.fromEntries(Array.from({ length: 7 }, (_, i) => ["neck_" + (i + 1), [2, 8, 12] as const])),
    } },
    { zone: "head", root: "head", cells: { head: [1, 8, .35], jaw: [1, 8, .35] } },
    { zone: "tail", root: "tail_1", cells:
      Object.fromEntries(Array.from({ length: 9 }, (_, i) => ["tail_" + (i + 1), [2, 8, 14] as const])) },
  ],
  sockets: [
    { name: "deck", bone: "deck", offset: [0, 0, 0] },
    { name: "mouth", bone: "jaw", offset: [0, -.143, .69] },
    { name: "tail_contact", bone: "tail_7", offset: [0, 0, -.43] },
    { name: "head", bone: "head", offset: [0, .14, .53] },
    { name: "vent", bone: "tail_1", offset: [0, -1.49, .11] },
    tack("overhead", [0, 7.25, .35]), tack("seat", rider.seat),
    ...["l", "r"].flatMap(side => (["grip", "knee", "rest", "sole"] as const)
      .map(part => tack(part + "_" + side, rider[part], side === "l" ? 1 : -1))),
    ...legs.map(l => ({ name: l.socket, bone: l.end, offset: [0, -l.height, .12] as const })),
  ],
  distanceLods,
  preserveBones: ["head", "tail_7", "tail_8", "tail_9", ...legs.map(l => l.end)],
  regions: BRONTO_REGIONS.map(r => ({ name: r.name, sample: r.colors[0]![0] })),
  materials: { bronto: {
    tops: { mask: 512, mask2: 512, mro: 512 },
    base: "tex/bronto_base.png", normal: "tex/bronto_normal.png", packed: "tex/bronto_packed.png",
    regions: { mask: "tex/bronto_mask.png", mask2: "tex/bronto_mask2.png" },
    hurt: "tex/bronto_hurt.png", decay: "tex/bronto_decay.png",
  } },
  flat: 4,
  budgets: { triangles: [15000, 6150, 2620, 1050, 458, 224, 104], texture: { top: 2048, megabytes: 28, layer: 256 } },
  worn: [
    { item: "core:saddle_bronto", object: "saddle", levels: [3600, 1100, 320, 86] },
    { item: "core:saddle_bronto_platform", object: "platform", levels: [6400, 2000, 560, 108] },
  ].map(({ item, object, levels }) => ({
    item, object,
    ...(object === "platform" ? { authoredSurface: true, distanceLods: platformLods } : {}),
    materials: { tack: {
      base: "tex/tack_base.png", normal: "tex/tack_normal.png", packed: "tex/tack_packed.png",
    } },
    flat: 2, budgets: { triangles: levels },
  })),
} satisfies CreatureAsset;
