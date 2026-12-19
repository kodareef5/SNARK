import type { Def } from "../../shared/content/defs.ts";
import { making } from "../craft.ts";
import { eggs, region } from "../creature-traits.ts";

export const GIGA_REGIONS = [
  region("Flanks", 0x413632, 0x363936, 0x5e4935),
  region("Chest and belly", 0xc9976d, 0xc6bca6, 0xb9a06b),
  region("Dorsal stripes", 0x862d1a, 0xad5232, 0x53392d),
  region("Face", 0x704634, 0x403532, 0x8f432c),
  region("Shins and wrists", 0x674a36, 0x49352d, 0x383632),
  region("Spinal scutes", 0x543224, 0xa28054, 0x362f2b),
];

const color = GIGA_REGIONS[0]!.colors[0][0];
const bite = { reach: 9.1, ticks: 36, lands: 15, stamina: 13 };
const bones = ["neck_1", "neck_2", "head", "jaw"];

export const GIGA: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:giga", tag: "giga", aliases: ["giganotosaurus", "Gigant_Character_BP_C"],
    mesh: "core:giga", skeleton: "giga", color, regions: GIGA_REGIONS,
    radius: 2.1, height: 7.8, eyeHeight: 7.12, mass: 18500, drag: 950,
    footprint: {
      back: -2.1, front: 3.45, radius: 1.79, head: { ahead: 7.16, up: 6.49, radius: 1.07 },
      parts: [{ from: 3.38, to: 5.72, up: 6.13, radius: .94 }, { from: 7.36, to: 8.92, up: 6.52, radius: .49 },
        { from: -1.9, to: -4.91, up: 5.16, radius: .75 }, { from: -4.84, to: -9.47, up: 5.01, radius: .39 }],
    },
    walkSpeed: 2.4, sprintMul: 7.8 / 2.4, swimSpeed: 3.2, swimDepth: 5.71,
    turn: 41, turnRadius: 3.15, strafe: false, jumpSpeed: 0, stamina: { sprint: 29, regen: 9, jump: 0 },
    camera: { height: 8.62, distance: 17.2, forward: 2.4, avoidBody: true },
    playable: true, knockable: true, temper: "hunts", sight: 54, leash: 126,
    fists: 500, bite: { ...bite, harvest: "carrion" },
    combat: {
      ai: { primary: { bearing: 0, distance: 7, arc: 13 } },
      primary: { ...bite, name: "Bite", clip: "attack", socket: "bite", bones, through: 19, radius: 2.15,
        damage: 500, type: "melee", knockback: 7 },
      secondary: { name: "Roar", clip: "roar", socket: "mouth", bones, ticks: 60, lands: 17, through: 17,
        reach: 9, radius: .5, damage: 0, type: "melee", stamina: 0, cooldown: 120 },
    },
    slots: 250, keeps: 4, torporDrain: 120, killXp: 500, takes: { bullet: .7 },
    taming: { a0: 5000, a1: 160, foodBase: .002314, proneMult: 160.0563, k: 1.25 },
    eats: [{ item: "core:meat_prime", food: 50, affinity: 150 }, { item: "core:meat_prime_cooked", food: 50, affinity: 75 },
      { item: "core:meat", food: 50, affinity: 50 }, { item: "core:meat_cooked", food: 25, affinity: 25 }],
    food: { max: 4000, perHour: .002314 * 3 * 140 },
    breeds: { egg: "core:egg_giga", incubate: 179985.601, mature: 878348.704, scale: .16 },
    feces: "core:feces_large", corpse: { health: 1600, roll: 10 }, size: "apex",
    drops: [{ item: "core:meat", min: 1, max: 3, weight: 6, favoured: "stone" },
      { item: "core:hide", min: 1, max: 2, weight: 4, favoured: "wood" },
      { item: "core:meat_prime", min: 1, max: 1, weight: 2, favoured: "stone" }],
    stats: { health: [80000, .0005, .0004], stamina: [400, .0005, .01], oxygen: [150, .0025, .025], food: [4000, .0025, .025],
      weight: [700, .01, .01], melee: [1, .05, .0085], speed: [1, 0, .0031], torpidity: [10000, .06, 0] },
    tamedHealth: 17000 / 80000,
  },
  ...eggs("giga", "xl", color, .21, .54, 80, 100),
  { type: "item", class: "saddle", id: "core:saddle_giga", label: "Giganotosaurus saddle", color: 3, stack: 1, weight: 20,
    saddle: { fits: "core:giga", armor: 25, seats: [{
      id: "rider", driver: true, socket: "seat", anchor: [0, 6.928, 3.04], entry: [3.15, 0, 3.04],
      rider: { hands: ["grip_l", "grip_r"], feet: ["rest_l", "rest_r"], knees: ["knee_l", "knee_r"],
        soles: { sockets: ["sole_l", "sole_r"], half: [.077, .093] },
        grips: { radius: .019, span: [-.075, .08], forearmAlignment: 75 } },
    }] } },
  ...making("saddle_giga", "Giganotosaurus saddle", 96, 75, 1, 12,
    [["hide", 680], ["fiber", 350], ["ingot", 120]], 1212, "smithy"),
];
