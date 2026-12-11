// The ambience's rules (assets/source/core/world/sound/ambience.json): what the world sounds like where the ear is, by
// place and hour. The build carries them in the manifest (`ambience`), and client/core/sound/ambience.ts plays them.
//
// - A rule holds where its `when` holds for the facts about the ear and the hour is within its `hours`. The first rule
//   with a bed that holds gives the bed; where none does, the world's own (beach, jungle or grass) plays.
// - Every rule that holds adds its spots: one-shots placed round the ear, each again after `every` seconds, at most `max`
//   of a rule's sounding at once, and the file's `max` of all.
// - Emitters are fixed places the map says hold a sound (a signal, a sign, a unit), the nearest within their range.
//
// `when` reads as the streets' rules do: a list of words holds where the fact is one of them, a pair of numbers where it
// lies between them, both ends in, and a truth where it is that.

import { VERGES } from "../world/streets.ts";
import { KEYS, cueKey } from "./cues.ts";

/** The facts about the ear a rule reads, each worked out once a second (client/core/sound/ambience.ts). */
export const AMBIENCE_FACTS = {
  city: "a street within 32 m or a building within 60 m",
  street: "the type of the nearest street within 32 m (streetTypes), else none",
  kerb: "signed metres to that street's kerb, less than 0 on its carriageway",
  verge: "what lies past that kerb (shared/world/streets.ts VERGES)",
  paved: "the share of nine points within 15 m the ground paves",
  trees: "trees within 30 m",
  sea: "the share of twelve points 30 m out that are over the sea",
  above: "metres the ear is above the ground or the water",
  built: "buildings whose footprint comes within 60 m",
  tall: "the most storeys of those",
  district: "the district of the nearest of those",
} as const;
export type AmbienceFact = keyof typeof AMBIENCE_FACTS;
/** The facts read as words, and those read as numbers. */
const WORD_FACTS = new Set<string>(["street", "verge", "district"]);
const TRUTH_FACTS = new Set<string>(["city"]);

/** From and to, in hours of the day; from past to wraps over midnight. */
export type Hours = readonly [number, number];
export type Band = readonly [number, number];

export interface AmbienceSpot {
  cue: string;
  /** Seconds from one to the next, the least and the most. */
  every: Band;
  /** Metres from the ear, the least and the most. */
  near: number;
  far: number;
  /** Metres above the ground under it, or above the ear with `from` "ear". */
  height?: Band;
  from?: "ground" | "ear";
  hours?: Hours;
  /** Heard only while the ear is this many metres above the ground. */
  above?: Band;
  level?: number;
  /** Seconds it counts against its rule's `max` and the file's. */
  long?: number;
}

export interface AmbienceRule {
  id: string;
  about?: string;
  when?: Readonly<Record<string, unknown>>;
  hours?: Hours;
  /** `{time}` in its cue is day or night by the clock (shared/sim/clock.ts SUNRISE, SUNSET). */
  bed?: { cue: string; level?: number };
  spots?: readonly AmbienceSpot[];
  /** Spots of this rule sounding at once. */
  max?: number;
  enabled?: boolean;
}

/**
 * A kind of fixed place that sounds. `pieces`: the map's statics whose content id matches the expression. `walls`: on a
 * wall of each building whose kind matches `kinds`, one building in `share`, its side the street's with `face` "street",
 * at a storey within `storeys`. `lawns`: on the lawns before the houses of `streets`, one 14 m square in `share`.
 */
export interface AmbienceEmitter {
  id: string;
  cue: string;
  from: "pieces" | "walls" | "lawns";
  pieces?: string;
  kinds?: string;
  face?: "street" | "any";
  storeys?: Band;
  streets?: readonly string[];
  share?: number;
  /** Metres from the ear it is looked for within, and how many of it sound at once. */
  range: number;
  max: number;
  hours?: Hours;
  level?: number;
  /** Metres above the place found that it sounds from. */
  lift?: number;
}

export interface AmbienceRules {
  /** The street types by their number, in the order of tools/mapworld/rules/streets.json. */
  streetTypes: readonly string[];
  /** Spots sounding at once, of every rule. */
  max: number;
  rules: readonly AmbienceRule[];
  emitters: { max: number; list: readonly AmbienceEmitter[] };
}

/** The base rules with a city's over them: its rules first, one with a base rule's id in that one's place. */
export function cityAmbience(base: AmbienceRules, city?: { rules?: readonly AmbienceRule[]; emitters?: readonly AmbienceEmitter[] } | null): AmbienceRules {
  const own = city?.rules ?? [];
  const replaced = new Map(own.filter((r) => base.rules.some((b) => b.id === r.id)).map((r) => [r.id, r]));
  const rules = [...own.filter((r) => !replaced.has(r.id)), ...base.rules.map((r) => replaced.get(r.id) ?? r)].filter((r) => r.enabled !== false);
  const emitters = [...(city?.emitters ?? []), ...base.emitters.list.filter((e) => !city?.emitters?.some((c) => c.id === e.id))];
  return { ...base, rules, emitters: { max: base.emitters.max, list: emitters } };
}

/** `{time}` filled with day and with night: the keys a bed's cue stands for. */
export const bedKeys = (cue: string): [string, string] => [cue.replace("{time}", "day"), cue.replace("{time}", "night")];

const isBand = (v: unknown, lo = -Infinity, hi = Infinity): v is Band => Array.isArray(v) && v.length === 2 && typeof v[0] === "number" && typeof v[1] === "number" && v[0] <= v[1] && v[0] >= lo && v[1] <= hi;
const isHours = (v: unknown): v is Hours => Array.isArray(v) && v.length === 2 && v.every((h) => typeof h === "number" && h >= 0 && h <= 24);

/** What is wrong with the rules: each fault a line naming the rule and the word. */
export function ambienceFaults(r: AmbienceRules): string[] {
  const out: string[] = [];
  const fired = (key: string, loop: boolean, space: string[]): string => {
    const i = KEYS.findIndex((k) => k.key === key);
    if (i < 0) return `${key} is no cue of shared/sound/cues.ts`;
    const c = KEYS[i]!.cue;
    if (c.status !== "fire" && c.status !== "built") return `${key} is not fired (its status is ${c.status})`;
    if (!!c.loop !== loop) return `${key} ${loop ? "does not loop" : "loops"}`;
    if (!space.includes(c.space)) return `${key} is heard ${c.space === "ear" ? "at the ear" : "where it is"}`;
    return "";
  };
  if (!Array.isArray(r.streetTypes) || r.streetTypes.some((t) => typeof t !== "string")) out.push("streetTypes is not a list of names");
  if (!(r.max >= 1)) out.push("max is not 1 or more");
  const ids = new Set<string>();
  for (const rule of r.rules ?? []) {
    const at = `rule "${rule.id}"`;
    if (!rule.id || ids.has(rule.id)) out.push(`${at} is not named once`);
    ids.add(rule.id);
    if (!rule.bed && !rule.spots?.length) out.push(`${at} has no bed and no spots`);
    if (rule.hours !== undefined && !isHours(rule.hours)) out.push(`${at}: hours are not two hours of the day`);
    if (rule.max !== undefined && !(rule.max >= 1)) out.push(`${at}: max is not 1 or more`);
    for (const [k, v] of Object.entries(rule.when ?? {})) {
      if (!(k in AMBIENCE_FACTS)) out.push(`${at} reads "${k}", which is no fact (${Object.keys(AMBIENCE_FACTS).join(", ")})`);
      else if (TRUTH_FACTS.has(k)) {
        if (typeof v !== "boolean") out.push(`${at}: ${k} is true or false`);
      } else if (WORD_FACTS.has(k)) {
        const words = Array.isArray(v) ? v : [v];
        if (!words.every((w) => typeof w === "string")) out.push(`${at}: ${k} is a word or a list of words`);
        const known = k === "street" ? [...r.streetTypes, "none"] : k === "verge" ? [...VERGES] : null;
        for (const w of words) if (known && !known.includes(w as string)) out.push(`${at}: ${k} "${String(w)}" is none of ${known.join(", ")}`);
      } else if (!isBand(v)) out.push(`${at}: ${k} is not a pair of numbers, the least first`);
    }
    if (rule.bed) {
      for (const key of new Set(bedKeys(rule.bed.cue))) {
        const f = fired(key, true, ["ear"]);
        if (f) out.push(`${at}: bed ${f}`);
      }
      if (rule.bed.level !== undefined && !(rule.bed.level > 0 && rule.bed.level <= 2)) out.push(`${at}: its bed's level is not above 0 and at most 2`);
    }
    for (const s of rule.spots ?? []) {
      const sat = `${at} spot ${s.cue}`;
      const f = fired(s.cue, false, ["world"]);
      if (f) out.push(`${sat}: ${f}`);
      if (!isBand(s.every, 0.5)) out.push(`${sat}: every is not a pair of seconds, the least first and at least half a second`);
      if (!(s.near > 0 && s.far >= s.near)) out.push(`${sat}: near is not above 0 and at most far`);
      if (s.height !== undefined && !isBand(s.height)) out.push(`${sat}: height is not a pair of metres, the least first`);
      if (s.above !== undefined && !isBand(s.above)) out.push(`${sat}: above is not a pair of metres, the least first`);
      if (s.hours !== undefined && !isHours(s.hours)) out.push(`${sat}: hours are not two hours of the day`);
      if (s.from !== undefined && s.from !== "ground" && s.from !== "ear") out.push(`${sat}: from is ground or ear`);
      if (s.level !== undefined && !(s.level > 0 && s.level <= 2)) out.push(`${sat}: level is not above 0 and at most 2`);
      if (s.long !== undefined && !(s.long > 0)) out.push(`${sat}: long is not above 0`);
    }
  }
  if (!(r.emitters?.max >= 0)) out.push("emitters.max is not 0 or more");
  const eids = new Set<string>();
  for (const e of r.emitters?.list ?? []) {
    const at = `emitter "${e.id}"`;
    if (!e.id || eids.has(e.id)) out.push(`${at} is not named once`);
    eids.add(e.id);
    const f = fired(e.cue, true, ["world", "body"]);
    if (f) out.push(`${at}: ${f}`);
    if (e.from !== "pieces" && e.from !== "walls" && e.from !== "lawns") out.push(`${at}: from is pieces, walls or lawns`);
    for (const [k, v] of [["pieces", e.pieces], ["kinds", e.kinds]] as const) {
      if (v === undefined) continue;
      try {
        new RegExp(v);
      } catch {
        out.push(`${at}: ${k} is not a regular expression`);
      }
    }
    if (e.from === "pieces" && !e.pieces) out.push(`${at}: pieces names no content`);
    if (e.from === "walls" && !e.kinds) out.push(`${at}: walls name no kinds of building`);
    if (e.from === "lawns" && !e.streets?.length) out.push(`${at}: lawns name no streets`);
    for (const w of e.streets ?? []) if (!r.streetTypes.includes(w)) out.push(`${at}: street "${w}" is none of ${r.streetTypes.join(", ")}`);
    if (!(e.range > 0 && e.range <= 64)) out.push(`${at}: range is not above 0 and at most 64 m`);
    if (!(e.max >= 1)) out.push(`${at}: max is not 1 or more`);
    if (e.share !== undefined && !(e.share > 0 && e.share <= 1)) out.push(`${at}: share is not above 0 and at most 1`);
    if (e.hours !== undefined && !isHours(e.hours)) out.push(`${at}: hours are not two hours of the day`);
    if (e.storeys !== undefined && !isBand(e.storeys, 0)) out.push(`${at}: storeys are not a pair, the least first`);
  }
  return out;
}

/** The rules as the build gives them, without the file's notes, or a throw naming every fault. */
export function checkedAmbience(r: AmbienceRules): AmbienceRules {
  const faults = ambienceFaults(r);
  if (faults.length > 0) throw new Error(`ambience: ${faults.join("; ")}`);
  return { streetTypes: r.streetTypes, max: r.max, rules: r.rules.map((rule) => ({ ...rule, about: undefined })), emitters: r.emitters };
}

/** The number of every cue the rules fire, for a test or the sound board. */
export function ambienceCues(r: AmbienceRules): number[] {
  const out = new Set<number>();
  for (const rule of r.rules) {
    if (rule.bed) for (const k of bedKeys(rule.bed.cue)) out.add(cueKey(k));
    for (const s of rule.spots ?? []) out.add(cueKey(s.cue));
  }
  for (const e of r.emitters.list) out.add(cueKey(e.cue));
  return [...out];
}
