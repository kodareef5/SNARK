// How a record is known as Cast's: the component its bodies carry, and the mark on an animal of a creature role, which
// the game's taming, riding, carrying, opening and claiming all refuse. Kept apart from host.ts so those can import it.

import type { EntityRecord } from "../records.ts";

/** The rec.extra component a Cast body carries: the id of the person it is (server/persist/codec.ts lists it). */
export const COMP_CAST = 90;
/** What an animal's component begins with, before its character's id. */
export const BEAST_MARK = "beast:";
const MARK = new TextEncoder().encode(BEAST_MARK);

/** The component's bytes for a body: a person's character id, or an animal's with its mark. */
export function castTag(id: string, beast: boolean): Uint8Array {
  return new TextEncoder().encode(beast ? BEAST_MARK + id : id);
}

/** Whether a record is an animal of one of Cast's creature roles: nobody's to tame, ride, carry, open or claim. */
export function castBeast(rec: EntityRecord | null | undefined): boolean {
  const tag = rec?.extra.get(COMP_CAST);
  if (!tag || tag.length <= MARK.length) return false;
  for (let k = 0; k < MARK.length; k++) if (tag[k] !== MARK[k]) return false;
  return true;
}
