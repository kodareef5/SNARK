import type { Def } from "../../shared/content/defs.ts";
import { region } from "../creature-traits.ts";

export const DIREWOLF_REGIONS = [
  region("Coat", 0x827367, 0x544039, 0xba916b),
  region("Paws", 0x463d38, 0x392d29, 0x674437),
  region("Ruff", 0xb0a499, 0x3e2b23, 0xb46027),
  region("Belly", 0xddd3b9, 0x936d58, 0xdec8a9),
  region("Muzzle", 0x554d47, 0x3d302b, 0x92674a),
  region("Mantle", 0x625955, 0x493932, 0x948577),
];

const bite = { reach: 2.25, ticks: 20, lands: 9, stamina: 5 };

export const DIREWOLF: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:direwolf", tag: "direwolf", aliases: ["wolf", "Direwolf_Character_BP_C"],
    mesh: "core:direwolf", skeleton: "direwolf", color: DIREWOLF_REGIONS[0]!.colors[0][0], regions: DIREWOLF_REGIONS,
    radius: 0.366, height: 1.55, eyeHeight: 1.38, mass: 210, drag: 120,
    footprint: { back: -0.72, front: 0.72, radius: 0.366, head: { ahead: 1.38, up: 1.27, radius: .31 },
      parts: [{ from: .68, to: 1.21, up: 1.21, radius: .28 }, { from: -.76, to: -1.55, up: 1.01, radius: .14 }] },
    walkSpeed: 1.75, sprintMul: 10.5 / 1.75, swimSpeed: 3.2, swimDepth: 0.94, swimEyeHeight: 1.38,
    turn: 218, strafe: false, jumpSpeed: 6.6, stamina: { sprint: 6, regen: 10, jump: 12 },
    camera: { height: 2.4, distance: 4.55, forward: .45, avoidBody: true },
    playable: true, knockable: true, temper: "hunts", sight: 21, leash: 46,
    fists: 33, bite: { ...bite, harvest: "carrion" },
    combat: {
      pack: true,
      ai: { primary: { bearing: 0, distance: 1.57, arc: 16 } },
      primary: { ...bite, name: "Bite", clip: "attack", socket: "bite", through: 11, radius: 0.49, damage: 33, type: "melee" },
    },
    seats: [{ id: "rider", driver: true, socket: "seat", anchor: [0, 1.337, -.09], entry: [1.05, 0, -.09],
      rider: { hands: ["grip_l", "grip_r"], knees: ["knee_l", "knee_r"], feet: ["rest_l", "rest_r"] } }],
    slots: 45, keeps: 4, torporDrain: 1.1, killXp: 16, takes: { bullet: .7 },
    taming: { a0: 1200, a1: 60, foodBase: .003086, proneMult: 324.05, k: 3.125 },
    eats: [{ item: "core:meat_prime", food: 50, affinity: 150 }, { item: "core:meat_prime_cooked", food: 50, affinity: 75 },
      { item: "core:meat", food: 50, affinity: 50 }, { item: "core:meat_cooked", food: 25, affinity: 25 }],
    food: { max: 1200, perHour: .003086 * 140 },
    breeds: { incubate: 28571.4286, mature: 166666.67, scale: .24 },
    feces: "core:feces_medium", corpse: { health: 160, roll: 10 },
    drops: [{ item: "core:hide", min: 1, max: 2, weight: 5, favoured: "wood" },
      { item: "core:meat", min: 1, max: 3, weight: 6, favoured: "stone" },
      { item: "core:meat_prime", min: 1, max: 1, weight: 1, favoured: "stone" }],
    stats: { health: [330, .2, .054], stamina: [250, .1, .1], oxygen: [150, .1, .1], food: [1200, .1, .1],
      weight: [170, .02, .04], melee: [1, .05, .017], speed: [1, 0, .01], torpidity: [450, .06, 0] },
    tameBonus: { health: [.07, 0], food: [0, .15], melee: [.056, .154], speed: [.3, 0], torpidity: [.5, 0] },
  },
];
