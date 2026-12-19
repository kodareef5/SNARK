import { ANKYLO_REGIONS } from "../../../../../content/creatures/ankylo-fit.ts";
import type { CreatureAsset, SocketSpec, ZoneName, ZoneSpec } from "../../../../../tools/art/spec.ts";
import steps from "./gaits.json";
import rider from "./rider.json";

const legs = (["fore", "hind"] as const).flatMap(pair => (["l", "r"] as const).map(side => ({
  upper: `${pair}_upper_${side}`, lower: `${pair}_lower_${side}`, end: `${pair}_paw_${side}`,
  socket: `${pair}_foot_${side}`, height: pair === "fore" ? .18 : .19,
  limb: pair === "fore" ? side === "l" ? "armL" : "armR" : side === "l" ? "legL" : "legR",
  paw: pair === "fore" ? side === "l" ? "handL" : "handR" : side === "l" ? "footL" : "footR",
} as const)));

function fit(zone: ZoneName, on: string): ZoneSpec {
  return { zone, on, covers: [on] };
}

function tack(name: string, at: number[], sign = 1): SocketSpec {
  return { name, bone: "chest", offset: [sign * at[0]!, at[1]! - 1.34, at[2]! - .12] };
}

const loops = ["idle", "walk", "trot", "run", "swim", "swim_idle", "fall", "carried", "torpor_idle"];
const once = ["idle_look", "idle_groom", "attack", "club", "land", "turn", "call", "startled", "flinch",
  "torpor_in", "torpor_out", "torpor_eat", "death"];

export default {
  kind: "creature",
  modelCredit: "Tencent HY 3D 3.6 generated the sculpt. SNARK supplied the game mesh, maps, rig, motion and saddle.",
  source: { scripts: ["model.py", "saddle.py", "clips.py"] },
  scale: 1, skeleton: { id: "ankylo", root: "pelvis", bones: 23 },
  clips: [...loops, ...once].map(name => ({ name, source: name, loop: loops.includes(name) })),
  feet: legs.map(l => l.end),
  ground: { maxStep: .23, maxTilt: 26, probe: .78, legs },
  gaits: {
    ...Object.fromEntries(Object.entries(steps).map(([name, g]) => [name, {
      stride: g.stride, speed: g.speed,
      footfalls: g.plant.map((plant, i) => ({ foot: legs[i]!.end, plant, lift: (plant + g.duty) % 1 })),
    }])),
    swim: { stride: 38 * 1.55 / 30, stated: "The feet paddle without ground contact." },
  },
  zones: [
    { zone: "torso", on: "pelvis", a: [-.24, -.018, -.99], b: [.24, -.018, -.99], radius: .69, covers: ["pelvis"] },
    { zone: "torso", on: "chest", a: [0, -.15, -.47], b: [0, -.15, .54], radius: .813, covers: ["chest"] },
    fit("torso", "neck"),
    fit("head", "head"), fit("head", "jaw"),
    { zone: "tail", on: "tail_1", a: [-.14, -.03, -.21], b: [.14, -.03, -.21], radius: .386, covers: ["tail_1"] },
    ...[2, 3, 4, 5, 6].map(i => fit("tail", "tail_" + i)),
    ...legs.flatMap(l => [fit(l.limb, l.upper), fit(l.limb, l.lower), fit(l.paw, l.end)]),
  ],
  sockets: [
    { name: "mouth", bone: "jaw", offset: [0, -.169, .315] },
    { name: "club_contact", bone: "tail_6", offset: [0, .013, -.355] },
    { name: "head", bone: "head", offset: [0, .115, .30] },
    { name: "vent", bone: "tail_1", offset: [0, -.45, .055] },
    tack("overhead", [0, 2.95, .12]), tack("seat", rider.seat),
    ...["l", "r"].flatMap(side => (["grip", "knee", "rest", "sole"] as const)
      .map(part => tack(part + "_" + side, rider[part], side === "l" ? 1 : -1))),
    ...legs.map(l => ({ name: l.socket, bone: l.end, offset: [0, -l.height, .12] as const })),
  ],
  ragdoll: { limp: 37, contacts: ["tail_2", "tail_4", "tail_6"], bodies: [
    { bone: "pelvis", mass: 960 }, { bone: "chest", mass: 860, swing: 24, twist: 18 },
    { bone: "head", mass: 135, swing: 45, twist: 28 },
    { bone: "tail_1", mass: 112, massCentre: [0, -.03, -.32], swing: 42, twist: 24 },
    { bone: "tail_3", mass: 62, massCentre: [0, -.02, -.37], swing: 34, twist: 21 },
    { bone: "tail_5", mass: 172, massCentre: [0, 0, -.63], swing: 20, twist: 16 },
    ...legs.map(l => ({ bone: l.upper, mass: 95, swing: 80, twist: 44 })),
  ] },
  regions: ANKYLO_REGIONS.map(r => ({ name: r.name, sample: r.colors[0]![0] })),
  materials: { ankylo: {
    tops: { mask: 512, mask2: 512, mro: 512 },
    base: "tex/ankylo_base.png", normal: "tex/ankylo_normal.png", packed: "tex/ankylo_packed.png",
    regions: "tex/ankylo_mask.png", hurt: "tex/ankylo_hurt.png", decay: "tex/ankylo_decay.png",
  } },
  flat: 4,
  budgets: { triangles: [13200, 4450, 1680, 630, 222, 78], texture: { top: 2048, megabytes: 28, layer: 256 } },
  worn: [{
    item: "core:saddle_ankylo", object: "saddle",
    materials: { tack: {
      base: "tex/tack_base.png", normal: "tex/tack_normal.png", packed: "tex/tack_packed.png",
    } },
    flat: 2, budgets: { triangles: [5400, 1200, 320, 86] },
  }],
} satisfies CreatureAsset;
