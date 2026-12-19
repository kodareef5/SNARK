import type { Def } from "../../shared/content/defs.ts";
import { making } from "../craft.ts";
import { region } from "../creature-traits.ts";

export const EQUUS_REGIONS = [
  region("Coat", 0xb57a46, 0xa4643d, 0xd2b892),
  region("Underbelly", 0xdac5a4, 0xead9bf, 0xad926e),
  region("Stripes", 0x4b3023, 0x654738, 0x29262a),
  region("Mane and tail", 0x34221a, 0x453733, 0xb58a59),
  region("Socks", 0x9c7452, 0xe1d1b3, 0x5c4b3f),
  region("Blaze", 0xe2d0b3, 0xb8a086, 0x765240),
];
const color = EQUUS_REGIONS[0]!.colors[0][0];
const bite = { reach: 3.25, ticks: 20, lands: 8, stamina: 4 };
const hands = ["grip_l", "grip_r"] as const;
const feet = ["rest_l", "rest_r"] as const;
const knees = ["knee_l", "knee_r"] as const;

export const EQUUS: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:equus", tag: "equus", aliases: ["horse", "Equus_Character_BP_C"],
    mesh: "core:equus", skeleton: "equus", color, regions: EQUUS_REGIONS,
    radius: .49, height: 2.41, eyeHeight: 2.04, drag: 350, mass: 510, solidBody: true,
    footprint: { back: -.82, front: .68, radius: .48, head: { ahead: 1.59, up: 1.94, radius: .25 },
      parts: [{ from: .69, to: 1.26, up: 1.86, radius: .35 }, { from: 1.57, to: 1.9, up: 1.72, radius: .17 }] },
    walkSpeed: 4.5, sprintMul: 11.583/4.5, tamedWalkSpeed: 3.75, tamedSprintMul: 11.583/4.5,
    swimSpeed: 6, tamedSwimSpeed: 5, swimDepth: 1.36, swimEyeHeight: 1.80,
    jumpSpeed: 6.1, turn: 156, turnRadius: 1.08, strafe: false,
    stamina: { sprint: 5, regen: 12, jump: 16 },
    camera: { height: 3.12, distance: 4.9, forward: .41, avoidBody: true },
    playable: true, knockable: true, temper: "flees", alarm: 10, sight: 16, leash: 42,
    seats: [{ id: "rider", driver: true, socket: "bare_seat", anchor: [0, 1.939, -.16], entry: [1.04, 0, -.16],
      rider: { hands: ["mane_l", "mane_r"], knees, feet: ["bare_l", "bare_r"] } }],
    fists: 9, bite,
    combat: {
      ai: { primary: { bearing: 0, distance: 1.91, arc: 16 } },
      primary: { ...bite, name: "Bite", clip: "attack", socket: "bite", bones: ["neck_1", "neck_2", "head", "jaw"],
        through: 11, radius: .49, damage: 9, type: "melee",
        harvest: { materials: ["plant"], power: 1, damage: 16, yields: [{ item: "core:berry", mult: 2 }] } },
      secondary: { name: "Buck", clip: "attack_right", socket: "kick", braced: true, radius: .65, reach: 3.7,
        ticks: 30, lands: 11, through: 16, stamina: 14, knockback: 3, damage: 11, type: "melee", torpor: 3 },
    },
    slots: 96, keeps: 4, torporDrain: .35, killXp: 8, takes: { bullet: .7 }, zones: { head: 2 },
    taming: { a0: 420, a1: 3, foodBase: .003, proneMult: 1, k: .25, handSeconds: 6 },
    eats: [{ item: "core:berry", food: 20, affinity: 20 }],
    food: { max: 1500, perHour: .003*140 },
    breeds: { incubate: 4761.9, mature: 89750, scale: .34 },
    feces: "core:feces_medium", corpse: { health: 160, roll: 9 },
    drops: [{ item: "core:hide", min: 1, max: 2, weight: 5, favoured: "wood" },
      { item: "core:meat", min: 1, max: 3, weight: 6, favoured: "stone" }],
    stats: { health: [240, .2, .054], stamina: [560, .1, .1], oxygen: [150, .1, .1], food: [1500, .1, .1],
      weight: [350, .02, .04], melee: [1, .05, .017], speed: [1, 0, .0175], torpidity: [420, .06, 0] },
    tameBonus: { health: [.07, 0], melee: [.07, .176], speed: [.2, 0], torpidity: [.5, 0] },
  },
  { type: "item", class: "saddle", id: "core:saddle_equus", label: "Equus saddle", color: 3, stack: 1, weight: 20,
    saddle: { fits: "core:equus", armor: 25, seats: [{ id: "rider", driver: true, socket: "seat",
      anchor: [0, 2.015, -.16], entry: [1.04, 0, -.16],
      rider: { hands, feet, knees, grips: { radius: .017, span: [-.075,.08], forearmAlignment: 75 },
        soles: { sockets: ["sole_l", "sole_r"], half: [.083,.106] } } }] } },
  ...making("saddle_equus", "Equus saddle", 20, 22, 1, 10,
    [["hide", 240], ["fiber", 160], ["wood", 85], ["stone", 80]], 88.8, "smithy"),
];
