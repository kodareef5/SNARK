// Where a soul ball is in its thrower's act, read from the pose state alone, so a watcher too far for the ball's event
// sees the same hand as the thrower (planning/workstreams/soul-show.md). The cast itself is in shared/anim/strikes.ts.

import { BALL_CATCH, BALL_RELEASE, BALL_TICKS } from "../sim/balls.ts";
import { ACT_SWING } from "../sim/weapon.ts";
import { actElapsed, castTick, holdsBall, type AnimState } from "./pose.ts";

/** The tick of the ball's cast `st` is in at `tick`, 0 to BALL_TICKS on the ticks of shared/sim/balls.ts, or -1 outside one. */
export function castAt(st: AnimState, tick: number): number {
  if ((st.action & 7) !== ACT_SWING || !holdsBall(st)) return -1;
  const t = castTick(st, actElapsed(st, tick));
  return t > BALL_TICKS ? BALL_TICKS : t;
}

/** How far through its cast a ball's act is, 0 to 1, or -1 outside one. */
export function castFraction(st: AnimState, tick: number): number {
  const t = castAt(st, tick);
  return t < 0 ? -1 : t / BALL_TICKS;
}

/** Whether the ball is out of the hand: from the tick it leaves until the tick it is caught again. */
export function castAway(st: AnimState, tick: number): boolean {
  const t = castAt(st, tick);
  return t >= BALL_RELEASE && t < BALL_CATCH;
}
