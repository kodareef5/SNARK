// A mix: which scenes a kind of place plays at an hour, by weight ("beach day", "night street", "market"). Each spot tag
// has a default mix; Cast's filler picks the scenes of the spot it fills from that spot's mix (server/cast/engine.ts).

import type { Catalogue, SpotTag } from "./catalogue.ts";
import { SPOT_TAGS } from "./catalogue.ts";

export interface MixScene {
  scene: string;
  w: number;
  /** Choices held for the whole story when the mix plays it (vibe=party). */
  choices?: Record<string, string>;
  /** A situation of the library (content/cast/situations): checked once the library is in, passed over while it is not. */
  library?: boolean;
}

export interface Mix {
  id: string;
  name: string;
  about: string;
  /** The spot tags it is the default mix of, and its hours (as a scene's); all day when missing. */
  for: SpotTag[];
  hours?: Hours;
  scenes: MixScene[];
}

/** Hours of the game day: [from, to), or a list of them; from above to wraps past midnight, so [21, 4] is the night. */
export type Hours = [number, number] | [number, number][];

/** The spans of hours, one or many, as a list. */
export function spansOf(hours: Hours): [number, number][] {
  return typeof hours[0] === "number" ? [hours as [number, number]] : (hours as [number, number][]);
}

export const inHours = (hours: Hours | undefined, hour: number): boolean => !hours || spansOf(hours).some(([a, b]) => (a <= b ? hour >= a && hour < b : hour >= a || hour < b));

/** Every problem with hours, as lines. */
export function hoursFaults(hours: unknown): string[] {
  const span = (h: unknown) => Array.isArray(h) && h.length === 2 && h.every((x) => typeof x === "number" && x >= 0 && x <= 24) && h[0] !== h[1];
  if (span(hours) || (Array.isArray(hours) && hours.length > 0 && hours.every(span))) return [];
  return ["hours are [from, to) within 0 to 24 (from above to wraps past midnight), or a list of them"];
}

/** The mix of a spot at an hour: the first in the catalogue that is for one of its tags then. */
export function mixFor(mixes: readonly Mix[], tags: readonly string[], hour: number): Mix | null {
  for (const m of mixes) if (inHours(m.hours, hour) && m.for.some((t) => tags.includes(t))) return m;
  return null;
}

/** Every problem with a catalogue's mixes, as lines. */
export function validateMixes(c: Catalogue): string[] {
  const out: string[] = [];
  const scenes = new Map(c.scenes.map((s) => [s.id, s]));
  const ids = new Set<string>();
  for (const m of c.mixes ?? []) {
    const at = `mix ${m.id}`;
    if (!/^[a-z][a-z0-9_]*:[a-z][a-z0-9_]*$/.test(m.id)) out.push(`${at}: an id is namespace:name in lower case`);
    if (ids.has(m.id)) out.push(`${at}: the id is used twice`);
    ids.add(m.id);
    if (!m.for.length || m.for.some((t) => !SPOT_TAGS.includes(t))) out.push(`${at}: for wants known spot tags`);
    if (m.hours !== undefined) out.push(...hoursFaults(m.hours).map((f) => `${at}: ${f}`));
    if (!m.scenes.some((s) => s.w > 0)) out.push(`${at}: needs a scene of weight above 0`);
    for (const e of m.scenes) {
      const sc = scenes.get(e.scene);
      if (!sc) {
        if (!e.library) out.push(`${at}: ${e.scene} is not a scene of the catalogue`);
        continue;
      }
      if (!(e.w >= 0)) out.push(`${at}: ${e.scene} wants a weight of at least 0`);
      for (const [k, v] of Object.entries(e.choices ?? {})) if (!sc.choices?.[k]?.includes(v)) out.push(`${at}: ${e.scene}: ${k}=${v} is not one of its choices`);
    }
  }
  return out;
}
