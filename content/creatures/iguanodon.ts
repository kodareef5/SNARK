import type { Def } from "../../shared/content/defs.ts";
import { making } from "../craft.ts";
import { eggs, region } from "../creature-traits.ts";

export const IGUANODON_REGIONS = [
  region("Hide", 0x7c8435, 0x81654c, 0x587478),
  region("Bars", 0x414e1f, 0x473124, 0x26343a),
  region("Throat and belly", 0xddc69c, 0xd4bd8b, 0xdad7ca),
  region("Cheeks", 0xcd7e2c, 0x94412b, 0xdab868),
  region("Hands and feet", 0x726536, 0x735040, 0x4d545c),
  region("Bill and claws", 0x835a36, 0xb5a687, 0x44382c),
];
const color = IGUANODON_REGIONS[0]!.colors[0][0];
const bite = { reach: 3.06, ticks: 21, lands: 9, stamina: 5 };
const harvest = { materials: ["plant"], power: 1, damage: 22, yields: [
  { item: "core:berry", mult: 3 }, { item: "core:narcoberry", mult: 2 }, { item: "core:stimberry", mult: 2 },
] };

export const IGUANODON: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:iguanodon", tag: "iguanodon", aliases: ["igua", "Iguanodon_Character_BP_C"],
    mesh: "core:iguanodon", skeleton: "iguanodon", color, regions: IGUANODON_REGIONS,
    radius: .57, height: 2.56, eyeHeight: 2.37, mass: 1350, drag: 125, solidBody: true,
    footprint: {
      back: -.74, front: .59, radius: .545, head: { ahead: 1.91, up: 2.26, radius: .26 },
      parts: [{ from: .61, to: 1.08, up: 1.84, radius: .32 }, { from: 1.12, to: 1.68, up: 2.19, radius: .24 },
        { from: 2.01, to: 2.35, up: 2.15, radius: .14 }, { from: -.81, to: -1.56, up: 1.79, radius: .332 },
        { from: -1.57, to: -2.73, up: 1.66, radius: .175 }, { from: -2.74, to: -4.25, up: 1.54, radius: .083 }],
    },
    walkSpeed: 2.5, sprintMul: 10.625 / 2.5, tamedSprintMul: 14.375 / 2.5, swimSpeed: 4.5, swimDepth: 1.71, swimEyeHeight: 2.44,
    jumpSpeed: 7.35, turn: 122, turnRadius: 1.2, strafe: false, stamina: { sprint: 6, regen: 10, jump: 20 },
    camera: { height: 3.5, distance: 6.4, forward: .47, avoidBody: true },
    playable: true, knockable: true, temper: "defends", alarm: 11, sight: 20, leash: 42,
    fists: 25, bite, combat: {
      ai: { primary: { bearing: 0, distance: 2.09, arc: 19 } },
      primary: { ...bite, name: "Nip", clip: "attack", socket: "bite", bones: ["neck_1", "neck_2", "head", "jaw"],
        through: 12, radius: .53, damage: 25, type: "melee", harvest },
      secondary: { name: "Thumb jab", clip: "attack_right", socket: "thumb", through: 13, radius: .56,
        bones: ["arm_l", "forearm_l", "hand_l", "arm_r", "head", "jaw"], ticks: 24, lands: 10, stamina: 8,
        reach: 2.35, damage: 25, type: "melee", knockback: 1.25, harvest },
      modes: [{ name: "Biped", clip: "biped", damageTaken: 1 }, { name: "Quadruped", clip: "quadruped", damageTaken: 1 }],
      switchTicks: 21,
    },
    slots: 96, keeps: 4, torporDrain: .3, killXp: 10, takes: { bullet: .7 }, zones: { head: 2 },
    taming: { a0: 2800, a1: 140, foodBase: .001929, proneMult: 864.0056, k: .4 },
    eats: [{ item: "core:berry", food: 20, affinity: 20 }],
    food: { max: 1800, perHour: .001929 * 140 },
    breeds: { egg: "core:egg_iguanodon", incubate: 5142.44575, mature: 166666.667, scale: .24 },
    feces: "core:feces_medium", corpse: { health: 250, roll: 10 },
    drops: [{ item: "core:hide", min: 1, max: 2, weight: 5, favoured: "wood" },
      { item: "core:meat", min: 1, max: 3, weight: 6, favoured: "stone" }],
    stats: { health: [250, .2, .054], stamina: [200, .1, .1], oxygen: [150, .1, .1], food: [1800, .1, .1],
      weight: [375, .02, .04], melee: [1, .05, .017], speed: [1, 0, .02], torpidity: [210, .06, 0] },
    tameBonus: { health: [.07, 0], melee: [.07, .176], torpidity: [.5, 0] },
  },
  ...eggs("iguanodon", "s", color, .067, .18, 7, 35),
  { type: "item", class: "saddle", id: "core:saddle_iguanodon", label: "Iguanodon saddle", color: 3, stack: 1, weight: 20,
    saddle: { fits: "core:iguanodon", armor: 25, seats: [{ id: "rider", driver: true, socket: "seat",
      anchor: [0, 2.485, .015], entry: [1.18, 0, .015], rider: {
        hands: ["grip_l", "grip_r"], knees: ["knee_l", "knee_r"], feet: ["rest_l", "rest_r"],
        grips: { radius: .017, span: [-.075, .08], forearmAlignment: 75 },
        soles: { sockets: ["sole_l", "sole_r"], half: [.083, .106] },
      } }] } },
  ...making("saddle_iguanodon", "Iguanodon saddle", 30, 12, 1, 10, [["hide", 80], ["fiber", 50], ["wood", 15]]),
];
