import type { Def } from "../../shared/content/defs.ts";
import { defaultPalette, nearestColour } from "../../shared/pack/palette.ts";
import { region } from "../creature-traits.ts";

// The griffin, with ARK's numbers at 1x as the ARK wiki (ark.wiki.gg) gave them on 2026-12-09: the Griffin page for its
// stats, speeds, attacks and drops, and Module:TamingTable/creatures for its taming. Metres and seconds. A number with no
// source there says it was chosen. Its rig and measures are assets/source/core/creatures/griffin/ref/DESIGN.md.
//
// An admin spawns it and a tribe rides it bareback. It has no wild spawn, no saddle and no egg. It flies and fights by
// a heavy flyer's moves (shared/sim/soar.ts): planning/workstreams/griffin.md says what was chosen and why.

/**
 * Its share of the size of the kit it is built from: 0.56 puts its back 1.54 m up and its head 2.8 m. This is the one
 * place its size is written. Its art is built at it (assets/source/core/creatures/griffin/rig.py reads it), and every
 * length below that is its body's is written as the kit's and brought to it by `kit`. After changing it, build the art
 * again and fit the seats again (ref/DESIGN.md): a rider does not change size with it.
 */
export const GRIFFIN_SIZE = 0.56;
/** Metres on the griffin as built, to the millimetre, from metres on the kit. */
export const kit = (metres: number): number => Math.round(metres * GRIFFIN_SIZE * 1000) / 1000;

/** Metres a second on the ground: ARK's walk of 300 units, and its sprint of 750. */
export const GRIFFIN_WALK = 3;
export const GRIFFIN_RUN = 7.5;
/** ARK's Ta for speed: what a tame's speed stat starts above 1. Its tamed sprint is 1,023.75 units. */
const SPEED_TA = 0.365;
/** Metres a second in the air: ARK's 750 units, and its sprint of 1,500, wild and tamed. A tame's speed stat makes that 2,047.5. */
export const GRIFFIN_FLY = 7.5;
export const GRIFFIN_FLY_SPRINT = 15;
/**
 * The travel the kit's root gave its take-off and its alighting, which import.py took off the clips: metres forward and
 * up at every fourth tick, read from the kit (ref/DESIGN.md). The take-off goes 8.43 m on and 2.2 m up on the kit, and
 * the alighting comes down 2 m.
 */
const TAKE_OFF = {
  every: 4,
  forward: [0, 0.05, 0.177, 0.352, 0.565, 0.82, 1.11, 1.431, 1.845, 2.355, 2.941, 3.538, 4.129, 4.709, 5.272, 5.821, 6.357, 6.884, 7.402, 7.917, 8.43].map(kit),
  up: [0, 0, 0, 0, 0, 0, 0, 0.003, 0.086, 0.276, 0.545, 0.861, 1.175, 1.447, 1.673, 1.852, 1.988, 2.084, 2.15, 2.188, 2.2].map(kit),
};
const ALIGHT = {
  every: 4,
  forward: [0, 0.024, 0.089, 0.189, 0.319, 0.47, 0.637, 0.815, 0.995, 1.172, 1.34, 1.49, 1.617, 1.716, 1.779, 1.8, 1.8, 1.8, 1.8, 1.8, 1.8, 1.8].map(kit),
  up: [2, 2, 2, 1.966, 1.829, 1.606, 1.326, 1.017, 0.707, 0.424, 0.192, 0.043, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0].map(kit),
};
/** Its plumage's brown, the mean of its base colour picture. */
const color = nearestColour(defaultPalette(), 154, 102, 69);

// Its six dye regions, in the order its masks are painted (assets/source/core/creatures/griffin/tex/paint.py). Each
// first colour is a palette colour near the kit's own there, in hue first and no brighter. Under these the baked base
// gives the kit's colours back, the flat levels are drawn in them, and the base they leave is near grey, which packs
// small.
export const GRIFFIN_REGIONS = [
  region("Pale plumage", 0xd9a680, 0xd8cfc4, 0xb89a78),
  region("Rust plumage", 0x74482a, 0x5e4534, 0xa5652f),
  region("Flight feathers", 0x684226, 0x4a3328, 0x8a5a33),
  region("Hide", 0xb07854, 0xa97f55, 0xd2b08a),
  region("Beak and talons", 0x9e5d1c, 0xc2a25a, 0x9c6a3a),
  region("Tail tuft", 0x934f27, 0x5f4030, 0xa9692e),
];

export const GRIFFIN: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:griffin", tag: "griffin", aliases: ["Griffin_Character_BP_C"],
    mesh: "core:griffin", skeleton: "griffin", color, regions: GRIFFIN_REGIONS,
    // Standing, the kit's head is 4.95 m up at its top, its crest 5.29 m and its eye 4.31 m. Its body is 2.13 m across at
    // the ruff and its folded wings 3.38 m. At 0.56 those are 2.77 m, 2.96 m, 2.41 m, 1.19 m and 1.89 m.
    radius: kit(1.19), height: kit(4.875), eyeHeight: kit(4.31), drag: 200,
    // Chosen, as ARK's page gives none: a lion's build at the height of its back, 1.54 m, which is a horse's.
    mass: 400,
    // From its rump to its fore talons, the tail left to the pose.
    footprint: { back: kit(-2.56), front: kit(1.81), radius: kit(1.19), head: { ahead: kit(2), up: kit(4.31), radius: kit(0.625) } },
    // Swimming is ARK's 300 units. Chosen, as ARK publishes none: its turning rate, and the depth it swims at, which puts
    // the water along its back.
    walkSpeed: GRIFFIN_WALK, sprintMul: GRIFFIN_RUN / GRIFFIN_WALK, swimSpeed: 3, swimDepth: kit(2.875), swimEyeHeight: kit(4.125), turn: 120, strafe: false, jumpSpeed: 0,
    // Sprinting on the ground costs 6 a second.
    stamina: { sprint: 6, regen: 8, jump: 6 },
    // Its peck: 27, every 0.75 s, for 5 stamina. The bite is the kit's middle beak strike over 23 ticks, the beak farthest
    // out on tick 11: the kit's tip is then 2.57 m ahead of the middle of its body and 1.78 m below the eye, 3.125 m from
    // it. A mind reads its reach from here. Its blows are its combat's.
    fists: 27, bite: { harvest: "carrion", reach: kit(3.125), ticks: 23, lands: 11, stamina: 5 },
    combat: {
      // The beak, ARK's peck, by the look: level it is the bite's clip, above 8 degrees the high one and below 22 down
      // the low one. Those two are the kit's at 2.4 times their speed, as the bite's is, so all three land on tick 11.
      // At 0.56 the three strike 2.27 m, 1.42 m and 0.59 m up, and 1.14 m, 1.44 m and 1.32 m ahead. The high one passes
      // over a survivor and meets a parasaur's head or a trike's frill, the level one a survivor's chest, the low one
      // its shins.
      primary: { name: "Beak", clip: "attack", heights: { high: "beak_high", low: "beak_low", above: 8, below: -22, rate: 2.4 },
        socket: "beak_tip", radius: kit(0.5625), reach: kit(5.375), damage: 27, type: "melee", ticks: 23, lands: 11, through: 13, stamina: 5 },
      // Chosen, ARK has one claw swipe with its peck's numbers: a fore foot swept out and across, left and right in turn,
      // 1.375 m up and 2.5 m ahead on the kit. The kit's clip at 1.375 times its speed is 40 ticks, the foot across from 15
      // to 23.
      secondary: { name: "Talons", clip: "talon_l", alternateClip: "talon_r", socket: "fore_sole_l", alternateSocket: "fore_sole_r", rate: 1.375,
        radius: kit(0.75), reach: kit(3.75), damage: 42, type: "melee", ticks: 40, lands: 15, through: 23, stamina: 8, knockback: 2 },
      // Chosen, ARK has none: a leap of 6 m, in the air from tick 15 to 51, both fore feet coming down on what is there.
      // It rises as the kit's hop did, 0.825 m on the kit. A big animal stops the leap short of it, so each foot's blow
      // is wide, 1.5 m round on the kit. 25 stamina, and 5 s before the next.
      pounce: { ticks: 69, leaves: 15, touch: 51, forward: 6, up: kit(0.825), stamina: 25, cooldown: 150,
        attack: { name: "Pounce", clip: "pounce", socket: "fore_sole_l", alternateSocket: "fore_sole_r", radius: kit(1.5), reach: kit(4.375), damage: 60, type: "melee", ticks: 69, lands: 49, through: 54, stamina: 0, knockback: 4 } },
    },
    // Flying costs 0.325 a second, and none comes back for 10 s after it lands (ARK's flyers, ASE 256.0). ARK's page gives
    // the walking row 6 and the flying row 0.325: the sprint in the air is read as 6, as the Pteranodon's was. A grab is
    // 60. It has no barrel roll. Chosen, as ARK publishes none: the acceleration and the turn, slow for its size.
    fly: { speed: GRIFFIN_FLY, sprintMul: GRIFFIN_FLY_SPRINT / GRIFFIN_FLY, accel: 8, turn: 75, stamina: { fly: 0.325, sprint: 6, roll: 0, grab: 60 }, wait: 10,
      soar: {
        takeOff: { ticks: 80, lifts: 29, travel: TAKE_OFF },
        alight: { ticks: 83, touch: 46, travel: ALIGHT, sink: 6 },
        // Chosen: coasting it loses 1.5 m/s a second and sinks 1.2 m/s, slides sideways at 4 m/s, brakes at 20 m/s a
        // second, and its path turns 55 degrees a second, slower than it faces, so it banks wide.
        glide: { slow: 1.5, sink: 1.2 }, strafe: 4, brake: 20, steer: 55,
        // ARK's dive: "fly in a certain height and sprint down", which gains speed that "keeps for some seconds". Chosen,
        // as ARK gives no numbers: it begins 30 degrees below level and ends 12 below, gains 14 m/s a second straight
        // down, to 36 m/s at most, and past its sprint then loses 3 m/s a second.
        stoop: { enter: 30, exit: 12, pull: 14, top: 36, keep: 3, fold: 24, open: 48, ticks: 72 },
        // In the air both fore feet come forward under it, from tick 18 to 31 of the kit's rake, 1.6 m ahead on the kit:
        // ARK's claw swipe, 27 for 5 stamina. From a stoop it is ARK's diving claw swipe: 188 at the top speed, for 30
        // stamina.
        rake: { name: "Rake", clip: "attack_air", socket: "fore_sole_l", alternateSocket: "fore_sole_r", radius: kit(0.875), reach: kit(3.75), damage: 27, type: "melee", ticks: 50, lands: 18, through: 31, stamina: 5 },
        swoop: { damage: 188, stamina: 30, from: 12, lands: 5, through: 18 },
        // ARK's dive bomb, 115 "around the impact point". Chosen: from 18 m/s, and as far out as a spread wing's tip, 5 m
        // on the kit.
        slam: { speed: 18, radius: kit(5), damage: 115 },
        // Preening brings the beak to the wing beside a rider's leg, and the scent tips its riders forward.
        bare: ["idle_preen_l", "idle_preen_r", "idle_scent"],
      } },
    playable: true,
    // Ridden with no saddle, by seats of its own (planning/workstreams/bareback.md): the rider in the neck's ruff ahead of
    // the wings, hands in the ruff and legs down the shoulders, and one passenger behind, on the loin between the folded
    // wings. Each anchor is its socket on the standing animal; a rider gets on and off at the entry. A rider is the same
    // size whatever the griffin's, so these are fitted at 0.56 and not the kit's: after a change of size, fit them again
    // (assets/source/core/creatures/griffin/ref/rider.json).
    seats: [
      { id: "rider", driver: true, socket: "seat", anchor: [0, 2.03, 0.08], entry: [1.55, 0, 0.08], rider: { headRoom: .90, hands: ["grip_l", "grip_r"], feet: ["rest_l", "rest_r"], knees: ["knee_l", "knee_r"] } },
      { id: "passenger", socket: "seat_2", lap: [.18, .15, .20], anchor: [0, 1.455, -0.62], entry: [-1.55, 0, -0.62] },
    ],
    // Aggressive. Chosen: how far it sees.
    temper: "hunts", sight: 30, takes: { bullet: 0.7 },
    // Its head takes half again. Chosen: its wings take half.
    zones: { head: 1.5, arms: 0.5 },
    slots: 300, keeps: 4, killXp: 12,
    // Knock-out taming: 2,200 affinity and 100 a level, torpor falling 2.133 a second.
    torporDrain: 2.133333,
    taming: { a0: 2200, a1: 100, foodBase: 0.002066, proneMult: 150, k: 3.125 },
    // Of ARK's foods for it, best first, those that exist: its kibble and mutton wait for their items.
    eats: [
      { item: "core:meat_prime", food: 50, affinity: 150 }, { item: "core:meat_prime_cooked", food: 49.945, affinity: 75 },
      { item: "core:meat", food: 50, affinity: 50 }, { item: "core:meat_cooked", food: 25, affinity: 25 },
    ],
    food: { max: 1600, perHour: 0.002066 * 140 },
    feces: "core:feces_small", size: "large",
    // ARK lists hide, raw meat and raw prime meat. Chosen: how much, and how long the body lasts.
    corpse: { health: 350, roll: 10 },
    drops: [{ item: "core:meat", min: 1, max: 3, weight: 6, favoured: "stone" }, { item: "core:hide", min: 1, max: 2, weight: 4, favoured: "wood" }, { item: "core:meat_prime", min: 1, max: 1, weight: 1, favoured: "stone" }],
    // Tamed gains are the raw gain times ARK's default (index.ts): health 21.6% x 0.2, melee 10% x 0.17. It has no speed levels.
    stats: { health: [950, 0.15, 0.0432], stamina: [225, 0.05, 0.06], oxygen: [150, 0.1, 0.1], food: [1600, 0.1, 0.1], weight: [280, 0.02, 0.04], melee: [1, 0.05, 0.017], speed: [1, 0, 0], torpidity: [1500, 0.06, 0] },
    // ARK's taming bonuses (Ta, Tm). ARK takes 450 from a tame's health and half from its melee: a bonus cannot be less
    // than nothing here, so those two are left out.
    tameBonus: { food: [0, 0.15], melee: [0, 0.4], speed: [SPEED_TA, 0], torpidity: [0.5, 0] },
  },
];
