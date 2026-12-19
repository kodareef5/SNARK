import type { Def } from "../../shared/content/defs.ts";
import { making } from "../craft.ts";
import { eggs, region } from "../creature-traits.ts";

export const CARNO_REGIONS = [
  region("Hide", 0x90471d, 0x694333, 0x637050),
  region("Stripes", 0x4d2e15, 0x3a393c, 0x333b29),
  region("Belly", 0xc6915a, 0xbeac93, 0x998063),
  region("Spine", 0x76331a, 0x653231, 0x534131),
  region("Hands and feet", 0x884b1d, 0x594c40, 0x795937),
  region("Horns", 0x926e46, 0xbbac80, 0x423733),
];

const color = CARNO_REGIONS[0]!.colors[0][0];
const bite = { reach: 4, ticks: 21, lands: 10, stamina: 6 };

export const CARNO: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:carno", tag: "carno", aliases: ["carnotaurus", "Carno_Character_BP_C"],
    mesh: "core:carno", skeleton: "carno", color, regions: CARNO_REGIONS,
    radius: .59, height: 2.66, eyeHeight: 2.36, mass: 1450, drag: 250,
    footprint: { back: -1.24, front: 1.43, radius: .59, head: { ahead: 2.79, up: 2.3, radius: .38 },
      parts: [{ from: 1, to: 1.67, up: 1.78, radius: .36 }, { from: 1.68, to: 2.26, up: 2.08, radius: .31 },
        { from: -.85, to: -1.72, up: 1.76, radius: .26 }, { from: -1.72, to: -2.34, up: 1.75, radius: .17 }] },
    walkSpeed: 2.4, sprintMul: 5, swimSpeed: 3, turn: 97, strafe: false, jumpSpeed: 0,
    stamina: { sprint: 6, regen: 10, jump: 0 },
    camera: { height: 3.25, distance: 6.2, forward: .65, avoidBody: true },
    playable: true, knockable: true, temper: "hunts", sight: 26, leash: 60,
    fists: 35, bite: { ...bite, harvest: "carrion" },
    combat: {
      ai: { primary: { bearing: 0, distance: 3.05, arc: 16 }, charge: { minDistance: 7, maxDistance: 18 } },
      primary: { ...bite, name: "Bite", clip: "attack", bones: ["neck_1", "neck_2", "head", "jaw"], socket: "bite",
        through: 12, radius: .76, damage: 35, type: "melee" },
      charge: { minWindup: 7, windup: 30, duration: 66, recovery: 18, cooldown: 120, speed: 13.5, turn: 43,
        stamina: 12, staminaPerSecond: 14,
        attack: { name: "Gore", clip: "charge", socket: "horns", ticks: 66, lands: 1, through: 65,
          reach: 3.8, radius: .85, damage: 45, type: "melee", stamina: 0, knockback: 5, pierce: .3 } },
    },
    slots: 100, keeps: 4, torporDrain: .8, killXp: 32, takes: { bullet: .7 },
    taming: { a0: 2000, a1: 100, foodBase: .003086, proneMult: 260, k: .5 },
    eats: [{ item: "core:meat_prime", food: 50, affinity: 150 }, { item: "core:meat_prime_cooked", food: 50, affinity: 75 },
      { item: "core:meat", food: 50, affinity: 50 }, { item: "core:meat_cooked", food: 25, affinity: 25 }],
    food: { max: 2000, perHour: .003086 * 140 },
    breeds: { egg: "core:egg_carno", incubate: 5999.52, mature: 166666.67, scale: .22 },
    feces: "core:feces_medium", corpse: { health: 370, roll: 10 },
    drops: [{ item: "core:meat", min: 1, max: 3, weight: 6, favoured: "stone" },
      { item: "core:hide", min: 1, max: 2, weight: 4, favoured: "wood" },
      { item: "core:meat_prime", min: 1, max: 1, weight: 1, favoured: "stone" }],
    stats: { health: [420, .2, .054], stamina: [300, .1, .1], oxygen: [150, .1, .1], food: [2000, .1, .1],
      weight: [300, .02, .04], melee: [1, .05, .017], speed: [1, 0, .01], torpidity: [350, .06, 0] },
    tameBonus: { health: [.07, 0], melee: [.07, .176], torpidity: [.5, 0] },
  },
  ...eggs("carno", "m", color, .09, .24, 12, 55),
  { type: "item", class: "saddle", id: "core:saddle_carno", label: "Carnotaurus saddle", color: 3, stack: 1, weight: 20,
    saddle: { fits: "core:carno", armor: 25, seats: [{ id: "rider", driver: true, socket: "seat",
      anchor: [0, 2.354, .65], entry: [1.35, 0, .65],
      rider: { hands: ["grip_l", "grip_r"], knees: ["knee_l", "knee_r"], feet: ["rest_l", "rest_r"],
        grips: { radius: .018, span: [-.07, .075], forearmAlignment: 75 },
        soles: { sockets: ["sole_l", "sole_r"], half: [.077, .097] } } }] } },
  ...making("saddle_carno", "Carnotaurus saddle", 46, 21, 1, 10, [["hide", 320], ["fiber", 170], ["ingot", 30]], 88, "smithy"),
];
