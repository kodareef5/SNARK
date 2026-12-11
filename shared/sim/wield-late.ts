// Sword play's acts (planning/workstreams/greatsword.md): the string of cuts with its timed chain, the wound-up sweep,
// the toss, the guard and the recoveries; and the flight of a sweep's crescent. Kept out of the script a page waits for before its first frame: a client
// fetches this file with its sword code, and the server, tests and tools import it up front. Loading it hands the step
// to stepCreature (shared/sim/wield.ts WIELD), which the server and the rider's client then run on the same input.

import type { CreatureGroundActions, WieldMoves } from "../content/defs.ts";
import { TICK_RATE } from "../coords.ts";
import { TAU, detCos, detSin } from "../math/scalar.ts";
import type { CollisionWorld } from "../world/collide.ts";
import { HIT_NONE, castWorld, rayHit } from "../world/ray.ts";
import { BTN_CROUCH, BTN_PRIMARY, BTN_RELOAD, BTN_SECONDARY, STAMINA_UNITS, type Body } from "./character.ts";
import { begin, spend } from "./creature-actions.ts";
import { ACT_COOL, ACT_DRAW, ACT_EQUIP, ACT_HOLD, ACT_NONE, ACT_RELOAD, ACT_SWING } from "./weapon.ts";
import { CUT_JOINED, GIVE_GUARD, GIVE_TOSS, GIVE_WIND, GUARD_PARRIED, HEIGHT_HIGH, HEIGHT_LOW, HEIGHT_MIDDLE, LOWER_GUARD, POWER_FULL, POWER_GIVES, POWER_HEIGHT_SHIFT, POWER_PERFECT, POWER_QUEUED, POWER_SPOILED, POWER_STEP, QUICK_TICKS, RECOVER_LOWER, WIELD, WIELD_BRACED, WIELD_FREE, WIELD_ROOTED } from "./wield.ts";

/** How an act ends: where it began, or with the blade out the other side. */
const ENDED = 1;
const CROSSED = 2;

/**
 * One tick of the acts of a wielder with moves: a WieldStep. It reads only the body, the tick's input and content.
 * A press is timed against the cut's own ticks, which count the rider's inputs, so lag does not move a window.
 *
 * - ACT_NONE: at rest on creatureSide. Crouch guards, reload tosses, a press of secondary winds up, primary held cuts.
 * - ACT_SWING: cut `step` of the string. A press in its window starts the next cut on its join tick. A press before the
 *   window, or after it, or primary held, starts the next cut only as this one's clip ends. The last cut chains nothing.
 *   From its window on, the guard key, a press of reload or a press of secondary is kept, and the cut gives way to that
 *   move on its join tick, when the sword is in the jaws again: at once if the join is past.
 * - ACT_DRAW: the wind-up, and the hold once wound, at the height the look gives. Letting go sweeps. Primary lowers
 *   the blade. Crouch guards.
 * - ACT_RELOAD: the sweep, at the height, wind and glint kept when it was let go.
 * - ACT_EQUIP: the toss. ACT_HOLD: the guard. ACT_COOL: a recovery, which the step in creaturePower names.
 *
 * The side is the side an act began on. It changes as a cut, a sweep or a toss ends, and as a chain joins. With no
 * sweep, the wield's own second attack begins and ends on the left.
 */
export function stepWieldAct(b: Body, pitch: number, buttons: number, pressed: number, c: CreatureGroundActions, paid: boolean): number {
  const m = c.wield!, sweep = m.sweep, guard = m.guard, toss = m.toss, second = c.secondary;
  const act = b.act, t = act === ACT_NONE ? 0 : ++b.actTicks;
  const step = b.creaturePower & POWER_STEP, cut = m.string[step - 1];
  const crouch = guard !== undefined && (buttons & BTN_CROUCH) !== 0;
  let p = b.creaturePower, end = 0;
  // Whether a move may start this tick: from rest, or as a cut or a wind-up gives way to one.
  let rest = act === ACT_NONE;
  // The move a cut gives way to this tick (GIVE_), and the cut itself where that is on its join tick.
  let gives = 0, joined = 0;
  if (act === ACT_SWING && cut) {
    const next = m.string[step], press = next && cut.timing.press, over = t >= cut.ticks, join = cut.timing.join ?? 0;
    // From its window on a cut is asked to give way. What was asked is kept, and the string is dropped.
    const asked = !press || t < press[0] ? 0 : crouch ? GIVE_GUARD : toss && pressed & BTN_RELOAD ? GIVE_TOSS : pressed & BTN_SECONDARY && b.creatureCooldown === 0 ? GIVE_WIND : 0;
    const kept = p & POWER_GIVES, yields = asked > kept ? asked : kept;
    p = (p & ~POWER_GIVES) | yields;
    const timed = !yields && press !== undefined && t === join && (p & (POWER_QUEUED | POWER_SPOILED)) === POWER_QUEUED;
    if (next && !yields && (timed || (over && (p & POWER_QUEUED || buttons & BTN_PRIMARY))) && spend(b, next.stamina, paid)) {
      // The next cut starts from the side this one carried the blade to. It is perfect if every chain so far was timed.
      b.creatureSide ^= 1;
      begin(b, ACT_SWING);
      p = (step + 1) | (timed ? CUT_JOINED << POWER_HEIGHT_SHIFT : 0) | (timed && (step === 1 || p & POWER_PERFECT) ? POWER_PERFECT : 0);
    } else if (over || (yields && t >= join)) {
      // It gives way no sooner than its join tick: until then the sword is in the air, on neither side.
      end = CROSSED;
      rest = yields !== 0;
      gives = yields;
      if (yields && t === join) joined = step;
    } else if (!yields && next && pressed & BTN_PRIMARY) p |= !press || t > press[1] ? POWER_QUEUED | POWER_SPOILED : t < press[0] ? POWER_SPOILED : POWER_QUEUED;
  } else if (act === ACT_DRAW && sweep) {
    // The height follows the look through the wind-up, so the body leans to it before the cut.
    const height = pitch * 360 > sweep.look.high * 65536 ? HEIGHT_HIGH : pitch * 360 < sweep.look.low * 65536 ? HEIGHT_LOW : HEIGHT_MIDDLE;
    // A lowering keeps the height, and says whether the blade had come round to the wound pose, for its pose.
    const lowered = (height << POWER_HEIGHT_SHIFT) | (t * 2 > sweep.min ? POWER_PERFECT : 0);
    p = (p & POWER_STEP) | (height << POWER_HEIGHT_SHIFT);
    if (crouch) {
      end = ENDED;
      rest = true;
    } else if (pressed & BTN_PRIMARY) {
      begin(b, ACT_COOL);
      p = RECOVER_LOWER | lowered;
    } else if (t >= sweep.min && (!(buttons & BTN_SECONDARY) || t >= sweep.most)) {
      // Let go, or held to the most. Stamina is paid now, and the height, the wind and the glint are kept for the cut.
      const full = sweep.wind.timing.frames, loop = sweep.wound.timing, since = t - full - loop.glints![0]!;
      const glint = t < sweep.most && since >= 0 && (loop.glintEvery ? since % loop.glintEvery : since) < sweep.glint;
      if (second && spend(b, second.stamina, paid)) {
        begin(b, ACT_RELOAD);
        b.creatureCooldown = second.cooldown ?? 0;
        // Let go before the wound pose, its step says on which tick of the wind-up, for its pose.
        p = (height << POWER_HEIGHT_SHIFT) | (t >= full ? POWER_FULL : 1 + Math.min(2, Math.floor((t - sweep.min) / QUICK_TICKS))) | (glint ? POWER_PERFECT : 0);
      } else {
        begin(b, ACT_COOL);
        p = RECOVER_LOWER | lowered;
      }
    }
  } else if (act === ACT_RELOAD && second) {
    if (t >= second.ticks) end = sweep ? CROSSED : ENDED;
  } else if (act === ACT_EQUIP && toss) {
    if (t >= toss.timing.frames) end = CROSSED;
  } else if (act === ACT_HOLD && guard) {
    // A guard that parried stays up through its parry's clip.
    const least = ((p >> POWER_HEIGHT_SHIFT) & 3) === GUARD_PARRIED && guard.parry ? guard.parry.timing.frames : guard.min;
    if ((t >= least && !crouch) || t >= guard.most || !spend(b, guard.staminaPerSecond / TICK_RATE, paid)) {
      b.creaturePrimaryCooldown = guard.parry?.cooldown ?? 0;
      begin(b, ACT_COOL);
      p = RECOVER_LOWER | (LOWER_GUARD << POWER_HEIGHT_SHIFT);
    }
  } else if (act === ACT_COOL) {
    if (t >= m.recover[step]!.ticks) end = ENDED;
  } else if (act !== ACT_NONE) {
    // Any other act is a bite its client began before it knew of the wield: it ends.
    end = ENDED;
  }
  if (end) {
    if (end === CROSSED) b.creatureSide ^= 1;
    begin(b, ACT_NONE);
    p = 0;
  }
  // The move a cut was asked for comes due as the cut gives way: as its key held, or pressed, on this tick.
  const guards = guard !== undefined && (crouch || gives === GIVE_GUARD);
  if (gives === GIVE_TOSS || gives === GIVE_WIND) pressed |= gives === GIVE_TOSS ? BTN_RELOAD : BTN_SECONDARY;
  if (rest) {
    // A guard goes up only with stamina for a second of it, so one that ran dry stays down a while.
    if (guards && (!paid || b.stamina >= guard.staminaPerSecond * STAMINA_UNITS)) begin(b, ACT_HOLD);
    else if (toss && pressed & BTN_RELOAD && spend(b, toss.stamina, paid)) begin(b, ACT_EQUIP);
    else if (pressed & BTN_SECONDARY && b.creatureCooldown === 0) {
      // With no sweep, secondary is the wield's own second attack, as before there were moves.
      if (sweep) begin(b, ACT_DRAW);
      else if (second && spend(b, second.stamina, paid)) {
        begin(b, ACT_RELOAD);
        b.creatureCooldown = second.cooldown ?? 0;
        // Its one clip is the left's: the blade is out the left from its first tick, so it ends where its clip does.
        b.creatureSide = 0;
      }
    } else if (act === ACT_NONE && buttons & BTN_PRIMARY && spend(b, m.string[0]!.stamina, paid)) {
      // Only a tick that began at rest: a cut that gave way to a move does not start the string again.
      begin(b, ACT_SWING);
      p = 1;
    }
  }
  // A guard, a toss or a wind-up that began on a cut's join tick says which cut, so its pose comes in from that cut's.
  if (joined && (b.act === ACT_HOLD || b.act === ACT_EQUIP || b.act === ACT_DRAW)) p = joined;
  b.creaturePower = p;
  // A cut turns to the look until its blow, so a string follows a target. A sweep and the hard recoveries hold it still.
  if (b.act === ACT_SWING) return b.actTicks < m.string[(p & POWER_STEP) - 1]!.lands ? WIELD_ROOTED : WIELD_BRACED;
  if (b.act === ACT_RELOAD) return sweep || second?.braced ? WIELD_BRACED : WIELD_FREE;
  if (b.act === ACT_COOL) return p & POWER_STEP ? WIELD_BRACED : WIELD_ROOTED;
  return b.act === ACT_NONE ? WIELD_FREE : WIELD_ROOTED;
}

WIELD.step = stepWieldAct;

/** The arc of energy a perfect sweep throws, as content writes it. */
export type Crescent = NonNullable<NonNullable<WieldMoves["sweep"]>["crescent"]>;

/** The points a crescent is flown as, across its width: no further apart than its radius, the outer two a radius in from its ends. */
export function crescentPoints(c: Crescent): number {
  return Math.max(2, Math.ceil((c.width - 2 * c.radius) / c.radius) + 1);
}

/** Metres to the left of its middle that point `k` of a crescent's `n` flies. */
export function crescentAcross(c: Crescent, k: number, n: number): number {
  return (c.width / 2 - c.radius) * (1 - (2 * k) / (n - 1));
}

/**
 * A crescent's line as a blade that fells (shared/world/fell.ts fellSweep): its left end and its right, `from` metres
 * flown into `a0` and `b0`, and `to` metres flown into `a1` and `b1`. It left (x, y, z) along the level unit way (dx, dz).
 */
export function crescentLine(c: Crescent, x: number, y: number, z: number, dx: number, dz: number, from: number, to: number, a0: Float64Array, b0: Float64Array, a1: Float64Array, b1: Float64Array): void {
  // The left of a body that faces (dx, dz) is (dz, -dx).
  const half = crescentAcross(c, 0, crescentPoints(c)), lx = x + dz * half, lz = z - dx * half, rx = x - dz * half, rz = z + dx * half;
  a0[0] = lx + dx * from; a0[1] = y; a0[2] = lz + dz * from;
  b0[0] = rx + dx * from; b0[1] = y; b0[2] = rz + dz * from;
  a1[0] = lx + dx * to; a1[1] = y; a1[2] = lz + dz * to;
  b1[0] = rx + dx * to; b1[1] = y; b1[2] = rz + dz * to;
}

/** What cut the reach crescentReach last found short: a HIT_ of shared/world/ray.ts, and the piece or node. */
export const crescentEnd = { kind: HIT_NONE, ref: 0 };

/**
 * Metres a crescent flies from (x, y, z), level, along `yaw` (65536 to a turn): its reach, or as far as the nearest
 * ground, rock, tree or built piece that stands in the way of one of its points. It is found once, as the crescent
 * leaves, so a server and a client with the same world fly the same crescent. One that fells flies through trees:
 * `wood` marks their forms (shared/world/fell.ts woodForms), and both must give it.
 */
export function crescentReach(w: CollisionWorld, c: Crescent, x: number, y: number, z: number, yaw: number, wood?: Uint8Array): number {
  const turn = (yaw / 65536) * TAU, dx = detSin(turn), dz = detCos(turn), n = crescentPoints(c);
  const over = c.fells ? wood : undefined;
  let reach = c.reach;
  crescentEnd.kind = HIT_NONE;
  for (let k = 0; k < n; k++) {
    // The left of a body that faces (dx, dz) is (dz, -dx).
    const across = crescentAcross(c, k, n);
    const kind = castWorld(w, x + dz * across, y, z - dx * across, dx, 0, dz, reach, true, -1, undefined, over);
    if (kind === HIT_NONE || rayHit.t >= reach) continue;
    reach = rayHit.t;
    crescentEnd.kind = kind;
    crescentEnd.ref = rayHit.ref;
  }
  return reach;
}

/** Metres a crescent of reach `reach` has flown `ticks` after it left. It is over once that is its reach. */
export function crescentFlown(c: Crescent, reach: number, ticks: number): number {
  return Math.min(reach, (Math.max(0, ticks) * c.speed) / TICK_RATE);
}
