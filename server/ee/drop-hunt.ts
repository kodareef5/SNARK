// Only the public beacon and things seen on approach guide the trip.
import { CHUNK_SIZE, TICK_RATE } from "../../shared/coords.ts";
import { BOX_OPEN, BOX_SELF, MOVE_AUTO, RESULT_OK } from "../../shared/net/protocol.ts";
import { F_ALIVE, F_HELD, F_PLAYER } from "../../shared/sim/entities.ts";
import { BLUEPRINT_KG, FLAG_BLUEPRINT, type Inventory } from "../../shared/sim/items.ts";
import { V_FOOD, V_HEALTH, V_WATER } from "../../shared/sim/vitals.ts";
import type { Client } from "../game.ts";
import { LONG_TRIP } from "../led-route.ts";
import type { Progression } from "../progression.ts";
import type { EntityRecord } from "../records.ts";
import type { Drop, Supply } from "../supply.ts";
import type { Compiled } from "../../shared/supply/compile.ts";
import { tableKey } from "../../shared/supply/book.ts";
import { simulate } from "../../shared/supply/simulate.ts";
import type { Jobs } from "./jobs.ts";
import type { ProductionStep } from "./production.ts";
import type { AfterDeath } from "./recovery.ts";
import type { Spot } from "./senses.ts";

export interface DropContext extends AfterDeath {
  jobs: Jobs;
  supply: Supply;
  progression: Progression;
  visible(c: Client, e: number): boolean;
}

export interface HuntTrip extends Spot {
  until: number;
  /** The lowest drop level worth this trip: a trip of his own leaves the drops that are beneath him. */
  least?: number;
  /** Chitin the home waits on: a drop of a kind known to hold it counts for more, and is worth going to below `least`. */
  chitin?: number;
  target?: number;
  tried?: number[];
  opened?: number;
  aimUntil?: number;
  visited?: number;
  taken?: number;
  valuable?: boolean;
  reason?: string;
}

type Step = Extract<ProductionStep, { kind: "go" | "wait" | "done" }>;
const MAX_DROPS = 3;
const CONTEST = 24;
const SIGHT = 72;
const RESERVE = 0.85;
const FINAL_WALK = 7;
const RARE = new Set(["core:element", "core:element_shard"]);
/**
 * Chitin a drop must be known to hold, one with another, to be worth going to below his tiers for the paste a build
 * waits on (five paste); and the chitin that counts as much as one more drop beside it. Miami, 2026-12-19: a red
 * provisions drop holds some 240 as chitin, keratin and four to a paste, a yellow one 130, purple armour 90, any other
 * yellow 24; the house waited on 1,600.
 */
export const CHITIN_DROP = 20;
const CHITIN_ANOTHER = 50;

export class DropHunt {
  private readonly ctx: DropContext;

  constructor(ctx: DropContext) {
    this.ctx = ctx;
  }

  available(c: Client, home: Spot, least = 0, chitin = 0): boolean {
    return this.ctx.supply.drops.length > 0 && !!this.pick(c, { ...home, until: this.ctx.world.tick + 900 * TICK_RATE, least, chitin });
  }

  private readonly kinds = new WeakMap<Compiled, Map<string, number>>();

  /**
   * The chitin a drop of this tier and class holds, one with another: chitin, keratin, and four to a paste. Its class is
   * on its beacon for all to see; what is in it is not looked at. Rolled once a table, as the supply report rolls them.
   */
  chitinOf(d: Drop): number {
    const compiled = this.ctx.supply.compiled(), key = tableKey(d.tierKey, d.clsKey);
    let known = this.kinds.get(compiled);
    if (!known) this.kinds.set(compiled, known = new Map());
    const k = key + (d.ringed ? "+" : "");
    let n = known.get(k);
    if (n === undefined) {
      const table = compiled.tables.get(key), roll = table && simulate(compiled, table, d.ringed, 200, 1);
      n = 0;
      for (const i of roll?.items ?? []) n += (i.id === "core:paste" ? 4 : i.id === "core:chitin" || i.id === "core:keratin" ? 1 : 0) * i.count / roll!.n;
      known.set(k, n);
    }
    return n;
  }

  private ready(me: EntityRecord): boolean {
    const v = me.vitals, tick = this.ctx.world.tick;
    return !!v && !me.dead && !me.out && v.at(V_HEALTH, tick) >= 0.6 * v.max[V_HEALTH]! &&
      v.rate[V_HEALTH]! >= 0 && v.at(V_WATER, tick) >= 0.2 * v.max[V_WATER]! && v.at(V_FOOD, tick) >= 0.2 * v.max[V_FOOD]!;
  }

  private contested(c: Client, d: Drop): boolean {
    const { world, visible } = this.ctx, { ents, dims, trust } = world, me = c.ent;
    if (Math.hypot(ents.x[me]! - d.x, ents.z[me]! - d.z) > SIGHT + CONTEST) return false;
    const lo = (p: number) => Math.max(0, Math.floor((p - CONTEST) / CHUNK_SIZE));
    const hi = (p: number, n: number) => Math.min(n - 1, Math.floor((p + CONTEST) / CHUNK_SIZE));
    for (let z = lo(d.z); z <= hi(d.z, dims.chunksZ); z++) for (let x = lo(d.x); x <= hi(d.x, dims.chunksX); x++) {
      for (let e = ents.chunkHead[z * dims.chunksX + x]!; e >= 0; e = ents.next[e]!) {
        if (e === me || (ents.flags[e]! & (F_ALIVE | F_HELD | F_PLAYER)) !== (F_ALIVE | F_PLAYER)) continue;
        if (Math.hypot(ents.x[e]! - d.x, ents.z[e]! - d.z) > CONTEST || !trust.isTarget(ents.team[me]!, ents.team[e]!)) continue;
        if (Math.hypot(ents.x[e]! - ents.x[me]!, ents.y[e]! - ents.y[me]!, ents.z[e]! - ents.z[me]!) <= SIGHT && visible(c, e)) return true;
      }
    }
    return false;
  }

  private safe(c: Client, t: HuntTrip, d: Drop): boolean {
    const { ee, world } = this.ctx;
    return !d.left && d.end > world.tick && (!d.opened || t.opened === d.pid) &&
      world.hf.waterTop(d.x, d.y, d.z) < d.y && ee.safeTrip(c, d.x, d.z) &&
      !ee.care?.unsafeLeg(c, d.x, d.z, t.x, t.z, false) && !this.contested(c, d);
  }

  pick(c: Client, t: HuntTrip): Drop | undefined {
    const { records, world, progression, supply } = this.ctx, { ents, tick } = world;
    const me = records.byPid.get(c.pid);
    if (c.ent < 0 || !me || !this.ready(me)) return;
    const level = progression.level(me), delay = this.ctx.led.flightDelay(c);
    const seconds = (d: number) => d > LONG_TRIP + FINAL_WALK ? Math.min(d / 4, delay + d / 12) : d / 4;
    let choice: Drop | undefined, best = Infinity;
    for (const d of supply.drops) {
      const chitin = t.chitin ? this.chitinOf(d) : 0;
      if (d.left || d.opened || d.level > level || d.level < (t.least ?? 0) && chitin < CHITIN_DROP || t.tried?.includes(d.id)) continue;
      const out = seconds(Math.hypot(ents.x[c.ent]! - d.x, ents.z[c.ent]! - d.z));
      const back = seconds(Math.hypot(t.x - d.x, t.z - d.z));
      const arrival = Math.max(out, (d.land - tick) / TICK_RATE);
      if (arrival - out > 20 || arrival + 10 >= (d.end - tick) / TICK_RATE || arrival + back + 20 >= (t.until - tick) / TICK_RATE) continue;
      const score = (arrival + back / 3 + 8) / (1 + 0.2 * d.count + (d.ringed ? 0.75 : 0) + chitin / CHITIN_ANOTHER);
      if (score < best && this.safe(c, t, d)) {
        best = score;
        choice = d;
      }
    }
    return choice;
  }

  enRoute(c: Client, t: HuntTrip): boolean {
    const { records, world, supply, progression } = this.ctx;
    const d = t.target && supply.get(t.target), me = records.byPid.get(c.pid);
    return !!d && !!me && c.ent >= 0 && world.tick < t.until && this.ready(me) && progression.level(me) >= d.level && this.safe(c, t, d);
  }

  cancel(c: Client, t: HuntTrip): void {
    if (t.opened && c.open === t.opened) this.ctx.containers.close(c);
    delete t.opened;
    delete t.aimUntil;
    delete t.target;
  }

  failed(c: Client, t: HuntTrip, why: string): void {
    t.reason = why;
    this.cancel(c, t);
  }

  private done(c: Client, t: HuntTrip): Step {
    this.cancel(c, t);
    const words = t.valuable ? "Bringing a prize home" : t.taken ? "Bringing supplies home" : t.reason || "No safe drop in reach";
    return { kind: "done", words };
  }

  private load(me: EntityRecord): number {
    const { items } = this.ctx;
    return RESERVE * (me.carryWeight?.[1] ?? 0) - items.inv(me).weight(items.table);
  }

  private take(c: Client, me: EntityRecord, t: HuntTrip, inv: Inventory): Step {
    const { items, world, move } = this.ctx, { table } = items;
    const kg = this.load(me), bag = items.inv(me);
    let slot = -1, amount = 0, valuable = false;
    for (let s = 0; s < inv.cap; s++) {
      const item = inv.item[s]!;
      if (!item) continue;
      const flags = inv.flags[s]!, quality = inv.quality[s]!, plan = !!(flags & FLAG_BLUEPRINT);
      const prize = plan || quality > 0 || RARE.has(world.reg.ids[item]!);
      if (!prize && slot >= 0) continue;
      const weight = (plan ? BLUEPRINT_KG : table.weight[item]!) + (table.weight[inv.ammo[s]!] || 0) * inv.loaded[s]! +
        (table.weight[inv.attach[s]!] || 0);
      const room = bag.room(item, quality, table, flags, inv.editionOf(s), inv.dyeOf(s));
      const n = Math.min(room, inv.count[s]!, weight ? Math.floor(kg / weight) : Infinity);
      if (n < 1) continue;
      slot = s;
      amount = n;
      valuable = prize;
      if (prize) break;
    }
    if (slot < 0) {
      if (inv.used() || t.valuable) return this.done(c, t);
      this.cancel(c, t);
      return { kind: "wait", words: "Looking for another drop" };
    }
    const item = inv.item[slot]!;
    if (move(c, BOX_OPEN, slot, BOX_SELF, MOVE_AUTO, amount, item) !== RESULT_OK) {
      this.failed(c, t, "Pickup refused");
      return this.done(c, t);
    }
    t.taken = (t.taken ?? 0) + 1;
    if (valuable) t.valuable = true;
    return { kind: "wait", words: "Taking supplies", taken: { item, count: amount } };
  }

  step(c: Client, t: HuntTrip): Step {
    const { world, records, containers, supply, led } = this.ctx, { ents, reg, tick } = world;
    const me = records.byPid.get(c.pid);
    if (!me || c.ent < 0 || !c.led || tick >= t.until || !this.ready(me) || this.load(me) <= 0) return this.done(c, t);
    if (t.target && !this.enRoute(c, t)) this.failed(c, t, "Drop gone or unsafe");
    if (!t.target) {
      const tried = t.tried ??= [];
      if (tried.length >= MAX_DROPS || t.valuable) return this.done(c, t);
      const next = this.pick(c, t);
      if (!next) return this.done(c, t);
      t.target = next.id;
      tried.push(next.id);
    }
    const d = supply.get(t.target)!;
    const distance = Math.hypot(ents.x[c.ent]! - d.x, ents.z[c.ent]! - d.z);
    if (distance > 2.5 || Math.abs(ents.y[c.ent]! - d.y) > 2.5) {
      // Landing on the capsule can block every dismount. Walk the last few metres.
      const gap = distance > LONG_TRIP && Number.isFinite(led.flightDelay(c)) ? FINAL_WALK / distance : 0;
      const x = d.x + (ents.x[c.ent]! - d.x) * gap, z = d.z + (ents.z[c.ent]! - d.z) * gap;
      return { kind: "go", x, y: d.y, z, reach: 1.7, words: `To ${d.tierName} drop · ${Math.round(distance)} m` };
    }
    if (!d.landed) return { kind: "wait", words: "Waiting for the capsule to land", wake: Math.min(tick + TICK_RATE, d.land) };
    const box = records.byPid.get(d.pid);
    if (!box || led.riding(c)) return this.done(c, t);
    led.face(c, d.x, d.y + reg.bodyHeight[box.kind]! / 2, d.z);
    if (!t.aimUntil) {
      t.aimUntil = tick + 2 * TICK_RATE;
      return { kind: "wait", words: "Checking the drop" };
    }
    const open = containers.openSupply(c, box);
    if (open === undefined && tick < t.aimUntil) return { kind: "wait", words: "Facing the drop" };
    if (!open || containers.openOf(c) !== box || !box.inv) {
      this.failed(c, t, "Drop out of reach or locked");
      return { kind: "wait", words: "Skipping this drop" };
    }
    if (!t.opened) {
      t.opened = box.pid;
      t.visited = (t.visited ?? 0) + 1;
    }
    return this.take(c, me, t, box.inv);
  }
}
