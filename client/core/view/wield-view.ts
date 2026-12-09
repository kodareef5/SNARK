// The rider's view while its mount holds its sword (planning/workstreams/greatsword.md, "Second pass: the rider's view,
// the panel and rumble"). Each cut sweeps a plane that passes near the plain riding view's eye, so from there its arc is
// a beam. This view stands higher and looks further down, so the planes of the cuts are seen from 20 to 25 degrees off,
// and the finisher's bite and what stands ahead show over the mount's head. Two moves lean it further: the finisher
// swings it round to the side the blade comes down away from, and the second attack, a blow all round, stands it back
// until its whole circle is in frame. All of it comes in over half a second as the sword is lifted and goes as it is
// dropped. The director calls it through a slot (place.ts MOUNT_VIEW). It comes with the sword's late code.
//
// It also hands a pad's motors what the mount's own moves do that shakes nothing (view/shake.ts Shake.feel and hum):
// a low hum rising through a wind-up, a clash, a reel or a throw, a block or a parry, and the catch of a toss. Every
// shake of the view is felt as well, so a cut that lands and the finisher's bite need nothing here.

import type { WieldMoves } from "../../../shared/content/defs.ts";
import { HOLD_WIELD } from "../../../shared/sim/creature-actions.ts";
import { ACT_COOL, ACT_DRAW, ACT_EQUIP, ACT_HOLD, ACT_RELOAD, ACT_SWING } from "../../../shared/sim/weapon.ts";
import { GUARD_BLOCKED, GUARD_PARRIED, POWER_HEIGHT_SHIFT, POWER_STEP, RECOVER_RECOIL, RECOVER_REEL, RECOVER_THROWN } from "../../../shared/sim/wield.ts";
import type { AppFrame } from "../frame.ts";
import type { Director } from "./director.ts";
import { MOUNT_VIEW } from "./place.ts";
import type { Shake } from "./shake.ts";

/**
 * The view while the sword is held: how many times the mount's own distance it stands back, metres higher, and radians
 * it looks further down. The finisher swings it `turn` radians round; the second attack stands it back `wide` times
 * further. Milliseconds the view takes to come in or go, the leans to come in, and to settle back after.
 */
export const WIELD_VIEW = { back: 1.1, up: 4, down: 0.3, turn: 0.35, wide: 1.6, ms: 500, leanMs: 350, settleMs: 800 };

/** How hard each moment is felt, 0 to 1, by RECOVER_ and by GUARD_; a toss's catch; and the hum's least and most. */
const RECOVERED: Record<number, number> = { [RECOVER_RECOIL]: 0.8, [RECOVER_REEL]: 0.9, [RECOVER_THROWN]: 1 };
const GUARDED: Record<number, number> = { [GUARD_BLOCKED]: 0.45, [GUARD_PARRIED]: 0.7 };
const CAUGHT = 0.2, HUM_LOW = 0.1, HUM_HIGH = 0.45;

/**
 * The mount ridden last frame and its move then: its act, the tick it began, its power and its ticks. How far each
 * lean is in, 0 to 1, and the way the finisher swings the view: 1 to the right, -1 to the left.
 */
const was = { mount: -1, act: 0, start: 0, power: 0, ticks: 0, swing: 0, wide: 0, way: 1 };

const smooth = (t: number): number => t * t * (3 - 2 * t);
const toward = (now: number, on: boolean, dt: number, inMs: number, outMs: number): number => (on ? Math.min(1, now + dt / inMs) : Math.max(0, now - dt / outMs));

/** What the mount's own move does this frame that a pad feels and the view does not shake for. */
function feel(shake: Shake, m: WieldMoves, act: number, fresh: boolean, power: number, ticks: number): void {
  const step = power & POWER_STEP, height = (power >> POWER_HEIGHT_SHIFT) & 3;
  if (act === ACT_COOL && fresh) shake.feel(RECOVERED[step] ?? 0);
  // A blow on a guard begins its ticks again with what it came to.
  if (act === ACT_HOLD && (fresh || height !== ((was.power >> POWER_HEIGHT_SHIFT) & 3)) && ticks < 2) shake.feel(GUARDED[height] ?? 0);
  const caught = m.toss?.timing.regrip?.to ?? -1;
  if (act === ACT_EQUIP && ticks >= caught && (fresh || was.ticks < caught)) shake.feel(CAUGHT);
  if (act === ACT_DRAW && m.sweep) shake.hum = Math.max(shake.hum, HUM_LOW + (HUM_HIGH - HUM_LOW) * Math.min(1, ticks / m.sweep.wind.timing.frames));
}

export function wieldLean(_d: Director, f: AppFrame, view: Director["mount"]): void {
  const s = f.session, o = s.own, wields = s.mountHold === HOLD_WIELD, dt = Math.max(0, Math.min(100, f.dt)), v = WIELD_VIEW;
  const moves = wields ? f.reg.wield[s.bodyKind]?.actions.wield : undefined, shake = f.scene.fx?.blasts.shake;
  const start = s.simTick - o.actTicks, fresh = o.act !== was.act || start !== was.start;
  if (moves && shake) feel(shake, moves, o.act, fresh, o.creaturePower, o.actTicks);
  // A new mount's view is its own at once: the switch to it eases the camera (viewpoint.ts).
  if (s.driving !== was.mount) {
    view.wield = wields ? 1 : 0;
    was.swing = was.wide = 0;
  }
  // The finisher swings the view away from the side its blade starts on, which the re-grip changes halfway through.
  const finishing = !!moves && o.act === ACT_SWING && moves.string.length > 1 && (o.creaturePower & POWER_STEP) === moves.string.length;
  if (finishing && fresh) was.way = o.creatureSide ? -1 : 1;
  was.swing = toward(was.swing, finishing, dt, v.leanMs, v.settleMs);
  was.wide = toward(was.wide, !!moves && (o.act === ACT_DRAW || o.act === ACT_RELOAD), dt, v.leanMs, v.settleMs);
  view.wield = toward(view.wield, wields, dt, v.ms, v.ms);
  was.mount = s.driving;
  was.act = o.act;
  was.start = start;
  was.power = o.creaturePower;
  was.ticks = o.actTicks;
  const k = smooth(view.wield);
  if (k <= 0) return;
  view.boom *= (1 + (v.back - 1) * k) * (1 + (v.wide - 1) * k * smooth(was.wide));
  view.up += v.up * k;
  view.down = v.down * k;
  view.turn = v.turn * k * smooth(was.swing) * was.way;
}

MOUNT_VIEW.lean = wieldLean;
(globalThis as { wieldView?: unknown }).wieldView = WIELD_VIEW;
