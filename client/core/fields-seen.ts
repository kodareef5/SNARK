// What a client sees of the fields: made for a session by the fields' late code (render/field-sight.ts) once it has a
// table, read by the shots, the scene's pass and the sounds. Until that code has come there is none.

import type { FieldStanding, Fields } from "../../shared/sim/fields.ts";
import type { ClientSession } from "./session.ts";

/** Floats a strike on a shell takes in `FieldsSeen.strikes`: where it struck, its row, when (ms), and how hard (1 a shot, a whole number). */
export const STRIKE_FLOATS = 6;

export interface FieldsSeen {
  readonly table: Fields | null;
  readonly standing: FieldStanding | null;
  /** The tick the world is drawn at (session.shown). */
  readonly tick: number;
  /** The newest strikes, a ring of STRIKE_FLOATS each; `struck` counts every one made. */
  readonly strikes: Float64Array;
  readonly struck: number;
  /** Latest expiry in ms per shell, so idle shells skip the strike ring. */
  readonly strikeUntil: Float64Array;
  /** Once a frame, before the shots and the scene read it. */
  frame(s: ClientSession, now: number): void;
  /**
   * The metre along a round's unit way at which a shell stops it within `maxT`, or Infinity: by the own standing where
   * it is `mine`, else as for a shooter no shell lets through.
   */
  stop(x: number, y: number, z: number, dx: number, dy: number, dz: number, maxT: number, mine: boolean): number;
  /** A round ends at (x, y, z): a shell within 5 cm of it ripples there. */
  ended(x: number, y: number, z: number, now: number): void;
  /** A blast at (x, y, z) reaching `reach` metres: a shell it meets ripples. */
  blast(x: number, y: number, z: number, reach: number, now: number): void;
}

/** The view of a session's fields, once their code has come; null for a session with none. */
export const FIELDS_SEEN: { of: ((s: ClientSession) => FieldsSeen | null) | null } = { of: null };
