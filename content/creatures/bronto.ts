import type { Def } from "../../shared/content/defs.ts";
import { making } from "../craft.ts";
import { eggs, region } from "../creature-traits.ts";

export const BRONTO_REGIONS = [
  region("Flanks", 0x81674f, 0x6c7763, 0x765248),
  region("Belly and throat", 0xce9f68, 0xd1bc87, 0xb0b79a),
  region("Legs", 0x695743, 0x4b5147, 0x78432a),
  region("Neck", 0x785739, 0x535c4a, 0x483d46),
  region("Tail", 0x855c42, 0x415645, 0x5a3e33),
  region("Back stripes", 0x8f4828, 0x4b372b, 0x926d42),
];

export const BRONTO_SEAT_ANCHOR = [0, 5.02, 2] as const;
const color = BRONTO_REGIONS[0]!.colors[0][0];
const sweep = { reach: 11.6, ticks: 67, lands: 19, stamina: 24 };

const saddle = { fits: "core:bronto", armor: 25, seats: [{ id: "rider", driver: true, socket: "seat",
  anchor: BRONTO_SEAT_ANCHOR, entry: [2.7, 0, 2],
  rider: { hands: ["grip_l", "grip_r"], knees: ["knee_l", "knee_r"], feet: ["rest_l", "rest_r"],
    grips: { radius: .018, span: [-.07, .075], forearmAlignment: 75 },
    soles: { sockets: ["sole_l", "sole_r"], half: [.077, .097] } } }] } as const;

export const BRONTO: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:bronto", tag: "bronto", aliases: ["brontosaurus"],
    mesh: "core:bronto", skeleton: "bronto", color, regions: BRONTO_REGIONS, size: "large",
    radius: 2.32, height: 5.52, eyeHeight: 5.44, mass: 23000, drag: 1000,
    footprint: { back: -3.29, front: 2.86, radius: 1.68, clearance: 1.91, head: { ahead: 9.34, up: 8.2, radius: .45 },
      parts: [...[-1, 1].flatMap(side => [
        { from: -2.56, to: -2.18, side: side * 1.28, up: 1, halfHeight: 1, radius: .49 },
        { from: 2.13, to: 2.41, side: side * .87, up: 1, halfHeight: 1, radius: .38 },
      ]), { from: 2.81, to: 3.89, up: 4.02, radius: .72 }, { from: 3.89, to: 4.83, up: 4.63, radius: .58 },
        { from: 4.83, to: 5.42, up: 5.39, radius: .55 }, { from: 5.42, to: 6.03, up: 6.17, radius: .49 },
        { from: 6.03, to: 6.74, up: 6.97, radius: .44 }, { from: 6.74, to: 7.65, up: 7.68, radius: .38 },
        { from: 7.65, to: 9.52, up: 8.16, radius: .39 }, { from: -3.21, to: -4.55, up: 3.66, radius: .82 },
        { from: -4.55, to: -6.33, up: 3.54, radius: .49 }, { from: -6.33, to: -8.28, up: 3.44, radius: .29 }] },
    walkSpeed: 1.5, sprintMul: 2, swimSpeed: 2.2, swimDepth: 3.4, turn: 30, strafe: false, jumpSpeed: 0,
    stamina: { sprint: 20, regen: 12, jump: 0 },
    camera: { height: 8.94, distance: 16, forward: .7, avoidBody: true },
    playable: true, knockable: true, temper: "defends", alarm: 22, sight: 34, leash: 62,
    fists: 60, bite: sweep,
    combat: {
      ai: { primary: { bearing: 150, distance: 9, arc: 26 } },
      primary: { ...sweep, name: "Tail sweep", clip: "attack", alternateClip: "attack_right",
        socket: "tail_contact", braced: true, through: 45, radius: 1.48, damage: 60, type: "melee", knockback: 6,
        harvest: { materials: ["plant", "wood"], power: 2, damage: 3,
          yields: [{ item: "core:berry", mult: 4 }, { item: "core:thatch", mult: 2 }, { item: "core:wood", mult: 1 }] } },
    },
    slots: 200, keeps: 4, torporDrain: 1.1, killXp: 112, takes: { bullet: .7 },
    taming: { a0: 3100, a1: 145, foodBase: .0025, proneMult: 175, k: 1.25 },
    eats: [{ item: "core:berry", food: 20, affinity: 20 }], food: { max: 10000, perHour: .35 },
    breeds: { egg: "core:egg_bronto", incubate: 18000, mature: 333333, scale: .2 },
    feces: "core:feces_large", corpse: { health: 720, roll: 10 },
    drops: [{ item: "core:hide", min: 1, max: 2, weight: 5, favoured: "wood" },
      { item: "core:meat", min: 1, max: 3, weight: 6, favoured: "stone" },
      { item: "core:meat_prime", min: 1, max: 1, weight: 1 }],
    stats: { health: [2070, .2, .054], stamina: [240, .1, .1], oxygen: [150, .1, .1], food: [10000, .1, .1],
      weight: [1600, .02, .04], melee: [1, .05, .017], speed: [1, 0, .01], torpidity: [2000, .06, 0] },
    tameBonus: { health: [.5, 0], melee: [.5, .4], torpidity: [.5, 0] },
  },
  ...eggs("bronto", "xl", color, .18, .48, 12, 80),
  { type: "item", class: "saddle", id: "core:saddle_bronto", label: "Brontosaurus saddle", color: 3, stack: 1, weight: 20,
    saddle },
  { type: "item", class: "saddle", id: "core:saddle_bronto_platform", label: "Brontosaurus platform saddle",
    color: 3, stack: 1, weight: 80, saddle },
  ...making("saddle_bronto_platform", "Brontosaurus platform saddle", 82, 43, 1, 20,
    [["hide", 550], ["fiber", 325], ["ingot", 125], ["wood", 200]], 240, "smithy"),
  ...making("saddle_bronto", "Brontosaurus saddle", 63, 21, 1, 10,
    [["hide", 350], ["fiber", 185], ["ingot", 40]], 144, "smithy"),
];
