import type { Def } from "../../shared/content/defs.ts";
import { making } from "../craft.ts";
import { eggs, region } from "../creature-traits.ts";

export const YUTYRANNUS_REGIONS = [
  region("Body", 0x9ca5ae, 0x8c8274, 0x81716a),
  region("Stripes", 0x3e4448, 0x3b2d25, 0x5a4539),
  region("Belly", 0xd4cfc4, 0xddd0a6, 0xbfb6a4),
  region("Mane", 0x5b6369, 0x715744, 0x34333a),
  region("Face and feet", 0x5c626e, 0x3f3733, 0x484246),
  region("Crest", 0xaa282c, 0xbc752f, 0x913227),
];

const color = YUTYRANNUS_REGIONS[0]!.colors[0][0];
const bite = { reach: 4.7, ticks: 23, lands: 10, stamina: 12 };

export const YUTYRANNUS: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:yutyrannus", tag: "yutyrannus", aliases: ["yuty", "Yutyrannus_Character_BP_C"],
    mesh: "core:yutyrannus", skeleton: "yutyrannus", color, regions: YUTYRANNUS_REGIONS,
    radius: 1.25, height: 3.95, eyeHeight: 3.55, mass: 3800, drag: 500, size: "apex",
    footprint: { back: -1.95, front: 2.1, radius: 1.02, head: { ahead: 4.05, up: 3.32, radius: .66 } },
    walkSpeed: 2.3, sprintMul: 4, swimSpeed: 3, turn: 68, strafe: false, jumpSpeed: 0,
    stamina: { sprint: 7, regen: 10, jump: 0 },
    camera: { height: 4.85, distance: 9, forward: 1, avoidBody: true },
    playable: true, knockable: true, temper: "hunts", sight: 32, leash: 75,
    fists: 55, bite: { ...bite, harvest: "carrion" },
    combat: {
      ai: { primary: { bearing: 0, distance: 3.6, arc: 18 } },
      primary: { ...bite, name: "Bite", clip: "attack", socket: "bite", through: 12, radius: 1.08, damage: 55, type: "melee" },
    },
    slots: 200, keeps: 4, torporDrain: 1.2, killXp: 120, takes: { bullet: .7 },
    taming: { a0: 3450, a1: 150, foodBase: .002314, proneMult: 180.0634, k: 1.25 },
    eats: [{ item: "core:meat_prime", food: 50, affinity: 150 }, { item: "core:meat_prime_cooked", food: 50, affinity: 75 },
      { item: "core:meat", food: 50, affinity: 50 }, { item: "core:meat_cooked", food: 25, affinity: 25 }],
    food: { max: 3000, perHour: .002314 * 140 },
    breeds: { egg: "core:egg_yutyrannus", incubate: 17998.5601, mature: 333333.333, scale: .2 },
    feces: "core:feces_large", corpse: { health: 680, roll: 10 },
    drops: [{ item: "core:meat", min: 1, max: 3, weight: 6, favoured: "stone" },
      { item: "core:hide", min: 1, max: 2, weight: 4, favoured: "wood" },
      { item: "core:meat_prime", min: 1, max: 1, weight: 1, favoured: "stone" }],
    stats: { health: [1100, .2, .054], stamina: [420, .1, .1], oxygen: [150, .1, .1], food: [3000, .1, .1],
      weight: [500, .02, .04], melee: [1, .05, .017], speed: [1, 0, .01], torpidity: [1550, .06, 0] },
    tameBonus: { health: [.5, 0], melee: [.5, .4], torpidity: [.5, 0] },
  },
  ...eggs("yutyrannus", "xl", color, .18, .48, 15, 80),
  { type: "item", class: "saddle", id: "core:saddle_yutyrannus", label: "Yutyrannus saddle", color: 3, stack: 1, weight: 20,
    saddle: { fits: "core:yutyrannus", armor: 25, seats: [{ id: "rider", driver: true, socket: "seat",
      anchor: [0, 3.82, 1.21], entry: [2.1, 0, 1.21],
      rider: { hands: ["grip_l", "grip_r"], knees: ["knee_l", "knee_r"], feet: ["rest_l", "rest_r"],
        grips: { radius: .018, span: [-.07, .075], forearmAlignment: 75 },
        soles: { sockets: ["sole_l", "sole_r"], half: [.077, .097] } } }] } },
  ...making("saddle_yutyrannus", "Yutyrannus saddle", 80, 50, 1, 12,
    [["hide", 425], ["fiber", 350], ["ingot", 135], ["silica_pearls", 125]], 140, "smithy"),
  { type: "buff", id: "core:courage", label: "Courage", color: 6, seconds: 20, dealt: 1.25, taken: .8, good: true },
  { type: "buff", id: "core:fear", label: "Fear", color: 8, seconds: 6, dealt: .7, taken: 1.5 },
];
