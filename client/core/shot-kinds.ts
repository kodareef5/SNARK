// The kinds of what fires a round (emitters.ts), apart so the first frame's HUD and bodies can name them.

/** A body's held gun. Characters answers for it. */
export const SOURCE_BODY = 0;
/** A mounted barrel, whose launch coordinates already describe its muzzle. */
export const SOURCE_MOUNT = 1;
/** A vehicle's gun: the round names the vehicle's entity. */
export const SOURCE_VEHICLE = 2;
/** A saddle pulse starts at its posed aperture on the server. */
export const SOURCE_SADDLE = 3;
