import type { Def } from "../../shared/content/defs.ts";
import { eggs, region } from "../creature-traits.ts";

export const DIMORPH_REGIONS = [
  region("Body", 0x7f350f, 0x714c27, 0x564233),
  region("Face", 0x512b19, 0x3a3035, 0x694031),
  region("Wing membrane", 0xa65d35, 0x9f7b53, 0x725f51),
  region("Wing bars", 0xc89d6e, 0xd8c7ad, 0xba884f),
  region("Wing edges", 0x412415, 0x282832, 0x522426),
  region("Legs and tail", 0x5b2f1a, 0x493b24, 0x50342d),
];

const color = DIMORPH_REGIONS[0]!.colors[0][0];

export const DIMORPH: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:dimorph", tag: "dimorph", aliases: ["dimorphodon", "Dimorph_Character_BP_C"],
    mesh: "core:dimorph", skeleton: "dimorph", color, regions: DIMORPH_REGIONS,
    radius: .132, height: .4, eyeHeight: .34, mass: 4, drag: 25, size: "small", carriable: true,
    footprint: {
      back: -.105, front: .236, radius: .109, head: { ahead: .428, up: .311, radius: .091 },
      parts: [{ from: .21, to: .457, up: .28, radius: .073 }],
    },
    walkSpeed: 1.2, sprintMul: 1.5, swimSpeed: 1.25, turn: 280, strafe: false, jumpSpeed: 0,
    stamina: { sprint: 2, regen: 9, jump: 0 },
    fly: { speed: 6, sprintMul: 2, accel: 15, turn: 220, stamina: { fly: .325, sprint: 5, roll: 0, grab: 0 }, wait: 6 },
    playable: false, knockable: true, temper: "defends", alarm: 16, sight: 18, leash: 45, defendsEgg: true,
    fists: 23, bite: { reach: .86, ticks: 15, lands: 6, stamina: 4, harvest: "carrion" },
    slots: 20, keeps: 4, torporDrain: .3, killXp: 8, takes: { bullet: .7 }, zones: { head: 3 },
    taming: { a0: 450, a1: 22.5, foodBase: .001543, proneMult: 650, k: 2 },
    eats: [{ item: "core:meat_prime", food: 50, affinity: 150 }, { item: "core:meat_prime_cooked", food: 50, affinity: 75 },
      { item: "core:meat", food: 50, affinity: 50 }, { item: "core:meat_cooked", food: 25, affinity: 25 }],
    food: { max: 900, perHour: .001543 * 140 },
    breeds: { egg: "core:egg_dimorph", incubate: 4900, mature: 55555.56, scale: .32 },
    feces: "core:feces_small", corpse: { health: 48, roll: 10 },
    drops: [{ item: "core:meat", min: 1, max: 2 }, { item: "core:hide", min: 1, max: 2 }],
    stats: { health: [125, .2, .054], stamina: [150, .1, .1], oxygen: [150, .1, .1], food: [900, .1, .1],
      weight: [50, .02, .04], melee: [1, .05, .017], speed: [1, 0, 0], torpidity: [75, .06, 0] },
    tameBonus: { health: [.07, 0], melee: [.07, .176], torpidity: [.5, 0] },
  },
  ...eggs("dimorph", "s", color, .06, .16, 7, 35),
];
