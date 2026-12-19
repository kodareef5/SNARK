import { TRAIL_RIDER } from "./trail-fit.ts";
import type { Def } from "../../shared/content/defs.ts";
import { crafting } from "../craft.ts";

/** ARK's Ta for speed: what a tame's speed stat starts above 1. */
const SPEED_TA = 0.2;

export const RAPTOR: readonly Def[] = [
  {
    type: "species", class: "creature",
    id: "core:raptor",
    tag: "raptor",
    mesh: "core:raptor",
    skeleton: "dino",
    color: 5,
    radius: 0.6,
    footprint: { back: -0.55, front: 0.85, radius: 0.45, head: { ahead: 1.15, up: 1.4, radius: 0.25 } },
    height: 1.5,
    // Chosen physical kilograms, close to the former capsule-derived 150 kg fallback.
    mass: 150,
    eyeHeight: 1.3,
    walkSpeed: 3.2,
    tamedWalkSpeed: 3.2 / (1 + SPEED_TA),
    sprintMul: 2.6,
    jumpSpeed: 6,
    turn: 240,
    strafe: false,
    fists: 15,
    temper: "hunts",
    playable: true,
    sight: 22,
    leash: 60,
    bite: { harvest: "carrion", reach: 2.6 },
    slots: 20,
    keeps: 4,
    // The reference game's taming numbers.
    taming: { a0: 1200, a1: 60, foodBase: 0.001543, proneMult: 648.09, k: 3.125 },
    eats: [{ item: "core:meat", food: 50, affinity: 50 }, { item: "core:meat_cooked", food: 25, affinity: 25 }],
    // The reference game's rate, 0.001543 a second.
    food: { max: 1200, perHour: 0.216 },
    breeds: { egg: "core:egg_raptor", incubate: 7199, mature: 133333 },
    feces: "core:feces_small",
    // Chosen, near what it gave before bodies were harvested: 7.5 hide and 6 meat in all on average.
    corpse: { health: 135, roll: 10 },
    drops: [{ item: "core:hide", min: 1, max: 1, weight: 7.5, favoured: "wood" }, { item: "core:meat", min: 1, max: 1, weight: 6, favoured: "stone" }],
    // Every creature takes 70% from guns ("all creatures aside from Humans", ark.wiki.gg, Longneck Rifle, 2026-11-15).
    takes: { bullet: 0.7 },
    zones: { head: 3 },
    killXp: 8,
    torporDrain: 0.3,
    stats: { health: [200, 0.2, 0.054], stamina: [150, 0.1, 0.1], oxygen: [150, 0.1, 0.1], food: [1200, 0.1, 0.1], weight: [140, 0.02, 0.04], melee: [1, 0.05, 0.017], speed: [1, 0, 0.015], torpidity: [180, 0.06, 0] },
    // ARK's taming bonuses (Ta, Tm). Its tamed walking base is its chosen speed over the speed stat a tame starts at.
    tameBonus: { health: [0.5, 0], melee: [0.5, 0.4], speed: [SPEED_TA, 0], torpidity: [0.5, 0] },
  },
  // ARK's Raptor Egg, as the wiki gives it: a small egg of 7, eaten as 35 food and 35 health, that spoils in 8 hours.
  { type: "prop", class: "egg", id: "core:egg_raptor", mesh: "core:egg_s", color: 5, radius: 0.06, height: 0.16, item: "core:raptor_egg", fertile: "core:raptor_egg_fertile" },
  { type: "item", class: "egg", id: "core:raptor_egg", label: "raptor egg", color: 5, stack: 100, weight: 7, eat: { food: 35, health: 35 }, spoilHours: (8 * 3600) / 140, decomposeHours: (30 * 60) / 140 },
  { type: "item", class: "egg", id: "core:raptor_egg_fertile", label: "fertilised raptor egg", color: 5, stack: 1, weight: 7, eat: { food: 35, health: 35 }, spoilHours: (8 * 3600) / 140 },
  // One seat, ARK's: the rider's, on the rig's `seat` socket, got onto and off from its left.
  { type: "item", class: "saddle", id: "core:saddle_raptor", stack: 1, weight: 10, label: "raptor saddle", color: 3, saddle: { fits: "core:raptor", armor: 25, seats: [{ id: "rider", driver: true, socket: "seat", anchor: [0, 1.233, 0.326], entry: [1.2, 0, 0.326],
      rider: TRAIL_RIDER }] } },
  ...crafting("core:saddle_raptor", { needs: [{ item: "core:hide", count: 110 }, { item: "core:fiber", count: 65 }, { item: "core:wood", count: 20 }], seconds: 10, xp: 8 }),
  { type: "engram", id: "core:engram-saddle_raptor", label: "Raptor saddle", level: 18, cost: 9, item: "core:saddle_raptor" },
];
