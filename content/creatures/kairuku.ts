import type { Def } from "../../shared/content/defs.ts";
import { eggs, region } from "../creature-traits.ts";

export const KAIRUKU_REGIONS = [
  region("Back", 0x313639, 0x11385f, 0x403b37),
  region("Hood", 0x24282a, 0x161418, 0x313639),
  region("Bib", 0xf4ceac, 0xe6e6e8, 0xddc69c),
  region("Crest", 0xda822b, 0xe0aa50, 0xb0602c),
  region("Flippers", 0x3e4448, 0x4d5358, 0x313639),
  region("Beak and feet", 0x403b37, 0x313639, 0x624440),
];

const color = KAIRUKU_REGIONS[0]!.colors[0][0];

export const KAIRUKU: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:kairuku", tag: "kairuku", aliases: ["penguin", "Kairuku_Character_BP_C"],
    mesh: "core:kairuku", skeleton: "kairuku", color, regions: KAIRUKU_REGIONS,
    radius: .21, height: .98, eyeHeight: .91, mass: 24, drag: 25, size: "small", carriable: true,
    footprint: {
      back: -.057, front: .043, radius: .169, head: { ahead: .052, up: .872, radius: .108 },
      parts: [{ from: .14, to: .336, up: .876, radius: .034 }],
    },
    walkSpeed: .7, sprintMul: 2.1, tamedSprintMul: 1.47, swimSpeed: 4.5, swimDepth: .55, swimEyeHeight: .64,
    turn: 188, strafe: false, jumpSpeed: 0, stamina: { sprint: 4, regen: 8, jump: 0, walk: .025 },
    playable: false, knockable: true, temper: "flees", alarm: 12,
    fists: 8, bite: { reach: .59, ticks: 15, lands: 6 },
    slots: 24, keeps: 4, torporDrain: .45, killXp: 4, takes: { bullet: .7 }, zones: { head: 3 },
    taming: { a0: 450, a1: 22.5, foodBase: .001543, proneMult: 650, k: 2 },
    eats: [{ item: "core:meat_prime", food: 50, affinity: 150 }, { item: "core:meat", food: 50, affinity: 50 },
      { item: "core:meat_fish", food: 25, affinity: 25 }, { item: "core:meat_cooked", food: 25, affinity: 25 },
      { item: "core:meat_fish_cooked", food: 12.5, affinity: 12.5 }],
    food: { max: 900, perHour: .001543 * 140 },
    breeds: { egg: "core:egg_kairuku", incubate: 5399, mature: 101050, scale: .32 },
    feces: "core:feces_small", corpse: { health: 48, roll: 8 },
    drops: [{ item: "core:organic_polymer", min: 1, max: 3, weight: 5, favoured: "wood" },
      { item: "core:hide", min: 1, max: 2, weight: 2 }, { item: "core:meat", min: 1, max: 2, weight: 3, favoured: "stone" }],
    stats: { health: [95, .2, .054], stamina: [200, .1, .1], food: [900, .1, .1],
      weight: [70, .02, .04], melee: [1, .05, .017], speed: [1, 0, .01], torpidity: [300, .06, 0] },
    tameBonus: { health: [.07, 0], melee: [.14, .176], speed: [2, 0], torpidity: [.5, 0] },
  },
  ...eggs("kairuku", "s", color, .06, .16, 7, 35),
];
