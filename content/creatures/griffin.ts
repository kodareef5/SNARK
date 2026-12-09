import type { Def } from "../../shared/content/defs.ts";
import { defaultPalette, nearestColour } from "../../shared/pack/palette.ts";
import { region } from "../creature-traits.ts";

// The griffin, with ARK's numbers at 1x as the ARK wiki (ark.wiki.gg) gave them on 2026-12-09: the Griffin page for its
// stats, speeds, attacks and drops, and Module:TamingTable/creatures for its taming. Metres and seconds. A number with no
// source there says it was chosen. Its rig and measures are assets/source/core/creatures/griffin/ref/DESIGN.md.
//
// This is its first stage: a ground creature an admin spawns and a tribe rides bareback. It has no wild spawn, no
// saddle and no egg. Its flight and its other attacks come in later stages (planning/workstreams/griffin.md).

/** Metres a second on the ground: ARK's walk of 300 units, and its sprint of 750. */
export const GRIFFIN_WALK = 3;
export const GRIFFIN_RUN = 7.5;
/** ARK's Ta for speed: what a tame's speed stat starts above 1. Its tamed sprint is 1,023.75 units. */
const SPEED_TA = 0.365;
/** Its plumage's brown, the mean of its base colour picture. */
const color = nearestColour(defaultPalette(), 154, 102, 69);

// Its six dye regions, in the order its masks are painted (assets/source/core/creatures/griffin/tex/paint.py). Each
// first colour is a palette colour near the kit's own there, in hue first and no brighter. Under these the baked base
// gives the kit's colours back, the flat levels are drawn in them, and the base they leave is near grey, which packs
// small.
export const GRIFFIN_REGIONS = [
  region("Pale plumage", 0xd1a292, 0xd8cfc4, 0xb89a78),
  region("Rust plumage", 0x74482a, 0x5e4534, 0xa5652f),
  region("Flight feathers", 0x684226, 0x4a3328, 0x8a5a33),
  region("Hide", 0xb07854, 0xa97f55, 0xd2b08a),
  region("Beak and talons", 0x9e5d1c, 0xc2a25a, 0x9c6a3a),
  region("Tail tuft", 0x934f27, 0x5f4030, 0xa9692e),
];

export const GRIFFIN: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:griffin", tag: "griffin", aliases: ["Griffin_Character_BP_C"],
    mesh: "core:griffin", skeleton: "griffin", color, regions: GRIFFIN_REGIONS,
    // Standing, the top of its head is 3.96 m up, its crest 4.23 m and its eye 3.45 m. Its body is 1.7 m across at the
    // ruff and its folded wings 2.7 m.
    radius: 0.95, height: 3.9, eyeHeight: 3.45, drag: 200,
    // Chosen: ARK's page gives no mass.
    mass: 500,
    // From its rump to its fore talons, the tail left to the pose.
    footprint: { back: -2.05, front: 1.45, radius: 0.95, head: { ahead: 1.6, up: 3.45, radius: 0.5 } },
    // Swimming is ARK's 300 units. Chosen, as ARK publishes none: its turning rate, and the depth it swims at, which puts
    // the water along its back.
    walkSpeed: GRIFFIN_WALK, sprintMul: GRIFFIN_RUN / GRIFFIN_WALK, swimSpeed: 3, swimDepth: 2.3, swimEyeHeight: 3.3, turn: 120, strafe: false, jumpSpeed: 0,
    // Sprinting on the ground costs 6 a second.
    stamina: { sprint: 6, regen: 8, jump: 6 },
    // Its peck: 27, every 0.75 s, for 5 stamina. The bite is the kit's middle beak strike over 23 ticks, the beak farthest
    // out on tick 11: its tip is then 2.06 m ahead of the middle of its body and 1.42 m below the eye, 2.5 m from it.
    fists: 27, bite: { harvest: "carrion", reach: 2.5, ticks: 23, lands: 11, stamina: 5 },
    playable: true,
    // Ridden with no saddle, by seats of its own (planning/workstreams/bareback.md): the rider on the neck's ruff ahead of
    // the wings, hands in the ruff and feet against the shoulders, and one passenger in the hollow between the wing
    // roots. Each anchor is its socket on the standing animal; a rider gets on and off at the entry.
    seats: [
      { id: "rider", driver: true, socket: "seat", anchor: [0, 2.93, 0.16], entry: [1.85, 0, 0.16], rider: { hands: ["grip_l", "grip_r"], feet: ["rest_l", "rest_r"], knees: ["knee_l", "knee_r"] } },
      { id: "passenger", socket: "seat_2", anchor: [0, 2.3, -0.78], entry: [-1.85, 0, -0.78] },
    ],
    // Aggressive. Chosen: how far it sees.
    temper: "hunts", sight: 30, takes: { bullet: 0.7 },
    // Its head takes half again. Chosen: its wings take half.
    zones: { head: 1.5, arms: 0.5 },
    slots: 300, keeps: 4, killXp: 12,
    // Knock-out taming: 2,200 affinity and 100 a level, torpor falling 2.133 a second.
    torporDrain: 2.133333,
    taming: { a0: 2200, a1: 100, foodBase: 0.002066, proneMult: 150, k: 3.125 },
    // Of ARK's foods for it, best first, those that exist: its kibble and mutton wait for their items.
    eats: [
      { item: "core:meat_prime", food: 50, affinity: 150 }, { item: "core:meat_prime_cooked", food: 49.945, affinity: 75 },
      { item: "core:meat", food: 50, affinity: 50 }, { item: "core:meat_cooked", food: 25, affinity: 25 },
    ],
    food: { max: 1600, perHour: 0.002066 * 140 },
    feces: "core:feces_small", size: "large",
    // ARK lists hide, raw meat and raw prime meat. Chosen: how much, and how long the body lasts.
    corpse: { health: 350, roll: 10 },
    drops: [{ item: "core:meat", min: 1, max: 3, weight: 6, favoured: "stone" }, { item: "core:hide", min: 1, max: 2, weight: 4, favoured: "wood" }, { item: "core:meat_prime", min: 1, max: 1, weight: 1, favoured: "stone" }],
    // Tamed gains are the raw gain times ARK's default (index.ts): health 21.6% x 0.2, melee 10% x 0.17. It has no speed levels.
    stats: { health: [950, 0.15, 0.0432], stamina: [225, 0.05, 0.06], oxygen: [150, 0.1, 0.1], food: [1600, 0.1, 0.1], weight: [280, 0.02, 0.04], melee: [1, 0.05, 0.017], speed: [1, 0, 0], torpidity: [1500, 0.06, 0] },
    // ARK's taming bonuses (Ta, Tm). ARK takes 450 from a tame's health and half from its melee: a bonus cannot be less
    // than nothing here, so those two are left out.
    tameBonus: { food: [0, 0.15], melee: [0, 0.4], speed: [SPEED_TA, 0], torpidity: [0.5, 0] },
  },
];
