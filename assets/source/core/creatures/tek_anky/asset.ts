import { ankyDistance } from "./distance.ts";
import { TEK_ANKY_REGIONS } from "../../../../../content/creatures/tek_anky-fit.ts";
import type { CreatureAsset, SocketSpec, ZoneName, ZoneSpec } from "../../../../../tools/art/spec.ts";
import steps from "./gaits.json";
import rider from "./rider.json";

const legs = (["fore", "hind"] as const).flatMap(pair => (["l", "r"] as const).map(side => ({
  upper: `${pair}_upper_${side}`, lower: `${pair}_lower_${side}`, end: `${pair}_paw_${side}`,
  socket: `${pair}_foot_${side}`, height: .293,
  limb: pair === "fore" ? side === "l" ? "armL" : "armR" : side === "l" ? "legL" : "legR",
  paw: pair === "fore" ? side === "l" ? "handL" : "handR" : side === "l" ? "footL" : "footR",
} as const)));

function fit(zone: ZoneName, on: string): ZoneSpec {
  return { zone, on, covers: [on] };
}

function tack(name: string, at: number[], sign = 1): SocketSpec {
  return { name, bone: "chest", offset: [sign * at[0]!, at[1]! - 2.10, at[2]! - .12] };
}

const loops = ["idle", "walk", "trot", "run", "swim", "swim_idle", "fall", "carried", "torpor_idle"];
const once = ["idle_look", "idle_groom", "attack", "club", "cannon", "land", "turn", "call", "startled", "flinch",
  "torpor_in", "torpor_out", "torpor_eat", "death"];

export default {
  kind: "creature",
  modelCredit: "Tencent HY 3D 3.6 generated the sculpt. SNARK supplied the game mesh, maps, rig, motion and saddle.",
  source: { scripts: ["model.py", "console.py", "clips.py"] },
  scale: 1, jointMotion: true, skeleton: { id: "tek_anky", root: "pelvis", bones: 25 },
  clips: [...loops, ...once].map(name => ({ name, source: name, loop: loops.includes(name) })),
  feet: legs.map(l => l.end),
  ground: { maxStep: .46, maxTilt: 29, probe: 1.5, legs },
  gaits: {
    ...Object.fromEntries(Object.entries(steps).map(([name, g]) => [name, {
      stride: g.stride, speed: g.speed,
      footfalls: g.plant.map((plant, i) => ({ foot: legs[i]!.end, plant, lift: (plant + g.duty) % 1 })),
    }])),
    swim: { stride: 38 * 1.55 / 30, stated: "The feet paddle without ground contact." },
  },
  zones: [
    { zone: "torso", on: "pelvis", a: [-.35, .06, -1.36], b: [.35, .06, -1.36], radius: 1.19, covers: ["pelvis"] },
    { zone: "torso", on: "chest", a: [0, -.37, -.78], b: [0, -.37, 1.24], radius: .955, covers: ["chest"] },
    fit("torso", "neck"), fit("torso", "gun_l"), fit("torso", "gun_r"),
    fit("head", "head"), fit("head", "jaw"),
    { zone: "tail", on: "tail_1", a: [-.21, -.057, -.22], b: [.21, -.057, -.22], radius: .68, covers: ["tail_1"] },
    ...[2, 3, 4, 5, 6].map(i => fit("tail", "tail_" + i)),
    ...legs.flatMap(l => [fit(l.limb, l.upper), fit(l.limb, l.lower), fit(l.paw, l.end)]),
  ],
  sockets: [
    { name: "mouth", bone: "jaw", offset: [0, -.328, .577] },
    { name: "club_contact", bone: "tail_6", offset: [0, .079, -1.054] },
    { name: "head", bone: "head", offset: [0, .255, .69] },
    { name: "vent", bone: "tail_1", offset: [0, -.61, .055] },
    { name: "muzzle", bone: "gun_l", offset: [0, 0, 2.268] },
    { name: "muzzle_r", bone: "gun_r", offset: [0, 0, 2.268] },
    tack("overhead", [0, 4.03, .12]), tack("seat", rider.seat),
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
  regions: TEK_ANKY_REGIONS.map(r => ({ name: r.name, sample: r.colors[0]![0] })),
  materials: {
    carapace: {
      tops: { mask: 512, mask2: 512, mro: 1024 },
      base: "tex/shell_base.png", normal: "tex/shell_normal.png", packed: "tex/shell_packed.png",
      regions: "tex/shell_mask.png", hurt: "tex/shell_hurt.png", decay: "tex/shell_decay.png",
    },
    signals: { tint: [.018, .76, .95], emissive: 1.6, indicator: true, flat: [54, 221, 255] },
  },
  flat: 2, distanceLods: ankyDistance, preserveBones: ["tail_6", "jaw", "gun_l", "gun_r", ...legs.map(l => l.end)],
  budgets: { triangles: [18500, 5340, 1780, 688, 288, 140], texture: { top: 2048, megabytes: 18, layer: 256 } },
} satisfies CreatureAsset;
