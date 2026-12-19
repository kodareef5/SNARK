import type { Def } from "../../shared/content/defs.ts";
import { making } from "../craft.ts";
import { region } from "../creature-traits.ts";

export const DIREBEAR_REGIONS = [
  region("Flanks", 0x6e4933, 0x544039, 0xba916b),
  region("Paws", 0x392921, 0x392d29, 0x674437),
  region("Shoulders", 0x926c4a, 0x3e2b23, 0xb46027),
  region("Belly", 0x805d3e, 0x936d58, 0xdec8a9),
  region("Snout", 0xad845c, 0x3d302b, 0x92674a),
  region("Back", 0x503726, 0x493932, 0x948577),
];

const bite = { reach: 2.95, ticks: 20, lands: 9, stamina: 5 };

export const DIREBEAR: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:direbear", tag: "direbear", aliases: ["bear", "Direbear_Character_BP_C"],
    mesh: "core:direbear", skeleton: "direbear", color: DIREBEAR_REGIONS[0]!.colors[0][0], regions: DIREBEAR_REGIONS,
    radius: 0.79, height: 2.46, eyeHeight: 1.99, mass: 1050, drag: 295,
    footprint: { back: -1.06, front: 1.05, radius: 0.79, head: { ahead: 1.74, up: 1.81, radius: .46 },
      parts: [{ from: .98, to: 1.51, up: 1.72, radius: .52 }] },
    walkSpeed: 1.8, sprintMul: 8.4 / 1.8, swimSpeed: 3, swimDepth: 1.52, swimEyeHeight: 1.99,
    turn: 121, strafe: false, jumpSpeed: 4.1, stamina: { sprint: 6, regen: 10, jump: 12 },
    camera: { height: 3.31, distance: 5.46, forward: .45, avoidBody: true },
    playable: true, knockable: true, temper: "defends", alarm: 14, sight: 16, leash: 46,
    fists: 35, bite: { ...bite, harvest: "carrion" },
    combat: {
      ai: { primary: { bearing: 0, distance: 2.06, arc: 16 } },
      primary: { ...bite, name: "Bite", clip: "attack", socket: "bite", through: 11, radius: 0.91, damage: 35, type: "melee" },
      secondary: { name: "Swipe", clip: "swipe", socket: "claw", through: 19, radius: .91, damage: 65,
        type: "melee", ticks: 32, lands: 13, reach: 3.1, stamina: 11, knockback: 3,
        harvest: { materials: ["plant"], power: 2, damage: 24, yields: [{ item: "core:fiber", mult: 4 }] } },
    },
    slots: 110, keeps: 4, torporDrain: 1.1, killXp: 32, takes: { bullet: .7 },
    taming: { a0: 2000, a1: 100, foodBase: .003086, proneMult: 324.05, k: 3.125 },
    eats: [{ item: "core:berry", food: 20, affinity: 20 },
      { item: "core:meat_prime", food: 50, affinity: 150 }, { item: "core:meat_prime_cooked", food: 50, affinity: 75 },
      { item: "core:meat", food: 50, affinity: 50 }, { item: "core:meat_cooked", food: 25, affinity: 25 }],
    food: { max: 3000, perHour: .003086 * 140 },
    breeds: { incubate: 28571.4286, mature: 166666.67, scale: .24 },
    feces: "core:feces_medium", corpse: { health: 360, roll: 10 },
    drops: [{ item: "core:hide", min: 1, max: 2, weight: 5, favoured: "wood" },
      { item: "core:meat", min: 1, max: 3, weight: 6, favoured: "stone" },
      { item: "core:meat_prime", min: 1, max: 1, weight: 1, favoured: "stone" }],
    stats: { health: [700, .2, .054], stamina: [250, .1, .1], oxygen: [150, .1, .1], food: [3000, .1, .1],
      weight: [650, .02, .04], melee: [1, .05, .017], speed: [1, 0, .01], torpidity: [1000, .06, 0] },
    tameBonus: { health: [.07, 0], food: [0, .15], melee: [.056, .154], speed: [.3, 0], torpidity: [.5, 0] },
  },
  { type: "item", class: "saddle", id: "core:saddle_direbear", label: "Dire bear saddle", color: 3, stack: 1, weight: 20,
    saddle: { fits: "core:direbear", armor: 25, seats: [{ id: "rider", driver: true, socket: "seat",
      anchor: [0, 2.225, -.52], entry: [1.58, 0, -.52],
      rider: { hands: ["grip_l", "grip_r"], knees: ["knee_l", "knee_r"], feet: ["rest_l", "rest_r"],
        grips: { radius: .018, span: [-.07, .075], forearmAlignment: 75 },
        soles: { sockets: ["sole_l", "sole_r"], half: [.077, .097] } } }] } },
  ...making("saddle_direbear", "Dire bear saddle", 45, 24, 1, 10,
    [["hide", 290], ["fiber", 155], ["ingot", 20]], 144, "smithy"),
];
