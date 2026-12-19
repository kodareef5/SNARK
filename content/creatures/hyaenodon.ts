import type { Def } from "../../shared/content/defs.ts";
import { making } from "../craft.ts";
import { region } from "../creature-traits.ts";

export const HYAENODON_REGIONS = [
  region("Coat", 0x998675, 0x8d715b, 0xd9b28a),
  region("Belly", 0xe9ccae, 0xddb078, 0xf2e2ca),
  region("Spots", 0x503427, 0x452d2b, 0x513e38),
  region("Paws", 0x6b4635, 0xa47650, 0x362e2a),
  region("Mask", 0x6c4935, 0x373233, 0x96694b),
  region("Mane and tail", 0x554133, 0x543631, 0xb08563),
];

const bite = { reach: 1.58, ticks: 14, lands: 6, stamina: 3 };

export const HYAENODON: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:hyaenodon", tag: "hyaenodon", aliases: ["hyena", "Hyaenodon_Character_BP_C"],
    mesh: "core:hyaenodon", skeleton: "hyaenodon", color: HYAENODON_REGIONS[0]!.colors[0][0], regions: HYAENODON_REGIONS,
    radius: .24, height: .87, eyeHeight: .71, mass: 66, drag: 40,
    footprint: { back: -.421, front: .398, radius: .234, head: { ahead: .882, up: .657, radius: .157 },
      parts: [{ from: .37, to: .726, up: .614, radius: .191 }, { from: .93, to: 1.08, up: .627, radius: .087 },
        { from: -.51, to: -1.15, up: .59, radius: .053 }] },
    walkSpeed: 1.4, sprintMul: 9.25/1.4, swimSpeed: 3, swimDepth: .514, swimEyeHeight: .71,
    turn: 245, strafe: false, jumpSpeed: 5.4, stamina: { sprint: 5, regen: 10, jump: 9 },
    playable: false, knockable: true, temper: "hunts", sight: 18, leash: 39,
    fists: 15, bite: { ...bite, harvest: "carrion" },
    combat: {
      pack: true,
      ai: { primary: { bearing: 0, distance: 1.07, arc: 17 } },
      primary: { ...bite, name: "Bite", clip: "attack", socket: "bite", through: 8, radius: .335, damage: 15, type: "melee",
        bones: ["neck_1", "neck_2", "head", "jaw"] },
    },
    slots: 45, keeps: 4, torporDrain: 1.1, killXp: 72, takes: { bullet: .7 }, zones: { head: 2 },
    taming: { a0: 200, a1: 4, foodBase: .003086, proneMult: 1, k: .25, handSeconds: 30 },
    eats: [{ item: "core:meat", food: 50, affinity: 50 }],
    food: { max: 1200, perHour: .003086 * 140 },
    breeds: { incubate: 14400, mature: 166666.67, scale: .29 },
    feces: "core:feces_small", corpse: { health: 95, roll: 8 },
    drops: [{ item: "core:hide", min: 1, max: 2, weight: 5, favoured: "wood" },
      { item: "core:meat", min: 1, max: 3, weight: 6, favoured: "stone" },
      { item: "core:keratin", min: 1, max: 1, weight: 1, favoured: "wood" },
      { item: "core:meat_prime", min: 1, max: 1, weight: 1, favoured: "stone" }],
    stats: { health: [175, .2, .054], stamina: [260, .1, .1], oxygen: [150, .1, .1], food: [1200, .1, .1],
      weight: [170, .02, .04], melee: [1, .05, .017], speed: [1, 0, .025], torpidity: [450, .06, 0] },
    tameBonus: { health: [.0924, 0], food: [0, .15], melee: [.07, .176], torpidity: [.5, 0] },
  },
  { type: "item", class: "saddle", id: "core:meat_pack", label: "Hyaenodon meat pack", color: 3, stack: 1, weight: 20,
    saddle: { fits: "core:hyaenodon", armor: 25, seats: [] } },
  ...making("meat_pack", "Hyaenodon meat pack", 19, 14, 1, 10,
    [["hide", 290], ["fiber", 155], ["ingot", 20]], 251.2),
];
