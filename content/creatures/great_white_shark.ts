import type { Def } from "../../shared/content/defs.ts";
import { crafting } from "../craft.ts";
import { region } from "../creature-traits.ts";

export const GREAT_WHITE_REGIONS = [
  region("Back", 0x384a4a, 0x626e72, 0x484f52),
  region("Flanks", 0x485c5b, 0x778288, 0x90979a),
  region("Belly", 0x6c8186, 0xc7c7ba, 0xd9d9d5),
  region("Fin tips", 0x495d5d, 0x4e5558, 0x555e62),
].map(r => ({ ...r, colors: [[r.colors[0][0], 1], [0, 12], r.colors[1], r.colors[2]] as const }));

export const GREAT_WHITE_RIDER_SEATS = [{
  id: "rider", driver: true, socket: "seat", anchor: [0, 1.745, .995], entry: [1.23, 1.16, .995],
  rider: { posture: "tuck", hands: ["grip_l", "grip_r"], knees: ["knee_l", "knee_r"], feet: ["rest_l", "rest_r"],
    soles: { sockets: ["sole_l", "sole_r"], half: [.08, .12] }, grips: { radius: .019, span: [-.089, .085], forearmAlignment: 75 } },
}] as const;

export const GREAT_WHITE_SHARK: readonly Def[] = [
  {
    type: "species", class: "creature", knockable: true, id: "core:great_white_shark", tag: "great_white_shark",
    mesh: "core:great_white_shark", skeleton: "great_white_shark", color: 4, regions: [...GREAT_WHITE_REGIONS, null, null],
    radius: .56, height: 2.14, eyeHeight: 1.2, mass: 1100, drag: 300,
    footprint: { back: -2.81, front: 2.56, radius: .48, head: { ahead: 2.18, up: 1.15, radius: .32 } },
    aquatic: true, breach: { shape: {
      pivot: [1.15333, -.35727],
      spheres: [[1.14, 2.24, .16], [1.22, -1.24, .09], [1.14, 1.93, .19],
        [1.15, 1.54, .31], [1.16, 1.04, .37], [1.16, .52, .34], [1.2, -.73, .25], [1.21, -1.03, .16]],
    } }, walkSpeed: 0, jumpSpeed: 0, turn: 62, strafe: false, sprintMul: 1.5, swimSpeed: 3.2, swimDepth: 1.62,
    camera: { height: 2.1, distance: 6, forward: .55, avoidBody: true },
    playable: true,
    temper: "hunts", alarm: 12, sight: 22, leash: 48,
    fists: 38, bite: { harvest: "carrion", reach: 2.85, ticks: 36, lands: 15, stamina: 8 },
    combat: { primary: { name: "Bite", clip: "attack", socket: "bite",
      reach: 2.85, radius: .4, damage: 38, type: "melee", ticks: 36, lands: 15, through: 17, stamina: 8 } },
    slots: 90, keeps: 4, torporDrain: .4, killXp: 22, takes: { bullet: .7 },
    food: { max: 2000, perHour: .48 }, taming: { a0: 4000, a1: 180, foodBase: .0034, proneMult: 260, k: .15 },
    eats: [{ item: "core:meat_prime", food: 50, affinity: 150 }, { item: "core:meat", food: 50, affinity: 50 }, { item: "core:meat_fish", food: 25, affinity: 25 }],
    corpse: { health: 350, roll: 12 },
    drops: [{ item: "core:meat_fish", min: 2, max: 4, weight: 6 }, { item: "core:hide", min: 1, max: 2, weight: 4 }],
    // These stats are our own: ARK has no great white shark to take them from.
    stats: { health: [540, .2, .054], stamina: [280, .1, .1], oxygen: [150, .1, .1], food: [2000, .1, .1],
      weight: [300, .02, .04], melee: [1, .05, .017], speed: [1, 0, .01], torpidity: [650, .06, 0] },
  },
  { type: "item", class: "saddle", id: "core:saddle_great_white_shark", label: "Great white shark saddle", stack: 1, weight: 15, color: 3,
    saddle: { fits: "core:great_white_shark", armor: 25, seats: GREAT_WHITE_RIDER_SEATS } },
  ...crafting("core:saddle_great_white_shark", { needs: [{ item: "core:hide", count: 180 }, { item: "core:fiber", count: 95 }, { item: "core:ingot", count: 12 }], seconds: 10, xp: 50, at: "core:smithy" }),
  { type: "engram", id: "core:engram-saddle_great_white_shark", label: "Great white shark saddle", item: "core:saddle_great_white_shark", level: 40, cost: 18 },
];
