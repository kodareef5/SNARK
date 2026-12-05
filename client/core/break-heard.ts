// What the first frame knows of breaking (break-effects.ts, which comes with the effects): how a session's structure
// rows are listened to, and what a break is heard as.

import type { ClientSession } from "./session.ts";

/** What `BreakSounds.breaking` is asked to sound: pieces gone or broken open, a stage crossed, panes gone, a collapse's rumble, a blow that took a wreck's rung. */
export const HEARD_IMPACT = 0, HEARD_CRACK = 1, HEARD_GLASS = 2, HEARD_RUMBLE = 3, HEARD_BLOW = 4;

export type StructureListener = NonNullable<ClientSession["onStructure"]>;

/** Adds `listener` to those a session tells of its structure rows, after any it tells already. */
export function hearStructures(session: { onStructure: StructureListener | null }, listener: StructureListener): void {
  const before = session.onStructure;
  session.onStructure = !before ? listener : (was, kind, x, y, z, hpWas, hp, cause) => {
    before(was, kind, x, y, z, hpWas, hp, cause);
    listener(was, kind, x, y, z, hpWas, hp, cause);
  };
}
