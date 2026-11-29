// The picture of a round that struck in the tick it was fired: a streak that crosses its line head first and is gone.
// The hit was at once; the streak only shows where it went, and its strike is drawn when the head arrives (crossMs).

/** Milliseconds the longest streak lives. */
export const TRACER_MS = 175;
/** Metres a second a streak crosses its line at, held between these milliseconds for a crossing. */
const SPEED = 600;
const CROSS_LEAST = 34;
const CROSS_MOST = 150;
/** A streak is this share of its line, between these metres. */
const SHARE = 0.25;
const SHORTEST = 2;
const LONGEST = 14;
/** Metres of streak the first frame shows, its tail on the muzzle. */
const TONGUE = 1.5;
/** A streak is drawn no thinner than this many pixels, so it shows across a field, and no wider than this many metres. */
const PIXELS = 1.5;
const WIDEST = 1;

/** Milliseconds a streak's head takes to cross a line of `length` metres. */
export function crossMs(length: number): number {
  const ms = (length / SPEED) * 1000;
  return ms < CROSS_LEAST ? CROSS_LEAST : ms > CROSS_MOST ? CROSS_MOST : ms;
}

/**
 * Where a streak is `ageMs` after its shot along a line of `length` metres: the metres from the line's start of its tail
 * into out[0] and of its head into out[1]. False once it is over.
 */
export function streak(length: number, ageMs: number, out: number[] | Float32Array): boolean {
  const long = Math.min(length, Math.max(SHORTEST, Math.min(LONGEST, SHARE * length)));
  const gone = (length * ageMs) / crossMs(length);
  const tail = gone > long ? gone - long : 0;
  if (tail >= length) return false;
  out[0] = tail;
  // A line shorter than the tongue is drawn whole from its first frame.
  out[1] = Math.min(length, Math.max(TONGUE, gone));
  return true;
}

/** Metres across a streak modelled `wide` is drawn with its nearest end `distance` metres off, where a pixel one metre off is `pixel` metres. */
export function streakWide(wide: number, distance: number, pixel: number): number {
  const least = PIXELS * distance * pixel;
  const w = wide > least ? wide : least;
  return w > WIDEST ? WIDEST : w;
}
