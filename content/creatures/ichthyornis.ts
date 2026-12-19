import type { Def } from "../../shared/content/defs.ts";
import { eggs, region } from "../creature-traits.ts";

export const ICHTHYORNIS_REGIONS = [
  region("Mantle", 0x54677e, 0x854955, 0x4c423c),
  region("Wing coverts", 0x497289, 0x578879, 0x717384),
  region("Breast and bars", 0xf6ecdf, 0xd8e3e7, 0xd1b99e),
  region("Wing tips", 0x34343a, 0x423939, 0x12141d),
  region("Bill and feet", 0xa8b070, 0xc37656, 0xe3d082),
  region("Crest", 0x9f965c, 0xf0cf95, 0xa14539),
];

const color = ICHTHYORNIS_REGIONS[0]!.colors[0][0];
export const ICHTHYORNIS: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:ichthyornis", tag: "ichthyornis",
    aliases: ["seagull", "fishbird", "Ichthyornis_Character_BP_C"],
    mesh: "core:ichthyornis", skeleton: "ichthyornis", color, regions: ICHTHYORNIS_REGIONS,
    radius: .132, height: .469, eyeHeight: .356, mass: 3, drag: 25, size: "small", carriable: true,
    footprint: { back: -.185, front: .06, radius: .117, head: { ahead: .152, up: .346, radius: .086 },
      parts: [{ from: .197, to: .323, up: .337, radius: .031 }] },
    walkSpeed: .75, sprintMul: 1.3, swimSpeed: 3.3, turn: 280, strafe: false, jumpSpeed: 0,
    stamina: { sprint: 2, regen: 9, jump: 0 },
    fly: { speed: 6, sprintMul: 1.3, accel: 14, turn: 216, stamina: { fly: .325, sprint: 5, roll: 0, grab: 0 }, wait: 6 },
    playable: false, knockable: true, temper: "hunts", alarm: 16, sight: 18, leash: 45, defendsEgg: true,
    fists: 5, bite: { reach: .80, ticks: 16, lands: 6, stamina: 2, harvest: "carrion" },
    slots: 20, keeps: 4, torporDrain: .3, killXp: 8, takes: { bullet: .7 }, zones: { head: 3 },
    taming: { a0: 300, a1: 15, foodBase: .001543, proneMult: 650, k: 2 },
    eats: [{ item: "core:meat_fish_prime", food: 25, affinity: 150 }, { item: "core:meat_fish", food: 25, affinity: 50 },
      { item: "core:meat_fish_prime_cooked", food: 25, affinity: 75 }, { item: "core:meat_fish_cooked", food: 12.5, affinity: 25 }],
    food: { max: 1000, perHour: .001543 * 140 },
    breeds: { egg: "core:egg_ichthyornis", incubate: 6000, mature: 133333.33, scale: .32 },
    feces: "core:feces_small", corpse: { health: 42, roll: 7 },
    drops: [{ item: "core:meat", min: 1, max: 2 }, { item: "core:hide", min: 1, max: 2 }],
    stats: { health: [50, .2, .054], stamina: [150, .1, .1], oxygen: [150, .1, .1], food: [1000, .1, .1],
      weight: [55, .02, .04], melee: [1, .05, .017], speed: [1, 0, .01], torpidity: [120, .06, 0] },
    tameBonus: { health: [.07, 0], food: [0, .15], melee: [.091, .176], speed: [.365, 0], torpidity: [.5, 0] },
    tamedHealth: 2,
  },
  ...eggs("ichthyornis", "s", color, .06, .15, 7, 35),
  { type: "item", class: "consumable", id: "core:meat_fish_prime", label: "raw prime fish meat", color: 3, stack: 1, weight: .1,
    spoilHours: 280 / 140, spoilsInto: "core:spoiled_meat", cooks: { into: "core:meat_fish_prime_cooked", seconds: 20 },
    eat: { food: 10 }, use: { adds: [{ stat: "health", amount: -2.5 }] } },
  { type: "item", class: "consumable", id: "core:meat_fish_prime_cooked", label: "cooked prime fish meat", color: 3, stack: 30,
    weight: .1, spoilHours: 2760 / 140, spoilsInto: "core:spoiled_meat", eat: { food: 18, health: 12.5 } },
];
