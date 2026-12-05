// The creature search of a linked uplink (planning/workstreams/uplink.md, Tracker). A survivor at a desk or in a Tek
// helmet, in their tribe's signal, asks for creatures round a place; one scan at a time walks the entity store a slice a
// tick, keeps the nearest that pass the filters, drops what a sky eye may not see, and sends the asker the best few
// (OWN_FOUND). Its dish then waits a while, saved on the dish. The tribe's tame list comes at once, with no scan, and a
// found creature may be spotted for the tribe from afar.

import { CHUNK_SIZE, TICK_RATE } from "../shared/coords.ts";
import { fitBytes, utf8Length, type BitReader } from "../shared/net/codec.ts";
import { CMD_SEARCH, OWN_FOUND, RESULT_BUSY, RESULT_COOLDOWN, RESULT_DENIED, RESULT_FAR, RESULT_INVALID, RESULT_OK, RESULT_WAIT, SPOT_TICKS } from "../shared/net/protocol.ts";
import {
  FOUND_MOST, NOT_WAITING, SEARCH_FIND, SEARCH_SPOT, SEARCH_TAMES, SEX_ANY, SEX_FEMALE, TAME_COURSE, TAME_FOLLOWING, TAME_STAYING, TAME_NAME_BYTES, TAME_WANDERING, TAMES_PAGE_BYTES,
  WHOSE_ALLY, WHOSE_ENEMY, WHOSE_OWN, WHOSE_WILD, readFind, writeRow, writeScanHead, writeState, writeTameTail, writeTamesHead, type FindAsk,
} from "../shared/net/found.ts";
import type { Connection } from "../shared/net/transport.ts";
import type { SpeciesDef } from "../shared/content/defs.ts";
import { JET_HELMET, MF_OUT } from "../shared/sim/character.ts";
import { F_ALIVE, F_PLAYER, F_PROP, wider } from "../shared/sim/entities.ts";
import type { EventData } from "./api/module.ts";
import type { Coverage } from "./coverage.ts";
import type { Client, GameServer } from "./game.ts";
import { part, type EntityRecord, type Records } from "./records.ts";
import { moved, saved } from "./saved.ts";
import type { ServerWorld } from "./world.ts";

/** Store slots a scan walks in a tick. */
export const SLICE = 65536;
/** Searches held at once, the one scanning among them. */
export const QUEUE_MOST = 8;
/** The nearest a scan keeps before the sight rule. */
export const KEPT = 128;
/** What a search sends and how long its dish waits where the module says nothing. */
const RESULTS = 16;
const COOLDOWN = 60;
/** Ticks a session waits between two tame lists, and the most tames one lists, nearest first. */
const TAMES_EVERY = TICK_RATE;
const TAMES_MOST = 1024;
/** Bytes of a tame's row with its state and its name's length, its name aside: 133 bits and a byte. */
const TAME_ROW_BYTES = 19;
/** Ticks a search's finds may be spotted after it. */
const SPOT_AFTER = 5 * 60 * TICK_RATE;
/** Ticks between looks at what a search spotted, which goes once a sky eye may not see it. */
const SPOT_LOOK = TICK_RATE;
const LIVING = F_ALIVE | F_PLAYER | F_PROP;
const EVERY_WHOSE = (1 << WHOSE_WILD) | (1 << WHOSE_OWN) | (1 << WHOSE_ALLY) | (1 << WHOSE_ENEMY);

/** A dish's wait after a search: the tick it may search again. Kept on the dish's record, so a restart keeps it. */
export const SEARCH_WAIT = part(() => ({ ready: 0 }));

saved({
  name: "search",
  has: (rec) => (rec.part(SEARCH_WAIT)?.ready ?? 0) > 0,
  write(rec, w) {
    w.u32(rec.part(SEARCH_WAIT)!.ready);
  },
  read(rec, r) {
    rec.own(SEARCH_WAIT).ready = r.u32();
  },
  rebase(rec, delta) {
    const s = rec.part(SEARCH_WAIT);
    if (s) s.ready = moved(s.ready, delta);
  },
});

export interface SearchContext {
  readonly world: ServerWorld;
  readonly game: GameServer;
  readonly records: Records;
  readonly coverage: Coverage;
  /** The desk `c` sits at in its chair, or -1 (BedRest.seatedAt). */
  seatedAt(c: Client): number;
  /** A device's record by its id, or null: where its dish's wait is kept. */
  dishRecord(id: number): EntityRecord | null;
  /** Whether a far eye of `c` looking down is refused entity `e` (SkySight.farHides). */
  hides(c: Client, e: number): boolean;
  /** A tribe's creatures as last listed (Tactical.tamesOf). */
  tamesOf(team: number): readonly number[];
  /** Whether entity `e` runs a course (Courses.has). */
  onCourse(e: number): boolean;
  /** Marks creature `e` for `team` until a tick, and takes the mark off (Tactical.spot, unspot). */
  spot(team: number, e: number, until: number): void;
  unspot(team: number, e: number): void;
}

/** Who may search, as found for one command: the serving dish and what its module said. */
interface Grant {
  code: number;
  why: string;
  team: number;
  dish: number;
  results: number;
  cooldown: number;
  enemies: boolean;
  allies: boolean;
  admin: boolean;
}

/** A search held: its asker, its question and its grant. */
interface Held {
  readonly c: Client;
  readonly conn: Connection;
  readonly pid: number;
  readonly team: number;
  readonly dish: number;
  readonly find: FindAsk;
  readonly results: number;
  readonly admin: boolean;
  /** The tick its dish may search again, set as it was held, and what it was before, given back if it is dropped. */
  readonly ready: number;
  readonly was: number;
  /** 1 << WHOSE_ for each whose it may find. */
  readonly whose: number;
}

/** What a session's last search found, for a spot: the handles and the tick they go stale. */
interface Finds {
  readonly conn: Connection;
  readonly handles: number[];
  readonly until: number;
}

/** A spot made from a search, watched as a far eye's mark is. */
interface Spotted {
  readonly c: Client;
  readonly team: number;
  readonly e: number;
  readonly gen: number;
  readonly until: number;
}

export class Search {
  /** Store slots a scan walks in a tick: SLICE, smaller in a test that watches a scan under way. */
  slice = SLICE;
  /** Scans finished, dropped, slices walked and the slots of the last slice: for the tests and the bench. */
  readonly stats = { scans: 0, dropped: 0, slices: 0 };
  private readonly ctx: SearchContext;
  /** By kind: 1 for a creature a search may find. Survivors, Cast's people, targets and vehicles are 0. */
  private readonly findable: Uint8Array;
  /** By entity index: its sex as last read (1 male, 2 female, 0 none) and the generation it was read for. */
  private sex: Uint8Array;
  private sexGen: Uint16Array;
  /** The search scanning, and those waiting behind it. */
  private active: Held | null = null;
  private readonly waiting: Held[] = [];
  /** The next slot the scan walks, and the asker's allies as the scan began. */
  private cursor = 0;
  private allies: ReadonlySet<number> = new Set();
  /** The scan's nearest so far: a heap, farthest at its root, of squared distance, entity and its generation. */
  private readonly far = new Float64Array(KEPT);
  private readonly ent = new Int32Array(KEPT);
  private readonly gen = new Uint16Array(KEPT);
  private kept = 0;
  private readonly finds = new WeakMap<Client, Finds>();
  private readonly listed = new WeakMap<Client, number>();
  private readonly spots: Spotted[] = [];
  private spotsAt = 0;

  constructor(ctx: SearchContext) {
    this.ctx = ctx;
    const { reg, ents } = ctx.world;
    this.findable = Uint8Array.from(reg.defs, (d, k) => (d?.type === "species" && (d as SpeciesDef).class === "creature" && !reg.vehicle[k] ? 1 : 0));
    this.sex = new Uint8Array(ents.cap);
    this.sexGen = new Uint16Array(ents.cap);
    ents.onGrow.push((cap) => {
      this.sex = wider(this.sex, cap);
      this.sexGen = wider(this.sexGen, cap);
    });
    ctx.game.handle(CMD_SEARCH, (c, r) => this.command(c, r));
  }

  /** A creature's body was made for its record: its sex is read now, so a scan need not look it up. */
  adopted(e: number, rec: EntityRecord): void {
    this.sex[e] = rec.genome ? (rec.genome.female ? 2 : 1) : 0;
    this.sexGen[e] = this.ctx.world.ents.gen[e]!;
  }

  /** Searches held: the one scanning and those waiting. */
  get held(): number {
    return (this.active ? 1 : 0) + this.waiting.length;
  }

  /** The tick dish `id` may search again, 0 for now. */
  readyOf(id: number): number {
    return this.ctx.dishRecord(id)?.part(SEARCH_WAIT)?.ready ?? 0;
  }

  private command(c: Client, r: BitReader): number {
    const op = r.bits(2);
    if (op === SEARCH_FIND) {
      const find: FindAsk = { species: 0, least: 0, most: 0, sex: 0, whose: 0, x: 0, z: 0 };
      readFind(r, find);
      if (r.overflow || find.sex > SEX_FEMALE || !Number.isFinite(find.x) || !Number.isFinite(find.z)) return RESULT_INVALID;
      return this.ask(c, find);
    }
    if (op === SEARCH_TAMES) return this.tames(c);
    if (op === SEARCH_SPOT) {
      const handle = r.u32();
      return r.overflow ? RESULT_INVALID : this.spot(c, handle);
    }
    return RESULT_INVALID;
  }

  /**
   * Whether `c` may use its tribe's uplink now, and through which dish: a living survivor at a desk or in a Tek helmet,
   * in signal where they stand, whom the dish's module lets search. `what` is "find" or "tames".
   */
  private may(c: Client, what: "find" | "tames" | "spot"): Grant {
    const { world, records, coverage } = this.ctx;
    const g: Grant = { code: RESULT_DENIED, why: "", team: 0, dish: 0, results: RESULTS, cooldown: COOLDOWN, enemies: false, allies: false, admin: false };
    const rec = records.byPid.get(c.pid);
    const e = c.ent, ents = world.ents;
    if (!rec || rec.dead || e < 0 || !c.active || c.closed || (ents.flags[e]! & F_ALIVE) === 0 || (ents.mflags[e]! & MF_OUT) !== 0) {
      g.why = "Only a living survivor searches.";
      return g;
    }
    const desk = this.ctx.seatedAt(c) >= 0;
    if (!desk && (ents.jetGear[e]! & JET_HELMET) === 0) {
      g.why = "Sit at a desk or wear a Tek helmet to search.";
      return g;
    }
    g.team = rec.team;
    g.dish = rec.team === 0 ? 0 : coverage.linkOf(rec.team, ents.x[e]!, ents.z[e]!);
    if (g.dish === 0) {
      [g.code, g.why] = [RESULT_FAR, "No signal here."];
      return g;
    }
    const data: EventData = { pid: c.pid, device: g.dish, team: rec.team, x: ents.x[e]!, z: ents.z[e]!, helmet: !desk, what };
    const why = coverage.ask("search", data);
    if (why !== "") {
      g.why = why;
      return g;
    }
    const n = (v: unknown, d: number): number => (typeof v === "number" && Number.isFinite(v) ? v : d);
    g.results = Math.max(1, Math.min(FOUND_MOST, Math.floor(n(data.results, RESULTS))));
    g.cooldown = Math.max(0, n(data.cooldown, COOLDOWN));
    g.enemies = data.enemies === true;
    g.allies = data.allies === true;
    g.admin = data.admin === true;
    g.code = RESULT_OK;
    return g;
  }

  /** Tells `c` where its search stands. */
  private tell(c: Client, code: number, place: number, ready: number, why: string): void {
    if (!c.active || c.closed) return;
    writeState(this.ctx.game.beginOwn(OWN_FOUND), code, place, ready, why);
    this.ctx.game.endOwn(c);
  }

  /** Answers with `code`, and tells the asker why. */
  private refuse(c: Client, code: number, why: string, ready = 0): number {
    this.tell(c, code, NOT_WAITING, ready, why);
    return code;
  }

  /** Holds a search for `c`, as CMD_SEARCH asks: a RESULT_ code. The bench calls it as the command does. */
  ask(c: Client, find: FindAsk): number {
    const g = this.may(c, "find");
    if (g.code !== RESULT_OK) return this.refuse(c, g.code, g.why);
    const tick = this.ctx.world.tick;
    const ready = this.readyOf(g.dish);
    if (!g.admin && ready > tick) return this.refuse(c, RESULT_COOLDOWN, "That uplink searched lately.", ready);
    if (this.active?.c === c || this.waiting.some((h) => h.c === c)) return this.refuse(c, RESULT_BUSY, "Your search is under way.");
    if (this.held >= QUEUE_MOST) return this.refuse(c, RESULT_WAIT, "Too many searches are under way. Try again soon.");
    const dims = this.ctx.world.dims;
    // The place is held to the map, and a top of 0 is no top.
    find.x = Math.min(Math.max(find.x, 0), dims.chunksX * CHUNK_SIZE);
    find.z = Math.min(Math.max(find.z, 0), dims.chunksZ * CHUNK_SIZE);
    if (find.most === 0) find.most = 65535;
    let whose = find.whose === 0 ? EVERY_WHOSE : find.whose & EVERY_WHOSE;
    if (!g.enemies) whose &= ~(1 << WHOSE_ENEMY);
    // The dish waits from now, so a second search through it is refused at once; a search called off gives it back.
    const until = g.admin ? ready : Math.max(1, tick + Math.round(g.cooldown * TICK_RATE));
    this.wait(g.dish, until);
    const held: Held = { c, conn: c.conn, pid: c.pid, team: g.team, dish: g.dish, find, results: g.results, admin: g.admin, ready: until, was: ready, whose };
    if (this.active) this.waiting.push(held);
    else this.begin(held);
    this.tell(c, RESULT_OK, this.waiting.length, until, "");
    return RESULT_OK;
  }

  /** Sets the tick dish `id` may search again, saved with it. */
  private wait(id: number, ready: number): void {
    const dish = this.ctx.dishRecord(id);
    if (!dish || (dish.part(SEARCH_WAIT)?.ready ?? 0) === ready) return;
    dish.own(SEARCH_WAIT).ready = ready;
    this.ctx.records.dirty.add(dish.pid);
  }

  private begin(h: Held): void {
    this.active = h;
    this.cursor = 0;
    this.kept = 0;
    this.allies = this.ctx.world.trust.alliances.alliesOf(h.team);
  }

  /** Whether the asker of `h` still may: the same connection, alive, of the same tribe, at a desk or in a helmet, in signal. */
  private holds(h: Held): boolean {
    const c = h.c;
    if (c.conn !== h.conn || c.pid !== h.pid) return false;
    const g = this.may(c, "find");
    return g.code === RESULT_OK && g.team === h.team;
  }

  /** Drops the scanning or a waiting search whose asker no longer may, and tells them. */
  private drop(h: Held): void {
    this.stats.dropped++;
    if (!h.admin && this.readyOf(h.dish) === h.ready) this.wait(h.dish, h.was);
    if (h.c.conn === h.conn) this.tell(h.c, RESULT_DENIED, NOT_WAITING, 0, "The search was called off.");
  }

  /** The next waiting search that still may starts; each one behind it is told its place. */
  private next(): void {
    this.active = null;
    while (this.waiting.length > 0) {
      const h = this.waiting.shift()!;
      if (!this.holds(h)) {
        this.drop(h);
        continue;
      }
      this.begin(h);
      this.tell(h.c, RESULT_OK, 0, this.readyOf(h.dish), "");
      break;
    }
    for (let i = 0; i < this.waiting.length; i++) this.tell(this.waiting[i]!.c, RESULT_OK, i + 1, this.readyOf(this.waiting[i]!.dish), "");
  }

  /** Each tick: a slice of the scan under way, and once a second a look at what searches spotted. Nothing while neither is. */
  step(): void {
    if (this.spots.length > 0 && this.ctx.world.tick >= this.spotsAt) this.watch();
    const h = this.active;
    if (!h) return;
    if (!this.holds(h)) {
      this.drop(h);
      this.next();
      return;
    }
    this.walk(h);
    if (this.cursor < this.ctx.world.ents.cap) return;
    this.finish(h);
    this.next();
  }

  /** Walks the next SLICE slots of the store, keeping the KEPT nearest that pass the filters. */
  private walk(h: Held): void {
    const ents = this.ctx.world.ents;
    const { flags, kind, level, team, x, z, gen } = ents;
    const findable = this.findable;
    const f = h.find, mine = h.team, allies = this.allies, whose = h.whose;
    const species = f.species, least = f.least, most = f.most, sex = f.sex, nx = f.x, nz = f.z;
    const end = Math.min(ents.cap, this.cursor + this.slice);
    const far = this.far, ent = this.ent, gens = this.gen, sexes = this.sex, sexGen = this.sexGen;
    let kept = this.kept;
    for (let e = this.cursor; e < end; e++) {
      if ((flags[e]! & LIVING) !== F_ALIVE) continue;
      const k = kind[e]!;
      if (findable[k] === 0 || (species !== 0 && k !== species)) continue;
      // Once the heap is full, one no nearer than its farthest is passed over before the rest of its filters are read.
      const dx = x[e]! - nx, dz = z[e]! - nz, d2 = dx * dx + dz * dz;
      const full = kept === KEPT;
      if (full && d2 >= far[0]!) continue;
      const lv = level[e]!;
      if (lv < least || lv > most) continue;
      const t = team[e]!;
      const cls = t === 0 ? WHOSE_WILD : t === mine ? WHOSE_OWN : allies.has(t) ? WHOSE_ALLY : WHOSE_ENEMY;
      if ((whose & (1 << cls)) === 0) continue;
      if (sex !== SEX_ANY && (sexGen[e] === gen[e] ? sexes[e] : this.sexOf(e)) !== sex) continue;
      let i: number;
      if (!full) {
        i = kept++;
        while (i > 0) {
          const up = (i - 1) >> 1;
          if (far[up]! >= d2) break;
          far[i] = far[up]!;
          ent[i] = ent[up]!;
          gens[i] = gens[up]!;
          i = up;
        }
      } else {
        i = 0;
        for (;;) {
          const l = 2 * i + 1;
          if (l >= kept) break;
          const r = l + 1;
          const c = r < kept && far[r]! > far[l]! ? r : l;
          if (far[c]! <= d2) break;
          far[i] = far[c]!;
          ent[i] = ent[c]!;
          gens[i] = gens[c]!;
          i = c;
        }
      }
      far[i] = d2;
      ent[i] = e;
      gens[i] = gen[e]!;
    }
    this.kept = kept;
    this.cursor = end;
    this.stats.slices++;
  }

  /** 1 for a male, 2 for a female, 0 for a creature with no genome. */
  private sexOf(e: number): number {
    const ents = this.ctx.world.ents;
    if (this.sexGen[e] === ents.gen[e]) return this.sex[e]!;
    const genome = this.ctx.records.byPid.get(ents.pid[e]!)?.genome;
    this.sexGen[e] = ents.gen[e]!;
    return (this.sex[e] = genome ? (genome.female ? 2 : 1) : 0);
  }

  /** Sends the asker the best of what the scan kept, nearest first, that still lives and a sky eye of theirs may see. */
  private finish(h: Held): void {
    const { world, game } = this.ctx;
    const ents = world.ents;
    const order: number[] = [];
    for (let i = 0; i < this.kept; i++) order.push(i);
    order.sort((a, b) => this.far[a]! - this.far[b]! || this.ent[a]! - this.ent[b]!);
    const tick = world.tick, ready = this.readyOf(h.dish);
    const sent: number[] = [];
    for (const i of order) {
      if (sent.length >= h.results) break;
      const e = this.ent[i]!;
      if (ents.gen[e] !== this.gen[i] || (ents.flags[e]! & LIVING) !== F_ALIVE || this.ctx.hides(h.c, e)) continue;
      // One that changed hands during the scan is passed over if it is now of a kind of owner not asked for.
      if ((h.whose & (1 << this.whoseOf(e, h.team))) === 0) continue;
      sent.push(e);
    }
    const w = game.beginOwn(OWN_FOUND);
    writeScanHead(w, tick, ready, h.find.x, h.find.z, sent.length);
    const handles: number[] = [];
    for (const e of sent) {
      const handle = ents.handleOf(e);
      writeRow(w, handle, ents.kind[e]!, ents.level[e]!, this.sexOf(e) === 2, this.whoseOf(e, h.team), ents.x[e]!, ents.z[e]!);
      handles.push(handle);
    }
    game.endOwn(h.c);
    this.finds.set(h.c, { conn: h.conn, handles, until: tick + SPOT_AFTER });
    this.stats.scans++;
  }

  /** The tribe's creatures, and its allies' where the module shares them, at once: nearest the asker first, in pages. */
  private tames(c: Client): number {
    const g = this.may(c, "tames");
    if (g.code !== RESULT_OK) return this.refuse(c, g.code, g.why);
    const { world, game, records } = this.ctx;
    const tick = world.tick, ents = world.ents;
    if (tick < (this.listed.get(c) ?? 0)) return RESULT_BUSY;
    this.listed.set(c, tick + TAMES_EVERY);
    const allies = world.trust.alliances.alliesOf(g.team);
    const teams = [g.team, ...(g.allies ? allies : [])];
    const found: number[] = [];
    const seen = new Set<number>();
    for (const team of teams) {
      for (const e of this.ctx.tamesOf(team)) {
        const t = ents.team[e]!;
        if (seen.has(e) || (ents.flags[e]! & LIVING) !== F_ALIVE || this.findable[ents.kind[e]!] === 0 || !(world.trust.sameTribe(t, g.team) || (g.allies && allies.has(t)))) continue;
        seen.add(e);
        found.push(e);
      }
    }
    const me = c.ent, mx = ents.x[me]!, mz = ents.z[me]!;
    const d2 = (e: number): number => (ents.x[e]! - mx) ** 2 + (ents.z[e]! - mz) ** 2;
    found.sort((a, b) => d2(a) - d2(b) || a - b);
    found.length = Math.min(found.length, TAMES_MOST);
    const names = found.map((e) => fitBytes(records.byPid.get(ents.pid[e]!)?.name ?? "", TAME_NAME_BYTES));
    let page = 0, at = 0;
    do {
      // A page holds the rows that fit its bytes, at least one.
      let n = 0, bytes = 0;
      while (at + n < found.length && n < 255 && (n === 0 || bytes + TAME_ROW_BYTES + utf8Length(names[at + n]!) <= TAMES_PAGE_BYTES)) bytes += TAME_ROW_BYTES + utf8Length(names[at + n++]!);
      const w = game.beginOwn(OWN_FOUND);
      writeTamesHead(w, tick, page, at + n >= found.length, n);
      for (const stop = at + n; at < stop; at++) {
        const e = found[at]!;
        const rec = records.byPid.get(ents.pid[e]!);
        writeRow(w, ents.handleOf(e), ents.kind[e]!, ents.level[e]!, this.sexOf(e) === 2, this.whoseOf(e, g.team), ents.x[e]!, ents.z[e]!);
        const state = this.ctx.onCourse(e) ? TAME_COURSE : rec?.wander ? TAME_WANDERING : rec && rec.follow !== 0 ? TAME_FOLLOWING : TAME_STAYING;
        writeTameTail(w, state, names[at]!);
      }
      game.endOwn(c);
      page++;
    } while (at < found.length);
    return RESULT_OK;
  }

  /** Spots for the tribe a creature the session's last search found, while a sky eye of theirs may see it. */
  private spot(c: Client, handle: number): number {
    const g = this.may(c, "spot");
    if (g.code !== RESULT_OK) return g.code;
    const { world } = this.ctx;
    const finds = this.finds.get(c);
    const e = world.ents.resolve(handle);
    if (!finds || finds.conn !== c.conn || world.tick >= finds.until || !finds.handles.includes(handle) || e < 0) return RESULT_INVALID;
    if ((world.ents.flags[e]! & LIVING) !== F_ALIVE || this.ctx.hides(c, e)) return RESULT_INVALID;
    const until = world.tick + SPOT_TICKS;
    this.ctx.spot(g.team, e, until);
    const was = this.spots.findIndex((s) => s.team === g.team && s.e === e);
    if (was >= 0) this.spots.splice(was, 1);
    this.spots.push({ c, team: g.team, e, gen: world.ents.gen[e]!, until });
    return RESULT_OK;
  }

  /** What a search spotted goes once its time is up, it dies, or a sky eye of its spotter's may not see it. */
  private watch(): void {
    const { world } = this.ctx;
    const tick = world.tick;
    this.spotsAt = tick + SPOT_LOOK;
    for (let k = this.spots.length - 1; k >= 0; k--) {
      const s = this.spots[k]!;
      const live = tick < s.until && world.ents.gen[s.e] === s.gen && (world.ents.flags[s.e]! & F_ALIVE) !== 0;
      if (live && !(s.c.active && !s.c.closed && this.ctx.hides(s.c, s.e))) continue;
      if (live) this.ctx.unspot(s.team, s.e);
      this.spots.splice(k, 1);
    }
  }

  /** Whose entity `e` is to `team`: WHOSE_. */
  private whoseOf(e: number, team: number): number {
    const t = this.ctx.world.ents.team[e]!;
    return t === 0 ? WHOSE_WILD : t === team ? WHOSE_OWN : this.ctx.world.trust.alliances.allied(team, t) ? WHOSE_ALLY : WHOSE_ENEMY;
  }
}
