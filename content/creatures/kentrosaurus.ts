import type { Def } from "../../shared/content/defs.ts";
import { eggs, region } from "../creature-traits.ts";

export const KENTROSAURUS_REGIONS = [
  region("Hide", 0x40513c, 0x574933, 0x374b56),
  region("Plates", 0x914115, 0x693e2e, 0x6c562c),
  region("Spikes", 0xbe8848, 0xaf8a5e, 0xdcc2a1),
  region("Flecks", 0xe5a04e, 0xb88248, 0xa9a365),
  region("Bars", 0x262c29, 0x322826, 0x1f292e),
  region("Throat and belly", 0xbf9251, 0xab8d65, 0xccc8a5),
];
const color = KENTROSAURUS_REGIONS[0]!.colors[0][0];
const tail = ["tail_1", "tail_2", "tail_3", "tail_4", "tail_5", "tail_6", "tail_7", "neck_1", "neck_2", "head", "jaw"];
const sweep = { reach: 4.96, ticks: 31, lands: 12, stamina: 12 };

export const KENTROSAURUS: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:kentrosaurus", tag: "kentrosaurus", aliases: ["kentro", "Kentro_Character_BP_C"],
    mesh: "core:kentrosaurus", skeleton: "kentrosaurus", color, regions: KENTROSAURUS_REGIONS,
    radius: .68, height: 2.05, eyeHeight: 1.19, mass: 1820, drag: 250, solidBody: true,
    footprint: {
      back: -.71, front: .57, radius: .566, head: { ahead: 1.548, up: 1.139, radius: .133 },
      parts: [{ from: .22, to: .43, up: 1.184, radius: .765 }, { from: .69, to: .954, up: 1.12, radius: .284 },
        { from: 1, to: 1.44, up: 1.108, radius: .143 }, { from: 1.6, to: 1.741, up: 1.086, radius: .074 },
        { from: -.97, to: -1.751, up: 1.279, radius: .41 }, { from: -1.76, to: -2.695, up: 1.218, radius: .275 },
        { from: -2.696, to: -3.81, up: 1.075, radius: .164 }],
    },
    walkSpeed: 1.5, sprintMul: 4, swimSpeed: 3, swimDepth: .89, swimEyeHeight: 1.241,
    jumpSpeed: 0, turn: 91, turnRadius: 1.14, strafe: false, stamina: { sprint: 20, regen: 10, jump: 0 },
    camera: { height: 2.73, distance: 5.9, forward: .17, avoidBody: true },
    playable: true, knockable: true, temper: "defends", defendsEgg: true, alarm: 14, sight: 22, leash: 42,
    fists: 42, bite: sweep, combat: {
      pack: true,
      ai: { primary: { bearing: 149, distance: 3.55, arc: 23 }, rear: { minDistance: 2.65, maxDistance: 4.22, arc: 18 } },
      primary: { ...sweep, name: "Tail sweep", clip: "attack", alternateClip: "attack_right", socket: "tail_tip",
        bones: tail, through: 19, radius: .655, damage: 42, type: "melee", knockback: 2.8 },
      secondary: { name: "Impale", clip: "impale_in", socket: "impale", bones: tail, through: 18, radius: .57,
        ticks: 28, lands: 13, stamina: 20, cooldown: 90, reach: 4.65, damage: 42, type: "melee",
        impale: { socket: "impale", maxDrag: 200, maxHealthFraction: 1, seconds: 6, staminaPerSecond: 12, damagePerSecond: 0 } },
    },
    slots: 120, keeps: 4, torporDrain: .3, killXp: 16, takes: { bullet: .7 },
    taming: { a0: 5500, a1: 285, foodBase: .005341, proneMult: 208.0343, k: .1 },
    eats: [{ item: "core:berry", food: 20, affinity: 20 }],
    food: { max: 6000, perHour: .005341 * 140 },
    breeds: { egg: "core:egg_kentrosaurus", incubate: 9999.20006, mature: 185185.185, scale: .21 },
    feces: "core:feces_medium", corpse: { health: 420, roll: 10 },
    drops: [{ item: "core:hide", min: 1, max: 2, weight: 5, favoured: "wood" },
      { item: "core:meat", min: 1, max: 3, weight: 6, favoured: "stone" },
      { item: "core:keratin", min: 1, max: 1, weight: 2, favoured: "stone" }],
    stats: { health: [650, .2, .054], stamina: [300, .1, .1], oxygen: [150, .1, .1], food: [6000, .1, .1],
      weight: [500, .02, .04], melee: [1, .05, .017], speed: [1, 0, .01], torpidity: [500, .06, 0] },
    tameBonus: { health: [.07, 0], melee: [.07, .176], torpidity: [.5, 0] },
  },
  ...eggs("kentrosaurus", "m", color, .09, .24, 12, 55),
];
