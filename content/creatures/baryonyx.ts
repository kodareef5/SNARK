import type { Def } from "../../shared/content/defs.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { making } from "../craft.ts";
import { eggs, region } from "../creature-traits.ts";

export const BARYONYX_REGIONS = [
  region("Body", 0x50592e, 0x526644, 0x697258),
  region("Stripes", 0x9e5d1c, 0x875232, 0xb08032),
  region("Belly", 0xddc69c, 0xafa283, 0xb8a584),
  region("Spine", 0x5f3811, 0x393d33, 0x6c4936),
  region("Hands and feet", 0x9f7143, 0x6b5747, 0x7c8549),
  region("Head", 0x5d6a39, 0x645a40, 0x59604e),
];

export const BARYONYX_SEAT_ANCHOR = [0, 2.577, .565] as const;
export const BARYONYX_SPIN_COOLDOWN = 6;
export const BARYONYX_STUN_SECONDS = 4;
const bite = { reach: 4.65, ticks: 21, lands: 10, stamina: 6 };
const color = BARYONYX_REGIONS[0]!.colors[0][0];

export const BARYONYX: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:baryonyx", tag: "baryonyx", aliases: ["bary", "Baryonyx_Character_BP_C"],
    mesh: "core:baryonyx", skeleton: "baryonyx", color, regions: BARYONYX_REGIONS,
    radius: .58, height: 2.86, eyeHeight: 2.65, mass: 1200, drag: 210,
    footprint: { back: -1.1, front: 1.15, radius: .57, head: { ahead: 3.05, up: 2.62, radius: .36 } },
    walkSpeed: 2.25, sprintMul: 10.8 / 2.25, swimSpeed: 8.5, swimDepth: 2.1, swimEyeHeight: 2.65,
    turn: 115, strafe: false, jumpSpeed: 5.8, stamina: { sprint: 6, regen: 10, jump: 12 },
    camera: { height: 3.42, distance: 6.3, forward: .6, avoidBody: true },
    playable: true, knockable: true, temper: "hunts", sight: 22, leash: 54,
    fists: 35, bite: { ...bite, harvest: "carrion" },
    combat: {
      ai: { primary: { bearing: 0, distance: 3.1, arc: 14 } },
      primary: { ...bite, name: "Bite", clip: "attack", bones: ["neck_1", "neck_2", "head", "jaw"], socket: "bite", through: 12, radius: .74, damage: 35, type: "melee" },
      secondary: { name: "Tailspin", clip: "tailspin", socket: "tail_sweep", waterOnly: true, braced: true,
        ticks: 30, lands: 5, through: 25, stamina: 30, cooldown: BARYONYX_SPIN_COOLDOWN * TICK_RATE, radius: 1.7, reach: 4.6, damage: 25, type: "melee" },
    },
    slots: 100, keeps: 4, torporDrain: 1.5, killXp: 32, takes: { bullet: .7 },
    taming: { a0: 2000, a1: 100, foodBase: .003086, proneMult: 260, k: .25 },
    eats: [{ item: "core:meat_fish", food: 25, affinity: 50 }, { item: "core:meat_fish_cooked", food: 12.5, affinity: 25 }],
    food: { max: 2250, perHour: .003086 * 140 },
    breeds: { egg: "core:egg_baryonyx", incubate: 7199, mature: 166666.67, scale: .22 },
    feces: "core:feces_medium", corpse: { health: 360, roll: 10 },
    drops: [{ item: "core:hide", min: 1, max: 2, weight: 5, favoured: "wood" },
      { item: "core:meat", min: 1, max: 3, weight: 6, favoured: "stone" }],
    stats: { health: [440, .2, .054], stamina: [325, .1, .1], food: [2250, .1, .1],
      weight: [325, .02, .04], melee: [1, .05, .017], speed: [1, 0, .01], torpidity: [400, .06, 0] },
    tameBonus: { health: [.07, 0], melee: [.07, .176], torpidity: [.5, 0] },
  },
  ...eggs("baryonyx", "m", color, .09, .24, 12, 55),
  { type: "item", class: "saddle", id: "core:saddle_baryonyx", label: "Baryonyx saddle", color: 3, stack: 1, weight: 20,
    saddle: { fits: "core:baryonyx", armor: 25, seats: [{ id: "rider", driver: true, socket: "seat",
      anchor: BARYONYX_SEAT_ANCHOR, entry: [1.35, 0, .565],
      rider: { hands: ["grip_l", "grip_r"], knees: ["knee_l", "knee_r"], feet: ["rest_l", "rest_r"],
        grips: { radius: .018, span: [-.07, .075], forearmAlignment: 75 },
        soles: { sockets: ["sole_l", "sole_r"], half: [.077, .097] } } }] } },
  ...making("saddle_baryonyx", "Baryonyx saddle", 49, 24, 1, 10, [["hide", 225], ["fiber", 350], ["ingot", 25]], 70.4, "smithy"),
  { type: "buff", id: "core:tailspin_stun", label: "Tailspin stun", color: 6, seconds: BARYONYX_STUN_SECONDS, root: true },
  { type: "item", class: "consumable", id: "core:meat_fish", label: "raw fish meat", color: 3, stack: 40, weight: .1,
    spoilHours: 1200 / 140, spoilsInto: "core:spoiled_meat", cooks: { into: "core:meat_fish_cooked", seconds: 20 },
    eat: { food: 5 }, use: { adds: [{ stat: "health", amount: -1.5 }] } },
  { type: "item", class: "consumable", id: "core:meat_fish_cooked", label: "cooked fish meat", color: 3, stack: 50, weight: .1,
    spoilHours: 1800 / 140, spoilsInto: "core:spoiled_meat", eat: { food: 12.5, health: 8 } },
];
