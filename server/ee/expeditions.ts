import { wish } from "./catalogue.ts";
import { FLAG_BLUEPRINT } from "../../shared/sim/items.ts";
// Loot belongs in the home stores. Equipment and hotbar slots stay with the survivor.
import { Street } from "./street.ts";
import { preference } from "./guide.ts";
import { geography } from "./geography.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import type { Client } from "../game.ts";
import { Cars, type CarContext, type CarTrip } from "./cars.ts";
import { DropHunt, type DropContext, type HuntTrip } from "./drop-hunt.ts";
import type { EeState } from "./ee.ts";
import type { Outing } from "./outings.ts";
import type { ProductionStep } from "./production.ts";
import { STORAGE_NEAR } from "./storage.ts";

export type ExpeditionContext = DropContext & CarContext;
type Mode = "drops" | "cars" | "garage";
const DURATION = 15 * 60 * TICK_RATE;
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

  /** Leave the player's pack alone. Borrow one empty ball and put away exactly the one brought back. */
  collect(c: Client, st: EeState): Outing | undefined {
    const { world, items, records, containers, jobs: { stores }, ee } = this.ctx, p = st.policy;
    const { ents, reg, tick } = world, me = records.byPid.get(c.pid);
    if (!me || c.ent < 0 || !st.home || !st.site?.finished || !p?.inventory || !p.stock || !p.stores ||
        !p.car || tick < (this.nextCar.get(st) ?? 0) || Math.hypot(ents.x[c.ent]! - st.homeX, ents.z[c.ent]! - st.homeZ) > STORAGE_NEAR) return;
    const home = { x: st.homeX, z: st.homeZ }, bag = items.inv(me);
    const empty = reg.index.get("core:soul_ball")!, full = reg.index.get("core:soul_ball_full")!;
    if (!empty || !full || preference(me, world.mapHash).keep.includes("core:soul_ball")) return;
    const ball = (inv: typeof bag) => inv.item.findIndex((item, slot) => item === empty && !(inv.flags[slot]! & FLAG_BLUEPRINT));
    const source = () => stores.list(c, home, empty).find(b => ball(items.inv(b)) >= 0);
    if (ball(bag) < 0 && !source() || !stores.free(c, home, 2)) return;
    const t: CarTrip = { ...home, mode: "collection", only: true, until: tick + DURATION };
    const e = this.cars.candidate(c, t);
    if (e < 0) { this.nextCar.set(st, tick + 30 * TICK_RATE); return; }
    t.target = ents.pid[e]!;
    const kind = reg.ids[ents.kind[e]!]!, dest = { x: ents.x[e]!, z: ents.z[e]! };
    let phase: "pack" | "drive" | "back" = "pack";
    const step = (): ProductionStep => {
      if (world.tick >= t.until) return blocked("The car trip ran out of time");
      if (phase === "pack") {
        this.nextCar.set(st, world.tick + 10 * 60 * TICK_RATE);
        if (ball(bag) < 0) {
          const box = source();
          if (!box) return blocked("No empty soul ball at home");
          const go = stores.open(c, home, box) ?? stores.settle(c, box);
          if (go) return go;
          const code = stores.move(c, box, ball(items.inv(box)), empty, 1, true);
          if (c.open === box.pid) containers.close(c);
          return code === RESULT_OK ? wait("Taking one empty soul ball") : blocked("No room for the ball");
        }
        phase = "drive";
      }
      if (phase === "drive") {
        const action = this.cars.step(c, t);
        if (action.kind !== "done") return action;
        phase = "back";
      }
      if (Math.hypot(ents.x[c.ent]! - home.x, ents.z[c.ent]! - home.z) > STORAGE_NEAR)
        return { kind: "go", ...home, y: NaN, reach: 4, words: "Carrying the car home" };
      const slot = bag.item.findIndex((item,s) => item === full && bag.refOf(s) === t.collected);
      if (slot < 0) return blocked("I lost track of the car's ball");
      const fits = (r: typeof me) => !!r && items.inv(r).room(full, 0, items.table) > 0;
      const vault = ee.work?.production.industry.plan(c, home).stations.get(reg.index.get("core:soul_vault")!)?.find(fits);
      const box = vault ?? stores.list(c, home, full).find(fits);
      if (!box) return blocked("No room for the car at home");
      const go = stores.open(c, home, box) ?? stores.settle(c, box);
      if (go) return go;
      const code = vault ? stores.serve(c, vault, slot, full, 1, false) : stores.move(c, box, slot, full, 1);
      if (c.open === box.pid) containers.close(c);
      return code === RESULT_OK ? { kind: "done", words: "Stored the car at home" } : blocked("I could not store the car");
    };
    return { collection: wish(me) === kind ? "requested" : "new", label: "Collecting a " + kind.slice(5).replaceAll("_", " "),
      step, destination: dest, walk: true, cancel: () => this.cars.cancel(c, t) };
  }

  byRoad(c: Client, st: EeState): Outing | undefined {
    const { world, jobs } = this.ctx, p = st.policy;
    if (!p?.gather || !p.inventory || !p.stores || !p.stock || !st.home || !st.site?.finished || c.ent < 0 ||
        world.ents.y[c.ent]! > world.hf.heightAt(world.ents.x[c.ent]!, world.ents.z[c.ent]!) + 2) return;
    const home = { x: st.homeX, z: st.homeZ };
    const map = geography(world);
    if (!jobs.stores.free(c, home, 2)) return;
    return this.street.plan(c, home, map.complete && !map.clams.length);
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
    const trip = this.plan(c, st, "drops", open[Math.min(open.length, Math.max(1, tiers)) - 1] ?? 0);
    if (typeof trip === "string") return;
    return trip;
  }

  plan(c: Client, st: EeState, mode: Mode, least = 0): Outing | string {
    const { world, jobs, items, records, containers } = this.ctx, { ents } = world, { stores } = jobs;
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
    const drop: HuntTrip = { x, z, until, least };
    const car: CarTrip = { x, z, until, mode: mode === "garage" ? mode : "cars" };
    if (mode === "drops") {
      if (!this.hunt.available(c, home, least)) return "No safe drop in reach for this survivor";

    }
    let phase: "empty" | "away" | "back" | "unload" = mode === "garage" ? "away" : "empty";
    let report = "", moved = 0, failed = false;
    const stow = (): ProductionStep | undefined => {
      const bag = items.inv(me), keep = preference(me, world.mapHash).keep;
      for (let s = 0; s < bag.bag; s++) {
        const item = bag.item[s]!;
        if (!item || keep.includes(world.reg.ids[item]!)) continue;
        for (const box of stores.delivery(c, boxes(), item, bag.count[s]!)) {
          const room = items.inv(box).room(item, bag.quality[s]!, items.table, bag.flags[s]!, bag.editionOf(s), bag.dyeOf(s));
          if (!room) continue;
          const action = stores.open(c, home, box) ?? stores.settle(c, box);
          if (action) return action;
          const count = Math.min(room, bag.count[s]!);
          const code = stores.move(c, box, s, item, count);
          if (c.open === box.pid) containers.close(c);
          if (code !== RESULT_OK) return blocked("I can't put this stack in home storage");
          if (phase === "unload") moved++;
          return wait(phase === "unload" ? "Storing the haul" : "Emptying my pack for the trip");
        }
        return blocked("Home storage is full or unavailable");
      }
    };
    const cancel = () => mode === "drops" ? this.hunt.cancel(c, drop) : this.cars.cancel(c, car);
    const step = (): ProductionStep => {
      if (phase === "empty") {
        if (world.tick >= until) return blocked("The outing ran out of time before departure");
        const action = stow();
        if (action) return action;
        if (!boxes().some(b => items.inv(b).used() < items.inv(b).bag)) return blocked("Leave room for loot in home storage");
        phase = "away";
      }
      if (phase === "away") {
        if (mode === "drops") this.checkAt.set(st, world.tick + 4 * DURATION);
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
    return {
      label: label[mode], step, cancel,
      destination: mode === "drops" ? this.hunt.pick(c, drop) : undefined,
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
