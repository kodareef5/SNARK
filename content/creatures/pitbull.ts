import type { Def } from "../../shared/content/defs.ts";
import { defaultPalette, nearestColour } from "../../shared/pack/palette.ts";

const palette = defaultPalette();
function region(name: string, ...swatches: number[]) {
  const colors = swatches.map((rgb, i) => [
    nearestColour(palette, rgb >> 16, (rgb >> 8) & 255, rgb & 255), i === 0 ? 4 : 1,
  ] as const);
  return { name, colors };
}

export const PITBULL_REGIONS = [
  region("Coat", 0x677483, 0xc49c73, 0x9c583c, 0x202023, 0x56372c, 0x786347, 0xecede9),
  region("Chest and socks", 0xe8e8e5, 0xe7d4ae),
  region("Nose and lips", 0x48454c, 0x804941, 0x141418),
  region("Eyes", 0xae773f, 0x6f492d, 0x807848),
];
export const PITBULL: readonly Def[] = [{
  type: "species", class: "creature", id: "core:pitbull", tag: "pitbull",
  mesh: "core:pitbull", skeleton: "canine", color: PITBULL_REGIONS[0]!.colors[0]![0], regions: [...PITBULL_REGIONS, null, null],
  radius: 0.26, height: 0.7, eyeHeight: 0.57, mass: 34, drag: 35,
  footprint: { back: -0.39, front: 0.26, radius: 0.19, head: { ahead: 0.52, up: 0.54, radius: 0.14 } },
  walkSpeed: 3.1, sprintMul: 2.68, swimSpeed: 1.4, jumpSpeed: 4, turn: 360,
  playable: true,
  temper: "flees", sight: 25, leash: 36, fists: 14, bite: { harvest: "carrion", reach: 1.1 },
  slots: 16, keeps: 1, eats: [{ item: "core:meat", food: 50, affinity: 50 }, { item: "core:meat_cooked", food: 25, affinity: 25 }],
  food: { max: 650, perHour: 0.08 }, breeds: { incubate: 1800, mature: 3600, scale: 0.52 },
  killXp: 4, torporDrain: 0.3, takes: { bullet: 0.7 },
  stats: { health: [150, 0.2, 0.054], stamina: [160, 0.1, 0.1], oxygen: [120, 0.1, 0.1], food: [650, 0.1, 0.1], weight: [45, 0.02, 0.04], melee: [1, 0.05, 0.017], speed: [1, 0, 0.01], torpidity: [125, 0.06, 0] },
}];
