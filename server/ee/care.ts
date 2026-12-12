// Sir. EE checks food and water once a second and reacts to a hit as soon as it lands.

import type { ItemDef } from "../../shared/content/defs.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { fitBytes } from "../../shared/net/codec.ts";
import { EE_WHY_BYTES, RESULT_OK } from "../../shared/net/protocol.ts";
import { MODE_SWIM } from "../../shared/sim/character.ts";
import { FLAG_BLUEPRINT, HOTBAR_SLOTS } from "../../shared/sim/items.ts";
import { V_FOOD, V_WATER } from "../../shared/sim/vitals.ts";
import type { Behavior } from "../behavior.ts";
import type { Place } from "../beds.ts";
import type { Client } from "../game.ts";
import type { Items } from "../items.ts";
import { LED_TOOK, type Led } from "../led.ts";
import type { EntityRecord, Records } from "../records.ts";
import type { Signal } from "../signal.ts";
import type { ServerWorld } from "../world.ts";
import { ALARM_TICKS, EE, EE_SENT, EE_TOLD, type Ee, type EeCare, type EeState } from "./ee.ts";
import type { JobEnd, Jobs, JobsContext } from "./jobs.ts";
import { SAY_BLOCKED, SAY_HURT, SAY_JOB_YOURS, SAY_NO_FOOD, SAY_SPENT, SAY_WELCOME, SAY_WELCOME_OVER, inHisWords, tally } from "./lines.ts";
import { ago } from "./orders.ts";
import type { ProductionTask } from "./production.ts";
import { Watch, barrier, berries, covered, hidingPlace, safeFood, shore, type Source, type Spot } from "./senses.ts";

export { safeFood } from "./senses.ts";

/** Fractions of full food or water that trigger feeding, end it, or call for home. */
export const HUNGRY = 0.5, FED = 0.6, SPENT = 0.1;
const ENOUGH = 0.3;
const RETRY_TICKS = 20 * TICK_RATE;
export const CLEAR_TICKS = 30 * TICK_RATE;
const REPLAN_TICKS = 60 * TICK_RATE;
const SEARCH_TICKS = 120 * TICK_RATE;
/** Ticks between two meals, or two drinks. */
export const MEAL_TICKS = 3 * TICK_RATE;
/** After a hit he needs room to escape. He ignores beds beyond a short run. */
export const REFUGE_NEAR = 15, BED_FAR = 300, AWAY = 60;
/** A minute without input counts as away. */
export const AWAY_TICKS = 60 * TICK_RATE;
/** The camera returns to the player on its own after a lead ends. */
const GRACE_TICKS = 2 * TICK_RATE;
const LOOK_TICKS = TICK_RATE;
/** Metres from the map's edge he runs to at the nearest. */
const EDGE = 4;
const TAU = Math.PI * 2;

interface Refuge extends Spot {
  y: number;
  home: boolean;
  via?: Spot;
  entry?: Spot & { y: number };
}

interface Need {
  vital: number;
  on: boolean;
  at: number;
  searchAt: number;
  refused?: Map<number, number>;
  told: boolean;
}

interface Escape {
  kind: "escape";
  from: Spot;
  to: Refuge;
  sent: number;
  clear: number;
  failures: number;
  guarding: boolean;
  chased?: number;
  descending?: boolean;
  stockAt?: number;
}

interface Search {
  kind: "search";
  need: Need;
  started: number;
  origin: Spot;
  tried: Source[];
  source: Source;
  arrived: boolean;
  attempts: number;
  meal?: ProductionTask;
}

/** A survivor he leads. */
interface Ward {
  readonly c: Client;
  readonly rec: EntityRecord;
  readonly st: EeState;
  /** The tick of his next look at it. */
  wake: number;
  readonly food: Need;
  readonly water: Need;
  task: Escape | Search | null;
  readonly watch: Watch;
  job: boolean;
  /** Its player has been away AWAY_TICKS. */
  away: boolean;
  /** He has said a door stands open. */
  door: boolean;
}

export interface CareContext extends Pick<JobsContext, "harvest" | "close"> {
  readonly mind: Behavior;
  visible(c: Client, e: number): boolean;
  pvp(): boolean;
  suspend(c: Client): void;
  resume(c: Client): boolean;
  distress(c: Client, why: string): void;
  readonly world: ServerWorld;
  readonly records: Records;
  readonly items: Items;
  readonly led: Led;
  readonly ee: Ee;
  readonly jobs: Jobs;
  /** A blow harmed a body (Combat.onHarm): who dealt it, and where it came from on the flat. */
  readonly harm: Signal<[victim: EntityRecord, points: number, by?: EntityRecord | null, x?: number, z?: number]>;
  /** Food and water use the same permissions as CMD_USE. */
  use(c: Client, slot: number, expect: number): number;
  /** Drinking from a lake works only in the water. */
  drink(c: Client): boolean;
  /** The beds `rec` may rise at (Beds.places). */
  beds(rec: EntityRecord): readonly Place[];
}

export class Care implements EeCare {
  private readonly ctx: CareContext;
  private readonly list: Ward[] = [];
  private readonly byClient = new Map<Client, Ward>();
  private readonly byPid = new Map<number, Ward>();
  private readonly called = new WeakMap<Client, number>();
  private readonly watches = new WeakMap<Client, Watch>();
  private readonly drinks = new WeakMap<Client, Spot>();
  /** A player who was away may miss the reason the job stopped. */
  private readonly waiting: { c: Client; st: EeState; since: number; job: boolean }[] = [];

  constructor(ctx: CareContext) {
    this.ctx = ctx;
    ctx.harm.on((victim, points, _by, x, z) => {
      const w = points > 0 && this.byPid.size > 0 ? this.byPid.get(victim.pid) : undefined;
      if (w && !w.c.closed && w.c.ent >= 0) this.flee(w, x !== undefined && z !== undefined ? { x, z } : this.at(w), true);
    });
  }

  /** Survivors he looks after now. */
  get count(): number {
    return this.list.length;
  }

  busy(c: Client): boolean {
    return !!this.byClient.get(c)?.task;
  }

  unsafe(c: Client, x: number, z: number): boolean {
    const { ents, tick } = this.ctx.world;
    return c.ent < 0 || !!this.watches.get(c)?.unsafe(ents.x[c.ent]!, ents.z[c.ent]!, x, z, tick);
  }

  /** A job found no safe alternative. Keep the lead and recheck after the threat moves. */
  guard(c: Client): void {
    const w = this.byClient.get(c);
    if (!w || w.task?.kind === "escape" || c.ent < 0) return;
    const { world, ee } = this.ctx, tick = world.tick;
    const here = this.at(w), from = w.watch.last ?? here;
    if (w.task) this.close(w);
    else this.suspend(w);
    const refuge = this.homeward(w, from);
    const near = refuge && Math.hypot(here.x - refuge.x, here.z - refuge.z) <= 2;
    const to = refuge && (near || !this.unsafe(c, refuge.x, refuge.z)) ? refuge : { ...here, y: NaN, home: false };
    const t: Escape = { kind: "escape", from, to, sent: tick, clear: -1, failures: 0, guarding: true };
    w.task = t;
    ee.doing(c, "Keeping watch for danger");
    if (Math.hypot(here.x - to.x, here.z - to.z) > 2) this.run(w, t);
    else t.clear = tick;
  }

  began(c: Client): void {
    const rec = this.ctx.records.byPid.get(c.pid);
    if (!rec) return;
    let w = this.byClient.get(c);
    if (!w) {
      const need = (vital: number): Need => ({ vital, on: false, at: -MEAL_TICKS, searchAt: 0, told: false });
      const watch = this.watches.get(c) ?? new Watch();
      this.watches.set(c, watch);
      w = { c, rec, st: rec.own(EE), wake: this.ctx.world.tick + 1, food: need(V_FOOD), water: need(V_WATER), task: null, watch, job: false, away: false, door: false };
      this.list.push(w);
      this.byClient.set(c, w);
      this.byPid.set(rec.pid, w);
    }
    // A new order overrides the retreat.
    this.close(w);
    w.task = null;
    w.job = false;
    const i = this.waiting.findIndex((t) => t.c === c);
    if (i >= 0) this.waiting.splice(i, 1);
  }

  step(tick: number): void {
    const list = this.list;
    for (let i = list.length - 1; i >= 0; i--) if (tick >= list[i]!.wake) this.look(list[i]!, tick);
    if (this.waiting.length > 0 && tick % LOOK_TICKS === 0) this.returned(tick);
  }

  tripped(c: Client, arrived: boolean, why: string): boolean {
    const w = this.byClient.get(c), t = w?.task;
    if (!w || !t) return false;
    const tick = this.ctx.world.tick;
    if (t.kind === "escape") {
      if (t.descending) {
        this.resume(w);
      } else if (arrived && t.to.via) {
        delete t.to.via;
        this.dash(w, t);
      } else if (arrived && t.chased !== undefined && tick - t.chased < TICK_RATE &&
          !covered(this.ctx.world, t.from, this.at(w), this.ctx.world.ents.y[c.ent]!, -1)) {
        this.run(w, t);
      } else if (arrived) {
        t.clear = tick;
        this.shelter(w, t, tick);
      } else if (++t.failures <= 2) {
        this.run(w, t);
      } else {
        this.ctx.led.halt(c);
        t.clear = t.sent = tick;
        t.guarding = true;
        this.help(c, why);
        this.ctx.ee.doing(c, "Escape blocked, keeping watch");
      }
    } else if (arrived) {
      t.arrived = true;
      this.gather(w, t);
    } else this.next(w, t);
    return true;
  }

  over(c: Client, why: string): JobEnd | null {
    const w = this.byClient.get(c);
    if (!w) return null;
    this.list.splice(this.list.indexOf(w), 1);
    this.byClient.delete(c);
    this.byPid.delete(w.rec.pid);
    this.close(w);
    const own = why === LED_TOOK || why === EE_TOLD || why === EE_SENT;
    const job = !!(w.st.job || w.job);
    if (!own && !c.closed && w.away && (job || w.task)) this.waiting.push({ c, st: w.st, since: this.ctx.world.tick, job });
    if (!w.task || (own && !w.job)) return null;
    if (!own && w.job) {
      w.st.jobAt = this.ctx.world.tick;
      w.st.jobWhy = fitBytes(why, EE_WHY_BYTES);
    }
    return { occasion: own ? SAY_JOB_YOURS : SAY_BLOCKED, word: inHisWords(why), tail: w.job ? tally(w.st.trips, w.st.stored) : "" };
  }

  doorLeft(c: Client): boolean {
    const w = this.byClient.get(c);
    if (!w || w.door) return false;
    return (w.door = true);
  }

  /** Check the alarm, greet a returning player and tend to the survivor. */
  private look(w: Ward, tick: number): void {
    const { led, ee } = this.ctx, c = w.c, st = w.st;
    w.wake = tick + LOOK_TICKS;
    if (st.alarmAt >= 0) {
      if (tick - st.alarmAt < ALARM_TICKS) w.wake = st.alarmAt + ALARM_TICKS;
      else ee.calm(c);
    }
    const quiet = tick - Math.max(led.hand(c), c.activeAt) >= AWAY_TICKS;
    // Back after a minute away: greeted once, with what the job has done.
    if (w.away && !quiet && st.job) ee.speak(c, SAY_WELCOME, "", tally(st.trips, st.stored));
    w.away = quiet;
    if (c.ent < 0 || c.closed || c.led === null) return;
    const threat = w.watch.scan(this.ctx, c);
    if (threat) this.flee(w, threat, false);
    if (w.watch.last) w.wake = Math.min(w.wake, tick + Math.ceil(LOOK_TICKS / 2));
    if (!led.has(c)) return;
    const food = this.feed(w, tick, w.food), water = this.feed(w, tick, w.water);
    const t = w.task;
    let missing = food ? null : w.food;
    if (!water && (!missing || this.share(w, w.water) < this.share(w, missing))) missing = w.water;
    if (t?.kind === "escape") {
      if (!threat && t.clear >= 0) {
        if (missing && t.to.home && tick >= (t.stockAt ?? 0)) this.restock(w, t, missing);
        this.shelter(w, t, tick);
      }
      return;
    }
    if (t) {
      const recovered = this.share(w, t.need);
      if (recovered >= FED || ((t.source.kind === "plant" || t.meal) && t.need.at >= t.started && recovered >= ENOUGH)) return this.resume(w);
      if (tick - t.started > SEARCH_TICKS) return this.empty(w, t.need);
      if (missing && t.need !== missing && this.share(w, missing) <= SPENT && recovered > SPENT) {
        this.close(w);
        return this.search(w, missing);
      }
      if (t.arrived && !(t.need === w.food ? food : water)) this.gather(w, t);
      return;
    }
    if (!missing) return;
    const other = missing === w.food ? w.water : w.food;
    if (this.due(w, missing, tick)) this.search(w, missing);
    else if (!food && !water && this.due(w, other, tick)) this.search(w, other);
    else this.warn(w, missing);
  }

  private due(w: Ward, need: Need, tick: number): boolean {
    const low = this.share(w, need);
    return low <= SPENT || (low < (need === w.food ? HUNGRY : FED) && tick >= need.searchAt);
  }

  private at(w: Ward): Spot {
    const { ents } = this.ctx.world, e = w.c.ent;
    return { x: ents.x[e]!, z: ents.z[e]! };
  }

  private share(w: Ward, need: Need): number {
    const v = w.rec.vitals, max = v?.max[need.vital] ?? 0;
    return v && max > 0 ? v.at(need.vital, this.ctx.world.tick) / max : 1;
  }

  private warn(w: Ward, need: Need): void {
    if (need.told) return;
    need.told = true;
    this.ctx.ee.speak(w.c, SAY_NO_FOOD, need === w.food ? "eat" : "drink");
  }

  /** False only if a meal is due and nothing carried helped. */
  private feed(w: Ward, tick: number, need: Need): boolean {
    const share = this.share(w, need), food = need === w.food;
    if (share < (food ? HUNGRY : FED)) need.on = true;
    else if (share >= FED) need.on = need.told = false;
    if (!need.on || tick - need.at < MEAL_TICKS) return true;
    if (!food && this.ctx.drink(w.c)) {
      if (this.ctx.world.ents.mode[w.c.ent] !== MODE_SWIM) {
        this.drinks.set(w.c, this.at(w));
      }
      this.fill(w);
    } else {
      let s = this.portion(w.rec, need, w.c);
      if (s < 0 && !w.task && w.c.open) {
        const box = this.ctx.jobs.stores.box(w.c, w.c.open);
        if (box && this.serve(w, box, need)) s = this.portion(w.rec, need, w.c);
      }
      if (s < 0) return false;
    }
    if (this.share(w, need) <= share) return false;
    need.at = tick;
    return true;
  }

  /** Check the bag before the hotbar. When eating, a veto rules out only that item. */
  private portion(rec: EntityRecord, need: Need, eat?: Client): number {
    const inv = this.ctx.items.inv(rec), defs = this.ctx.world.reg.defs;
    const slots = inv.bag + (inv.hotbar >= 0 ? HOTBAR_SLOTS : 0);
    for (let k = 0; k < slots; k++) {
      const s = k < inv.bag ? k : inv.hotbar + k - inv.bag, item = inv.item[s]!;
      if (item === 0 || (inv.flags[s]! & FLAG_BLUEPRINT) !== 0) continue;
      const def = defs[item] as ItemDef;
      if (need.vital === V_FOOD ? !safeFood(def) : !inv.dur[s] || !def.use?.holds) continue;
      if ((need.refused?.get(item) ?? 0) > this.ctx.world.tick) continue;
      if (!eat || this.ctx.use(eat, s, item) === RESULT_OK) return s;
      (need.refused ??= new Map()).set(item, this.ctx.world.tick + RETRY_TICKS);
    }
    return -1;
  }

  private serve(w: Ward, box: EntityRecord, need: Need): boolean {
    const slot = this.portion(box, need);
    return slot >= 0 && this.ctx.jobs.stores.move(w.c, box, slot, box.inv!.item[slot]!, 1, true) === RESULT_OK;
  }

  private fill(w: Ward): void {
    const { items, world } = this.ctx;
    if (world.ents.mode[w.c.ent] === MODE_SWIM) return;
    const inv = items.inv(w.rec), slots = inv.bag + (inv.hotbar >= 0 ? HOTBAR_SLOTS : 0);
    for (let k = 0; k < slots; k++) {
      const s = k < inv.bag ? k : inv.hotbar + k - inv.bag, item = inv.item[s]!;
      if (!item || (inv.flags[s]! & FLAG_BLUEPRINT)) continue;
      const holds = (world.reg.defs[item] as ItemDef).use?.holds;
      if (holds && inv.dur[s]! < holds.water && this.ctx.use(w.c, s, item) === RESULT_OK) return;
    }
  }

  private close(w: Ward): void {
    const t = w.task;
    if (t?.kind !== "search") return;
    if (t.meal) {
      // A cancelled meal has no queued craft to come back and put out its fire.
      if (t.meal.pending?.lit) t.meal.fire = t.meal.pending.pid;
      this.ctx.ee.work?.production.interrupt(w.c, t.meal);
      delete t.meal;
    }
    if (t.source.kind === "box" && w.c.open === t.source.key) this.ctx.close(w.c);
  }

  private restock(w: Ward, t: Escape, need: Need): void {
    const { world, jobs } = this.ctx, { stores } = jobs, c = w.c;
    t.stockAt = world.tick + RETRY_TICKS;
    for (const box of stores.list(c)) {
      if (!box.inv || !stores.reached(c, box) || this.portion(box, need) < 0 || stores.open(c, t, box)) continue;
      const served = this.serve(w, box, need);
      if (c.open === box.pid) this.ctx.close(c);
      if (served) {
        t.stockAt = world.tick + MEAL_TICKS;
        return;
      }
    }
  }

  private source(w: Ward, need: Need, origin: Spot, tried: Source[]): Source | null {
    if (tried.length >= 5) return null;
    const unsafe = (x: number, z: number): boolean => this.unsafe(w.c, x, z);
    if (need === w.water) {
      const water = shore(this.ctx.world, w.c.ent, origin, tried, unsafe, this.drinks.get(w.c));
      if (water) return water;
    }
    for (const box of this.ctx.jobs.stores.list(w.c, origin)) {
      if (!box.inv || this.portion(box, need) < 0 || Math.hypot(box.x - origin.x, box.z - origin.z) > 45 ||
          tried.some(t => t.kind === "box" && t.key === box.pid) || unsafe(box.x, box.z)) continue;
      return { kind: "box", x: box.x, y: box.y - this.ctx.world.reg.halfY[box.kind]!, z: box.z, key: box.pid };
    }
    if (this.share(w, need) <= SPENT && !tried.some(t => t.kind === "box") && (w.st.home || w.st.anchored)) {
      const { homeX: x, homeZ: z } = w.st;
      if (Math.hypot(x - origin.x, z - origin.z) <= 45 && !unsafe(x, z)) {
        return { kind: "box", x, y: NaN, z, key: 0 };
      }
    }
    if (need !== w.food) return null;
    if (!tried.some(t => t.kind === "cook") && this.ctx.ee.work) {
      const { reg } = this.ctx.world, inv = this.ctx.items.inv(w.rec);
      for (let s = 0; s < inv.cap; s++) {
        if (!inv.item[s] || (inv.flags[s]! & FLAG_BLUEPRINT)) continue;
        const key = reg.cooksInto[inv.item[s]!]!, def = reg.defs[key];
        if (key && def?.type === "item" && safeFood(def) && this.ctx.ee.work.production.stationFor(w.c, origin, key)) {
          return { ...origin, y: NaN, key, kind: "cook" };
        }
      }
    }
    return berries(this.ctx, w.c.ent, origin, tried, unsafe);
  }

  private search(w: Ward, need: Need): void {
    const origin = this.at(w), source = this.source(w, need, origin, []);
    if (!source) return this.empty(w, need);
    if (!w.task) this.suspend(w);
    const t: Search = { kind: "search", origin, need, started: this.ctx.world.tick, tried: [], source, arrived: false, attempts: 0 };
    w.task = t;
    if (this.share(w, need) <= SPENT) {
      const why = need === w.food ? "starving" : "parched";
      this.help(w.c, why);
      if (source.kind === "box") this.ctx.ee.speak(w.c, SAY_SPENT, why);
    }
    this.walk(w, t);
  }

  private help(c: Client, why: string): void {
    const tick = this.ctx.world.tick;
    if (tick < (this.called.get(c) ?? 0)) return;
    this.called.set(c, tick + CLEAR_TICKS);
    this.ctx.distress(c, why);
  }

  private walk(w: Ward, t: Search): void {
    const { led, ee } = this.ctx, s = t.source;
    t.arrived = false;
    t.attempts = 0;
    t.tried.push(s);
    if (s.kind === "cook") {
      t.meal = { mode: "make", item: s.key, amount: 1, plan: 0, anchor: t.origin, home: w.st.home };
      t.arrived = true;
      return this.cook(w, t, t.meal);
    }
    const words = s.kind === "box" ? `Checking home for ${t.need === w.food ? "food" : "water"}` :
      s.kind === "plant" ? "Looking for berries" : "Heading to shallow water";
    if (this.share(w, t.need) <= SPENT) ee.alarm(w.c, words);
    else ee.doing(w.c, words);
    const y = s.kind === "box" ? s.y : NaN;
    // A walk ends a metre short. Aim beyond the wet spot so the survivor steps into water.
    const from = this.at(w), dx = s.x - from.x, dz = s.z - from.z;
    const step = s.kind === "shore" ? 1 / Math.max(1, Math.hypot(dx, dz)) : 0;
    const why = led.go(w.c, s.x + dx * step, y, s.z + dz * step, { run: true, reach: s.kind === "box" && s.key ? this.ctx.jobs.stores.reach(w.c) : 1 });
    if (why) this.next(w, t);
  }

  private next(w: Ward, t: Search): void {
    this.close(w);
    if (t.need.at >= t.started && this.share(w, t.need) >= ENOUGH) return this.resume(w);
    const source = this.source(w, t.need, t.origin, t.tried);
    if (!source) return this.empty(w, t.need);
    t.source = source;
    this.walk(w, t);
  }

  private empty(w: Ward, need: Need): void {
    if (this.share(w, need) <= SPENT) {
      const why = need === w.food ? "no safe food nearby" : "no drinking water nearby";
      this.help(w.c, why);
      if (w.watch.last) return this.guard(w.c);
      return this.stop(w, why);
    }
    need.searchAt = this.ctx.world.tick + RETRY_TICKS;
    this.warn(w, need);
    if (w.task) this.resume(w);
  }

  private cook(w: Ward, t: Search, meal: ProductionTask): void {
    const { ee, led } = this.ctx, step = ee.work!.production.next(w.c, meal);
    if (step.kind === "blocked" || step.kind === "gather" || step.kind === "train") return this.next(w, t);
    if (step.kind === "done") {
      if (!this.feed(w, this.ctx.world.tick, w.food)) return this.next(w, t);
      return this.resume(w);
    }
    ee.doing(w.c, step.words);
    if (step.kind === "wait") return;
    if (this.unsafe(w.c, step.x, step.z) || ++t.attempts > 4) return this.next(w, t);
    t.arrived = false;
    const why = led.go(w.c, step.x, step.y, step.z, { run: true, reach: step.reach });
    if (why) this.next(w, t);
  }

  /** Face the target for a tick first. The normal use ray and inventory checks still decide the outcome. */
  private gather(w: Ward, t: Search): void {
    const { ee, led, harvest } = this.ctx, c = w.c, s = t.source;
    if (t.meal) return this.cook(w, t, t.meal);
    if (s.kind === "shore") {
      if (t.attempts++ > 0) return this.next(w, t);
      return ee.doing(c, "Drinking and filling water");
    }
    if (this.portion(w.rec, t.need) >= 0) {
      if (t.attempts > 0) this.stop(w, "he could not use the supplies you carry");
      else t.attempts++;
      return;
    }
    if (s.kind === "plant") {
      if (!harvest || t.attempts > 5 || !harvest.field.standing(s.key >> 8, s.key & 255)) return this.next(w, t);
      if (t.attempts++ === 0) {
        ee.doing(c, "Picking berries");
        return led.face(c, s.x, s.y, s.z);
      }
      if (!this.ctx.jobs.pickPlant(c, s.key)) return this.next(w, t);
      return;
    }
    const stores = this.ctx.jobs.stores, box = stores.box(c, s.key);
    if (!box) return this.next(w, t);
    const action = stores.open(c, t, box);
    if (action?.kind === "blocked") return this.next(w, t);
    if (action) {
      if (++t.attempts > 4 || this.unsafe(w.c, action.x, action.z)) return this.next(w, t);
      t.arrived = false;
      if (led.go(c, action.x, action.y, action.z, { run: true, reach: action.reach })) this.next(w, t);
      return;
    }
    if (!this.serve(w, box, t.need)) return this.next(w, t);
    ee.doing(c, t.need === w.food ? "Eating at home" : "Drinking at home");
  }

  private suspend(w: Ward): void {
    w.job = !!w.st.job;
    this.ctx.suspend(w.c);
  }

  private resume(w: Ward): void {
    if (w.task?.kind === "search") w.task.need.searchAt = this.ctx.world.tick + RETRY_TICKS;
    this.close(w);
    w.task = null;
    if (!this.ctx.resume(w.c)) this.stop(w, "he brought you to safety");
  }

  private stop(w: Ward, why: string): void {
    this.ctx.led.release(w.c, why);
  }

  /** One alarm per incident. A pursuer can change the route or restart the whole wait. */
  private flee(w: Ward, from: Spot, hit: boolean): void {
    const { ee, world } = this.ctx, c = w.c, tick = world.tick;
    if (hit) w.watch.hit(from, tick);
    if (w.task?.kind === "escape") {
      const t = w.task;
      if (!hit) t.chased = tick;
      if (t.failures > 2 && tick - t.sent < 2 * TICK_RATE) return;
      t.from = from;
      const { x, z } = this.at(w), next = t.to.via ?? t.to;
      if (t.descending || t.clear >= 0 || (tick - t.sent >= 2 * TICK_RATE &&
          (!this.away(w, from, next) || w.watch.unsafe(x, z, next.x, next.z, tick, true)))) {
        t.failures = 0;
        this.run(w, t);
      }
      return;
    }
    if (w.task) this.close(w);
    else this.suspend(w);
    const t: Escape = {
      kind: "escape", from, to: this.refuge(w, from, 0), sent: tick,
      clear: -1, failures: 0, guarding: false,
    };
    if (!hit) t.chased = tick;
    w.task = t;
    this.help(c, hit ? "under attack" : "danger nearby");
    ee.alarm(c, hit ? `Taking you ${t.to.home ? "home" : "clear"}: you were attacked` : "Danger nearby, retreating");
    if (hit) ee.speak(c, SAY_HURT, t.to.home ? "home" : "clear of it");
    this.run(w, t);
  }

  private run(w: Ward, t: Escape): void {
    const { world, ee } = this.ctx;
    if (t.descending || t.clear >= 0 || t.sent !== world.tick || t.failures) {
      t.descending = false;
      t.to = this.refuge(w, t.from, t.failures);
      ee.doing(w.c, "Finding another escape route");
    }
    this.close(w);
    t.clear = -1;
    this.dash(w, t);
  }

  private dash(w: Ward, t: Escape): void {
    t.sent = this.ctx.world.tick;
    const next = t.to.via ?? t.to;
    const why = this.ctx.led.go(w.c, next.x, t.to.via ? NaN : t.to.y, next.z, { run: true, reach: 1, fly: !t.to.entry, urgent: true });
    if (why) this.tripped(w.c, false, why);
  }

  private shelter(w: Ward, t: Escape, tick: number): void {
    const left = CLEAR_TICKS - (tick - t.clear);
    if (left > 0) return this.ctx.ee.doing(w.c, `Sheltering for ${Math.ceil(left / TICK_RATE)}s`);
    if (t.guarding && w.watch.last && tick - t.clear < REPLAN_TICKS) {
      this.ctx.ee.doing(w.c, "Keeping watch for danger");
      return;
    }
    const entry = t.to.entry;
    if (entry) {
      if (this.unsafe(w.c, entry.x, entry.z)) return this.ctx.ee.doing(w.c, "Watching the stairs");
      t.descending = true;
      t.clear = -1;
      this.ctx.ee.doing(w.c, "Heading back downstairs");
      if (!this.ctx.led.go(w.c, entry.x, entry.y, entry.z, { fly: false, reach: 1 })) return;
    }
    this.resume(w);
  }

  /** Avoid routes back through the threat, even if home lies on that side. */
  private away(w: Ward, from: Spot, to: Spot): boolean {
    const { x, z } = this.at(w), dx = x - from.x, dz = z - from.z;
    return (to.x - x) * dx + (to.z - z) * dz >= -0.45 * Math.hypot(dx, dz) * Math.hypot(to.x - x, to.z - z);
  }

  private homeward(w: Ward, from: Spot): Refuge | null {
    const { world } = this.ctx, { x, z } = this.at(w);
    const safe = (p: Spot, y: number, ref: number): boolean => {
      if (!this.away(w, from, p)) return false;
      if (covered(world, from, p, y, ref)) return true;
      return Math.hypot(from.x - p.x, from.z - p.z) >= REFUGE_NEAR && !w.watch.unsafe(p.x, p.z, p.x, p.z, world.tick);
    };
    if (w.st.anchored) {
      const p = { x: w.st.homeX, z: w.st.homeZ }, y = world.hf.heightAt(p.x, p.z);
      if (Math.hypot(p.x - x, p.z - z) <= BED_FAR && safe(p, y, -1)) return { ...p, y, home: true };
    }
    for (const box of this.ctx.jobs.stores.list(w.c)) {
      if (Math.hypot(box.x - x, box.z - z) > BED_FAR) continue;
      const y = box.y - world.reg.halfY[box.kind]!;
      if (safe(box, y, box.at)) return { x: box.x, y, z: box.z, home: true };
    }
    let bed: Place | null = null, least = BED_FAR;
    for (const p of this.ctx.beds(w.rec)) {
      const d = Math.hypot(p.x - x, p.z - z);
      if (d <= least && safe(p, p.y, p.ref)) (bed = p), (least = d);
    }
    return bed ? { x: bed.x, y: bed.y, z: bed.z, home: true } : null;
  }

  private refuge(w: Ward, from: Spot, failures: number): Refuge {
    const { world } = this.ctx, { hf, ents } = world, { x, z } = this.at(w);
    const yaw = Math.hypot(x - from.x, z - from.z) < 0.1 ? ents.yaw[w.c.ent]! * TAU / 65536 : Math.atan2(x - from.x, z - from.z);
    const safe = (p: Spot) => !w.watch.unsafe(x, z, p.x, p.z, world.tick, true);
    if (!failures) {
      const home = this.homeward(w, from);
      const usable = home && Math.hypot(home.x - x, home.z - z) > 2 && safe(home);
      if (usable && covered(world, from, home, home.y, -1)) return home;
      for (const landing of this.ctx.led.stairs(w.c, 24)) {
        if (this.away(w, from, landing) && safe(landing.entry) && safe(landing)) return { ...landing, home: false };
      }
      if (usable) return home;
      const hidden = hidingPlace(world, w.watch, { x, z }, from, yaw);
      if (hidden) return { ...hidden, y: NaN, home: false };
    }
    const within = (v: number, most: number): number => Math.max(EDGE, Math.min(most - EDGE, v));
    const turns = [0, 1, -1, 2, -2];
    let best: Refuge | null = null, longest = -1;
    for (let i = failures; i < turns.length; i++) {
      const a = yaw + turns[i]! * TAU / 8;
      const tx = within(x + Math.sin(a) * AWAY, hf.sizeX), tz = within(z + Math.cos(a) * AWAY, hf.sizeZ);
      const out = { x: tx, y: NaN, z: tz, home: false }, ground = hf.heightAt(tx, tz);
      const dry = ground >= hf.waterTop(tx, ground, tz), clear = safe(out);
      const room = Math.min(Math.hypot(x - tx, z - tz), barrier(world, { x, z }, out));
      if (clear && dry && room >= REFUGE_NEAR) return out;
      // In a tight spot prefer a way without another hunter, then dry ground, then room to run.
      const score = room + (clear ? 2 * AWAY : 0) + (dry ? AWAY : 0);
      if (score > longest) {
        best = out;
        longest = score;
      }
    }
    return best!;
  }

  /** A stopped job gets one report when its player returns. */
  private returned(tick: number): void {
    const waiting = this.waiting;
    for (let i = waiting.length - 1; i >= 0; i--) {
      const t = waiting[i]!, c = t.c, st = t.st;
      if (c.closed || !c.active || !st.out) waiting.splice(i, 1);
      else if (c.activeAt > t.since + GRACE_TICKS) {
        waiting.splice(i, 1);
        const [why, at] = t.job ? [st.jobWhy, st.jobAt] : [st.why, st.endedAt];
        this.ctx.ee.speak(c, SAY_WELCOME_OVER, `${ago(tick - at)} ago: ${inHisWords(why)}`, t.job ? tally(st.trips, st.stored) : "");
      }
    }
  }
}
