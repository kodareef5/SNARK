import { BASILOSAURUS_REGIONS } from "../../../../../content/creatures/basilosaurus-fit.ts";
import type { CreatureAsset, SocketSpec, ZoneName, ZoneSpec } from "../../../../../tools/art/spec.ts";
import { distanceLods } from "./distance.ts";
import rider from "./rider.json";

function fit(zone: ZoneName, on: string): ZoneSpec {
  return { zone, on, covers: [on] };
}

function tack(name: string, at: number[], sign = 1): SocketSpec {
  return { name, bone: "chest", offset: [sign * at[0]!, at[1]! - 1.36, at[2]! - 1.25] };
}

const loops = ["idle", "swim_idle", "swim", "swim_sprint", "swim_surge", "swim_turn",
  "swim_ascend", "swim_descend", "fall", "torpor_idle"];
const once = ["attack", "call", "flinch", "death", "land", "land_swim", "torpor_in", "torpor_eat",
  "torpor_out_swim", "torpor_out"];
const stated = "A vertical stroke travels through the spine to the flukes.";

export default {
  kind: "creature",
  modelCredit: "Tencent HY 3D 3.6 generated the sculpt. SNARK supplied the game mesh, maps, rig, motion and saddle.",
  source: { scripts: ["model.py", "saddle.py", "clips.py"] },
  scale: 1, skeleton: { id: "basilosaurus", root: "chest", bones: 26 },
  clips: [...loops, ...once].map(name => ({ name, source: name, loop: loops.includes(name) })),
  feet: [],
  gaits: {
    swim: { stride: 3.6 * 79 / 30, speed: 3.6, stated },
    swim_sprint: { stride: 6.4 * 58 / 30, speed: 6.4, stated },
    swim_surge: { stride: 11.2 * 38 / 30, speed: 11.2, stated },
  },
  zones: [
    fit("torso", "chest"), fit("torso", "neck"), fit("head", "skull"), fit("head", "jaw"),
    ...Array.from({ length: 13 }, (_, i) => fit(i < 6 ? "torso" : "tail", "spine_" + (i + 1))),
    fit("tail", "flukes"), fit("tail", "fluke_l"), fit("tail", "fluke_r"),
    ...["pectoral", "fin", "tip"].flatMap(j => [fit("armL", j + "_l"), fit("armR", j + "_r")]),
  ],
  sockets: [
    { name: "mouth", bone: "jaw", offset: [0, -.712, 2.426] },
    { name: "bite", bone: "jaw", offset: [0, -.66, 2.41] },
    { name: "head", bone: "skull", offset: [0, .32, .906] },
    { name: "vent", bone: "spine_6", offset: [0, -.456, .088] },
    tack("overhead", [0, 4.39, 1.25]), tack("seat", rider.seat),
    ...["l", "r"].flatMap(side => (["grip", "knee", "rest", "sole"] as const)
      .map(part => tack(part + "_" + side, rider[part], side === "l" ? 1 : -1))),
  ],
  ragdoll: { limp: 52, bodies: [
    { bone: "chest", mass: 2350 }, { bone: "skull", mass: 647, swing: 45, twist: 25 },
    { bone: "jaw", mass: 285, swing: 52, twist: 12 },
    ...[1, 3, 6, 9, 12].map(i => ({ bone: "spine_" + i, mass: 990 - 74*i, swing: 48, twist: 35 })),
    { bone: "flukes", mass: 76, swing: 90, twist: 32 },
    ...["pectoral_l", "pectoral_r"].map(bone => ({ bone, mass: 120, swing: 84, twist: 45 })),
  ] },
  regions: BASILOSAURUS_REGIONS.map(r => ({ name: r.name, sample: r.colors[0]![0] })),
  materials: { basilosaurus: {
    tops: { mask: 512, mask2: 512, mro: 512 },
    base: "tex/basilosaurus_base.png", normal: "tex/basilosaurus_normal.png", packed: "tex/basilosaurus_packed.png",
    regions: "tex/basilosaurus_mask.png", hurt: "tex/basilosaurus_hurt.png", decay: "tex/basilosaurus_decay.png",
  } },
  flat: 4, distanceLods, preserveBones: ["fluke_l", "fluke_r"],
  budgets: { triangles: [9200, 3380, 1280, 480, 172, 88], texture: { top: 2048, megabytes: 28, layer: 256 } },
  worn: [{
    item: "core:saddle_basilosaurus", object: "saddle",
    materials: { tack: {
      base: "tex/tack_base.png", normal: "tex/tack_normal.png", packed: "tex/tack_packed.png",
    } },
    flat: 2, budgets: { triangles: [5520, 1200, 320, 88] },
  }],
} satisfies CreatureAsset;
