// Cast's people: everyone it keeps, featured and extra. An extra is a seed and an archetype, its name, look and leanings
// drawn from the seed whenever wanted, so thousands cost little; promoted (a player engaged it, or it plays a featured
// part), its life is drawn once and kept, with facts and what it thinks of each player, and a featured person comes back
// in later scenes (Shadow of Mordor's nemesis: the gang member who drew on you last week). A body is drawn from the seed,
// the population and the outfit as they are now; only a named person's is saved, in its own record.

import { BEAST_TEMPLATE, isBeast, type Archetype, type Catalogue, type Look, type Traits } from "../../shared/cast/catalogue.ts";
import type { Character, Fact } from "../../shared/cast/state.ts";
import type { PopulationDef } from "../../shared/content/kinds/populations.ts";
import type { Registry } from "../../shared/content/registry.ts";
import type { Bodies, PersonDoc, Revision, RevisedKind, WornDoc } from "../../shared/people/doc.ts";
import { dyeNumber, partSeed, personFrom, populationsOf, sexOf, wardrobeFrom, wireNumber, wornOf, type Person } from "../../shared/people/person.ts";
import { Rng } from "../../shared/rng.ts";
import { WARDROBE_SLOTS } from "../../shared/sim/items.ts";
import { WORN_FIELDS, type Born } from "../../shared/sim/entities.ts";

/** Facts a person keeps; past this the oldest unlocked go (the keeper's summaries keep what matters). */
export const MOST_FACTS = 12;
/** Notes kept of what passed with one player. */
export const MOST_NOTES = 6;
/** Haunts a featured person keeps, and metres about one that count as there. */
export const HAUNTS = 2, HAUNT_M = 80;
/** Seconds after it left that a person is still where it left, and the hours of its day each haunt holds it. */
const AWAY_S = 3600, ROUTINE_H = 3;

const pick = <T>(rng: Rng, xs: readonly T[]): T => xs[rng.int(xs.length)]!;

/** The small bag one of an archetype carries this time: each line's count in its range, by its chance. */
export function rollBag(a: Archetype, rng: Rng, amount = 1): Record<string, number> {
  const out: Record<string, number> = {};
  for (const l of a.bag ?? []) {
    if (l.chance !== undefined && rng.float() >= l.chance) continue;
    const count = l.n[0] + rng.int(l.n[1] - l.n[0] + 1);
    const n = ["core:silica_pearls", "core:electronics", "core:element", "core:element_shard"].includes(l.item)
      ? Math.round(count * amount) : count;
    if (n > 0) out[l.item] = (out[l.item] ?? 0) + n;
  }
  return out;
}

/** The population a look names where it names none. */
export const CAST_POPULATION = "core:people_city";
/** Mixed with a named person's store id for its character's seed. */
const NAMED_TAG = 0x6e616d65;
/** Mixed with a character's seed for the look it wears in a role it is cast in. */
const LOOK_TAG = 0x6c6f6f6b;
/** Seeds tried for a person of its name's sex before the first is kept whatever it gives. */
const SEX_TRIES = 16;

/** What Cast reads of the cluster's people store (server/people/store.ts): a thing's latest revision, and an admin
 * population's revision as the generator takes it. */
export interface CastStore {
  latest<K extends RevisedKind>(kind: K, id: number): Revision<Bodies[K]> | undefined;
  population(id: number, rev: number): PopulationDef | undefined;
}

/** A look and outfit an admin chose for a catalogue look, by store id (shared/cast/state.ts Casting). */
export type LookChoice = { readonly population?: number; readonly outfit?: number };

/** One wardrobe slot worn: the garment by item id, its edition and its dye as one number. */
export type Worn = readonly [string, number, number];

/** A body as drawn: its look, the seed form it goes as (null to send the bytes) and what it wears. */
export interface CastBody {
  readonly look: Uint8Array;
  readonly born: Born | null;
  readonly wear: readonly string[];
  readonly wardrobe: readonly (Worn | null)[];
}

/** A population by content id (revision 0: it has none), or by store id at its latest revision. */
function populationBy(ref: string | number, reg: Registry, store: CastStore | null): { p: PopulationDef; rev: number } | undefined {
  if (typeof ref === "string") {
    const people = populationsOf(reg), n = people.number.get(ref);
    return n === undefined ? undefined : { p: people.list[n]!, rev: 0 };
  }
  const rev = store?.latest("population", ref)?.rev, p = rev === undefined ? undefined : store?.population(ref, rev);
  return p && { p, rev: rev! };
}

const asWorn = (w: WornDoc | null): Worn | null => (w ? [w.garment, w.edition, dyeNumber(w.dye)] : null);

/** The population a look's people are drawn from: an admin's choice first, then the look's, then the city's. */
function lookPopulation(look: Look | undefined, reg: Registry, store: CastStore | null, choice?: LookChoice): { p: PopulationDef; rev: number; number: number } | null {
  for (const r of [choice?.population, look?.population, CAST_POPULATION]) {
    const by = r === undefined ? undefined : populationBy(r, reg, store), number = by ? wireNumber(reg, r!) : undefined;
    if (by && number !== undefined) return { ...by, number };
  }
  return null;
}

/**
 * The clothes and armour a role puts on `person` of `p`: an admin outfit chosen for the look takes its slots first, then
 * the population's outfit as the seed draws it (`worn`), then the look's armour.
 */
function roleDress(seed: number, p: PopulationDef, person: Person, look: Look | undefined, reg: Registry, store: CastStore | null, choice?: LookChoice) {
  const worn = wornOf(reg, p, person);
  const outfit = choice?.outfit !== undefined ? store?.latest("outfit", choice.outfit) : undefined;
  const wardrobe: (Worn | null)[] = outfit ? wardrobeFrom(seed, outfit.body).map(asWorn) : new Array<Worn | null>(WARDROBE_SLOTS).fill(null);
  for (let k = 0; k < WARDROBE_SLOTS; k++) if (worn[k * WORN_FIELDS] !== 0) wardrobe[k] ??= [reg.defs[worn[k * WORN_FIELDS]!]!.id, 0, worn[k * WORN_FIELDS + 2]!];
  const armour = person.outfit >= 0 ? p.outfits![person.outfit]!.wear.filter((id) => (reg.garmentSlot[reg.index.get(id) ?? -1] ?? -1) < 0) : [];
  return { worn, wardrobe, wear: [...armour, ...(look?.wear ?? [])] };
}

/**
 * The person a character's body is, from its seed and its look's population: of its first name's sex where the catalogue
 * knows it, dressed by its role (roleDress). Null where no population it names is held.
 */
export function castPerson(c: Character, look: Look | undefined, cat: Catalogue, reg: Registry, store: CastStore | null = null, choice?: LookChoice) {
  const by = lookPopulation(look, reg, store, choice);
  if (!by) return null;
  const p = by.p;
  const wanted = cat.sexes?.[c.name.split(" ")[0]!];
  let seed = c.seed >>> 0;
  for (let k = 1; wanted !== undefined && k < SEX_TRIES && sexOf(seed, p) !== wanted; k++) seed = partSeed(c.seed, 0x100 + k);
  if (wanted !== undefined && sexOf(seed, p) !== wanted) seed = c.seed >>> 0;
  const person = personFrom(seed, p), { worn, wardrobe, wear } = roleDress(c.seed >>> 0, p, person, look, reg, store, choice);
  return { person, born: { seed, population: by.number, revision: by.rev, worn } as Born, wear, wardrobe };
}

/**
 * A named person's body in the role it plays: its look's bytes, never a seed form; its saved wardrobe, or where it has
 * none the clothes the role puts on; and the role's armour either way.
 */
function namedBody(rec: Revision<PersonDoc>, c: Character, look: Look | undefined, reg: Registry, store: CastStore | null, choice?: LookChoice): CastBody {
  const bytes = Uint8Array.from(rec.body.look);
  if (rec.body.wardrobe) return { look: bytes, born: null, wear: look?.wear ?? [], wardrobe: rec.body.wardrobe.map(asWorn) };
  const by = lookPopulation(look, reg, store, choice);
  if (!by) return { look: bytes, born: null, wear: look?.wear ?? [], wardrobe: [] };
  const { wardrobe, wear } = roleDress(c.seed >>> 0, by.p, personFrom(c.seed >>> 0, by.p), look, reg, store, choice);
  return { look: bytes, born: null, wear, wardrobe };
}

/** The body a character is drawn as: a named person's record as it is now, anyone else drawn from its look. */
export function castBody(c: Character, look: Look | undefined, cat: Catalogue, reg: Registry, store: CastStore | null, choice?: LookChoice): CastBody | null {
  const rec = c.person !== undefined ? store?.latest("person", c.person) : undefined;
  if (rec) return namedBody(rec, c, look, reg, store, choice);
  const made = castPerson(c, look, cat, reg, store, choice);
  return made && { look: made.person.look, born: made.born, wear: made.wear, wardrobe: made.wardrobe };
}

export class People {
  readonly byId = new Map<string, Character>();
  private next = 1;
  private readonly cat: Catalogue;
  private readonly archetypes: Map<string, Archetype>;

  constructor(cat: Catalogue) {
    this.cat = cat;
    this.archetypes = new Map(cat.archetypes.map((a) => [a.id, a]));
  }

  /** An archetype by id; an animal's (`beast:<species>`) is made from the content's template the first time it is asked. */
  archetype(id: string): Archetype | undefined {
    const a = this.archetypes.get(id);
    if (a || !isBeast(id)) return a;
    const t = this.archetypes.get(BEAST_TEMPLATE);
    if (!t) return undefined;
    const species = id.slice(id.indexOf(":") + 1).replace("_", ":");
    const made: Archetype = { ...t, id, species, name: species.slice(species.indexOf(":") + 1).replace(/_/g, " ") };
    this.archetypes.set(id, made);
    return made;
  }

  /** A new person of an archetype, belonging to a region. Featured archetypes start featured, with a life. */
  mint(archetype: string, home: number, seed: number, tick: number): Character {
    const a = this.archetype(archetype);
    if (!a) throw new Error(`cast: no archetype ${archetype}`);
    const rng = new Rng(seed);
    const traits = {} as Traits;
    for (const k of ["calm", "social", "bold", "playful"] as const) {
      const [lo, hi] = a.traits?.[k] ?? [0.2, 0.8];
      traits[k] = Math.round(rng.range(lo, hi) * 100) / 100;
    }
    const c: Character = {
      id: `c${this.next++}`, tier: "extra", archetype, look: pick(rng, a.looks), name: pick(rng, this.cat.names[a.names]!), seed, traits, home,
      facts: [], relations: {}, touched: tick,
    };
    this.byId.set(c.id, c);
    if (a.tier === "featured") this.promote(c, tick);
    return c;
  }

  /** A character for named person `person` of the people store, by its name, of an archetype: featured from the start. */
  mintNamed(archetype: string, home: number, person: number, name: string, tick: number): Character {
    const c = this.mint(archetype, home, partSeed(person, NAMED_TAG), tick);
    c.name = name;
    c.person = person;
    this.promote(c, tick);
    return c;
  }

  /**
   * Cast as one of an archetype for a role: it takes the archetype's behaviour, things carried and one of its looks, and
   * keeps who it is (name, seed, traits, life, facts, who it knows). A named person is cast so for each role it plays.
   */
  castAs(c: Character, archetype: string): void {
    const a = this.archetype(archetype);
    if (!a) return;
    c.archetype = archetype;
    c.look = a.looks[new Rng(c.seed ^ LOOK_TAG).int(a.looks.length)]!;
  }

  /** Made featured: its life is drawn from its seed and its archetype's seeds of one, and kept from now on. */
  promote(c: Character, tick: number): void {
    if (c.tier === "featured") return;
    const a = this.archetype(c.archetype)!;
    const rng = new Rng(c.seed ^ 0x5bd1e995);
    c.tier = "featured";
    c.want = pick(rng, a.wants);
    c.struggle = pick(rng, a.struggles);
    c.hope = pick(rng, a.hopes);
    c.touched = tick;
  }

  /**
   * A featured person of one of the archetypes, free (in no story, alive, not in `not`), from the region or near it, or
   * whose routine has it near `at` this hour: one who knows any of `players` first, then one about its haunts, then the
   * oldest untouched, so the city's regulars come round again to the same blocks.
   */
  free(archetypes: readonly string[], region: number, near: (home: number) => boolean, not: ReadonlySet<string> = new Set(), players: readonly string[] = [], at?: { x: number; z: number; hour: number; tick: number; rate: number }): Character | null {
    let best: Character | null = null, bestScore = -1;
    for (const c of this.byId.values()) {
      // A named person plays only the roles it is cast in.
      if (c.tier !== "featured" || c.story || c.dead || c.person !== undefined || not.has(c.id) || !archetypes.includes(c.archetype)) continue;
      const w = at ? this.whereAt(c, at.hour, at.tick, at.rate) : null;
      const about = !!w && Math.hypot(w.x - at!.x, w.z - at!.z) < HAUNT_M;
      if (c.home !== region && !near(c.home) && !about) continue;
      // One who knows a player near comes first: the jogger you waved at, the gang member who drew on you.
      const score = (players.some((n) => c.relations[n]) ? 2 : 0) + (about ? 1 : 0);
      if (score > bestScore || (score === bestScore && c.touched < best!.touched)) (best = c), (bestScore = score);
    }
    return best;
  }

  /** A favourite place of a featured person's: kept if near one it has, else it takes the second's place. */
  haunt(c: Character, x: number, z: number): void {
    if (c.tier !== "featured") return;
    const hs = (c.haunts ??= []);
    if (hs.some((h) => Math.hypot(h.x - x, h.z - z) < HAUNT_M)) return;
    const h = { x: Math.round(x), z: Math.round(z) };
    if (hs.length < HAUNTS) hs.push(h);
    else hs[HAUNTS - 1] = h;
  }

  /**
   * Where a featured person is at an hour while it has no body: where it left the world if that was lately, else one of
   * its haunts by its seed and the hour (a pure function, so nothing is simulated off stage). Null with neither.
   */
  whereAt(c: Character, hour: number, tick: number, rate: number): { x: number; z: number } | null {
    if (c.away && tick >= c.away.t && tick - c.away.t < AWAY_S * rate) return c.away;
    const hs = c.haunts;
    if (!hs?.length) return c.away ?? null;
    return hs[((c.seed >>> 0) + Math.floor(hour / ROUTINE_H)) % hs.length]!;
  }

  remember(c: Character, text: string, tick: number, locked = false): void {
    const f: Fact = { text: text.slice(0, 160), t: tick, ...(locked ? { locked: true } : {}) };
    c.facts.push(f);
    while (c.facts.length > MOST_FACTS) {
      const i = c.facts.findIndex((x) => !x.locked);
      if (i < 0) break;
      c.facts.splice(i, 1);
    }
  }

  /** A player met it: they know each other a little better (or worse), and the person is featured from now on. */
  met(c: Character, player: string, stance: number, note: string, tick: number): void {
    this.promote(c, tick);
    const r = (c.relations[player] ??= { stance: 0, met: 0, last: tick, notes: [] });
    r.met++;
    r.last = tick;
    r.stance = Math.max(-1, Math.min(1, r.stance + stance));
    if (note) {
      r.notes.push(note.slice(0, 120));
      if (r.notes.length > MOST_NOTES) r.notes.shift();
    }
  }

  /** Extras in no story and not met by anyone are only a seed: they go, and are minted again when needed. */
  forgetIdleExtras(): number {
    let n = 0;
    for (const c of this.byId.values()) {
      if (c.tier === "extra" && !c.story && !c.facts.length && !Object.keys(c.relations).length) (this.byId.delete(c.id), n++);
    }
    return n;
  }

  /** Restores from saved state: the ids go on from the highest. */
  load(cs: readonly Character[]): void {
    for (const c of cs) {
      this.byId.set(c.id, c);
      this.next = Math.max(this.next, Number(c.id.slice(1)) + 1);
    }
  }
}
