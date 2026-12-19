import type { Def } from "../../shared/content/defs.ts";
import type { Breath } from "../../shared/sim/wyvern.ts";
import { making } from "../craft.ts";
import { ARTHROPLUERA_REGIONS, ARTHROPLUERA_RIDER, ARTHROPLUERA_SEAT_ANCHOR } from "./arthropluera-fit.ts";

const color = ARTHROPLUERA_REGIONS[0]!.colors[0][0];
const bite = { reach: 3.85, ticks: 24, lands: 11, stamina: 7 };
const spit: Breath = {
  name: "Acid spit", element: "poison", ticks: 30, release: 13, count: 1, interval: 1, stamina: 24, cooldown: 105,
  reach: 23, speed: 28, radius: .28, gravity: 5, splash: 1.2, damage: 30, corrosion: 55, colors: [0xffffc5, 0xd7f338, 0x58c629],
};

export const ARTHROPLUERA: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:arthropluera", tag: "arthro", aliases: ["arthro", "Arthro_Character_BP_C"],
    mesh: "core:arthropluera", skeleton: "arthropluera", color, regions: [...ARTHROPLUERA_REGIONS, null], blood: "cold",
    radius: .58, height: 1.36, eyeHeight: .9, mass: 420, drag: 150,
    footprint: { back: -2.5, front: 2.53, radius: .54, head: { ahead: 2.37, up: .8, radius: .34 } },
    walkSpeed: 1.95, sprintMul: 5.6 / 1.95, swimSpeed: 2.8, turn: 76, turnRadius: 2.65, strafe: false, jumpSpeed: 0,
    stamina: { sprint: 6, regen: 8, jump: 0 },
    camera: { height: 2.58, distance: 6.2, forward: .65, avoidBody: true },
    playable: true, knockable: true, temper: "hunts", sight: 16, leash: 44,
    fists: 18, bite: { ...bite, harvest: "carrion" },
    combat: {
      ai: { primary: { bearing: 0, distance: 3.1, arc: 12 } },
      primary: { ...bite, name: "Chew", clip: "attack", socket: "bite", through: 14, radius: .54, damage: 18, siege: 9, type: "melee" },
      secondary: { name: spit.name, clip: "spit", socket: "mouth", spit, braced: true,
        reach: spit.reach, radius: spit.radius, damage: spit.damage, type: "energy",
        ticks: spit.ticks, lands: spit.release, through: spit.release, stamina: spit.stamina, cooldown: spit.cooldown },
    },
    slots: 90, keeps: 4, torporDrain: 1.2, killXp: 48, takes: { bullet: 3, explosive: 5 },
    taming: { a0: 280, a1: 12, foodBase: .003, proneMult: 1, k: .25, handSeconds: 9 },
    eats: [{ item: "core:spoiled_meat", food: 50, affinity: 50 }],
    food: { max: 1200, perHour: .003 * 140 },
    feces: "core:feces_medium", corpse: { health: 210, roll: 6 },
    drops: [{ item: "core:chitin", min: 1, max: 3, weight: 5, favoured: "wood" },
      { item: "core:meat", min: 1, max: 2, weight: 3, favoured: "stone" }],
    stats: { health: [500, .2, .054], stamina: [200, .1, .1], food: [1200, .1, .1],
      weight: [300, .02, .04], melee: [1, .05, .017], speed: [1, 0, .01], torpidity: [500, .06, 0] },
    tameBonus: { health: [.07, 0], melee: [.07, .176], torpidity: [.5, 0] },
  },
  { type: "item", class: "saddle", id: "core:saddle_arthropluera", label: "Arthropluera saddle", color: 3, stack: 1, weight: 20,
    saddle: { fits: "core:arthropluera", armor: 25, seats: [{ id: "rider", driver: true, socket: "seat",
      anchor: ARTHROPLUERA_SEAT_ANCHOR, entry: [1.42, 0, ARTHROPLUERA_SEAT_ANCHOR[2]], rider: ARTHROPLUERA_RIDER }] } },
  ...making("saddle_arthropluera", "Arthropluera saddle", 54, 30, 1, 10,
    [["hide", 260], ["fiber", 140], ["ingot", 40], ["paste", 100], ["obsidian", 35]], 88, "smithy"),
];
