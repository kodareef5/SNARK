import type { Def } from "../../shared/content/defs.ts";
import type { Breath } from "../../shared/sim/wyvern.ts";
import { eggs, region } from "../creature-traits.ts";

export const DILOPHOSAUR_REGIONS = [
  region("Body", 0x897336, 0x5e7842, 0x805243),
  region("Bars", 0x423b1b, 0x263829, 0x422925),
  region("Belly", 0xe3b770, 0xdbccaa, 0xb9b388),
  region("Frill rim", 0xab1e0e, 0x77324c, 0x20475c),
  region("Frill rays", 0xe38e15, 0xe6c655, 0x45b49a),
  region("Crests", 0xbe3914, 0x932220, 0xdbc66b),
];

const color = DILOPHOSAUR_REGIONS[0]!.colors[0][0];
const bite = { reach: 1.7, ticks: 21, lands: 10, stamina: 3 };
const spit: Breath = {
  name: "Venom spit", blinding: true, element: "poison", ticks: 36, release: 17, count: 1, interval: 1, stamina: 12, cooldown: 120,
  reach: 14, speed: 18, radius: .18, gravity: 4.2, splash: .45, damage: 7, colors: [0xedffa7, 0x9eea33, 0x348439],
};

export const DILOPHOSAUR: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:dilophosaur", tag: "dilo", aliases: ["dilo", "dilophosaurus", "Dilo_Character_BP_C"],
    mesh: "core:dilophosaur", skeleton: "dilophosaur", color, regions: DILOPHOSAUR_REGIONS,
    radius: .22, height: 1.045, eyeHeight: .887, mass: 35, drag: 35, size: "small",
    footprint: {
      back: -.25, front: .42, radius: .181, head: { ahead: .941, up: .876, radius: .135 },
      parts: [
        { from: .36, to: .72, up: .724, radius: .113 },
        { from: .71, to: .97, up: .867, radius: .106 },
        { from: -.19, to: -.52, up: .592, radius: .081 },
        { from: -.52, to: -.98, up: .577, radius: .041 },
      ],
    },
    walkSpeed: 1.4, sprintMul: 5 / 1.4, swimSpeed: 3, turn: 212, strafe: false, jumpSpeed: 0,
    stamina: { sprint: 4, regen: 8, jump: 0 },
    playable: true, knockable: true, temper: "hunts", sight: 18, leash: 38,
    fists: 10, bite: { ...bite, harvest: "carrion" },
    combat: {
      ai: { primary: { bearing: 0, distance: 1.16, arc: 18 } },
      primary: { ...bite, name: "Bite", clip: "attack", braced: true, socket: "bite", through: 12, radius: .32, damage: 10, type: "melee" },
      secondary: { name: spit.name, clip: "spit", socket: "mouth", spit, braced: true,
        reach: spit.reach, radius: spit.radius, damage: spit.damage, type: "energy",
        ticks: spit.ticks, lands: spit.release, through: spit.release, stamina: spit.stamina, cooldown: spit.cooldown },
    },
    slots: 36, keeps: 4, torporDrain: .3, killXp: 4, takes: { bullet: .7 }, zones: { head: 3 },
    taming: { a0: 450, a1: 22.5, foodBase: .000868, proneMult: 1152, k: 1.33 },
    eats: [{ item: "core:meat_prime", food: 50, affinity: 150 }, { item: "core:meat_prime_cooked", food: 50, affinity: 75 },
      { item: "core:meat", food: 50, affinity: 50 }, { item: "core:meat_cooked", food: 25, affinity: 25 }],
    food: { max: 450, perHour: .000868 * 140 },
    breeds: { egg: "core:egg_dilophosaur", incubate: 4090.58, mature: 75757.58, scale: .29 },
    feces: "core:feces_small", corpse: { health: 64, roll: 8 },
    drops: [{ item: "core:meat", min: 1, max: 1, weight: 5, favoured: "stone" },
      { item: "core:hide", min: 1, max: 1, weight: 4, favoured: "wood" }],
    stats: { health: [130, .2, .054], stamina: [100, .1, .1], oxygen: [150, .1, .1], food: [450, .1, .1],
      weight: [45, .02, .04], melee: [1, .05, .017], speed: [1, 0, .01], torpidity: [75, .06, 0] },
    tameBonus: { health: [.5, 0], melee: [.5, .4], torpidity: [.5, 0] },
  },
  ...eggs("dilophosaur", "xs", color, .04, .11, 3, 20),
  { type: "buff", id: "core:dilo_venom", label: "Blinded by venom", color: 6, seconds: 5, speed: .6 },
];
