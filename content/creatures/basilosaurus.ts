import type { Def } from "../../shared/content/defs.ts";
import { making } from "../craft.ts";
import { BASILOSAURUS_REGIONS, BASILOSAURUS_RIDER, BASILOSAURUS_SEAT_ANCHOR } from "./basilosaurus-fit.ts";

const bite = { reach: 7.45, ticks: 27, lands: 12, stamina: 8 };
export const BASILOSAURUS: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:basilosaurus", tag: "basilosaurus", aliases: ["basilo", "Basilosaurus_Character_BP_C"],
    mesh: "core:basilosaurus", skeleton: "basilosaurus", color: BASILOSAURUS_REGIONS[0]!.colors[0][0], regions: BASILOSAURUS_REGIONS,
    radius: 1, height: 2.86, eyeHeight: 1.71, mass: 7800, drag: 800,
    footprint: { back: -10.7, front: 5.86, radius: .94, head: { ahead: 5.92, up: 1.44, radius: .64 } },
    aquatic: true, swimDepth: 2.8, walkSpeed: 0, jumpSpeed: 0, strafe: false, turn: 42,
    swimSpeed: 3.6, sprintMul: 6.4 / 3.6, tamedSwimSpeed: 6.4, tamedSwimBackSpeed: 2, tamedSprintMul: 11.2 / 6.4,
    stamina: { sprint: 8, regen: 12, jump: 0 },
    camera: { height: 4.15, distance: 13, forward: 1.8, avoidBody: true },
    playable: true, knockable: true, temper: "defends", sight: 22, leash: 48,
    fists: 47, bite: { ...bite, harvest: "carrion" },
    combat: {
      ai: { primary: { bearing: 0, distance: 5.95, arc: 12 } },
      primary: { ...bite, name: "Bite", clip: "attack", socket: "bite", through: 15, radius: .88, damage: 47, type: "melee" },
    },
    slots: 150, keeps: 4, torporDrain: .5, killXp: 125, takes: { bullet: .7 },
    taming: { a0: 450, a1: 24, foodBase: .003, proneMult: 1, k: .25, handSeconds: 12 },
    eats: [{ item: "core:meat_prime", food: 50, affinity: 150 }, { item: "core:meat", food: 50, affinity: 50 },
      { item: "core:meat_fish", food: 25, affinity: 25 }],
    food: { max: 8000, perHour: .48 }, breeds: { incubate: 42857, mature: 333333, scale: .2 },
    corpse: { health: 780, roll: 13 },
    drops: [{ item: "core:oil", min: 2, max: 4, weight: 6 }, { item: "core:meat", min: 2, max: 4, weight: 6 },
      { item: "core:meat_prime", min: 1, max: 2, weight: 1 }, { item: "core:hide", min: 2, max: 4, weight: 4 }],
    stats: { health: [2400, .2, .054], stamina: [300, .1, .1], food: [8000, .1, .1],
      weight: [700, .02, .04], melee: [1, .05, .017], speed: [1, 0, .01], torpidity: [2000, .06, 0] },
    tameBonus: { health: [.07, 0], melee: [.07, .176], torpidity: [.5, 0] },
  },
  { type: "item", class: "saddle", id: "core:saddle_basilosaurus", label: "Basilosaurus saddle", color: 3, stack: 1, weight: 20,
    saddle: { fits: "core:basilosaurus", armor: 25, seats: [{ id: "rider", driver: true, socket: "seat",
      anchor: BASILOSAURUS_SEAT_ANCHOR, entry: [1.75, 1.15, 1.25], rider: BASILOSAURUS_RIDER }] } },
  ...making("saddle_basilosaurus", "Basilosaurus saddle", 60, 30, 1, 10,
    [["hide", 200], ["fiber", 250], ["ingot", 55]], 100, "smithy"),
];
