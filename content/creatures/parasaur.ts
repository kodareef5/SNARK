import type { Def } from "../../shared/content/defs.ts";
import { crafting } from "../craft.ts";
import { naturalRegion } from "../colours.ts";

// Region positions are the six dye bytes carried by saved genomes.
const REGIONS = [
  naturalRegion("back", 0x363f44, 0x4c5965, 0x594b3d, 0x425b4b),
  naturalRegion("sides", 0x504640, 0x625044, 0x716153, 0x596657),
  naturalRegion("belly", 0x635a54, 0x786b5a, 0x797567, 0x887667),
  naturalRegion("crest", 0x40505d, 0x48677a, 0x844e41, 0x586654),
];

export const PARASAUR_DYES: readonly number[] = REGIONS.map((r) => r.colors[0]![0]);

/** ARK's Ta for speed: what a tame's speed stat starts above 1. */
const SPEED_TA = 0.67;

export const PARASAUR: readonly Def[] = [
  {
    type: "species", class: "creature",
    playable: true,
    id: "core:parasaur",
    // ARK's turret mode. The ordinary animal marks what it senses but cannot say what it is.
    sentry: { reach: 1, tells: false },
    tag: "parasaur",
    mesh: "core:parasaur",
    skeleton: "parasaur",
    color: PARASAUR_DYES[0]!,
    regions: [...REGIONS, null, null],
    radius: 1.1,
    footprint: { back: -1.5, front: 1.6, radius: 0.7, head: { ahead: 2.7, up: 2.9, radius: 0.55 } },
    height: 2.6,
    // Chosen physical kilograms for contact response, independent of inventory capacity.
    mass: 900,
    eyeHeight: 2.4,
    walkSpeed: 2.6,
    tamedWalkSpeed: 2.6 / (1 + SPEED_TA),
    sprintMul: 2.4,
    jumpSpeed: 4,
    turn: 110,
    strafe: false,
    fists: 12,
    bite: { reach: 4.6, secondary: {
      name: "Tail swipe", clip: "attack_tail", braced: true, socket: "tail_strike", radius: .15, reach: 4.4,
      damage: 18, type: "melee", ticks: 48, lands: 16, through: 25, stamina: 8, cooldown: 60,
      rear: { minDistance: 3.1, maxDistance: 3.95, arc: 34 },
    } },
    slots: 30,
    keeps: 4,
    // The reference game's taming numbers.
    taming: { a0: 1500, a1: 75, foodBase: 0.001929, proneMult: 864.01, k: 0.4 },
    eats: [{ item: "core:berry", food: 20, affinity: 20 }],
    // The reference game's rate, 0.001929 a second. Its young start at 510 times that.
    food: { max: 1500, perHour: 0.27 },
    // The reference game's times, in seconds.
    breeds: { egg: "core:egg_parasaur", incubate: 5142, mature: 95238 },
    feces: "core:feces_medium",
    // Chosen, near what it gave before bodies were harvested: 12 hide and 11 meat in all on average.
    corpse: { health: 230, roll: 10 },
    drops: [{ item: "core:hide", min: 1, max: 1, weight: 12, favoured: "wood" }, { item: "core:meat", min: 1, max: 1, weight: 11, favoured: "stone" }],
    // Every creature takes 70% from guns ("all creatures aside from Humans", ark.wiki.gg, Longneck Rifle, 2026-11-15).
    takes: { bullet: 0.7 },
    zones: { head: 1.5 },
    killXp: 6,
    torporDrain: 0.3,
    stats: { health: [200, 0.2, 0.054], stamina: [450, 0.1, 0.1], oxygen: [150, 0.1, 0.1], food: [1500, 0.1, 0.1], weight: [480, 0.02, 0.04], melee: [1, 0.05, 0.017], speed: [1, 0, 0.01], torpidity: [150, 0.06, 0] },
    // ARK's taming bonuses (Ta, Tm). Its tamed walking base is its chosen speed over the speed stat a tame starts at.
    tameBonus: { health: [0.5, 0], melee: [0.5, 0.4], speed: [SPEED_TA, 0], torpidity: [0.5, 0] },
  },
  // ARK's Parasaur Egg, as the wiki gives it: an extra small egg of 5, eaten as 25 food and 25 health, that spoils in 8 hours.
  { type: "prop", class: "egg", id: "core:egg_parasaur", mesh: "core:egg_xs", color: 9, radius: 0.04, height: 0.11, item: "core:parasaur_egg", fertile: "core:parasaur_egg_fertile" },
  { type: "item", class: "egg", id: "core:parasaur_egg", label: "parasaur egg", color: 9, stack: 100, weight: 5, eat: { food: 25, health: 25 }, spoilHours: (8 * 3600) / 140, decomposeHours: (30 * 60) / 140 },
  { type: "item", class: "egg", id: "core:parasaur_egg_fertile", label: "fertilised parasaur egg", color: 9, stack: 1, weight: 5, eat: { food: 25, health: 25 }, spoilHours: (8 * 3600) / 140 },
  // One seat, ARK's: the rider's, on the rig's `seat` socket, got onto and off from its left.
  { type: "item", class: "saddle", id: "core:saddle_parasaur", stack: 1, weight: 10, label: "parasaur saddle", color: 3, saddle: { fits: "core:parasaur", armor: 25, seats: [{ id: "rider", driver: true, socket: "seat", anchor: [0, 3.038, -.06], entry: [1.7, 0, -.06],
    rider: { hands: ["grip_l", "grip_r"], feet: ["rest_l", "rest_r"], knees: ["knee_l", "knee_r"],
      soles: { sockets: ["sole_l", "sole_r"], half: [.08,.09] }, grips: { radius: .019, span: [-.06,.08], forearmAlignment: 75 } } }] } },
  ...crafting("core:saddle_parasaur", { needs: [{ item: "core:hide", count: 80 }, { item: "core:fiber", count: 50 }, { item: "core:wood", count: 15 }], seconds: 10, xp: 6 }),
  { type: "engram", id: "core:engram-saddle_parasaur", label: "Parasaur saddle", level: 9, cost: 9, item: "core:saddle_parasaur" },
];
