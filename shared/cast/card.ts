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

/** Round one's sizes, then format 2's: a micro-interaction (two people, seconds), a local encounter (a few people, a few
 * minutes), a group event, a spectacle. */
export const SIZES = ["simple", "medium", "big"] as const;
export const SIZES_2 = ["micro", "local", "group", "spectacle"] as const;
export type CardSize = (typeof SIZES)[number] | (typeof SIZES_2)[number];

/** What makes a card work, beyond its tone: the mechanism a family of encounters shares. */
export const MECHANISMS = [
  "transferable-authority", "conflicting-objectives", "literal-rule", "hidden-information", "mistaken-identity",
  "economic-exploitation", "learned-behavior", "social-obligation", "ownership-dispute", "institutional-conflict",
  "physical-chain-reaction", "persistent-investigation", "competing-services", "role-substitution", "engine-parody",
  "relationship-development", "timing-dependency", "activity-interruption", "competent-npc", "luck",
] as const;
export type Mechanism = (typeof MECHANISMS)[number];

/** Kinds of item a card may wish for that the game does not have yet. */
export const ITEM_KINDS = ["prop", "tool", "consumable", "wearable", "weapon", "document", "trophy", "charm", "tame_gear", "vehicle_part", "structure", "pet"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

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
  /** How it goes wrong, or absurd (round one; format 2 has could_go). */
  escalates?: string;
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

  // Format 2: a situation people live in, not a sketch with a set ending.
  format?: 2;
  /** Where it could go: one illustration, not a required ending (format 2's in place of `escalates`). */
  could_go?: string;
  mechanisms?: Mechanism[];
  /** What each role wants for itself, apart from the player. */
  npc_objectives?: { role: string; wants: string }[];
  /** How it resolves when no player touches it. */
  without_player?: string;
  /** What an unrelated event nearby does to it. */
  interruptions?: string[];
  /** Roles other people could play, and who. */
  transferable_roles?: string[];
  /** What changes in the world afterwards. */
  persistent_effects?: string[];
  /** Other ways the same premise turns up. */
  natural_variations?: string[];
  /** When it ends without its own ending. */
  failure_conditions?: string[];
  /** Other encounters that gain from building this one. */
  reusable_mechanics?: string[];
  /** What its people do when the player is a menace, and what follows later. */
  if_hostile?: { harassed: string; attacked: string; killed: string; after?: string };
  /** What taking part can be worth: an item, money, a favour, information, access, a recurring ally, good or bad luck. */
  worth?: string[];
  /** Items it needs that the game does not have, each with what it is for. */
  new_items?: { name: string; kind: ItemKind; why: string }[];
}

/** What the world has, to check a card against; a check is skipped where a set is missing. */
export interface CardKnown {
  items?: ReadonlySet<string>;
  archetypes?: ReadonlySet<string>;
  denied?: readonly string[];
}

const KEYS = new Set([
  "id", "name", "pitch", "roles", "place", "player", "escalates", "beats", "tone", "size", "repeat", "needs", "items", "lines", "hours",
  "format", "could_go", "mechanisms", "npc_objectives", "without_player", "interruptions", "transferable_roles", "persistent_effects",
  "natural_variations", "failure_conditions", "reusable_mechanics", "if_hostile", "worth", "new_items",
]);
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
  const parts: unknown[] = [c.name, c.pitch, c.escalates, c.could_go, c.without_player, ...(c.beats ?? []), ...(c.player ?? []), ...(c.lines ?? []), ...(c.worth ?? [])];
  for (const o of Array.isArray(c.npc_objectives) ? c.npc_objectives : []) parts.push(o?.wants);
  if (c.if_hostile && typeof c.if_hostile === "object") parts.push(...Object.values(c.if_hostile));
  for (const r of Array.isArray(c.roles) ? c.roles : []) parts.push(r?.role, r?.who);
  return parts.filter((p): p is string => typeof p === "string").join(" \n ");
}

/** Sentences in a pitch: a stop, a question or a bang followed by a capital or the end, not after Mr or Dr. */
const sentences = (s: string): number => (s.trim().match(/(?<!\b(?:Mr|Mrs|Ms|Dr|St|vs))[.!?]+["')]?(?=\s+["'(]?[A-Z]|\s*$)/g) ?? []).length || 1;

/** Every fault of a card, in plain words; none when it is sound. `file` is its path under the cards folder, when known;
 * `strict` holds it to format 2. */
export function checkCard(card: unknown, known: CardKnown = {}, file?: string, strict = false): string[] {
  const out: string[] = [];
  if (typeof card !== "object" || card === null || Array.isArray(card)) return ["a card is a JSON object"];
  const c = card as Partial<Card> & Record<string, unknown>;
  for (const k of Object.keys(c)) if (!KEYS.has(k)) out.push(`${k} is not a card field`);
  const two = c.format === 2;
  if (c.format !== undefined && !two) out.push("format is 2, or left out for a round-one card");
  if (strict && !two) out.push("format 2 is wanted: set format to 2 and fill its fields");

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

  if (two) {
    if (c.escalates !== undefined) out.push("a format 2 card has could_go, not escalates");
    if (!str(c.could_go)) out.push("could_go is missing: where it could go, one illustration and not a set ending");
    checkTwo(c, out);
  } else if (!str(c.escalates)) out.push("escalates is missing: how it goes wrong or absurd");

  if (!strs(c.beats) || c.beats.length < 2 || c.beats.length > 6) out.push("beats are two to six lines");
  else for (const b of c.beats) if (b.length > BEAT_MOST) out.push(`a beat is ${b.length} characters; ${BEAT_MOST} at most`);

  if (!strs(c.tone) || !c.tone.length) out.push("tone needs one tone at least");
  else {
    for (const t of c.tone) if (!(TONES as readonly string[]).includes(t)) out.push(`tone ${t} is not one of ${TONES.join(", ")}`);
    if (new Set(c.tone).size !== c.tone.length) out.push("tone lists one twice");
  }
  const sizes: readonly string[] = two ? SIZES_2 : SIZES;
  if (!sizes.includes(c.size as string)) out.push(`size is one of ${sizes.join(", ")}`);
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

/** Format 2's own fields. */
function checkTwo(c: Partial<Card>, out: string[]): void {
  const roles = new Set(Array.isArray(c.roles) ? c.roles.map((r) => r?.role) : []);
  if (!strs(c.mechanisms) || !c.mechanisms.length) out.push("mechanisms needs one at least");
  else for (const m of c.mechanisms) if (!(MECHANISMS as readonly string[]).includes(m)) out.push(`mechanism ${m} is not one of ${MECHANISMS.join(", ")}`);
  if (!Array.isArray(c.npc_objectives) || !c.npc_objectives.every((o) => o && str(o.role) && str(o.wants))) out.push("npc_objectives is a list of { role, wants }");
  else for (const r of roles) if (r && !c.npc_objectives.some((o) => o.role === r)) out.push(`npc_objectives says nothing of what ${r} wants`);
  if (!str(c.without_player)) out.push("without_player is missing: how it resolves when no player touches it");
  const list = (k: keyof Card, least: number, what: string) => {
    const v = c[k];
    if (!strs(v) || v.length < least) out.push(`${k} needs ${least} at least: ${what}`);
  };
  list("interruptions", 1, "what an unrelated event does to it");
  list("persistent_effects", 1, "what changes in the world afterwards");
  list("natural_variations", 2, "other ways the premise turns up");
  list("failure_conditions", 1, "when it ends without its own ending");
  list("reusable_mechanics", 1, "what else gains from building this");
  list("worth", 1, "what taking part can gain, cost or bring by luck");
  if (c.transferable_roles !== undefined && !strs(c.transferable_roles)) out.push("transferable_roles is a list of plain lines");
  const h = c.if_hostile;
  if (!h || typeof h !== "object" || !str(h.harassed) || !str(h.attacked) || !str(h.killed) || (h.after !== undefined && !str(h.after))) out.push("if_hostile is { harassed, attacked, killed, after? }: what its people do when the player is a menace");
  if (c.new_items !== undefined && (!Array.isArray(c.new_items) || !c.new_items.every((i) => i && str(i.name) && str(i.why) && (ITEM_KINDS as readonly string[]).includes(i.kind)))) {
    out.push(`new_items is a list of { name, kind, why }, kind one of ${ITEM_KINDS.join(", ")}`);
  }
}

/** Items the cards wish for, by name: the kinds given, why each card wants it, and which cards; most wanted first. */
export function wishedItems(cards: readonly Card[]): { name: string; kinds: string[]; uses: { card: string; why: string }[] }[] {
  const by = new Map<string, { name: string; kinds: Set<string>; uses: { card: string; why: string }[] }>();
  for (const c of cards) for (const i of c.new_items ?? []) {
    const key = i.name.trim().toLowerCase();
    const e = by.get(key) ?? by.set(key, { name: i.name.trim(), kinds: new Set(), uses: [] }).get(key)!;
    e.kinds.add(i.kind);
    e.uses.push({ card: c.id, why: i.why });
  }
  return [...by.values()].map((e) => ({ name: e.name, kinds: [...e.kinds], uses: e.uses })).sort((a, b) => b.uses.length - a.uses.length || a.name.localeCompare(b.name));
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
  const sh = cards.map((c) => shingles([c.pitch, c.escalates ?? c.could_go ?? "", ...c.beats].join(" ")));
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
  mechanisms: Map<string, number>;
}

/** How often each need, tone, size and place comes up, most first. */
export function tallyCards(cards: readonly Card[]): CardTally {
  const count = (pick: (c: Card) => readonly string[]) => {
    const m = new Map<string, number>();
    for (const c of cards) for (const v of new Set(pick(c))) m.set(v, (m.get(v) ?? 0) + 1);
    return new Map([...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
  };
  return { cards: cards.length, needs: count((c) => c.needs), tones: count((c) => c.tone), sizes: count((c) => [c.size]), places: count((c) => c.place), mechanisms: count((c) => c.mechanisms ?? []) };
}
