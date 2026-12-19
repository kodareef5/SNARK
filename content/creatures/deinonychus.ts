import type { Def } from "../../shared/content/defs.ts";
import { making } from "../craft.ts";
import { eggs, region } from "../creature-traits.ts";

export const DEINONYCHUS_REGIONS = [
  region("Plumage", 0x343033, 0x4c5249, 0x5c4632),
  region("Crest", 0x975334, 0xb4995d, 0x742d25),
  region("Throat and belly", 0xc3a993, 0xb6b3b3, 0xa88955),
  region("Wing feathers", 0x3a3539, 0x343f51, 0x593933),
  region("Bars", 0x8e4f33, 0x847560, 0xb16e26),
  region("Tail fan", 0x2c292f, 0x2c3942, 0x582e1e),
];

const color = DEINONYCHUS_REGIONS[0]!.colors[0][0];
const pounce = { reach: 2.65, ticks: 32, lands: 10, stamina: 10 };

export const DEINONYCHUS: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:deinonychus", tag: "deinonychus",
    aliases: ["deinon", "Deinonychus_Character_BP_C"],
    mesh: "core:deinonychus", skeleton: "deinonychus", color, regions: DEINONYCHUS_REGIONS,
    radius: .35, height: 1.37, eyeHeight: 1.23, mass: 110, drag: 85,
    footprint: { back: -.57, front: .68, radius: .32, head: { ahead: 1.27, up: 1.19, radius: .18 },
      parts: [{ from: .46, to: .67, up: .89, radius: .18 }, { from: .68, to: 1, up: 1.09, radius: .15 },
        { from: -.38, to: -.86, up: .85, radius: .115 }] },
    walkSpeed: 2.5, sprintMul: 4, swimSpeed: 2.1, turn: 255, strafe: false, jumpSpeed: 6.4,
    stamina: { sprint: 5, regen: 12, jump: 8 },
    camera: { height: 2.05, distance: 4.4, forward: .32, avoidBody: true },
    playable: true, knockable: false, temper: "hunts", sight: 22, leash: 46, defendsEgg: true, alarm: 12,
    fists: 30, bite: { ...pounce, harvest: "carrion" },
    combat: {
      pack: true,
      ai: { primary: { bearing: 0, distance: 1.8, arc: 21 } },
      primary: { ...pounce, name: "Pounce", clip: "attack", socket: "talon", leap: 4, through: 18,
        radius: .58, damage: 30, type: "melee", cooldown: 48 },
      secondary: { name: "Bite", clip: "bite", socket: "bite", bones: ["neck_1", "neck_2", "head", "jaw"],
        reach: 2, ticks: 16, lands: 7, through: 9, radius: .48, damage: 18, type: "melee", stamina: 4 },
    },
    slots: 30, keeps: 4, torporDrain: .3, killXp: 16, takes: { bullet: .7 }, zones: { head: 3 },
    eats: [{ item: "core:meat_prime", food: 50, affinity: 150 }, { item: "core:meat_prime_cooked", food: 50, affinity: 75 },
      { item: "core:meat", food: 50, affinity: 50 }, { item: "core:meat_cooked", food: 25, affinity: 25 }],
    food: { max: 1200, perHour: .001543 * 140 },
    breeds: { egg: "core:egg_deinonychus", incubate: 18000, mature: 133333.33, scale: .25 },
    feces: "core:feces_small", corpse: { health: 140, roll: 10 },
    drops: [{ item: "core:meat", min: 1, max: 2, weight: 6, favoured: "stone" },
      { item: "core:hide", min: 1, max: 1, weight: 7, favoured: "wood" }],
    stats: { health: [200, .2, .054], stamina: [150, .1, .1], oxygen: [150, .1, .1], food: [1200, .1, .1],
      weight: [140, .02, .04], melee: [1, .05, .017], speed: [1, 0, .015], torpidity: [180, .06, 0] },
    tameBonus: { health: [.07, 0], melee: [.07, .176], torpidity: [.5, 0] },
  },
  ...eggs("deinonychus", "s", color, .06, .16, 7, 35),
  { type: "item", class: "saddle", id: "core:saddle_deinonychus", label: "Deinonychus saddle", color: 3, stack: 1, weight: 10,
    saddle: { fits: "core:deinonychus", armor: 25, seats: [{ id: "rider", driver: true, socket: "seat",
      anchor: [0, 1.146, -.095], entry: [1.1, 0, -.095],
      rider: { hands: ["grip_l", "grip_r"], knees: ["knee_l", "knee_r"], feet: ["rest_l", "rest_r"],
        grips: { radius: .018, span: [-.07, .075], forearmAlignment: 75 },
        soles: { sockets: ["sole_l", "sole_r"], half: [.077, .097] } } }] } },
  ...making("saddle_deinonychus", "Deinonychus saddle", 32, 22, 1, 10, [["hide", 110], ["fiber", 65], ["wood", 20]], 24),
];
