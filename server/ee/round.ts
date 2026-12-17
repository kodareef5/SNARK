// A round of the stations made by hand, as a player makes it: what all of them are to have is taken from the boxes first,
// then each station is gone to once, given its goods, emptied and set to work, and what they had made is put away last.
//
// He once carried one material at a time, from a box to a station and back for the next: in one round he stood before the
// same fabricator nineteen times, and half of a home's day went on the way between its forge and its mortar.
import type { ItemDef } from "../../shared/content/defs.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { group, holds } from "../../shared/sim/alike.ts";
import type { Client } from "../game.ts";
import type { EntityRecord } from "../records.ts";
import { EE } from "./ee.ts";
import type { Hauls } from "./haul.ts";
import type { Look } from "./industry.ts";
import { MOVES_A_TICK } from "./jobs.ts";
import type { Production, ProductionContext, ProductionStep, ProductionTask } from "./production.ts";

type Counts = Map<number, number>;
/** Confirmed pack-to-station inputs only. Picks, stows and window visits do not count. */
export const workshopReceipts = new WeakMap<ProductionTask, Counts>();

/** What one station is to have done at it. */
interface Stop {
  pid: number;
  bring: Counts;
  /** What it has made, to be taken from it, for a box or for another station. */
  out: Counts;
  craft?: { item: number; runs: number };
  light?: boolean;
}

interface Loop {
  stops: Stop[];
  /** Boxes and stations that refused him or that he found no way to in this round. */
  skip: Set<number>;
  /** Goods in his pack that he took from a box for the stations, and those that are for a box. */
  load: Counts;
  stow: Counts;
  /** How many times he has looked at the stations anew in this order. */
  turns: number;
  madeAtStart: number;
}

/** The most loops one order takes: what the first one starts may call for another at once. */
const LOOPS = 3;
/** Slots of his pack that stay free, and the share of what he can carry that a round loads him to. */
const SLOTS_FREE = 4, LADEN = 0.8;

const add = (m: Counts, item: number, n: number) => m.set(item, (m.get(item) ?? 0) + n);
const wait = (words: string): ProductionStep => ({ kind: "wait", words });

export function roomForDelivery(bag: { bag: number; item: ArrayLike<number> }): boolean {
  let free = 0;
  for (let i = 0; i < bag.bag; i++) if (!bag.item[i] && ++free > SLOTS_FREE) return true;
  return false;
}

export class Rounds {
  private readonly ctx: ProductionContext;
  private readonly shop: Production;
  private readonly hauls: Hauls;
  private readonly loops = new WeakMap<ProductionTask, Loop>();

  constructor(ctx: ProductionContext, shop: Production, hauls: Hauls) {
    this.ctx = ctx;
    this.shop = shop;
    this.hauls = hauls;
  }

  /** What the look says of each station, told by the station. */
  private stops(me: EntityRecord, look: Look, focused = false): Stop[] {
    const { world: { reg }, items, stores } = this.ctx, stops = new Map<number, Stop>();
    const at = (rec: EntityRecord): Stop => {
      let stop = stops.get(rec.pid);
      if (!stop) stops.set(rec.pid, stop = { pid: rec.pid, bring: new Map(), out: new Map() });
      return stop;
    };
    // A player can ask for a full round. An automatic visit has a bill to fill.
    const steps = focused ? look.steps.slice(0, look.chores + look.goalSteps) : look.steps;
    for (const step of steps) {
      if (step.kind === "light") at(step.station).light = true;
      else if (step.kind === "craft") {
        const stop = at(step.station), inv = items.inv(step.station), craft = (reg.defs[step.item] as ItemDef).craft!;
        stop.craft = { item: step.item, runs: step.runs };
        for (const n of craft.needs) {
          const named = reg.index.get(n.item)!;
          let lack = step.runs * n.count - holds(reg, inv, named);
          // The material the recipe names and what stands for it do alike: of each he brings what there is (shared/sim/alike.ts).
          for (const kin of group(reg, named)) {
            if (lack <= 0) break;
            let there = 0;
            for (const [holder, held] of look.loose) if (holder.pid !== stop.pid) there += held.get(kin) ?? 0;
            const part = Math.min(lack, there);
            if (part > 0) add(stop.bring, kin, part);
            lack -= part;
          }
        }
      } else {
        if (!stores.isBox(step.to.kind)) {
          const stop = at(step.to);
          add(stop.bring, step.item, step.count);
          // Wood for a fire that is out, or the fuel a station runs on: it is lit as it is fed, and not on another round.
          const fuel = reg.stationFuel[step.to.kind] ?? reg.fuelTicks;
          if (!step.to.fire && reg.lights[step.to.kind] && fuel[step.item]! > 0) stop.light = true;
        }
        if (step.from !== me && !stores.isBox(step.from.kind)) add(at(step.from).out, step.item, step.count);
      }
    }
    // Use the bag and boxes first. Only fetch the actual shortfall from other stations.
    const due = new Map<number, number>();
    for (const stop of stops.values()) for (const [item, n] of stop.bring) add(due, item, n);
    for (const [item, count] of due) {
      let left = count;
      const providers: [EntityRecord, number][] = [];
      for (const [holder, held] of look.loose) {
        const n = held.get(item) ?? 0;
        if (!n) continue;
        if (holder === me || stores.isBox(holder.kind)) left -= n;
        else if (!stops.get(holder.pid)?.bring.has(item)) providers.push([holder, n]);
      }
      for (const [holder, n] of providers) {
        if (left <= 0) break;
        const out = at(holder).out;
        out.set(item, Math.max(out.get(item) ?? 0, Math.min(n, left)));
        left -= n;
      }
    }
    // What lies in a station and goes into its own next craft stays there: he brings only what it lacks beside it. He
    // once took forty ingots out of a smithy, and then brought the other forty of a shotgun's eighty.
    for (const stop of stops.values()) if (stop.craft) {
      for (const n of (reg.defs[stop.craft.item] as ItemDef).craft!.needs) for (const kin of group(reg, reg.index.get(n.item)!)) stop.out.delete(kin);
    }
    return [...stops.values()];
  }

  private reachable(c: Client, me: EntityRecord, loop: Loop, pid: number): boolean {
    return !loop.skip.has(pid) && this.hauls.available(c, this.ctx.world.tick, me.pid, pid, 0);
  }

  /** Count the same catches the transfer can legally pick up. A player's other balls
   * must neither satisfy the bill nor make the wrong box look like a source. */
  private available(me: EntityRecord, holder: EntityRecord, item: number): number {
    const inv = this.ctx.items.inv(holder);
    return this.ctx.world.reg.ballEmpty[item] ? this.shop.collector.balls(me, inv).length : inv.total(item);
  }

  /** How much more of each thing the stations ahead of him want than his pack holds. One he gave up on wants nothing. */
  private wanted(c: Client, me: EntityRecord, loop: Loop): Counts {
    const want: Counts = new Map();
    for (const stop of loop.stops) if (this.reachable(c, me, loop, stop.pid)) for (const [item, n] of stop.bring) add(want, item, n);
    for (const [item, n] of want) {
      const left = n - Math.max(0, this.available(me, me, item) - (loop.stow.get(item) ?? 0));
      if (left > 0) want.set(item, left);
      else want.delete(item);
    }
    return want;
  }

  /** How many of an item his pack takes on now. */
  private fit(me: EntityRecord, item: number): number {
    const { items } = this.ctx, bag = items.inv(me), kg = items.table.weight[item]!;
    // used() includes equipped armour and the hotbar. Neither fills a pack slot.
    if (!bag.total(item) && !roomForDelivery(bag)) return 0;
    const free = LADEN * (me.carryWeight?.[1] ?? Infinity) - bag.weight(items.table);
    return Math.max(0, Math.min(bag.room(item, 0, items.table), kg ? Math.floor(free / kg) : Infinity));
  }

  /** Moves up to `n` of an item between his pack and a container, some stacks in a turn. Null once none is left to move. */
  private shift(c: Client, me: EntityRecord, task: ProductionTask, box: EntityRecord, item: number, n: number, take: boolean): ProductionStep | null {
    const { items, stores } = this.ctx, bag = items.inv(me), before = bag.total(item);
    let step: ProductionStep | null = null;
    for (let i = 0; i < MOVES_A_TICK; i++) {
      const left = n - Math.abs(bag.total(item) - before);
      if (left <= 0) break;
      const next = stores.isBox(box.kind) ? this.shop.store(c, task, box.pid, item, left, take) : this.shop.transfer(c, me, task, box, item, left, take);
      // A window that is yet to open, a walk, or a refusal: that is his turn, unless something went over already.
      if (next.kind !== "wait" || bag.total(item) === before) return step ?? next;
      step = next;
    }
    return step;
  }

  /** One step of the round. `fresh` looks at the home as it is now. */
  step(c: Client, me: EntityRecord, task: ProductionTask, fresh: () => Look, over: (look: Look) => ProductionStep): ProductionStep {
    const { records, stores, items, world } = this.ctx, { ents, reg } = world;
    let loop = this.loops.get(task);
    if (!loop) {
      const look = fresh();
      this.loops.set(task, loop = { stops: this.stops(me, look, task.autopilot), skip: new Set(), load: new Map(), stow: new Map(), turns: 1, madeAtStart: task.made ?? 0 });
    }
    const bag = items.inv(me), here = (r: EntityRecord) => Math.hypot(r.x - ents.x[c.ent]!, r.z - ents.z[c.ent]!);
    /** A turn at a container: what it gives is told as his progress, and one that refuses him is left out of this round. */
    const turn = (box: EntityRecord, step: ProductionStep): ProductionStep => {
      const tracked = this.hauls.track(task, world.tick, me.pid, box.pid, 0, 0, step)!;
      if (tracked.kind !== "blocked") return tracked.kind === "done" ? wait(tracked.words) : tracked;
      loop.skip.add(box.pid);
      return wait("Going on to the next");
    };
    const did = (step: ProductionStep): ProductionStep => {
      task.made = (task.made ?? 0) + 1;
      return step;
    };

    // What the stations ahead are to have, from the boxes: the one he stands at, then the one that has the most kinds of it.
    const want = this.wanted(c, me, loop);
    let best: EntityRecord | undefined, most = 0, least = Infinity;
    if (want.size) for (const box of stores.forHome(c, stores.list(c, task.anchor))) {
      if (!this.reachable(c, me, loop, box.pid)) continue;
      const d = here(box);
      let kinds = 0;
      for (const item of want.keys()) if (this.available(me, box, item) && this.fit(me, item) > 0) kinds++;
      if (box.pid === task.opened && kinds) kinds = 100;
      if (kinds > most || kinds && kinds === most && d < least) (best = box), (most = kinds), (least = d);
    }
    if (best) {
      for (const [item, n] of want) {
        const count = Math.min(n, this.fit(me, item), this.available(me, best, item));
        if (count <= 0) continue;
        const had = bag.total(item), step = this.shift(c, me, task, best, item, count, true);
        if (!step) continue;
        const done = turn(best, step), got = bag.total(item) - had;
        if (got <= 0) return done;
        add(loop.load, item, got);
        return did(done);
      }
    }

    // Then the stations, the nearest first of those he has all the goods for. Where what one lacks is to be had nowhere, he
    // serves it with what he has.
    const ready = (stop: Stop) => [...stop.bring].every(([item, n]) => this.available(me, me, item) >= n);
    const open = loop.stops.flatMap(stop => {
      const station = this.reachable(c, me, loop, stop.pid) ? records.byPid.get(stop.pid) : undefined;
      return station && this.shop.owns(c, me, station) ? [{ stop, station, d: stop.pid === task.opened ? -1 : here(station) }] : [];
    });
    const next = open.filter(o => ready(o.stop)).sort((a, b) => a.d - b.d)[0] ?? open.filter(o => o.stop.out.size).sort((a, b) => a.d - b.d)[0] ?? open.sort((a, b) => a.d - b.d)[0];
    if (next) {
      const { stop, station } = next, inv = items.inv(station);
      // Its output first: that makes the room for what goes in.
      for (const [item, n] of stop.out) {
        const count = Math.min(n, inv.total(item), this.fit(me, item)), had = bag.total(item);
        const step = count > 0 ? this.shift(c, me, task, station, item, count, true) : null;
        if (!step) {
          stop.out.delete(item);
          continue;
        }
        const got = bag.total(item) - had, done = turn(station, step);
        if (got <= 0) return done;
        if (n - got > 0) stop.out.set(item, n - got);
        else stop.out.delete(item);
        // What no station ahead asks for goes to a box in the end. What is set down by hand he keeps on him for that.
        const asked = loop.stops.reduce((sum, s) => sum + (s.bring.get(item) ?? 0), 0);
        if (!reg.places[item]?.length) add(loop.stow, item, Math.max(0, Math.min(got, had + got - asked)));
        return did(done);
      }
      for (const [item, n] of stop.bring) {
        const had = bag.total(item), count = Math.min(n, this.available(me, me, item));
        const step = count > 0 ? this.shift(c, me, task, station, item, count, false) : null;
        if (!step) {
          stop.bring.delete(item);
          continue;
        }
        const gave = had - bag.total(item), done = turn(station, step);
        // A station that is full takes no more of this. The rest of its work goes on.
        if (step.kind === "blocked" && c.open === station.pid) {
          loop.skip.delete(station.pid);
          stop.bring.delete(item);
        }
        if (gave <= 0) return done;
        if (task.autopilot) {
          let input = workshopReceipts.get(task);
          if (!input) workshopReceipts.set(task, input = new Map());
          add(input, item, gave);
        }
        loop.load.set(item, Math.max(0, (loop.load.get(item) ?? 0) - gave));
        if (n - gave > 0) stop.bring.set(item, n - gave);
        else stop.bring.delete(item);
        return did(done);
      }
      if (stop.light || stop.craft) {
        const step = this.shop.open(c, me, task, station);
        if (step) return turn(station, step);
      }
      if (stop.light) {
        delete stop.light;
        const what = this.ctx.progression.made(reg.pieceItem[reg.stationBase[station.kind]!]!);
        if (!station.fire && this.shop.light(c, station) === RESULT_OK) return did(wait(`Lighting the ${what}`));
      }
      loop.stops.splice(loop.stops.indexOf(stop), 1);
      if (stop.craft) {
        const step = this.craft(me, station, stop.craft.item, stop.craft.runs);
        if (step) return did(step);
      }
      return wait("Going on to the next");
    }

    // Last what they had made goes to the boxes, each kind to one that has room for it, and with it what he took for a
    // station that would not have it.
    for (const [item, n] of loop.load) if (n > 0) add(loop.stow, item, n);
    loop.load.clear();
    for (const [item, n] of loop.stow) {
      const held = Math.min(n, bag.total(item));
      const boxes = held > 0 ? stores.delivery(c, stores.list(c, task.anchor, item), item, held) : [];
      const box = boxes.find(b => b.pid === task.opened && items.inv(b).room(item, 0, items.table) >= held)
        ?? boxes.find(b => this.reachable(c, me, loop, b.pid) && items.inv(b).room(item, 0, items.table) > 0);
      const step = box && this.shift(c, me, task, box, item, Math.min(held, items.inv(box).room(item, 0, items.table)), false);
      if (!step) {
        loop.stow.delete(item);
        continue;
      }
      const gave = held - Math.min(n, bag.total(item)), done = turn(box, step);
      if (gave <= 0) return done;
      if (n - gave > 0) loop.stow.set(item, n - gave);
      else loop.stow.delete(item);
      return did(done);
    }

    // What this loop started may call for more at once, as a fabricator just lit does for its queue.
    const look = fresh();
    if (loop.turns < LOOPS && (look.goalSteps || look.chores) &&
        (!task.autopilot || (task.made ?? 0) > loop.madeAtStart)) {
      const stops = this.stops(me, look, task.autopilot);
      if (stops.some(stop => this.reachable(c, me, loop!, stop.pid))) {
        loop.stops = stops;
        loop.turns++;
        loop.madeAtStart = task.made ?? 0;
        return wait("Looking over the stations");
      }
    }
    this.loops.delete(task);
    return over(look);
  }

  /** Queues what a station's goods allow of a craft. Null where it takes no order. */
  private craft(me: EntityRecord, station: EntityRecord, item: number, most: number): ProductionStep | null {
    const { items, progression, world: { reg } } = this.ctx, craft = (reg.defs[item] as ItemDef).craft!, inv = items.inv(station);
    const runs = Math.min(most, ...craft.needs.map(n => Math.floor(holds(reg, inv, reg.index.get(n.item)!) / n.count)));
    if (runs < 1 || station.jobs.length) return null;
    const st = me.part(EE);
    if (!progression.knowsRecipe(me, item) && this.shop.learning.learn(me, item, st?.engram, "menu")) return null;
    if (progression.craftAt(me, station, item, runs) !== RESULT_OK) return null;
    return wait(`Making ${runs * (craft.count ?? 1)} ${progression.made(item)}`);
  }
}

/** What could make another automatic visit useful. Ignore unrelated stock, lower priority
 * tidying, the current time and the order in which the stations were enumerated. */
export function workshopBill(look: Pick<Look, "steps" | "chores" | "goalSteps">): string {
  return look.steps.slice(0, look.chores + look.goalSteps).map(step => {
    if (step.kind === "light") return "light/" + step.station.pid;
    if (step.kind === "craft") return ["make", step.station.pid, step.item, step.runs,
      step.station.jobs.length, step.station.inv?.used(), !!step.station.fire].join("/");
    // Burning one more piece of wood changes the requested load, not the failed delivery.
    // A new source, new space or a stopped fire changes the actual work.
    return ["load", step.from.pid, step.to.pid, step.item, step.from.inv?.total(step.item),
      step.to.inv?.used(), !!step.to.fire].join("/");
  }).sort().join("|");
}
