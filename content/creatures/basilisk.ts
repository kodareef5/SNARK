import type { Def } from "../../shared/content/defs.ts";
import { making } from "../craft.ts";
import { BASILISK_REGIONS, BASILISK_RIDER, BASILISK_SEAT_ANCHOR } from "./basilisk-fit.ts";

const color = BASILISK_REGIONS[0]!.colors[0][0];
const bite = { reach: 5.38, ticks: 28, lands: 13, stamina: 10 };

export const BASILISK: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:basilisk", tag: "basilisk", aliases: ["Basilisk_Character_BP_C"],
    mesh: "core:basilisk", skeleton: "basilisk", color, regions: BASILISK_REGIONS, blood: "cold",
    radius: .605, height: 2.86, eyeHeight: 2.13, mass: 1500, drag: 425,
    footprint: { back: -3.57, front: 1.86, radius: .61, head: { ahead: 3.16, up: 2.13, radius: .58 },
      parts: [{ from: 1.2, to: 2.69, up: 1.81, radius: .62 }, { from: -3, to: -5.44, up: .35, radius: .4 }] },
    walkSpeed: 2.4, sprintMul: 7.4 / 2.4, swimSpeed: 3.5, turn: 56, strafe: false, jumpSpeed: 0,
    stamina: { sprint: 7, regen: 9, jump: 0 },
    camera: { height: 3.7, distance: 9.5, forward: 1.12, avoidBody: true },
    playable: true, knockable: true, temper: "hunts", sight: 22, leash: 58,
    fists: 55, bite: { ...bite, harvest: "carrion" },
    combat: {
      burrow: true,
      ai: { primary: { bearing: 0, distance: 4.54, arc: 10 } },
      primary: { ...bite, name: "Venom bite", clip: "attack", socket: "bite", through: 16, radius: .7, damage: 55, type: "melee" },
      weight: [{ item: "core:stone", mult: .25 }],
    },
    slots: 180, keeps: 4, torporDrain: 2, killXp: 80, takes: { bullet: .7 },
    taming: { a0: 2700, a1: 110, foodBase: .004167, proneMult: 200, k: .25 },
    eats: [{ item: "core:rex_egg_fertile", food: 80, affinity: 1500 },
      { item: "core:meat_prime", food: 50, affinity: 150 }, { item: "core:meat", food: 50, affinity: 50 }],
    food: { max: 2500, perHour: .004167 * 140 },
    feces: "core:feces_large", corpse: { health: 680, roll: 10 },
    drops: [{ item: "core:hide", min: 1, max: 3, weight: 5, favoured: "wood" },
      { item: "core:meat", min: 1, max: 3, weight: 6, favoured: "stone" }],
    stats: { health: [2750, .2, .054], stamina: [650, .1, .1], oxygen: [150, .1, .1], food: [2500, .1, .1],
      weight: [2200, .02, .04], melee: [1, .05, .017], speed: [1, 0, .01], torpidity: [1750, .06, 0] },
    tameBonus: { health: [.07, 0], melee: [.07, .176], torpidity: [.5, 0] },
  },
  { type: "item", class: "saddle", id: "core:saddle_basilisk", label: "Basilisk saddle", color: 3, stack: 1, weight: 20,
    saddle: { fits: "core:basilisk", armor: 25, seats: [{ id: "rider", driver: true, socket: "seat",
      anchor: BASILISK_SEAT_ANCHOR, entry: [1.55, 0, 0], rider: BASILISK_RIDER }] } },
  ...making("saddle_basilisk", "Basilisk saddle", 85, 28, 1, 10, [["hide", 270], ["fiber", 200], ["ingot", 40], ["paste", 85]], 130, "smithy"),
  { type: "buff", id: "core:basilisk_venom", label: "Basilisk venom", color: 17, seconds: 10, torpor: 16.5 },
];
