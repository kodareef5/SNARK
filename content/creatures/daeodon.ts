import type { Def } from "../../shared/content/defs.ts";
import { making } from "../craft.ts";
import { region } from "../creature-traits.ts";

export const DAEODON_REGIONS = [
  region("Flank", 0x976f53, 0x544039, 0xba916b),
  region("Legs", 0x49352b, 0x392d29, 0x674437),
  region("Mane", 0x9b3c1d, 0x3e2b23, 0xb46027),
  region("Belly", 0xbf9878, 0x936d58, 0xdec8a9),
  region("Snout", 0x654736, 0x3d302b, 0x92674a),
  region("Guard hairs", 0x64554a, 0x493932, 0x948577),
];

const bite = { reach: 3.15, ticks: 20, lands: 9, stamina: 5 };

export const DAEODON: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:daeodon", tag: "daeodon", aliases: ["daedon", "deadon", "Daeodon_Character_BP_C"],
    mesh: "core:daeodon", skeleton: "daeodon", color: DAEODON_REGIONS[0]!.colors[0][0], regions: DAEODON_REGIONS,
    radius: .68, height: 2.4, eyeHeight: 1.9, mass: 950, drag: 250,
    footprint: { back: -.92, front: 1.1, radius: .65, head: { ahead: 2.12, up: 1.74, radius: .5 } },
    walkSpeed: 1.6, sprintMul: 8.48 / 1.6, swimSpeed: 3, swimDepth: 1.55, swimEyeHeight: 1.85,
    turn: 136, strafe: false, jumpSpeed: 5.5, stamina: { sprint: 7, regen: 9, jump: 15 },
    camera: { height: 3.22, distance: 5.9, forward: .55, avoidBody: true },
    playable: true, knockable: true, temper: "hunts", sight: 18, leash: 48,
    fists: 29, bite: { ...bite, harvest: "carrion" },
    combat: {
      ai: { primary: { bearing: 0, distance: 2.15, arc: 16 } },
      primary: { ...bite, name: "Bite", clip: "attack", socket: "bite", through: 11, radius: .86, damage: 29, type: "melee" },
    },
    slots: 120, keeps: 4, torporDrain: 1.9, killXp: 32, takes: { bullet: .7 },
    taming: { a0: 2000, a1: 100, foodBase: .003086, proneMult: 324.05, k: 3.125 },
    eats: [{ item: "core:meat_prime", food: 50, affinity: 150 }, { item: "core:meat_prime_cooked", food: 50, affinity: 75 },
      { item: "core:meat", food: 10, affinity: 50 }, { item: "core:meat_cooked", food: 25, affinity: 25 }],
    food: { max: 2500, perHour: .003086 * 140 },
    breeds: { incubate: 28571.4286, mature: 166666.67, scale: .24 },
    feces: "core:feces_medium", corpse: { health: 340, roll: 10 },
    drops: [{ item: "core:hide", min: 1, max: 2, weight: 5, favoured: "wood" },
      { item: "core:meat", min: 1, max: 3, weight: 6, favoured: "stone" },
      { item: "core:meat_prime", min: 1, max: 1, weight: 1, favoured: "stone" }],
    stats: { health: [900, .2, .054], stamina: [250, .1, .1], oxygen: [150, .1, .1], food: [2500, .1, .1],
      weight: [400, .02, .04], melee: [1, .05, .017], speed: [1, 0, .01], torpidity: [800, .06, 0] },
    tameBonus: { health: [.07, 0], food: [0, .15], melee: [.056, .154], speed: [.3, 0], torpidity: [.5, 0] },
  },
  { type: "item", class: "saddle", id: "core:saddle_daeodon", label: "Daeodon saddle", color: 3, stack: 1, weight: 20,
    saddle: { fits: "core:daeodon", armor: 25, seats: [{ id: "rider", driver: true, socket: "seat",
      anchor: [0, 2.194, -.30], entry: [1.42, 0, -.30],
      rider: { hands: ["grip_l", "grip_r"], knees: ["knee_l", "knee_r"], feet: ["rest_l", "rest_r"],
        grips: { radius: .018, span: [-.07, .075], forearmAlignment: 75 },
        soles: { sockets: ["sole_l", "sole_r"], half: [.077, .097] } } }] } },
  ...making("saddle_daeodon", "Daeodon saddle", 59, 24, 1, 10,
    [["hide", 290], ["fiber", 155], ["ingot", 20]], 144, "smithy"),
];
