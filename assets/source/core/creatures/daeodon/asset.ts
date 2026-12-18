import { DAEODON_REGIONS } from "../../../../../content/creatures/daeodon.ts";
import type { CreatureAsset, SocketSpec, ZoneName, ZoneSpec } from "../../../../../tools/art/spec.ts";
import steps from "./gaits.json";
import rider from "./rider.json";

const legs = (["fore", "hind"] as const).flatMap(pair => (["l", "r"] as const).map(side => ({
  upper: `${pair}_upper_${side}`, lower: `${pair}_lower_${side}`, end: `${pair}_paw_${side}`,
  socket: `${pair}_foot_${side}`, height: pair === "fore" ? .193 : .19,
  limb: pair === "fore" ? side === "l" ? "armL" : "armR" : side === "l" ? "legL" : "legR",
  paw: pair === "fore" ? side === "l" ? "handL" : "handR" : side === "l" ? "footL" : "footR",
} as const)));

function fit(zone: ZoneName, on: string): ZoneSpec {
  return { zone, on, covers: [on] };
}

function tack(name: string, at: number[], sign = 1): SocketSpec {
  return { name, bone: "chest", offset: [sign * at[0]!, at[1]! - 1.62, at[2]! - .12] };
}

const loops = ["idle", "walk", "trot", "run", "swim", "swim_idle", "fall", "carried", "torpor_idle"];
const once = ["idle_look", "idle_groom", "attack", "land", "turn", "call", "startled", "flinch",
  "torpor_in", "torpor_out", "torpor_eat", "death"];

export default {
  kind: "creature",
  modelCredit: "Tencent HY 3D 3.6 generated the sculpt. SNARK supplied the game mesh, maps, rig, motion and saddle.",
  source: { scripts: ["model.py", "saddle.py", "clips.py"] },
  scale: 1, skeleton: { id: "daeodon", root: "pelvis", bones: 21 },
  clips: [...loops, ...once].map(name => ({ name, source: name, loop: loops.includes(name) })),
  feet: legs.map(l => l.end),
  ground: { maxStep: .23, maxTilt: 26, probe: .78, legs },
  gaits: {
    ...Object.fromEntries(Object.entries(steps).map(([name, g]) => [name, {
      stride: g.stride, speed: g.speed,
      footfalls: g.plant.map((plant, i) => ({ foot: legs[i]!.end, plant, lift: (plant + g.duty) % 1 })),
    }])),
    swim: { stride: 26 * 3 / 30, stated: "The hooves paddle without ground contact." },
  },
  zones: [
    fit("torso", "pelvis"), fit("torso", "chest"), fit("torso", "neck"),
    fit("head", "head"), fit("head", "jaw"),
    ...[1, 2, 3, 4].map(i => fit("tail", "tail_" + i)),
    ...legs.flatMap(l => [fit(l.limb, l.upper), fit(l.limb, l.lower), fit(l.paw, l.end)]),
  ],
  sockets: [
    { name: "mouth", bone: "jaw", offset: [0, -.161, .399] },
    { name: "bite", bone: "head", offset: [0, -.33, .67] },
    { name: "head", bone: "head", offset: [0, .08, .30] },
    { name: "vent", bone: "tail_1", offset: [0, -.19, -.055] },
    tack("overhead", [0, 2.88, .12]), tack("seat", rider.seat),
    ...["l", "r"].flatMap(side => (["grip", "knee", "rest", "sole"] as const)
      .map(part => tack(part + "_" + side, rider[part], side === "l" ? 1 : -1))),
    ...legs.map(l => ({ name: l.socket, bone: l.end, offset: [0, -l.height, .12] as const })),
  ],
  ragdoll: { limp: 33, contacts: ["tail_2", "tail_4"], bodies: [
    { bone: "pelvis", mass: 320 }, { bone: "chest", mass: 340, swing: 34, twist: 23 },
    { bone: "head", mass: 154, swing: 65, twist: 36 },
    // Each tail body carries two bones, with its mass between the two contacts.
    { bone: "tail_1", mass: 6, massCentre: [0, -.23, -.12], swing: 55, twist: 36 },
    { bone: "tail_3", mass: 2, massCentre: [0, -.18, -.04], swing: 38, twist: 36 },
    ...legs.map(l => ({ bone: l.upper, mass: 32, swing: 105, twist: 54 })),
  ] },
  regions: DAEODON_REGIONS.map(r => ({ name: r.name, sample: r.colors[0]![0] })),
  materials: { daeodon: {
    tops: { mask: 512, mask2: 512, mro: 512 },
    base: "tex/daeodon_base.png", normal: "tex/daeodon_normal.png", packed: "tex/daeodon_packed.png",
    regions: "tex/daeodon_mask.png", hurt: "tex/daeodon_hurt.png", decay: "tex/daeodon_decay.png",
  } },
  flat: 4,
  budgets: { triangles: [9600, 3900, 1600, 610, 215, 72], texture: { top: 2048, megabytes: 28, layer: 256 } },
  worn: [{
    item: "core:saddle_daeodon", object: "saddle",
    materials: { tack: {
      base: "tex/tack_base.png", normal: "tex/tack_normal.png", packed: "tex/tack_packed.png",
    } },
    flat: 2, budgets: { triangles: [5400, 1200, 320, 86] },
  }],
} satisfies CreatureAsset;
