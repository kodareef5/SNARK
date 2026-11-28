// What Cast keeps of each survivor: its vars (words and numbers a situation set), the scenes it has seen and how deeply
// it took part, the follow-ups due to it, and its luck. The server keeps it on the survivor's record (survivors.ts), so
// it goes with that survivor and a new one starts clean; a test keeps it in a map (KeptSurvivors). What the city knows
// of a player (people's relations and facts) stays in Cast's own save.

import type { SceneIf } from "../../shared/cast/catalogue.ts";
import { TICK_RATE } from "../../shared/coords.ts";

/** A scene to play for a survivor later: when, and the person who comes back in it (`same` role → character id). */
export interface FollowUp {
  scene: string;
  at: number;
  same?: Record<string, string>;
  /** Slots its story begins with: who was killed, where, what was lost. */
  slots?: Record<string, string>;
}

export interface CastMemory {
  vars: Record<string, string | number>;
  /** Scene id → the world tick a story of it last woke near the survivor, and how deeply it took part (PASSED...). */
  seen: Record<string, { t: number; depth: number }>;
  due: FollowUp[];
  /** Luck from -3 to 3, until a world tick; none at 0. */
  luck: { by: number; until: number };
  /** How much of a menace to Cast's people it has been: `v` as of world tick `t`, halving every few hours after. */
  menace: { v: number; t: number };
  /** What each faction thinks of it, by faction id: -STANDING_MOST to STANDING_MOST, 0 where not given. */
  standing: Record<string, number>;
}

/** Kept at most: the oldest seen scene goes first, and a follow-up past this many is not made. */
export const SEEN_MOST = 200, VARS_MOST = 100, DUE_MOST = 20;
/** Seconds a survivor's menace takes to halve, and the most it goes to. */
export const MENACE_HALF_S = 3 * 3600, MENACE_MOST = 20;
/** A faction's standing of a survivor goes no further than this either way; factions kept at most. */
export const STANDING_MOST = 10, FACTIONS_MOST = 32;

export function freshMemory(): CastMemory {
  return { vars: {}, seen: {}, due: [], luck: { by: 0, until: 0 }, menace: { v: 0, t: 0 }, standing: {} };
}

/** Its luck now, 0 once it has run out. */
export function luckNow(m: CastMemory, tick: number): number {
  return m.luck.by !== 0 && tick < m.luck.until ? m.luck.by : 0;
}

/** Its menace at world tick `tick`, ticks `rate` a second. */
export function menaceNow(m: CastMemory, tick: number, rate: number): number {
  const s = Math.max(0, tick - m.menace.t) / rate;
  return m.menace.v * 0.5 ** (s / MENACE_HALF_S);
}

/** Adds to its menace (less below 0), within 0 and MENACE_MOST; what it is now. */
export function addMenace(m: CastMemory, by: number, tick: number, rate: number): number {
  m.menace = { v: Math.min(MENACE_MOST, Math.max(0, menaceNow(m, tick, rate) + by)), t: tick };
  return m.menace.v;
}

/** A var as a condition reads it: luck, menace and `standing:<faction>` are their own; the rest as set. */
export function varOf(m: CastMemory, name: string, tick: number): string | number | undefined {
  if (name.startsWith("standing:")) return m.standing[name.slice(9)] ?? 0;
  return name === "luck" ? luckNow(m, tick) : name === "menace" ? menaceNow(m, tick, TICK_RATE) : m.vars[name];
}

/** A var as a condition reads it, `story.<name>` from the story's own vars. */
export function readVar(m: CastMemory | null, name: string, tick: number, story?: Readonly<Record<string, string | number>>): string | number | undefined {
  if (name.startsWith("story.")) return story?.[name.slice(6)];
  return m ? varOf(m, name, tick) : undefined;
}

/** Whether a scene's condition holds for a survivor: `count` tells what it carries, `chance` is a roll from 0 to 1, and
 * `story` holds the vars of the story it is read in. */
export function meets(c: SceneIf, m: CastMemory, tick: number, hour: number, count: (item: string) => number, chance: () => number, story?: Readonly<Record<string, string | number>>): boolean {
  const get = (k: string) => readVar(m, k, tick, story);
  for (const [k, v] of Object.entries(c.is ?? {})) if (String(get(k) ?? "") !== v) return false;
  for (const [k, v] of Object.entries(c.not ?? {})) if (String(get(k) ?? "") === v) return false;
  for (const [k, v] of Object.entries(c.min ?? {})) if (!(Number(get(k) ?? 0) >= v)) return false;
  for (const [item, n] of Object.entries(c.has ?? {})) if (count(item) < n) return false;
  if (c.hours) {
    const [a, b] = c.hours;
    if (a <= b ? !(hour >= a && hour < b) : !(hour >= a || hour < b)) return false;
  }
  return c.chance === undefined || chance() < c.chance;
}

/** Its record of a scene goes at least this deep; a scene it has no record of is not added. */
export function deepen(m: CastMemory, scene: string, depth: number): boolean {
  const s = m.seen[scene];
  if (!s || s.depth >= depth) return false;
  s.depth = depth;
  return true;
}

/** A scene woke near it now, seen at no depth yet; the oldest record goes past SEEN_MOST. */
export function saw(m: CastMemory, scene: string, tick: number): void {
  m.seen[scene] = { t: tick, depth: 0 };
  const keys = Object.keys(m.seen);
  if (keys.length <= SEEN_MOST) return;
  let oldest = keys[0]!;
  for (const k of keys) if (m.seen[k]!.t < m.seen[oldest]!.t) oldest = k;
  delete m.seen[oldest];
}

/** The survivors as Cast reaches them: their memory, what they carry, and the outcomes it gives them. A name with no
 * survivor in the world now has no memory (null) and nothing happens to it. */
export interface CastSurvivors {
  memory(name: string): CastMemory | null;
  /** Its memory changed: save it. */
  changed(name: string): void;
  count(name: string, item: string): number;
  /** Makes items for it; how many it took. */
  give(name: string, item: string, n: number): number;
  /** Takes items from it, all or none. */
  take(name: string, item: string, n: number): boolean;
  /** Takes every cost and makes every gift, or nothing: "" when done, else what stopped it (`short:<item>`, `full`, `gone`). */
  trade(name: string, cost: Readonly<Record<string, number>>, gives: Readonly<Record<string, number>>): string;
  pin(name: string, x: number, z: number, label: string): void;
  notice(name: string, text: string): void;
}

/** Survivors kept in maps: Cast's own when the host gives none, and the tests'. Everyone has a memory, and bags of items. */
export class KeptSurvivors implements CastSurvivors {
  readonly memories = new Map<string, CastMemory>();
  readonly bags = new Map<string, Map<string, number>>();
  readonly pins: { name: string; x: number; z: number; label: string }[] = [];
  readonly notices: { name: string; text: string }[] = [];

  memory(name: string): CastMemory {
    let m = this.memories.get(name);
    if (!m) this.memories.set(name, (m = freshMemory()));
    return m;
  }
  changed(): void {}
  bag(name: string): Map<string, number> {
    let b = this.bags.get(name);
    if (!b) this.bags.set(name, (b = new Map()));
    return b;
  }
  count(name: string, item: string): number {
    return this.bags.get(name)?.get(item) ?? 0;
  }
  give(name: string, item: string, n: number): number {
    const b = this.bag(name);
    b.set(item, (b.get(item) ?? 0) + n);
    return n;
  }
  take(name: string, item: string, n: number): boolean {
    const b = this.bag(name), has = b.get(item) ?? 0;
    if (has < n) return false;
    b.set(item, has - n);
    return true;
  }
  /** Names whose bags take nothing more. */
  readonly full = new Set<string>();
  trade(name: string, cost: Readonly<Record<string, number>>, gives: Readonly<Record<string, number>>): string {
    for (const [item, n] of Object.entries(cost)) if (this.count(name, item) < n) return `short:${item}`;
    if (Object.keys(gives).length && this.full.has(name)) return "full";
    for (const [item, n] of Object.entries(cost)) this.take(name, item, n);
    for (const [item, n] of Object.entries(gives)) this.give(name, item, n);
    return "";
  }
  pin(name: string, x: number, z: number, label: string): void {
    this.pins.push({ name, x, z, label });
  }
  notice(name: string, text: string): void {
    this.notices.push({ name, text });
  }
}
