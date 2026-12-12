// An order survives breaks in control. Only a live lead can act on it.

import { TICK_RATE } from "../../shared/coords.ts";
import { fitBytes } from "../../shared/net/codec.ts";
import { EE_LABEL_BYTES, EE_QUEUE_MAX, type EeNews } from "../../shared/net/ee.ts";
import { EE_END_ARRIVED, EE_WHY_BYTES } from "../../shared/net/protocol.ts";
import type { Client } from "../game.ts";
import { EE, type EeState } from "./ee.ts";
import type { GatherOptions, JobKind, Jobs, JobsContext, Relay } from "./jobs.ts";
import type { Sweep } from "./foraging.ts";
import type { HomeSite } from "./homestead.ts";
import { SAY_OFF_TO } from "./lines.ts";
import type { Production, ProductionStep, ProductionTask } from "./production.ts";

interface Context extends Pick<JobsContext, "world" | "records" | "items" | "ee" | "led" | "allowed"> {
  jobs: Jobs;
}

export interface Assignment {
  mode: "trip" | "gather" | "pack" | "clear" | "make" | "build" | "stock" | "keep" | "haul" | "repair" | "settle";
  label: string;
  x: number;
  z: number;
  y?: number;
  reach?: number;
  fly?: boolean;
  landmark?: boolean;
  material?: string;
  sweep?: Sweep;
  item?: string;
  plan?: number;
  amount?: number;
  done?: number;
  cargo?: [number, number][];
  task?: ProductionTask;
  tools?: ProductionTask[];
  house?: ProductionTask;
  tier?: HomeSite["tier"];
  relay?: Relay;
  carrier?: number;
  deposit?: number;
  preparing?: boolean;
  started?: boolean;
}

interface Run {
  st: EeState;
  phase: "trip" | "job" | "care" | "ready" | "walk";
  wake: number;
  last: number;
  attempts: number;
  depleted?: { kind: JobKind; scans: number };
  repaired?: boolean;
}

export class Work {
  private readonly running = new Map<Client, Run>();
  readonly production: Production;
  private readonly ctx: Context;

  constructor(ctx: Context, production: Production) {
    this.ctx = ctx;
    this.production = production;
  }

  bag(c: Client, item: number): number {
    const rec = this.ctx.records.byPid.get(c.pid);
    return rec ? this.ctx.items.inv(rec).total(item) : 0;
  }

  news(st: EeState): EeNews["work"] {
    if (!st.queue.length && !st.carrier && !st.note) return;
    const carrier = st.carrier ? this.ctx.records.byPid.get(st.carrier)?.name || "Assigned carrier" : "";
    return { queue: st.queue.map(describe), carrier: fitBytes(carrier, EE_LABEL_BYTES), note: fitBytes(st.note, EE_WHY_BYTES) };
  }

  track(c: Client, a: Assignment): void {
    const st = this.ctx.ee.state(c);
    if (!st?.leading) return;
    this.leave(c, st);
    st.queue = [a];
    this.run(c, st, a.mode === "trip" ? "trip" : "job");
    if (st.job) this.supervise(c, this.running.get(c)!, a, st.job.kind, st.job.options);
  }

  private run(c: Client, st: EeState, phase: Run["phase"]): void {
    st.note = "";
    this.running.set(c, { st, phase, wake: 0, last: this.ctx.world.tick, attempts: 0 });
    this.ctx.ee.touch(c);
  }

  /** New orders take the lead. Adding to a paused queue leaves the player in control. */
  order(c: Client, a: Assignment, add: boolean): string {
    const { ee, records, led } = this.ctx, rec = records.byPid.get(c.pid);
    if (!rec || c.ent < 0) return "you need a living survivor";
    if (a.mode !== "trip" && !this.ctx.allowed()) return "Sir. EE takes no jobs on this server";
    const st = rec.own(EE);
    if (add && st.queue.length) {
      if (st.queue.length >= EE_QUEUE_MAX) return "The work queue is full";
      st.queue.push(a);
      const r = this.running.get(c);
      if (r?.depleted && st.queue[0]?.sweep && r.phase === "ready") {
        r.wake = 0;
      } else if (r && !r.depleted && r.phase === "ready" && r.wake > this.ctx.world.tick + TICK_RATE) {
        st.queue.push(st.queue.shift()!);
        r.wake = 0;
      }
      ee.touch(c);
      return "";
    }
    const why = led.take(c);
    if (why) return why;
    this.leave(c, st);
    this.ctx.jobs.drop(c, "you gave him another order");
    led.halt(c);
    st.queue = [a];
    this.start(c, st);
    return "";
  }

  private start(c: Client, st: EeState): void {
    const a = st.queue[0]!;
    this.run(c, st, "ready");
    if (a.mode === "trip") this.ctx.ee.leads(c, a.label, a.landmark ? a.label : "your destination");
    else this.ctx.ee.works(c, a.label, SAY_OFF_TO, "work");
  }

  restart(c: Client): string {
    const { ee, led } = this.ctx, st = ee.state(c);
    if (!st?.queue.length) return "There is no paused work";
    if (st.leading) return "Sir. EE is already leading";
    if (st.queue[0]!.mode !== "trip" && !this.ctx.allowed()) return "Sir. EE takes no jobs on this server";
    const why = led.take(c);
    if (!why) this.start(c, st);
    return why;
  }

  cancel(c: Client, at: number): string {
    const { ee } = this.ctx, st = ee.state(c);
    if (!st?.queue.length || at >= st.queue.length) return "There is no such order";
    const was = st.leading;
    if (at <= 0 && was) ee.stop(c);
    if (at < 0) st.queue.length = 0;
    else st.queue.splice(at, 1);
    if (at <= 0) st.note = st.queue.length ? "Paused" : "Work cancelled";
    ee.touch(c);
    return at === 0 && was && st.queue.length ? this.restart(c) : "";
  }

  private leave(c: Client, st: EeState): void {
    const a = st.queue[0];
    for (const task of [a?.task, a?.house, ...a?.tools ?? []]) if (task) this.production.interrupt(c, task);
    if (a && st.job && (!st.job.options.bag || st.job.options.sweep)) a.cargo = [...this.ctx.jobs.pending(c)];
  }

  suspend(c: Client): void {
    const r = this.running.get(c);
    if (r) {
      this.leave(c, r.st);
      r.phase = "care";
    }
    this.ctx.jobs.drop(c, "taking you to safety");
    this.ctx.led.halt(c);
  }

  resume(c: Client): boolean {
    const r = this.running.get(c);
    if (r?.phase !== "care" || !r.st.queue.length) return false;
    r.phase = "ready";
    r.wake = this.ctx.world.tick + 1;
    r.last = r.wake;
    return true;
  }

  ended(c: Client, why: string): void {
    const r = this.running.get(c);
    if (!r) return;
    this.leave(c, r.st);
    this.running.delete(c);
    if (r.st.queue.length) r.st.note = "Paused. " + why;
    this.ctx.ee.touch(c);
  }

  retryNow(c: Client): boolean {
    const r = this.running.get(c);
    if (!r || r.phase !== "ready" || r.wake <= this.ctx.world.tick) return false;
    delete r.depleted;
    r.attempts = 0;
    r.st.note = "";
    r.wake = this.ctx.world.tick + 1;
    return true;
  }

  private retry(c: Client, r: Run, why: string, depleted = false): boolean {
    if (why.includes("not yours") || why.includes("locked")) return false;
    if (!depleted && ++r.attempts > 4) return false;
    const seconds = depleted ? 60 : 2 ** r.attempts;
    r.phase = "ready";
    r.st.note = why;
    r.wake = this.ctx.world.tick + seconds * TICK_RATE;
    this.ctx.ee.doing(c, depleted ? "Waiting for resources to regrow" : `Trying another route in ${seconds}s`);
    this.ctx.ee.touch(c);
    return true;
  }

  tripped(c: Client, arrived: boolean, why: string): boolean {
    const r = this.running.get(c);
    if (!r) return false;
    if (!arrived) return (r.phase === "walk" || (r.phase === "trip" && r.st.queue.length > 1)) && this.retry(c, r, why);
    if (r.phase === "trip") {
      r.st.queue.shift();
      r.st.note = "";
      this.ctx.ee.touch(c);
      if (!r.st.queue.length) return false;
    } else if (r.phase !== "walk") return false;
    r.phase = "ready";
    r.wake = this.ctx.world.tick + 1;
    r.last = r.wake;
    return true;
  }

  step(tick: number): void {
    for (const [c, r] of this.running) {
      const a = r.st.queue[0];
      if (!a || (a.mode !== "trip" && !this.ctx.allowed())) {
        this.ctx.led.release(c, "jobs are turned off");
        continue;
      }
      if (tick < r.wake || this.ctx.ee.care?.busy(c)) continue;
      if (r.phase === "trip") {
        const left = this.ctx.led.progress(c);
        if (left !== null && (a.landmark || left >= 100 || tick - r.last >= 5 * TICK_RATE)) {
          const distance = left < 1000 ? Math.round(left) + " m" : (left / 1000).toFixed(1) + " km";
          this.ctx.ee.doing(c, a.label + " · " + distance);
        }
        r.wake = tick + 2 * TICK_RATE;
      }
      if (r.phase !== "ready") continue;
      r.wake = tick + Math.ceil(TICK_RATE / 4);
      const why = this.advance(c, r, a);
      if (why) this.ctx.led.release(c, why, true);
    }
  }

  private complete(c: Client, r: Run, words: string): void {
    const { ee, led, world } = this.ctx, st = r.st;
    this.leave(c, st);
    const finished = st.queue.shift()!;
    st.note = words;
    r.last = world.tick;
    r.attempts = 0;
    r.phase = "ready";
    if (finished.mode === "keep") {
      delete finished.task;
      st.queue.push(finished);
      if (st.queue.every((a) => a.mode === "keep" && (a.done ?? 0) >= a.amount!)) {
        ee.doing(c, "Watching home stock");
        r.wake = world.tick + 30 * TICK_RATE;
      }
    }
    ee.touch(c);
    if (!st.queue.length) {
      st.ending = EE_END_ARRIVED;
      led.release(c, words);
    }
  }

  private plot(st: EeState, a: Assignment, tier: HomeSite["tier"]): HomeSite {
    if (st.site && st.site.tier === tier && (a.mode !== "settle" || a.started)) return st.site;
    const anchor = st.home && a.mode !== "settle";
    return { tier, x: anchor ? st.homeX : a.x, z: anchor ? st.homeZ : a.z, boxes: st.home ? [st.home] : [] };
  }

  private expand(c: Client, st: EeState, a: Assignment): boolean {
    const tiers: HomeSite["tier"][] = st.site ? [st.site.tier] : ["wood", "stone"];
    for (const tier of tiers) {
      const site = this.plot(st, a, tier);
      if (!this.production.homestead.ready(c, site)) continue;
      this.build(c, st, a, site);
      return true;
    }
    return false;
  }

  private build(c: Client, st: EeState, a: Assignment, site: HomeSite): void {
    if (a.task) this.production.interrupt(c, a.task);
    st.site = site;
    st.boxes = site.boxes;
    a.started = true;
    a.house = { mode: "build", item: 0, amount: 0, plan: 0, home: st.home, stores: st.boxes, anchor: { x: site.x, z: site.z } };
    this.ctx.ee.touch(c);
  }

  private house(c: Client, r: Run, a: Assignment, task: ProductionTask): string {
    const { st } = r, site = st.site;
    if (!site) return "Choose a home site to continue";
    task.home = st.home;
    task.stores = site.boxes;
    if (task.pending) return this.act(c, r, a, this.production.prepare(c, task, []));
    if (task.opened) {
      const list = this.production.homestead.next(c, site, true);
      if (list.kind !== "need") return this.place(c, r, a, task, list);
      const more = this.production.prefetch(c, task, list.bill);
      if (more) return this.act(c, r, a, more);
      this.production.interrupt(c, task);
    }
    return this.place(c, r, a, task, this.production.homestead.next(c, site));
  }

  private place(c: Client, r: Run, a: Assignment, task: ProductionTask, next: ReturnType<Production["homestead"]["next"]>): string {
    const { st } = r;
    if (next.kind === "need") {
      const step = this.production.prepare(c, task, next.bill);
      return this.act(c, r, a, step);
    }
    this.production.interrupt(c, task);
    if (next.kind === "box") {
      const box = this.ctx.records.byPid.get(next.pid)!;
      st.home = box.pid;
      st.homeX = box.x;
      st.homeZ = box.z;
      delete a.house;
      this.progress(c, r);
      if (a.mode === "settle") this.complete(c, r, next.words);
      else this.ctx.ee.doing(c, next.words);
      return "";
    }
    if (next.kind === "wait") this.progress(c, r);
    return this.act(c, r, a, next);
  }

  private tool(c: Client, st: EeState, a: Assignment, kind: JobKind): boolean {
    const tool = this.production.tool(c, kind, st.home, st.boxes, a.x, a.z);
    if (!tool || a.tools?.some(t => t.item === tool.item) || (a.tools?.length ?? 0) >= 2) return false;
    (a.tools ??= []).push(tool);
    this.ctx.ee.doing(c, tool.slot === undefined ? "Making a replacement tool" : "Mending a worn tool");
    this.ctx.ee.touch(c);
    return true;
  }

  bootstrap(c: Client, a: Assignment, kind: JobKind, why: string): boolean {
    const me = this.ctx.records.byPid.get(c.pid);
    if (!me || !this.ctx.allowed() || c.ent < 0) return false;
    const st = me.own(EE);
    if (why.includes("no tool") && !this.production.tool(c, kind, st.home, st.boxes, a.x, a.z)) return false;
    if (why.includes("no home box") && !(["wood", "stone"] as const).some(tier =>
      this.production.homestead.ready(c, this.plot(st, a, tier)))) return false;
    return (why.includes("no tool") || why.includes("no home box")) && !this.order(c, a, false);
  }

  private supervise(c: Client, r: Run, a: Assignment, kind: JobKind, o: GatherOptions): void {
    if (!o.bag) o.relay = a.relay ??= { pid: 0, stacks: [] };
    if (!o.bag && a.material === "all") o.sweep = a.sweep ??= { ring: 0, mask: 0 };
    o.intervene = (what, why, cargo, source) => {
      if (this.running.get(c) !== r) return false;
      if (what === "blocked") {
        if (!/reach|route|blocked|stuck|path|walk|way|approach/i.test(why) || !this.retry(c, r, why)) return false;
      } else if (what === "depleted") {
        if (a.mode === "clear" || !o.sweep && !a.amount && !r.st.stored && a.mode === "gather") return false;
        r.depleted = { kind, scans: 0 };
        r.phase = "ready";
        r.st.note = why;
        r.wake = this.ctx.world.tick + 1;
      } else {
        if (what === "tool" && !this.tool(c, r.st, a, source ?? kind)) return false;
        if (what === "storage" && !this.expand(c, r.st, a)) return false;
        r.phase = "ready";
        r.wake = this.ctx.world.tick + 1;
      }
      if (!o.bag || o.sweep) a.cargo = [...cargo];
      return true;
    };
  }

  private advance(c: Client, r: Run, a: Assignment): string {
    const { led, ee, jobs, world } = this.ctx;
    if (r.depleted) {
      if (a.sweep && r.st.queue.length > 1 && (!a.cargo?.length || !r.st.home) && !a.relay?.stacks.length) {
        delete r.depleted;
        this.complete(c, r, "Finished gathering in this area");
        return "";
      }
      const watch = r.depleted;
      if (watch.scans < 5 && jobs.depleted(c, watch.kind, a.x, a.z)) {
        const box = jobs.home(c, r.st), { ents, reg } = world;
        if (typeof box !== "string" && watch.scans === 0 && Math.hypot(box.x - ents.x[c.ent]!, box.z - ents.z[c.ent]!) > 2.5) {
          if (ee.care?.unsafe(c, box.x, box.z)) {
            ee.care.guard(c);
            return "";
          }
          ee.doing(c, "Going home until supplies regrow");
          r.phase = "walk";
          return led.go(c, box.x, box.y - reg.halfY[box.kind]!, box.z, { reach: 1.6, run: true, fly: true });
        }
        watch.scans++;
        this.retry(c, r, watch.kind.none, true);
        return "";
      }
      delete r.depleted;
      r.st.note = "";
      r.last = world.tick;
    }
    const tool = a.tools?.at(-1);
    if (tool) {
      tool.home = r.st.home;
      tool.stores = r.st.boxes;
      const next = this.production.next(c, tool);
      if (next.kind !== "done") return this.act(c, r, a, next);
      a.tools!.pop();
      r.repaired = true;
      ee.doing(c, next.words);
      this.progress(c, r);
      return "";
    }
    if (a.mode === "settle" && !a.house) this.build(c, r.st, a, this.plot(r.st, a, a.tier!));
    if (a.house) return this.house(c, r, a, a.house);
    if (a.mode === "trip") {
      if (ee.care?.unsafe(c, a.x, a.z)) {
        ee.care.guard(c);
        return "";
      }
      r.phase = "trip";
      ee.doing(c, "To " + a.label);
      return led.go(c, a.x, a.y ?? NaN, a.z, { reach: a.reach, run: true, fly: a.fly });
    }
    if (a.mode === "gather" || a.mode === "clear" || a.mode === "pack") {
      const left = a.amount && a.amount - (a.done ?? 0);
      if (left !== undefined && left <= 0) {
        this.complete(c, r, "Delivery complete");
        return "";
      }
      return this.gather(c, r, a, a.material!, left, a.mode === "pack");
    }
    const item = world.reg.index.get(a.item ?? "") ?? 0;
    if (a.item && !item) return "That item is no longer available";
    const home = r.st.home;
    const task: ProductionTask = a.task ??= { mode: a.mode === "build" || a.mode === "repair" ? a.mode : "make",
      item, plan: a.plan ?? 0, amount: a.amount ?? 0, home, anchor: { x: a.x, z: a.z } };
    task.home = home;
    task.stores = r.st.boxes;
    if (task.item !== item || (task.pending && !task.pending.item)) return "The recipe changed. Please place this order again";
    const production = this.production;
    const stock = a.mode === "stock" || a.mode === "keep";
    if ((stock && !a.preparing) || a.mode === "haul" || a.deposit) {
      const box = jobs.home(c, r.st);
      if (typeof box === "string") return box;
      if (a.carrier && !a.deposit && (a.done ?? 0) < a.amount!) {
        if (r.st.carrier !== a.carrier) return "Your assigned carrier changed";
        production.interrupt(c, task);
        const got = jobs.collect(c, a.carrier, item, a.amount! - (a.done ?? 0));
        if (typeof got === "string") return got;
        if (typeof got !== "number") return this.act(c, r, a, { kind: "go", ...got, words: "Going to your carrier" });
        a.deposit = got;
        ee.doing(c, "Carrying " + got + " home");
        this.progress(c, r);
        return "";
      }
      const inventory = production.inventory(c, task, item), pid = inventory.pid || home;
      const access = production.store(c, task, pid, item, 0);
      if (access.kind !== "done") return this.act(c, r, a, access);
      const held = production.stocked(c, pid, item);
      if (held === null) return "I lost access to the home box";
      const goal = a.amount!;
      if (stock) a.done = inventory.count;
      const need = goal - (a.done ?? 0);
      if (need <= 0) {
        this.complete(c, r, a.label + " complete");
        return "";
      }
      if (!inventory.space) {
        if (this.expand(c, r.st, a)) return "";
        return "Home storage is full. I need house parts or their recipes";
      }
      if (a.mode === "haul" || a.deposit) {
        const put = production.store(c, task, pid, item, Math.min(need, a.deposit ?? need));
        const moved = (production.stocked(c, pid, item) ?? held) - held;
        if (moved > 0) {
          a.done = (a.done ?? 0) + moved;
          if (a.deposit) a.deposit -= moved;
          if (!a.deposit) {
            task.made = 0;
            a.preparing = false;
          }
          this.progress(c, r);
        }
        return this.act(c, r, a, put);
      }
      production.interrupt(c, task);
      ee.touch(c);
      if (a.material) return this.gather(c, r, a, a.material, need, false);
      const rec = this.ctx.records.byPid.get(c.pid)!, { items } = this.ctx;
      const bag = items.inv(rec), kg = items.table.weight[item]!;
      const free = (rec.carryWeight?.[1] ?? Infinity) * .8 - bag.weight(items.table);
      task.amount = Math.max(1, Math.min(need, inventory.space, bag.room(item, 0, items.table), kg ? Math.floor(free / kg) : need));
      a.preparing = true;
    }
    const next = production.next(c, task);
    if (next.progress !== undefined && !stock && a.done !== next.progress) {
      a.done = next.progress;
      this.progress(c, r);
    }
    if (next.kind === "done" && stock) {
      a.deposit = task.made;
      if (!a.deposit) return "No product to store";
      this.progress(c, r);
      return "";
    }
    if (world.tick - r.last > 300 * TICK_RATE && !task.pending) return "No progress in five minutes";
    return this.act(c, r, a, next);
  }

  private progress(c: Client, r: Run): void {
    r.attempts = 0;
    r.last = this.ctx.world.tick;
    this.ctx.ee.touch(c);
  }

  private act(c: Client, r: Run, a: Assignment, step: ProductionStep): string {
    const { led, ee, records } = this.ctx;
    ee.doing(c, step.words);
    if (step.kind === "blocked") return step.words;
    if (step.kind === "done") this.complete(c, r, step.words);
    if (step.kind === "go") {
      if (ee.care?.unsafe(c, step.x, step.z)) {
        ee.care.guard(c);
        return "";
      }
      r.phase = "walk";
      return led.go(c, step.x, step.y, step.z, { reach: step.reach, run: true, fly: true });
    }
    if (step.kind === "gather") return this.gather(c, r, a, step.material, step.amount, true);
    if (step.kind === "wait") records.dirty.add(c.pid);
    return "";
  }

  private gather(c: Client, r: Run, a: Assignment, material: string, amount: number | undefined, bag: boolean): string {
    const { jobs, led } = this.ctx, kind = jobs.kind(material);
    if (!kind) return "Unknown material";
    const stock = a.mode === "stock" || a.mode === "keep";
    r.phase = "job";
    const resume = a.started;
    a.started = true;
    const pack = a.mode === "pack" && !a.tools?.length;
    const cargo = new Map(bag ? undefined : a.cargo);
    if (!bag) delete a.cargo;
    const options: GatherOptions = {
      hands: bag && !!a.tools?.length,
      repaired: r.repaired,
      amount, bag, resume, clear: !bag && a.mode === "clear", cargo, homeOnly: stock,
      onGain: (units) => {
        if (!options.bag || pack) a.done = Math.min(a.amount ?? Infinity, (a.done ?? 0) + units);
        this.progress(c, r);
      },
      onDone: (reason, pending?: Map<number, number>) => {
        if (this.running.get(c) !== r) return;
        r.phase = "ready";
        r.wake = this.ctx.world.tick + 1;
        if ((!options.bag || options.sweep) && pending) a.cargo = [...pending];
        if (reason) led.release(c, reason, true);
        else if (pack || (!bag && !stock)) this.complete(c, r, describe(a) + " complete");
      },
    };
    if (!bag && a.mode === "gather" && !a.amount && a.material !== "all") delete options.onDone;
    this.supervise(c, r, a, kind, options);
    r.repaired = false;
    const why = jobs.begin(c, kind, a.x, a.z, options);
    if (!why) return "";
    if (!bag) a.cargo = [...cargo];
    r.phase = "ready";
    if (why.includes("no tool") && this.tool(c, r.st, a, kind)) return "";
    if (why.includes("no home box")) {
      if (this.expand(c, r.st, a)) return "";
      if (options.sweep) {
        options.bag = true;
        r.phase = "job";
        return jobs.begin(c, kind, a.x, a.z, options);
      }
    }
    return why;
  }
}

export function describe(a: Assignment): string {
  const count = a.amount ? ` · ${a.done ?? 0}/${a.amount}` : a.done ? ` · ${a.done}` : "";
  return fitBytes(a.label + count, EE_LABEL_BYTES);
}
