import { BASILISK_REGIONS } from "../../../../../content/creatures/basilisk-fit.ts";
import type { CreatureAsset, SocketSpec, ZoneName, ZoneSpec } from "../../../../../tools/art/spec.ts";
import rider from "./rider.json";

function fit(zone: ZoneName, on: string): ZoneSpec {
  return { zone, on, covers: [on] };
}

function socket(name: string, bone: string, up: number, forward: number): SocketSpec {
  return { name, bone, offset: [0, up * rider.scale, forward * rider.scale] };
}

function tack(name: string, at: number[], sign = 1): SocketSpec {
  return { name, bone: "chest", offset: [sign * at[0]!, at[1]! - .36 * rider.scale, at[2]!] };
}

const loops = ["idle", "walk", "run", "swim", "swim_idle", "fall", "carried", "torpor_idle"];
const once = ["idle_look", "idle_groom", "attack", "burrow", "emerge", "land", "turn", "call", "startled", "flinch",
  "torpor_in", "torpor_out", "torpor_eat", "death"];
const stated = "The lateral wave travels down the body without footfalls.";

export default {
  kind: "creature",
  modelCredit: "Tencent HY 3D 3.6 generated the sculpt. SNARK supplied the game mesh, maps, rig, motion and saddle.",
  source: { scripts: ["model.py", "saddle.py", "clips.py"] },
  scale: rider.scale, jointMotion: true, skeleton: { id: "basilisk", root: "chest", bones: 30 },
  clips: [...loops, ...once].map(name => ({ name, source: name, loop: loops.includes(name) })),
  feet: [],
  gaits: { walk: { stride: 7.12, speed: 2.4, stated }, run: { stride: 6.907, speed: 7.4, stated },
    swim: { stride: 7.233, stated } },
  zones: [
    fit("torso", "earth"), fit("torso", "chest"), ...[1, 2, 3, 4].map(i => fit("torso", "neck_" + i)),
    fit("head", "head"), fit("head", "jaw"),
    ...Array.from({ length: 21 }, (_, i) => fit("tail", "tail_" + (i+1))),
  ],
  sockets: [
    socket("mouth", "jaw", -.48, .823), socket("bite", "head", -.021, 1.26),
    socket("head", "head", .238, .773), socket("vent", "tail_14", -.093, .055),
    tack("overhead", [0, 3.14, .13]), tack("seat", rider.seat),
    ...["l", "r"].flatMap(side => (["grip", "knee", "rest", "sole"] as const)
      .map(part => tack(part + "_" + side, rider[part], side === "l" ? 1 : -1))),
  ],
  ragdoll: { limp: 30, contacts: ["neck_2", "neck_4", "jaw"], bodies: [
    { bone: "chest", mass: 340 }, { bone: "neck_1", mass: 164, swing: 75, twist: 38 },
    { bone: "neck_3", mass: 172, swing: 74, twist: 58 },
    { bone: "head", mass: 196, swing: 90, twist: 66 },
    ...[1, 4, 7, 10, 13, 16, 19, 21].map(i => ({ bone: "tail_" + i, mass: 191-8*i, swing: 120, twist: 60 })),
  ] },
  regions: BASILISK_REGIONS.map(r => ({ name: r.name, sample: r.colors[0]![0] })),
  materials: { basilisk: {
    tops: { mask: 512, mask2: 512, mro: 512 },
    base: "tex/basilisk_base.png", normal: "tex/basilisk_normal.png", packed: "tex/basilisk_packed.png",
    regions: "tex/basilisk_mask.png", hurt: "tex/basilisk_hurt.png", decay: "tex/basilisk_decay.png",
  } },
  flat: 4, preserveBones: ["tail_16", "tail_21"],
  budgets: { triangles: [14500, 4450, 1680, 630, 238, 126], texture: { top: 2048, megabytes: 28, layer: 256 } },
  worn: [{
    item: "core:saddle_basilisk", object: "saddle",
    materials: { tack: {
      base: "tex/tack_base.png", normal: "tex/tack_normal.png", packed: "tex/tack_packed.png",
    } },
    flat: 2, budgets: { triangles: [5100, 1200, 320, 86] },
  }],
} satisfies CreatureAsset;
