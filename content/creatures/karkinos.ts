import type { CreatureAttackDef, Def } from "../../shared/content/defs.ts";
import { making } from "../craft.ts";
import { region } from "../creature-traits.ts";

export const KARKINOS_REGIONS = [
  region("Carapace", 0x534a41, 0x44374c, 0x2a4935),
  region("Ivory ridges", 0xc7a77f, 0xb4a794, 0x937044),
  region("Arms", 0x695943, 0x495444, 0x63494e),
  region("Pincers", 0x302720, 0x393636, 0x534131),
  region("Walking legs", 0x68614e, 0x666863, 0x715741),
  region("Underside", 0x92715a, 0x998473, 0x74645b),
];

const color = KARKINOS_REGIONS[0]!.colors[0][0];
const strike = { reach: 7.1, ticks: 28, lands: 12, stamina: 8 };
const chain = (side: string) => ["arm", "elbow", "forearm", "hand", "finger"].map(name => name + "_" + side);
export const KARKINOS_ARMS = { l: chain("l"), r: chain("r") };

function slam(side: "l" | "r"): CreatureAttackDef {
  return { ...strike, name: side === "l" ? "Left claw" : "Right claw", clip: side === "l" ? "attack" : "attack_right",
    impale: { socket: "carry_" + side, maxDrag: 180, maxHealthFraction: 1, seconds: 8, staminaPerSecond: 3, damagePerSecond: 0 },
    socket: "claw_" + side, bones: KARKINOS_ARMS[side], through: 15, radius: 1.05, damage: 32, type: "melee", knockback: 3 };
}

export const KARKINOS: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:karkinos", tag: "karkinos", aliases: ["crab", "Crab_Character_BP_C"],
    mesh: "core:karkinos", skeleton: "karkinos", color, regions: KARKINOS_REGIONS,
    radius: 1.84, height: 4.72, eyeHeight: 3.72, mass: 1720, drag: 500, size: "large",
    footprint: { back: -.56, front: .7, radius: 1.68, head: { ahead: 1.12, up: 3.76, radius: .43 } },
    walkSpeed: 3, sprintMul: 5.25 / 3, tamedSprintMul: 7.35 / 3, swimSpeed: 3, seabed: true,
    turn: 114, strafe: true, jumpSpeed: 13.6, stamina: { sprint: 4, regen: 11, jump: 30 },
    camera: { height: 5.39, distance: 9.51, forward: 1.06, avoidBody: true },
    playable: true, knockable: true, temper: "hunts", sight: 24, leash: 54,
    fists: 32, bite: { ...strike, harvest: "carrion" },
    combat: { primary: slam("l"), secondary: slam("r"), ai: { primary: { bearing: 0, distance: 5.8, arc: 14 } } },
    slots: 160, keeps: 4, torporDrain: .5, killXp: 120, takes: { bullet: .1 },
    taming: { a0: 7200, a1: 210, foodBase: .003156, proneMult: 181, k: .56 },
    eats: [{ item: "core:spoiled_meat", food: 50, affinity: 150 }, { item: "core:meat", food: 50, affinity: 50 }],
    food: { max: 5000, perHour: .003156 * 140 }, feces: "core:feces_large", corpse: { health: 850, roll: 10 },
    drops: [{ item: "core:meat", min: 1, max: 3, weight: 4, favoured: "stone" },
      { item: "core:chitin", min: 1, max: 3, weight: 6, favoured: "wood" },
      { item: "core:organic_polymer", min: 1, max: 2, weight: 5, favoured: "wood" }],
    stats: { health: [1200, .2, .054], stamina: [600, .1, .1], food: [5000, .1, .1],
      weight: [800, .02, .04], melee: [1, .05, .017], speed: [1, 0, .01], torpidity: [800, .05, 0] },
    tameBonus: { health: [.5, 0], melee: [.5, .4], torpidity: [.5, 0] },
  },
  { type: "item", class: "saddle", id: "core:saddle_karkinos", label: "Karkinos saddle", color: 3, stack: 1, weight: 20,
    saddle: { fits: "core:karkinos", armor: 25, seats: [{
      id: "rider", driver: true, socket: "seat", anchor: [0, 4.346, .646], entry: [2.31, 0, .646],
      rider: { hands: ["grip_l", "grip_r"], feet: ["rest_l", "rest_r"], knees: ["knee_l", "knee_r"],
        soles: { sockets: ["sole_l", "sole_r"], half: [.077, .093] },
        grips: { radius: .019, span: [-.075, .08], forearmAlignment: 75 } },
    }] } },
  ...making("saddle_karkinos", "Karkinos saddle", 65, 28, 1, 12,
    [["hide", 170], ["fiber", 225], ["wood", 200], ["crystal", 80]], 107.2, "smithy"),
];
