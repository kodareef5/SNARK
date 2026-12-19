import type { Def } from "../../shared/content/defs.ts";
import { region, eggs } from "../creature-traits.ts";

export const DIMETRODON_REGIONS = [
  region("Scales", 0x767554, 0x544039, 0xba916b),
  region("Feet", 0x554937, 0x392d29, 0x674437),
  region("Sail", 0xab4527, 0x3e2b23, 0xb46027),
  region("Sail edge", 0xdcad58, 0x936d58, 0xdec8a9),
  region("Tail", 0x635a3b, 0x3d302b, 0x92674a),
  region("Face", 0x9c784b, 0x493932, 0x948577),
];

const bite = { reach: 1.48, ticks: 20, lands: 9, stamina: 5 };

export const DIMETRODON: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:dimetrodon", tag: "dimetrodon", aliases: ["dimetro", "Dimetrodon_Character_BP_C"],
    mesh: "core:dimetrodon", skeleton: "dimetrodon", color: DIMETRODON_REGIONS[0]!.colors[0][0], regions: DIMETRODON_REGIONS,
    radius: 0.31, height: 1.18, eyeHeight: 0.54, mass: 120, drag: 140,
    footprint: { back: -0.56, front: 0.45, radius: 0.31, head: { ahead: 0.824, up: 0.47, radius: 0.204 },
      parts: [{ from: -.55, to: -1.18, up: .26, radius: .155 }, { from: -1.18, to: -1.68, up: .2, radius: .089 }] },
    walkSpeed: 0.6, sprintMul: 2.4 / 0.6, swimSpeed: 2.6, swimDepth: 0.31, swimEyeHeight: 0.54,
    turn: 119, strafe: false, jumpSpeed: 0, stamina: { sprint: 6, regen: 10, jump: 12 },
    camera: { height: 1.54, distance: 3.69, forward: .45, avoidBody: true },
    playable: true, knockable: true, temper: "defends", alarm: 14, sight: 12, leash: 46,
    fists: 20, bite: { ...bite, harvest: "carrion" },
    combat: {
      ai: { primary: { bearing: 0, distance: 1.04, arc: 16 } },
      primary: { ...bite, name: "Bite", clip: "attack", socket: "bite", through: 11, radius: 0.43, damage: 20, type: "melee" },
    },
    slots: 45, keeps: 4, torporDrain: 5.5, killXp: 16, takes: { bullet: .7 },
    taming: { a0: 650, a1: 32.5, foodBase: .003086, proneMult: 324.05, k: 3.125 },
    eats: [{ item: "core:meat_prime", food: 50, affinity: 150 }, { item: "core:meat_prime_cooked", food: 50, affinity: 75 },
      { item: "core:meat", food: 50, affinity: 50 }, { item: "core:meat_cooked", food: 25, affinity: 25 }],
    food: { max: 1200, perHour: .003086 * 140 },
    breeds: { egg: "core:egg_dimetrodon", incubate: 8999, mature: 166666.67, scale: .24 },
    feces: "core:feces_small", corpse: { health: 160, roll: 10 },
    drops: [{ item: "core:hide", min: 1, max: 2, weight: 5, favoured: "wood" },
      { item: "core:meat", min: 1, max: 3, weight: 6, favoured: "stone" },
      { item: "core:meat_prime", min: 1, max: 1, weight: 1, favoured: "stone" }],
    stats: { health: [350, .2, .054], stamina: [250, .1, .1], oxygen: [150, .1, .1], food: [1200, .1, .1],
      weight: [250, .02, .04], melee: [1, .05, .017], speed: [1, 0, .01], torpidity: [750, .06, 0] },
    tameBonus: { health: [.07, 0], food: [0, .15], melee: [.056, .154], speed: [.3, 0], torpidity: [.5, 0] },
  },
  ...eggs("dimetrodon", "m", DIMETRODON_REGIONS[0]!.colors[0][0], .1, .25, 15, 55),
];
