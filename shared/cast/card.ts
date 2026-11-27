// Cast's idea cards: a pitch for a situation among the city's people that a player can push somewhere unplanned. A card
// is not a scene: no script, no counts. Writers make many, the checker holds each to the format, a tally of what the
// kept ones need sets what the engine builds next, and a person reads a digest of the best
// (planning/workstreams/cast-cards.md). Cards live one per file, content/cast/cards/<pack>/<name>.json.

import { CAPABILITIES, SPOT_TAGS, type Capability, type SpotTag } from "./catalogue.ts";
import { DENIED_NAMES } from "./card-denied.ts";

/** Place words the spots do not have yet: a card may use them, and each is a wish for the map. */
export const CARD_PLACES = [
  "marina", "river", "wilds", "nightclub", "bar", "gym", "construction", "rooftop", "alley", "hotel", "pool", "diner",
  "gas_station", "motel", "office", "apartment", "hospital", "casino", "market", "stage", "bridge", "jail",
] as const;
export type CardPlace = SpotTag | (typeof CARD_PLACES)[number];
export const PLACES: readonly CardPlace[] = [...SPOT_TAGS, ...CARD_PLACES];

export const TONES = ["wholesome", "comic", "crude", "racy", "political", "dark", "absurd", "obnoxious"] as const;
export type Tone = (typeof TONES)[number];

export const SIZES = ["simple", "medium", "big"] as const;
export type CardSize = (typeof SIZES)[number];

export const REPEATS = ["often", "sometimes", "once"] as const;
export type CardRepeat = (typeof REPEATS)[number];

/** What the engine does not do yet, and a card may still ask for. */
export const PLANNED_NEEDS = [
  "talk", "trade", "give", "shoot", "hunt", "harvest", "mine", "sail", "fly", "ride", "prey", "follow", "carry", "memory",
  "follow_up", "crowd",
] as const;
export type Need = Capability | (typeof PLANNED_NEEDS)[number];
/** The engine's capabilities first: those work today. */
export const NEEDS: readonly Need[] = [...CAPABILITIES, ...PLANNED_NEEDS];
export const needWorks = (n: Need): boolean => (CAPABILITIES as readonly string[]).includes(n);

/**
 * One idea. Real living public figures, real brands, real parties and real faiths are never named: a card invents a
 * stand-in (the mayor, a tech billionaire, the Sunrise Party, a coffee chain, the Church of the Big Wave).
 */
export interface Card {
  /** `<pack>:<name>`, lower snake case; the pack is the theme folder and the file is `<pack>/<name>.json`. */
  id: string;
  name: string;
  /** One or two sentences, with a turn in them. */
  pitch: string;
  /** `who` in plain words; it may name an archetype (`cast:vendor`). */
  roles: { role: string; who: string }[];
  place: CardPlace[];
  /** What the player can do that changes how it ends: two at least. */
  player: string[];
  /** How it goes wrong, or absurd. */
  escalates: string;
  /** Its shape, two to six short lines. */
  beats: string[];
  tone: Tone[];
  size: CardSize;
  repeat: CardRepeat;
  needs: Need[];
  /** Item ids it involves (`core:pistol`). */
  items?: string[];
  /** Sample lines, six at most. */
  lines?: string[];
  /** Hours of the game day, [from, to); from above to wraps past midnight ([22, 4]). */
  hours?: [number, number];
}

/** What the world has, to check a card against; a check is skipped where a set is missing. */
export interface CardKnown {
  items?: ReadonlySet<string>;
  archetypes?: ReadonlySet<string>;
  denied?: readonly string[];
}

const KEYS = new Set(["id", "name", "pitch", "roles", "place", "player", "escalates", "beats", "tone", "size", "repeat", "needs", "items", "lines", "hours"]);
const ID = /^[a-z][a-z0-9_]*:[a-z][a-z0-9_]*$/;
const LINE_MOST = 120;
const BEAT_MOST = 140;
const PITCH_MOST = 320;

/** Words that make a card about someone under age; a racy card may not use them. */
const MINOR_WORDS = [
  "child", "children", "kid", "kids", "kiddie", "teen", "teens", "teenager", "teenagers", "teenage", "preteen", "tween",
  "minor", "minors", "underage", "schoolgirl", "schoolgirls", "schoolboy", "schoolboys", "high schooler", "high school",
  "juvenile", "jailbait", "lolita", "toddler", "little girl", "little boy",
];
const YOUNG_AGE = /\b(1[0-7]|[1-9])[- ](years?[- ]old|yo)\b/;

const str = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
const strs = (v: unknown): v is string[] => Array.isArray(v) && v.every(str);
/** The text as spaced words, twice: as written, then with hyphens split and possessives dropped ("kid-sized", "kid's"). */
const words = (s: string): string => {
  const w = ` ${s.toLowerCase().replace(/[^a-z0-9'é-]+/g, " ")} `;
  return `${w}\n${w.replace(/-/g, " ").replace(/'s?(?= )/g, " ")}`;
};
const has = (text: string, phrase: string): boolean => text.includes(` ${phrase} `);

/** Every sentence a card says, for the word checks. */
function textOf(c: Partial<Card>): string {
  const parts: unknown[] = [c.name, c.pitch, c.escalates, ...(c.beats ?? []), ...(c.player ?? []), ...(c.lines ?? [])];
  for (const r of Array.isArray(c.roles) ? c.roles : []) parts.push(r?.role, r?.who);
  return parts.filter((p): p is string => typeof p === "string").join(" \n ");
}

/** Sentences in a pitch: a stop, a question or a bang followed by a capital or the end, not after Mr or Dr. */
const sentences = (s: string): number => (s.trim().match(/(?<!\b(?:Mr|Mrs|Ms|Dr|St|vs))[.!?]+["')]?(?=\s+["'(]?[A-Z]|\s*$)/g) ?? []).length || 1;

/** Every fault of a card, in plain words; none when it is sound. `file` is its path under the cards folder, when known. */
export function checkCard(card: unknown, known: CardKnown = {}, file?: string): string[] {
  const out: string[] = [];
  if (typeof card !== "object" || card === null || Array.isArray(card)) return ["a card is a JSON object"];
  const c = card as Partial<Card> & Record<string, unknown>;
  for (const k of Object.keys(c)) if (!KEYS.has(k)) out.push(`${k} is not a card field`);

  if (!str(c.id) || !ID.test(c.id)) out.push("id is <pack>:<name> in lower snake case");
  else if (file !== undefined) {
    const parts = file.replace(/\\/g, "/").replace(/\.json$/, "").split("/");
    const want = parts.slice(-2).join(":");
    if (want !== c.id) out.push(`id ${c.id} does not match its file: the file should be ${c.id.replace(":", "/")}.json`);
  }
  if (!str(c.name) || c.name.length > 60) out.push("name is a few words, 60 characters at most");
  if (!str(c.pitch)) out.push("pitch is missing");
  else {
    if (c.pitch.length > PITCH_MOST) out.push(`pitch is ${c.pitch.length} characters; ${PITCH_MOST} at most`);
    if (sentences(c.pitch) > 2) out.push("pitch is one or two sentences");
  }

  if (!Array.isArray(c.roles) || !c.roles.length) out.push("roles needs one role at least");
  else {
    const seen = new Set<string>();
    for (const r of c.roles) {
      if (!r || !str(r.role) || !/^[a-z][a-z0-9_]*$/.test(r.role) || !str(r.who)) {
        out.push("each role is { role: lower_snake, who: plain words }");
        continue;
      }
      if (seen.has(r.role)) out.push(`role ${r.role} is named twice`);
      seen.add(r.role);
      if (known.archetypes) for (const a of r.who.match(/\bcast:[a-z0-9_]+/g) ?? []) if (!known.archetypes.has(a)) out.push(`role ${r.role} names ${a}, which is no archetype`);
    }
  }

  if (!strs(c.place) || !c.place.length) out.push("place needs one place word at least");
  else for (const p of c.place) if (!(PLACES as readonly string[]).includes(p)) out.push(`place ${p} is not a spot tag or a card place`);

  if (!strs(c.player) || c.player.length < 2) out.push("player needs two things at least the player can do that change the outcome");
  else if (new Set(c.player.map((p) => p.trim().toLowerCase())).size !== c.player.length) out.push("player lists the same thing twice");

  if (!str(c.escalates)) out.push("escalates is missing: how it goes wrong or absurd");

  if (!strs(c.beats) || c.beats.length < 2 || c.beats.length > 6) out.push("beats are two to six lines");
  else for (const b of c.beats) if (b.length > BEAT_MOST) out.push(`a beat is ${b.length} characters; ${BEAT_MOST} at most`);

  if (!strs(c.tone) || !c.tone.length) out.push("tone needs one tone at least");
  else {
    for (const t of c.tone) if (!(TONES as readonly string[]).includes(t)) out.push(`tone ${t} is not one of ${TONES.join(", ")}`);
    if (new Set(c.tone).size !== c.tone.length) out.push("tone lists one twice");
  }
  if (!(SIZES as readonly unknown[]).includes(c.size)) out.push(`size is one of ${SIZES.join(", ")}`);
  if (!(REPEATS as readonly unknown[]).includes(c.repeat)) out.push(`repeat is one of ${REPEATS.join(", ")}`);

  if (!strs(c.needs) || !c.needs.length) out.push("needs lists one ability at least");
  else {
    for (const n of c.needs) if (!(NEEDS as readonly string[]).includes(n)) out.push(`need ${n} is not one of the needs`);
    if (new Set(c.needs).size !== c.needs.length) out.push("needs lists one twice");
  }

  if (c.items !== undefined) {
    if (!strs(c.items)) out.push("items is a list of item ids");
    else if (known.items) for (const i of c.items) if (!known.items.has(i)) out.push(`item ${i} is not in the game`);
  }
  if (c.lines !== undefined) {
    if (!strs(c.lines) || c.lines.length > 6) out.push("lines is a list of six lines at most");
    else for (const l of c.lines) if (l.length > LINE_MOST) out.push(`a line is ${l.length} characters; ${LINE_MOST} at most`);
  }
  if (c.hours !== undefined) {
    const h = c.hours as unknown;
    if (!Array.isArray(h) || h.length !== 2 || !h.every((n) => typeof n === "number" && n >= 0 && n <= 24) || h[0] === h[1]) out.push("hours are [from, to) within 0 to 24");
  }

  const text = words(textOf(c));
  if (Array.isArray(c.tone) && c.tone.includes("racy")) {
    const hit = MINOR_WORDS.find((w) => has(text, w)) ?? textOf(c).toLowerCase().match(YOUNG_AGE)?.[0];
    if (hit) out.push(`a racy card may not mention anyone under age ("${hit}")`);
  }
  for (const n of known.denied ?? DENIED_NAMES) if (has(text, n)) out.push(`"${n}" is a real name; invent a stand-in`);
  return out;
}

/** A text's word 3-grams. */
export function shingles(s: string): Set<string> {
  const w = s.toLowerCase().replace(/[^a-z0-9']+/g, " ").trim().split(" ").filter(Boolean);
  const out = new Set<string>();
  for (let i = 0; i + 3 <= w.length; i++) out.add(`${w[i]} ${w[i + 1]} ${w[i + 2]}`);
  return out;
}

export function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (!a.size && !b.size) return 0;
  let both = 0;
  for (const x of a) if (b.has(x)) both++;
  return both / (a.size + b.size - both);
}

/** Pairs of cards whose pitch, escalation and beats overlap at least `threshold`, most alike first. */
export function cardDupes(cards: readonly Card[], threshold = 0.35): { a: string; b: string; score: number }[] {
  const sh = cards.map((c) => shingles([c.pitch, c.escalates, ...c.beats].join(" ")));
  const out: { a: string; b: string; score: number }[] = [];
  for (let i = 0; i < cards.length; i++) for (let j = i + 1; j < cards.length; j++) {
    const score = jaccard(sh[i]!, sh[j]!);
    if (score >= threshold) out.push({ a: cards[i]!.id, b: cards[j]!.id, score });
  }
  return out.sort((x, y) => y.score - x.score);
}

export interface CardTally {
  cards: number;
  needs: Map<string, number>;
  tones: Map<string, number>;
  sizes: Map<string, number>;
  places: Map<string, number>;
}

/** How often each need, tone, size and place comes up, most first. */
export function tallyCards(cards: readonly Card[]): CardTally {
  const count = (pick: (c: Card) => readonly string[]) => {
    const m = new Map<string, number>();
    for (const c of cards) for (const v of new Set(pick(c))) m.set(v, (m.get(v) ?? 0) + 1);
    return new Map([...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
  };
  return { cards: cards.length, needs: count((c) => c.needs), tones: count((c) => c.tone), sizes: count((c) => [c.size]), places: count((c) => c.place) };
}
