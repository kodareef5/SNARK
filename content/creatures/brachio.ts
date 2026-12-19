import { TRAIL_RIDER } from "./trail-fit.ts";
import type { Def } from "../../shared/content/defs.ts";
import { defaultPalette, nearestColour } from "../../shared/pack/palette.ts";
import { eggs } from "../creature-traits.ts";
import { crafting } from "../craft.ts";

const palette = defaultPalette();
const tone = (v: number) => nearestColour(palette, v >>> 16, (v >>> 8) & 255, v & 255);
const pigments = [
  ["Canopy hide", [0xaf9e77, 0xbaab89, 0xa59a78]],
  ["Throat and belly", [0xbeb28e, 0xc8b999, 0xaeb9a8]],
  ["Neck", [0xa69976, 0x9f967b, 0xab9975]],
  ["Dorsal mottling", [0x58685c, 0x656657, 0x52605b]],
  ["Face", [0x81917a, 0x92866d, 0x849594]],
  ["Limbs and toes", [0x7c7964, 0x858068, 0x717967]],
] as const;
export const BRACHIO_REGIONS = pigments.map(([name, swatches]) => ({
  name,
  colors: swatches.map((v) => [tone(v), 1] as const),
}));
const egg = tone(0xb7ae8c);
export const BRACHIO: readonly Def[] = [
  {
    type: "species",
    class: "creature",
    id: "core:brachio",
    tag: "brachio",
    aliases: ["brachiosaurus"],
    mesh: "core:brachio",
    skeleton: "brachio",
    color: tone(0xaf9e77),
    regions: BRACHIO_REGIONS,
    // The travel cylinder surrounds the four planted feet, centred between the forefeet and hindfeet.
    radius: 2.15,
    footprint: { back: -3.0, front: 2.6, radius: 1.5, clearance: 2.08,
      parts: [-1, 1].flatMap(side => [
        { from: -2, to: -1.57, side: side * 1.04, up: 1.1, halfHeight: 1.1, radius: .44 },
        { from: 1.24, to: 1.7, side: side * .96, up: 1.1, halfHeight: 1.1, radius: .44 },
      ]), head: { ahead: 3.9, up: 11.3, radius: 0.55 } },
    height: 11.97,
    eyeHeight: 11.7,
    swimDepth: 3.3,
    mass: 26000,
    drag: 1100,
    walkSpeed: 2,
    sprintMul: 2,
    swimSpeed: 2.4,
    turn: 37,
    strafe: false,
    jumpSpeed: 0,
    camera: { height: 7.2, distance: 14, forward: 0.75, avoidBody: true },
    fists: 50,
    bite: { reach: 2.8, ticks: 42, lands: 22, stamina: 12 },
    combat: {
      primary: {
        name: "Forefoot stomp",
        clip: "attack",
        bones: [
          "pelvis",
          "fore_upper_l",
          "fore_lower_l",
          "fore_ankle_l",
          "fore_foot_l",
          "neck_1",
          "neck_2",
          "neck_3",
          "neck_4",
          "neck_5",
        ],
        socket: "stomp",
        radius: 1.16,
        reach: 2.8,
        damage: 50,
        type: "melee",
        ticks: 42,
        lands: 22,
        through: 25,
        stamina: 12,
      },
    },
    playable: true,
    temper: "defends",
    sight: 29,
    leash: 65,
    slots: 180,
    keeps: 4,
    torporDrain: 1.1,
    killXp: 110,
    size: "large",
    takes: { bullet: 0.7 },
    taming: { a0: 3100, a1: 145, foodBase: 0.0025, proneMult: 175, k: 1.25 },
    eats: [{ item: "core:berry", food: 20, affinity: 20 }],
    food: { max: 2600, perHour: 0.35 },
    breeds: { egg: "core:egg_brachio", incubate: 13600, mature: 333333, scale: 0.2 },
    feces: "core:feces_large",
    corpse: { health: 680, roll: 9 },
    drops: [
      { item: "core:meat", min: 1, max: 3, weight: 6, favoured: "stone" },
      { item: "core:hide", min: 1, max: 2, weight: 4, favoured: "wood" },
    ],
    stats: {
      health: [1900, 0.2, 0.054],
      stamina: [350, 0.1, 0.1],
      oxygen: [150, 0.1, 0.1],
      food: [2600, 0.1, 0.1],
      weight: [1500, 0.02, 0.04],
      melee: [1, 0.05, 0.017],
      speed: [1, 0, 0.01],
      torpidity: [850, 0.06, 0],
    },
    // These stats are our own, not ARK's Brontosaurus; only the taming bonuses are its.
    tameBonus: { health: [0.5, 0], melee: [0.5, 0.4], torpidity: [0.5, 0] },
  },
  ...eggs("brachio", "xl", egg, 0.18, 0.48, 12, 80),
  {
    type: "item",
    class: "saddle",
    id: "core:saddle_brachio",
    label: "Brachio saddle",
    color: 3,
    stack: 1,
    weight: 20,
    saddle: {
      fits: "core:brachio",
      armor: 25,
      seats: [
        {
          id: "rider",
          driver: true,
          socket: "seat",
          anchor: [0, 5.57, -0.58],
          entry: [2.95, 0, -0.86],
          rider: TRAIL_RIDER,
        },
      ],
    },
  },
  ...crafting("core:saddle_brachio", {
    needs: [
      { item: "core:hide", count: 380 },
      { item: "core:fiber", count: 200 },
      { item: "core:ingot", count: 45 },
    ],
    seconds: 12,
    xp: 80,
    at: "core:smithy",
  }),
  {
    type: "engram",
    id: "core:engram-saddle_brachio",
    label: "Brachio saddle",
    level: 68,
    cost: 40,
    item: "core:saddle_brachio",
  },
];
