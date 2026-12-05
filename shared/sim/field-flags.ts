// What a field does, as bits of its row, and who it is for. The server sets them and every client predicts on them.

import { flags } from "../codes.ts";

const fieldFlag = flags();
/** Bodies that do not pass may not cross from outside to inside. */
export const FIELD_BAR_IN = fieldFlag();
/** Bodies that do not pass may not cross from inside to outside, as an arena's wall. */
export const FIELD_BAR_OUT = fieldFlag();
/** Shots and blasts from outside stop at the shell. */
export const FIELD_STOP_IN = fieldFlag();
/** Shots and blasts from inside stop at the shell. */
export const FIELD_STOP_OUT = fieldFlag();
/** Nothing inside is harmed. */
export const FIELD_SAFE = fieldFlag();
/** Clients draw no shell. */
export const FIELD_HIDDEN = fieldFlag();
/** Every session is told of it, however far off. */
export const FIELD_FAR = fieldFlag();
/** Water stays out while it stands: below the sea or a lake its inside is air. */
export const FIELD_DRY = fieldFlag();
/** Bits a row's flags take on the wire, and every flag a row may hold. */
export const FIELD_FLAG_BITS = fieldFlag.count();
export const FIELD_FLAGS_ALL = (1 << FIELD_FLAG_BITS) - 1;
/** Metres past a dry shell's wall, or under a surface, at which a round asks whether there is water. */
export const WET_SKIN = 1 / 256;

/** The owner of a field that belongs to no tribe, as the orb's does. Never team 0, which is nobody's. */
export const OWNER_WORLD = -1;

/** Who passes a field, by the number its row keeps: its owner's tribe, everyone, nobody, or holders of a permission. */
export const FIELD_RULES = ["team", "all", "none", "permission"] as const;
/** Who passes a field, as a word. */
export type FieldRule = (typeof FIELD_RULES)[number];

/** Projectile crossing rules in the form used by the sphere sweep. */
export function projectileBarriers(flags: number): number {
  return (flags & ~(FIELD_BAR_IN | FIELD_BAR_OUT)) | ((flags & FIELD_STOP_IN) ? FIELD_BAR_IN : 0) | ((flags & FIELD_STOP_OUT) ? FIELD_BAR_OUT : 0);
}
