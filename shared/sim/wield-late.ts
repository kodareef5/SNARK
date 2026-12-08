// Sword play's acts (planning/workstreams/greatsword.md): the string of cuts with its timed chain, the wound-up sweep,
// the toss, the guard and the recoveries. Kept out of the script a page waits for before its first frame: a client
// fetches this file with its sword code, and the server, tests and tools import it up front. Loading it hands the step
// to stepCreature (shared/sim/wield.ts WIELD), which the server and the rider's client then run on the same input.

import type { CreatureGroundActions } from "../content/defs.ts";
import { TICK_RATE } from "../coords.ts";
import { BTN_CROUCH, BTN_PRIMARY, BTN_RELOAD, BTN_SECONDARY, STAMINA_UNITS, type Body } from "./character.ts";
import { begin, spend } from "./creature-actions.ts";
import { ACT_COOL, ACT_DRAW, ACT_EQUIP, ACT_HOLD, ACT_NONE, ACT_RELOAD, ACT_SWING } from "./weapon.ts";
import { CUT_JOINED, HEIGHT_HIGH, HEIGHT_LOW, HEIGHT_MIDDLE, LOWER_GUARD, POWER_FULL, POWER_HEIGHT_SHIFT, POWER_PERFECT, POWER_QUEUED, POWER_SPOILED, POWER_STEP, RECOVER_LOWER, WIELD, WIELD_BRACED, WIELD_FREE, WIELD_ROOTED } from "./wield.ts";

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
  const guards = guard !== undefined && (buttons & BTN_CROUCH) !== 0;
  let p = b.creaturePower, end = 0;
  // Whether a move may start this tick: from rest, or as a cut or a wind-up gives way to one.
  let rest = act === ACT_NONE;
  if (act === ACT_SWING && cut) {
    const next = m.string[step], press = next && cut.timing.press, over = t >= cut.ticks;
    const timed = press !== undefined && t === cut.timing.join && (p & (POWER_QUEUED | POWER_SPOILED)) === POWER_QUEUED;
    if (next && (timed || (over && (p & POWER_QUEUED || buttons & BTN_PRIMARY))) && spend(b, next.stamina, paid)) {
      // The next cut starts from the side this one carried the blade to. It is perfect if every chain so far was timed.
      b.creatureSide ^= 1;
      begin(b, ACT_SWING);
      p = (step + 1) | (timed ? CUT_JOINED << POWER_HEIGHT_SHIFT : 0) | (timed && (step === 1 || p & POWER_PERFECT) ? POWER_PERFECT : 0);
    } else if (over) end = CROSSED;
    // From its window on a cut gives way to a guard, a toss or a wind-up, and the string is dropped.
    else if (press && t >= press[0] && (guards || (toss && pressed & BTN_RELOAD) || (pressed & BTN_SECONDARY && b.creatureCooldown === 0))) {
      end = CROSSED;
      rest = true;
    } else if (next && pressed & BTN_PRIMARY) p |= !press || t > press[1] ? POWER_QUEUED | POWER_SPOILED : t < press[0] ? POWER_SPOILED : POWER_QUEUED;
  } else if (act === ACT_DRAW && sweep) {
    // The height follows the look through the wind-up, so the body leans to it before the cut.
    const height = pitch * 360 > sweep.look.high * 65536 ? HEIGHT_HIGH : pitch * 360 < sweep.look.low * 65536 ? HEIGHT_LOW : HEIGHT_MIDDLE;
    p = height << POWER_HEIGHT_SHIFT;
    if (guards) {
      end = ENDED;
      rest = true;
    } else if (pressed & BTN_PRIMARY) {
      begin(b, ACT_COOL);
      p = RECOVER_LOWER;
    } else if (t >= sweep.min && (!(buttons & BTN_SECONDARY) || t >= sweep.most)) {
      // Let go, or held to the most. Stamina is paid now, and the height, the wind and the glint are kept for the cut.
      const full = sweep.wind.timing.frames, loop = sweep.wound.timing, since = t - full - loop.glints![0]!;
      const glint = t < sweep.most && since >= 0 && (loop.glintEvery ? since % loop.glintEvery : since) < sweep.glint;
      if (second && spend(b, second.stamina, paid)) {
        begin(b, ACT_RELOAD);
        b.creatureCooldown = second.cooldown ?? 0;
        p = (height << POWER_HEIGHT_SHIFT) | (t >= full ? POWER_FULL : 0) | (glint ? POWER_PERFECT : 0);
      } else {
        begin(b, ACT_COOL);
        p = RECOVER_LOWER;
      }
    }
  } else if (act === ACT_RELOAD && second) {
    if (t >= second.ticks) end = sweep ? CROSSED : ENDED;
  } else if (act === ACT_EQUIP && toss) {
    if (t >= toss.timing.frames) end = CROSSED;
  } else if (act === ACT_HOLD && guard) {
    if ((t >= guard.min && !guards) || t >= guard.most || !spend(b, guard.staminaPerSecond / TICK_RATE, paid)) {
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
  b.creaturePower = p;
  // A cut turns to the look until its blow, so a string follows a target. A sweep and the hard recoveries hold it still.
  if (b.act === ACT_SWING) return b.actTicks < m.string[(p & POWER_STEP) - 1]!.lands ? WIELD_ROOTED : WIELD_BRACED;
  if (b.act === ACT_RELOAD) return sweep || second?.braced ? WIELD_BRACED : WIELD_FREE;
  if (b.act === ACT_COOL) return p & POWER_STEP ? WIELD_BRACED : WIELD_ROOTED;
  return b.act === ACT_NONE ? WIELD_FREE : WIELD_ROOTED;
}

WIELD.step = stepWieldAct;
