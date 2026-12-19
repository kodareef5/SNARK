import { localPlaces, shoreDelivery } from "./settlement.ts";
import { preference } from "./guide.ts";
// Swim from a dry bank, pick with the normal use ray and take a route of nearby shells.
import { JET_HELMET, MODE_SWIM } from "../../shared/sim/character.ts";
import { F_ALIVE } from "../../shared/sim/entities.ts";
import { geography, type Shell } from "./geography.ts";
import { CHUNK_SIZE, TICK_RATE } from "../../shared/coords.ts";
import { MICRO } from "../../shared/sim/lazy.ts";
import { V_HEALTH, V_OXYGEN } from "../../shared/sim/vitals.ts";
import type { Client } from "../game.ts";
import type { EntityRecord } from "../records.ts";
import { ENEMY_FOUNDATION, ENEMY_PILLAR } from "../build.ts";
import { EE } from "./ee.ts";
import { swims } from "./deposits.ts";
import type { Production, ProductionContext, ProductionStep, ProductionTask } from "./production.ts";

import { recent, rested } from "./voyage.ts";

type Spot = { x: number; z: number };
interface Bed extends Spot {
  y: number;
  key: number;
  bank: Spot;
  dive?: boolean;
}
interface Trip {
  bed: Bed;
  before: number;
  landing?: Spot;
  stored?: number;
  phase: "bank" | "pick" | "back" | "home" | "store";
  walks: number;
  looks: number;
  reached: number;
  coast: number;
  misses: number;
  tried: Set<number>;
  until: number;
}

const WALKS = 2, SHELF = 3.35, SWIM = 45, CACHE = 20 * TICK_RATE;
const go = (spot: Spot, words: string, water = false): Extract<ProductionStep, { kind: "go" }> =>
  ({ kind: "go", x: spot.x, z: spot.z, y: NaN, reach: water ? 1 : 2, words, ...(water && { fly: false, pad: false }) });
/** A walk the trip can do without: with no way there it counts as walked out, and the trip goes on to the next bed or home. */
const pass = (t: Trip, spot: Spot, words: string, water = false): ProductionStep => ({
  ...go(spot, words, water),
  missed: why => /found no way/.test(why) && (t.walks = WALKS, true),
});

export class Clams {
  private readonly trips = new WeakMap<ProductionTask, Trip>();
  private readonly seen = new WeakMap<Client, { home: Spot; tick: number; bed?: Bed }>();
  private readonly missed = new WeakMap<Client, Map<number, number>>();
  private readonly ctx: ProductionContext;
  private readonly shop: Production;
  constructor(ctx: ProductionContext, shop: Production) {
    this.ctx = ctx;
    this.shop = shop;
  }

  chart(): void {
    if (this.ctx.harvest) geography(this.ctx.world).advance(this.ctx.harvest);
  }

  /** Up to six ordinary harvests toward later electronics. Only a diver stocks ahead. */
  reserve(c: Client, pearl: number): number {
    const { harvest, world } = this.ctx;
    if (!harvest || !this.helmet(c) || !geography(world).clams.length) return 0;
    return Math.min(900, Math.round(18 * (harvest.rules?.num("HarvestAmountMultiplier") ?? 1)
      * (harvest.lists?.multipliers("HarvestResourceItemAmountClassMultipliers")?.get(pearl) ?? 1)));
  }

  /** Leaves a bed alone for so many seconds. */
  private miss(c: Client, key: number, seconds: number): void {
    let missed = this.missed.get(c);
    if (!missed) this.missed.set(c, missed = new Map());
    if (missed.size >= 128) missed.delete(missed.keys().next().value!);
    missed.set(key, this.ctx.world.tick + seconds * TICK_RATE);
    this.seen.delete(c);
  }

  private helmet(c: Client): boolean {
    const me = this.ctx.records.byPid.get(c.pid);
    return c.ent >= 0 && me?.part(EE)?.policy?.suit !== false && !!(this.ctx.world.ents.jetGear[c.ent]! & JET_HELMET);
  }

  private clear(c: Client, at: Spot): boolean {
    const { world: { dims, ents, reg } } = this.ctx;
    const shark = reg.index.get("core:great_white_shark");
    if (!shark) return true;
    for (let z = Math.max(0, Math.floor((at.z - 36) / CHUNK_SIZE)); z <= Math.min(dims.chunksZ - 1, Math.floor((at.z + 36) / CHUNK_SIZE)); z++)
      for (let x = Math.max(0, Math.floor((at.x - 36) / CHUNK_SIZE)); x <= Math.min(dims.chunksX - 1, Math.floor((at.x + 36) / CHUNK_SIZE)); x++)
        for (let e = ents.chunkHead[z * dims.chunksX + x]!; e >= 0; e = ents.next[e]!)
          if (ents.kind[e] === shark && ents.flags[e]! & F_ALIVE && ents.team[e] !== ents.team[c.ent] &&
            Math.hypot(at.x - ents.x[e]!, at.z - ents.z[e]!) < 36) return false;
    return true;
  }

  /** Find a short swim after the long land leg. Look on both sides of a channel. */
  private shore(c: Client, home: Spot, shell: Shell, camp?: Spot): Spot | undefined {
    const { hf } = this.ctx.world, angle = Math.atan2(home.z - shell.z, home.x - shell.x);
    for (let d = 3; d <= 150; d += 4) for (let i = 0; i < 12; i++) {
      const a = angle + i * Math.PI / 6;
      const x = shell.x + d * Math.cos(a), z = shell.z + d * Math.sin(a);
      if (x < 3 || z < 3 || x > hf.sizeX - 3 || z > hf.sizeZ - 3) continue;
      // A later dive or a saved camp can put the old landing under our own roof.
      if (camp && Math.hypot(x - camp.x, z - camp.z) < 10) continue;
      const y = hf.heightAt(x, z);
      if (hf.waterTop(x, y, z) > y || !this.ctx.ee.safeTrip(c, x, z, false)) continue;
      return { x, z };
    }
  }

  private route(c: Client, me: EntityRecord, home: Spot, trip?: Trip, changeBank = false): Bed | undefined {
    const { world: w, ee } = this.ctx;
    if (!this.helmet(c) || trip && trip.tried.size >= 10) return;
    if (!geography(w).complete) return;
    const skip = this.missed.get(c);
    const use = (b: Shell) => b.depth <= 24 && !trip?.tried.has(b.key) && (skip?.get(b.key) ?? 0) <= w.tick && this.stands(b.key);
    const map = geography(w);
    const shells = trip ? map.nearest(trip.bed, use, 16, changeBank ? Math.min(1100, 3600 - trip.coast) : 130) : map.route(home, use);
    const camp = localPlaces(me, w).find(s => s.id === "shore")?.camp;
    // Compare proven rates only for the outbound leg. Under water the next safe
    // shell stays nearest, even when a distant bank paid more on a previous day.
    if (!trip) {
      const trials = shells.map((bed, order) => {
        const past = recent(w, me, bed, "clams", "core:silica_pearls");
        return { bed, order, past, rate: past ? past.amount / past.seconds : 0 };
      }).filter(t => rested(w, t.past));
      trials.sort((a, b) => b.rate - a.rate || a.order - b.order);
      shells.splice(0, shells.length, ...trials.map(t => t.bed));
    }
    for (const shell of shells) {
      if (w.claims.enemyNear(me.team, shell.x, shell.z, ENEMY_FOUNDATION, ENEMY_PILLAR) ||
          !ee.safeTrip(c, shell.x, shell.z, false) || !this.clear(c, shell)) continue;
      const bank = this.shore(c, home, shell, camp);
      if (bank) return { ...shell, bank, dive: true };
    }
  }

  destination(c: Client): Spot | undefined {
    const bed = this.seen.get(c)?.bed;
    return bed && { x: bed.x, z: bed.z };
  }

  private ready(c: Client, me: EntityRecord, item: number, home: Spot): boolean {
    const { items, harvest, world: { tick } } = this.ctx, v = me.vitals;
    if (!harvest || c.ent < 0 || me.out || !v || v.at(V_HEALTH, tick) < .6 * v.max[V_HEALTH]!) return false;
    // Leave at least half a minute of air even if movement under the surface consumes three points per second.
    if (!this.helmet(c) && v.max[V_OXYGEN]! && v.at(V_OXYGEN, tick) < Math.max(.75 * v.max[V_OXYGEN]!, 90 * MICRO)) return false;
    const clam = this.ctx.world.reg.defs[this.ctx.world.reg.index.get("core:clam") ?? 0];
    const max = clam?.type === "node" && clam.yields.find(y => y.item === "core:silica_pearls")?.max;
    if (!max) return false;
    const n = Math.round(max * (harvest.rules?.num("HarvestAmountMultiplier") ?? 1)
      * (harvest.lists?.multipliers("HarvestResourceItemAmountClassMultipliers")?.get(item) ?? 1));
    const [load, cap] = me.carryWeight ?? [0, Infinity];
    if (!n || load + n * items.table.weight[item]! > cap * .8 || items.inv(me).room(item, 0, items.table) < n) return false;
    let room = 0;
    for (const box of this.ctx.stores.list(c, home)) {
      room += items.inv(box).room(item, 0, items.table);
      if (room >= n) return true;
    }
    return false;
  }

  private stands(key: number): boolean {
    const { harvest, world: { reg } } = this.ctx, chunk = key >> 8, slot = key & 255;
    if (!harvest) return false;
    return harvest.field.store.chunks[chunk]
      ? harvest.field.standing(chunk, slot) === reg.index.get("core:clam")
      : harvest.regrowsAt(chunk, slot) === 0;
  }

  // Choose the first dry bank on the home side. Reject channels that deepen, or require a second swim to get home.
  private bank(c: Client, home: Spot, at: Spot): Spot | undefined {
    const { world: { hf }, ee } = this.ctx;
    const d = Math.hypot(home.x - at.x, home.z - at.z);
    for (let i = 1; i <= Math.min(SWIM, d); i++) {
      const x = at.x + (home.x - at.x) * i / d, z = at.z + (home.z - at.z) * i / d;
      const y = hf.heightAt(x, z), deep = hf.waterTop(x, y, z) - y;
      if (deep > SHELF || !ee.safeTrip(c, x, z, false)) return;
      if (deep <= 0) return swims(this.ctx.world, home, { x, z }) ? undefined : { x, z };
    }
  }

  private find(c: Client, me: EntityRecord, home: Spot): Bed | undefined {
    const { world, harvest, tune, ee } = this.ctx, { dims, hf, tick, reg } = world;
    if (!harvest) return;
    const last = this.seen.get(c);
    if (last && last.home.x === home.x && last.home.z === home.z && (!last.bed || !!last.bed.dive === this.helmet(c)) && tick - last.tick < CACHE) {
      return last.bed && this.stands(last.bed.key) ? last.bed : undefined;
    }
    const source = harvest.field.source, clam = reg.index.get("core:clam"), skip = this.missed.get(c);
    const r = Math.min(tune.PatchMetres, 600), p = { kind: 0, form: 0, x: 0, y: 0, z: 0, yaw: 0 };
    let best: Bed | undefined, least = r;
    const lo = (v: number) => Math.max(0, Math.floor((v - r) / CHUNK_SIZE));
    const hi = (v: number, n: number) => Math.min(n - 1, Math.floor((v + r) / CHUNK_SIZE));
    for (let z = lo(home.z); z <= hi(home.z, dims.chunksZ); z++) for (let x = lo(home.x); x <= hi(home.x, dims.chunksX); x++) {
      const chunk = z * dims.chunksX + x;
      for (let i = 0; i < source.perChunk; i++) {
        source.at(chunk, i, p);
        if (p.kind !== clam) continue;
        const key = chunk * 256 + i, d = Math.hypot(home.x - p.x, home.z - p.z);
        if (d > least || (skip?.get(key) ?? 0) > tick || !this.stands(key)) continue;
        const depth = hf.waterTop(p.x, p.y, p.z) - p.y;
        if (depth <= 0 || depth > SHELF || !ee.safeTrip(c, p.x, p.z, false)
          || world.claims.enemyNear(me.team, p.x, p.z, ENEMY_FOUNDATION, ENEMY_PILLAR)) continue;
        const bank = this.bank(c, home, p);
        if (bank) { best = { key, bank, x: p.x, y: p.y, z: p.z }; least = d; }
      }
    }
    if (this.helmet(c)) {
      this.chart();
      if (!best) best = this.route(c, me, home);
      else best.dive = true;
    }
    this.seen.set(c, { home: { x: home.x, z: home.z }, bed: best, tick });
    return best;
  }

  any(c: Client, home: Spot): boolean {
    const { records, world: { reg } } = this.ctx, me = records.byPid.get(c.pid), item = reg.index.get("core:silica_pearls");
    return !!(c.ent >= 0 && me && item && this.find(c, me, home) && this.ready(c, me, item, home));
  }

  step(c: Client, me: EntityRecord, task: ProductionTask): ProductionStep {
    const { led, world, items, jobs, stores, ee } = this.ctx, { reg, ents, tick } = world;
    const home = task.anchor!, item = reg.index.get("core:silica_pearls")!, bag = items.inv(me);
    const here = (at: Spot) => Math.hypot(ents.x[c.ent]! - at.x, ents.z[c.ent]! - at.z);
    const blocked: ProductionStep = { kind: "blocked", words: "No safe clam bed in reach" };
    let t = this.trips.get(task);
    if (!t) {
      if (!this.ready(c, me, item, home) || !ee.safeTrip(c, home.x, home.z, false)) return blocked;
      const bed = this.find(c, me, home);
      if (!bed) return blocked;
      this.trips.set(task, t = { bed, before: bag.total(item), phase: "bank", walks: 0, looks: 0, reached: 0, coast: 0, misses: 0, tried: new Set(), until: 0 });
    }
    const bed = t.bed, bank = bed.bank;
    if (t.phase === "bank") {
      if (here(bank) > 3 && t.walks++ < WALKS) return pass(t, bank, "Walking to a clam bed");
      t.phase = here(bank) <= 3 ? "pick" : "home";
      // The same bed is the first choice of the next trip too.
      if (t.phase === "home") this.miss(c, bed.key, 600);
      t.walks = 0;
    }
    if (t.phase === "pick" && bed.dive) {
      const e = c.ent, depth = world.hf.waterTop(bed.x, bed.y, bed.z) - bed.y;
      const safe = this.helmet(c) && this.ready(c, me, item, home) && this.clear(c, bed) &&
        this.clear(c, { x: ents.x[e]!, z: ents.z[e]! }) && ee.safeTrip(c, bed.x, bed.z, false) &&
        !world.claims.enemyNear(me.team, bed.x, bed.z, ENEMY_FOUNDATION, ENEMY_PILLAR);
      t.until ||= tick + (30 + Math.ceil(here(bed))) * TICK_RATE;
      if (safe && tick < t.until && this.stands(bed.key)) {
        const down = ents.y[e]! > bed.y + 1.1 && depth > SHELF;
        if ((down || here(bed) > 1.2) && ents.mode[e] === MODE_SWIM && led.swimTo(c, bed.x, bed.y + .24, bed.z))
          return { kind: "wait", words: "Diving for pearls", wake: tick + 3 };
        if (here(bed) > 1.4 && t.walks++ < WALKS) return pass(t, bed, "Swimming to the clam bed", true);
        if (here(bed) <= 1.4 && t.looks < 5) {
          if (!t.looks || !jobs.pickPlant(c, bed.key)) {
            led.face(c, bed.x, bed.y + .1, bed.z);
            t.looks++;
            return { kind: "wait", words: "Picking a clam", wake: tick + 3 };
          }
        }
      }
      const old = t.reached;
      t.reached = task.made = Math.max(0, bag.total(item) - t.before);
      t.tried.add(bed.key);
      this.seen.delete(c);
      if (t.reached <= old) {
        const missed = this.missed.get(c) ?? new Map<number, number>();
        t.misses++;
        if (missed.size >= 128) missed.delete(missed.keys().next().value!);
        // A failed ocean crossing should not send every new job to this same inlet.
        const radius = safe ? 0 : 180;
        for (const shell of geography(world).nearest(bed, () => true, 32, radius)) {
          if (missed.size >= 128) missed.delete(missed.keys().next().value!);
          missed.set(shell.key, tick + (safe ? 180 : 3600) * TICK_RATE);
        }
        missed.set(bed.key, tick + (safe ? 180 : 3600) * TICK_RATE);
        this.missed.set(c, missed);
      }
      // Finish a paying trip with a useful load, bounded even when the requirement is enormous.
      const remote = Math.hypot(home.x - bed.x, home.z - bed.z) > 600;
      const next = safe && t.misses < 2 && (remote || t.reached < Math.max(1, task.amount)) && this.route(c, me, home, t);
      if (next) {
        t.bed = next;
        t.until = t.looks = t.walks = 0;
        return { kind: "wait", words: "Next clam", wake: tick + 1 };
      }
      t.phase = "back";
      t.walks = 0;
    }
    if (t.phase === "pick") {
      if (this.ready(c, me, item, home) && this.stands(bed.key) && ee.safeTrip(c, bed.x, bed.z, false)
        && ee.safeTrip(c, bank.x, bank.z, false) && ee.safeTrip(c, home.x, home.z, false)
        && !world.claims.enemyNear(me.team, bed.x, bed.z, ENEMY_FOUNDATION, ENEMY_PILLAR)
        && led.reachable(c, bank.x, NaN, bank.z, 1)) {
        if (here(bed) > 1.4) {
          if (t.walks++ < WALKS && led.reachable(c, bed.x, NaN, bed.z, 1)) return pass(t, bed, "Swimming to a shallow clam", true);
        } else if (t.looks < 4) {
          if (!t.looks || !jobs.pickPlant(c, bed.key)) {
            led.face(c, bed.x, bed.y + .1, bed.z);
            t.looks++;
            return { kind: "wait", words: "Picking a clam", wake: tick + 5 };
          }
          task.made = Math.max(0, bag.total(item) - t.before);
        }
      }
      this.seen.delete(c);
      if (!task.made) this.miss(c, bed.key, 120);
      t.phase = "back";
      t.walks = 0;
    }
    if (t.phase === "back") {
      if (here(bank) > 2 && t.walks++ < WALKS) return pass(t, bank, "Returning to shore", true);
      if (here(bank) <= 3 && task.made && !t.landing) t.landing = bank;
      // Walk or fly between patches only after surfacing on a safe shore. An isolated shell
      // need not cost a second round trip from home. Keep a hard cap on total detour and misses.
      if (bed.dive && here(bank) <= 3 && Math.hypot(home.x - bed.x, home.z - bed.z) > 600 &&
          t.misses < 2 && t.coast < 3600 && this.clear(c, bank) && this.ready(c, me, item, home) &&
          ee.safeTrip(c, bank.x, bank.z, false)) {
        const next = this.route(c, me, home, t, true);
        if (next) {
          t.coast += Math.hypot(next.x - bed.x, next.z - bed.z);
          t.bed = next;
          t.phase = "bank";
          t.until = t.looks = t.walks = 0;
          return { kind: "wait", words: "Continuing along the coast", wake: tick + 1 };
        }
      }
      t.phase = "home";
      t.walks = 0;
    }
    if (t.phase === "home") {
      if (here(home) > 4 && t.walks++ < WALKS) return go(home, "Returning from the shore");
      if (!task.made || here(home) > 4) return blocked;
      t.phase = "store";
    }
    if (preference(me, world.mapHash).keep.includes(reg.ids[item]!)) return { kind: "done", words: "Kept the pearls in your pack" };
    const n = bag.total(item) - t.before;
    if (n <= 0) {
      if (t.landing && t.stored && task.autopilot) {
        shoreDelivery(world, this.ctx.records, me, home, t.landing, t.stored);
        delete t.landing;
      }
      return { kind: "done", words: "Stored silica pearls" };
    }
    const box = stores.delivery(c, stores.list(c, home, item), item, n).find(b => items.inv(b).room(item, 0, items.table) > 0);
    if (!box) return { kind: "blocked", words: "No room to store the pearls" };
    const before = items.inv(box).total(item);
    const step = this.shop.store(c, task, box.pid, item, Math.min(n, items.inv(box).room(item, 0, items.table)));
    t.stored = (t.stored ?? 0) + Math.max(0, items.inv(box).total(item) - before);
    return step.kind === "done" ? { kind: "wait", words: "Storing silica pearls" } : step;
  }
}
