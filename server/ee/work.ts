import { preferenceWarning } from "./memory.ts";
// An order survives breaks in control. Only a live lead can act on it.

import { TICK_RATE } from "../../shared/coords.ts";
import { fitBytes } from "../../shared/net/codec.ts";
import { EE_DEFAULTS, EE_LABEL_BYTES, EE_QUEUE_MAX, type EeNews } from "../../shared/net/ee.ts";
import { CHOOSE_DIED, EE_END_ARRIVED, EE_WHY_BYTES, SESSION_ALIVE, SESSION_DEAD } from "../../shared/net/protocol.ts";
import { filledAt } from "../../shared/world/plan.ts";
import type { Plan } from "../plans.ts";
import type { Client } from "../game.ts";
import { LED_ROOTED, LED_TOOK, LED_UNSAFE } from "../led.ts";
import { Autopilot, permitted } from "./autopilot.ts";
import { Activity } from "./activity.ts";
import type { Advice } from "./advice.ts";
import { playerOrders, resumable } from "./saved-work.ts";
import { permission } from "./settings.ts";
import type { EntityRecord } from "../records.ts";
import { Recovery } from "./recovery.ts";
import { Outings, type Outing } from "./outings.ts";
import { Expeditions, type ExpeditionContext } from "./expeditions.ts";
import { crowdedPen, restingPen } from "./mind/pen-detour.ts";
import { Mind, type MindContext } from "./mind/mind.ts";
import type { Progression } from "../progression.ts";
import { EE, EE_SENT, EE_TOLD, type EeState } from "./ee.ts";
import { BAG_FULL, JOB_KINDS, type GatherOptions, type JobKind, type Jobs, type JobsContext, type Relay } from "./jobs.ts";
import { starterGrove, stowable, sweepResources, type Sweep } from "./foraging.ts";
import type { HomeSite, Survey } from "./homestead.ts";
import { STORAGE_NEAR } from "./storage.ts";
import { nextMove } from "./organize.ts";
import { FORGES, VAULT } from "./consolidate.ts";
import { SAY_JOB_YOURS, SAY_OFF_TO, tally } from "./lines.ts";
import { starterFloor, unfinished } from "./stage.ts";
import type { Tune } from "./mind/tune.ts";
import type { HandCraft, Production, ProductionStep, ProductionTask, Supplies } from "./production.ts";

interface Context extends ExpeditionContext, Pick<JobsContext, "allowed"> {
  jobs: Jobs;
  use(c: Client, slot: number, item: number): number;
  progression: Progression;
  /** One drink from the water he stands in. */
  drink(c: Client): boolean;
  behavior: MindContext["behavior"];
  harm: MindContext["harm"];
  distress: MindContext["distress"];
  pvp(): boolean;
  tune: Tune;
  advice?: Advice;
  say?: (line: string) => void;
}

export interface Assignment {
  intent?: import("./agenda.ts").Intent;
  voyage?: import("./voyage.ts").Voyage;
  /** Optional cost inputs for a candidate. A selected job still replans a safe route before leaving. */
  destination?: { x: number; z: number };
  packing?: number;
  /** The player asked for this one thing, so it is done with the switch for such trips off. */
  asked?: boolean;
  risk?: number;
  auto?: string;
  project?: HomeSite["project"];
  mode: "trip" | "gather" | "pack" | "clear" | "make" | "take" | "build" | "stock" | "keep" | "haul" | "repair" | "settle" | "empty" | "sort" | "storage";
  label: string;
  x: number;
  z: number;
  y?: number;
  reach?: number;
  fly?: boolean;
  /** A leg to prey he knows of: a trip for supplies, and no part of the time he may spend looking (Activity.searchSpent). */
  known?: boolean;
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
  starter?: boolean;
  relay?: Relay;
  carrier?: number;
  deposit?: number;
  preparing?: boolean;
  started?: boolean;
  approved?: number[];
  menu?: boolean;
  trips?: number;
  stored?: number;
  target?: number;
  failed?: boolean;
}

/** So many walks in a row among so few places, with nothing done between them, are no work. */
const PACES_MOST = 30, PACED_PLACES = 3;

interface Run {
  st: EeState;
  outing?: Outing;
  phase: "trip" | "job" | "care" | "ready" | "walk";
  wake: number;
  last: number;
  attempts: number;
  assembling?: { words: string; next: number };
  hand?: { words: string; craft: HandCraft; wake: number };
  distance?: number;
  moved?: { x: number; z: number; tick: number };
  checkSite?: number;
  depleted?: { kind: JobKind; scans: number };
  repaired?: boolean;
  keep?: Supplies;
  /** His pack is too full to gather. "stored" once a stack has gone into a box. */
  packed?: boolean | "stored";
  training?: { xp: number; batches: number };
  /** The walks he was sent on one after the other, with nothing done between them, and the few places they went to. */
  pacing?: { places: string[]; walks: number };
  /** What the job does where the walk it is on ends short. */
  missed?(why: string): boolean;
}

export class Work {
  private readonly running = new Map<Client, Run>();
  private readonly waiting = new Map<Client, { st: EeState; wake: number }>();
  private readonly recovery: Recovery;
  readonly production: Production;
  readonly pilot: Autopilot;
  readonly activity: Activity;
  /** The ground a first house job looks for or walks to. `ended`: the walk to it stopped short. */
  private readonly sites = new WeakMap<Assignment, Survey & { ended?: boolean }>();
  /** The woodland a first job looks for or walks to. `ended`: the walk to it stopped short. */
  private readonly firstDeposit = new WeakSet<Assignment>();
  private readonly groves = new WeakMap<Assignment, { grove: ReturnType<typeof starterGrove>; destination?: { x: number; z: number }; ended?: boolean }>();
  readonly outings: Outings;
  readonly trips: Expeditions;
  readonly mind: Mind;
  /** His numbers, which the server reads again from SirEE.ini as it runs. */
  readonly tune: Tune;
  readonly advice?: Advice;
  private readonly ctx: Context;

  constructor(ctx: Context, production: Production) {
    this.ctx = ctx;
    this.tune = ctx.tune;
    this.production = production;
    this.pilot = new Autopilot(ctx);
    this.activity = new Activity(ctx, c => this.pilot.stock(c));
    ctx.led.onBurst.on((c, out, x, z) => this.activity.pushed(c, out, x, z));
    this.outings = new Outings(ctx, production.salvage);
    this.trips = new Expeditions(ctx);
    this.mind = new Mind(ctx);
    this.recovery = new Recovery(ctx);
    this.advice = ctx.advice;
  }

  returned(c: Client, st: EeState): void {
    if (!this.ctx.allowed()) return;
    const me = this.ctx.records.byPid.get(c.pid);
    if (!me) return;
    const warning = preferenceWarning(me);
    if (warning) { st.note = warning; return; }
    if (c.state === SESSION_ALIVE && c.ent >= 0) {
      const why = this.automatic(c);
      if (!why) return;
      if (!ledMayRetry(why)) {
        st.note = why;
        return;
      }
    } else if (c.state === SESSION_DEAD && c.why === CHOOSE_DIED && me.dead) {
      this.recovery.died(st, me, 0);
      delete st.paused;
    } else return;
    this.activate(st);
    st.note = me.dead ? "Waiting to respawn" : "Waiting to recover";
    this.waiting.set(c, { st, wake: this.ctx.world.tick + 1 });
  }

  depart(c: Client, trip: Outing | string): string {
    if (typeof trip === "string") return trip;
    const { ee, led, jobs, records } = this.ctx, st = records.byPid.get(c.pid)?.own(EE);
    if (!st || c.ent < 0) return "You need a living survivor";
    if (!this.ctx.allowed()) return "Sir. EE takes no jobs on this server";
    if (ee.care?.busy(c) || led.riding(c)) return "Finish the current trip to safety first";
    if (st.leading || st.active) ee.stop(c);
    const why = led.take(c);
    if (why) return why;
    jobs.drop(c, trip.label);
    this.run(c, st, "ready");
    this.running.get(c)!.outing = trip;
    ee.works(c, trip.label, SAY_OFF_TO, "work");
    return "";
  }

  automatic(c: Client): string {
    const { led, ee, records, jobs } = this.ctx, rec = records.byPid.get(c.pid);
    if (!rec || c.ent < 0) return "You need a living survivor";
    if (!this.ctx.allowed()) return "Sir. EE takes no jobs on this server";
    const warning = preferenceWarning(rec);
    if (warning) return warning;
    const st = rec.own(EE);
    if (st.active) return "";
    this.pilot.returned(st);
    if (st.leading && led.riding(c)) return "Take over the ride first";
    if (st.leading) ee.stop(c);
    const why = this.takeAuto(c, st);
    if (why) return why;
    this.activate(st);
    jobs.drop(c, "Autopilot started");
    this.activity.enter(c);
    if (st.queue[0]?.auto) this.activity.begin(c, st.queue[0].auto);
    this.run(c, st, "ready");
    ee.works(c, "Checking supplies", SAY_OFF_TO, "work");
    return "";
  }

  private activate(st: EeState): void {
    st.policy ??= { ...EE_DEFAULTS };
    st.active = true;
    st.manual = st.queue;
    st.queue = [];
    if (st.paused && permitted(st.paused, st.policy)) {
      st.queue.push(st.paused);
    }
    delete st.paused;
  }

  bag(c: Client, item: number): number {
    const rec = this.ctx.records.byPid.get(c.pid);
    return rec ? this.ctx.items.inv(rec).total(item) : 0;
  }

  news(st: EeState): EeNews["work"] {
    const queue = playerOrders(st);
    if (!queue.length && !st.carrier && !st.note && !st.engram && !st.proposal) return;
    const carrier = st.carrier ? this.ctx.records.byPid.get(st.carrier)?.name || "Assigned carrier" : "";
    return { queue: queue.map(describe), engram: st.engram, approval: st.proposal?.words, carrier: fitBytes(carrier, EE_LABEL_BYTES), note: fitBytes(st.note, EE_WHY_BYTES) };
  }

  private run(c: Client, st: EeState, phase: Run["phase"]): void {
    this.running.get(c)?.outing?.cancel?.();
    st.note = "";
    this.running.set(c, { st, phase, wake: 0, last: this.ctx.world.tick, attempts: 0 });
    this.ctx.ee.touch(c);
  }

  revoke(c: Client): void {
    const st = this.ctx.ee.state(c);
    if (!st) return;
    delete st.proposal;
    for (const a of st.queue) {
      delete a.approved;
      for (const t of [a.task, a.house, ...a.tools ?? []]) if (t) delete t.approved;
    }
    this.ctx.ee.touch(c);
  }

  approve(c: Client): string {
    const st = this.ctx.ee.state(c), proposal = st?.proposal;
    if (!st || !proposal) return "There is no pending engram request";
    const { order, add, ids, resume } = proposal;
    delete st.proposal;
    this.ctx.ee.touch(c);
    order.approved = [...order.approved ?? [], ...ids];
    if (order.auto) {
      if (st.active && permitted(order, st.policy ?? EE_DEFAULTS)) {
        this.pilot.retry(st, order.auto);
        this.reconsider(c);
        st.queue.unshift(order);
        return "";
      }
      if (st.paused !== order) return "The activity changed";
      return this.automatic(c);
    }
    if (!resume) return this.order(c, order, add);
    if (st.queue[0] !== order) return "The order has changed";
    return this.restart(c);
  }

  submit(c: Client, a: Assignment, add: boolean, limit: number, spoken?: string, plan?: Plan): string {
    const { records, ee, world, jobs, items } = this.ctx, me = records.byPid.get(c.pid);
    if (!me || c.ent < 0) return "You need a living survivor";
    if (a.mode !== "trip" && !this.ctx.allowed()) return "Sir. EE takes no jobs on this server";
    const st = me.own(EE), { reg } = world;
    const item = reg.index.get(a.item ?? "") ?? 0;
    const stock = (a.mode === "keep" || a.mode === "stock") && !a.material;
    const needsRecipe = a.mode === "make" || stock && jobs.stores.list(c, a).reduce((n, box) => n + items.inv(box).total(item), 0) < a.amount!;
    let missing: number[] = [];
    const requiresStation = needsRecipe && (reg.craftAt[item] || reg.cooksInto.includes(item));
    const station = requiresStation ? this.production.stationFor(c, a, item) : undefined;
    const canBuild = a.menu && st.site?.finished && this.production.homestead.supports(reg.craftAt[item]!);
    if (requiresStation && !station && !add && !canBuild) return "I need a matching tribe crafting station near home or here";
    if (needsRecipe) missing = [item];
    if (a.mode === "storage" || a.mode === "settle" || plan) {
      const bill = new Map<number, number>();
      if (plan) {
        for (const i of plan.order) {
          if (filledAt(plan.filled, i)) continue;
          const piece = reg.pieceItem[plan.placed.kind[i]!]!;
          bill.set(piece, (bill.get(piece) ?? 0) + 1);
        }
      } else if (a.mode === "settle") {
        const site = this.stage(c, st, a);
        for (const [piece, count] of this.production.homestead.bill(c, site)) bill.set(piece, count);
      } else {
        const home = this.production.homestead;
        if (a.y === undefined) {
          const why = home.mark(c, a);
          if (why) return why;
          bill.set(reg.pieceItem[reg.index.get("core:storage_box")!]!, 1);
        } else {
          a.starter = true;
          const site = this.stage(c, st, a), box = a.menu ? home.container(c, st.engram) : undefined;
          for (const [piece, count] of home.bill(c, site, box)) bill.set(piece, count);
        }
      }
      const stock = [me, ...jobs.stores.list(c, a)].map(r => items.inv(r));
      for (const [piece, n] of bill) if (stock.reduce((sum, inv) => sum + inv.total(piece), 0) < n) missing.push(piece);
    }
    const startStore = a.menu && !st.site && st.engram !== "never" && ["stock", "keep", "empty"].includes(a.mode);
    if (!add && !startStore && ["haul", "stock", "keep", "sort", "empty"].includes(a.mode) && !jobs.stores.list(c, a).length) {
      return "I need tribe storage near home or here. Choose Build → Storage box";
    }
    if (a.carrier) {
      const carrier = jobs.carrier(c, a.carrier);
      if (typeof carrier === "string") return carrier;
    }
    if (st.proposal) {
      delete st.proposal;
      ee.touch(c);
    }
    if (missing.length) {
      const quote = this.production.learning.quote(me, missing, st.engram, station, true);
      if (quote.why) return quote.why;
      if (!a.menu && quote.ask && quote.cost > limit) {
        const earn = quote.train ? `Earn level ${quote.train}. ` : "";
        const words = fitBytes(`${earn}Spend ${quote.cost} points on ${quote.names.join(", ")}?`, EE_WHY_BYTES);
        st.proposal = { order: a, add, words, ids: quote.ids, resume: false };
        ee.touch(c);
        return words + " Open Review engrams to start";
      }
      if (!a.menu && quote.ask) a.approved = quote.ids;
    }
    return this.order(c, a, add, spoken);
  }

  /** New orders take the lead. Adding to a paused queue leaves the player in control. */
  private order(c: Client, a: Assignment, add: boolean, spoken?: string): string {
    const { ee, records, led } = this.ctx, rec = records.byPid.get(c.pid);
    if (!rec || c.ent < 0) return "you need a living survivor";
    if (a.mode !== "trip" && !this.ctx.allowed()) return "Sir. EE takes no jobs on this server";
    const st = rec.own(EE);
    if (playerOrders(st).length >= EE_QUEUE_MAX) return "All eight slots are in use. Remove an order from Queue";
    if (st.active) ee.stop(c);
    const failed = !st.leading && st.queue.length === 1 && st.queue[0]?.failed;
    if (add && !failed && st.queue.length) {
      st.queue.push(a);
      const r = this.running.get(c);
      if (r?.depleted && r.phase === "ready") {
        r.wake = 0;
      } else if (r && !r.depleted && st.queue[0]?.mode === "keep" && r.phase === "ready" && r.wake > this.ctx.world.tick + TICK_RATE) {
        st.queue.push(st.queue.shift()!);
        r.wake = 0;
      }
      ee.touch(c);
      return "";
    }
    if (ee.care?.busy(c) && (a.mode !== "trip" || ee.care.unsafe(c, a.x, a.z))) {
      st.queue.unshift(a);
      ee.touch(c);
      return "";
    }
    const why = this.take(c, a);
    if (why) return a.mode === "trip" ? "Sir. EE cannot lead you: " + why : why;
    const was = st.leading;
    this.leave(c, st);
    this.ctx.jobs.drop(c, a.mode === "trip" ? "you sent him elsewhere" : "you gave him another order");
    led.halt(c);
    const previous = failed && st.queue.shift();
    while (this.mind.owns(st.queue[0])) st.queue.shift();
    st.queue.unshift(a);
    if (a.mode !== "trip" && a.mode !== "gather" && a.mode !== "clear" && a.mode !== "pack") {
      this.start(c, st);
      return "";
    }
    this.run(c, st, "ready");
    const r = this.running.get(c)!;
    let failure = "";
    if (a.mode === "trip") {
      failure = led.go(c, a.x, a.y ?? NaN, a.z, { reach: a.reach, run: true, fly: a.fly });
      if (!failure) {
        r.phase = "trip";
        ee.leads(c, a.label, spoken ?? a.label);
        return "";
      }
      failure = "Sir. EE cannot lead you: " + failure;
    } else {
      failure = this.gather(c, r, a, a.material!, a.amount, a.mode === "pack");
      if (!failure) {
        if (r.phase === "ready" && this.running.get(c) === r) ee.works(c, a.label, SAY_OFF_TO, "work");
        return "";
      }
    }
    st.queue.shift();
    if (previous) st.queue.push(previous);
    this.running.delete(c);
    this.mind.ended(c);
    if (was && st.queue.length) this.start(c, st);
    else led.release(c, failure);
    return failure;
  }

  private takeAuto(c: Client, st: EeState): string {
    const { led, world } = this.ctx;
    if (c.ent < 0 || !(st.policy ?? EE_DEFAULTS).stock) return led.take(c);
    return this.take(c, { mode: "empty", label: "Freeing pack space", x: world.ents.x[c.ent]!, z: world.ents.z[c.ent]! });
  }

  private take(c: Client, a: Assignment): string {
    const { led, records, items } = this.ctx;
    const why = led.take(c), me = records.byPid.get(c.pid);
    if (why !== LED_ROOTED || !me?.carryWeight || me.carryWeight[0] < me.carryWeight[1]) return why;
    if (!["make", "build", "storage", "settle", "empty", "stock", "keep"].includes(a.mode)) return why;
    const task: ProductionTask = { mode: "make", item: 0, amount: 0, plan: 0, anchor: { x: a.x, z: a.z } };
    // A rooted body can use a reachable box. Only an unburdened body may start walking.
    for (let left = items.inv(me).bag; left > 0 && me.carryWeight[0] >= me.carryWeight[1]; left--) {
      const step = this.production.lighten(c, task, [], true);
      this.production.interrupt(c, task);
      if (!step || step.kind !== "wait") return step?.kind === "blocked" ? step.words : "I need a box within reach to lighten your pack";
    }
    return led.take(c);
  }

  private start(c: Client, st: EeState): void {
    const a = st.queue[0]!;
    delete a.failed;
    this.run(c, st, "ready");
    if (a.mode === "trip") this.ctx.ee.leads(c, a.label, a.landmark ? a.label : "your destination");
    else this.ctx.ee.works(c, a.label, SAY_OFF_TO, "work");
  }

  restart(c: Client, menu = false): string {
    const { ee } = this.ctx, st = ee.state(c);
    if (!st?.queue.length) return "There is no paused work";
    if (st.leading) return "Sir. EE is already leading";
    if (st.queue[0]!.mode !== "trip" && !this.ctx.allowed()) return "Sir. EE takes no jobs on this server";
    const why = this.take(c, st.queue[0]!);
    if (!why) {
      if (menu) st.queue[0]!.menu = true;
      this.start(c, st);
    }
    return why;
  }

  cancel(c: Client, at: number): string {
    const { ee } = this.ctx, st = ee.state(c);
    const queue = st && playerOrders(st);
    if (!st || !queue?.length || at >= queue.length) {
      if (at === -1 && st?.proposal) {
        delete st.proposal;
        ee.touch(c);
        return "";
      }
      return "There is no such order";
    }
    const order = queue[at], was = st.leading;
    if (!st.active && at <= 0 && was) ee.stop(c);
    const source = st.manual ?? st.queue;
    if (at < 0) source.length = 0;
    else if (order && source.includes(order)) source.splice(source.indexOf(order), 1);
    if (st.active) {
      ee.touch(c);
      return "";
    }
    delete st.proposal;
    if (at <= 0) st.note = st.queue.length ? "Paused" : "Work cancelled";
    ee.touch(c);
    return at === 0 && was && st.queue.length ? this.restart(c) : "";
  }

  private leave(c: Client, st: EeState): void {
    const a = st.queue[0];
    if (a?.auto === "pantry" && a.task?.pending?.lit) a.task.fire = a.task.pending.pid;
    for (const task of [a?.task, a?.house, ...a?.tools ?? []]) if (task) this.production.interrupt(c, task);
    if (a && st.job && !st.job.options.returnAt && (!st.job.options.bag || st.job.options.sweep)) {
      a.cargo = [...this.ctx.jobs.pending(c)];
      a.trips = st.trips;
      a.stored = st.stored;
    }
  }

  /** A more urgent act takes the body. The act it interrupts waits behind it with its load kept. */
  private preempt(c: Client, r: Run, a: Assignment): void {
    const { st } = r;
    this.leave(c, st);
    this.ctx.jobs.drop(c, a.label);
    this.ctx.led.halt(c);
    if (st.active && a.auto === "flee" && this.mind.leaving(c)) {
      r.outing?.cancel?.();
      const interrupted = st.queue[0];
      if (interrupted?.auto && !this.mind.owns(interrupted)) {
        this.pilot.cancel(st, interrupted);
        st.queue.shift();
      }
    }
    // A new escape takes the place of the one he was on.
    if (st.queue[0]?.auto === a.auto && this.mind.owns(a)) st.queue.shift();
    st.queue.unshift(a);
    this.run(c, st, "ready");
    if (st.active) this.activity.begin(c, a.auto ?? "other");
    this.ctx.ee.doing(c, a.label);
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
    if (r?.phase !== "care" || !r.st.queue.length && !r.st.active && !r.outing) return false;
    r.phase = "ready";
    r.wake = this.ctx.world.tick + 1;
    r.last = r.wake;
    return true;
  }

  died(me: EntityRecord, cache: number): void {
    const st = me.part(EE);
    if (!st?.active) return;
    this.recovery.died(st, me, cache);
    delete st.proposal;
    delete st.paused;
  }

  reconsider(c: Client): void {
    const r = this.running.get(c);
    if (!r?.st.active) return;
    this.activity.end(c, "", "replan");
    if (r.phase !== "care") {
      this.leave(c, r.st);
      this.ctx.jobs.drop(c, "Rechecking the plan");
      this.ctx.led.halt(c);
      this.run(c, r.st, "ready");
    } else {
      r.outing?.cancel?.();
      delete r.outing;
    }
    this.pilot.cancel(r.st, r.st.queue[0]);
    r.st.queue.length = 0;
  }

  /**
   * His player's page went while he was at work and nobody told him to stop: a phone that slept, a tab reloaded, a
   * connection lost. He takes his work up again if the page is back within minutes (Ee.returned). It is not kept in
   * the save: across a restart, and for a player who stays away, a closed page is a logout and he stays paused.
   */
  private dropped(st: EeState): void {
    if (this.ctx.allowed()) st.droppedAt = this.ctx.world.tick;
  }

  private pause(c: Client, st: EeState): void {
    this.activity.stop(c);
    this.waiting.delete(c);
    this.recovery.forget(st);
    this.pilot.cancel(st, st.queue[0]);
    st.paused = resumable(st);
    st.active = false;
    st.queue = st.manual ?? [];
    delete st.manual;
    st.note = "Autopilot paused";
    if (st.proposal?.order.auto) delete st.proposal;
    this.ctx.ee.touch(c);
  }

  cancelWait(c: Client): void {
    const w = this.waiting.get(c);
    if (w) {
      delete w.st.resumeAfterUpdate;
      this.pause(c, w.st);
    }
  }

  private checkWaits(tick: number): void {
    for (const [c, w] of this.waiting) {
      const { ee } = this.ctx;
      if (c.closed || !w.st.out || !this.ctx.allowed() || ee.state(c) !== w.st) {
        this.pause(c, w.st);
        if (c.closed && ee.state(c) === w.st) this.dropped(w.st);
        continue;
      }
      if (tick < w.wake) continue;
      w.wake = tick + TICK_RATE;
      if (c.ent < 0) this.recovery.rise(c, w.st);
      if (c.ent < 0 || this.takeAuto(c, w.st)) continue;
      this.waiting.delete(c);
      this.activity.enter(c);
      for (const key of ["pick", "hatchet", "empty"]) this.pilot.retry(w.st, key);
      this.run(c, w.st, "ready");
      ee.works(c, "Checking my kit", SAY_OFF_TO, "work");
    }
  }

  blocked(c: Client, why: string): boolean {
    const r = this.running.get(c);
    if (!r?.st.active) return false;
    this.ctx.jobs.drop(c, why);
    this.ctx.led.halt(c);
    if (r.st.queue.length) this.fail(c, r, why);
    else {
      this.activity.end(c, why);
      this.pilot.log(r.st, "care", why);
      this.run(c, r.st, "ready");
      this.running.get(c)!.wake = this.ctx.world.tick + TICK_RATE;
      this.ctx.ee.doing(c, why);
    }
    return true;
  }

  ended(c: Client, why: string): void {
    const r = this.running.get(c);
    if (!r) return;
    r.outing?.cancel?.();
    this.leave(c, r.st);
    this.running.delete(c);
    this.mind.ended(c);
    // An act of the mind's own does not outlive the lead: the mind names it again when the need is still there.
    if (this.mind.owns(r.st.queue[0]) && !r.st.active) {
      while (this.mind.owns(r.st.queue[0])) r.st.queue.shift();
      if (why === LED_TOOK || why === EE_TOLD || why === EE_SENT) this.ctx.ee.speak(c, SAY_JOB_YOURS, "", tally(r.st.trips, r.st.stored));
    }
    if (r.st.active) {
      const st = r.st, { world, records } = this.ctx;
      const dead = records.byPid.get(c.pid)?.dead;
      const own = why === LED_TOOK || why === EE_TOLD || why === EE_SENT;
      if (own) delete st.resumeAfterUpdate;
      if (!own && !c.closed && this.ctx.allowed() && (dead || c.drive < 0 && ledMayRetry(why))) {
        this.activity.end(c, dead ? "Died" : why);
        const a = st.queue.shift();
        if (this.mind.owns(a)) this.mind.finish(c, a!, why);
        else if (a?.auto) this.pilot.finish(c, st, a, dead ? "Died during " + a.label : why);
        st.note = dead ? "Waiting to respawn" : "Waiting to recover";
        this.waiting.set(c, { st, wake: world.tick + TICK_RATE });
      } else {
        this.pause(c, st);
        if (!own && why) st.note = "Paused. " + why;
        if (!own && c.closed) this.dropped(st);
      }
    } else if (!r.outing && r.st.queue.length) r.st.note = "Paused. " + why;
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
    if (why.includes("not yours") || /\b(?:locked)\b/i.test(why)) return false;
    // The walker searched and found no way: waiting longer does not open one. One short wait, then other work.
    if (!depleted && r.attempts >= 1 && /found no way/.test(why)) return false;
    if (!depleted && ++r.attempts > 4) return false;
    const seconds = depleted ? 60 : 2 ** r.attempts;
    r.phase = "ready";
    r.st.note = why;
    r.wake = this.ctx.world.tick + seconds * TICK_RATE;
    this.ctx.ee.doing(c, depleted ? "Waiting for resources to regrow" : `Trying another route in ${seconds}s`);
    this.ctx.ee.touch(c);
    return true;
  }

  /** The job's own answer to a walk that ended short: another place, asked for at its next step. */
  private elsewhere(c: Client, r: Run, why: string): boolean {
    const { missed } = r;
    delete r.missed;
    if (!missed?.(why)) return false;
    r.phase = "ready";
    r.attempts = 0;
    r.last = this.ctx.world.tick;
    r.wake = r.last + 1;
    delete r.distance;
    return true;
  }

  private stationWalk(c: Client, r: Run, why: string): boolean {
    const a = r.st.queue[0];
    if (r.phase !== "walk" || a?.auto !== "works" || !a.task || /unsafe|danger|\b(?:locked)\b|not yours/i.test(why)) return false;
    const failure = this.production.industry.reroute(c, a.task);
    if (!failure) return false;
    this.activity.leg(c, why, failure.leg, !!failure.walk);
    this.ctx.led.halt(c);
    r.phase = "ready";
    r.last = r.wake = this.ctx.world.tick + 1;
    delete r.distance;
    const { ents } = this.ctx.world;
    // From outside the compound, changing boxes cannot fix a blocked return. End the round so the
    // supervisor can retrace the approach before taking a fresh order.
    if (!failure.walk && Math.hypot(ents.x[c.ent]! - a.x, ents.z[c.ent]! - a.z) > 2 * STORAGE_NEAR) {
      this.fail(c, r, "Route home blocked");
    }
    return true;
  }

  tripped(c: Client, arrived: boolean, why: string): boolean {
    const r = this.running.get(c);
    if (!r) return false;
    // A parking leg returns control to the outing once the driver gets out.
    if (r.outing && r.phase === "ready") return true;
    if (r.outing && r.phase === "walk") {
      r.phase = "ready";
      r.wake = this.ctx.world.tick + 1;
      if (arrived) r.outing.arrived?.();
      else if (!r.outing.failed?.(why)) this.finishOuting(c, r, why, true);
      return true;
    }
    if (!arrived) {
      if (r.phase !== "walk" && r.phase !== "trip") return false;
      if (r.phase === "walk") this.ctx.jobs.stores.walkFailed(c);
      if (why === LED_UNSAFE) this.pilot.turnedAway(c, r.st, r.st.queue[0]);
      if (this.mind.owns(r.st.queue[0])) {
        this.fail(c, r, why);
        return true;
      }
      if (r.phase === "walk" && this.elsewhere(c, r, why)) return true;
      if (this.stationWalk(c, r, why)) return true;
      const search = this.sites.get(r.st.queue[0]!), grove = this.groves.get(r.st.queue[0]!);
      if (r.phase === "walk" && (search?.target || grove?.destination)) {
        if (search?.target) search.ended = true;
        if (grove?.destination) grove.ended = true;
        r.phase = "ready";
        r.wake = this.ctx.world.tick + 1;
        return true;
      }
      if ((r.phase === "walk" || r.st.queue.length > 1) && this.retry(c, r, why)) return true;
      if (!r.st.active && r.st.queue.length < 2) return false;
      this.fail(c, r, why);
      return true;
    }
    delete r.missed;
    if (r.phase === "trip") {
      if (this.mind.owns(r.st.queue[0])) {
        r.phase = "ready";
        r.wake = r.last = this.ctx.world.tick + 1;
        return true;
      }
      if (r.st.active) {
        this.complete(c, r, "Home");
        return true;
      }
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

  private finishOuting(c: Client, r: Run, words: string, failed = false): void {
    const { st } = r, { led, ee } = this.ctx;
    if (st.active) {
      this.activity.end(c, failed ? words : "");
      if (failed) this.pilot.log(st, "outing", words);
      this.run(c, st, "ready");
      st.note = words;
      ee.doing(c, words);
      return;
    }
    st.note = words;
    if (!failed) st.ending = EE_END_ARRIVED;
    led.release(c, words, failed);
  }

  /**
   * Whether he is only walking to and fro: many walks in a row, with nothing done at the end of any, among the same few
   * places. Every one of them gets somewhere, so the clock that stops a walk without headway never runs out.
   */
  private paces(r: Run, x: number, z: number): boolean {
    const place = Math.round(x) + "," + Math.round(z), last = r.pacing;
    if (!last || !last.places.includes(place) && last.places.length >= PACED_PLACES) r.pacing = { places: [place], walks: 1 };
    else {
      if (!last.places.includes(place)) last.places.push(place);
      if (++last.walks > PACES_MOST) {
        delete r.pacing;
        return true;
      }
    }
    return false;
  }

  private outing(c: Client, r: Run, trip: Outing): void {
    const { led, ee, world } = this.ctx;
    r.wake = world.tick + Math.ceil(TICK_RATE / 4);
    if (r.phase === "walk") {
      if (trip.check && !trip.check()) {
        led.halt(c);
        this.tripped(c, false, "Destination no longer safe or available");
      }
      return;
    }
    if (r.phase !== "ready") return;
    const step = trip.step();
    ee.doing(c, step.words);
    if (step.kind === "go") {
      r.phase = "walk";
      const why = !ee.safeTrip(c, step.x, step.z, !trip.walk) ? "Unsafe destination"
        : led.go(c, step.x, step.y, step.z, { reach: step.reach, run: true, fly: !trip.walk, preferFlyer: trip.flyer });
      if (why) this.tripped(c, false, why);
    } else if (step.kind === "wait") r.wake = Math.max(r.wake, step.wake ?? 0);
    else this.finishOuting(c, r, step.words, step.kind !== "done");
  }

  /**
   * His next job: the pilot's, or the pack of plain goods that the pilot says comes first. With no job open he gathers
   * somewhere new, and asks again when that pack is home. Last of all, a home that runs as a factory may look for prey:
   * the look never takes the turn of a pack it needs.
   */
  private choose(c: Client, st: EeState, trips: readonly Outing[] = []): Assignment | "thinking" | "waiting" | undefined {
    return this.pilot.next(c, st, false, () => this.mind.spare(c, st, true), trips) ?? this.mind.spare(c, st) ?? this.pilot.next(c, st, true);
  }

  step(tick: number): void {
    if (this.running.size) this.production.clams.chart();
    if (this.waiting.size) this.checkWaits(tick);
    for (const [c, r] of this.running) {
      const urgent = this.mind.tend(c, r.st, tick);
      // A flight to a drop is not broken off for a bag.
      if (urgent && !(urgent.auto === "loot" && r.outing) && r.phase !== "care" && (r.st.active || r.st.queue.length)) {
        this.preempt(c, r, urgent);
        continue;
      }
      let a = r.st.queue[0];
      // The need is met on the way: the danger is gone, or he drank in passing.
      if (a && r.phase === "trip" && this.mind.owns(a) && this.mind.over(c, r.st, a)) {
        this.ctx.led.halt(c);
        r.phase = "ready";
        r.wake = tick;
      }
      if (r.st.active && a && !r.outing) this.activity.resume(c, a.known ? "prey" : a.auto ?? "other");
      if (r.st.active) this.activity.sample(c, tick, r.assembling && r.phase === "ready" ? "craft" : r.phase, r.st.doing);
      // Wherever his work takes him he keeps an eye out for an animal worth having.
      if (r.st.active) {
        this.production.collector.look(c, r.st);
        this.pilot.watch(c, r.st);
      }
      if (!a && !r.st.active && !r.outing || (r.st.active || r.outing || a?.mode !== "trip") && !this.ctx.allowed()) {
        this.ctx.led.release(c, "jobs are turned off");
        continue;
      }
      if (tick < r.wake) {
        if (r.assembling && tick >= r.assembling.next && r.phase === "ready" && !this.ctx.ee.care?.busy(c)) {
          this.ctx.ee.doing(c, r.assembling.words + " · " + Math.ceil((r.wake - tick) / TICK_RATE) + "s");
          r.assembling.next += TICK_RATE;
        }
        continue;
      }
      delete r.assembling;
      if (this.ctx.ee.care?.busy(c)) continue;
      const { led, jobs, ee } = this.ctx;
      if (r.st.active && ((r.outing || a?.auto === "works") && r.phase === "walk" || r.phase === "trip" || r.phase === "job") &&
          led.progress(c) !== null && !led.resting(c) && this.activity.stalled(c, tick)) {
        if (r.phase === "job" && jobs.unstick(c)) continue;
        led.halt(c);
        if (this.tripped(c, false, "Route blocked")) continue;
      }
      if (r.outing) {
        this.outing(c, r, r.outing);
        continue;
      }
      if (r.st.active && r.phase === "ready" && this.ctx.led.riding(c)) continue;
      if (!a) {
        const recovery = this.recovery.next(c, r.st);
        // A job set aside is due when its time is up, the fire is out, or the station has nothing left to make.
        const due = (job: Assignment | undefined): boolean => {
          const batch = (job?.house ?? job?.task)?.pending, station = batch && this.ctx.records.byPid.get(batch.pid);
          return !!job && this.pilot.canCollect(r.st, job) && permitted(job, r.st.policy ?? EE_DEFAULTS) &&
            (!batch || tick >= batch.until - 15 * TICK_RATE || (batch.fired ? !station?.fire : !station?.jobs.length));
        };
        const collect = recovery ? undefined : [r.st.cooking, ...r.st.aside ?? []].find(due);
        const back = !recovery && !collect && this.activity.backtrack(c);
        const detour: Assignment | undefined = back && ee.safeTrip(c, back.x, back.z, false)
          ? { ...back, mode: "trip", auto: "backtrack", label: "Retracing my route", reach: 1.5, fly: true } : undefined;
        const trips = recovery || collect || detour ? [] : [
          this.trips.collect(c, r.st), this.trips.automatic(c, r.st, this.tune.DropTiers), this.trips.byRoad(c, r.st),
        ].filter((trip): trip is Outing => !!trip);
        const choice = recovery ?? collect ?? detour ?? this.choose(c, r.st, trips);
        const key = choice && choice !== "waiting" && choice !== "thinking" ? choice.auto : undefined;
        const trip = trips.find(t => key === (t.collection ? "collection" : t.street ? "street" : "drops"));
        if (trip && key) {
          this.activity.begin(c, key);
          r.outing = trip;
          this.outing(c, r, trip);
          continue;
        }
        if (collect === r.st.cooking) delete r.st.cooking;
        else if (collect) r.st.aside = r.st.aside!.filter(job => job !== collect);
        if (choice === "waiting") {
          r.wake = tick + Math.ceil(TICK_RATE / 8);
          continue;
        }
        if (!choice || choice === "thinking") {
          r.wake = tick + (choice ? Math.ceil(TICK_RATE / 10) : 2 * TICK_RATE);
          if (choice) this.ctx.ee.doing(c, "Choosing a task");
          continue;
        }
        r.st.queue.push(choice);
        // A leg to prey he knows of is booked as the supply trip it is, not as looking.
        this.activity.begin(c, choice.known ? "prey" : choice.auto ?? "other");
        r.last = tick;
        a = choice;
        this.ctx.ee.doing(c, a.label);
        this.ctx.ee.touch(c);
      }
      if (r.st.active) {
        if (restingPen(r.st, a.auto, tick)) {
          this.fail(c, r, "Waiting for animals around the pen to move on");
          continue;
        }
        const distance = this.ctx.led.progress(c);
        if (distance !== null && distance < (r.distance ?? Infinity) - 1) {
          r.distance = distance;
          r.last = tick;
        }
        if (distance === null) delete r.distance;
        // A detour can make real headway while the distance to the goal increases.
        if (tick - r.last > 8 * TICK_RATE && (!r.moved || tick - r.moved.tick >= TICK_RATE)) {
          const { ents } = this.ctx.world, x = ents.x[c.ent]!, z = ents.z[c.ent]!;
          if (!r.moved || Math.hypot(r.moved.x - x, r.moved.z - z) >= 2) r.moved = { x, z, tick };
        }
        const waiting = tick - (r.moved?.tick ?? r.last) < 12 * TICK_RATE || this.ctx.led.resting(c);
        const pending = a.task?.pending ?? a.house?.pending;
        // Some optional activities wake repeatedly to check whether a place has cleared. Give another
        // project a turn when nothing has changed. Leave a live production queue or an animal in care alone.
        const idle = a.auto && a.auto !== "tame" && !r.hand && r.phase === "ready" && this.activity.idleWait(c, tick);
        if ((idle || tick - r.last > (waiting ? 60 : 20) * TICK_RATE) && (!pending || tick > pending.until)) {
          this.ctx.jobs.drop(c, "No progress");
          this.ctx.led.halt(c);
          // On his way to a box this is a walk to it that failed. A new survivor once went for one box he could not get to
          // for an hour, as this end of it was not counted, with twenty others free.
          if (r.phase === "walk") this.ctx.jobs.stores.walkFailed(c);
          this.fail(c, r, "No progress. Trying other work");
          continue;
        }
      }
      if (r.phase === "trip") {
        // Prey in sight ends a leg of his search where he stands: the hunt is his next job.
        if (a.auto === "scout" && (!a.known && this.activity.searchSpent(c) || this.pilot.sights(c, r.st, a))) {
          led.halt(c);
          this.complete(c, r, a.label);
          continue;
        }
        const left = this.ctx.led.progress(c);
        if (left !== null && (a.landmark || left >= 100 || tick - r.last >= 5 * TICK_RATE)) {
          const distance = left < 1000 ? Math.round(left) + " m" : (left / 1000).toFixed(1) + " km";
          this.ctx.ee.doing(c, a.label + " · " + distance);
        }
        r.wake = tick + (a.auto === "scout" ? TICK_RATE / 2 : 2 * TICK_RATE);
      }
      if (r.phase !== "ready") continue;
      r.wake = tick + Math.ceil(TICK_RATE / 4);
      if (r.hand) {
        const { craft, words, wake } = r.hand;
        delete r.hand;
        if (wake > tick && this.ctx.records.byPid.get(c.pid)?.jobs[0]?.item === craft.item) {
          if (this.duringCraft(c, r, a, craft, words, wake)) {
            if (r.st.job && craft.approach) r.hand = { words, wake, craft: { ...craft, ingredient: undefined } };
            continue;
          }
          if (craft.nearby?.length && permission(r.st, "stores")) {
            const got = this.production.stageNext(c, craft);
            if (got) {
              r.hand = { words, wake, craft: { ...craft, ingredient: undefined, approach: undefined } };
              r.wake = Math.min(wake, tick + Math.ceil(TICK_RATE / 4));
              this.ctx.ee.doing(c, words + " · Taking " + got);
              continue;
            }
          }
          if (wake > r.wake) {
            this.countdown(c, r, words, wake);
            continue;
          }
        }
      }
      const pending = a.house?.pending ?? a.task?.pending;
      const why = this.advance(c, r, a);
      if (why) this.fail(c, r, why);
      else if (pending && !a.house?.pending && !a.task?.pending && this.running.get(c) === r) this.progress(c, r);
    }
  }

  private fail(c: Client, r: Run, why: string): void {
    if (this.stationWalk(c, r, why)) return;
    const { led, ee } = this.ctx;
    if (this.mind.owns(r.st.queue[0])) {
      this.leave(c, r.st);
      const a = r.st.queue.shift()!;
      this.mind.finish(c, a, why);
      if (r.st.active) this.activity.end(c, why);
      this.run(c, r.st, "ready");
      this.running.get(c)!.wake = this.ctx.world.tick + 1;
      return;
    }
    if (r.st.active) {
      if (why === BAG_FULL) {
        const a = r.st.queue[0], item = this.production.projects.fieldItem(c);
        if (a?.auto === "away" && a.mode === "pack" && this.production.projects.harvested(c, item, this.bag(c, item))) {
          this.mind.gathered(c, a, true);
          this.pilot.unload(r.st);
          this.complete(c, r, "Pack ready to unload");
          return;
        }
        // A big harvest takes several slots, so one free slot does not make weight the reason.
        const [load, limit] = this.ctx.records.byPid.get(c.pid)?.carryWeight ?? [0, 0];
        why = load > limit * .6 ? "Next harvest exceeds safe carry weight" : "Need free pack slots for the harvest";
      }
      this.leave(c, r.st);
      const a = r.st.queue.shift()!;
      const pending = a.task?.pending;
      if (a.auto === "meals" && pending?.fired && !r.st.cooking &&
          (this.ctx.records.byPid.get(pending.pid)?.inv?.total(pending.item) ?? 0) > pending.before) {
        r.st.cooking = a;
      }
      if (a.auto === "recover") this.recovery.abandon(r.st);
      if (r.st.site?.pen && c.ent >= 0 && /unsafe/.test(why)) {
        const { world, records } = this.ctx, { ents } = world;
        if (crowdedPen(r.st, a.auto, world.tick, { x: ents.x[c.ent]!, z: ents.z[c.ent]! })) records.dirty.add(c.pid);
      }
      this.activity.end(c, why);
      this.pilot.finish(c, r.st, a, why);
      // Danger on his work: he gathers clear of it and does not stand to wait it out.
      // A gather further out that ends with a full pack has done its work: only another failure rests him.
      if (a.auto === "away") this.mind.gathered(c, a, /carry weight|pack slots/.test(why));
      const away = /unsafe/.test(why) && a.auto !== "away" ? this.mind.away(c, r.st) : undefined;
      if (away) {
        r.st.queue.unshift(away);
        this.run(c, r.st, "ready");
        this.activity.begin(c, "away");
        this.running.get(c)!.wake = this.ctx.world.tick + 1;
        ee.doing(c, away.label);
        return;
      }
      this.run(c, r.st, "ready");
      if (a.auto === "scout" && this.pilot.canCollect(r.st, a)) {
        // A leg of his search that failed is replaced by the next heading at once.
        this.running.get(c)!.wake = this.ctx.world.tick + 1;
        return;
      }
      r.st.note = why;
      this.running.get(c)!.wake = this.ctx.world.tick + TICK_RATE;
      ee.doing(c, why);
      return;
    }
    if (r.st.queue.length > 1) {
      this.leave(c, r.st);
      r.st.queue.shift();
      this.start(c, r.st);
      r.st.note = "Skipped. " + why;
      ee.touch(c);
    } else {
      if (r.st.queue[0]) r.st.queue[0].failed = true;
      led.release(c, why, true);
    }
  }

  private complete(c: Client, r: Run, words: string): void {
    const { ee, led, world } = this.ctx, st = r.st;
    this.leave(c, st);
    const finished = st.queue.shift()!;
    if (this.mind.owns(finished)) {
      this.mind.finish(c, finished);
      if (st.active) this.activity.end(c, "");
      this.run(c, st, "ready");
      this.running.get(c)!.wake = world.tick + 1;
      return;
    }
    if (st.active) {
      this.run(c, st, "ready");
      this.pilot.finish(c, st, finished);
      this.activity.end(c, st.note);
      this.running.get(c)!.wake = world.tick + 1;
      return;
    }
    st.note = words;
    r.last = world.tick;
    r.attempts = 0;
    delete r.training;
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

  /** The way is unsafe. The autopilot takes other work; a player's own order waits and looks again. */
  private unsafe(c: Client, r: Run): string {
    if (r.st.active) return "Destination unsafe";
    r.wake = this.ctx.world.tick + 2 * TICK_RATE;
    this.ctx.ee.doing(c, "Waiting for the way to clear");
    return "";
  }

  private plot(st: EeState, a: Assignment, tier: HomeSite["tier"]): HomeSite {
    if (st.site && st.site.tier === tier && (a.mode !== "settle" || a.started)) return st.site;
    const anchor = (st.home || st.anchored) && a.mode !== "settle";
    return { tier, x: anchor ? st.homeX : a.x, z: anchor ? st.homeZ : a.z, boxes: st.home ? [st.home] : [] };
  }

  private storageSite(st: EeState, a: Assignment): HomeSite {
    const last = st.site;
    if (last?.fr && this.ctx.world.structs.frames.get(last.fr)) return { ...last, starter: !last.finished };
    const home = st.home || st.anchored;
    return { tier: "wood", starter: true, x: home ? st.homeX : a.x, z: home ? st.homeZ : a.z, boxes: [...st.boxes] };
  }

  private stage(c: Client, st: EeState, a: Assignment): HomeSite {
    if (a.auto) {
      // A house of the older kind keeps its own rooms: the upgrade a player's order began is finished where it stands.
      if (unfinished(st.site) === a.tier) return st.site!;
      if (st.site && (st.site.progressive || starterFloor(st.site))) {
        return { ...st.site, progressive: true, tier: a.tier!, project: a.project };
      }
      return { x: a.x, z: a.z, tier: "wood", boxes: [], starter: true, progressive: true };
    }
    if (a.starter) return this.storageSite(st, a);
    const { jobs, records, items } = this.ctx, last = st.site;
    const ladder = ["wood", "stone", "metal"] as const;
    if (last?.parts?.length && (a.started || Math.hypot(last.x - a.x, last.z - a.z) <= STORAGE_NEAR)) {
      const next = last.finished ? ladder.indexOf(last.finished) + 1 : 0;
      if (next <= ladder.indexOf(a.tier!)) return { ...last, tier: ladder[next]! };
    }
    const site = this.plot(st, a, a.tier === "metal" ? "wood" : a.tier!);
    const me = records.byPid.get(c.pid)!, boxes = jobs.stores.list(c, a);
    const stock = [me, ...boxes].map(rec => items.inv(rec));
    const bill = this.production.homestead.bill(c, site);
    const missing = [...bill].filter(([id, n]) => stock.reduce((sum, inv) => sum + inv.total(id), 0) < n);
    if (!this.production.learning.quote(me, missing.map(([id]) => id), st.engram, undefined, true).train) return site;
    return { ...site, tier: "wood", starter: !site.fr && !boxes.length };
  }

  private expand(c: Client, st: EeState, a: Assignment): boolean {
    if (a.auto) return false;
    if (a.menu && !a.house) {
      const site = this.storageSite(st, a);
      this.build(c, st, a, site);
      return true;
    }
    const tiers: HomeSite["tier"][] = st.site ? [st.site.tier] : ["wood", "stone"];
    for (const tier of tiers) {
      const site = this.plot(st, a, tier);
      const nearby = this.ctx.jobs.stores.list(c, site).map(box => box.pid);
      if (!this.production.homestead.ready(c, { ...site, boxes: nearby }, a.menu && st.engram !== "never" ? "auto" : st.engram)) continue;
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

  /** Before the first piece he looks for ground that takes the whole ladder, and walks there. Nothing once settled. */
  private findSite(c: Client, r: Run, a: Assignment, task: ProductionTask, site: HomeSite): string | undefined {
    const { ee, led, world } = this.ctx, { ents } = world, x = ents.x[c.ent]!, z = ents.z[c.ent]!;
    let s = this.sites.get(a);
    if (!s) {
      const from = this.mind.homeland(x, z);
      ee.doing(c, "Looking for ground to build on");
      if (!from) return "";
      this.sites.set(a, s = { ...from, index: 0, skip: [] });
    }
    if (s.target) {
      if (Math.hypot(x - s.target.x, z - s.target.z) <= 3) {
        site.x = a.x = s.target.x;
        site.z = a.z = s.target.z;
        site.surveyed = true;
        task.anchor = { x: site.x, z: site.z };
        this.sites.delete(a);
        this.progress(c, r);
        return;
      }
      if (s.ended) {
        // The walk ended short of it. He looks for other ground.
        s.skip.push(s.target);
        delete s.target;
        delete s.best;
        delete s.ended;
        s.index = 0;
      }
    }
    // After an urgent act cut the walk short he goes on to the ground he had found.
    const found = s.target ?? this.production.homestead.survey(c, site, s);
    if (found === null) {
      site.surveyed = true;
      this.sites.delete(a);
      return;
    }
    ee.doing(c, "Looking for ground to build on");
    if (!found) return "";
    s.target = found;
    const distance = Math.hypot(found.x - x, found.z - z);
    if (distance <= 3) return "";
    // A threat on the way: the job ends as unsafe and he works clear of it. The ground is found again in a moment.
    if (!ee.safeTrip(c, found.x, found.z, false)) return this.unsafe(c, r);
    ee.doing(c, "To clear ground for the house · " + Math.round(distance) + " m");
    r.phase = "walk";
    // The ground he goes to is clear, so a flight can land on it.
    // A way the walker refuses counts as a walk that ended short: he looks for other ground.
    if (led.go(c, found.x, found.y, found.z, { reach: 2, run: true, fly: distance > 100 })) {
      r.phase = "ready";
      s.ended = true;
    }
    return "";
  }

  private house(c: Client, r: Run, a: Assignment, task: ProductionTask): string {
    const { st } = r, site = st.site;
    if (!site) return "Choose a home site to continue";
    if (a.auto && site.progressive && site.starter && !site.surveyed && !site.fr && !st.home && !st.anchored && !site.boxes.length) {
      const looking = this.findSite(c, r, a, task, site);
      if (looking !== undefined) return looking;
    }
    task.home = st.home;
    task.stores = site.boxes;
    if (this.firstDeposit.has(a)) {
      const step = permission(st, "inventory") && permission(st, "stores") && this.production.lighten(c, task, []);
      if (!step || step.kind !== "go") this.firstDeposit.delete(a);
      if (step && (step.kind === "go" || step.kind === "wait")) return this.act(c, r, a, step);
    }
    if (task.pending) return this.act(c, r, a, this.production.prepare(c, task, []));
    if (a.auto && a.mode === "settle" && site.fr && !site.starter && site.boxes.length &&
        (r.checkSite ?? 0) <= this.ctx.world.tick) {
      r.checkSite = this.ctx.world.tick + 5 * TICK_RATE;
      const status = this.production.homestead.status(c, site);
      const stage = (status.stage ?? a.label) + " · " + status.missing + " left";
      if (stage !== st.stage) {
        st.stage = stage;
        this.progress(c, r);
      }
    }
    if (a.mode === "settle" && (site.progressive || site.corner) && site.fr && site.boxes.length && !site.starter && !a.preparing) {
      const reserve = site.finished === "stone" ? 12 : 6;
      // Leave slots for the byproducts of gathering the next box or floor.
      if (permission(st, "stock") && !this.ctx.jobs.stores.free(c, site, reserve) &&
          (!site.progressive || this.production.homestead.hasShelf(c, site, true))) a.preparing = true;
    }
    if (a.mode === "settle" && a.preparing) {
      const extra = this.production.homestead.extra(c, site, st.engram, true);
      if (extra?.kind === "need") return this.act(c, r, a, this.production.prepare(c, task, extra.bill));
      if (extra && extra.kind !== "box") return this.act(c, r, a, extra);
      delete a.preparing;
      this.production.interrupt(c, task);
      if (!extra) return "Home storage is full. I need space for another box";
      this.progress(c, r);
      return "";
    }
    // The Tek hall: what it replaces comes down before the builder sets up what goes in its place.
    if (a.mode === "settle" && this.production.homestead.isHall(site)) {
      const down = this.production.rebuild(c, site, task);
      if (down) return this.act(c, r, a, down);
    }
    const home = this.production.homestead;
    const box = a.menu && a.mode !== "settle" ? home.container(c, st.engram) : undefined;
    if (task.opened) {
      const list = home.next(c, site, true, box);
      if (list.kind !== "need") return this.place(c, r, a, task, list);
      const more = this.production.prefetch(c, task, list.bill);
      if (more) return this.act(c, r, a, more);
      this.production.interrupt(c, task);
    }
    return this.place(c, r, a, task, home.next(c, site, false, box));
  }

  private place(c: Client, r: Run, a: Assignment, task: ProductionTask, next: ReturnType<Production["homestead"]["next"]>): string {
    const { st } = r;
    if (next.kind === "need") {
      // The pieces his stations made are down. They make the next ones while he does other work (Autopilot.next ORDER).
      if (a.auto && a.mode === "settle" && st.site?.finished && !task.opened && this.production.industry.making(c, { x: st.homeX, z: st.homeZ }, next.bill)) {
        this.production.interrupt(c, task);
        this.pilot.handedOver(a);
        this.complete(c, r, "The pieces at hand are down");
        return "";
      }
      const step = this.production.prepare(c, task, next.bill);
      if (step.kind === "train" && a.auto && st.home && st.site?.finished && permission(st, "stores"))
        step.ingredient = this.production.ahead(c, next.bill, this.ctx.jobs.stores.list(c, st.site));
      if (step.kind === "wait" && step.craft?.item === next.item) step.craft.approach = next.approach;
      // While his hands make one kind of piece he gathers for the rest of the house.
      if (step.kind === "wait" && step.craft && !step.craft.ingredient) step.craft.ingredient = this.production.ahead(c, next.bill);
      return this.act(c, r, a, step);
    }
    this.production.interrupt(c, task);
    if (next.kind === "gather" && "node" in next) return this.gather(c, r, a, next.material, next.amount, true, next.keep, next.node);
    if (next.kind === "box") {
      const box = this.ctx.records.byPid.get(next.pid);
      if (!box) return "The home box is gone";
      // A level earned while placing the starter floor can lift the carry limit.
      // Stow the heaviest spare stack now, before the next harvest needs the room.
      if (a.auto && a.mode === "settle" && !st.home) {
        const weight = this.ctx.records.byPid.get(c.pid)?.carryWeight;
        if (weight && weight[0] > .65 * weight[1]) this.firstDeposit.add(a);
      }
      delete st.anchored;
      st.home = box.pid;
      st.homeX = box.x;
      st.homeZ = box.z;
      delete a.house;
      if (a.mode === "empty" && !a.carrier) delete a.deposit;
      this.progress(c, r);
      if (a.mode === "storage" || a.mode === "settle" && st.site?.finished === a.tier) {
        if (a.auto) st.stage = a.label + " complete";
        this.complete(c, r, next.words);
      }
      else this.ctx.ee.doing(c, next.words);
      return "";
    }
    if (next.kind === "wait") this.progress(c, r);
    return this.act(c, r, a, next);
  }

  private tool(c: Client, st: EeState, a: Assignment, kind: JobKind): boolean {
    const tool = this.production.tool(c, kind, st.home, st.boxes, a.x, a.z);
    if (!tool || !permission(st, tool.slot === undefined ? "tools" : "mend") || a.tools?.some(t => t.item === tool.item) || (a.tools?.length ?? 0) >= 2) return false;
    (a.tools ??= []).push(tool);
    this.ctx.ee.doing(c, tool.slot === undefined ? "Making a replacement tool" : "Mending a worn tool");
    this.ctx.ee.touch(c);
    return true;
  }

  private supervise(c: Client, r: Run, a: Assignment, kind: JobKind, o: GatherOptions): void {
    o.grow = a.menu && !o.bag;
    if (!o.bag) o.relay = a.relay ??= { pid: 0, stacks: [] };
    if (!o.bag && a.material === "all") o.sweep = a.sweep ??= { ring: 0, mask: 0 };
    o.intervene = (what, why, cargo, source) => {
      if (this.running.get(c) !== r) return false;
      // A threat on the way to every node: the autopilot's job ends, and he works clear of the threat.
      if (what === "danger" && a.auto) return false;
      if (what === "pack") {
        if (!o.bag || !r.keep) return false;
        r.packed = true;
        r.phase = "ready";
        r.wake = this.ctx.world.tick + 1;
      } else if (what === "blocked") {
        if (!/reach|route|blocked|stuck|path|walk|way|approach/i.test(why) || !this.retry(c, r, why)) return false;
      } else if (what === "depleted") {
        if (a.auto && r.keep?.length !== 0) return false;
        if (r.keep?.length === 0) {
          r.phase = "ready";
          r.wake = this.ctx.world.tick + 1;
          return true;
        }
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
      if (!a.amount && a.mode === "gather" && r.st.queue.length > 1 && (!a.cargo?.length || !r.st.home) && !a.relay?.stacks.length) {
        delete r.depleted;
        this.complete(c, r, "Finished gathering in this area");
        return "";
      }
      const watch = r.depleted;
      if (watch.scans < 5 && jobs.depleted(c, watch.kind, a.x, a.z)) {
        const box = jobs.home(c, r.st), { ents, reg } = world;
        if (typeof box !== "string" && watch.scans === 0 && Math.hypot(box.x - ents.x[c.ent]!, box.z - ents.z[c.ent]!) > 2.5) {
          if (!ee.safeTrip(c, box.x, box.z)) return this.unsafe(c, r);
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
    if (a.auto && !permitted(a, r.st.policy ?? EE_DEFAULTS)) return "That activity is disabled";
    if (r.packed) {
      const task = tool ?? a.house ?? a.task;
      const step = task && this.production.lighten(c, task, r.keep ?? []);
      // He stores every spare stack before he goes out again, not one.
      if (step) {
        if (step.kind === "wait") r.packed = "stored";
        return this.act(c, r, a, step);
      }
      if (r.packed !== "stored") {
        // Nothing is spare: the load he keeps is all he can carry, so he works with it.
        if (!task || !r.keep?.length || this.production.laden.has(task)) return BAG_FULL;
        this.production.laden.add(task);
      }
      r.packed = false;
      this.progress(c, r);
    }
    const learn = a.auto && (r.st.engram === undefined || r.st.engram === "auto");
    const approval = a.menu || learn ? "menu" : a.approved;
    const limits = (t: ProductionTask) => {
      if (!a.auto) return;
      t.autopilot = true;
      t.noBuild = !permission(r.st, "build");
      t.noProcess = !permission(r.st, "process");
      t.noStores = !permission(r.st, "stores");
    };
    if (tool) {
      if (!permission(r.st, tool.slot === undefined ? "tools" : "mend")) return "Tool work is disabled";
      limits(tool);
      tool.approved = approval;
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
    if (a.menu && !a.house && !r.st.site && r.st.engram !== "never" && ["stock", "keep", "empty"].includes(a.mode)
      && !jobs.stores.list(c, a).length) this.build(c, r.st, a, { tier: "wood", starter: true, x: a.x, z: a.z, boxes: [] });
    if ((a.mode === "settle" || a.starter) && !a.house) this.build(c, r.st, a, this.stage(c, r.st, a));
    if (a.house) {
      limits(a.house);
      a.house.approved = approval;
      return this.house(c, r, a, a.house);
    }
    if (this.mind.owns(a)) {
      const turn = this.mind.dwell(c, r.st, a);
      if (turn === "dry") {
        led.release(c, "no drinking water nearby");
        return "";
      }
      if (turn === "stay" || turn === "done") {
        r.last = world.tick;
        if (turn === "done") this.complete(c, r, a.label);
        return "";
      }
      if (turn !== "go") return turn;
    }
    if (a.mode === "trip") {
      const flight = a.auto === "flee";
      if (!flight && !ee.safeTrip(c, a.x, a.z, a.fly)) return this.unsafe(c, r);
      r.phase = "trip";
      ee.doing(c, flight ? a.label : "To " + a.label);
      return led.go(c, a.x, a.y ?? NaN, a.z, { reach: a.reach, run: true, fly: a.fly, urgent: flight });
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
    limits(task);
    task.approved = approval;
    task.home = home;
    task.stores = r.st.boxes;
    if (a.mode === "storage") {
      if (task.pending) return this.act(c, r, a, this.production.prepare(c, task, []));
      const site = r.st.site;
      const tek = a.auto === "tek-store" ? "core:tek_dedicated_storage" : a.auto === "tek-vault" ? "core:tek_vault" : "";
      const step = tek ? site && this.production.homestead.tekStore(c, site, world.reg.index.get(tek) ?? 0)
        : a.auto ? site && (site.progressive ? this.production.homestead.extra(c, site, r.st.engram, true, a.auto === "extra-vault")
          : this.production.homestead.yard(c, site, r.st.engram))
        : this.production.homestead.storage(c, a);
      if (!step) return "No free storage floor at home";
      if (step.kind === "need") return this.act(c, r, a, this.production.prepare(c, task, step.bill));
      if (step.kind === "box") {
        const box = jobs.stores.box(c, step.pid);
        if (box) jobs.stores.remember(c, box);
        this.complete(c, r, step.words);
        return "";
      }
      return this.act(c, r, a, step);
    }
    if (a.mode === "take") {
      const before = this.bag(c, item), left = (a.amount ?? 1) - (a.done ?? 0);
      const step = left > 0 ? this.production.store(c, task, a.target!, item, left, true) : undefined;
      const moved = this.bag(c, item) - before;
      if (moved > 0) {
        const field = a.auto === "relay" && r.st.site?.works?.find(w => w.depot === a.target);
        if (field) this.production.projects.pickup(c, field, before - (a.done ?? 0));
        a.done = (a.done ?? 0) + moved;
        this.progress(c, r);
      }
      if (!step || a.done && step.kind === "blocked" || (a.done ?? 0) >= (a.amount ?? 1)) {
        this.production.interrupt(c, task);
        this.complete(c, r, a.label);
        return "";
      }
      return this.act(c, r, a, step);
    }
    if (a.mode === "sort" && a.material === VAULT) return this.consolidate(c, r, a, task);
    if (a.mode === "sort" && a.material === FORGES) return this.consolidate(c, r, a, task, true);
    if (a.mode === "sort") return this.sort(c, r, a, task, item);
    if (a.mode === "empty") return this.empty(c, r, a, task, item);
    if (task.item !== item || (task.pending && !task.pending.item)) return "The recipe changed. Please place this order again";
    const production = this.production;
    if (a.auto && a.mode === "make" && a.target) {
      const kind = jobs.kind(a.auto === "pick" || a.auto === "upgrade-pick" ? "stone" : "wood")!;
      const me = this.ctx.records.byPid.get(c.pid)!;
      if (a.auto.startsWith("upgrade-") ? this.bag(c, item) > 0 : jobs.best(me, kind) >= 0) {
        this.complete(c, r, "Tool ready");
        return "";
      }
      const step = production.store(c, task, a.target, item, 1, "tool");
      return this.act(c, r, a, step);
    }
    const stock = a.mode === "stock" || a.mode === "keep";
    if ((stock && !a.preparing) || a.mode === "haul" || a.deposit) {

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
      if (!pid) return "I lost access to storage";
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
        const access = production.store(c, task, pid, item, 0);
        if (access.kind !== "done") return this.act(c, r, a, access);
        const held = production.stocked(c, pid, item);
        if (held === null) return "I lost access to the home box";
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
      if (a.auto === "meals") a.amount = (a.done ?? 0) + a.deposit;
      this.progress(c, r);
      return "";
    }
    if (world.tick - r.last > 300 * TICK_RATE && !task.pending) return "No progress in five minutes";
    return this.act(c, r, a, next);
  }

  private empty(c: Client, r: Run, a: Assignment, task: ProductionTask, item: number): string {
    const { jobs, items, records, world } = this.ctx, { reg } = world;
    if (a.auto?.startsWith("hunt-") && !a.started) {
      a.started = true;
      return this.ctx.ee.care?.supply?.(c, item) ? "" : "No safe prey in reach";
    }
    if (a.auto && !a.carrier) return this.unload(c, r, a, task);
    if (!a.deposit) {
      const source = a.carrier ? jobs.carrier(c, a.carrier) : records.byPid.get(c.pid);
      if (typeof source === "string") return source;
      if (!source || a.carrier && a.carrier !== r.st.carrier) return "Your assigned carrier changed";
      const inv = items.inv(source), raw = sweepResources(reg, JOB_KINDS).items;
      let n = 0;
      for (let i = 0; i < inv.bag; i++) {
        const id = inv.item[i]!;
        if (!id || inv.flags[i] || !raw.includes(id) || n && item !== id) continue;
        item = id;
        n += inv.count[i]!;
      }
      if (!n) {
        this.complete(c, r, a.done ? `Stored ${a.done} resources` : "No gathered resources to store");
        return "";
      }
      if (a.carrier) {
        this.production.interrupt(c, task);
        const got = jobs.collect(c, a.carrier, item, n);
        if (typeof got === "string") return got;
        if (typeof got !== "number") return this.act(c, r, a, { kind: "go", ...got, words: "Going to your carrier" });
        n = got;
      }
      a.item = reg.ids[item]!;
      a.deposit = n;
      this.progress(c, r);
    }
    const { pid, space } = this.production.inventory(c, task, item);
    if (!space) return this.expand(c, r.st, a) ? "" : STORAGE_FULL;
    return this.deposit(c, r, a, task, pid, item);
  }

  /**
   * His own unloading: whatever is not of his kit goes away (kit.ts), and then he takes the empty ball his kit lacks.
   * What has no place stays with him, so one full item does not hold up the others.
   */
  private unload(c: Client, r: Run, a: Assignment, task: ProductionTask): string {
    const { st } = r, { production } = this, { world: { reg } } = this.ctx;
    const free = permission(st, "stores") && permission(st, "inventory"), field = production.projects.fieldItem(c);
    if (a.auto === "empty" && st.site && free && field && this.bag(c, field)) {
      const before = this.bag(c, field), stage = production.projects.stage(c, st.site, task, field, before);
      if (stage) {
        if (this.bag(c, field) < before) this.progress(c, r);
        return this.act(c, r, a, stage);
      }
    }
    const step = production.putAway(c, task, free ? {} : { only: new Set(stowable(reg, JOB_KINDS)) });
    if (step) {
      const { stored } = step;
      if (stored) {
        if (st.site && a.auto === "empty") production.projects.delivered(c, st.site, stored.pid, stored.item, stored.held, stored.count);
        a.done = (a.done ?? 0) + stored.count;
        this.progress(c, r);
      }
      return this.act(c, r, a, step);
    }
    const ball = free && a.auto === "empty" && st.policy?.collect ? production.takeBall(c, task) : undefined;
    if (ball) return this.act(c, r, a, ball);
    if (!a.done && this.pilot.encumbered(c, st)) return STORAGE_FULL;
    this.complete(c, r, a.done ? `Stored ${a.done} things` : "Nothing to put away");
    return "";
  }

  private deposit(c: Client, r: Run, a: Assignment, task: ProductionTask, pid: number, item: number): string {
    const before = this.bag(c, item);
    const step = this.production.store(c, task, pid, item, a.deposit!);
    const moved = before - this.bag(c, item);
    if (moved > 0) {
      a.deposit! -= moved;
      a.done = (a.done ?? 0) + moved;
      this.progress(c, r);
      this.production.interrupt(c, task);
    }
    return this.act(c, r, a, step);
  }

  private consolidate(c: Client, r: Run, a: Assignment, task: ProductionTask, forges = false): string {
    const me = this.ctx.records.byPid.get(c.pid)!, { consolidator } = this.production;
    const step: ReturnType<typeof consolidator.step> = forges ? consolidator.retire(c, me, task) : consolidator.step(c, me, task);
    if (step.cleared) a.done = (a.done ?? 0) + 1;
    if (step.stored || step.cleared || step.progress !== undefined) this.progress(c, r);
    return this.act(c, r, a, step);
  }

  private sort(c: Client, r: Run, a: Assignment, task: ProductionTask, item: number): string {
    const { jobs, items, records, world } = this.ctx, { stores } = jobs;
    if (a.deposit) return this.deposit(c, r, a, task, a.target!, item);
    const boxes = stores.list(c, a).filter(b => Math.hypot(a.x - b.x, a.z - b.z) <= STORAGE_NEAR);
    if (!boxes.length) return "No tribe storage around home";
    const move = nextMove(boxes, items.table);
    if (!move) {
      this.complete(c, r, "Storage sorted");
      return "";
    }
    const { from, slot, to, count, target } = move;
    item = from.inv!.item[slot]!;
    if (!stores.reached(c, from)) return this.act(c, r, a, this.production.store(c, task, from.pid, item, 0));
    if (stores.reached(c, to)) {
      const moved = stores.between(c, from, slot, to, count, target);
      if (!moved) return "I couldn't combine those stacks";
      a.done = (a.done ?? 0) + moved;
      this.progress(c, r);
      this.ctx.ee.doing(c, "Sorting storage");
      return "";
    }
    const me = records.byPid.get(c.pid)!, inv = items.inv(me);
    const kg = items.table.weight[item]!, free = (me.carryWeight?.[1] ?? 0) * .8 - inv.weight(items.table);
    const take = Math.min(count, inv.room(item, 0, items.table), kg ? Math.floor(free / kg) : count);
    if (take < 1) return "Leave room in your pack to sort distant boxes";
    const before = inv.total(item);
    const step = this.production.store(c, task, from.pid, item, take, true);
    if (inv.total(item) > before) {
      a.deposit = inv.total(item) - before;
      a.target = to.pid;
      a.item = world.reg.ids[item]!;
      this.production.interrupt(c, task);
      this.progress(c, r);
    }
    return this.act(c, r, a, step);
  }

  private progress(c: Client, r: Run): void {
    r.attempts = 0;
    r.last = this.ctx.world.tick;
    this.ctx.ee.touch(c);
  }

  private countdown(c: Client, r: Run, words: string, wake: number): void {
    this.ctx.ee.doing(c, words + " · " + Math.ceil((wake - this.ctx.world.tick) / TICK_RATE) + "s");
    r.assembling = { words, next: this.ctx.world.tick + TICK_RATE };
    r.last = r.wake = wake;
  }

  private duringCraft(c: Client, r: Run, a: Assignment, craft: HandCraft, words: string, wake: number): boolean {
    const { jobs, led, ee, world } = this.ctx, { ingredient, approach } = craft;
    if (ingredient && permission(r.st, "gather")) {
      const kind = jobs.supply(ingredient.material), me = this.ctx.records.byPid.get(c.pid);
      if (kind && me) {
        r.phase = "job";
        // A long queue lets him go further for it: out and back within the time his hands need.
        const range = Math.max(12, Math.min(this.tune.CraftRoamMetres, 1.5 * (wake - world.tick) / TICK_RATE));
        const why = jobs.begin(c, kind, a.x, a.z, {
          amount: ingredient.amount, bag: true, crafting: { ...craft, range }, hands: jobs.best(me, kind) < 0,
          onGain: () => this.progress(c, r),
          onDone: () => {
            if (this.running.get(c) !== r || r.phase !== "job") return;
            r.phase = "ready";
            r.wake = world.tick + 1;
          },
        });
        if (!why && r.st.job) return true;
        r.phase = "ready";
      }
    }
    if (!approach || !ee.safeTrip(c, approach.x, approach.z, false)) return false;
    const { x, y, z, reach } = approach;
    if (Math.hypot(x - world.ents.x[c.ent]!, z - world.ents.z[c.ent]!) <= reach) return false;
    if (led.go(c, x, y, z, { reach, run: true, fly: false })) return false;
    r.phase = "walk";
    ee.doing(c, "Walking · " + words);
    return true;
  }

  private act(c: Client, r: Run, a: Assignment, step: ProductionStep): string {
    const { led, ee, records } = this.ctx;
    ee.doing(c, step.words);
    if (step.kind === "blocked") {
      if (step.approval?.length) {
        const resume = !a.auto && r.st.queue.length === 1;
        if (a.auto && r.st.proposal) return "Waiting for engram approval";
        r.st.proposal = { order: a, ids: step.approval, words: fitBytes(step.words, EE_WHY_BYTES), add: false, resume };
        if (resume) led.release(c, step.words + ". Open Review engrams to continue", true);
        else this.fail(c, r, "Waiting for engram approval");
        return "";
      }
      return step.words;
    }
    if (step.kind === "done") this.complete(c, r, step.words);
    if (step.kind !== "go") delete r.pacing;
    if (step.kind === "go") {
      if (this.paces(r, step.x, step.z)) return "No progress, only back and forth";
      if (!ee.safeTrip(c, step.x, step.z)) return this.unsafe(c, r);
      r.phase = "walk";
      const { stores } = this.ctx.jobs;
      stores.walking(c, step.x, step.z);
      r.missed = step.missed;
      const why = led.go(c, step.x, step.y, step.z, { reach: step.reach, run: true, fly: step.fly !== false, ...(step.pad === false && { pad: false }) });
      if (why) stores.walkFailed(c);
      return why && this.elsewhere(c, r, why) ? "" : why;
    }
    if (step.kind === "train") {
      const { jobs } = this.ctx, me = records.byPid.get(c.pid)!;
      if (a.menu && a.mode === "make" && !a.house && !r.st.site && step.level > 4 && r.st.engram !== "never"
        && !jobs.stores.list(c, a).length) {
        this.build(c, r.st, a, { tier: "wood", starter: true, x: a.x, z: a.z, boxes: [] });
        return "";
      }
      if (r.training?.xp !== me.xp) r.training = { xp: me.xp, batches: 0 };
      if (++r.training.batches > 4) return "Harvesting isn't earning experience on this server";
      const stone = jobs.kind("stone")!;
      if (!a.tools?.length && jobs.best(me, stone) < 0 && !jobs.depleted(c, stone, a.x, a.z) &&
        this.tool(c, r.st, a, stone)) return "";
      const { reg } = this.ctx.world;
      const stocked = !!r.st.home;
      const fiber = this.bag(c, reg.index.get("core:fiber")!);
      const wanted = step.ingredient, source = wanted && jobs.supply(wanted.material);
      if (wanted && source && !jobs.depleted(c, source, a.x, a.z))
        return this.gather(c, r, a, wanted.material, Math.min(wanted.amount, 60), true, []);
      const choices = stocked && fiber < 60 ? ["fiber", "wood", "stone"] : ["wood", "fiber", "stone"];
      for (const name of choices) {
        if (jobs.depleted(c, jobs.kind(name)!, a.x, a.z)) continue;
        return this.gather(c, r, a, name, stocked ? 36 : 6, true, []);
      }
      return "I need harvestable resources nearby to earn level " + step.level;
    }
    if (step.kind === "supply") {
      const name = this.ctx.world.reg.ids[step.item]?.replace(/^core:/, "");
      if (a.auto && ee.care?.supply?.(c, step.item)) return "";
      if (name && this.ctx.jobs.supply(name)) return this.gather(c, r, a, name, step.amount, true, step.keep);
      // A building that waits for what only prey or a wreck gives is left as it stands, and taken up when that is home.
      if (a.auto === "project" && a.task?.anchor && this.production.industry.plan(c, a.task.anchor, true).halted) {
        this.pilot.handedOver(a);
        this.complete(c, r, step.words);
        return "";
      }
      this.pilot.shortage(r.st, a, step.item, step.amount);
      return step.words;
    }
    if (step.kind === "gather") return this.gather(c, r, a, step.material, step.amount, true, step.keep);
    if (step.kind === "wait") {
      if (step.taken && a.menu && a.amount && a.done && a.mode === "gather") {
        const kind = this.ctx.jobs.kind(a.material!);
        if (kind && this.ctx.jobs.material(kind.id) === step.taken.item) a.done = Math.max(0, a.done - step.taken.count);
      }
      if (step.taken) this.progress(c, r);
      if (step.wake && step.wake > r.wake) {
        // A station works without him. He sets the job aside, does other work, and comes back when it is due.
        // His own hands are no station. Tried for a building's walls, at which he stands for a quarter of the day: he
        // stood for a twentieth, and put up half as many, as the building then waited for every long trip he went on.
        const station = (a.house ?? a.task)?.pending;
        if (r.st.active && a.auto && station && station.pid !== c.pid &&
            (a.auto === "meals" ? station.fired && !r.st.cooking : step.wake - this.ctx.world.tick >= this.tune.LeaveCraftSeconds * TICK_RATE)) {
          for (const task of [a.task, a.house]) if (task) this.production.interrupt(c, task);
          const aside = r.st.queue.shift()!;
          if (a.auto === "meals") r.st.cooking = aside;
          else (r.st.aside ??= []).push(aside);
          this.activity.end(c, "", "cooking");
          this.run(c, r.st, "ready");
          records.dirty.add(c.pid);
          ee.touch(c);
          return "";
        }
        if (step.craft && (step.craft.ingredient || step.craft.approach || step.craft.nearby)) {
          // Carry weight settles one tick after crafting spends the ingredients.
          r.hand = { craft: step.craft, words: step.words, wake: step.wake };
          r.wake = this.ctx.world.tick + 1;
        } else if (step.craft || a.house?.pending || a.task?.pending) this.countdown(c, r, step.words, step.wake);
        else r.last = r.wake = step.wake;
      }
      records.dirty.add(c.pid);
    }
    return "";
  }

  private seekWood(c: Client, r: Run, a: Assignment): string | undefined {
    const { world, led, ee } = this.ctx;
    const x = world.ents.x[c.ent]!, z = world.ents.z[c.ent]!;
    // His search for trees is kept by the job: an escape on the way does not send him another way after it.
    let s = this.groves.get(a);
    if (s?.destination && Math.hypot(x - s.destination.x, z - s.destination.z) <= 80) {
      a.x = x;
      a.z = z;
      const site = r.st.site;
      if (site) Object.assign(site, { x, z });
      for (const t of [a.house, a.task, ...(a.tools ?? [])]) if (t) t.anchor = { x, z };
      this.groves.delete(a);
      this.progress(c, r);
      return;
    }
    if (!s) this.groves.set(a, s = { grove: starterGrove(world, x, z) });
    // A walk that was cut short goes on to the same trees. One that ended short of them looks on.
    const cut = s.destination && !s.ended ? s.destination : undefined;
    delete s.ended;
    const scan = cut ? { done: false, value: cut } : s.grove.next();
    if (scan.done) return "No woodland in walking range";
    r.wake = world.tick + 1;
    const target = scan.value;
    if (!target || !ee.safeTrip(c, target.x, target.z, false)) {
      // Trees with a threat on the way to them: he looks on for others.
      if (cut) s.ended = true;
      return "";
    }
    const why = led.go(c, target.x, NaN, target.z, { reach: 65, run: true, fly: permission(r.st, "suit") });
    if (!why) {
      s.destination = target;
      r.phase = "walk";
      ee.doing(c, "Seeking trees for the first camp");
    } else if (cut) s.ended = true;
    return "";
  }

  private gather(c: Client, r: Run, a: Assignment, material: string, amount: number | undefined, bag: boolean, keep?: Supplies, node?: number): string {
    if (!permission(r.st, "gather")) return "Gathering is disabled";
    r.keep = keep;
    const { jobs } = this.ctx, kind = jobs.supply(material);
    if (!kind) return "Unknown material";
    if (a.auto && bag && kind.gathers === "wood" && node === undefined && !r.st.home && !r.st.anchored &&
        !r.st.site?.fr && !r.st.boxes.length && (this.groves.has(a) || jobs.depleted(c, kind, a.x, a.z))) {
      const seeking = this.seekWood(c, r, a);
      if (seeking !== undefined) return seeking;
    }
    const stock = a.mode === "stock" || a.mode === "keep";
    if (!bag && a.menu && !r.st.carrier && !a.cargo?.length && !a.relay?.stacks.length) {
      const boxes = jobs.stores.list(c, a), item = jobs.material(kind.id);
      if (boxes.length && !boxes.some(box => item ? this.ctx.items.inv(box).room(item, 0, this.ctx.items.table) :
        this.ctx.items.inv(box).item.includes(0)) && this.expand(c, r.st, a)) return "";
    }
    r.phase = "job";
    const resume = a.started;
    if (!resume && a.auto === "away" && a.mode === "pack" && a.item) {
      const item = this.ctx.world.reg.index.get(a.item);
      if (item) this.production.projects.depart(c, { x: a.x, z: a.z, resource: a.item }, this.bag(c, item));
    }
    a.started = true;
    if (!bag && a.stored !== undefined) {
      r.st.trips = a.trips ?? 0;
      r.st.stored = a.stored;
      delete a.stored;
      delete a.trips;
    }
    const pack = a.mode === "pack" && !a.tools?.length;
    const cargo = new Map(bag ? undefined : a.cargo);
    if (!bag) delete a.cargo;
    const options: GatherOptions = {
      hands: bag && (!!a.auto && pack || !!a.tools?.length || a.item === "core:pick" || a.item === "core:hatchet" || keep?.length === 0),
      repaired: r.repaired,
      bulk: !!a.auto && stock && !bag,
      light: a.auto === "away" && pack,
      starter: !!a.auto && a.mode === "settle" && bag && !!r.st.site?.starter && !r.st.home && permission(r.st, "suit"),
      amount, bag, resume, node, clear: !bag && a.mode === "clear", cargo, homeOnly: stock,
      onGain: (units) => {
        if (!options.bag || pack) a.done = Math.min(a.amount ?? Infinity, (a.done ?? 0) + units);
        // The box reports all moved stacks together when the trip closes.
        if (options.bag) this.progress(c, r);
        else {
          r.attempts = 0;
          r.last = this.ctx.world.tick;
        }
      },
      onDone: (reason, pending?: Map<number, number>) => {
        if (this.running.get(c) !== r) return;
        r.phase = "ready";
        r.wake = this.ctx.world.tick + 1;
        if ((!options.bag || options.sweep) && pending) a.cargo = [...pending];
        if (reason === kind.none && options.clear) this.complete(c, r, "Finished clearing " + material);
        else if (reason) this.fail(c, r, reason);
        else if (pack || options.bulk || (!bag && !stock)) this.complete(c, r, describe(a) + " complete");
      },
    };
    this.supervise(c, r, a, kind, options);
    r.repaired = false;
    let site = { x: a.x, z: a.z };
    if (a.auto && bag && kind.tool && node === undefined && jobs.depleted(c, kind, a.x, a.z)) {
      // None is left by the house: he knows where the next is. A few looks read all the land there is to look at.
      let at;
      for (let i = 0; at === undefined && i < 4; i++) at = jobs.patch(kind, a, this.tune.PatchMetres);
      if (at) site = at;
    }
    const why = jobs.begin(c, kind, site.x, site.z, options);
    if (!why) return "";
    if (!bag) a.cargo = [...cargo];
    r.phase = "ready";
    if (why === BAG_FULL && keep) {
      r.packed = true;
      return "";
    }
    if (why.includes("no tool")) {
      if (this.tool(c, r.st, a, kind)) return "";
      if (keep && !options.hands) {
        options.hands = true;
        r.phase = "job";
        const err = jobs.begin(c, kind, site.x, site.z, options);
        if (err) r.phase = "ready";
        return err;
      }
    }
    if (why.includes("no home box")) {
      if (a.menu && !bag && r.st.engram !== "never") {
        this.build(c, r.st, a, this.storageSite(r.st, a));
        return "";
      }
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

const STORAGE_FULL = "Storage is full. I need supplies for another box";

function ledMayRetry(why: string): boolean {
  return why === LED_ROOTED || why === "you are unconscious" || why === "you are knocked down" || why === "you have no living body";
}
