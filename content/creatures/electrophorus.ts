import type { Def } from "../../shared/content/defs.ts";
import { region } from "../creature-traits.ts";

export const ELECTROPHORUS_REGIONS = [
  region("Flanks", 0x1d4055, 0x185044, 0x4c3864),
  region("Throat and belly", 0xc6ceb2, 0x9abfbe, 0xd0b987),
  region("Mantle", 0x14223e, 0x113537, 0x2a1f39),
  region("Ribbon fin", 0x7097a7, 0x579084, 0xa17875),
  region("Pectorals", 0x2d6680, 0x408282, 0x8d547f),
  region("Electric marbling", 0x4defff, 0x98ffba, 0xdaaaff),
];

const pulse = { reach: 2.1, ticks: 36, lands: 10, stamina: 0 };

export const ELECTROPHORUS: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:electrophorus", tag: "electrophorus",
    aliases: ["eel", "Eel_Character_BP_C"],
    mesh: "core:electrophorus", skeleton: "electrophorus", color: ELECTROPHORUS_REGIONS[0]!.colors[0][0],
    regions: ELECTROPHORUS_REGIONS, blood: "cold",
    radius: .16, height: .4, eyeHeight: .26, mass: 58, drag: 45, size: "small", solidBody: true,
    footprint: {
      back: -.66, front: 1.38, radius: .119, head: { ahead: 1.51, up: .212, radius: .125 },
      parts: [{ from: -.63, to: -1.4, up: .209, radius: .072 }],
    },
    playable: false, knockable: false, temper: "hunts", sight: 15, leash: 35,
    aquatic: true, swimDepth: .35, swimSpeed: 2.2, sprintMul: 2,
    walkSpeed: 0, jumpSpeed: 0, strafe: false, turn: 112,
    fists: 12, bite: pulse, killXp: 15, takes: { bullet: .7 },
    combat: {
      ai: { primary: { bearing: 0, distance: 1.95, arc: 25 } },
      primary: { ...pulse, name: "Discharge", clip: "attack", socket: "pulse",
        through: 14, radius: .4, damage: 12, type: "melee" },
    },
    slots: 24, keeps: 4,
    taming: { a0: 300, a1: 12, foodBase: .003, proneMult: 1, k: .25, handSeconds: 9 },
    eats: [{ item: "core:bio_toxin", food: 80, affinity: 120 }, { item: "core:meat_fish", food: 25, affinity: 12 }],
    food: { max: 1200, perHour: .003 * 140 },
    corpse: { health: 75, roll: 10 },
    drops: [{ item: "core:meat_fish", min: 1, max: 3 }],
    stats: { health: [180, .2, .054], stamina: [165, .1, .1], food: [1200, .1, .1],
      weight: [150, .02, .04], melee: [1, .05, .017], speed: [1, 0, .01], torpidity: [300, .06, 0] },
    tameBonus: { health: [.07, 0], melee: [.07, .176], torpidity: [.5, 0] },
  },
  { type: "buff", id: "core:eel_shock", label: "Eel shock", color: 6, seconds: 2, speed: .55, dealt: .85 },
  { type: "buff", id: "core:eel_guard", label: "Eel shock immunity", color: 7, seconds: 7, good: true },
];
