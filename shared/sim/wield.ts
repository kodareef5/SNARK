// Sword play: the acts of a creature whose wield has moves (CreatureGroundActions.wield). stepCreature calls it on the
// server and on the rider's client with the same input, so it reads only the body, the tick's input and content.
// For such a wielder creatureSide is the side its blade rests on (0 left, 1 right), creaturePower is the bits below,
// creatureCooldown is the ticks before the next sweep, and creaturePrimaryCooldown the ticks before a guard may parry.

import type { CreatureGroundActions } from "../content/defs.ts";
import { TICK_RATE } from "../coords.ts";
import { BTN_CROUCH, BTN_PRIMARY, BTN_RELOAD, BTN_SECONDARY, STAMINA_UNITS, type Body } from "./character.ts";
import { ACT_COOL, ACT_DRAW, ACT_EQUIP, ACT_HOLD, ACT_NONE, ACT_RELOAD, ACT_SWING } from "./weapon.ts";

/** creaturePower's low two bits: the cut of the string under way (1 to 3), or in ACT_COOL which recovery (RECOVER_). */
export const POWER_STEP = 3;
/** The next two: the height a sweep cuts at (HEIGHT_). */
export const POWER_HEIGHT_SHIFT = 2;
/** A cut chained in time, with every chain before it, or a sweep let go on a glint. */
export const POWER_PERFECT = 16;
/** A sweep let go fully wound. */
export const POWER_FULL = 32;
/** A press came before this cut's window or after it: the cut chains only at its end. */
export const POWER_SPOILED = 64;
/** A press waits to chain the next cut: on the join tick if it was timed, else at the cut's end. */
export const POWER_QUEUED = 128;

export const HEIGHT_MIDDLE = 0;
export const HEIGHT_HIGH = 1;
export const HEIGHT_LOW = 2;

/** ACT_COOL's kinds: the blade lowered from a wind-up or a guard, a clash's recoil, a reel from a heavy blow, thrown by a parry. */
export const RECOVER_LOWER = 0;
export const RECOVER_RECOIL = 1;
export const RECOVER_REEL = 2;
export const RECOVER_THROWN = 3;

/** How a wielder may move in a tick: as it likes, standing but turning to the look, or held to its place and facing. */
export const WIELD_FREE = 0;
export const WIELD_ROOTED = 1;
export const WIELD_BRACED = 2;

/** The six look bits of a wielder's pose (EntityStore.pose): its side, then creaturePower's step, height and perfect. */
export function wieldBits(side: number, power: number): number {
  return (side & 1) | ((power & 31) << 1);
}

/** The wield word of a pose state unpacked from a wielder with moves. Its look pitch is not sent. */
export function wieldWord(st: { readonly pitch: number }): number {
  return st.pitch & 63;
}
export function wordSide(word: number): number {
  return word & 1;
}
export function wordStep(word: number): number {
  return (word >> 1) & 3;
}
export function wordHeight(word: number): number {
  return (word >> 3) & 3;
}
export function wordPerfect(word: number): boolean {
  return (word & 32) !== 0;
}

export function begin(b: Body, act: number): void {
  b.act = act;
  b.actTicks = 0;
}

/** Takes `amount` of stamina from a body that pays. False if it has too little. */
export function spend(b: Body, amount: number, paid: boolean): boolean {
  const units = Math.round(amount * STAMINA_UNITS);
  if (!paid) return true;
  if (b.stamina < units) return false;
  b.stamina -= units;
  return true;
}

/**
 * One tick of the acts of a wielder with moves. `pitch` is the look, 65536 to a turn. Returns a WIELD_ way of moving.
 * A press is timed against the cut's own ticks, which count the rider's inputs, so lag does not move a window.
 */
export function stepWieldAct(b: Body, pitch: number, buttons: number, pressed: number, c: CreatureGroundActions, paid: boolean): number {
  const m = c.wield!, sweep = m.sweep, guard = m.guard, second = c.secondary;
  const act = b.act, t = act === ACT_NONE ? 0 : ++b.actTicks;
  const guards = guard !== undefined && (buttons & BTN_CROUCH) !== 0;
  const perTick = guard ? guard.staminaPerSecond / TICK_RATE : 0;
  let p = b.creaturePower;
  // 1 as the act ends where it began, 2 as it ends with the blade out the other side. `rest` lets a move start this tick.
  let end = 0, rest = act === ACT_NONE;
  if (act === ACT_SWING) {
    // A swing with no cut is a bite its client began before it knew of the wield: it ends.
    const step = p & POWER_STEP, cut = m.string[step - 1], next = m.string[step], press = next && cut?.timing.press;
    const timed = press !== undefined && t === cut!.timing.join && (p & (POWER_QUEUED | POWER_SPOILED)) === POWER_QUEUED;
    const over = !cut || t >= cut.ticks;
    if ((timed || (over && next && (p & POWER_QUEUED || buttons & BTN_PRIMARY))) && spend(b, next!.stamina, paid)) {
      // The next cut starts from the side this one carried the blade to.
      b.creatureSide ^= 1;
      begin(b, ACT_SWING);
      p = (step + 1) | (timed && (step === 1 || p & POWER_PERFECT) ? POWER_PERFECT : 0);
    } else if (over) end = cut ? 2 : 1;
    // From its window on a cut gives way to a guard, a toss or a wind-up, and the string is dropped.
    else if (press && t >= press[0] && (guards || (m.toss && pressed & BTN_RELOAD) || (pressed & BTN_SECONDARY && b.creatureCooldown === 0))) {
      end = 2;
      rest = true;
    } else if (next && pressed & BTN_PRIMARY) p |= !press || t > press[1] ? POWER_QUEUED | POWER_SPOILED : t < press[0] ? POWER_SPOILED : POWER_QUEUED;
  } else if (act === ACT_DRAW) {
    if (!sweep) end = 1;
    else if (guards) {
      end = 1;
      rest = true;
    } else if (pressed & BTN_PRIMARY) {
      begin(b, ACT_COOL);
      p = RECOVER_LOWER;
    } else if (t >= sweep.min && (!(buttons & BTN_SECONDARY) || t >= sweep.most)) {
      // Let go: stamina is paid now, and the height, the wind and the glint are kept for the cut.
      const full = sweep.wind.timing.frames, loop = sweep.wound.timing, since = t - full - loop.glints![0]!;
      const glint = t < sweep.most && since >= 0 && (loop.glintEvery ? since % loop.glintEvery : since) < sweep.glint;
      if (spend(b, second!.stamina, paid)) {
        begin(b, ACT_RELOAD);
        b.creatureCooldown = second!.cooldown ?? 0;
        p = ((pitch * 360 > sweep.look.high * 65536 ? HEIGHT_HIGH : pitch * 360 < sweep.look.low * 65536 ? HEIGHT_LOW : HEIGHT_MIDDLE) << POWER_HEIGHT_SHIFT)
          | (t >= full ? POWER_FULL : 0) | (glint ? POWER_PERFECT : 0);
      } else {
        begin(b, ACT_COOL);
        p = RECOVER_LOWER;
      }
    }
  } else if (act === ACT_RELOAD) {
    if (t >= second!.ticks) end = sweep ? 2 : 1;
  } else if (act === ACT_EQUIP) {
    if (!m.toss || t >= m.toss.timing.frames) end = m.toss ? 2 : 1;
  } else if (act === ACT_HOLD) {
    if (!guard || (t >= guard.min && !guards) || t >= guard.most || !spend(b, perTick, paid)) {
      b.creaturePrimaryCooldown = guard?.parry?.cooldown ?? 0;
      begin(b, ACT_COOL);
      p = RECOVER_LOWER;
    }
  } else if (act === ACT_COOL && t >= m.recover[p & POWER_STEP]!.ticks) end = 1;
  if (end) {
    if (end > 1) b.creatureSide ^= 1;
    begin(b, ACT_NONE);
    p = 0;
  }
  if (rest) {
    // A guard goes up only with stamina for a second of it, so one that ran dry stays down a while.
    if (guards && (!paid || b.stamina >= guard.staminaPerSecond * STAMINA_UNITS)) begin(b, ACT_HOLD);
    else if (m.toss && pressed & BTN_RELOAD && spend(b, m.toss.stamina, paid)) begin(b, ACT_EQUIP);
    else if (pressed & BTN_SECONDARY && b.creatureCooldown === 0) {
      if (sweep) begin(b, ACT_DRAW);
      else if (second && spend(b, second.stamina, paid)) {
        begin(b, ACT_RELOAD);
        b.creatureCooldown = second.cooldown ?? 0;
      }
      // A cut starts only from a tick that began at rest: leaving one does not start the string again.
    } else if (act === ACT_NONE && buttons & BTN_PRIMARY && spend(b, m.string[0]!.stamina, paid)) {
      begin(b, ACT_SWING);
      p = 1;
    }
  }
  b.creaturePower = p;
  // A cut turns to the look until its blow, so a string follows a target. A sweep and the hard recoveries hold it still.
  if (b.act === ACT_SWING) return b.actTicks < m.string[(p & POWER_STEP) - 1]!.lands ? WIELD_ROOTED : WIELD_BRACED;
  if (b.act === ACT_RELOAD) return sweep || second!.braced ? WIELD_BRACED : WIELD_FREE;
  if (b.act === ACT_COOL) return p & POWER_STEP ? WIELD_BRACED : WIELD_ROOTED;
  return b.act === ACT_NONE ? WIELD_FREE : WIELD_ROOTED;
}
