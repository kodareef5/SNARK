import type { Def } from "../../shared/content/defs.ts";
import { region } from "../creature-traits.ts";
import { making } from "../craft.ts";

export const ANKY_FINISHES = [
  region("Ochre enamel", 0xb88b4c, 0x607c76, 0x966252),
  region("Carapace", 0x505f69, 0x4e645f, 0x725d4e),
  region("Bronze collars", 0xb48956, 0x888b87, 0xaa7766),
];
const color = ANKY_FINISHES[0]!.colors[0][0];

/** ARK's Ta for speed: what a tame's speed stat starts above 1. */
const SPEED_TA = .35;

export const TEK_ANKY: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:tek_anky", tag: "tek_anky",
    mesh: "core:tek_anky", skeleton: "tek_anky", color, regions: [...ANKY_FINISHES, null, null, null],
    radius: 1.04, height: 2.1, eyeHeight: 1.14, mass: 2200, size: "large",
    footprint: { back: -1.42, front: 1.3, radius: 1.14, head: { ahead: 2.08, up: 1.06, radius: .36 } },
    walkSpeed: 1.02, tamedWalkSpeed: 1.02 / (1 + SPEED_TA), sprintMul: 2, swimSpeed: 1.55, turn: 74, jumpSpeed: 0,
    camera: { height: 2.8, distance: 6.4, forward: .35, avoidBody: true },
    playable: true,
    temper: "defends", stamina: { sprint: 12, regen: 9, jump: 0 }, slots: 140,
    fists: 48, bite: { reach: 4.4, ticks: 43, lands: 23, stamina: 12 },
    takes: { bullet: .7 },
    combat: {
      ai: { primary: { bearing: 145, distance: 3.55, arc: 25 } },
      primary: { name: "Club swing", clip: "club", socket: "club_contact", radius: .55,
        reach: 4.4, damage: 48, type: "melee", ticks: 43, lands: 21, through: 29, stamina: 12 },
      secondary: { name: "Bite", clip: "attack", socket: "mouth", radius: .28,
        reach: 2.6, damage: 25, type: "melee", ticks: 24, lands: 12, through: 15, stamina: 6 },
    },
    eats: [{ item: "core:berry", food: 20, affinity: 20 }], food: { max: 3000, perHour: .44 },
    taming: { a0: 3000, a1: 150, foodBase: .003156, proneMult: 176, k: .2 },
    corpse: { health: 550, roll: 10 }, drops: [{ item: "core:electronics", min: 1, max: 2 }],
    stats: { health: [700,.2,.054], stamina: [175,.1,.1], oxygen: [150,.1,.1], food: [3000,.1,.1],
      weight: [250,.02,.04], melee: [1,.05,.017], speed: [1,0,.02], torpidity: [420,.06,0] },
    // ARK's taming bonuses (Ta, Tm). Its tamed walking base is its chosen speed over the speed stat a tame starts at.
    tameBonus: { health: [.5,0], food: [0,.15], melee: [1,.4], speed: [SPEED_TA,0], torpidity: [.5,0] },
  },
  { type: "item", class: "saddle", id: "core:saddle_tek_anky", label: "Tek Anky controls",
    color, stack: 1, weight: 12, saddle: { fits: "core:tek_anky", armor: 45,
      seats: [{ id: "rider", driver: true, socket: "seat", anchor: [0,1.89,.04], entry: [1.6,0,.1],
        rider: { hands: ["grip_l","grip_r"], feet: ["rest_l","rest_r"], knees: ["knee_l","knee_r"],
          grips: { radius: .032, span: [-.08,.08] },
          soles: { sockets: ["sole_l","sole_r"], half: [.115,.15] } } }] } },
  ...making("saddle_tek_anky", "Tek Anky controls", 95, 0, 1, 10, [["ingot",45],["electronics",25],["crystal",10]], 70, "workstation"),
];
