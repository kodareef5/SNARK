import { fieldDelivery } from "./settlement.ts";
import { preference } from "./guide.ts";
import { geography } from "./geography.ts";
// The street's wrecks hold what no rock on dry land gives: crystal, oil, electronics, polymer and gasoline, with ingots and
// ore besides. He goes to the nearest that still has what the home is short of, searches what was left in it, takes it
// apart with his pick, and goes on to the next until the home has enough or his pack is as full as he flies with. Then he
// brings the haul home and puts it in the boxes.
import type { ItemDef } from "../../shared/content/defs.ts";
import { CHUNK_SIZE, TICK_RATE } from "../../shared/coords.ts";
import { BOX_OPEN, BOX_SELF, MOVE_AUTO, RESULT_OK, RESULT_WAIT } from "../../shared/net/protocol.ts";
import { EE, flies } from "./ee.ts";
import { BTN_PRIMARY } from "../../shared/sim/character.ts";
import { FLAG_BLUEPRINT, HOTBAR_SLOTS } from "../../shared/sim/items.ts";
import { recent, rested, type Voyage } from "./voyage.ts";
import { rungAt, rungShare } from "../../shared/world/breaking.ts";
import { HIT_STRUCTURE, castWorld, rayHit } from "../../shared/world/ray.ts";
import { STRUCT_SEARCH, STRUCT_USE } from "../../shared/world/upkeep.ts";
import { ENEMY_FOUNDATION, ENEMY_PILLAR } from "../build.ts";
import type { Client } from "../game.ts";
import { placeFree } from "../place.ts";
import type { EntityRecord } from "../records.ts";
import { LIGHT_SHARE } from "./jobs.ts";
import type { Production, ProductionContext, ProductionStep, ProductionTask } from "./production.ts";
import { STORAGE_NEAR } from "./storage.ts";

type Spot = { x: number; z: number };

/** Metres he stands off a wreck's side, and how near he has to come to that place to work from it. */
const STAND = 0.7, NEAR = 1.4;
/** Sides of a wreck he tries, an eighth of a turn apart, and the seconds of blows that take nothing off before the next. */
const SIDES = 8, STALL = 4;
/** Ticks he holds a blow, and between his looks while he works. */
const HOLD = TICK_RATE, LOOK = Math.ceil(TICK_RATE / 2);
/** Heights over the ground a level look is tried at to meet a wreck's side. */
const HEIGHTS: readonly number[] = [0.9, 0.5, 1.3];
/** Ticks a look over the streets for wrecks is good for. */
const KNOWN_TICKS = 20 * TICK_RATE;
/** The most wrecks of one trip, so that a fault cannot keep him out. */
const WRECKS_MOST = 12;
/**
 * Ticks a wreck he could not work from any side is left alone, and how many he sets out for and comes nowhere near before
 * he goes home. The nearest wreck is always the first choice: with nothing kept of it he went to the same two for an hour.
 */
const SHUN_TICKS = 1800 * TICK_RATE, LOST_MOST = 3;
/** Metres from a wreck within which a walk with no way speaks of that side of it, not of the wreck. */
const BESIDE = 30;

interface Trip {
  /** What he carried of each thing when he set out: what is over at the end is the haul. */
  had: Map<number, number>;
  /** Wrecks he could not work, and how many he has taken apart. */
  skip: Set<number>;
  done: number;
  /** The wreck he is at, the side he tries, where he stands for it and where his blow lands. */
  ref?: number;
  side: number;
  /** The way he first came to it, which its sides are counted from: counted from where he stands, they changed as he walked. */
  turn?: number;
  stand?: { x: number; y: number; z: number; ax: number; ay: number; az: number };
  /** Walks toward that place that ended short of it. */
  walks: number;
  /** Wrecks he set out for and came nowhere near. */
  lost?: number;
  /** Its health at his last look, and the tick it last fell. */
  hp?: number;
  fellAt?: number;
  /** The wreck whose hold he has been through, and the one he is searching since when. */
  searched?: number;
  searching?: { ref: number; at: number };
  /** On his way home with the haul, and there. */
  home?: boolean;
  back?: boolean;
  /** The last load is no longer in his bag after he stores it. */
  hauled?: boolean;
  district?: Spot;
  stored?: number;
}

const wait = (words: string, wake?: number): ProductionStep => ({ kind: "wait", words, wake });

export class Scrap {
  private readonly ctx: ProductionContext;
  private readonly shop: Production;
  private readonly trips = new WeakMap<ProductionTask, Trip>();
  /** Per survivor: whether a wreck with what was asked for stood in reach at the last look, and when that was. */
  private readonly known = new WeakMap<Client, Map<string, { tick: number; ref?: number }>>();
  /** Per survivor: the wrecks he could not work, and the tick each is looked at again. */
  private readonly shunned = new WeakMap<Client, Map<number, number>>();

  constructor(ctx: ProductionContext, shop: Production) {
    this.ctx = ctx;
    this.shop = shop;
  }

  /** Whether the rungs the wreck at (chunk, slot) has left give any of `wanted`. False for what is no wreck. */
  private has(chunk: number, slot: number, wanted: ReadonlySet<number>): boolean {
    const { structs, reg } = this.ctx.world, t = structs.chunks[chunk];
    if (!t || slot >= t.mapped || !t.kind[slot]) return false;
    const kind = structs.mapKind(chunk, slot), rungs = reg.salvageYield[kind];
    if (!rungs) return false;
    for (let r = rungAt(reg, kind, t.hp[slot]!); r < rungs.length; r++) if (rungs[r]!.some(y => wanted.has(y.item))) return true;
    return false;
  }

  private shuns(c: Client, ref: number): boolean {
    return (this.shunned.get(c)?.get(ref) ?? 0) > this.ctx.world.tick;
  }

  private shun(c: Client, ref: number): void {
    const { tick } = this.ctx.world;
    let list = this.shunned.get(c);
    if (!list) this.shunned.set(c, list = new Map());
    for (const [old, until] of list) if (until <= tick) list.delete(old);
    list.set(ref, tick + SHUN_TICKS);
  }

  private canFly(c: Client): boolean {
    return flies(this.ctx.world, c, this.ctx.records.byPid.get(c.pid)?.part(EE));
  }

  /**
   * The wreck nearest `from` that still gives one of `wanted`, within `radius` metres of `home`: on dry ground, on no
   * other tribe's land, and where he may safely go.
   */
  find(c: Client, home: Spot, radius: number, wanted: ReadonlySet<number>, from: Spot = home, skip?: ReadonlySet<number>): number | undefined {
    const { world, records, ee } = this.ctx, { structs, dims, hf, claims } = world, me = records.byPid.get(c.pid);
    if (!me || !wanted.size) return;
    const lo = (v: number) => Math.max(0, Math.floor((v - radius) / CHUNK_SIZE));
    const hi = (v: number, n: number) => Math.min(n - 1, Math.floor((v + radius) / CHUNK_SIZE));
    let best: number | undefined, least = Infinity;
    const primary = wanted.size === 1 ? world.reg.ids[wanted.values().next().value!] : undefined;
    const consider = (chunk: number, slot: number, local: boolean) => {
      const t = structs.chunks[chunk];
      if (!t) return;
      const ref = chunk * 65536 + slot, x = t.x[slot]!, z = t.z[slot]!, d = Math.hypot(x - from.x, z - from.z);
      if (d >= least || skip?.has(ref) || this.shuns(c, ref) || local && Math.hypot(x - home.x, z - home.z) > radius || !this.has(chunk, slot, wanted)) return;
      const y = hf.heightAt(x, z);
      if (Math.abs(t.y[slot]! - y) > 3 || hf.waterTop(x, y, z) > y + .5) return;
      if (claims.enemyNear(me.team, x, z, ENEMY_FOUNDATION, ENEMY_PILLAR) || !ee.safeTrip(c, x, z, false)) return;
      if (primary && !rested(world, recent(world, me, { x, z }, "salvage", primary))) return;
      best = ref;
      least = d;
    };
    for (let cz = lo(home.z); cz <= hi(home.z, dims.chunksZ); cz++) for (let cx = lo(home.x); cx <= hi(home.x, dims.chunksX); cx++) {
      const chunk = cz * dims.chunksX + cx, t = structs.chunks[chunk];
      for (let s = 0; t && s < t.mapped; s++) consider(chunk, s, true);
    }
    // Use the public map index for the long leg only when a local run cannot pay for it.
    // Large wrecks supply crystal and polymer as well as pearls. Once the
    // local streets are empty, use the suit to reach the next district.
    if (best === undefined && (wanted.has(world.reg.index.get("core:silica_pearls") ?? -1) || this.canFly(c))) {
      const map = geography(world);
      if (map.complete) for (const ref of map.wrecks) consider(Math.floor(ref / 65536), ref & 65535, false);
    }
    return best;
  }

  any(c: Client, home: Spot, wanted: ReadonlySet<number>): boolean {
    return this.locate(c, home, wanted) !== undefined;
  }

  /** Start at the same source offered to the planner, subject to a fresh check of access. */
  private readonly orders = new WeakMap<ProductionTask, Voyage>();
  assign(task: ProductionTask, route: Voyage): void {
    this.orders.set(task, route);
  }

  route(c: Client, home: Spot, need: ReadonlyMap<number, number>, first?: number): Voyage | undefined {
    const { rules, world: w, records } = this.ctx, { structs, reg } = w;
    const me = records.byPid.get(c.pid);
    if (!me) return;
    const choice = [...need.keys()].sort((a, b) => Number(b === first) - Number(a === first));
    let best: Voyage | undefined, least = Infinity;
    for (const item of choice) {
      const ref = this.locate(c, home, new Set([item]));
      if (ref === undefined) continue;
      const chunk = Math.floor(ref / 65536), slot = ref & 65535, t = structs.chunks[chunk]!;
      const where = { x: t.x[slot]!, z: t.z[slot]! }, kind = structs.mapKind(chunk, slot);
      const stats = recent(w, me, where, "salvage", reg.ids[item]!);
      if (!rested(w, stats)) continue;
      const pay = new Map<number, number>(), mult = rules.num("WreckYieldMultiplier");
      for (const [i, step] of reg.salvageYield[kind]!.entries()) for (const y of step) {
        const taken = rungShare(reg, kind, i, t.hp[slot]!);
        const n = Math.floor((y.before + y.count) * mult + 1e-9) - Math.floor((y.before + y.count * taken) * mult + 1e-9);
        if (n > 0) pay.set(y.item, (pay.get(y.item) ?? 0) + n);
      }
      if (!pay.has(item)) continue;
      const want = [item, ...choice.filter(k => k !== item && pay.has(k))];
      const cost = (60 + Math.hypot(where.x - home.x, where.z - home.z) / 6) /
        (want.length * Math.min(need.get(item)!, pay.get(item)!));
      if (best && cost >= least) continue;
      best = { where, ref, want: want.map(k => [reg.ids[k]!, need.get(k)!]),
        expected: [...pay].map(([k, n]) => [reg.ids[k]!, n]), work: 45, unload: 15 };
      if (item === first) break;
      least = cost;
    }
    return best;
  }

  private locate(c: Client, home: Spot, wanted: ReadonlySet<number>): number | undefined {
    const { tune, world: { tick } } = this.ctx;
    const key = [home.x, home.z, tune.PatchMetres, this.canFly(c), ...[...wanted].sort((a, b) => a - b)].join(",");
    let cache = this.known.get(c);
    if (!cache) this.known.set(c, cache = new Map());
    const seen = cache.get(key);
    if (seen && tick - seen.tick < KNOWN_TICKS &&
        (seen.ref === undefined || !this.shuns(c, seen.ref) && this.has(Math.floor(seen.ref / 65536), seen.ref & 65535, wanted))) return seen.ref;
    const ref = this.find(c, home, tune.PatchMetres, wanted);
    if (cache.size >= 16) cache.clear();
    cache.set(key, { tick, ref });
    return ref;
  }

  /** Where a level look from outside meets the wreck `ref` on its side `side`, counted from the one that faces `first`, and where he stands for it. */
  private side(ref: number, side: number, first: number): Trip["stand"] {
    const { world } = this.ctx, { structs, reg, hf } = world, t = structs.chunks[Math.floor(ref / 65536)]!, s = ref & 0xffff;
    const x = t.x[s]!, z = t.z[s]!, kind = t.kind[s]!, far = Math.hypot(reg.halfX[kind]!, reg.halfZ[kind]!) + 2;
    const turn = first + side * 2 * Math.PI / SIDES, ux = Math.sin(turn), uz = Math.cos(turn);
    const ground = hf.heightAt(x + ux * far, z + uz * far);
    for (const h of HEIGHTS) {
      if (castWorld(world, x + ux * far, ground + h, z + uz * far, -ux, 0, -uz, far + .5) !== HIT_STRUCTURE || rayHit.ref !== ref) continue;
      const out = far - rayHit.t, sx = x + ux * (out + STAND), sz = z + uz * (out + STAND), sy = hf.heightAt(sx, sz);
      if (hf.waterTop(sx, sy, sz) > sy + .5 || !placeFree(world, sx, sy, sz, .4, 1.8)) continue;
      return { x: sx, y: sy, z: sz, ax: x + ux * out, ay: ground + h, az: z + uz * out };
    }
  }

  /** Takes his strongest pick in hand: from the hotbar, or out of the bag into a free place there. False with none that works. */
  private arm(c: Client, me: EntityRecord): boolean {
    const { items, world: { reg }, move, select } = this.ctx, inv = items.inv(me);
    if (inv.hotbar < 0) return false;
    let best = -1, power = 0;
    for (let k = 0; k < inv.hotbar + HOTBAR_SLOTS; k++) {
      // The hotbar's slots first, then the bag's.
      const s = k < HOTBAR_SLOTS ? inv.hotbar + k : k - HOTBAR_SLOTS, tool = inv.item[s] ? (reg.defs[inv.item[s]!] as ItemDef).tool : undefined;
      if (tool?.on === "stone" && inv.dur[s]! > 0 && !(inv.flags[s]! & FLAG_BLUEPRINT) && tool.power > power) (best = s), (power = tool.power);
    }
    if (best < 0) return false;
    if (best < inv.hotbar) {
      let to = -1;
      for (let s = inv.hotbar; s < inv.hotbar + HOTBAR_SLOTS && to < 0; s++) if (!inv.item[s]) to = s;
      if (to < 0 || move(c, BOX_SELF, best, BOX_SELF, to, 0, inv.item[best]!) !== RESULT_OK) return false;
      best = to;
    }
    if (me.held !== best - inv.hotbar) select(c, best - inv.hotbar);
    return me.held === best - inv.hotbar;
  }

  /** Goes through the hold of the wreck he stands at: the seconds a search takes, then all of it into his pack. Null once that is done. */
  private search(c: Client, me: EntityRecord, trip: Trip, ref: number): ProductionStep | null {
    const { world, items, containers, move } = this.ctx, { reg, structs, tick } = world;
    const kind = structs.chunks[Math.floor(ref / 65536)]!.kind[ref & 0xffff]!;
    if (trip.searched === ref || reg.holds[kind] == null || c.open) return null;
    if (trip.searching?.ref !== ref) {
      if (this.shop.act(c, ref, STRUCT_SEARCH) !== RESULT_OK) return (trip.searched = ref), null;
      trip.searching = { ref, at: tick };
    }
    const due = trip.searching.at + Math.ceil(reg.holdSeconds[kind]! * TICK_RATE) + 1;
    if (tick < due) return wait("Searching a wreck", due);
    const code = this.shop.act(c, ref, STRUCT_USE);
    if (code === RESULT_WAIT && tick < due + 2 * TICK_RATE) return wait("Searching a wreck", tick + LOOK);
    delete trip.searching;
    trip.searched = ref;
    if (code !== RESULT_OK || !c.open) return null;
    try {
      const inv = containers.openOf(c)?.inv, bag = items.inv(me), table = items.table;
      for (let i = 0; inv && i < inv.bag; i++) {
        if (!inv.count[i]) continue;
        const item = inv.item[i]!, kg = table.weight[item]!, room = LIGHT_SHARE * (me.carryWeight?.[1] ?? Infinity) - bag.weight(table);
        const n = Math.min(bag.room(item, inv.quality[i]!, table, inv.flags[i]!, inv.editionOf(i), inv.dyeOf(i)), inv.count[i]!, kg ? Math.floor(room / kg) : Infinity);
        if (n > 0) move(c, BOX_OPEN, i, BOX_SELF, MOVE_AUTO, n, item);
      }
    } finally {
      if (c.open) containers.close(c);
    }
    return wait("Taking what was left in it");
  }

  /** The haul goes home: he flies there, and each thing he has more of than when he set out goes into a box with room. */
  private bring(c: Client, me: EntityRecord, task: ProductionTask, trip: Trip): ProductionStep {
    const { items, stores, world: { ents } } = this.ctx, bag = items.inv(me), home = task.anchor!;
    const haul = [...new Set(bag.item.subarray(0, bag.bag))].filter(item => item && bag.total(item) > (trip.had.get(item) ?? 0));
    if (haul.length) trip.hauled = true;
    const words = trip.done ? `Salvaged ${trip.done} ${trip.done > 1 ? "wrecks" : "wreck"}`
      : trip.hauled ? "Brought the salvage home" : "No wreck I could work";
    if (!haul.length && trip.district && trip.stored && task.autopilot) {
      fieldDelivery(this.ctx.world, this.ctx.records, me, home, trip.district, trip.stored, "salvage");
      delete trip.district;
    }
    if (!haul.length) return trip.done || trip.hauled ? { kind: "done", words } : { kind: "blocked", words };
    // Home once: after that he goes from box to box, and some stand further from its middle than this.
    if (!trip.back && Math.hypot(ents.x[c.ent]! - home.x, ents.z[c.ent]! - home.z) > 6) {
      return { kind: "go", x: home.x, y: NaN, z: home.z, reach: 4, words: "Bringing the salvage home" };
    }
    trip.back = true;
    const keep = preference(me, this.ctx.world.mapHash).keep;
    for (const item of haul) {
      if (keep.includes(this.ctx.world.reg.ids[item]!)) continue;
      const box = stores.delivery(c, stores.list(c, home, item), item, bag.total(item)).find(b => items.inv(b).room(item, 0, items.table) > 0);
      if (!box) continue;
      const before = items.inv(box).total(item);
      const step = this.shop.store(c, task, box.pid, item, Math.min(bag.total(item) - (trip.had.get(item) ?? 0), items.inv(box).room(item, 0, items.table)));
      if (trip.district && item === task.item) trip.stored = (trip.stored ?? 0) + Math.max(0, items.inv(box).total(item) - before);
      if (step.kind === "blocked") continue;
      return step.kind === "done" ? wait("Storing the salvage") : step;
    }
    // No box takes the rest: it stays with him, and his stations draw on his pack as on a box.
    return { kind: "done", words };
  }

  /** The next step of a trip for the things `wanted`, which is read again at each step: empty once the home has enough. */
  step(c: Client, me: EntityRecord, task: ProductionTask, wanted: ReadonlySet<number>): ProductionStep {
    const { world, items, led, tune } = this.ctx, { structs, ents, tick } = world, bag = items.inv(me);
    let trip = this.trips.get(task);
    if (!trip) {
      const had = new Map<number, number>();
      for (let s = 0; s < bag.bag; s++) if (bag.item[s]) had.set(bag.item[s]!, (had.get(bag.item[s]!) ?? 0) + bag.count[s]!);
      this.trips.set(task, trip = { had, skip: new Set(), done: 0, side: 0, walks: 0 });
    }
    const home = task.anchor!, here = { x: ents.x[c.ent]!, z: ents.z[c.ent]! };
    const [load, limit] = me.carryWeight ?? [0, Infinity];
    if (!trip.home && (!wanted.size || load >= LIGHT_SHARE * limit || trip.done >= WRECKS_MOST)) trip.home = true;
    if (trip.home) return this.bring(c, me, task, trip);
    const leave = (ref: number) => {
      trip.skip.add(ref);
      delete trip.ref;
      delete trip.stand;
    };
    if (trip.ref !== undefined && !this.has(Math.floor(trip.ref / 65536), trip.ref & 0xffff, wanted)) {
      // It is gone, or has no more of what he came for.
      const t = structs.chunks[Math.floor(trip.ref / 65536)];
      if (!t?.kind[trip.ref & 0xffff] || trip.hp !== undefined && t.hp[trip.ref & 0xffff]! < trip.hp) trip.done++;
      task.made = (task.made ?? 0) + 1;
      leave(trip.ref);
    }
    if (trip.ref === undefined) {
      const plan = this.orders.get(task);
      const main = plan && world.reg.index.get(plan.want[0]![0]);
      const target = main && wanted.has(main) ? new Set([main]) : wanted;
      // Recheck the candidate against the current map, claim and safety information.
      const from = !trip.done && !trip.skip.size && plan ? plan.where : here;
      trip.ref = this.find(c, home, tune.PatchMetres, target, from, trip.skip);
      if (trip.ref !== undefined && plan && trip.done) {
        const t = structs.chunks[Math.floor(trip.ref / 65536)]!, s = trip.ref & 65535;
        if (Math.hypot(t.x[s]! - here.x, t.z[s]! - here.z) > 320) trip.ref = undefined;
      }
      trip.side = trip.walks = 0;
      delete trip.turn;
      delete trip.hp;
      if (trip.ref === undefined) return (trip.home = true), this.bring(c, me, task, trip);
    }
    const ref = trip.ref, t = structs.chunks[Math.floor(ref / 65536)]!, slot = ref & 0xffff;
    if (!trip.stand) {
      trip.turn ??= Math.atan2(here.x - t.x[slot]!, here.z - t.z[slot]!);
      while (trip.side < SIDES && !(trip.stand = this.side(ref, trip.side, trip.turn))) trip.side++;
      if (!trip.stand) return this.shun(c, ref), leave(ref), wait("Going on to the next wreck");
      trip.walks = 0;
    }
    const { stand } = trip;
    if (Math.hypot(here.x - stand.x, here.z - stand.z) > NEAR) {
      // A walk that ended short of it: the next side, and after them all the next wreck.
      if (trip.walks++ >= 2) {
        delete trip.stand;
        trip.side++;
        return wait("Trying another side of the wreck");
      }
      // One wreck in twelve over Miami has no way to the side he comes from, and every one has a way to another.
      const missed = (why: string): boolean => {
        if (!/found no way/.test(why)) return false;
        const x = ents.x[c.ent]!, z = ents.z[c.ent]!;
        if (Math.hypot(t.x[slot]! - x, t.z[slot]! - z) > BESIDE) {
          // Still at home, it is the home he has no way out of, and no wreck is to blame.
          if (Math.hypot(home.x - x, home.z - z) <= STORAGE_NEAR) return false;
          this.shun(c, ref);
          leave(ref);
          if ((trip.lost = (trip.lost ?? 0) + 1) >= LOST_MOST) trip.home = true;
          return true;
        }
        delete trip.stand;
        trip.side++;
        return true;
      };
      // He flies or walks there. A side he finds no way to is no reason to go by pad: the next side is a few steps on.
      return { kind: "go", x: stand.x, y: stand.y, z: stand.z, reach: 1, ...(Math.hypot(stand.x - here.x, stand.z - here.z) < 250 && { pad: false }), words: "Going to a wreck", missed };
    }
    // Remember where the route actually took him, including later stops.
    if (world.reg.ids[task.item] === "core:crystal" && (!trip.district ||
        Math.hypot(here.x - home.x, here.z - home.z) > Math.hypot(trip.district.x - home.x, trip.district.z - home.z))) trip.district = here;
    const searching = this.search(c, me, trip, ref);
    if (searching) return searching;
    // With no pick that works he starts on no wreck. One he is at he finishes with his hands, a third as fast.
    if (!this.arm(c, me) && trip.hp === undefined) return (trip.home = true), this.bring(c, me, task, trip);
    const hp = t.hp[slot]!;
    if (trip.hp === undefined || hp < trip.hp) {
      trip.hp = hp;
      trip.fellAt = tick;
      // Each blow that told is his progress.
      task.made = (task.made ?? 0) + 1;
    } else if (tick - trip.fellAt! > STALL * TICK_RATE) {
      delete trip.stand;
      delete trip.hp;
      trip.side++;
      return wait("Trying another side of the wreck");
    }
    led.face(c, stand.ax, stand.ay, stand.az);
    led.press(c, BTN_PRIMARY, HOLD);
    return wait("Salvaging a wreck", tick + LOOK);
  }
}
