// The particles of water thrown into the air: sheets, a crown's rim, a column, its curtain, drops, mist, a ring, and what
// a boat and a blast throw up. No asset owns them, so their numbers are here, written as a sheet's are, for a body half a
// metre across (SPLASH_SIZE); render/splashes.ts scales them to each hit. Most are worked out with no picture (`water`);
// the drops and the ring are the pack's own drop and ripple, which low poly draws as its flat shapes.

import { FLAT_SHAPES, effectOf, type DetailEffect, type DetailPicture } from "../../../shared/pack/details.ts";

/** The size L of a hit the numbers below are written for, in metres. */
export const SPLASH_SIZE = 0.5;

/** The parts, in the order of `splashEffects`. */
export const SPLASH_PARTS = ["entry", "crown", "rim", "column", "curtain", "drops", "mist", "ring", "fan", "bow", "jet", "blast_column", "blast_curtain"] as const;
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
  const sheet = { water: "sheet", face: "streak", pass: "blend", colour: WATER, vary: 0.04, gravity: 1, settle: 0.01, opacity: 0.95 };
  const spray = { water: "spray", face: "camera", pass: "blend", colour: WATER, vary: 0.05, gravity: 1, settle: 0.01, opacity: 0.92, flutter: { turn: 0.8 } };
  return [
    // Thrown out low and fast at once, as the body goes in.
    of("entry", drop, { ...sheet, shape: { ring: 0.4 }, speed: [3.2, 5], up: 0.3, size: [0.35, 0.55], aspect: 0.75, life: [0.32, 0.5], fade: 0.12, drag: 1.4, reach: 90 }),
    // The crown: a ring of sheets standing up round the hole, and the drops its rim breaks into.
    of("crown", drop, { ...sheet, shape: { ring: 0.5 }, speed: [2.6, 3.6], up: 0.84, size: [0.45, 0.7], aspect: 0.9, life: [0.55, 0.8], fade: 0.2, drag: 0.7, reach: 120 }),
    of("rim", drop, { ...spray, shape: { ring: 0.5 }, speed: [2.8, 4.2], up: 0.78, size: [0.22, 0.34], grow: 1.3, life: [0.6, 0.9], fade: 0.2, drag: 0.6, specks: 0.05, reach: 90 }),
    // The jet that rises as the hole closes, narrow, and the curtain it falls back as.
    of("column", drop, { ...sheet, shape: { disc: 0.08 }, speed: [5.6, 7.4], up: 0.97, size: [0.7, 1.1], aspect: 0.42, life: [0.95, 1.35], fade: 0.3, drag: 0.3, reach: 160 }),
    of("curtain", drop, { ...spray, shape: { disc: 0.25 }, speed: [2.4, 4.6], up: 0.9, size: [0.45, 0.75], grow: 1.6, life: [1, 1.5], fade: 0.4, drag: 0.9, specks: 0.05, reach: 160 }),
    // Clear drops, a few millimetres across whatever threw them.
    of("drops", drop, { shape: { ring: 0.3 }, speed: [2, 4], up: 0.8, size: [0.02, 0.045], life: [0.6, 1.1], fade: 0.08, drag: 0.4, gravity: 1, settle: 0.02, colour: [214, 228, 236], vary: 0.04, face: "camera", pass: "blend", reach: 50 }),
    // Fine drops the wind takes, thin and soon gone, so they hide no one for long.
    of("mist", drop, { ...spray, shape: { ring: 0.6 }, speed: [0.8, 1.8], up: 0.35, size: [0.9, 1.3], grow: 2.2, life: [2, 3], fade: 1, drag: 2.2, gravity: -0.03, wind: 1, settle: 0, opacity: 0.3, appear: 0.3, specks: 0.03, reach: 160 }),
    of("ring", ripple, { size: [0.4, 0.55], grow: 4.5, life: [1.1, 1.6], fade: 0.9, gravity: 0, colour: [222, 234, 240], face: "flat", pass: "blend", reach: 50 }),
    // A fan of spray thrown along a way: a skim, and a rooster tail behind a fast hull.
    of("fan", drop, { ...spray, shape: { sphere: 0.1 }, speed: [3, 5], up: 0.75, size: [0.25, 0.4], grow: 1.5, life: [0.5, 0.8], fade: 0.2, drag: 0.8, specks: 0.05, reach: 90 }),
    // A planing hull's bow sheet: thin, low, outward and forward.
    of("bow", drop, { ...sheet, shape: { sphere: 0.05 }, speed: [2.5, 4], up: 0.85, size: [0.45, 0.7], aspect: 0.4, life: [0.3, 0.45], fade: 0.12, drag: 1.5, reach: 70 }),
    // A round's thin jet, which must stay small: players aim through it.
    of("jet", drop, { ...sheet, speed: [2.6, 3.4], up: 0.98, size: [0.12, 0.2], aspect: 0.28, life: [0.35, 0.5], fade: 0.12, drag: 0.6, reach: 45 }),
    // A blast on water: its column and the curtain it falls as (render/blasts.ts).
    of("blast_column", drop, { ...sheet, shape: { disc: 1 }, speed: [11, 21], up: 0.93, size: [1.4, 2.2], aspect: 0.4, life: [2, 2.8], fade: 1, drag: 0.9, gravity: 0.8, reach: 250 }),
    of("blast_curtain", drop, { ...spray, shape: { disc: 1.2 }, speed: [6, 12], up: 0.9, size: [1.2, 1.8], grow: 1.6, life: [2, 2.8], fade: 1, drag: 0.9, gravity: 0.8, specks: 0.06, reach: 250 }),
  ];
}
