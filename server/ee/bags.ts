// Bags on the ground. What a harvest gives past what his pack holds is left in a bag at his feet, and so is what an animal
// carried, or a vehicle, or a thing taken apart. A bag lies two minutes. He looks about him as he works, and goes to one
// that holds something worth having: a short act of the mind's (mind/mind.ts), after which his work goes on.
//
// What is worth having hangs on what the home has: hide is, until there are heaps of it, and raw meat is not once there is
// enough to cook. With a full pack he sorts: what is worth nothing goes into the bag for what is. A bag he has judged is
// left alone until something in it changes, and one his player marks (`ee skip bag`) for good. What another tribe's
// survivor left is theirs. The pack of a fallen one is no bag of this kind: his own he goes back for when it is safe
// (recovery.ts), and after a second death in the same place he does not.
import { CHUNK_SIZE, TICK_RATE } from "../../shared/coords.ts";
import { BOX_OPEN, BOX_SELF, MOVE_AUTO, RESULT_OK } from "../../shared/net/protocol.ts";
import { F_ALIVE, F_PROP } from "../../shared/sim/entities.ts";
import { FLAG_BLUEPRINT } from "../../shared/sim/items.ts";
import { COMP_CAST } from "../cast/mark.ts";
import type { Client } from "../game.ts";
import type { EntityRecord } from "../records.ts";
import type { EeState } from "./ee.ts";
import type { ProductionContext } from "./production.ts";
import type { Assignment } from "./work.ts";

/** What a home has enough of, by plain good: past it a bag of the stuff is left where it lies. All else is always worth having. */
const ENOUGH: Readonly<Record<string, number>> = {
  wood: 6000, stone: 8000, thatch: 2500, flint: 800, fiber: 1500, ore: 12000, obsidian: 1500, charcoal: 1500,
  meat: 300, meat_prime: 100, meat_cooked: 100, spoiled_meat: 150, berry: 400, narcoberry: 400, stimberry: 50,
  hide: 5000, chitin: 6000, keratin: 8000,
};
/** What may go out of his pack and into the bag for something better, and how many of it he keeps on him. */
const CHEAP: readonly (readonly [name: string, kept: number])[] = [
  ["spoiled_meat", 0], ["meat", 10], ["stimberry", 0], ["flint", 0], ["thatch", 0], ["narcoberry", 0], ["berry", 60], ["hide", 0],
];
/** What is dear enough to walk for; the rest of what a home is short of is taken where he passes it. */
const DEAR_FROM = 2, NEAR = 14, FAR = 45;
/** Seconds between two looks, and those a bag must lie on beyond the walk to it. */
const LOOK_TICKS = TICK_RATE, SPARE_TICKS = 8 * TICK_RATE;
/** He stands this near to open one, looks at it this long before he tries, and gives it up after that. */
const REACH = 2.3, AIM_TICKS = 3 * TICK_RATE;
/** How long its window stands before he moves anything, and between two stacks. */
const OPEN_TICKS = Math.round(0.8 * TICK_RATE), MOVE_TICKS = Math.round(0.25 * TICK_RATE);
/** How full he fills his pack from one, and how long one he could not have is left alone. */
const FILL = 0.9, AGAIN_TICKS = 40 * TICK_RATE;
/** The most he keeps in mind, for `ee bags`. */
const KNOWN_MOST = 40;

interface Verdict {
  /** What it held then, and the tick until which that stands, for what may be other by then. */
  version: number;
  until: number;
  why: string;
  what: string;
  hand?: boolean;
}

interface Visit {
  pid: number;
  since: number;
  opened?: number;
  next: number;
  taken: number;
}

export class Bags {
  private readonly ctx: ProductionContext;
  /** Whether he is at something that a step aside would spoil: a pen, an animal asleep (trap.ts, collect.ts). */
  private readonly engaged: (c: Client) => boolean;
  private readonly known = new WeakMap<Client, Map<number, Verdict>>();
  private readonly visits = new WeakMap<Client, Visit>();
  private readonly looked = new WeakMap<Client, number>();

  constructor(ctx: ProductionContext, engaged: (c: Client) => boolean) {
    this.ctx = ctx;
    this.engaged = engaged;
  }

  private name(item: number): string {
    return this.ctx.world.reg.ids[item]!.slice(5);
  }

  private verdicts(c: Client): Map<number, Verdict> {
    let m = this.known.get(c);
    if (!m) this.known.set(c, m = new Map());
    return m;
  }

  /** How many of each plain good his home's boxes hold, read once for a look. */
  private stock(c: Client, st: EeState): (name: string) => number {
    const { stores } = this.ctx, home = st.home || st.anchored ? { x: st.homeX, z: st.homeZ } : st.site;
    const boxes = home ? stores.forHome(c, stores.list(c, home)) : [], known = new Map<string, number>();
    return name => {
      let n = known.get(name);
      if (n === undefined) known.set(name, n = boxes.reduce((sum, b) => sum + (b.inv?.total(this.ctx.world.reg.index.get("core:" + name) ?? 0) ?? 0), 0));
      return n;
    };
  }

  /** What one of an item is to him now: 0 nothing, 1 a plain good the home is short of, 2 anything that takes finding or making. */
  private worth(item: number, flags: number, stock: (name: string) => number): number {
    const name = this.name(item), enough = ENOUGH[name];
    if (flags & FLAG_BLUEPRINT || enough === undefined) return 2;
    if (stock(name) >= enough) return 0;
    return name === "hide" || name === "chitin" || name === "keratin" ? 2 : 1;
  }

  /** Whether a container that lies about is his to look into: no survivor's of another tribe, no fallen one's pack, and no part of a story. */
  private his(me: EntityRecord, bag: EntityRecord): boolean {
    const { records } = this.ctx;
    if (bag.deathKit || bag.extra.has(COMP_CAST)) return false;
    const owner = this.ctx.bagOwner?.(bag.pid) ?? 0;
    return !owner || owner === me.pid || records.byPid.get(owner)?.team === me.team;
  }

  private judge(c: Client, bag: EntityRecord, why: string, ticks = Infinity, hand = false): void {
    const m = this.verdicts(c), inv = bag.inv!, what = new Map<string, number>();
    for (let s = 0; s < inv.cap; s++) if (inv.item[s]) what.set(this.name(inv.item[s]!), (what.get(this.name(inv.item[s]!)) ?? 0) + inv.count[s]!);
    m.delete(bag.pid);
    m.set(bag.pid, { version: inv.version, until: this.ctx.world.tick + ticks, why, what: [...what].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, n]) => `${n} ${k.replaceAll("_", " ")}`).join(", "), ...(hand && { hand }) });
    if (m.size > KNOWN_MOST) m.delete(m.keys().next().value!);
  }

  private left(c: Client, bag: EntityRecord): boolean {
    const v = this.verdicts(c).get(bag.pid);
    return !!v && (!!v.hand || v.version === bag.inv!.version && v.until > this.ctx.world.tick);
  }

  /** The lying containers within `reach` metres that have something in them, the nearest first. */
  private around(c: Client, me: EntityRecord, reach: number): { bag: EntityRecord; d: number }[] {
    const { world: { ents, dims, reg }, records } = this.ctx, x = ents.x[c.ent]!, z = ents.z[c.ent]!, out: { bag: EntityRecord; d: number }[] = [];
    const bagKind = reg.index.get("core:bag") ?? -1, cacheKind = reg.index.get("core:cache") ?? -1;
    const lo = (v: number) => Math.max(0, Math.floor((v - reach) / CHUNK_SIZE)), hi = (v: number, n: number) => Math.min(n - 1, Math.floor((v + reach) / CHUNK_SIZE));
    for (let cz = lo(z); cz <= hi(z, dims.chunksZ); cz++) for (let cx = lo(x); cx <= hi(x, dims.chunksX); cx++) {
      for (let e = ents.chunkHead[cz * dims.chunksX + cx]!; e >= 0; e = ents.next[e]!) {
        if (ents.kind[e] !== bagKind && ents.kind[e] !== cacheKind || !(ents.flags[e]! & F_PROP) || !(ents.flags[e]! & F_ALIVE)) continue;
        const d = Math.hypot(ents.x[e]! - x, ents.z[e]! - z), bag = d <= reach ? records.byPid.get(ents.pid[e]!) : undefined;
        if (bag?.inv && bag.inv.used() > 0 && this.his(me, bag)) out.push({ bag, d });
      }
    }
    return out.sort((a, b) => a.d - b.d);
  }

  /** What he would take of a bag now: the dearest first. `full` where his pack has no room for any of it. */
  private sort(c: Client, me: EntityRecord, st: EeState, bag: EntityRecord): { slot: number; item: number; n: number; worth: number }[] | "full" | "poor" {
    const { items } = this.ctx, inv = bag.inv!, stock = this.stock(c, st), rows: { slot: number; item: number; n: number; worth: number }[] = [];
    let some = false;
    for (let s = 0; s < inv.cap; s++) {
      const item = inv.item[s]!, worth = item ? this.worth(item, inv.flags[s]!, stock) : 0;
      if (!worth) continue;
      some = true;
      const n = Math.min(inv.count[s]!, this.fits(me, item, inv.flags[s]!));
      if (n > 0) rows.push({ slot: s, item, n, worth });
      // No room as he is, but there is something in his pack he would give for it.
      else if (worth >= DEAR_FROM && this.spare(me, item, stock) !== undefined) rows.push({ slot: s, item, n: 0, worth });
    }
    if (!some) return "poor";
    return rows.length ? rows.sort((a, b) => b.worth - a.worth || b.n * (items.table.weight[b.item]! + .01) - a.n * (items.table.weight[a.item]! + .01)) : "full";
  }

  private fits(me: EntityRecord, item: number, flags: number): number {
    const { items } = this.ctx, inv = items.inv(me), kg = items.table.weight[item]!;
    const free = FILL * (me.carryWeight?.[1] ?? Infinity) - inv.weight(items.table);
    return Math.max(0, Math.min(flags & FLAG_BLUEPRINT ? Number(inv.used() < inv.bag) : inv.room(item, 0, items.table), kg ? Math.floor(free / kg) : Infinity));
  }

  /** A stack in his pack that is worth nothing to him now and may go for something that is. */
  private spare(me: EntityRecord, wanted: number, stock: (name: string) => number): { slot: number; item: number; n: number } | undefined {
    const { items, world: { reg } } = this.ctx, inv = items.inv(me);
    for (const [name, kept] of CHEAP) {
      const item = reg.index.get("core:" + name) ?? 0, over = item && item !== wanted ? inv.total(item) - kept : 0;
      if (over <= 0 || this.worth(item, 0, stock) > 0 && name !== "meat" && name !== "spoiled_meat") continue;
      for (let s = inv.bag - 1; s >= 0; s--) if (inv.item[s] === item && !(inv.flags[s]! & FLAG_BLUEPRINT)) return { slot: s, item, n: Math.min(over, inv.count[s]!) };
    }
  }

  /** A bag worth a step aside, as an act for the mind: none while he is at something that will not wait. */
  next(c: Client, st: EeState): Assignment | undefined {
    const { world: { ents, hf, tick }, records, ee } = this.ctx, me = records.byPid.get(c.pid);
    if (!me || c.ent < 0 || c.open || !st.active || tick < (this.looked.get(c) ?? 0) || this.engaged(c)) return;
    this.looked.set(c, tick + LOOK_TICKS);
    for (const { bag, d } of this.around(c, me, FAR)) {
      if (this.left(c, bag)) continue;
      const lies = bag.expiresAt - tick, rows = this.sort(c, me, st, bag);
      if (rows === "poor") {
        this.judge(c, bag, "nothing I need in it");
        continue;
      }
      if (rows === "full") {
        this.judge(c, bag, "no room in my pack", AGAIN_TICKS);
        continue;
      }
      if (rows[0]!.worth < DEAR_FROM && d > NEAR || lies < SPARE_TICKS + d / 4 * TICK_RATE) continue;
      if (Math.abs(bag.y - ents.y[c.ent]!) > 4 || hf.waterAt(bag.x, bag.z) > bag.y + 1 || !ee.safeTrip(c, bag.x, bag.z, false)) continue;
      this.visits.set(c, { pid: bag.pid, since: 0, next: 0, taken: 0 });
      return { auto: "loot", mode: "trip", x: bag.x, y: bag.y, z: bag.z, reach: 1.4, fly: false, target: bag.pid, label: "a bag on the ground" };
    }
  }

  /** One turn at the bag he went to: the walk goes on, he is at it, it is done, or what is wrong. */
  turn(c: Client, st: EeState, a: Assignment): "go" | "stay" | "done" | string {
    const { world: { ents, reg, tick }, records, led, containers, items, move } = this.ctx, me = records.byPid.get(c.pid), bag = records.byPid.get(a.target ?? 0);
    const t = this.visits.get(c);
    const over = (why?: string): "done" => {
      if (bag && c.open === bag.pid) containers.close(c);
      if (bag?.inv?.used() && why) this.judge(c, bag, why, why === "no room in my pack" ? AGAIN_TICKS : Infinity);
      this.visits.delete(c);
      return "done";
    };
    // Somebody had it, or its time is up.
    if (!me || !t || t.pid !== a.target || !bag?.inv || bag.inv.used() === 0 || bag.expiresAt <= tick) return over();
    if (Math.hypot(bag.x - ents.x[c.ent]!, bag.z - ents.z[c.ent]!) > REACH) return "go";
    if (tick < t.next) return "stay";
    if (c.open !== bag.pid) {
      if (c.open) return over("I had my hands full");
      t.since ||= tick;
      led.face(c, bag.x, bag.y + reg.bodyHeight[bag.kind]! / 2, bag.z);
      t.next = tick + 4;
      if (containers.openBag(c, bag)) {
        t.opened = tick;
        t.next = tick + OPEN_TICKS;
      } else if (tick - t.since > AIM_TICKS) return over("I cannot get at it");
      return "stay";
    }
    const rows = this.sort(c, me, st, bag);
    if (typeof rows === "string") return over(rows === "full" ? "no room in my pack" : "nothing I need in it");
    const row = rows[0]!;
    t.next = tick + MOVE_TICKS;
    if (row.n > 0) {
      if (move(c, BOX_OPEN, row.slot, BOX_SELF, MOVE_AUTO, row.n, row.item) !== RESULT_OK) return over("it would not come out");
      t.taken += row.n;
      return "stay";
    }
    // His pack is full: what is worth nothing to him goes into the bag for it.
    const give = this.spare(me, row.item, this.stock(c, st)), had = give ? items.inv(me).total(give.item) : 0;
    if (!give || move(c, BOX_SELF, give.slot, BOX_OPEN, MOVE_AUTO, give.n, give.item) !== RESULT_OK || items.inv(me).total(give.item) >= had) return over("no room in my pack");
    return "stay";
  }

  /** A walk to one came to nothing. */
  failed(c: Client, a: Assignment, why: string): void {
    const bag = this.ctx.records.byPid.get(a.target ?? 0);
    if (bag?.inv) this.judge(c, bag, why.slice(0, 60));
    this.visits.delete(c);
  }

  /** His player marks the nearest bag: it is not wanted. */
  skip(c: Client): string {
    const me = this.ctx.records.byPid.get(c.pid), near = me && c.ent >= 0 ? this.around(c, me, 12)[0] : undefined;
    if (!near) return "";
    this.judge(c, near.bag, "you do not want it", Infinity, true);
    return this.verdicts(c).get(near.bag.pid)!.what;
  }

  /** What he left lying of late that still lies there, and why. */
  list(c: Client): string {
    const { records, world: { tick } } = this.ctx;
    const rows = [...this.verdicts(c)].flatMap(([pid, v]) => {
      const bag = records.byPid.get(pid);
      return bag && bag.expiresAt > tick ? [`${v.what || "a bag"}: ${v.why}`] : [];
    });
    return rows.length ? "Bags I leave: " + rows.slice(-5).join(" / ") : "No bag about that I would leave";
  }
}
