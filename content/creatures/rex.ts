import type { Def, WieldCutDef, WieldMoveDef, WieldMovesDef } from "../../shared/content/defs.ts";
import { crafting } from "../craft.ts";
import { eggs, region } from "../creature-traits.ts";
import { CRESCENT_TICK, GLINT_TICKS, REX_SWEEP, REX_SWORD, type RexSwordClip } from "./rex-sword.ts";

// Each region's first colour is the palette's nearest brown to the model's own, measured by
// assets/source/core/creatures/rex/ref/paint.py, so a wild Rex looks as the model was painted. Where the nearest is olive
// (the face and limbs) the brown beside it comes first and the olive second.
const regions = [
  region("Flanks", 0x54412e, 0x4f4e32, 0x5e3c28),
  region("Throat and belly", 0x9a7f5b, 0x7f7970, 0x8b9166),
  region("Dorsal bars", 0x3a261c, 0x2e2420, 0x442c20),
  region("Face and nasal ridges", 0x655038, 0x5e5e3e, 0x75524c),
  region("Limbs and tail bands", 0x54412e, 0x4f4e32, 0x624440),
  region("Claws and brow scutes", 0x3a261c, 0x442c20, 0x312d2a),
];
const color = regions[0]!.colors[0][0];

// The Tek saddle keeps the original tread positions.
export const REX_RIDER_SEATS = [{
  id: "rider", driver: true, socket: "seat", anchor: [0, 5.025, 1.0], entry: [2.6, 0, 1.0],
  rider: { hands: ["grip_l", "grip_r"], feet: ["rest_l", "rest_r"], knees: ["knee_l", "knee_r"],
    soles: { sockets: ["sole_l", "sole_r"], half: [.15, .13] }, grips: { radius: .027, span: [-.12, .13], forearmAlignment: 75 } },
}] as const;

/** A sword move's clip for each side, and its timing. */
const move = (name: RexSwordClip): WieldMoveDef => ({ clip: `${name}_l`, alternateClip: `${name}_r`, timing: REX_SWORD[name] });
/** A cut of the sword. Every one fells the trees in its way. */
const cut = (name: string, clip: RexSwordClip, damage: number, stamina: number, knockback: number, more: Partial<WieldCutDef> = {}): WieldCutDef =>
  ({ ...move(clip), name, radius: 1, reach: 14, damage, type: "melee", stamina, knockback, fells: true, ...more });

/**
 * The Rex's sword play (planning/workstreams/greatsword.md). Primary is three cuts, each carrying the blade to its
 * other side: a press timed after a cut lands starts the next early. Secondary held winds up a sweep all round at the
 * height the look picks, and one let go on a glint throws a crescent. Reload tosses the blade across. Crouch guards.
 * Game values to tune in play.
 */
export const REX_MOVES: WieldMovesDef = {
  rest: move("sword_idle"),
  string: [
    cut("Slice", "sword_slice_1", 110, 15, 3),
    cut("Back cut", "sword_slice_2", 120, 15, 3),
    cut("Finisher", "sword_finish", 220, 30, 9, { radius: 1.2, stagger: true, lift: 6, perfect: 1.25 }),
  ],
  sweep: {
    wind: move("sword_wind"), wound: move("sword_wound"), min: 12, glint: GLINT_TICKS, most: 150,
    cut: cut("Sweep", "sword_sweep", 150, 60, 10, { cooldown: 150 }),
    look: { high: 4, low: -14 }, lean: { high: REX_SWEEP.high.lean, low: REX_SWEEP.low.lean }, quick: 0.7, perfect: 1.25,
    crescent: { at: CRESCENT_TICK, width: 6, radius: 0.8, speed: 30, reach: 15, damage: 60, type: "energy", knockback: 4, fells: true },
  },
  toss: { ...move("sword_toss"), stamina: 5 },
  guard: { ...move("sword_guard"), min: 6, most: 200, staminaPerSecond: 8, staminaPerDamage: 0.25, arc: 70, through: 0.2, parry: { ...move("sword_parry"), ticks: 8, cooldown: 45 } },
  // By RECOVER_ (shared/sim/wield.ts): the blade lowered, a clash's recoil, a reel from a heavy blow, thrown by a parry.
  recover: [
    { ticks: 10 },
    { ticks: REX_SWORD.sword_recoil.frames, clip: "sword_recoil_l", alternateClip: "sword_recoil_r" },
    { ticks: REX_SWORD.sword_stagger.frames, clip: "sword_stagger_l", alternateClip: "sword_stagger_r" },
    { ticks: 50, clip: "sword_stagger_l", alternateClip: "sword_stagger_r" },
  ],
};

export const REX: readonly Def[] = [
  {
    type: "species", class: "creature", id: "core:rex", tag: "rex", aliases: ["Rex_Character_BP_C"],
    mesh: "core:rex", skeleton: "rex", color, regions,
    // It stands 5.76 m to the top of its head. The bite reaches its snout, 6.0 m ahead of its hips.
    radius: 1.7, height: 5.6, eyeHeight: 4.9, mass: 8300, drag: 550,
    footprint: { back: -2.4, front: 3.0, radius: 1.45, head: { ahead: 5.4, up: 4.5, radius: 0.8 } },
    walkSpeed: 2.8, sprintMul: 3, swimSpeed: 3, turn: 49, strafe: false, jumpSpeed: 0,
    fists: 62, bite: { harvest: "carrion", reach: 6.2, ticks: 23, lands: 10, stamina: 12 },
    roar: { range: 12, maxDrag: 200, cooldown: 8, immunity: 12, interrupt: 1 },
    // It lifts the greatsword crosswise in its jaws, the blade out to the jaw's left and the edge along the jaw, and
    // fights with it by `moves`, which stand in for a wield's two plain attacks.
    wields: [{
      item: "core:greatsword", socket: "grip", along: [1, 0, 0], spine: [0, 0.26, -0.966], hold: { clip: "sword_hold", bones: ["jaw"] },
      moves: REX_MOVES,
      ai: { primary: { bearing: 0, distance: 8, arc: 20 }, rear: { minDistance: 2, maxDistance: 10, arc: 90 } },
    }],
    playable: true,
    temper: "hunts", sight: 32, leash: 75, takes: { bullet: .7 },
    slots: 200, keeps: 4, torporDrain: .725, killXp: 120,
    taming: { a0: 3450, a1: 150, foodBase: .002314, proneMult: 180.0634, k: 1.25 },
    eats: [
      { item: "core:meat_prime", food: 50, affinity: 150 }, { item: "core:meat_prime_cooked", food: 50, affinity: 75 },
      { item: "core:meat", food: 50, affinity: 50 }, { item: "core:meat_cooked", food: 25, affinity: 25 },
    ],
    food: { max: 3000, perHour: .002314 * 140 }, breeds: { egg: "core:egg_rex", incubate: 17998.5601, mature: 333333.333, scale: .2 },
    feces: "core:feces_large", corpse: { health: 750, roll: 10 },
    size: "apex",
    drops: [{ item: "core:meat", min: 1, max: 3, weight: 6, favoured: "stone" }, { item: "core:hide", min: 1, max: 2, weight: 4, favoured: "wood" }, { item: "core:meat_prime", min: 1, max: 1, weight: 1, favoured: "stone" }],
    stats: { health: [1100, .2, .054], stamina: [420, .1, .1], oxygen: [150, .1, .1], food: [3000, .1, .1], weight: [500, .02, .04], melee: [1, .05, .017], speed: [1, 0, .01], torpidity: [1550, .06, 0] },
    // ARK's taming bonuses (Ta, Tm).
    tameBonus: { health: [.5, 0], melee: [.5, .4], torpidity: [.5, 0] },
  },
  ...eggs("rex", "xl", color, .18, .48, 15, 80),
  { type: "item", class: "saddle", id: "core:saddle_rex", label: "Rex saddle", color: 3, stack: 1, weight: 20,
    saddle: { fits: "core:rex", armor: 25, seats: [{
      ...REX_RIDER_SEATS[0],
      rider: { ...REX_RIDER_SEATS[0].rider, feet: ["trail_rest_l", "trail_rest_r"], knees: ["trail_knee_l", "trail_knee_r"],
        soles: { sockets: ["trail_sole_l", "trail_sole_r"], half: [.115, .115] } },
    }] } },
  ...crafting("core:saddle_rex", { needs: [{ item: "core:hide", count: 380 }, { item: "core:fiber", count: 200 }, { item: "core:ingot", count: 50 }], seconds: 12, xp: 86, at: "core:smithy" }),
  { type: "engram", id: "core:engram-saddle_rex", label: "Rex saddle", level: 74, cost: 40, item: "core:saddle_rex" },
];
