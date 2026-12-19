import type { Def } from "../../shared/content/defs.ts";
import { making } from "../craft.ts";
import { eggs, region } from "../creature-traits.ts";

export const KAPROSUCHUS_REGIONS = [
  region("Scales", 0x595237, 0x4c5944, 0x4b4d56),
  region("Flank bars", 0xa46c33, 0x976c4e, 0x62652d),
  region("Belly", 0xcdac76, 0xc7b38a, 0xb7c4ad),
  region("Back armour", 0xaf5420, 0x713827, 0x444633),
  region("Feet", 0x5b4930, 0x343538, 0x67472f),
  region("Face", 0x674b37, 0x473526, 0x70522b),
];
const color = KAPROSUCHUS_REGIONS[0]!.colors[0][0];
const bite = { reach: 2.72, ticks: 19, lands: 8, stamina: 5 };
const bones = ["neck_1", "neck_2", "head", "jaw"];

export const KAPROSUCHUS: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:kaprosuchus", tag: "kaprosuchus", aliases: ["kapro", "Kaprosuchus_Character_BP_C"],
    mesh: "core:kaprosuchus", skeleton: "kaprosuchus", color, regions: KAPROSUCHUS_REGIONS,
    radius: .55, height: 1.28, eyeHeight: 1.08, mass: 425, drag: 410.23, solidBody: true,
    footprint: {
      back: -.65, front: .78, radius: .526, head: { ahead: 1.43, up: .898, radius: .286 },
      parts: [{ from: .78, to: 1.218, up: .849, radius: .343 }, { from: 1.52, to: 1.956, up: .94, radius: .165 },
        { from: -.68, to: -1.185, up: .837, radius: .263 }, { from: -1.21, to: -2.071, up: .785, radius: .141 },
        { from: -2.11, to: -2.8, up: .733, radius: .084 }],
    },
    walkSpeed: 1.8, sprintMul: 6.75 / 1.8, swimSpeed: 2.2, swimDepth: .93, swimEyeHeight: 1.125,
    jumpSpeed: 5.76, turn: 153, turnRadius: .88, strafe: false, stamina: { sprint: 6, regen: 10, jump: 14 },
    camera: { height: 2.46, distance: 4.9, forward: .55, avoidBody: true },
    playable: true, knockable: true, temper: "hunts", sight: 21, leash: 45,
    fists: 25, bite: { ...bite, harvest: "carrion" }, combat: {
      ai: { primary: { bearing: 0, distance: 1.94, arc: 17 } },
      primary: { ...bite, name: "Bite", clip: "attack", socket: "bite", bones,
        through: 11, radius: .49, damage: 25, type: "melee" },
      secondary: { name: "Leaping grab", clip: "attack_right", socket: "grab", bones, through: 22, radius: .61,
        ticks: 30, leap: 4, lands: 12, stamina: 50, cooldown: 60, reach: 2.72, damage: 45, type: "melee",
        impale: { socket: "grab", maxDrag: 100, maxHealthFraction: 1, seconds: 8, staminaPerSecond: 7, damagePerSecond: 0 } },
    },
    slots: 65, keeps: 4, torporDrain: .3, killXp: 21, takes: { bullet: .7 },
    taming: { a0: 2000, a1: 75, foodBase: .001543, proneMult: 648.0881, k: 2.5 },
    eats: [{ item: "core:meat", food: 50, affinity: 50 }, { item: "core:meat_cooked", food: 25, affinity: 25 },
      { item: "core:meat_fish", food: 25, affinity: 25 }, { item: "core:meat_fish_cooked", food: 12.5, affinity: 12.5 }],
    food: { max: 1200, perHour: .001543 * 140 },
    breeds: { egg: "core:egg_kaprosuchus", incubate: 7199.42405, mature: 133333.333, scale: .24 },
    feces: "core:feces_medium", corpse: { health: 225, roll: 10 },
    drops: [{ item: "core:hide", min: 1, max: 2, weight: 5, favoured: "wood" },
      { item: "core:meat", min: 1, max: 3, weight: 6, favoured: "stone" }],
    stats: { health: [200, .2, .054], stamina: [350, .1, .1], oxygen: [150, .1, .1], food: [1200, .1, .1],
      weight: [140, .02, .04], melee: [1, .05, .017], speed: [1, 0, .01], torpidity: [200, .06, 0] },
    tameBonus: { health: [.07, 0], melee: [.07, .176], speed: [.2, 0], torpidity: [.5, 0] },
  },
  ...eggs("kaprosuchus", "m", color, .09, .24, 12, 55),
  { type: "item", class: "saddle", id: "core:saddle_kaprosuchus", label: "Kaprosuchus saddle", color: 3, stack: 1, weight: 20,
    saddle: { fits: "core:kaprosuchus", armor: 25, seats: [{ id: "rider", driver: true, socket: "seat",
      anchor: [0, 1.345, -.072], entry: [1.24, 0, -.072], rider: {
        hands: ["grip_l", "grip_r"], knees: ["knee_l", "knee_r"], feet: ["rest_l", "rest_r"],
        grips: { radius: .017, span: [-.075, .08], forearmAlignment: 75 },
        soles: { sockets: ["sole_l", "sole_r"], half: [.083, .106] },
      } }] } },
  ...making("saddle_kaprosuchus", "Kaprosuchus saddle", 39, 28, 1, 10, [["hide", 165], ["fiber", 120], ["keratin", 65]]),
];
