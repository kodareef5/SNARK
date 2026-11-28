// The picture of a bolt of light in flight: one straight line from the muzzle of what fired it to where its shot ends on
// the true line, or to a far point on that line while no end is known. The true line starts at the shooter's eye and is
// what the flight is tested on (shots.ts): a bolt drawn on it is a dot to that eye. The mesh's head is at local zero.

import type { ShotSource } from "./emitters.ts";

export interface PlasmaBore {
  /** What fired it. Its place is where the true line starts. */
  source: ShotSource;
  /** The unit way of the true line. */
  dx: number; dy: number; dz: number;
  /** The muzzle it left, and the unit way the barrel pointed. */
  mx: number; my: number; mz: number;
  bx: number; by: number; bz: number;
  /** Its muzzle was found on a drawn gun. One never found is drawn on the true line. */
  posed: boolean;
  /** The bone row its first frame was drawn in, kept for the pose that follows the gun's. */
  row: number;
  speed: number;
  born: number;
  /** Metres along the true line where the picture meets it. 0 before its first frame. */
  aim: number;
  /** Metres along the true line its head was last drawn at. */
  at: number;
  /** Where the picture turned to a new aim: the metres flown then, -1 for never, and the place. */
  turn: number;
  tx: number; ty: number; tz: number;
}

/** Milliseconds over which the picture, which leaves the muzzle at the bolt's own speed, comes to where the flight has it. */
export const PLASMA_CATCH_MS = 100;
/** Metres along the true line a bolt with no reach of its own is aimed at. */
export const PLASMA_FAR = 300;

/** A bore for a round from `source` along the unit (dx, dy, dz), leaving (mx, my, mz) until its gun is found. */
export function boreFrom(source: ShotSource, dx: number, dy: number, dz: number, mx: number, my: number, mz: number, speed: number, born: number): PlasmaBore {
  return { source, dx, dy, dz, mx, my, mz, bx: dx, by: dy, bz: dz, posed: false, row: -1, speed, born, aim: 0, at: 0, turn: -1, tx: 0, ty: 0, tz: 0 };
}

/** Where the picture is once the flight has gone `s` metres, into `out`. */
export function plasmaPoint(b: PlasmaBore, s: number, out: number[]): void {
  if (s < b.turn) {
    // Before the turn: on the line it first flew, from the muzzle.
    const k = s / b.turn;
    out[0] = b.mx + (b.tx - b.mx) * k;
    out[1] = b.my + (b.ty - b.my) * k;
    out[2] = b.mz + (b.tz - b.mz) * k;
    return;
  }
  const turned = b.turn >= 0, from = turned ? b.turn : 0, o = b.source;
  const fx = turned ? b.tx : b.mx, fy = turned ? b.ty : b.my, fz = turned ? b.tz : b.mz;
  const span = b.aim - from;
  const k = span > 1e-6 ? Math.min(1, (s - from) / span) : 1;
  out[0] = fx + (o.x + b.dx * b.aim - fx) * k;
  out[1] = fy + (o.y + b.dy * b.aim - fy) * k;
  out[2] = fz + (o.z + b.dz * b.aim - fz) * k;
}

/**
 * The head and tail of the bolt's picture when its flight has gone `travelled` metres and is aimed at `end` metres along
 * the true line: where it ends, or a far point. A new `end` turns the picture there from where it was last drawn.
 */
export function plasmaSegment(b: PlasmaBore, travelled: number, end: number, tailLength: number, now: number, head: number[], tail: number[]): void {
  if (end !== b.aim) {
    if (b.aim > 0) {
      plasmaPoint(b, b.at, head);
      [b.tx, b.ty, b.tz] = head as [number, number, number];
      b.turn = b.at;
    }
    b.aim = end;
  }
  const o = b.source;
  // An end no further out than the muzzle leaves nothing to draw.
  const lead = (b.mx - o.x) * b.dx + (b.my - o.y) * b.dy + (b.mz - o.z) * b.dz;
  if (end <= lead) {
    head[0] = tail[0] = b.mx;
    head[1] = tail[1] = b.my;
    head[2] = tail[2] = b.mz;
    return;
  }
  // The flight is ahead of a bolt that left the muzzle now: by a tick for the shooter, by the link's time for another.
  const since = Math.max(0, now - b.born), age = since * b.speed * 0.001;
  const catchUp = Math.min(1, since / PLASMA_CATCH_MS);
  // The first frame shows a short tongue of light with its tail touching the muzzle.
  const first = Math.min(0.08, end);
  const s = Math.min(end, Math.max(first, Math.min(travelled, age + Math.max(0, travelled - age) * catchUp * catchUp)));
  b.at = s;
  plasmaPoint(b, s, head);
  plasmaPoint(b, Math.max(0, s - tailLength), tail);
}
