import type { Def } from "../../shared/content/defs.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { making } from "../craft.ts";
import { eggs } from "../creature-traits.ts";
import { ALLOSAUR_REGIONS, ALLOSAUR_RIDER, ALLOSAUR_SEAT_ANCHOR } from "./allosaur-fit.ts";

const color = ALLOSAUR_REGIONS[0]!.colors[0][0];
const bite = { reach: 4.15, ticks: 21, lands: 10, stamina: 7 };

export const ALLOSAUR: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:allosaur", tag: "allo", aliases: ["allo", "allosaurus", "Allo_Character_BP_C"],
    mesh: "core:allosaur", skeleton: "allosaur", color, regions: ALLOSAUR_REGIONS,
    radius: .64, height: 3, eyeHeight: 2.78, mass: 1800, drag: 250,
    footprint: { back: -1.53, front: 1.52, radius: .65, head: { ahead: 3.02, up: 2.63, radius: .39 },
      parts: [{ from: 1, to: 1.94, up: 2.06, radius: .4 }, { from: -1.04, to: -1.9, up: 1.95, radius: .3 }] },
    walkSpeed: 2.4, sprintMul: 11.4 / 2.4, swimSpeed: 3, turn: 79, strafe: false, jumpSpeed: 0,
    stamina: { sprint: 6, regen: 10, jump: 0 },
    camera: { height: 3.65, distance: 6.8, forward: .7, avoidBody: true },
    playable: true, knockable: true, temper: "hunts", sight: 28, leash: 65,
    fists: 35, bite: { ...bite, harvest: "carrion" },
    combat: {
      pack: true,
      ai: { primary: { bearing: 0, distance: 3.3, arc: 15 } },
      primary: { ...bite, name: "Bite", clip: "attack", bones: ["neck_1", "neck_2", "head", "jaw"], socket: "bite", through: 12, radius: .81, damage: 35, type: "melee" },
      secondary: { name: "Gash", clip: "gash", socket: "bite", leaderOnly: true, reach: 4.5, ticks: 30, lands: 13, through: 16,
        radius: .81, damage: 25, type: "melee", stamina: 20, cooldown: 12 * TICK_RATE },
    },
    slots: 140, keeps: 4, torporDrain: 1.2, killXp: 50, takes: { bullet: .7 },
    taming: { a0: 2000, a1: 100, foodBase: .003086, proneMult: 260, k: .5 },
    eats: [{ item: "core:meat_prime", food: 50, affinity: 150 }, { item: "core:meat_prime_cooked", food: 50, affinity: 75 },
      { item: "core:meat", food: 50, affinity: 50 }, { item: "core:meat_cooked", food: 25, affinity: 25 }],
    food: { max: 3000, perHour: .003086 * 140 },
    breeds: { egg: "core:egg_allosaur", incubate: 5999.52, mature: 166666.67, scale: .22 },
    feces: "core:feces_medium", corpse: { health: 440, roll: 10 },
    drops: [{ item: "core:meat", min: 1, max: 3, weight: 6, favoured: "stone" },
      { item: "core:hide", min: 1, max: 2, weight: 4, favoured: "wood" },
      { item: "core:meat_prime", min: 1, max: 1, weight: 1, favoured: "stone" }],
    stats: { health: [630, .2, .054], stamina: [250, .1, .1], oxygen: [150, .1, .1], food: [3000, .1, .1],
      weight: [380, .02, .04], melee: [1, .05, .017], speed: [1, 0, .01], torpidity: [1000, .06, 0] },
    tameBonus: { health: [.07, 0], melee: [.07, .176], torpidity: [.5, 0] },
  },
  ...eggs("allosaur", "l", color, .12, .33, 12, 80),
  { type: "item", class: "saddle", id: "core:saddle_allosaur", label: "Allosaurus saddle", color: 3, stack: 1, weight: 20,
    saddle: { fits: "core:allosaur", armor: 25, seats: [{ id: "rider", driver: true, socket: "seat",
      anchor: ALLOSAUR_SEAT_ANCHOR, entry: [1.45, 0, ALLOSAUR_SEAT_ANCHOR[2]],
      rider: ALLOSAUR_RIDER }] } },
  ...making("saddle_allosaur", "Allosaurus saddle", 67, 35, 1, 10, [["hide", 320], ["fiber", 170], ["ingot", 30]], 88, "smithy"),
  { type: "buff", id: "core:gashed", label: "Gashed · bleeding and slowed", color: 3, seconds: 10, speed: .5 },
];
