import type { Def } from "../../shared/content/defs.ts";
import { making } from "../craft.ts";
import { region } from "../creature-traits.ts";

export const CASTOROIDES_REGIONS = [
  region("Body", 0x864924, 0x583421, 0x9b785b),
  region("Back", 0x693014, 0x35261e, 0x755441),
  region("Head", 0x9a5d31, 0x67452a, 0xb4895b),
  region("Throat and belly", 0xc59266, 0xad7a51, 0xd3b487),
  region("Tail", 0x50332a, 0x2f2927, 0x5d4939),
  region("Feet", 0x67453a, 0x251f1c, 0x4e382c),
];

export const CASTOROIDES_WOOD_WEIGHT = .2;
export const CASTOROIDES_WOOD_YIELD = 4;
export const CASTOROIDES_SEAT_ANCHOR = [0, 1.348, .12] as const;

const bite = { reach: 2.45, ticks: 20, lands: 9, stamina: 5 };

export const CASTOROIDES: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:castoroides", tag: "castoroides", aliases: ["beaver", "Beaver_Character_BP_C"],
    mesh: "core:castoroides", skeleton: "castoroides", color: CASTOROIDES_REGIONS[0]!.colors[0][0], regions: CASTOROIDES_REGIONS,
    radius: .64, height: 1.36, eyeHeight: 1.15, mass: 320, drag: 120,
    footprint: { back: -1.04, front: .78, radius: .65, head: { ahead: 1.38, up: 1.02, radius: .32 } },
    walkSpeed: 1.6, sprintMul: 5.616 / 1.6, tamedSprintMul: 4.32 / 1.6,
    swimSpeed: 7, swimDepth: .85, swimEyeHeight: 1.08, turn: 110, strafe: false, jumpSpeed: 0,
    stamina: { sprint: 5, regen: 8, jump: 0 },
    camera: { height: 2.15, distance: 4.5, forward: .4, avoidBody: true },
    playable: true, knockable: true, temper: "defends", alarm: 18, leash: 36,
    fists: 28, bite,
    combat: {
      ai: { primary: { bearing: 0, distance: 1.35, arc: 12 } },
      primary: { ...bite, name: "Gnaw", clip: "attack", socket: "bite", through: 11, radius: .65, damage: 28, type: "melee",
        harvest: { materials: ["wood"], power: 1, damage: .625, yields: [{ item: "core:wood", mult: CASTOROIDES_WOOD_YIELD }, { item: "core:thatch", mult: .5 }] } },
      weight: [{ item: "core:wood", mult: CASTOROIDES_WOOD_WEIGHT }],
    },
    slots: 150, keeps: 4, torporDrain: 1.5, killXp: 24, takes: { bullet: .7 },
    taming: { a0: 2000, a1: 100, foodBase: .002314, proneMult: 160.0563, k: .3 },
    eats: [{ item: "core:berry", food: 20, affinity: 20 }], food: { max: 2000, perHour: .002314 * 140 },
    breeds: { incubate: 28571.4286, mature: 222222.222, scale: .25 },
    feces: "core:feces_medium", corpse: { health: 300, roll: 10 },
    drops: [{ item: "core:hide", min: 1, max: 2, weight: 5, favoured: "wood" },
      { item: "core:meat", min: 1, max: 2, weight: 4, favoured: "stone" }],
    stats: { health: [450, .2, .054], stamina: [180, .1, .1], oxygen: [750, .1, .1], food: [2000, .1, .1],
      weight: [300, .02, .04], melee: [1, .04, .017], speed: [1, 0, .01], torpidity: [350, .06, 0] },
    tameBonus: { health: [.5, 0], melee: [.5, .4], speed: [.7, 0], torpidity: [.5, 0] },
  },
  { type: "item", class: "saddle", id: "core:saddle_castoroides", label: "Castoroides saddle", color: 3, stack: 1, weight: 20,
    saddle: { fits: "core:castoroides", armor: 25, seats: [{ id: "rider", driver: true, socket: "seat",
      anchor: CASTOROIDES_SEAT_ANCHOR, entry: [1.24, 0, .12],
      rider: { hands: ["grip_l", "grip_r"], knees: ["knee_l", "knee_r"], feet: ["rest_l", "rest_r"],
        grips: { radius: .018, span: [-.07, .075], forearmAlignment: 75 },
        soles: { sockets: ["sole_l", "sole_r"], half: [.077, .097] } } }] } },
  ...making("saddle_castoroides", "Castoroides saddle", 61, 50, 1, 10,
    [["hide", 290], ["fiber", 200], ["ingot", 100], ["thatch", 180], ["paste", 140]], 206, "smithy"),
];
