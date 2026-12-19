import type { Def } from "../../shared/content/defs.ts";
import type { Seat } from "../../shared/sim/seats.ts";
import { making } from "../craft.ts";
import { eggs, region } from "../creature-traits.ts";

export const GALLIMIMUS_REGIONS = [
  region("Mantle", 0xce7e43, 0x896e4e, 0x9d553a),
  region("Bars", 0x5f3811, 0x433324, 0x312d2a),
  region("Throat and belly", 0xf0cca8, 0xccb38b, 0xe6e6e8),
  region("Crown", 0x934f27, 0x9e1c1c, 0x655038),
  region("Arm feathers", 0x9d553a, 0x896e4e, 0x655038),
  region("Hands and feet", 0x56411f, 0x3a261c, 0x5e5952),
];

function place(id: string, height: number, ahead: number): Seat {
  const driver = id === "rider", prefix = driver ? "" : id + "_";
  const pair = (key: string) => [prefix + key + "_l", prefix + key + "_r"] as const;
  return {
    id, driver, ...(id === "rear" && { rearFacing: true }),
    socket: prefix + "seat", anchor: [0, height, ahead], entry: [id === "front" ? -1.35 : 1.35, 0, ahead],
    rider: {
      hands: pair("grip"), knees: pair("knee"), feet: pair("rest"),
      grips: { radius: .018, span: [-.069, .075], forearmAlignment: 75 },
      soles: { sockets: pair("sole"), half: [.077, .093] },
    },
  };
}

const color = GALLIMIMUS_REGIONS[0]!.colors[0][0];
const bite = { reach: 3.08, ticks: 20, lands: 8, stamina: 5 };

export const GALLIMIMUS: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:gallimimus", tag: "gallimimus", aliases: ["galli", "Gallimimus_Character_BP_C"],
    mesh: "core:gallimimus", skeleton: "gallimimus", color, regions: GALLIMIMUS_REGIONS,
    radius: .45, height: 3.78, eyeHeight: 3.63, mass: 415, drag: 410,
    footprint: {
      back: -.3, front: 1, radius: .36, head: { ahead: 1.92, up: 3.58, radius: .196 },
      parts: [{ from: 1.01, to: 1.4, up: 2.481, radius: .19 }, { from: 1.47, to: 1.74, up: 2.79, radius: .17 },
        { from: 1.76, to: 1.78, up: 3.19, radius: .15 }, { from: 1.99, to: 2.42, up: 3.54, radius: .082 },
        { from: -.4, to: -1.19, up: 2.33, radius: .166 }, { from: -1.19, to: -2.39, up: 2.27, radius: .088 }],
    },
    walkSpeed: 4.5, sprintMul: 23.05 / 4.5, tamedSprintMul: 21.9 / 4.5, swimSpeed: 6, swimDepth: 2.49,
    turn: 116, turnRadius: 1.2, strafe: false, jumpSpeed: 7.15, stamina: { sprint: 5, regen: 10, jump: 13 },
    camera: { height: 3.85, distance: 6.7, forward: .55, avoidBody: true },
    playable: true, knockable: true, temper: "flees", alarm: 16,
    fists: 8, bite, combat: { primary: { ...bite, name: "Nip", clip: "attack", socket: "bite",
      bones: ["neck_1", "neck_2", "neck_3", "neck_4", "head", "jaw"], through: 10, radius: .35, damage: 8, type: "melee" } },
    slots: 40, keeps: 4, torporDrain: 1.5, killXp: 8, takes: { bullet: .7 }, zones: { head: 3 },
    taming: { a0: 960, a1: 48, foodBase: .001929, proneMult: 864, k: .6 },
    eats: [{ item: "core:berry", food: 20, affinity: 20 }],
    food: { max: 1000, perHour: .001929 * 140 },
    breeds: { egg: "core:egg_gallimimus", incubate: 5142, mature: 95238, scale: .23 },
    feces: "core:feces_medium", corpse: { health: 195, roll: 10 },
    drops: [{ item: "core:hide", min: 1, max: 2, weight: 6, favoured: "wood" },
      { item: "core:meat", min: 1, max: 2, weight: 5, favoured: "stone" }],
    stats: { health: [150, .2, .054], stamina: [300, .1, .1], oxygen: [150, .1, .1], food: [1000, .1, .1],
      weight: [270, .02, .04], melee: [1, .05, .034], speed: [1, 0, .01], torpidity: [420, .06, 0] },
    tameBonus: { health: [.07, 0], melee: [.07, .176], torpidity: [.5, 0] },
  },
  ...eggs("gallimimus", "s", color, .06, .16, 7, 35),
  { type: "item", class: "saddle", id: "core:saddle_gallimimus", label: "Gallimimus saddle", color: 3, stack: 1, weight: 20,
    saddle: { fits: "core:gallimimus", armor: 25, seats: [
      place("rider", 2.804, .16), place("front", 2.748, .9), place("rear", 2.677, -.55),
    ] } },
  ...making("saddle_gallimimus", "Gallimimus saddle", 29, 20, 1, 10,
    [["hide", 240], ["fiber", 160], ["wood", 120], ["ingot", 25]], 88.8, "smithy"),
];
