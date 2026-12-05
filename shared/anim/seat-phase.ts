// How far a seat move (shared/anim/reactions.ts) has come, from its word alone: what the first frame reads of a seat
// move, apart from its poses (seat-move.ts).

import { clamp } from "../math/scalar.ts";
import { JACK_FREE, JACK_HELD, JACK_WIND, heldRecoilOf, jackSettleFrom, reactAge, reactFrames, seatMoveOf, seatOffsetX } from "./reactions.ts";

export function ease(t: number): number {
  const k = clamp(t, 0, 1);
  return k * k * (3 - 2 * k);
}

/** A zero-length wind word holds the grab after a pull outlasts its packed clock. */
export function phase(word: number, tick: number, most = 126): number {
  const length = reactFrames(word);
  return length ? clamp(reactAge(word, tick) / Math.max(1, Math.min(most, length - 1)), 0, 1) : 1;
}

/** The handle beat ends as the door opens. A longer wind-up stretches the lean and grab that follow it. */
export function seatMovePhase(word: number, tick: number, openTicks: number): number {
  const from = jackSettleFrom(word);
  if (from >= 0) return from / 21;
  const end = reactFrames(word) - 1;
  if (end <= 0) return 1;
  const age = clamp(reactAge(word, tick), 0, end);
  if (seatMoveOf(word) !== JACK_WIND || end * .20 <= openTicks) return age / end;
  return age <= openTicks ? .20 * age / openTicks : .20 + .80 * (age - openTicks) / (end - openTicks);
}

/** A driver already recoiling when grabbed or let go starts the next move there. */
export function seatRecoil(word: number, tick: number): number {
  const move = seatMoveOf(word), from = clamp(seatOffsetX(word), 0, 1);
  if (move === JACK_HELD) {
    const recoil = heldRecoilOf(word);
    return recoil + (1 - recoil) * ease(phase(word, tick, 8));
  }
  return move === JACK_FREE ? from * (1 - ease(phase(word, tick))) : 0;
}

/** The share of the thief's starting position and turn still visible on the way to the door. */
export function seatApproach(word: number, tick: number): number {
  return 1 - ease(phase(word, tick, 6));
}
