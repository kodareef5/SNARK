import type { Def } from "../../shared/content/defs.ts";
import { making } from "../craft.ts";
import { eggs } from "../creature-traits.ts";
import { ANKYLO_REGIONS, ANKYLO_SEAT_ANCHOR } from "./ankylo-fit.ts";

export const ANKYLO_ORE_WEIGHT = .15;
export const ANKYLO_ORE_YIELD = 3;
export const ANKYLO_ROCK_WEIGHT = .5;
export const ANKYLO_ROCK_YIELD = 2;
export const ANKYLO_WALK = 1.05;
export const ANKYLO_SPRINT = 2;

export function miningRates(yieldScale = 1, weightScale = 1) {
  const items = ["core:ore", "core:stone", "core:flint", "core:obsidian", "core:crystal", "core:oil"];
  return {
    harvest: { materials: ["stone"], power: 1, damage: 1.6,
      yields: items.map(item => ({ item, mult: (item === "core:ore" ? ANKYLO_ORE_YIELD : ANKYLO_ROCK_YIELD) * yieldScale })) },
    weight: items.map(item => ({ item, mult: (item === "core:ore" ? ANKYLO_ORE_WEIGHT : ANKYLO_ROCK_WEIGHT) * weightScale })),
  };
}

const mining = miningRates();

const club = { reach: 4.4, ticks: 45, lands: 14, stamina: 12 };
const color = ANKYLO_REGIONS[0]!.colors[0][0];

export const ANKYLO: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:ankylo", tag: "ankylo", aliases: ["anky", "ankylosaurus", "Ankylo_Character_BP_C"],
    mesh: "core:ankylo", skeleton: "ankylo", color, regions: ANKYLO_REGIONS,
    radius: .92, height: 1.96, eyeHeight: 1.4, mass: 1800, drag: 150,
    footprint: { back: -1.64, front: 1.48, radius: .92, head: { ahead: 2.13, up: 1.28, radius: .39 },
      parts: [{ from: 1, to: 2.08, up: 1.27, radius: .4 }, { from: -1.2, to: -3.51, up: 1.12, radius: .31 }] },
    walkSpeed: ANKYLO_WALK, tamedWalkSpeed: ANKYLO_WALK / 1.35, sprintMul: ANKYLO_SPRINT, swimSpeed: 1.55, turn: 57, strafe: false, jumpSpeed: 0,
    stamina: { sprint: 12, regen: 9, jump: 0 },
    camera: { height: 3.1, distance: 6.6, forward: .4, avoidBody: true },
    playable: true, knockable: true, temper: "defends", alarm: 18, leash: 36,
    fists: 50, bite: club,
    combat: {
      ai: { primary: { bearing: 0, distance: 3.1, arc: 20 } },
      primary: { ...club, name: "Club swing", clip: "club", socket: "club_contact", braced: true,
        through: 28, radius: .68, damage: 50, type: "melee",
        harvest: mining.harvest },
      secondary: { name: "Bite", clip: "attack", socket: "mouth", radius: .46, reach: 2.8,
        ticks: 24, lands: 12, through: 15, stamina: 6, damage: 30, type: "melee" },
      weight: mining.weight,
    },
    slots: 140, keeps: 4, torporDrain: 1.5, killXp: 32, takes: { bullet: .7 },
    taming: { a0: 3000, a1: 150, foodBase: .003156, proneMult: 176, k: .2 },
    eats: [{ item: "core:berry", food: 20, affinity: 20 }], food: { max: 3000, perHour: .003156 * 140 },
    breeds: { egg: "core:egg_ankylo", incubate: 9999.2, mature: 175438.6, scale: .2 },
    feces: "core:feces_medium", corpse: { health: 550, roll: 10 },
    drops: [{ item: "core:hide", min: 1, max: 2, weight: 5, favoured: "wood" },
      { item: "core:meat", min: 1, max: 3, weight: 6, favoured: "stone" }],
    stats: { health: [700, .2, .054], stamina: [175, .1, .1], oxygen: [150, .1, .1], food: [3000, .1, .1],
      weight: [250, .02, .04], melee: [1, .05, .017], speed: [1, 0, .02], torpidity: [420, .06, 0] },
    tameBonus: { health: [.5, 0], food: [0, .15], melee: [1, .4], speed: [.35, 0], torpidity: [.5, 0] },
  },
  ...eggs("ankylo", "m", color, .1, .25, 15, 55),
  { type: "item", class: "saddle", id: "core:saddle_ankylo", label: "Ankylosaurus saddle", color: 3, stack: 1, weight: 20,
    saddle: { fits: "core:ankylo", armor: 25, seats: [{ id: "rider", driver: true, socket: "seat",
      anchor: ANKYLO_SEAT_ANCHOR, entry: [1.52, 0, -.08],
      rider: { hands: ["grip_l", "grip_r"], knees: ["knee_l", "knee_r"], feet: ["rest_l", "rest_r"],
        grips: { radius: .018, span: [-.07, .075], forearmAlignment: 75 },
        soles: { sockets: ["sole_l", "sole_r"], half: [.077, .097] } } }] } },
  ...making("saddle_ankylo", "Ankylosaurus saddle", 36, 18, 1, 10, [["hide", 260], ["fiber", 140], ["ingot", 10]], 88.8, "smithy"),
];
