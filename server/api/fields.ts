// What a module asks of fields: team-filtered spheres that bar bodies, stop shots and soak damage. The engine keeps the
// table, moves bodies against it and tells clients; a module raises, feeds and breaks them.
//
// A change takes effect 8 ticks on, so a shot is judged against the field its shooter saw.

import type { FieldRule } from "../../shared/sim/field-flags.ts";

export { FIELD_BAR_IN, FIELD_BAR_OUT, FIELD_DRY, FIELD_FAR, FIELD_HIDDEN, FIELD_RULES, FIELD_SAFE, FIELD_STOP_IN, FIELD_STOP_OUT, OWNER_WORLD, type FieldRule } from "../../shared/sim/field-flags.ts";

/** A field to raise. */
export interface FieldSpec {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Metres. */
  readonly radius: number;
  /** A team, or OWNER_WORLD. */
  readonly owner: number;
  readonly rule: FieldRule;
  /** The permission that passes it, for rule "permission". */
  readonly perm?: string;
  /** FIELD_ bits. */
  readonly flags: number;
  /** Points it soaks before it breaks; Infinity for a field that never does. */
  readonly pool: number;
  /** What it takes of each damage type, by DMG_ number: six shares. */
  readonly takes: readonly number[];
  /** Points it regains a second, 0 for none. */
  readonly regen: number;
  /** The tag its handlers go by (FieldDef.tag). */
  readonly tag: string;
  /** The device it stands for, if any: its fixture's pid. */
  readonly device?: number;
  /** Seconds it charges before it stands, each time it rises. 0 where not given. */
  readonly charge?: number;
  /** Seconds after a blow before its pool regrows. 0 where not given. */
  readonly regenDelay?: number;
  /** Fuel it burns from its device's slots while it charges or stands; out of it, it falls. */
  readonly burn?: { readonly item: string; readonly perHour: number };
  /** The style its shell is drawn in: 0 Tek, 1 the orb's rim, 2 the orb's full shell. */
  readonly look?: number;
  /** When it breaks, its device keeps this share of its health (0 destroys it) and loses the fuel it holds. Unset, nothing. */
  readonly wound?: number;
  /** A body that does not pass, coming into the world inside it (a login, a ghost ending), is set outside it. */
  readonly eject?: boolean;
}

/** "charging" while it rises; "down" while it falls or after it broke. */
export type FieldState = "off" | "charging" | "up" | "down";

/** One field as it is now. */
export interface FieldView extends FieldSpec {
  readonly id: number;
  readonly state: FieldState;
  /** Its radius this tick, which a resize eases toward `radius`. */
  readonly now: number;
  /** Points left in its pool. */
  readonly left: number;
  /** Seconds of fuel left, the pieces in its device counted; Infinity for one that burns none. */
  readonly fuel: number;
}

/** What `set` may change of a raised field. */
export type FieldPatch = Partial<Pick<FieldSpec, "owner" | "rule" | "perm" | "flags" | "pool" | "takes" | "regen" | "regenDelay" | "charge" | "look" | "wound" | "eject">> & {
  /** A new rate or item of fuel, null to burn none. */
  readonly burn?: FieldSpec["burn"] | null;
};

/** Every field on the map. Ids are the table's rows. */
export interface FieldsApi {
  /** Its id, or why it cannot be raised. */
  raise(spec: FieldSpec): number | string;
  /** Takes it down; it stays, to be raised again by `respawn`. */
  lower(id: number, seconds: number): void;
  resize(id: number, radius: number, metresPerSecond: number): void;
  /** Takes `points` from its pool, as by survivor `by` (0 for none). */
  hit(id: number, points: number, by: number): void;
  /** Breaks it at once, as by survivor `by` (0 for none). */
  break(id: number, by: number): void;
  /** Raises a broken or lowered field again after `seconds`. */
  respawn(id: number, seconds: number): void;
  set(id: number, patch: FieldPatch): void;
  remove(id: number): void;
  view(id: number): FieldView | null;
  /** Fields whose shell holds the point. */
  at(x: number, y: number, z: number): readonly FieldView[];
  /** Fields whose middle is within `r` metres of (x, z). */
  near(x: number, z: number, r: number): readonly FieldView[];
}

export interface FieldHandlers {
  raised?(f: FieldView): void;
  lowered?(f: FieldView): void;
  /** Points its pool took this tick, summed, and the last survivor who struck it (0 for none). Once a tick a field. */
  struck?(f: FieldView, points: number, by: number): void;
  broke?(f: FieldView, by: number): void;
  respawned?(f: FieldView): void;
}

/** Hears the fields of one tag. */
export interface FieldDef {
  readonly tag: string;
  readonly on: FieldHandlers;
}
