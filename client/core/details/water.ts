// The particles of water thrown into the air: sheets, a crown's rim, a column, its curtain, drops, mist, a ring, and what
// a boat and a blast throw up. No asset owns them, so their numbers are here, written as a sheet's are, for a body half a
// metre across (SPLASH_SIZE); render/splashes.ts scales them to each hit. Most are worked out with no picture (`water`);
// the drops and the ring are the pack's own drop and ripple, which low poly draws as its flat shapes.

import { FLAT_SHAPES, effectOf, type DetailEffect, type DetailPicture } from "../../../shared/pack/details.ts";

/** The size L of a hit the numbers below are written for, in metres. */
export const SPLASH_SIZE = 0.5;

/** The parts, in the order of `splashEffects`. */
export const SPLASH_PARTS = ["entry", "crown", "rim", "column", "curtain", "drops", "mist", "ring", "fan", "bow", "jet", "blast_column", "blast_curtain", "tail"] as const;
export type SplashPart = (typeof SPLASH_PARTS)[number];

const WATER: [number, number, number] = [232, 240, 244];

/**
 * The effects, `splash/<part>`, from the pack's pictures: a drop's and a ripple's where it has them, else any. Empty
 * for a pack with no pictures at all.
 */
export function splashEffects(pictures: readonly DetailPicture[]): DetailEffect[] {
  if (pictures.length === 0) return [];
  const drop = Math.max(0, pictures.findIndex((p) => p.flat === FLAT_SHAPES.indexOf("drop")));
  const ripple = Math.max(0, pictures.findIndex((p) => p.flat === FLAT_SHAPES.indexOf("ring")));
  const of = (id: SplashPart, picture: number, raw: Record<string, unknown>): DetailEffect => effectOf(`splash/${id}`, { ...raw, pictures: [String(picture)] }, Number);
  const sheet = { water: "sheet", face: "streak", pass: "blend", colour: WATER, vary: 0.04, gravity: 1, settle: 0.01, opacity: 0.9 };
  const spray = { water: "spray", face: "camera", pass: "blend", colour: WATER, vary: 0.05, gravity: 1, settle: 0.01, opacity: 0.92, flutter: { turn: 0.8 } };
  return [
    // Thrown out low and fast at once, as the body goes in.
    of("entry", drop, { ...sheet, shape: { ring: 0.45 }, speed: [3.2, 5], up: 0.32, size: [0.15, 0.33], aspect: 0.4, opacity: 0.52, life: [0.35, 0.55], fade: 0.15, drag: 1.2, white: 3, reach: 90 }),
    // The fallback crown sheds spray along the lip; the entry film stays near the surface.
    of("crown", drop, { ...spray, face: "streak", shape: { ring: 0.54 }, speed: [2.8, 5.2], up: 0.88, size: [0.15, 0.36], aspect: 0.52, life: [0.65, 1.1], fade: 0.2, drag: 0.4, specks: 0.035, reach: 140 }),
    of("rim", drop, { ...spray, shape: { ring: 0.6 }, face: "streak", speed: [3.4, 6.6], up: 0.79, size: [0.24, 0.50], aspect: 0.48, grow: 1.28, life: [0.6, 1.25], fade: 0.18, drag: 0.55, specks: 0.047, reach: 120 }),
    // Groups of detached drops rise from the closing cavity and scatter as they come down.
    of("column", drop, { ...spray, face: "streak", shape: { disc: 0.16 }, speed: [2.2, 6.2], up: 0.94, size: [0.13, 0.31], aspect: 0.52, life: [0.85, 1.35], fade: 0.22, drag: 0.28, specks: 0.035, reach: 160 }),
    of("curtain", drop, { ...spray, shape: { disc: 0.35 }, face: "streak", speed: [0.8, 2.5], up: 0.25, size: [0.22, 0.49], aspect: 0.31, grow: 1.25, life: [0.75, 1.3], fade: 0.25, drag: 0.48, specks: 0.027, reach: 200 }),
    of("drops", drop, { shape: { ring: 0.3 }, speed: [3, 6.3], up: 0.79, size: [0.045, 0.13], aspect: 0.43, life: [0.75, 1.28], fade: 0.12, drag: 0.45, gravity: 1, settle: 0.01, opacity: 0.94, colour: [238, 245, 250], vary: 0.14, face: "streak", pass: "blend", reach: 50 }),
    // Fine drops the wind takes, thin and soon gone, so they hide no one for long.
    of("mist", drop, { ...spray, shape: { ring: 0.6 }, speed: [2.2, 3.7], up: 0.52, size: [0.42, 0.76], grow: 1.75, life: [0.55, 0.95], fade: 0.4, drag: 1.9, gravity: 0.32, wind: 0.65, opacity: 0.24, appear: 0.12, specks: 0.016, reach: 160 }),
    of("ring", ripple, { size: [0.4, 0.55], grow: 4.5, life: [1.1, 1.6], fade: 0.9, gravity: 0, colour: [222, 234, 240], face: "flat", pass: "blend", reach: 50 }),
    // A fan of spray thrown along a way: a skim, and a rooster tail behind a fast hull.
    of("fan", drop, { ...spray, face: "streak", shape: { sphere: 0.1 }, speed: [3, 5], up: 0.75, size: [0.25, 0.4], aspect: 0.5, grow: 1.5, life: [0.5, 0.8], fade: 0.2, drag: 0.8, specks: 0.05, white: 2, reach: 120 }),
    // A planing hull's bow sheet: thin, low, outward and forward.
    of("bow", drop, { ...sheet, shape: { sphere: 0.05 }, speed: [4, 6], up: 0.85, size: [0.8, 1.2], aspect: 0.5, life: [0.45, 0.7], fade: 0.15, drag: 0.8, white: 1.3, reach: 120 }),
    // A round's thin jet, which must stay small: players aim through it.
    of("jet", drop, { ...sheet, speed: [2.6, 3.4], up: 0.98, size: [0.12, 0.2], aspect: 0.28, life: [0.35, 0.5], fade: 0.12, drag: 0.6, reach: 45 }),
    // A blast on water: its column and the curtain it falls as (render/blasts.ts).
    of("blast_column", drop, { ...sheet, shape: { disc: 1 }, speed: [11, 21], up: 0.93, size: [1.4, 2.2], aspect: 0.4, life: [2, 2.8], fade: 1, drag: 0.9, gravity: 0.8, reach: 250 }),
    of("blast_curtain", drop, { ...spray, shape: { disc: 1.2 }, speed: [6, 12], up: 0.9, size: [1.2, 1.8], grow: 1.6, life: [2, 2.8], fade: 1, drag: 0.9, gravity: 0.8, specks: 0.06, reach: 250 }),
    // A jet ski's or an outboard's rooster tail: thrown up and back in a long white arc, in streaks along the way it flies.
    of("tail", drop, { ...spray, face: "streak", shape: { sphere: 0.1 }, speed: [4, 6], up: 0.88, size: [0.8, 1.2], aspect: 0.25, grow: 1.6, life: [0.8, 1.1], fade: 0.3, drag: 0.35, specks: 0.05, white: 1.6, reach: 140 }),
  ];
}
