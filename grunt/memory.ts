// Memory: facts the survivor has learned. Saved between sessions.
//
// - Code writes facts from skill results and from what is in view. The model never writes them.
// - The worker and the goals read them to pick work.
// - A fact is keyed by kind and position. Entity ids change between sessions.
// - `sure` means the survivor confirmed it itself. Otherwise it is a lead: go there to check it.
// - A failed fact is skipped for a few minutes, not deleted.

import type { Belief, Remembered } from "./belief.ts";
import { LADDER, NODES } from "./know.ts";

export type FactKind = "source" | "store" | "drop" | "water" | "station" | "bed" | "ride" | "searched" | "danger" | "note";

export interface Fact {
  kind: FactKind;
  /** Source: the item it gives. Store, station, ride: its type. Searched: what was searched for. Note: its text. */
  what: string;
  x: number;
  z: number;
  /** Node name (metal_rock), or the name of a box or ride. */
  name?: string;
  /** Store or drop: contents when last seen. Source: total items it gave. */
  items?: Record<string, number>;
  /** Entity id in this session. */
  ref?: string;
  /** Wall-clock ms of the last confirmation, and where the fact came from. */
  at: number;
  by: "self" | "pin" | "told";
  /** True if the survivor confirmed it itself: opened the store, harvested the source. False for a lead. */
  sure: boolean;
  /** True if it belongs to the survivor or its tribe. Undefined if the game does not say. */
  own?: boolean;
  /** "lit" or "out" for a station that burns. */
  state?: string;
  /** Last failure: when and why. */
  bad?: { at: number; why: string };
}

export interface Fight {
  foe: string;
  won: boolean;
  swings: number;
  weapon: string | null;
  health_lost: number;
}

/** Two sightings within this many metres are the same fact, by kind. */
const SAME: Record<FactKind, number> = { source: 20, store: 1.5, drop: 3, water: 25, station: 1.5, bed: 1.5, ride: Infinity, searched: 0, danger: 30, note: 0 };
/** How long a failed fact is skipped, by failure reason. */
const BAD_MS: Record<string, number> = { refused: 10 * 60_000, unreachable: 5 * 60_000, full: 10 * 60_000, empty: 10 * 60_000 };
/** Side of a search cell, in metres. */
export const SEARCH_CELL = 50;
const MAX_FACTS = 600;
/** Structures the base ladder builds (campfire, forge, smithy). Memory records them even when they have no lit state. */
const BASE_THINGS = new Set(LADDER.map((rung) => rung.built).filter((what): what is string => !!what));

const round = (v: number) => Math.round(v * 10) / 10;
const tally = (slots: { item: string; count: number }[]) => {
  const out: Record<string, number> = {};
  for (const s of slots) out[s.item] = (out[s.item] ?? 0) + s.count;
  return out;
};

export class Memory {
  facts: Fact[] = [];
  fights: Fight[] = [];
  /** Bumped on every write. Used to know when to save. */
  changed = 0;

  private readonly clock: () => number;

  constructor(clock: () => number = Date.now) {
    this.clock = clock;
  }

  /** Current time on the clock facts use, ms. */
  now(): number {
    return this.clock();
  }

  static from(json: unknown, clock: () => number = Date.now): Memory {
    const m = new Memory(clock);
    const j = (json ?? {}) as { facts?: Fact[]; fights?: Fight[] };
    // Store facts must be tribe-owned. Older files may hold droppings, creatures or open doors as stores.
    if (Array.isArray(j.facts)) m.facts = j.facts.filter((f) => f && typeof f.kind === "string" && Number.isFinite(f.x) && Number.isFinite(f.z) && (f.kind !== "store" || (f.own === true && !/^door_/.test(f.what ?? ""))));
    if (Array.isArray(j.fights)) m.fights = j.fights;
    return m;
  }

  toJSON(): object {
    return { facts: this.facts, fights: this.fights };
  }

  // --- Writing ------------------------------------------------------------------------------------------------

  /** Adds a fact, or updates the existing fact of the same kind, item and place. */
  put(kind: FactKind, what: string, x: number, z: number, more: Partial<Fact> = {}): Fact {
    const same = kind === "searched" ? this.facts.find((f) => f.kind === kind && f.what === what && f.x === x && f.z === z)
      : this.facts.find((f) => f.kind === kind && f.what === what && (more.name === undefined || f.name === undefined || f.name === more.name) && Math.hypot(f.x - x, f.z - z) <= SAME[kind]);
    const now = this.clock();
    this.changed++;
    if (same) {
      // A ride moves. Other facts keep their first position.
      if (kind === "ride") (same.x = round(x)), (same.z = round(z));
      Object.assign(same, more, { at: now, sure: more.sure ?? same.sure, by: more.by ?? (more.sure ? "self" : same.by) });
      return same;
    }
    const fact: Fact = { kind, what, x: round(x), z: round(z), at: now, by: "self", sure: false, ...more };
    this.facts.push(fact);
    if (this.facts.length > MAX_FACTS) this.trim();
    return fact;
  }

  /** Marks a fact as failed. It is skipped for a while, not deleted. */
  fail(f: Fact, why: string): void {
    f.bad = { at: this.clock(), why };
    this.changed++;
  }

  forget(f: Fact): void {
    const i = this.facts.indexOf(f);
    if (i < 0) return;
    this.facts.splice(i, 1);
    this.changed++;
  }

  private trim(): void {
    // Drop the oldest leads first, then the oldest of the rest. Keep stores, beds and stations.
    const keep = (f: Fact) => f.kind === "store" || f.kind === "bed" || f.kind === "station";
    const loose = this.facts.filter((f) => !keep(f)).sort((a, b) => Number(a.sure) - Number(b.sure) || a.at - b.at);
    for (const f of loose.slice(0, this.facts.length - MAX_FACTS + 50)) this.facts.splice(this.facts.indexOf(f), 1);
  }

  // --- Reading ------------------------------------------------------------------------------------------------

  all(kind: FactKind, what?: string): Fact[] {
    return this.facts.filter((f) => f.kind === kind && (what === undefined || f.what === what));
  }

  near(kind: FactKind, x: number, z: number, within: number, what?: string): Fact | undefined {
    let best: Fact | undefined, d = within;
    for (const f of this.facts) {
      if (f.kind !== kind || (what !== undefined && f.what !== what)) continue;
      const far = Math.hypot(f.x - x, f.z - z);
      if (far <= d) (best = f), (d = far);
    }
    return best;
  }

  /** True if the fact has no recent failure. */
  usable(f: Fact): boolean {
    return !f.bad || this.clock() - f.bad.at >= (BAD_MS[f.bad.why] ?? 10 * 60_000);
  }

  /** Tribe stores, tribe stations and drops that hold the item, with the last known count. */
  holds(item: string): { fact: Fact; count: number }[] {
    return this.facts.filter((f) => (f.kind === "drop" || ((f.kind === "store" || f.kind === "station") && f.own !== false)) && (f.items?.[item] ?? 0) > 0 && this.usable(f))
      .map((fact) => ({ fact, count: fact.items![item]! }));
  }

  /** Sources of an item: confirmed ones first, then leads. */
  sources(item: string): Fact[] {
    return this.facts.filter((f) => f.kind === "source" && f.what === item && this.usable(f)).sort((a, b) => Number(b.sure) - Number(a.sure));
  }

  /** Last known count of an item across tribe stores. */
  stock(item: string): number {
    return this.facts.reduce((n, f) => n + (f.kind === "store" && f.own !== false ? (f.items?.[item] ?? 0) : 0), 0);
  }

  /** Usable tribe stores, nearest to the point first. */
  stores(x: number, z: number): Fact[] {
    return this.facts.filter((f) => f.kind === "store" && f.own !== false && this.usable(f)).sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z));
  }

  /** Home position: a tribe bed, else the centre of tribe stores and stations, else null. */
  home(): [number, number] | null {
    const bed = this.facts.find((f) => f.kind === "bed" && f.own !== false);
    if (bed) return [bed.x, bed.z];
    const base = this.facts.filter((f) => (f.kind === "store" || f.kind === "station") && f.own !== false);
    if (!base.length) return null;
    return [round(base.reduce((n, f) => n + f.x, 0) / base.length), round(base.reduce((n, f) => n + f.z, 0) / base.length)];
  }

  // --- Learning from what is in view --------------------------------------------------------------------------

  /** Records what is in view: tribe boxes, stations, beds and rides, resource nodes, and the open container. */
  see(b: Belief): void {
    if (!b.self || b.age(b.entitiesAt) > 1500) return;
    const stations = new Set((b.inventory?.craftable ?? []).map((r) => r.at).filter((at): at is string => !!at));
    const fresh = (t: Remembered) => b.age(t.seen) < 2000;
    for (const t of b.things.values()) {
      if (!fresh(t)) continue;
      const [x, , z] = t.pos;
      const lit = t.tags?.find((tag) => tag === "lit" || tag === "out");
      const own = t.disposition === "own" ? true : t.disposition === "neutral" || t.disposition === "hostile" ? false : undefined;
      if (t.kind === "resource") this.sighted(t);
      else if (lit || stations.has(t.type)) this.quiet("station", t.type, x, z, { ref: t.id, ...(lit ? { state: lit } : {}), ...(own !== undefined ? { own } : {}), sure: true });
      else if (t.tags?.includes("yours") || /(^|_)bed$|sleeping/.test(t.type)) this.quiet("bed", t.type, x, z, { ref: t.id, own: t.tags?.includes("yours") || own === true, sure: true });
      // Only tribe-owned containers are stores. Droppings, bodies and bags are containers too.
      // An open door is listed as a container in SNARK. It is not a store.
      else if (t.kind === "container" && own === true && t.type !== "bag" && !/^door_/.test(t.type)) this.quiet("store", t.type, x, z, { ref: t.id, ...(t.name ? { name: t.name } : {}), own });
      else if (t.kind === "structure" && own !== false && BASE_THINGS.has(t.type)) this.quiet("station", t.type, x, z, { ref: t.id, ...(own !== undefined ? { own } : {}), sure: true });
      else if (t.tags?.includes("rideable") && t.disposition === "own") this.quiet("ride", t.type, x, z, { ref: t.id, ...(t.name ? { name: t.name } : {}), own: true, sure: true });
    }
    const open = b.inventory?.open, it = open ? b.things.get(open.id) : undefined;
    // Record boxes, bags and stations. A creature's inventory is not a store, and a door swung open is not either.
    if (open && it && (it.kind === "container" || it.kind === "structure") && !/^door_/.test(it.type)) this.opened(it, tally(open.slots));
    this.gone(b);
  }

  /** Writes a sighting only if it changes the stored fact. */
  private quiet(kind: FactKind, what: string, x: number, z: number, more: Partial<Fact>): void {
    const had = this.near(kind, x, z, SAME[kind] === Infinity ? Infinity : SAME[kind], what);
    if (had && (kind !== "ride" || Math.hypot(had.x - x, had.z - z) < 5) && Object.entries(more).every(([k, v]) => (had as unknown as Record<string, unknown>)[k] === v)) return;
    this.put(kind, what, x, z, more);
  }

  /** A node in view becomes a lead for each item its type usually gives. */
  private sighted(t: Remembered): void {
    const name = t.name ?? t.type;
    for (const item of NODES[name] ?? NODES[t.type] ?? []) {
      if (this.near("source", t.pos[0], t.pos[2], SAME.source, item)) continue;
      this.put("source", item, t.pos[0], t.pos[2], { name, sure: false });
    }
  }

  /** The open box, bag or station: store its exact contents and clear any failure. */
  private opened(it: Remembered, items: Record<string, number>): void {
    const [x, , z] = it.pos;
    const kind: FactKind = it.type === "bag" ? "drop" : this.near("station", x, z, SAME.station) ? "station" : "store";
    if (it.type === "corpse") return;
    const had = this.near(kind, x, z, SAME[kind]);
    if (kind === "drop" && !Object.keys(items).length) return void (had && this.forget(had));
    const same = had && !had.bad && had.sure && had.items !== undefined && JSON.stringify(had.items) === JSON.stringify(items);
    if (same) return;
    const fact = this.put(kind, had?.what ?? it.type, x, z, { items, ref: it.id, sure: true });
    delete fact.bad;
  }

  /** Deletes a fact when the survivor is at its position and the thing is not there. */
  private gone(b: Belief): void {
    for (const f of [...this.facts]) {
      const d = Math.hypot(f.x - b.pos[0], f.z - b.pos[2]);
      if ((f.kind === "store" || f.kind === "station" || f.kind === "bed" || f.kind === "drop") && d < 6) {
        const types = f.kind === "drop" ? ["bag"] : null;
        const there = b.find((t) => Math.hypot(t.pos[0] - f.x, t.pos[2] - f.z) <= SAME[f.kind] + 1 && (types ? types.includes(t.type) : t.kind === "container" || t.kind === "structure"));
        if (!there.length && this.clock() - f.at > 3000) this.forget(f);
      } else if (f.kind === "source" && d < 8) {
        const there = b.find((t) => t.kind === "resource" && (t.name ?? t.type) === f.name && Math.hypot(t.pos[0] - f.x, t.pos[2] - f.z) <= SAME.source + 5);
        if (f.name && !there.length) this.forget(f);
      }
    }
  }

  // --- Learning from finished tasks ---------------------------------------------------------------------------

  /** Turns a finished task's result and progress into facts. */
  task(skill: string, args: Record<string, unknown>, progress: Record<string, unknown>, result: { status: string; data?: Record<string, unknown> } | undefined): void {
    const d = result?.data ?? {};
    this.yields(progress);
    const left = d.left as Record<string, number> | undefined, at = d.at as number[] | undefined;
    if (left && at && Object.keys(left).length) this.dropped(at[0]!, at[at.length - 1]!, left);
    type Place = { type: string; name?: string; x: number; z: number };
    const place = [d.to, d.from, d.store, d.station].find((p): p is Place => !!p && typeof p === "object" && typeof (p as Place).type === "string" && Number.isFinite((p as Place).x));
    const reason = typeof d.reason === "string" ? d.reason : null;
    if (place && reason && reason in BAD_MS) {
      const kind: FactKind = d.station ? "station" : place.type === "bag" ? "drop" : "store";
      this.fail(this.near(kind, place.x, place.z, SAME[kind]) ?? this.put(kind, place.type, place.x, place.z, { ...(place.name ? { name: place.name } : {}) }), reason);
    }
    if (skill === "drink" && result?.status === "done" && at) this.put("water", "water", at[0]!, at[1]!, { sure: true });
    if (skill === "light" && result?.status === "done" && place) this.put("station", place.type, place.x, place.z, { state: String(d.state), sure: true });
    if (skill === "fight" && d.foe) {
      this.fights.push({ foe: String(d.foe), won: !!d.won, swings: Number(d.swings ?? 0), weapon: (d.weapon as string | null) ?? null, health_lost: Number(d.health_lost ?? 0) });
      if (this.fights.length > 50) this.fights.shift();
      this.changed++;
    }
    if ((skill === "explore" || skill === "scout") && Array.isArray(d.to)) this.searched(String(args.for ?? "*"), (d.to as number[])[0]!, (d.to as number[])[1]!);
  }

  /** From a harvest's progress: what each node gave and where, and what the skill dropped. */
  private yields(progress: Record<string, unknown>): void {
    const finds = progress.finds as Record<string, { item: string; gathered: number; source: { name: string; x: number; z: number } }> | undefined;
    for (const f of Object.values(finds ?? {})) {
      if (!(f.gathered > 0)) continue;
      const had = this.near("source", f.source.x, f.source.z, SAME.source, f.item);
      this.put("source", f.item, f.source.x, f.source.z, { name: f.source.name, sure: true, items: { [f.item]: Math.max(had?.items?.[f.item] ?? 0, f.gathered) } });
    }
    for (const drop of (progress.drops ?? []) as { x: number; z: number; items: Record<string, number> }[]) this.dropped(drop.x, drop.z, drop.items);
    delete progress.drops;
    // gather keeps one progress record per node type.
    for (const sub of ["tree", "rock", "bush"]) if (progress[sub] && typeof progress[sub] === "object") this.yields(progress[sub] as Record<string, unknown>);
  }

  /** Records dropped items as a drop, merged with a drop within a few metres. */
  dropped(x: number, z: number, items: Record<string, number>): void {
    const had = this.near("drop", x, z, SAME.drop);
    const all = { ...(had?.items ?? {}) };
    for (const [item, n] of Object.entries(items)) if (n > 0) all[item] = (all[item] ?? 0) + n;
    if (Object.keys(all).length) this.put("drop", "bag", had?.x ?? x, had?.z ?? z, { items: all, sure: true });
  }

  /** Saves a note the Director wants kept. */
  note(text: string, x: number, z: number): Fact {
    return this.put("note", text.slice(0, 200), x, z, { by: "told", sure: true });
  }

  /** Facts that mention a word: as the item, the name, a held item, or in a note. */
  about(word: string): Fact[] {
    const w = word.toLowerCase();
    return this.facts.filter((f) => f.kind !== "searched" && (f.what.toLowerCase().includes(w) || f.name?.toLowerCase().includes(w) || Object.keys(f.items ?? {}).some((i) => i.toLowerCase() === w)));
  }

  /** A short summary for game_look: home, stores, stations, drops, rides, and the nearest source of each item. */
  digest(b: Belief): Record<string, unknown> {
    const far = (f: Fact) => Math.round(Math.hypot(f.x - b.pos[0], f.z - b.pos[2]));
    const line = (f: Fact) => ({ what: f.name ?? f.what, x: Math.round(f.x), z: Math.round(f.z), m: far(f), ...(f.kind === "store" || f.kind === "drop" || f.kind === "station" ? { holds: f.sure || f.kind === "drop" ? (f.items ?? {}) : "not opened yet" } : {}), ...(f.state ? { state: f.state } : {}), ...(f.bad && !this.usable(f) ? { failed: f.bad.why } : {}) });
    const nearest = (kind: FactKind, n: number) => this.all(kind).filter((f) => f.own !== false).sort((p, q) => far(p) - far(q)).slice(0, n).map(line);
    const sources: Record<string, unknown> = {};
    for (const f of this.all("source").sort((p, q) => Number(q.sure) - Number(p.sure) || far(p) - far(q))) {
      if (!(f.what in sources)) sources[f.what] = { from: f.name ?? "?", x: Math.round(f.x), z: Math.round(f.z), m: far(f), ...(f.sure ? {} : { unconfirmed: true }) };
    }
    const notes = this.all("note").filter((f) => f.by === "told").slice(-5).map((f) => f.what);
    return { home: this.home(), stores: nearest("store", 6), stations: nearest("station", 6), beds: nearest("bed", 2), drops: nearest("drop", 5), rides: nearest("ride", 4), sources, ...(notes.length ? { notes } : {}) };
  }

  /** Marks a 50 m cell as searched ("*" means searched for anything). */
  searched(what: string, x: number, z: number): void {
    this.put("searched", what, Math.round(x / SEARCH_CELL) * SEARCH_CELL, Math.round(z / SEARCH_CELL) * SEARCH_CELL, { sure: true });
  }

  wasSearched(what: string, x: number, z: number): boolean {
    const cx = Math.round(x / SEARCH_CELL) * SEARCH_CELL, cz = Math.round(z / SEARCH_CELL) * SEARCH_CELL;
    return this.facts.some((f) => f.kind === "searched" && (f.what === what || f.what === "*") && f.x === cx && f.z === cz);
  }
}
