import { TRAIL_RIDER } from "./trail-fit.ts";
import type { Def } from "../../shared/content/defs.ts";
import { crafting } from "../craft.ts";
import { defaultPalette, nearestColour } from "../../shared/pack/palette.ts";

// The Argentavis, with ARK: Survival Evolved's numbers at 1x as its wiki gives them: health 365, stamina 400, weight
// 400, a 25 bite, a walk of 260 units, a flight of 600 and a flying sprint of 727.5 wild and 1,350 tamed. Metres and
// seconds. A number with no source there says it was chosen. Its art is assets/source/core/creatures/argentavis and the
// plan planning/workstreams/argentavis.md.

/** Metres a second on the ground and in the air. */
export const ARGENTAVIS_WALK = 2.6;
export const ARGENTAVIS_FLY = 6;
const FLY_SPRINT = 7.275, FLY_SPRINT_TAMED = 13.5;

const palette = defaultPalette();
/** A dye region: its first colour is the baked bird's own, the rest are wild colours, each a quarter as likely. */
function region(name: string, ...swatches: number[]) {
  const colors = swatches.map((rgb, i) => [nearestColour(palette, rgb >> 16, (rgb >> 8) & 255, rgb & 255), i === 0 ? 4 : 1] as const);
  return { name, colors };
}

// Its six dye regions, laid out as ARK's, in the order the mask paints them (tex/bake.py). The base under them is
// brightness alone, so each region shows its colour.
export const ARGENTAVIS_REGIONS = [
  region("Body", 0x73513e, 0x3d3532, 0x8a7356, 0x5b5550, 0x5a3322),
  region("Wing tips", 0x44342b, 0x221d1b, 0xd9d2c4, 0x908a80, 0x3e2a20),
  region("Head feathers", 0x886650, 0xe6e1d6, 0xb89a74, 0x4a403a, 0x8c8278),
  region("Crest", 0x7f4120, 0xb7802f, 0x4a2416, 0xcfc2aa, 0x2a2220),
  region("Underside", 0x6e513f, 0xd8ccb5, 0x9c7a55, 0x403b37, 0xa79c90),
  region("Beak and legs", 0x945420, 0xd2a23a, 0x8c8a86, 0xe3c46a, 0xc98a3a),
];

/** The take-off's travel, which the clip leaves out: it springs on tick 22 and climbs on its first beats. */
const TAKE_OFF = {
  every: 4,
  forward: [0, 0, 0, 0, .05, .3, .8, 1.5, 2.3, 3.2, 4.2, 5.3, 6.5, 7.8, 9.2, 10.7],
  up: [0, 0, 0, 0, 0, .2, .6, 1.1, 1.6, 2.1, 2.6, 3.1, 3.5, 3.9, 4.2, 4.5],
};
/** The alighting's travel: it comes in 2.5 m up, flares, and touches on tick 36. */
const ALIGHT = {
  every: 4,
  forward: [0, .9, 1.7, 2.4, 3, 3.5, 3.9, 4.2, 4.4, 4.5, 4.5, 4.5, 4.5, 4.5, 4.5, 4.5],
  up: [2.5, 2.3, 2, 1.65, 1.25, .85, .5, .22, .05, 0, 0, 0, 0, 0, 0, 0],
};

const beak = { reach: 2.2, ticks: 24, lands: 11, stamina: 5 };

export const ARGENTAVIS: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:argentavis", tag: "argentavis", aliases: ["Argent_Character_BP_C"],
    mesh: "core:argentavis", skeleton: "argentavis", color: ARGENTAVIS_REGIONS[0]!.colors[0]![0], regions: ARGENTAVIS_REGIONS,
    // Standing with its wings folded it is 1.65 m to its crest, 1.5 m across them and 3.24 m from beak to tail.
    radius: .75, height: 1.65, eyeHeight: 1.38, mass: 220, drag: 125,
    footprint: { back: -1.48, front: 1.75, radius: .7, head: { ahead: 1.3, up: 1.3, radius: .35 } },
    // Chosen, as ARK gives none: the ground sprint, the swim, the turn and the depth it floats at.
    walkSpeed: ARGENTAVIS_WALK, sprintMul: 1.8, swimSpeed: 2, swimDepth: .55, swimEyeHeight: .8, turn: 110, strafe: false, jumpSpeed: 0,
    stamina: { sprint: 6, regen: 8, jump: 6 },
    fists: 25, bite: { ...beak, harvest: "carrion" },
    combat: {
      primary: { ...beak, name: "Beak", clip: "attack", socket: "beak_tip", through: 13, radius: .45, damage: 25, type: "melee" },
      // Chosen, as ARK's has no second blow on the ground: its wings thrown open, buffeting all in front back.
      secondary: { name: "Wing buffet", clip: "startled", socket: "carry_point", radius: 1.4, reach: 2.4, damage: 12, type: "melee", ticks: 30, lands: 5, through: 12, stamina: 8, knockback: 3 },
    },
    // Flying costs ARK's flyers' 0.325 a second and a sprint 6, with none back for 10 s after it lands. A grab is 40.
    // Chosen: the acceleration and the turn, a heavy soaring bird's.
    fly: { speed: ARGENTAVIS_FLY, sprintMul: FLY_SPRINT / ARGENTAVIS_FLY, tamedSprintMul: FLY_SPRINT_TAMED / ARGENTAVIS_FLY, accel: 8, turn: 80,
      stamina: { fly: .325, sprint: 6, roll: 0, grab: 40 }, wait: 10,
      soar: {
        takeOff: { ticks: 60, lifts: 22, travel: TAKE_OFF },
        alight: { ticks: 60, touch: 36, travel: ALIGHT, sink: 6 },
        // Chosen: it coasts a long way, losing 1 m/s a second and sinking 0.8 m/s, as a soaring bird does.
        glide: { slow: 1, sink: .8 }, strafe: 3.5, brake: 16, steer: 60,
        stoop: { enter: 30, exit: 12, pull: 12, top: 32, keep: 3, fold: 18, open: 42, ticks: 60 },
        // Its talons in the air: ARK's bite numbers, both feet swung forward and shut on tick 18.
        rake: { name: "Talons", clip: "attack_air", socket: "talon_l", alternateSocket: "talon_r", radius: .6, reach: 3, damage: 25, type: "melee", ticks: 40, lands: 18, through: 24, stamina: 5 },
        swoop: { damage: 120, stamina: 30, from: 12, lands: 5, through: 12 },
        slam: { speed: 18, radius: 4, damage: 80 },
        bare: ["idle_stretch", "idle_rouse"],
        // Chosen, unlike ARK's flyers: water does not throw its rider; it hovers 0.5 m over it and rises out of it.
        hovers: .5,
      } },
    // ARK's claw carry: it lifts bodies of drag weight 150 and lighter, from 5 m.
    grab: { drag: 150, reach: 5 },
    playable: true, knockable: true,
    temper: "hunts", sight: 40, leash: 60, takes: { bullet: .7 },
    zones: { head: 1.5, arms: .5 },
    slots: 300, keeps: 4, killXp: 24,
    // Knock-out taming on meat. Chosen near ARK's: the affinity, its rise a level and how fast torpor falls.
    torporDrain: .6,
    taming: { a0: 2400, a1: 120, foodBase: .001852, proneMult: 187.5, k: 3.125 },
    eats: [
      { item: "core:meat_prime", food: 50, affinity: 150 }, { item: "core:meat_prime_cooked", food: 49.945, affinity: 75 },
      { item: "core:meat", food: 50, affinity: 50 }, { item: "core:meat_cooked", food: 25, affinity: 25 },
      { item: "core:spoiled_meat", food: 50, affinity: 50 },
    ],
    food: { max: 2000, perHour: .001852 * 187.5 * 3600 / 1000 },
    size: "large",
    corpse: { health: 300, roll: 10 },
    drops: [{ item: "core:meat", min: 2, max: 4, weight: 6 }, { item: "core:hide", min: 1, max: 3, weight: 4 }, { item: "core:meat_prime", min: 1, max: 1, weight: 1 }],
    stats: { health: [365, .2, .054], stamina: [400, .1, .1], oxygen: [150, .1, .1], food: [2000, .1, .1], weight: [400, .02, .04], melee: [1, .05, .017], speed: [1, 0, .01], torpidity: [600, .06, 0] },
  },
  // ARK's Argentavis saddle at level 55: 340 hide, 170 fiber and 50 chitin.
  { type: "item", class: "saddle", id: "core:saddle_argentavis", stack: 1, weight: 15, label: "argentavis saddle", color: 3,
    saddle: { fits: "core:argentavis", armor: 25, seats: [{ id: "rider", driver: true, socket: "seat", anchor: [0, 1.5, .25], entry: [1.6, 0, .25],
      rider: TRAIL_RIDER }] } },
  ...crafting("core:saddle_argentavis", { needs: [{ item: "core:hide", count: 340 }, { item: "core:fiber", count: 170 }, { item: "core:chitin", count: 50 }], seconds: 10, xp: 60 }),
  { type: "engram", id: "core:engram-saddle_argentavis", label: "Argentavis saddle", level: 55, cost: 18, item: "core:saddle_argentavis" },
];
