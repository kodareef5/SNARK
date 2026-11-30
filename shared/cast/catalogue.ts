// Cast's catalogue: who the city's people are and what they do, as data. Archetypes (a kind of person), looks (what one
// wears), scenes (an activity with roles and a short script for each), reaction tables (what a person does when a
// player comes close, stares, waves, talks, shoots). The engine (server/cast) runs any of it; teams add to it here and
// in content/cast without touching the engine. An entry marked `placeholder` stands in for art or behaviour still to
// come: it has its id and works with what exists (planning/workstreams/cast.md).

import { hoursFaults, validateMixes, type Hours, type Mix } from "./mixes.ts";
import { range, specOf, VERB_SPECS, type CheckWith, type VerbSpec } from "./verbs.ts";

/** Persistent and named (a cop with a beat, the gang member who drew on you), or anonymous background, promoted to
 * featured the moment a player engages one. Players are the leads and grunt's bots the second billing. */
export type Tier = "featured" | "extra";

/** What a scene needs of the engine and the world. A scene whose needs are not all met is never cast. */
/** `weapon` draws one; `shoot` fires it. `follow` walks after someone; `carry` takes, hands over, drops and picks up
 * items; `harvest` gathers from trees, rocks and bushes; `hunt` hunts wild creatures and butchers them; `sail` takes a
 * boat over the water; `fly` flies a helicopter. */
/** `creature` casts animals as roles (Role.creature). */
export type Capability = "walk" | "drive" | "weapon" | "queue" | "emote" | "speech" | "shoot" | "follow" | "carry" | "harvest" | "hunt" | "sail" | "fly" | "creature" | "mount";
export const CAPABILITIES: readonly Capability[] = ["walk", "drive", "weapon", "queue", "emote", "speech", "shoot", "follow", "carry", "harvest", "hunt", "sail", "fly", "creature", "mount"];

/** Whom a follower walks after: the story's player, whoever holds an item in hand, or another role's first body. */
export type Leader = "player" | "holder" | { role: string };
/** What a worker gathers: a tree's wood, a rock's stone, a bush's fiber, or a rock that bears ore. */
export type Material = "wood" | "stone" | "fiber" | "metal";
export const MATERIALS: readonly Material[] = ["wood", "stone", "fiber", "metal"];

/** What a spot is: where a scene may take place, or a person stand. `shore` is dry ground by deep water, `marina` a hard
 * edge there (a quay, a dock's foot) a boat comes alongside, `helipad` a map's own place for a helicopter. */
export type SpotTag =
  | "sidewalk" | "corner" | "plaza" | "beach" | "park" | "storefront" | "bench" | "parking" | "road" | "landmark" | "spawn"
  | "beat" | "queue" | "cart" | "quiet" | "busy" | "shore" | "marina" | "helipad";
export const SPOT_TAGS: readonly SpotTag[] = ["sidewalk", "corner", "plaza", "beach", "park", "storefront", "bench", "parking", "road", "landmark", "spawn", "beat", "queue", "cart", "quiet", "busy", "shore", "marina", "helipad"];

/** What a scene is like, for pacing and for the planner: calm and social fill the relax, tense and hostile the peaks. */
export type SceneTag = "calm" | "social" | "tense" | "hostile" | "crowd" | "comic" | "sad" | "busy" | "vehicle";
export const SCENE_TAGS: readonly SceneTag[] = ["calm", "social", "tense", "hostile", "crowd", "comic", "sad", "busy", "vehicle"];

/** Kinds of humour a scene may have, each of which a world can switch off (CastTonesOff). */
export const TONES = ["wholesome", "comic", "crude", "racy", "political", "dark", "absurd", "obnoxious"] as const;
export type Tone = (typeof TONES)[number];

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

/** One line of a person's bag. */
export interface BagLine {
  item: string;
  n: [number, number];
  chance?: number;
}

/** Keys of lines a person says: a scene step or a reaction names one, and the archetype (or the scene) has lines for it. */
export type LineKey = string;

/**
 * One choice of what a person does next when its part ends, by the hour [from, to) (from above to wraps past midnight)
 * and by weight: a scene by id, or a scene from the mix of a spot near with one of `tags`, or with neither, home (it
 * leaves).
 */
export interface RoutineEntry {
  hours: [number, number];
  w: number;
  scene?: string;
  tags?: SpotTag[];
}

/** How a faction's people take another's: they take part in scenes with friends, glare at the wary, and avoid or clash
 * with the hostile. */
export type Stance = "hostile" | "wary" | "friendly";
export const STANCES: readonly Stance[] = ["hostile", "wary", "friendly"];

/** A side people are on: the police, a crew, the vendors. A player's standing with it rises and falls with what it does
 * to its people (server/cast/menace.ts). */
export interface Faction {
  id: string;
  name: string;
  /** How its people take another faction's, by its id; none where not given. */
  stances?: Record<string, Stance>;
  /** It takes harm to anyone as harm to it, at half (the police). */
  guards?: boolean;
  /** A scene its people and a hostile faction's play when they meet (two crews on one corner). */
  clash?: string;
}

/** How one faction takes another's people: the stance of either toward the other, the worse of the two. */
export function stanceOf(c: Catalogue, a: string | undefined, b: string | undefined): Stance | null {
  if (!a || !b || a === b) return null;
  const fa = c.factions?.find((f) => f.id === a), fb = c.factions?.find((f) => f.id === b);
  const x = fa?.stances?.[b], y = fb?.stances?.[a];
  for (const s of ["hostile", "wary", "friendly"] as const) if (x === s || y === s) return s;
  return null;
}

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
  /** How well one fights hand to hand, 0 to 1: `fight_well` squares up at 0.5 and over, and backs off below. 0.3 unless given. */
  skill?: number;
  /** A small bag rolled for each one as it comes in, beside `items`: each line's count in its range, with its chance (1 unless
   * given). What it hands over when robbed, and part of what it drops when killed. */
  bag?: BagLine[];
  /** A pool of first names in `names` of the catalogue. */
  names: string;
  lines: Record<LineKey, string[]>;
  /** The reaction table it uses. */
  reactions: string;
  /** The exchange of the catalogue's (`exchanges`) it offers when no beat it is in offers one. */
  talk?: string;
  /** Seeds of a life: tags the planner's backstory grows from. */
  wants: string[];
  struggles: string[];
  hopes: string[];
  /** What one does when its part ends, rather than leave: none, and it leaves as its script says. */
  routine?: RoutineEntry[];
  /** The side it is on, of the catalogue's factions. */
  faction?: string;
  placeholder?: boolean;
}

/** An animal a role is played by: one of the species, Cast's own and tame unless `tame` is false (then wild in manner:
 * it flees), of a level in the range, by a name of its own (a named pet) or one of the pets' names. */
export interface CreatureRole {
  species: string[];
  tame?: boolean;
  level?: [number, number];
  /** The role whose people it belongs to: it goes to their side, and their reactions command it. */
  owner?: string;
  name?: string;
}

/** The archetype id that stands for an animal of a species in a creature role: `beast:<namespace>_<name>`. */
export function beastId(species: string): string {
  return `beast:${species.replace(":", "_")}`;
}
export const isBeast = (archetype: string): boolean => archetype.startsWith("beast:");
/** The archetype of the content's every animal of a role is made from, with the role's species. */
export const BEAST_TEMPLATE = "cast:beast";
/** The reaction tables a tame animal and a wild one answer by. */
export const PET_REACTIONS = "cast:pet", WILD_REACTIONS = "cast:beast";
/** The archetypes a role is played by: its own, or for a creature role, one for each of its species. */
export function kindsOf(r: Role): readonly string[] {
  return r.creature ? r.creature.species.map(beastId) : r.archetypes;
}

/** A role in a scene: who may play it, and how many of them (a range: a crowd of 20 to 60). */
export interface Role {
  role: string;
  /** Empty for a creature role. */
  archetypes: string[];
  /** Played by an animal, not a person. */
  creature?: CreatureRole;
  count: [number, number];
  /** A named person of the people store, by id, who plays the first of it when free. */
  person?: number;
  /** What one of the people about must be and carry to be taken into it (minted people are not asked). */
  wants?: { traits?: Partial<Record<keyof Traits, number>>; carries?: Record<string, number> };
  /** The vehicles this role comes in, over the scene's (a jet ski beside a police launch). */
  vehicles?: string[];
}

/** Where a step goes or looks: the scene's place, a free slot about it, another role (its first, or all of them), the
 * player the scene is for, the way out (where no player is), or the nearest wild creature (nobody's, none of Cast's). */
export type Target = "place" | "slot" | "player" | "culprit" | "out" | "wild" | { role: string } | { spot: SpotTag };

/** What an owner tells its animal: to follow it, stay where it is, or go for a target. */
export type Order = "follow" | "stay" | "attack";
export const ORDERS: readonly Order[] = ["follow", "stay", "attack"];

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
  /** Get into another role's car, boat or helicopter beside its driver, and go where it goes. */
  | { do: "ride"; with: string }
  /** At the helm of a boat: over the water to as near a target as it comes, ashore at the end where land is beside it,
   * unless it stays at the helm; `fast` as police to a call. */
  | { do: "sail"; to: Target; stay?: boolean; fast?: boolean }
  /** At the controls of a helicopter: up over everything on the way, across, and over the target; with `land` down on
   * it (or the clear ground nearest it) and out, unless it stays at the controls; with `hover` held over it so many
   * seconds; with `round` once round it so many metres out first. */
  | { do: "fly"; to: Target; land?: boolean; stay?: boolean; hover?: [number, number]; round?: number }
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
  /** A word or number kept on the story's player (its vars), for a later scene's `if`; with `scope: "story"`, kept on
   * the story alone, and read as `story.<name>`. */
  | { do: "set"; name: string; to: string | number; scope?: "story" }
  | { do: "add"; name: string; by: number; scope?: "story" }
  /** A scene played for the story's player later, `after` seconds on, its `same` role played by the same person. */
  | { do: "follow_up"; scene: string; after: [number, number]; same?: string }
  /** A pin on the story's player's map, for its team: where the step runs, or at the nearest landmark, wild creature or
   * loot about it (`{where}` in the label is its name). */
  | { do: "pin"; label: string; at?: PinAt }
  /** A line to the story's player alone. */
  | { do: "notice"; text: string }
  /** Good (above 0) or bad luck, -3 to 3, for `s` seconds: a roll leans its way. */
  | { do: "luck"; by: number; s: number }
  /** Walks after a leader `keep` metres off (3 unless given), looking again each second, for a time in `until`; stops
   * when the leader is out of reach or stands idle. A `holder` is whoever holds `item` in hand, and may change. */
  | { do: "follow"; whom: Leader; item?: string; until?: [number, number]; keep?: number }
  /** Takes an item it carries into its hand and walks it to a target; with `hand`, gives it there to that role's body
   * or to the player (`hand: "player"`), bag to bag. */
  | { do: "carry"; item: string; n?: number; to: Target; hand?: string }
  /** Picks up a bag lying within `r` metres (12 unless given), only `item` from it if one is named. */
  | { do: "pick_up"; item?: string; r?: number }
  /** Lets an item it carries fall at its feet (all of it unless `n`). */
  | { do: "drop"; item: string; n?: number }
  /** Walks to the nearest node of a material and works it, `n` swings at most or until it is used up. */
  | { do: "harvest"; material: Material; n?: number }
  /** Harvest with a pick in hand: stone, or the ore of a metal-bearing rock. Without a pick it gives up. */
  | { do: "mine"; material?: "stone" | "metal"; n?: number }
  /** Finds a wild creature (of `kinds` if given) within `r` metres, stalks it and brings it down with what it holds. */
  | { do: "hunt"; kinds?: string[]; r?: number }
  /** Butchers the nearest carcass into its bag, `n` blows at most. */
  | { do: "butcher"; n?: number }
  /** An animal stands by a place or a role (`at`, the place unless given) for a time, and drives off whoever comes within
   * `r` metres (8 unless given) and is not of its story: a wild creature, one of Cast's people, a survivor (warned off, and
   * bitten only in a hostile scene), a survivor's tame only with `tames`. */
  | { do: "guard"; at?: Target; r?: number; s?: [number, number]; tames?: boolean }
  /** An animal's own call: a roar, a bark, a squawk. */
  | { do: "sound" }
  /** An animal takes a bag lying within `r` metres (12 unless given), only `item` from it if named, and brings it to a
   * role's first body, into its bag. */
  | { do: "fetch"; item?: string; r?: number; to: string }
  /** An owner tells a creature role's animals what to do over their own steps, for `s` seconds (30 unless given). */
  | { do: "command"; whom: string; order: Order; target?: Target; s?: [number, number] }
  /** Gets on an animal of a creature role of the scene (`on`), saddling it from what the rider carries if it wears no
   * saddle; walking, following and leaving then take the animal with the rider on it. */
  | { do: "mount"; on: string }
  /** Gets off its animal and stands beside it; the animal goes on with its own steps. */
  | { do: "dismount" }
  /** The story's player's menace up (or down, below 0), as the city sees it. */
  | { do: "menace"; by: number }
  /** What is said of the story's player here and in the regions about, up or down (a story printed, a lie put right). */
  | { do: "rumour"; by: number }
) &{ when?: Record<string, string> };

/** Where a pin goes: here, or the nearest of a kind about the person (none found, the player is told so). */
export type PinAt = "here" | "landmark" | "safe_landmark" | "wild" | "loot";
export const PIN_ATS: readonly PinAt[] = ["here", "landmark", "safe_landmark", "wild", "loot"];

/** The steps that change the game for the story's player: a beat's `then` holds only these. */
export type OutcomeKind = "give" | "take" | "set" | "add" | "follow_up" | "pin" | "notice" | "luck" | "menace" | "rumour";
export const OUTCOMES: readonly OutcomeKind[] = ["give", "take", "set", "add", "follow_up", "pin", "notice", "luck", "menace", "rumour"];
export type Outcome = Extract<Step, { do: OutcomeKind }>;

/** What the stage raises on a story for its beat to answer. `watched` is a stare; `harassed` is near, stare or bump again
 * and again within a short time, or a blow that did no harm; `left` is the story's players all gone off; `done` every
 * part through its beat's script; `timeout` the beat's `most`; `player_killed` one of its people killed a player;
 * `boarded` a survivor sat down in one of its vehicles. The rest name a role, an option or an item after a colon;
 * `attacked:<role>` and `harassed:<role>` are tried before the plain ones; `fed:<role>` is a survivor feeding its animal. */
export const SIGNALS = ["talked", "waved", "watched", "near", "attacked", "harassed", "left", "done", "timeout", "player_killed", "boarded"] as const;
export const NAMED_SIGNALS = ["died", "killed", "picked", "lacks", "attacked", "harassed", "fed"] as const;
export type Signal = (typeof SIGNALS)[number] | `${(typeof NAMED_SIGNALS)[number]}:${string}`;

/** A var a roll leans on as it leans on luck: its good branches by 1.5 to the power of the var times `per` (1 unless
 * given), its bad ones the other way. */
export interface Lean {
  var: string;
  per?: number;
}
/** A beat to go to by chance: each branch's weight, and which are good or bad for the player, so luck (and a var) lean
 * the roll. */
export interface Roll {
  roll: Record<string, number>;
  good?: string[];
  bad?: string[];
  lean?: Lean;
}
/** One branch of a choice by what the lead player is and carries, and the hour: the first whose `if` holds is taken. */
export interface Branch {
  if?: SceneIf;
  to: Next;
  then?: Outcome[];
}
/** Where a signal takes a story: a beat by name, `end` (everyone leaves), a roll among beats, or the first branch that
 * fits (none fits, and the signal goes unanswered). */
export type Next = string | Roll | Branch[];
/** A signal's way on with outcomes of its own, given before the beat's: one beat answers several signals each its way. */
export interface Way {
  to: Next;
  then?: Outcome[];
}
export const END = "end";

/** Every beat (or end) a way could lead to. */
export function leavesOf(next: Next | Way): string[] {
  if (typeof next === "string") return [next];
  if (Array.isArray(next)) return next.flatMap((b) => leavesOf(b.to));
  if ("roll" in next) return Object.keys(next.roll);
  return leavesOf(next.to);
}

/** One part of a situation: a script for each role that has one, where each signal takes it, a time limit, and what it
 * gives as it begins. */
export interface Beat {
  script: Record<string, Step[]>;
  on?: Partial<Record<Signal, Next | Way>>;
  /** Seconds before it raises `timeout`. */
  most?: number;
  then?: Outcome[];
  /** The exchange of the scene's (`exchanges`) each role offers a player who talks to one of it in this beat. */
  talk?: Record<string, string>;
}

/** One answer a player may pick in a talk: shown only if its `if` holds, paid with `cost` for `gives` (never the
 * model's), then its outcomes, a `picked:<signal>` on the story, and on to node `to` (none: the talk ends). */
export interface TalkOption {
  label: string;
  if?: SceneIf;
  cost?: Record<string, number>;
  gives?: Record<string, number>;
  then?: Outcome[];
  signal?: string;
  to?: string;
  /** What it gives comes out of the speaker's own bag and what it costs goes into it: goods it gathered. */
  stock?: boolean;
  /** Where it goes by chance, after its outcomes: a node of the exchange (the talk goes on there), or a beat of the
   * scene or end (the story moves, and the talk goes on to `to` if given). Good and bad lean as a beat's roll does. */
  roll?: Record<string, number>;
  good?: string[];
  bad?: string[];
  lean?: Lean;
}
/** What the person says (a line key, so the planner and the pools vary it), and the answers offered. */
export interface TalkNode {
  line: LineKey;
  options: TalkOption[];
}
/** A conversation: its nodes by name, the one it opens at, and lines of its own beside the speaker's. */
export interface Exchange {
  start: string;
  nodes: Record<string, TalkNode>;
  lines?: Record<LineKey, string[]>;
}
/** Answers a node offers at most, one for each of the keys 1 to 4. */
export const TALK_OPTIONS_MOST = 4;
/** Characters of an answer's label at most. */
export const TALK_LABEL_MOST = 48;

/** How often a scene comes back to a player who saw it, by how deeply it took part (see `repeatFactor`). */
export type Repeat = "often" | "sometimes" | "once";
export const REPEATS: readonly Repeat[] = ["often", "sometimes", "once"];

/** Whether a scene may start for a player: its vars (`is`, `not`, at least `min`), what it carries, the hour, a chance.
 * A var named `story.<name>` is the story's own (set with `scope: "story"`). */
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
  /** Its kinds of humour: a world that switches one off never plays it. */
  tone?: Tone[];
  tags: SceneTag[];
  needs: Capability[];
  /** Relative weight when the caster picks among scenes that fit. */
  weight: number;
  /** Hours of the game day it may start: [from, to), or a list of them; from above to wraps past midnight ([21, 4]).
   * All day when missing. */
  hours?: Hours;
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
  /** Its conversations by name, which its beats' `talk` offer. */
  exchanges?: Record<string, Exchange>;
  /** It may start a fight with a player (CastHostility 2). */
  hostile?: boolean;
  /** The vehicles a role that drives, sails or flies may come in (a species each); a compact, a launch or a helicopter
   * unless given. */
  vehicles?: string[];
  /** People passing time (idling, a crowd about): one may be taken from it for another scene at any step, and one
   * whose part ended may join a story of it near. */
  idle?: boolean;
  /** Items its people of a role are given as they come in (a medic's kit, a guide's flag), beside their archetype's;
   * burned with the body as its clothes are. */
  props?: Record<string, Record<string, number>>;
  placeholder?: boolean;
}

/** What a person notices. */
/** `fight`: violence seen near (a brawl, a body falling); `gunshot`: a shot heard; `danger`: a dinosaur hunting near, or
 * the people about running and screaming; `harassed`: a player near or staring again and again, or a blow that did no harm. */
export type Stimulus = "near" | "stare" | "wave" | "talk" | "attacked" | "gunshot" | "fight" | "danger" | "bumped" | "harassed";
export const STIMULI: readonly Stimulus[] = ["near", "stare", "wave", "talk", "attacked", "gunshot", "fight", "danger", "bumped", "harassed"];

/** What a person does about it, at once and by rule. */
/** `watch`: keeps back from the trouble, out of harm's way, and looks on (a phone out, a finger pointing). `beg`: kneels
 * and pleads. `bargain`: hands the player something from its bag to be left alone. `surrender`: hands up, and drops what
 * it holds and carries. `play_dead`: falls and lies still, and slips away once the player looks away or goes. `call_friend`:
 * a friend (two more, for a gang member) comes to its side. `film`: films it, which the city hears of. `fight_well`:
 * squares up if it can fight (its skill, or its aim with a gun in hand), else backs off. `run_to_cop`: runs to the nearest
 * officer, who comes for the player. `heel`: an animal runs to its owner's side and stays by it a while. `sound`: an
 * animal gives its call at the player. */
export type Response = "ignore" | "glance" | "wave" | "step_aside" | "say" | "flee" | "cower" | "watch" | "fight" | "call_cop"
  | "beg" | "bargain" | "surrender" | "play_dead" | "call_friend" | "film" | "fight_well" | "run_to_cop" | "heel" | "sound";
export const RESPONSES: readonly Response[] = ["ignore", "glance", "wave", "step_aside", "say", "flee", "cower", "watch", "fight", "call_cop",
  "beg", "bargain", "surrender", "play_dead", "call_friend", "film", "fight_well", "run_to_cop", "heel", "sound"];

/** One row: a stimulus, optionally only for a trait over a threshold, a response and maybe a line. The first row that
 * matches (and passes its chance) answers. */
export interface ReactionRow {
  on: Stimulus;
  /** Only for one whose trait is at least this (`{ bold: 0.6 }`), or below it with a minus (`{ bold: -0.4 }`). */
  if?: Partial<Record<keyof Traits, number>>;
  do: Response;
  line?: LineKey;
  chance?: number;
  /** Only toward a player known here as a menace of at least this much (server/cast/menace.ts). */
  menace?: number;
  /** Only toward a player whose standing with its faction is at least this, or at most it where below 0. */
  standing?: number;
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
  /** Conversations any person may offer, by id; an archetype's `talk` names one. */
  exchanges?: Record<string, Exchange>;
  /** Which scenes each kind of place plays at each hour (shared/cast/mixes.ts). */
  mixes?: Mix[];
  /** The sides people are on, and how each takes the others. */
  factions?: Faction[];
}

/** The exchange a person offers: its beat's for its role, else its archetype's; with its id and its scene where it is one's. */
export function exchangeFor(c: Catalogue, sc: Scene | undefined, beat: string | undefined, role: string, a: Archetype): { id: string; ex: Exchange; scene: Scene | null } | null {
  const own = sc ? beatOf(sc, beat)?.talk?.[role] : undefined;
  const ex = own !== undefined ? sc!.exchanges?.[own] : undefined;
  if (ex) return { id: own!, ex, scene: sc! };
  const def = a.talk !== undefined ? c.exchanges?.[a.talk] : undefined;
  return def ? { id: a.talk!, ex: def, scene: null } : null;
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
    if (a.talk !== undefined && !c.exchanges?.[a.talk]) out.push(`archetype ${a.id}: talk ${a.talk} is not one of the catalogue's exchanges`);
    if (a.aim !== undefined && !(a.aim >= 0 && a.aim <= 1)) out.push(`archetype ${a.id}: aim is within 0 to 1`);
    if (a.skill !== undefined && !(a.skill >= 0 && a.skill <= 1)) out.push(`archetype ${a.id}: skill is within 0 to 1`);
    for (const l of a.bag ?? []) {
      if (!known.items.has(l?.item)) out.push(`archetype ${a.id}: its bag holds ${l?.item}, which is no item`);
      if (!range(l?.n) || !Number.isInteger(l.n[0]) || !Number.isInteger(l.n[1])) out.push(`archetype ${a.id}: its bag's ${l?.item} wants a range of whole numbers`);
      if (l?.chance !== undefined && !(l.chance > 0 && l.chance <= 1)) out.push(`archetype ${a.id}: its bag's ${l.item} has a chance above 0 and at most 1`);
    }
    for (const [k, r] of Object.entries(a.traits ?? {})) if (!TRAIT_NAMES.includes(k as keyof Traits) || !range(r) || r![1] > 1) out.push(`archetype ${a.id}: trait ${k} wants a range within 0 to 1`);
    if (a.faction !== undefined && !c.factions?.some((f) => f.id === a.faction)) out.push(`archetype ${a.id}: faction ${a.faction} is not one of the catalogue's`);
    for (const e of a.routine ?? []) {
      const at = `archetype ${a.id}: routine`;
      if (!Array.isArray(e?.hours) || e.hours.length !== 2 || !e.hours.every((h) => typeof h === "number" && h >= 0 && h <= 24)) out.push(`${at}: hours are [from, to) within 0 to 24`);
      if (!(typeof e?.w === "number" && e.w >= 0)) out.push(`${at}: a weight of at least 0`);
      if (e?.tags?.some((t) => !SPOT_TAGS.includes(t))) out.push(`${at}: an unknown spot tag`);
      // A scene with no role it may play is passed over as it walks on, so a kind made from another's keeps its routine.
      if (e?.scene !== undefined && !c.scenes.some((s) => s.id === e.scene)) out.push(`${at}: ${e.scene} is not a scene of the catalogue`);
    }
  }
  const factions = new Set<string>();
  for (const f of c.factions ?? []) {
    unique("faction", f.id);
    factions.add(f.id);
  }
  for (const f of c.factions ?? []) {
    for (const [o, st] of Object.entries(f.stances ?? {})) {
      if (!factions.has(o) || o === f.id) out.push(`faction ${f.id}: a stance toward ${o}, which is no other faction`);
      if (!STANCES.includes(st)) out.push(`faction ${f.id}: stance ${st} is hostile, wary or friendly`);
    }
    if (f.clash !== undefined && !c.scenes.some((s) => s.id === f.clash)) out.push(`faction ${f.id}: clash ${f.clash} is not a scene of the catalogue`);
  }
  const w: CheckWith = { known, archetypes, scenes: new Map(c.scenes.map((s) => [s.id, s])), steps: [] };
  for (const [id, ex] of Object.entries(c.exchanges ?? {})) {
    unique("exchange", id);
    const speakers = c.archetypes.filter((a) => a.talk === id);
    out.push(...checkExchange(ex, `exchange ${id}`, NO_SCENE, speakers.map((a) => [a, null]), w));
  }
  for (const s of c.scenes) {
    unique("scene", s.id);
    const roles = new Set(s.roles.map((r) => r.role));
    if (!s.roles.length) out.push(`scene ${s.id}: needs a role`);
    if (roles.size !== s.roles.length) out.push(`scene ${s.id}: a role is named twice`);
    if (!s.place.tags.length || s.place.tags.some((t) => !SPOT_TAGS.includes(t))) out.push(`scene ${s.id}: place wants known spot tags`);
    if (s.tags.some((t) => !SCENE_TAGS.includes(t))) out.push(`scene ${s.id}: an unknown scene tag`);
    if (s.needs.some((n) => !CAPABILITIES.includes(n))) out.push(`scene ${s.id}: an unknown capability`);
    if (!(s.weight >= 0) || !(s.cooldown >= 0) || !(s.most > 0)) out.push(`scene ${s.id}: weight and cooldown at least 0, most above 0`);
    for (const t of s.tone ?? []) if (!(TONES as readonly string[]).includes(t)) out.push(`scene ${s.id}: tone ${t} is not one of ${TONES.join(", ")}`);
    if (s.hours !== undefined) out.push(...hoursFaults(s.hours).map((f) => `scene ${s.id}: ${f}`));
    for (const [role, items] of Object.entries(s.props ?? {})) {
      if (!roles.has(role)) out.push(`scene ${s.id}: props: role ${role} is not in the scene`);
      if (!items || typeof items !== "object") out.push(`scene ${s.id}: props: ${role} is items and counts`);
      else for (const [item, n] of Object.entries(items)) if (!known.items.has(item) || !(Number.isInteger(n) && n >= 1)) out.push(`scene ${s.id}: props: ${role} gets ${item}, a whole number of an item`);
    }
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
      if (r.creature !== undefined) out.push(...creatureFaults(c, s, r, known));
      else if (!r.archetypes.length) out.push(`scene ${s.id}: role ${r.role} needs an archetype`);
      if (r.person !== undefined && !(Number.isSafeInteger(r.person) && r.person >= 1)) out.push(`scene ${s.id}: role ${r.role} names a person by store id`);
      for (const a of r.archetypes) if (!archetypes.has(a)) out.push(`scene ${s.id}: role ${r.role}: archetype ${a} is not in the catalogue`);
      for (const [k, v] of Object.entries(r.wants?.traits ?? {})) if (!TRAIT_NAMES.includes(k as keyof Traits) || !(Math.abs(v!) <= 1)) out.push(`scene ${s.id}: role ${r.role} wants traits within -1 to 1`);
      for (const [item, n] of Object.entries(r.wants?.carries ?? {})) if (!known.items.has(item) || !(Number.isInteger(n) && n >= 1)) out.push(`scene ${s.id}: role ${r.role} wants ${item} carried, a whole number of an item`);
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
    out.push(...checkSceneTalk(s, w));
    if (s.beats && s.script) out.push(`scene ${s.id}: has a script or beats, not both`);
    if (s.repeat !== undefined && !REPEATS.includes(s.repeat)) out.push(`scene ${s.id}: repeat is often, sometimes or once`);
    if (s.if) out.push(...checkIf(s.if, known).map((f) => `scene ${s.id}: if: ${f}`));
    for (const spec of Object.values(VERB_SPECS) as VerbSpec[]) if (spec.scene) out.push(...spec.scene(s));
    if (s.hostile && !s.tags.includes("hostile")) out.push(`scene ${s.id}: a hostile scene is tagged hostile`);
    if (s.needs.some((n) => n === "drive" || n === "sail" || n === "fly") && !s.tags.includes("vehicle")) out.push(`scene ${s.id}: a scene that drives, sails or flies is tagged vehicle`);
    for (const v of [...(s.vehicles ?? []), ...s.roles.flatMap((r) => r.vehicles ?? [])]) if (!known.species.has(v)) out.push(`scene ${s.id}: vehicle ${v} is not in the content`);
  }
  for (const t of c.reactions) {
    unique("reactions", t.id);
    for (const row of t.rows) {
      if (!STIMULI.includes(row.on) || !RESPONSES.includes(row.do)) out.push(`reactions ${t.id}: an unknown stimulus or response (${row.on} → ${row.do})`);
      if (row.do === "say" && !row.line) out.push(`reactions ${t.id}: say needs a line (${row.on})`);
      if (row.chance !== undefined && !(row.chance > 0 && row.chance <= 1)) out.push(`reactions ${t.id}: chance is above 0 and at most 1`);
      if (row.menace !== undefined && !(row.menace > 0)) out.push(`reactions ${t.id}: menace is above 0`);
      if (row.standing !== undefined && !(Number.isFinite(row.standing) && row.standing !== 0)) out.push(`reactions ${t.id}: standing is a number other than 0`);
    }
    for (const a of c.archetypes.filter((a) => a.reactions === t.id)) for (const row of t.rows) if (row.line && !a.lines[row.line]?.length) out.push(`reactions ${t.id}: ${a.id} has no lines for ${row.line}`);
  }
  for (const [k, v] of Object.entries(c.names)) if (!v.length) out.push(`names ${k}: empty`);
  for (const [k, v] of Object.entries(c.sexes ?? {})) if (v !== 0 && v !== 1) out.push(`sexes ${k}: 0 for a man's name, 1 for a woman's`);
  out.push(...validateMixes(c));
  return out;
}

/** Animals of one creature role at most: a pack, not a herd. */
export const CREATURES_MOST = 6;

/** Every problem with a creature role: its species, level, owner and name, and what a creature role may not have. */
function creatureFaults(c: Catalogue, s: Scene, r: Role, known: Known): string[] {
  const at = `scene ${s.id}: role ${r.role}`, cr = r.creature!, out: string[] = [];
  if (!cr || typeof cr !== "object") return [`${at}: creature is { species, tame?, level?, owner?, name? }`];
  if (!s.needs.includes("creature")) out.push(`${at}: a scene with a creature role needs creature`);
  if (r.archetypes?.length) out.push(`${at}: a creature role names no archetypes, only species`);
  if (!Array.isArray(cr.species) || !cr.species.length) out.push(`${at}: a creature role names its species`);
  for (const sp of Array.isArray(cr.species) ? cr.species : []) if (!known.species.has(sp)) out.push(`${at}: species ${sp} is not in the content`);
  if (cr.tame !== undefined && typeof cr.tame !== "boolean") out.push(`${at}: tame is true or false`);
  if (cr.level !== undefined && !(range(cr.level, 1) && Number.isInteger(cr.level[0]) && Number.isInteger(cr.level[1]) && cr.level[1] <= 300)) out.push(`${at}: level is a range of whole numbers from 1 to 300`);
  if (cr.owner !== undefined) {
    const o = s.roles.find((x) => x.role === cr.owner);
    if (!o || o === r || o.creature) out.push(`${at}: its owner ${cr.owner} is another role of the scene, of people`);
  }
  if (cr.name !== undefined && !(typeof cr.name === "string" && cr.name.trim() && cr.name.length <= 24)) out.push(`${at}: name is words, 24 characters at most`);
  if (r.person !== undefined || r.wants !== undefined || r.vehicles !== undefined || s.props?.[r.role]) out.push(`${at}: a creature role has no person, wants, vehicles or props`);
  if (Array.isArray(r.count) && r.count[1] > CREATURES_MOST) out.push(`${at}: ${CREATURES_MOST} animals of a role at most`);
  if (!c.archetypes.some((a) => a.id === BEAST_TEMPLATE)) out.push(`${at}: creature roles need the archetype ${BEAST_TEMPLATE} to be made from`);
  for (const t of [PET_REACTIONS, WILD_REACTIONS]) if (!c.reactions.some((x) => x.id === t)) out.push(`${at}: creature roles need the reaction table ${t}`);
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
    if (r.creature && !spec.beast) out.push(`${where}: an animal does not ${st.do}`);
    if (!r.creature && spec.beast === "only") out.push(`${where}: only a creature role may ${st.do}`);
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
      out.push(...wayFaults(next, s, w).map((f) => `${at}: on ${sig}: ${f}`));
    }
    if (b.most !== undefined && !(b.most > 0)) out.push(`${at}: most is seconds above 0`);
    out.push(...outcomeFaults(b.then, s, w).map((f) => `${at}: ${f}`));
  }
  return out;
}

/** Every problem with a list of outcomes, each after "then: ". */
function outcomeFaults(then: unknown, s: Scene, w: CheckWith): string[] {
  if (then === undefined) return [];
  if (!Array.isArray(then)) return ["then is a list of outcomes"];
  const out: string[] = [];
  for (const o of then as Outcome[]) {
    if (!OUTCOMES.includes(o?.do)) {
      out.push(`then: ${o?.do} is not an outcome (${OUTCOMES.join(", ")})`);
      continue;
    }
    for (const f of specOf(o)!.check(o, s, s.roles[0] ?? { role: "", archetypes: [], count: [1, 1] }, 0, { ...w, steps: [] })) out.push(`then: ${o.do}: ${f}`);
  }
  return out;
}

function signalFault(sig: string, s: Scene, known: Known): string | null {
  if ((SIGNALS as readonly string[]).includes(sig)) return null;
  const colon = sig.indexOf(":"), kind = sig.slice(0, colon), arg = sig.slice(colon + 1);
  if (colon < 0 || !(NAMED_SIGNALS as readonly string[]).includes(kind)) return `no such signal (${[...SIGNALS, ...NAMED_SIGNALS.map((k) => `${k}:…`)].join(", ")})`;
  if (kind !== "picked" && kind !== "lacks" && !s.roles.some((r) => r.role === arg)) return `role ${arg} is not in the scene`;
  if (kind === "fed" && !s.roles.some((r) => r.role === arg && r.creature)) return `role ${arg} is not a creature role`;
  if (kind === "picked" && !/^[a-z][a-z0-9_]*$/.test(arg)) return "an option is a word in lower case";
  if (kind === "lacks" && !known.items.has(arg)) return `${arg} is no item`;
  return null;
}

/** Every problem with a signal's way: a next, or `{ to, then }`. */
function wayFaults(way: unknown, s: Scene, w: CheckWith): string[] {
  if (way && typeof way === "object" && !Array.isArray(way) && "to" in way) {
    const v = way as Way;
    return [...nextFaults(v.to, s, w), ...outcomeFaults(v.then, s, w)];
  }
  return nextFaults(way, s, w);
}

function nextFaults(next: unknown, s: Scene, w: CheckWith): string[] {
  const beats = s.beats ?? {};
  const beat = (n: string) => (n === END || Object.hasOwn(beats, n) ? [] : [`${n} is not one of its beats or end`]);
  if (typeof next === "string") return beat(next);
  if (Array.isArray(next)) {
    if (!next.length) return ["a list of branches needs a branch"];
    const out: string[] = [];
    for (const [i, br] of (next as Branch[]).entries()) {
      const at = `branch ${i + 1}`;
      if (!br || typeof br !== "object" || !("to" in br)) {
        out.push(`${at} is { if, to }`);
        continue;
      }
      if (br.if !== undefined) out.push(...checkIf(br.if, w.known).map((f) => `${at}: if: ${f}`));
      out.push(...nextFaults(br.to, s, w).map((f) => `${at}: ${f}`), ...outcomeFaults(br.then, s, w).map((f) => `${at}: ${f}`));
    }
    return out;
  }
  const r = next as Roll;
  if (!r || typeof r !== "object" || !r.roll || typeof r.roll !== "object") return ["goes to a beat, end, a roll, or a list of branches"];
  return rollFaults(r, beat);
}

/** Every problem with a roll, each of its branches checked by `name`. */
function rollFaults(r: Roll, name: (n: string) => string[]): string[] {
  const out: string[] = [];
  const branches = Object.entries(r.roll);
  if (!branches.length || !branches.some(([, wt]) => wt > 0)) out.push("a roll needs a branch of weight above 0");
  for (const [n, wt] of branches) {
    out.push(...name(n));
    if (!(typeof wt === "number" && wt >= 0)) out.push(`roll ${n} wants a weight of at least 0`);
  }
  for (const n of [...(r.good ?? []), ...(r.bad ?? [])]) if (!Object.hasOwn(r.roll, n)) out.push(`${n} is marked good or bad but is no branch of the roll`);
  for (const n of r.good ?? []) if (r.bad?.includes(n)) out.push(`${n} is both good and bad`);
  const l = r.lean;
  if (l !== undefined && (!l || typeof l.var !== "string" || !l.var || (l.per !== undefined && !Number.isFinite(l.per)))) out.push("lean is { var, per? }: a var's name and a number");
  return out;
}

/** A scene no outcome of a catalogue's exchange can name a role of. */
const NO_SCENE: Scene = { id: "", name: "", about: "", roles: [], place: { tags: [] }, tags: [], needs: [], weight: 0, cooldown: 0, most: 1 };

/** Every problem with a scene's exchanges and its beats' talk. */
function checkSceneTalk(s: Scene, w: CheckWith): string[] {
  const out: string[] = [];
  const offered = new Map<string, Role[]>();
  for (const [name, b] of Object.entries(s.beats ?? {})) {
    for (const [role, id] of Object.entries(b?.talk ?? {})) {
      const r = s.roles.find((x) => x.role === role);
      if (!r) out.push(`scene ${s.id}: beat ${name}: talk: role ${role} is not in the scene`);
      else if (r.creature) out.push(`scene ${s.id}: beat ${name}: talk: role ${role} is an animal, which does not talk`);
      else if (!s.exchanges?.[id]) out.push(`scene ${s.id}: beat ${name}: talk: ${id} is not one of the scene's exchanges`);
      else offered.set(id, [...(offered.get(id) ?? []), r]);
    }
  }
  for (const [id, ex] of Object.entries(s.exchanges ?? {})) {
    const roles = offered.get(id);
    if (!roles) {
      out.push(`scene ${s.id}: exchange ${id} is offered in no beat`);
      continue;
    }
    const speakers: [Archetype, Scene][] = [];
    for (const r of roles) for (const a of r.archetypes) if (w.archetypes.has(a)) speakers.push([w.archetypes.get(a)!, s]);
    out.push(...checkExchange(ex, `scene ${s.id}: exchange ${id}`, s, speakers, w));
  }
  return out;
}

/** The signal a picked answer of a scene's exchange raises is one a beat of the scene listens for. */
function listened(s: Scene, signal: string): boolean {
  return Object.values(s.beats ?? {}).some((b) => b?.on?.[`picked:${signal}` as Signal] !== undefined);
}

/** Every problem with one exchange: its nodes and answers, what they cost and give, their outcomes and signals, and a
 * line for each node from every speaker's pools. */
function checkExchange(ex: Exchange, at: string, s: Scene, speakers: [Archetype, Scene | null][], w: CheckWith): string[] {
  const out: string[] = [];
  if (!ex || typeof ex.nodes !== "object" || ex.nodes === null) return [`${at}: needs nodes`];
  if (!Object.hasOwn(ex.nodes, ex.start)) out.push(`${at}: start names one of its nodes`);
  const items = (what: string, m: unknown): string[] => {
    if (m === undefined) return [];
    if (!m || typeof m !== "object") return [`${what} is items and counts`];
    return Object.entries(m).flatMap(([item, n]) => [
      ...(w.known.items.has(item) ? [] : [`${what} ${item}, which is no item`]),
      ...(Number.isInteger(n) && (n as number) >= 1 ? [] : [`${what} ${item} wants a whole number of at least 1`]),
    ]);
  };
  for (const [name, node] of Object.entries(ex.nodes)) {
    const where = `${at}: node ${name}`;
    if (!node || !Array.isArray(node.options)) {
      out.push(`${where}: needs options`);
      continue;
    }
    if (typeof node.line !== "string") out.push(`${where}: line is a line key`);
    else for (const [a, sc] of speakers) if (!(a.lines[node.line]?.length || sc?.lines?.[node.line]?.length || ex.lines?.[node.line]?.length)) out.push(`${where}: ${a.id} has no lines for ${node.line}`);
    if (node.options.length < 1 || node.options.length > TALK_OPTIONS_MOST) out.push(`${where}: has 1 to ${TALK_OPTIONS_MOST} options`);
    for (const [i, o] of node.options.entries()) {
      const opt = `${where}: option ${i + 1}`;
      if (typeof o?.label !== "string" || !o.label.trim() || o.label.length > TALK_LABEL_MOST) out.push(`${opt}: label is words, ${TALK_LABEL_MOST} characters at most`);
      if (!o || typeof o !== "object") continue;
      out.push(...items("costs", o.cost).map((f) => `${opt}: ${f}`), ...items("gives", o.gives).map((f) => `${opt}: ${f}`));
      if (o.if) out.push(...checkIf(o.if, w.known).map((f) => `${opt}: if: ${f}`));
      if (o.to !== undefined && !Object.hasOwn(ex.nodes, o.to)) out.push(`${opt}: to ${o.to} is not one of its nodes`);
      if (o.stock !== undefined && (o.stock !== true || !o.gives)) out.push(`${opt}: stock is true, on an answer that gives`);
      if (o.roll !== undefined) {
        // A node of the talk, else a beat of the scene: a name that is both would be read two ways.
        const beats = s !== NO_SCENE ? s.beats : undefined;
        const name = (n: string): string[] => Object.hasOwn(ex.nodes, n) ? (beats && Object.hasOwn(beats, n) ? [`${n} is both a node and a beat`] : [])
          : beats && (n === END || Object.hasOwn(beats, n)) ? [] : [`${n} is not one of its nodes${beats ? ", beats or end" : ""}`];
        if (!o.roll || typeof o.roll !== "object") out.push(`${opt}: roll is weights by node or beat`);
        else out.push(...rollFaults(o as Roll, name).map((f) => `${opt}: ${f}`));
      } else if (o.good !== undefined || o.bad !== undefined || o.lean !== undefined) out.push(`${opt}: good, bad and lean go with a roll`);
      if (o.signal !== undefined) {
        if (typeof o.signal !== "string" || !/^[a-z][a-z0-9_]*$/.test(o.signal)) out.push(`${opt}: signal is a word in lower case`);
        else if (s !== NO_SCENE && !listened(s, o.signal)) out.push(`${opt}: no beat listens for picked:${o.signal}`);
      }
      out.push(...outcomeFaults(o.then, s, w).map((f) => `${opt}: ${f}`));
    }
  }
  return out;
}

const VAR_WORD = /^[a-z][a-z0-9_]*$/;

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
  for (const k of ["is", "not", "min"] as const) for (const v of Object.keys(c[k] ?? {})) if (v.startsWith("story.") && !VAR_WORD.test(v.slice(6))) out.push(`${k} ${v}: a story's var is story.<a word in lower case>`);
  if (c.chance !== undefined && !(c.chance > 0 && c.chance <= 1)) out.push("chance is above 0 and at most 1");
  return out;
}
