// What fired a round, and who says where its muzzle is drawn. Shots (shots.ts) asks the emitter of the source's kind,
// so a round is seen to leave the gun that is on screen: a body's held gun today, a turret's head when it brings one.

/** A body's held gun. Characters answers for it. */
export const SOURCE_BODY = 0;
/** A mounted barrel, whose launch coordinates already describe its muzzle. */
export const SOURCE_MOUNT = 1;
/** A vehicle's gun: the round names the vehicle's entity. */
export const SOURCE_VEHICLE = 2;
/** A saddle pulse starts at its posed aperture on the server. */
export const SOURCE_SADDLE = 3;

/** What fired a round, as far as this client is told. */
export interface ShotSource {
  /** SOURCE_BODY, or the kind another emitter was given (Shots.emitFrom). */
  kind: number;
  /** Which one of its kind: a body's or vehicle's entity index, a mount's structure ref. -1 when the round does not say, and the nearest to (x, y, z) is taken. */
  id: number;
  /** The viewer's own body fired it. */
  own: boolean;
  /** The round's ammunition, which the gun found must fire. */
  ammo: number;
  /** Which of the saddle's paired apertures fired. */
  barrel?: number;
  /** Where the round's true line starts: a body's eye. Any other kind's line starts at its barrel. */
  x: number;
  y: number;
  z: number;
}

/** Says where the gun that fired a round is drawn. */
export interface Emitter {
  /**
   * Place `which` of the gun (HELD_MUZZLE, HELD_VENT) as last posed, into `out`, and with `axis` the unit way its barrel
   * points. False when the gun is not drawn or has no such place.
   */
  firedFrom(source: ShotSource, which: number, out: Float64Array | number[], axis?: Float64Array | number[]): boolean;
  /**
   * A round of `source` was seen to leave along the unit (dx, dy, dz): told once, before its muzzle is asked for, so a
   * head may turn to it. Never for a round told late. `source` is to be read in the call, not kept.
   */
  fired?(source: ShotSource, dx: number, dy: number, dz: number, nowMs: number): void;
}
