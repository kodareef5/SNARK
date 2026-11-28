// Cast's catalogue: who the city's people are and what they do, as data. Archetypes (a kind of person), looks (what one
// wears), scenes (an activity with roles and a short script for each), reaction tables (what a person does when a
// player comes close, stares, waves, talks, shoots). The engine (server/cast) runs any of it; teams add to it here and
// in content/cast without touching the engine. An entry marked `placeholder` stands in for art or behaviour still to
// come: it has its id and works with what exists (planning/workstreams/cast.md).

import { validateMixes, type Mix } from "./mixes.ts";
import { range, specOf, VERB_SPECS, type CheckWith, type VerbSpec } from "./verbs.ts";

/** Persistent and named (a cop with a beat, the gang member who drew on you), or anonymous background, promoted to
 * featured the moment a player engages one. Players are the leads and grunt's bots the second billing. */
export type Tier = "featured" | "extra";

/** What a scene needs of the engine and the world. A scene whose needs are not all met is never cast. */
/** `weapon` draws one; `shoot` fires it. */
export type Capability = "walk" | "drive" | "weapon" | "queue" | "emote" | "speech" | "shoot";
export const CAPABILITIES: readonly Capability[] = ["walk", "drive", "weapon", "queue", "emote", "speech", "shoot"];

/** What a spot is: where a scene may take place, or a person stand. */
export type SpotTag =
  | "sidewalk" | "corner" | "plaza" | "beach" | "park" | "storefront" | "bench" | "parking" | "road" | "landmark" | "spawn"
  | "beat" | "queue" | "cart" | "quiet" | "busy";
export const SPOT_TAGS: readonly SpotTag[] = ["sidewalk", "corner", "plaza", "beach", "park", "storefront", "bench", "parking", "road", "landmark", "spawn", "beat", "queue", "cart", "quiet", "busy"];

/** What a scene is like, for pacing and for the planner: calm and social fill the relax, tense and hostile the peaks. */
export type SceneTag = "calm" | "social" | "tense" | "hostile" | "crowd" | "comic" | "sad" | "busy" | "vehicle";
export const SCENE_TAGS: readonly SceneTag[] = ["calm", "social", "tense", "hostile", "crowd", "comic", "sad", "busy", "vehicle"];

/** A person's leanings, 0 to 1: few on purpose, so a scene's rules can weigh them. */
export interface Traits {
  /** Keeps its head; low panics. */
  calm: number;
  /** Greets, chats, answers. */
  social: number;
  /** Stands its ground, confronts; low gives way. */
  bold: number;
  /** Jokes, dances, plays along. */
  playful: number;
}
export const TRAIT_NAMES: readonly (keyof Traits)[] = ["calm", "social", "bold", "playful"];

/** Whether traits meet a condition: each at least its number, or below it where the number is negative. */
export function traitsFit(t: Traits, cond?: Partial<Record<string, number>>): boolean {
  if (!cond) return true;
  for (const [k, v] of Object.entries(cond)) {
    const own = t[k as keyof Traits];
    if (v! >= 0 ? own < v! : own >= -v!) return false;
  }
  return true;
}

/** What one wears and looks like. `mesh` is the body (the human's until other models come); `wear` is the armour its role
 * needs, over the clothes its population's outfits give. */
export interface Look {
  id: string;
  mesh: string;
  wear: string[];
  /** The population its people are drawn from: a content one by id (content/people), or an admin one by its store id at
   * its latest revision; the city's where not given. */
  population?: string | number;
  placeholder?: boolean;
  /** For an artist: what this look is meant to be once it has its own art. */
  note?: string;
}

/** Keys of lines a person says: a scene step or a reaction names one, and the archetype (or the scene) has lines for it. */
export type LineKey = string;

/** A kind of person. */
export interface Archetype {
  id: string;
  name: string;
  /** The tier a new one of this kind starts at. */
  tier: Tier;
  /** The body's species (content/civilians.ts). */
  species: string;
  /** Whether one runs when hurt or fights back, over its species' own (a cop, a gang member: "defends"). */
  temper?: "flees" | "defends";
  looks: string[];
  /** Ranges each trait is rolled in; missing ones are 0.2 to 0.8. */
  traits?: Partial<Record<keyof Traits, [number, number]>>;
  /** What one carries, and what it holds in hand when a scene says hold. */
  items?: Record<string, number>;
  /** How well one shoots, 0 to 1: its aim's error shrinks with it. 0.2 unless given. */
  aim?: number;
  /** A pool of first names in `names` of the catalogue. */
  names: string;
  lines: Record<LineKey, string[]>;
  /** The reaction table it uses. */
  reactions: string;
  /** Seeds of a life: tags the planner's backstory grows from. */
  wants: string[];
  struggles: string[];
  hopes: string[];
  placeholder?: boolean;
}

/** A role in a scene: who may play it, and how many of them (a range: a crowd of 20 to 60). */
export interface Role {
  role: string;
  archetypes: string[];
  count: [number, number];
  /** A named person of the people store, by id, who plays the first of it when free. */
  person?: number;
}

/** Where a step goes or looks: the scene's place, a free slot about it, another role (its first, or all of them), the
 * player the scene is for, or the way out (where no player is). */
export type Target = "place" | "slot" | "player" | "culprit" | "out" | { role: string } | { spot: SpotTag };

/** One step of a role's script. `when` makes it happen only for a planner's choice (`{ ending: "argue" }`). */
export type Step = (
  | { do: "goto"; to: Target; pace?: "stroll" | "walk" | "run" }
  | { do: "wait"; s: [number, number] }
  | { do: "face"; to: Target }
  | { do: "emote"; emote: string; s?: [number, number] }
  | { do: "say"; line: LineKey }
  | { do: "hold"; item: string }
  /** Join the place's queue and wait to be served; served, go on. */
  | { do: "queue" }
  /** Serve the place's queue for `s` seconds (a vendor). */
  | { do: "serve"; s: [number, number] }
  /** Drive there; out of the car at the end, unless it stays at the wheel (a pick-up); `fast` as police to a call. */
  | { do: "drive"; to: Target; stay?: boolean; fast?: boolean }
  /** Get into another role's car beside its driver, and go where it goes. */
  | { do: "ride"; with: string }
  | { do: "attack"; target: Target }
  /** Shoots at a target with the gun in hand, in bursts, `s` seconds once it fires (unless given, till the target is
   * down or the rounds are gone); `wide` aims to miss. */
  | { do: "shoot"; target: Target; s?: [number, number]; wide?: boolean }
  /** Wait here until every role has reached a sync of the same name (a flash mob's beat, a meeting's handshake). */
  | { do: "sync"; name: string }
  /** Back to step `from` of its own script, a number of times in the range (rolled per body), then on. */
  | { do: "again"; from: number; times: [number, number] }
  | { do: "leave"; pace?: "stroll" | "walk" | "run" | "drive" }
  /** Items made for the story's player (1 unless `n`). */
  | { do: "give"; item: string; n?: number }
  /** Items taken from the story's player, all or none; one who lacks them raises `lacks:<item>`. */
  | { do: "take"; item: string; n?: number }
  /** A word or number kept on the story's player (its vars), for a later scene's `if`. */
  | { do: "set"; name: string; to: string | number }
  | { do: "add"; name: string; by: number }
  /** A scene played for the story's player later, `after` seconds on, its `same` role played by the same person. */
  | { do: "follow_up"; scene: string; after: [number, number]; same?: string }
  /** A pin on the story's player's map, for its team, where the step runs. */
  | { do: "pin"; label: string }
  /** A line to the story's player alone. */
  | { do: "notice"; text: string }
  /** Good (above 0) or bad luck, -3 to 3, for `s` seconds: a roll leans its way. */
  | { do: "luck"; by: number; s: number }
) & { when?: Record<string, string> };

/** The steps that change the game for the story's player: a beat's `then` holds only these. */
export type OutcomeKind = "give" | "take" | "set" | "add" | "follow_up" | "pin" | "notice" | "luck";
export const OUTCOMES: readonly OutcomeKind[] = ["give", "take", "set", "add", "follow_up", "pin", "notice", "luck"];
export type Outcome = Extract<Step, { do: OutcomeKind }>;

/** What the stage raises on a story for its beat to answer. `watched` is a stare; `harassed` is near, stare or bump again
 * and again within a short time, or a blow that did no harm; `left` is the story's players all gone off; `done` every
 * part through its beat's script; `timeout` the beat's `most`. The rest name a role, an option or an item after a colon. */
export const SIGNALS = ["talked", "waved", "watched", "near", "attacked", "harassed", "left", "done", "timeout"] as const;
export const NAMED_SIGNALS = ["died", "killed", "picked", "lacks"] as const;
export type Signal = (typeof SIGNALS)[number] | `${(typeof NAMED_SIGNALS)[number]}:${string}`;

/** A beat to go to by chance: each branch's weight, and which are good or bad for the player, so luck leans the roll. */
export interface Roll {
  roll: Record<string, number>;
  good?: string[];
  bad?: string[];
}
/** Where a signal takes a story: a beat by name, `end` (everyone leaves), or a roll among beats. */
export type Next = string | Roll;
export const END = "end";

/** One part of a situation: a script for each role that has one, where each signal takes it, a time limit, and what it
 * gives as it begins. */
export interface Beat {
  script: Record<string, Step[]>;
  on?: Partial<Record<Signal, Next>>;
  /** Seconds before it raises `timeout`. */
  most?: number;
  then?: Outcome[];
}

/** How often a scene comes back to a player who saw it, by how deeply it took part (see `repeatFactor`). */
export type Repeat = "often" | "sometimes" | "once";
export const REPEATS: readonly Repeat[] = ["often", "sometimes", "once"];

/** Whether a scene may start for a player: its vars (`is`, `not`, at least `min`), what it carries, the hour, a chance. */
export interface SceneIf {
  is?: Record<string, string>;
  not?: Record<string, string>;
  min?: Record<string, number>;
  has?: Record<string, number>;
  /** [from, to) of the game day; from above to wraps past midnight. */
  hours?: [number, number];
  chance?: number;
}

/** How far a player went into a scene: passed by, watched it (came near or stared), or took part. */
export const PASSED = 0, WATCHED = 1, JOINED = 2;

/** Times its cooldown a scene waits before it comes back to a player who went this deep; Infinity for never. */
export function repeatFactor(repeat: Repeat | undefined, depth: number): number {
  if (!repeat || repeat === "often" || depth <= PASSED) return 1;
  if (depth === WATCHED) return 3;
  return repeat === "once" ? Infinity : 10;
}

const NO_STEPS: readonly Step[] = [];
/** The one beat of a scene written with a plain `script`. */
export const MAIN = "main";

/** The beat a story of the scene begins in. */
export function startOf(sc: Scene): string {
  return sc.beats ? sc.start ?? "" : MAIN;
}

/** A role's steps in a beat (the start where none is given): the one way the engine reads a script. */
export function stepsOf(sc: Scene, beat: string | undefined, role: string): readonly Step[] {
  if (!sc.beats) return sc.script?.[role] ?? NO_STEPS;
  return sc.beats[beat ?? sc.start ?? ""]?.script?.[role] ?? NO_STEPS;
}

/** A beat of the scene by name (the start where none is given); a plain scene's script is its one beat. */
export function beatOf(sc: Scene, beat: string | undefined): Beat | undefined {
  return sc.beats ? sc.beats[beat ?? sc.start ?? ""] : { script: sc.script ?? {} };
}

/** Every beat's scripts, a plain scene's one among them. */
export function scriptsOf(sc: Scene): Record<string, Step[]>[] {
  return sc.beats ? Object.values(sc.beats).map((b) => b.script ?? {}) : [sc.script ?? {}];
}

/** One body's option of a choice the scene rolls per body: its weight (1 unless given), and only for one whose traits
 * fit (as a reaction row's `if`). */
export interface EachOption {
  option: string;
  w?: number;
  if?: Partial<Record<keyof Traits, number>>;
}

/** An activity: its roles, where it happens, a script for each role (or beats, each with scripts of its own, that what
 * players do moves it between), and the choices a planner may make in it. */
export interface Scene {
  id: string;
  name: string;
  /** A line about it, for the admin page and the planner. */
  about: string;
  roles: Role[];
  place: { tags: SpotTag[] };
  /** One script for each role; a scene with beats has none. */
  script?: Record<string, Step[]>;
  /** A situation's beats by name, and the one it begins in. */
  beats?: Record<string, Beat>;
  start?: string;
  /** Whether it may start for a player, tested for each when made or woken near it. */
  if?: SceneIf;
  /** How often it comes back to the same player: by its cooldown alone (often) unless given. */
  repeat?: Repeat;
  tags: SceneTag[];
  needs: Capability[];
  /** Relative weight when the caster picks among scenes that fit. */
  weight: number;
  /** Hours of the game day it may start, as [from, to) pairs; all day when missing. */
  hours?: [number, number][];
  /** Seconds before the same scene may start again near the same players. */
  cooldown: number;
  /** Seconds it may run at most before everyone leaves. */
  most: number;
  /** Choices the planner makes (or the rules, at random): each a name and its options, the first the default. */
  choices?: Record<string, string[]>;
  /** Choices made for each body apart, by weight and traits, over the story's: a crowd whose people differ. */
  each?: Record<string, EachOption[]>;
  /** Lines of its own, for the roles that play it, beside their archetypes'. */
  lines?: Record<LineKey, string[]>;
  /** It may start a fight with a player (CastHostility 2). */
  hostile?: boolean;
  /** The vehicles a role that drives may come in (a species each); a compact unless given. */
  vehicles?: string[];
  placeholder?: boolean;
}

/** What a person notices. */
/** `fight`: violence seen near (a brawl, a body falling); `gunshot`: a shot heard; `danger`: a dinosaur hunting near, or
 * the people about running and screaming. */
export type Stimulus = "near" | "stare" | "wave" | "talk" | "attacked" | "gunshot" | "fight" | "danger" | "bumped";
export const STIMULI: readonly Stimulus[] = ["near", "stare", "wave", "talk", "attacked", "gunshot", "fight", "danger", "bumped"];

/** What a person does about it, at once and by rule. */
/** `watch`: keeps back from the trouble, out of harm's way, and looks on (a phone out, a finger pointing). */
export type Response = "ignore" | "glance" | "wave" | "step_aside" | "say" | "flee" | "cower" | "watch" | "fight" | "call_cop";
export const RESPONSES: readonly Response[] = ["ignore", "glance", "wave", "step_aside", "say", "flee", "cower", "watch", "fight", "call_cop"];

/** One row: a stimulus, optionally only for a trait over a threshold, a response and maybe a line. The first row that
 * matches (and passes its chance) answers. */
export interface ReactionRow {
  on: Stimulus;
  /** Only for one whose trait is at least this (`{ bold: 0.6 }`), or below it with a minus (`{ bold: -0.4 }`). */
  if?: Partial<Record<keyof Traits, number>>;
  do: Response;
  line?: LineKey;
  chance?: number;
}

export interface ReactionTable {
  id: string;
  rows: ReactionRow[];
}

export interface Catalogue {
  archetypes: Archetype[];
  looks: Look[];
  scenes: Scene[];
  reactions: ReactionTable[];
  names: Record<string, string[]>;
  /** First names that are a man's (0) or a woman's (1): a person of one is drawn of that sex. */
  sexes?: Record<string, number>;
  /** Which scenes each kind of place plays at each hour (shared/cast/mixes.ts). */
  mixes?: Mix[];
}

/** What the world offers, to check a catalogue against: the emotes, items and species it has. */
export interface Known {
  emotes: ReadonlySet<string>;
  items: ReadonlySet<string>;
  species: ReadonlySet<string>;
  /** The populations a look may name; any where not given. */
  populations?: ReadonlySet<string>;
}

/** Every problem with a catalogue, as lines; none when it is sound. */
export function validateCatalogue(c: Catalogue, known: Known): string[] {
  const out: string[] = [];
  // Each kind has ids of its own: a look and the archetype that wears it may share a name.
  const ids = new Map<string, Set<string>>();
  const unique = (kind: string, id: string) => {
    if (!/^[a-z][a-z0-9_]*:[a-z][a-z0-9_]*$/.test(id)) out.push(`${kind} ${id}: an id is namespace:name in lower case`);
    const of = ids.get(kind) ?? ids.set(kind, new Set()).get(kind)!;
    if (of.has(id)) out.push(`${kind} ${id}: the id is used twice`);
    of.add(id);
  };
  const looks = new Map(c.looks.map((l) => [l.id, l]));
  const archetypes = new Map(c.archetypes.map((a) => [a.id, a]));
  const tables = new Set(c.reactions.map((t) => t.id));
  for (const l of c.looks) {
    unique("look", l.id);
    for (const w of l.wear) if (!known.items.has(w)) out.push(`look ${l.id}: wears ${w}, which is no item`);
    if (typeof l.population === "number" ? !(Number.isSafeInteger(l.population) && l.population >= 1) : l.population !== undefined && known.populations && !known.populations.has(l.population)) out.push(`look ${l.id}: draws from ${l.population}, which is no population`);
  }
  for (const a of c.archetypes) {
    unique("archetype", a.id);
    if (!known.species.has(a.species)) out.push(`archetype ${a.id}: species ${a.species} is not in the content`);
    if (a.temper !== undefined && a.temper !== "flees" && a.temper !== "defends") out.push(`archetype ${a.id}: temper is flees or defends`);
    if (!a.looks.length) out.push(`archetype ${a.id}: needs a look`);
    for (const l of a.looks) if (!looks.has(l)) out.push(`archetype ${a.id}: look ${l} is not in the catalogue`);
    for (const i of Object.keys(a.items ?? {})) if (!known.items.has(i)) out.push(`archetype ${a.id}: carries ${i}, which is no item`);
    if (!c.names[a.names]?.length) out.push(`archetype ${a.id}: name pool ${a.names} is missing or empty`);
    if (!tables.has(a.reactions)) out.push(`archetype ${a.id}: reaction table ${a.reactions} is not in the catalogue`);
    if (a.aim !== undefined && !(a.aim >= 0 && a.aim <= 1)) out.push(`archetype ${a.id}: aim is within 0 to 1`);
    for (const [k, r] of Object.entries(a.traits ?? {})) if (!TRAIT_NAMES.includes(k as keyof Traits) || !range(r) || r![1] > 1) out.push(`archetype ${a.id}: trait ${k} wants a range within 0 to 1`);
  }
  const w: CheckWith = { known, archetypes, scenes: new Map(c.scenes.map((s) => [s.id, s])), steps: [] };
  for (const s of c.scenes) {
    unique("scene", s.id);
    const roles = new Set(s.roles.map((r) => r.role));
    if (!s.roles.length) out.push(`scene ${s.id}: needs a role`);
    if (roles.size !== s.roles.length) out.push(`scene ${s.id}: a role is named twice`);
    if (!s.place.tags.length || s.place.tags.some((t) => !SPOT_TAGS.includes(t))) out.push(`scene ${s.id}: place wants known spot tags`);
    if (s.tags.some((t) => !SCENE_TAGS.includes(t))) out.push(`scene ${s.id}: an unknown scene tag`);
    if (s.needs.some((n) => !CAPABILITIES.includes(n))) out.push(`scene ${s.id}: an unknown capability`);
    if (!(s.weight >= 0) || !(s.cooldown >= 0) || !(s.most > 0)) out.push(`scene ${s.id}: weight and cooldown at least 0, most above 0`);
    for (const h of s.hours ?? []) if (!range(h) || h[1] > 24) out.push(`scene ${s.id}: hours are [from, to) within 0 to 24`);
    for (const [name, opts] of Object.entries(s.each ?? {})) {
      if (!s.choices?.[name]) out.push(`scene ${s.id}: each ${name} is not one of the scene's choices`);
      else for (const o of opts) {
        if (!s.choices[name]!.includes(o.option)) out.push(`scene ${s.id}: each ${name}: ${o.option} is not one of its options`);
        if (o.w !== undefined && !(o.w >= 0)) out.push(`scene ${s.id}: each ${name}: ${o.option} wants a weight of at least 0`);
        for (const [k, v] of Object.entries(o.if ?? {})) if (!TRAIT_NAMES.includes(k as keyof Traits) || !(Math.abs(v!) <= 1)) out.push(`scene ${s.id}: each ${name}: ${o.option} wants traits within -1 to 1`);
      }
      if (!opts.length) out.push(`scene ${s.id}: each ${name} has no options`);
    }
    for (const r of s.roles) {
      if (!range(r.count) || r.count[1] < 1) out.push(`scene ${s.id}: role ${r.role} wants a count range of at least 1`);
      if (!r.archetypes.length) out.push(`scene ${s.id}: role ${r.role} needs an archetype`);
      if (r.person !== undefined && !(Number.isSafeInteger(r.person) && r.person >= 1)) out.push(`scene ${s.id}: role ${r.role} names a person by store id`);
      for (const a of r.archetypes) if (!archetypes.has(a)) out.push(`scene ${s.id}: role ${r.role}: archetype ${a} is not in the catalogue`);
      if (s.beats) continue;
      const steps = s.script?.[r.role];
      if (!steps?.length) {
        out.push(`scene ${s.id}: role ${r.role} has no script`);
        continue;
      }
      if (steps.at(-1)!.do !== "leave") out.push(`scene ${s.id}: role ${r.role}'s script ends with leave (everyone goes where no one is)`);
      out.push(...checkSteps(steps, `scene ${s.id}: role ${r.role}`, s, r, w));
    }
    if (s.beats) out.push(...checkBeats(s, w));
    else if (!s.script) out.push(`scene ${s.id}: needs a script or beats`);
    if (s.beats && s.script) out.push(`scene ${s.id}: has a script or beats, not both`);
    if (s.repeat !== undefined && !REPEATS.includes(s.repeat)) out.push(`scene ${s.id}: repeat is often, sometimes or once`);
    if (s.if) out.push(...checkIf(s.if, known).map((f) => `scene ${s.id}: if: ${f}`));
    for (const spec of Object.values(VERB_SPECS) as VerbSpec[]) if (spec.scene) out.push(...spec.scene(s));
    if (s.hostile && !s.tags.includes("hostile")) out.push(`scene ${s.id}: a hostile scene is tagged hostile`);
    if (s.needs.includes("drive") && !s.tags.includes("vehicle")) out.push(`scene ${s.id}: a scene that drives is tagged vehicle`);
    for (const v of s.vehicles ?? []) if (!known.species.has(v)) out.push(`scene ${s.id}: vehicle ${v} is not in the content`);
  }
  for (const t of c.reactions) {
    unique("reactions", t.id);
    for (const row of t.rows) {
      if (!STIMULI.includes(row.on) || !RESPONSES.includes(row.do)) out.push(`reactions ${t.id}: an unknown stimulus or response (${row.on} → ${row.do})`);
      if (row.do === "say" && !row.line) out.push(`reactions ${t.id}: say needs a line (${row.on})`);
      if (row.chance !== undefined && !(row.chance > 0 && row.chance <= 1)) out.push(`reactions ${t.id}: chance is above 0 and at most 1`);
    }
    for (const a of c.archetypes.filter((a) => a.reactions === t.id)) for (const row of t.rows) if (row.line && !a.lines[row.line]?.length) out.push(`reactions ${t.id}: ${a.id} has no lines for ${row.line}`);
  }
  for (const [k, v] of Object.entries(c.names)) if (!v.length) out.push(`names ${k}: empty`);
  for (const [k, v] of Object.entries(c.sexes ?? {})) if (v !== 0 && v !== 1) out.push(`sexes ${k}: 0 for a man's name, 1 for a woman's`);
  out.push(...validateMixes(c));
  return out;
}

/** Every problem with one role's steps, each after `at` ("scene s: role r"). */
function checkSteps(steps: readonly Step[], at: string, s: Scene, r: Role, w: CheckWith): string[] {
  const out: string[] = [];
  const own: CheckWith = { ...w, steps };
  for (const [i, st] of steps.entries()) {
    const where = `${at}: ${st?.do}`;
    if (!st || typeof st !== "object") {
      out.push(`${at}: a step is not an object`);
      continue;
    }
    for (const [k, v] of Object.entries(st.when ?? {})) if (!s.choices?.[k]?.includes(v)) out.push(`${where}: when ${k}=${v} is not one of the scene's choices`);
    const spec = specOf(st);
    if (!spec) {
      out.push(`${where}: no such step`);
      continue;
    }
    for (const f of spec.check(st, s, r, i, own)) out.push(`${where}: ${f}`);
    if (spec.needs && !s.needs.includes(spec.needs)) out.push(`${where}: the scene needs ${spec.needs}`);
  }
  return out;
}

/** Every problem with a situation's beats: its start, each beat's scripts, signals, next beats, limit and outcomes. */
function checkBeats(s: Scene, w: CheckWith): string[] {
  const out: string[] = [];
  const beats = s.beats!, names = Object.keys(beats);
  if (!names.length) out.push(`scene ${s.id}: beats has no beat`);
  if (!s.start || !Object.hasOwn(beats, s.start)) out.push(`scene ${s.id}: start names one of its beats`);
  const roles = new Map(s.roles.map((r) => [r.role, r]));
  for (const [name, b] of Object.entries(beats)) {
    const at = `scene ${s.id}: beat ${name}`;
    if (name === END) out.push(`${at}: no beat may be called end`);
    if (!b || typeof b.script !== "object" || b.script === null) {
      out.push(`${at}: needs a script, if only {}`);
      continue;
    }
    for (const [role, steps] of Object.entries(b.script)) {
      const r = roles.get(role);
      if (!r) out.push(`${at}: role ${role} is not in the scene`);
      else if (!Array.isArray(steps)) out.push(`${at}: role ${role}'s script is a list of steps`);
      else out.push(...checkSteps(steps, `${at}: role ${role}`, s, r, w));
    }
    for (const [sig, next] of Object.entries(b.on ?? {})) {
      const bad = signalFault(sig, s, w.known);
      if (bad) out.push(`${at}: on ${sig}: ${bad}`);
      out.push(...nextFaults(next, beats).map((f) => `${at}: on ${sig}: ${f}`));
    }
    if (b.most !== undefined && !(b.most > 0)) out.push(`${at}: most is seconds above 0`);
    for (const o of b.then ?? []) {
      if (!OUTCOMES.includes(o?.do)) {
        out.push(`${at}: then: ${o?.do} is not an outcome (${OUTCOMES.join(", ")})`);
        continue;
      }
      for (const f of specOf(o)!.check(o, s, s.roles[0]!, 0, { ...w, steps: [] })) out.push(`${at}: then: ${o.do}: ${f}`);
    }
  }
  return out;
}

function signalFault(sig: string, s: Scene, known: Known): string | null {
  if ((SIGNALS as readonly string[]).includes(sig)) return null;
  const colon = sig.indexOf(":"), kind = sig.slice(0, colon), arg = sig.slice(colon + 1);
  if (colon < 0 || !(NAMED_SIGNALS as readonly string[]).includes(kind)) return `no such signal (${[...SIGNALS, ...NAMED_SIGNALS.map((k) => `${k}:…`)].join(", ")})`;
  if ((kind === "died" || kind === "killed") && !s.roles.some((r) => r.role === arg)) return `role ${arg} is not in the scene`;
  if (kind === "picked" && !/^[a-z][a-z0-9_]*$/.test(arg)) return "an option is a word in lower case";
  if (kind === "lacks" && !known.items.has(arg)) return `${arg} is no item`;
  return null;
}

function nextFaults(next: unknown, beats: Record<string, Beat>): string[] {
  const beat = (n: string) => (n === END || Object.hasOwn(beats, n) ? [] : [`${n} is not one of its beats or end`]);
  if (typeof next === "string") return beat(next);
  const r = next as Roll;
  if (!r || typeof r !== "object" || !r.roll || typeof r.roll !== "object") return ["goes to a beat, end, or a roll"];
  const out: string[] = [];
  const branches = Object.entries(r.roll);
  if (!branches.length || !branches.some(([, wt]) => wt > 0)) out.push("a roll needs a branch of weight above 0");
  for (const [n, wt] of branches) {
    out.push(...beat(n));
    if (!(typeof wt === "number" && wt >= 0)) out.push(`roll ${n} wants a weight of at least 0`);
  }
  for (const n of [...(r.good ?? []), ...(r.bad ?? [])]) if (!Object.hasOwn(r.roll, n)) out.push(`${n} is marked good or bad but is no branch of the roll`);
  for (const n of r.good ?? []) if (r.bad?.includes(n)) out.push(`${n} is both good and bad`);
  return out;
}

function checkIf(c: SceneIf, known: Known): string[] {
  const out: string[] = [];
  for (const k of ["is", "not"] as const) for (const [v, x] of Object.entries(c[k] ?? {})) if (typeof x !== "string") out.push(`${k} ${v} wants a word`);
  for (const [v, x] of Object.entries(c.min ?? {})) if (typeof x !== "number" || !Number.isFinite(x)) out.push(`min ${v} wants a number`);
  for (const [item, n] of Object.entries(c.has ?? {})) {
    if (!known.items.has(item)) out.push(`has ${item}, which is no item`);
    if (!(Number.isInteger(n) && n >= 1)) out.push(`has ${item} wants a whole number of at least 1`);
  }
  const h = c.hours;
  if (h !== undefined && !(Array.isArray(h) && h.length === 2 && h.every((x) => typeof x === "number" && x >= 0 && x <= 24))) out.push("hours are [from, to) within 0 to 24");
  if (c.chance !== undefined && !(c.chance > 0 && c.chance <= 1)) out.push("chance is above 0 and at most 1");
  return out;
}
