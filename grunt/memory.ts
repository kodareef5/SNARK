// What the character has learned and keeps: where things are, what each place gave, what refused it. Facts are written
// by code from what skills report and what the senses show, never by the model, and every choice of work reads them. A
// fact is kept by its kind and place, since an entity's id does not outlive a session. One that is old or second-hand is
// a lead: going there checks it, and the check corrects it.

import type { Belief, Remembered } from "./belief.ts";
import { NODES } from "./know.ts";

export type FactKind = "source" | "store" | "drop" | "water" | "station" | "bed" | "ride" | "searched" | "danger" | "note";

export interface Fact {
  kind: FactKind;
  /** The item a source gives, a store's, station's or ride's type, what a cell was searched for, a note's words. */
  what: string;
  x: number;
  z: number;
  /** A node's own name (metal_rock), a box's or a ride's. */
  name?: string;
  /** What a store or drop held when last known; what a source has given in all. */
  items?: Record<string, number>;
  /** The entity it was this session. */
  ref?: string;
  /** Wall-clock ms it was last confirmed, and how it is known. */
  at: number;
  by: "self" | "pin" | "told";
  /** Confirmed by the character's own hands: a store opened, a source that gave. Else it is a lead. */
  sure: boolean;
  /** Whether it is the character's or its tribe's, where the game says. */
  own?: boolean;
  /** lit or out, for a station that burns. */
  state?: string;
  /** The last time it failed the character, and how. */
  bad?: { at: number; why: string };
}

export interface Fight {
  foe: string;
  won: boolean;
  swings: number;
  weapon: string | null;
  health_lost: number;
}

/** How near two sightings are the same fact, in metres, by kind. */
const SAME: Record<FactKind, number> = { source: 20, store: 1.5, drop: 3, water: 25, station: 1.5, bed: 1.5, ride: Infinity, searched: 0, danger: 30, note: 0 };
/** How long a failure rules a fact out. */
const BAD_MS: Record<string, number> = { refused: 10 * 60_000, unreachable: 5 * 60_000, full: 10 * 60_000, empty: 10 * 60_000 };
/** A searched cell's side, in metres. */
export const SEARCH_CELL = 50;
const MAX_FACTS = 600;

const round = (v: number) => Math.round(v * 10) / 10;
const tally = (slots: { item: string; count: number }[]) => {
  const out: Record<string, number> = {};
  for (const s of slots) out[s.item] = (out[s.item] ?? 0) + s.count;
  return out;
};

export class Memory {
  facts: Fact[] = [];
  fights: Fight[] = [];
  /** Counts every write: what saves memory, and what waits on a fact, watches it. */
  changed = 0;

  private readonly clock: () => number;

  constructor(clock: () => number = Date.now) {
    this.clock = clock;
  }

  static from(json: unknown, clock: () => number = Date.now): Memory {
    const m = new Memory(clock);
    const j = (json ?? {}) as { facts?: Fact[]; fights?: Fight[] };
    if (Array.isArray(j.facts)) m.facts = j.facts.filter((f) => f && typeof f.kind === "string" && Number.isFinite(f.x) && Number.isFinite(f.z));
    if (Array.isArray(j.fights)) m.fights = j.fights;
    return m;
  }

  toJSON(): object {
    return { facts: this.facts, fights: this.fights };
  }

  // --- Writing ------------------------------------------------------------------------------------------------

  /** A fact learned or confirmed: the one already kept for that kind, thing and place is brought up to date. */
  put(kind: FactKind, what: string, x: number, z: number, more: Partial<Fact> = {}): Fact {
    const same = kind === "searched" ? this.facts.find((f) => f.kind === kind && f.what === what && f.x === x && f.z === z)
      : this.facts.find((f) => f.kind === kind && f.what === what && (more.name === undefined || f.name === undefined || f.name === more.name) && Math.hypot(f.x - x, f.z - z) <= SAME[kind]);
    const now = this.clock();
    this.changed++;
    if (same) {
      // A ride moves; everything else stays where it was first seen.
      if (kind === "ride") (same.x = round(x)), (same.z = round(z));
      Object.assign(same, more, { at: now, sure: more.sure ?? same.sure, by: more.by ?? (more.sure ? "self" : same.by) });
      return same;
    }
    const fact: Fact = { kind, what, x: round(x), z: round(z), at: now, by: "self", sure: false, ...more };
    this.facts.push(fact);
    if (this.facts.length > MAX_FACTS) this.trim();
    return fact;
  }

  /** A fact that failed the character: ruled out for a while, not forgotten. */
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
    // Leads go first, the oldest of them, then the oldest of the rest; stores, beds and stations stay.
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

  /** Whether a fact may be acted on now: its last failure, if any, has had its time. */
  usable(f: Fact): boolean {
    return !f.bad || this.clock() - f.bad.at >= (BAD_MS[f.bad.why] ?? 10 * 60_000);
  }

  /** Stores and stations of ours (or of nobody the game names) and drops that hold an item, as last known, and how many. */
  holds(item: string): { fact: Fact; count: number }[] {
    return this.facts.filter((f) => (f.kind === "drop" || ((f.kind === "store" || f.kind === "station") && f.own !== false)) && (f.items?.[item] ?? 0) > 0 && this.usable(f))
      .map((fact) => ({ fact, count: fact.items![item]! }));
  }

  /** Places an item comes from: those that gave it first, then leads. */
  sources(item: string): Fact[] {
    return this.facts.filter((f) => f.kind === "source" && f.what === item && this.usable(f)).sort((a, b) => Number(b.sure) - Number(a.sure));
  }

  /** How many of an item the stores of ours hold, as last known. */
  stock(item: string): number {
    return this.facts.reduce((n, f) => n + (f.kind === "store" && f.own !== false ? (f.items?.[item] ?? 0) : 0), 0);
  }

  /** Stores to deliver to, nearest a point first: ours, not ruled out. */
  stores(x: number, z: number): Fact[] {
    return this.facts.filter((f) => f.kind === "store" && f.own !== false && this.usable(f)).sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z));
  }

  /** Home: a bed of ours, else the middle of our stores and stations, else nowhere yet. */
  home(): [number, number] | null {
    const bed = this.facts.find((f) => f.kind === "bed" && f.own !== false);
    if (bed) return [bed.x, bed.z];
    const base = this.facts.filter((f) => (f.kind === "store" || f.kind === "station") && f.own !== false);
    if (!base.length) return null;
    return [round(base.reduce((n, f) => n + f.x, 0) / base.length), round(base.reduce((n, f) => n + f.z, 0) / base.length)];
  }

  // --- Learning from the senses -------------------------------------------------------------------------------

  /** What is in view and worth keeping: boxes, stations, beds and rides of ours, the nodes about, a box held open. */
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
      else if (t.kind === "container" && t.type !== "corpse" && t.type !== "bag") this.quiet("store", t.type, x, z, { ref: t.id, ...(t.name ? { name: t.name } : {}), ...(own !== undefined ? { own } : {}) });
      else if (t.tags?.includes("rideable") && t.disposition === "own") this.quiet("ride", t.type, x, z, { ref: t.id, ...(t.name ? { name: t.name } : {}), own: true, sure: true });
    }
    const open = b.inventory?.open, it = open ? b.things.get(open.id) : undefined;
    if (open && it) this.opened(it, tally(open.slots));
    this.gone(b);
  }

  /** A sighting that changes nothing known is no news: nothing to save. */
  private quiet(kind: FactKind, what: string, x: number, z: number, more: Partial<Fact>): void {
    const had = this.near(kind, x, z, SAME[kind] === Infinity ? Infinity : SAME[kind], what);
    if (had && (kind !== "ride" || Math.hypot(had.x - x, had.z - z) < 5) && Object.entries(more).every(([k, v]) => (had as unknown as Record<string, unknown>)[k] === v)) return;
    this.put(kind, what, x, z, more);
  }

  /** A node seen: a lead to each thing nodes of its name give, until one is worked and it is known. */
  private sighted(t: Remembered): void {
    const name = t.name ?? t.type;
    for (const item of NODES[name] ?? NODES[t.type] ?? []) {
      if (this.near("source", t.pos[0], t.pos[2], SAME.source, item)) continue;
      this.put("source", item, t.pos[0], t.pos[2], { name, sure: false });
    }
  }

  /** A box, a bag or a station held open: what it holds is exact now, and it let the character in. */
  private opened(it: Remembered, items: Record<string, number>): void {
    const [x, , z] = it.pos;
    const kind: FactKind = it.type === "bag" ? "drop" : this.near("station", x, z, SAME.station) ? "station" : "store";
    if (it.type === "corpse") return;
    const had = this.near(kind, x, z, SAME[kind]);
    if (kind === "drop" && !Object.keys(items).length) return void (had && this.forget(had));
    const same = had && !had.bad && had.sure && JSON.stringify(had.items ?? {}) === JSON.stringify(items);
    if (same) return;
    const fact = this.put(kind, had?.what ?? it.type, x, z, { items, ref: it.id, sure: true });
    delete fact.bad;
  }

  /** Standing where a fact says a thing is and not seeing it: it is gone. */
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

  // --- Learning from what a task did ----------------------------------------------------------------------------

  /** A task over: what its skill reported, in its result and its record, becomes facts. */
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

  /** A harvest's record: what each node gave and where, and what was set down to carry on. */
  private yields(progress: Record<string, unknown>): void {
    const finds = progress.finds as Record<string, { item: string; gathered: number; source: { name: string; x: number; z: number } }> | undefined;
    for (const f of Object.values(finds ?? {})) {
      if (!(f.gathered > 0)) continue;
      const had = this.near("source", f.source.x, f.source.z, SAME.source, f.item);
      this.put("source", f.item, f.source.x, f.source.z, { name: f.source.name, sure: true, items: { [f.item]: Math.max(had?.items?.[f.item] ?? 0, f.gathered) } });
    }
    for (const drop of (progress.drops ?? []) as { x: number; z: number; items: Record<string, number> }[]) this.dropped(drop.x, drop.z, drop.items);
    delete progress.drops;
    // A gather keeps a record for each kind of node it worked.
    for (const sub of ["tree", "rock", "bush"]) if (progress[sub] && typeof progress[sub] === "object") this.yields(progress[sub] as Record<string, unknown>);
  }

  /** Things set down: a drop there, added to what already lies within a few steps. */
  dropped(x: number, z: number, items: Record<string, number>): void {
    const had = this.near("drop", x, z, SAME.drop);
    const all = { ...(had?.items ?? {}) };
    for (const [item, n] of Object.entries(items)) if (n > 0) all[item] = (all[item] ?? 0) + n;
    if (Object.keys(all).length) this.put("drop", "bag", had?.x ?? x, had?.z ?? z, { items: all, sure: true });
  }

  /** A cell looked over for something ("*" for anything), so the next search goes elsewhere. */
  searched(what: string, x: number, z: number): void {
    this.put("searched", what, Math.round(x / SEARCH_CELL) * SEARCH_CELL, Math.round(z / SEARCH_CELL) * SEARCH_CELL, { sure: true });
  }

  wasSearched(what: string, x: number, z: number): boolean {
    const cx = Math.round(x / SEARCH_CELL) * SEARCH_CELL, cz = Math.round(z / SEARCH_CELL) * SEARCH_CELL;
    return this.facts.some((f) => f.kind === "searched" && (f.what === what || f.what === "*") && f.x === cx && f.z === cz);
  }
}
