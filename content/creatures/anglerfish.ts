import type { Def } from "../../shared/content/defs.ts";
import { region } from "../creature-traits.ts";

export const ANGLERFISH_REGIONS = [
  region("Back", 0x103555, 0x132839, 0x1f3945),
  region("Flanks", 0x166579, 0x285164, 0x215665),
  region("Fins", 0x268a95, 0x258079, 0x397b95),
  region("Belly", 0x497986, 0x597682, 0x738e93),
  region("Lure", 0x41f7f0, 0x5ce4ee, 0x73fedc),
];

export const ANGLERFISH_SEAT_ANCHOR = [0, 1.265, .35] as const;

const bite = { reach: 1.75, ticks: 25, lands: 11, stamina: 5 };

export const ANGLERFISH: readonly Def[] = [{
  type: "species", class: "creature", id: "core:anglerfish", tag: "anglerfish",
  mesh: "core:anglerfish", skeleton: "anglerfish", knockable: true, playable: true,
  color: ANGLERFISH_REGIONS[0]!.colors[0]![0], regions: [...ANGLERFISH_REGIONS, null],
  radius: .41, height: 1.26, eyeHeight: .83, mass: 225, drag: 100,
  footprint: { back: -1.45, front: 1.25, radius: .38, head: { ahead: 1.2, up: .63, radius: .26 } },
  aquatic: true, walkSpeed: 0, jumpSpeed: 0, strafe: false, turn: 93,
  swimDepth: 1.05, swimSpeed: 3.3, sprintMul: 4.7 / 3.3, tamedSwimSpeed: 8, tamedSprintMul: 18.4 / 8,
  camera: { height: 1.65, distance: 4.3, forward: .3, avoidBody: true },
  seats: [{
    id: "rider", driver: true, socket: "seat", anchor: ANGLERFISH_SEAT_ANCHOR, entry: [1.05, .55, .35],
    rider: { posture: "tuck", hands: ["grip_l", "grip_r"], knees: ["knee_l", "knee_r"], feet: ["rest_l", "rest_r"],
      soles: { sockets: ["sole_l", "sole_r"], half: [.08, .12] } },
  }],
  temper: "hunts", sight: 22, leash: 48, fists: 30, bite: { ...bite, harvest: "carrion" },
  combat: { primary: { ...bite, name: "Bite", clip: "attack", socket: "bite",
    through: 12, radius: .3, damage: 30, type: "melee" } },
  slots: 40, keeps: 4, torporDrain: .4, killXp: 32, takes: { bullet: .7 },
  food: { max: 1500, perHour: .48 }, taming: { a0: 4000, a1: 180, foodBase: .0034, proneMult: 260, k: .15 },
  eats: [{ item: "core:meat_prime", food: 50, affinity: 150 }, { item: "core:meat", food: 50, affinity: 50 }, { item: "core:meat_fish", food: 25, affinity: 25 }],
  corpse: { health: 350, roll: 12 },
  drops: [{ item: "core:angler_gel", min: 1, max: 3, weight: 4 }, { item: "core:meat_fish", min: 2, max: 4, weight: 6 }],
  stats: { health: [450, .2, .054], stamina: [240, .1, .1], oxygen: [150, .1, .1], food: [1500, .1, .1],
    weight: [350, .02, .04], melee: [1, .05, .017], speed: [1, 0, .01], torpidity: [900, .06, 0] },
}];
