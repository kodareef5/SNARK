import { carWish } from "./catalogue.ts";
import { emptyBall, spares } from "./kit.ts";
// Loot belongs in the home stores. Equipment and hotbar slots stay with the survivor.
import { Street } from "./street.ts";
import { preference } from "./guide.ts";
import { geography } from "./geography.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import type { Client } from "../game.ts";
import { Cars, type CarContext, type CarPlace, type CarTrip } from "./cars.ts";
import { CHITIN_DROP, DropHunt, type DropContext, type HuntTrip } from "./drop-hunt.ts";
import { chitinLack } from "./industry.ts";
import type { EeState } from "./ee.ts";
import type { Outing } from "./outings.ts";
import type { ProductionStep, ProductionTask } from "./production.ts";
import { STORAGE_NEAR } from "./storage.ts";

export type ExpeditionContext = DropContext & CarContext;
type Mode = "drops" | "cars" | "garage";
const DURATION = 15 * 60 * TICK_RATE;
/** Metres from home he goes for a new car unasked: four minutes in the suit. For one he was asked for he crosses the map. */
const CAR_RANGE = 3000;
/** Parking places he looks at on one trip, and how long one that had no car for him is left alone. */
const CAR_STOPS = 3, CAR_REST = 3600 * TICK_RATE;
/** Metres from a parking place that count as there, and the ticks he looks round for the car. */
const CAR_NEAR = 40, CAR_LOOK = 2 * TICK_RATE;
const label = { drops: "Hunting drops", cars: "Searching parked cars", garage: "Parking cars at home" };
const blocked = (words: string): ProductionStep => ({ kind: "blocked", words });
const wait = (words: string): ProductionStep => ({ kind: "wait", words });

export class Expeditions {
  private readonly hunt: DropHunt;
  readonly cars: Cars;
  readonly street: Street;
  private readonly checkAt = new WeakMap<EeState, number>();

  private readonly ctx: ExpeditionContext;

  constructor(ctx: ExpeditionContext) {
    this.ctx = ctx;
    this.hunt = new DropHunt(ctx);
    this.cars = new Cars(ctx);
    this.street = new Street(ctx, this.cars);
  }

  private readonly nextCar = new WeakMap<EeState, number>();
  /** The parking places that had no car for him, and the tick each is looked at again. */
  private readonly bare = new WeakMap<EeState, Map<string, number>>();

  /**
   * Leave the player's pack alone. Borrow one empty ball and put away exactly the one brought back. A car in sight of
   * home is walked to. For any other he flies to a place the map parks one at, and looks for it there. One the player
   * asked for is fetched whether or not he may collect cars of his own accord.
   */
  collect(c: Client, st: EeState): Outing | undefined {
    const { world, items, records, jobs: { stores }, ee } = this.ctx, p = st.policy;
    const { ents, reg, tick } = world, me = records.byPid.get(c.pid);
    if (!me || c.ent < 0 || !st.home || !st.site?.finished || !p?.inventory || !p.stock || !p.stores ||
        !p.collect && !carWish(world, me) || tick < (this.nextCar.get(st) ?? 0) || Math.hypot(ents.x[c.ent]! - st.homeX, ents.z[c.ent]! - st.homeZ) > STORAGE_NEAR) return;
    const home = { x: st.homeX, z: st.homeZ }, bag = items.inv(me);
    const empty = reg.index.get("core:soul_ball")!, full = reg.index.get("core:soul_ball_full")!;
    if (!empty || !full || preference(me, world.mapHash).keep.includes("core:soul_ball")) return;
    const shop = ee.work!.production;
    const order: ProductionTask = { mode: "make", item: empty, amount: 1, plan: 0, autopilot: true, anchor: home };
    if (!emptyBall(world, bag) && !shop.ballAt(c, order) || !stores.free(c, home, 2)) return;
    const t: CarTrip = { ...home, mode: "collection", only: true, until: tick + DURATION };
    const asked = carWish(world, me), bare = this.bare.get(st) ?? new Map<string, number>();
    this.bare.set(st, bare);
    let stop: CarPlace | undefined, land = { x: 0, z: 0 }, stops = 0, look = 0, backs = 0, stored = false;
    /** Sets the trip on the next parking place. False with none left for this trip. */
    const onward = (from: { x: number; z: number }): boolean => {
      if (stop) bare.set(stop.origin, world.tick + CAR_REST);
      stop = stops++ < CAR_STOPS ? this.cars.place(c, from, home, asked ? Infinity : CAR_RANGE, o => (bare.get(o) ?? 0) > world.tick) : undefined;
      if (!stop) return false;
      ({ x: t.x, z: t.z } = stop.at);
      land = this.cars.landing(t, from);
      t.until += Math.ceil(Math.hypot(t.x - from.x, t.z - from.z) / 4) * TICK_RATE;
      look = 0;
      delete t.target;
      return true;
    };
    const e = this.cars.candidate(c, t);
    if (e >= 0) t.target = ents.pid[e]!;
    else if (!onward(home)) { this.nextCar.set(st, tick + 30 * TICK_RATE); return; }
    const kind = e >= 0 ? reg.ids[ents.kind[e]!]! : stop!.at.kind, dest = e >= 0 ? { x: ents.x[e]!, z: ents.z[e]! } : { x: t.x, z: t.z };
    let phase: "pack" | "fly" | "drive" | "back" = "pack";
    const elsewhere = (): boolean => {
      // A car he could not take is not looked at again from the next place, which may be a few steps on.
      if (t.target) (t.seen ??= []).push(t.target);
      if (!stop || t.boarded || !onward({ x: ents.x[c.ent]!, z: ents.z[c.ent]! })) return false;
      phase = "fly";
      return true;
    };
    const step = (): ProductionStep => {
      if (world.tick >= t.until) return blocked("The car trip ran out of time");
      if (phase === "pack") {
        this.nextCar.set(st, world.tick + 10 * 60 * TICK_RATE);
        if (!emptyBall(world, bag)) return shop.takeBall(c, order) ?? blocked("No empty soul ball at home");
        shop.interrupt(c, order);
        phase = stop ? "fly" : "drive";
      }
      if (phase === "fly") {
        const name = stop!.at.kind.slice(5).replaceAll("_", " ");
        if (Math.hypot(ents.x[c.ent]! - t.x, ents.z[c.ent]! - t.z) > CAR_NEAR)
          return { kind: "go", ...land, y: NaN, reach: 4, words: `Going to where a ${name} is parked` };
        const found = this.cars.candidate(c, t);
        if (found < 0) {
          look ||= world.tick + CAR_LOOK;
          if (world.tick < look) return wait(`Looking for the ${name}`);
          return elsewhere() ? wait("No car here for me. On to the next place") : blocked(`I found no ${name} I could take`);
        }
        t.target = ents.pid[found]!;
        phase = "drive";
      }
      if (phase === "drive") {
        const action = this.cars.step(c, t);
        if (action.kind === "blocked" && elsewhere()) return wait(action.words + ". Next place");
        if (action.kind !== "done") return action;
        phase = "back";
      }
      if (Math.hypot(ents.x[c.ent]! - home.x, ents.z[c.ent]! - home.z) > STORAGE_NEAR)
        return { kind: "go", ...home, y: NaN, reach: 4, words: "Carrying the car home" };
      // The player's own things are left as they are: this trip puts away the one ball it brought.
      const its = (s: number) => bag.item[s] === full && bag.refOf(s) === t.collected, carries = bag.item.some((_, s) => its(s));
      const put = carries && shop.putAway(c, order, { pick: its });
      if (put) {
        stored ||= !!put.stored;
        return put;
      }
      shop.interrupt(c, order);
      return stored ? { kind: "done", words: "Stored the car at home" }
        : blocked(carries ? "No room for the car at home" : "I lost track of the car's ball");
    };
    return { collection: asked === kind ? "requested" : "new", label: "Collecting a " + kind.slice(5).replaceAll("_", " "),
      step, destination: dest, cancel: () => { shop.interrupt(c, order); this.cars.cancel(c, t); },
      get walk() { return phase === "pack" || phase === "drive"; },
      // With the car in his pack only the way home is left, and he tries that again from where he stands.
      failed: () => phase === "back" ? backs++ < 3 : phase !== "pack" && elsewhere() };
  }

  byRoad(c: Client, st: EeState): Outing | undefined {
    const { world, jobs } = this.ctx, p = st.policy;
    if (!p?.gather || !p.inventory || !p.stores || !p.stock || !st.home || !st.site?.finished || c.ent < 0 ||
        world.ents.y[c.ent]! > world.hf.heightAt(world.ents.x[c.ent]!, world.ents.z[c.ent]!) + 2) return;
    const home = { x: st.homeX, z: st.homeZ };
    const map = geography(world);
    if (!jobs.stores.free(c, home, 2)) return;
    return this.street.plan(c, home, map.dry);
  }

  /**
   * A trip of his own to a supply drop: only to one of the best `tiers` tiers his level opens. A white drop holds what
   * a new survivor needs, and is not worth two kilometres to one whose home makes ammunition; to the new survivor it
   * is the best there is, and he goes.
   */
  automatic(c: Client, st: EeState, tiers = Infinity): Outing | undefined {
    const p = st.policy, { tick, ents } = this.ctx.world;
    if (!p?.drops || !p.inventory || !p.stock || !p.stores || !st.home || !st.site?.finished ||
        tick < (this.checkAt.get(st) ?? 0) || c.ent < 0 || Math.hypot(st.homeX - ents.x[c.ent]!, st.homeZ - ents.z[c.ent]!) > STORAGE_NEAR) return;
    this.checkAt.set(st, tick + 30 * TICK_RATE);
    const me = this.ctx.records.byPid.get(c.pid), level = me ? this.ctx.progression.level(me) : 0;
    const open = this.ctx.supply.levels().filter(l => l <= level).sort((a, b) => b - a);
    // A home that waits on chitin goes to the kinds of drop known to hold it, below his tiers as well (DropHunt.pick).
    const chitin = chitinLack(this.ctx.world.reg, this.ctx.ee.work?.production.industry.last(c));
    const trip = this.plan(c, st, "drops", open[Math.min(open.length, Math.max(1, tiers)) - 1] ?? 0, chitin);
    if (typeof trip === "string") return;
    return trip;
  }

  plan(c: Client, st: EeState, mode: Mode, least = 0, chitin = 0): Outing | string {
    const { world, jobs, items, records, ee } = this.ctx, { ents } = world, { stores } = jobs;
    const me = records.byPid.get(c.pid);
    if (!me || c.ent < 0) return "You need a living survivor";
    const known = st.home || st.anchored || st.site;
    const near = known ? undefined : stores.list(c)[0];
    const x = st.home || st.anchored ? st.homeX : st.site?.x ?? near?.x;
    const z = st.home || st.anchored ? st.homeZ : st.site?.z ?? near?.z;
    if (x === undefined || z === undefined) return "Mark home or stand near a home box first";
    const home = { x, z }, until = world.tick + DURATION;
    const boxes = () => stores.list(c, home).filter(b => Math.hypot(b.x - x, b.z - z) <= STORAGE_NEAR);
    if (mode !== "garage" && !boxes().some(b => items.inv(b).used() < items.inv(b).bag)) return "Make space in home storage first";
    const drop: HuntTrip = { x, z, until, least, ...(chitin > 0 && { chitin }) };
    const car: CarTrip = { x, z, until, mode: mode === "garage" ? mode : "cars" };
    if (mode === "drops") {
      if (!this.hunt.available(c, home, least, chitin)) return "No safe drop in reach for this survivor";

    }
    let phase: "empty" | "away" | "back" | "unload" = mode === "garage" ? "away" : "empty";
    let report = "", moved = 0, failed = false;
    const shop = ee.work!.production, order: ProductionTask = { mode: "make", item: 0, amount: 0, plan: 0, autopilot: true, home: st.home, anchor: home };
    const stow = (): ProductionStep | undefined => {
      const step = shop.putAway(c, order);
      if (step?.stored && phase === "unload") moved++;
      if (step) return step;
      const bag = items.inv(me);
      // What found no place: the pack he would set out with, or the haul he came for.
      if (spares(world, items.table, me, bag, preference(me, world.mapHash).keep).some(s => s.slot < bag.bag)) return blocked("Home storage is full or unavailable");
    };
    const cancel = () => {
      shop.interrupt(c, order);
      if (mode === "drops") this.hunt.cancel(c, drop);
      else this.cars.cancel(c, car);
    };
    const step = (): ProductionStep => {
      if (phase === "empty") {
        if (world.tick >= until) return blocked("The outing ran out of time before departure");
        const action = stow();
        if (action) return action;
        if (!boxes().some(b => items.inv(b).used() < items.inv(b).bag)) return blocked("Leave room for loot in home storage");
        phase = "away";
      }
      if (phase === "away") {
        // An hour between his own drop trips; a quarter of one while the house waits on chitin, which drops are the
        // likeliest place for once no lone animal stands in reach (Miami, 2026-12-19).
        if (mode === "drops") this.checkAt.set(st, world.tick + (drop.chitin ? 1 : 4) * DURATION);
        const action = mode === "drops" ? this.hunt.step(c, drop) : this.cars.step(c, car);
        if (action.kind !== "done" && action.kind !== "blocked") return action;
        cancel();
        report = action.words;
        failed = action.kind === "blocked";
        phase = "back";
      }
      if (world.tick > until + 120 * TICK_RATE) return blocked("Unable to return the haul in time");
      if (phase === "back") {
        if (Math.hypot(ents.x[c.ent]! - x, ents.z[c.ent]! - z) > 5) {
          return { kind: "go", x, y: NaN, z, reach: 3, words: "Returning home" };
        }
        phase = "unload";
      }
      if (mode !== "garage") {
        const action = stow();
        if (action) return action;
      }
      return failed ? blocked(report) : { kind: "done", words: moved ? "Loot stored at home" : report };
    };
    const target = mode === "drops" ? this.hunt.pick(c, drop) : undefined;
    return {
      label: label[mode], step, cancel,
      destination: target,
      ...(target && drop.chitin && this.hunt.chitinOf(target) >= CHITIN_DROP && { chitin: Math.round(this.hunt.chitinOf(target)) }),
      get walk() { return phase === "away" && mode !== "drops"; },
      get flyer() { return mode === "drops" && phase !== "empty"; },
      check: () => phase !== "away" || mode !== "drops" || this.hunt.enRoute(c, drop),
      failed: why => {
        if (phase !== "away") return false;
        if (mode === "drops") this.hunt.failed(c, drop, why);
        else delete car.target;
        return true;
      },
    };
  }
}
