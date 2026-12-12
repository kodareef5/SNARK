// Sir. EE checks food and water once a second and reacts to a hit as soon as it lands.

import type { ItemDef } from "../../shared/content/defs.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { fitBytes } from "../../shared/net/codec.ts";
import { BOX_OPEN, BOX_SELF, EE_WHY_BYTES, MOVE_AUTO, RESULT_OK } from "../../shared/net/protocol.ts";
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
import { berries, danger, safeFood, shore, type Source, type Spot } from "./senses.ts";

export { safeFood } from "./senses.ts";

/** Fractions of full food or water that trigger feeding, end it, or call for home. */
export const HUNGRY = 0.5, FED = 0.6, SPENT = 0.1;
const DETOUR = 0.3;
const RETRY_TICKS = 20 * TICK_RATE;
export const CLEAR_TICKS = 30 * TICK_RATE;
const UNSAFE_TICKS = 60 * TICK_RATE;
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
}

interface Need {
  vital: number;
  on: boolean;
  at: number;
  searchAt: number;
  told: boolean;
}

interface Escape {
  kind: "escape";
  from: Spot;
  to: Refuge;
  started: number;
  sent: number;
  clear: number;
  failures: number;
  unsafe: boolean;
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
  unsafeUntil: number;
  job: boolean;
  /** Its player has been away AWAY_TICKS. */
  away: boolean;
  /** He has said a door stands open. */
  door: boolean;
}

export interface CareContext extends Pick<JobsContext, "harvest" | "move" | "close"> {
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

  began(c: Client): void {
    const rec = this.ctx.records.byPid.get(c.pid);
    if (!rec) return;
    let w = this.byClient.get(c);
    if (!w) {
      const need = (vital: number): Need => ({ vital, on: false, at: -MEAL_TICKS, searchAt: 0, told: false });
      w = { c, rec, st: rec.own(EE), wake: this.ctx.world.tick + 1, food: need(V_FOOD), water: need(V_WATER), task: null, unsafeUntil: 0, job: false, away: false, door: false };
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
      if (arrived) {
        t.clear = tick;
        this.shelter(w, t, tick);
      } else if (++t.failures <= 2) {
        this.run(w, t);
      } else this.stop(w, `he could not get clear because ${why}`);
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
    const threat = danger(this.ctx, c);
    if (threat) this.flee(w, threat, false);
    if (!led.has(c)) return;
    const food = this.feed(w, tick, w.food), water = this.feed(w, tick, w.water);
    const t = w.task;
    if (t?.kind === "escape") {
      if (tick - t.started > SEARCH_TICKS) return this.stop(w, "he could not get clear of danger");
      if (!threat && t.clear >= 0) this.shelter(w, t, tick);
      return;
    }
    let missing = food ? null : w.food;
    if (!water && (!missing || this.share(w, w.water) < this.share(w, missing))) missing = w.water;
    if (t) {
      const recovered = this.share(w, t.need);
      if (recovered >= FED || (t.source.kind === "plant" && recovered >= DETOUR)) return this.resume(w);
      if (tick - t.started > SEARCH_TICKS) return this.stop(w, "he ran out of time looking for supplies");
      if (missing && t.need !== missing && this.share(w, missing) <= SPENT && recovered > SPENT) {
        this.close(w);
        return this.search(w, missing);
      }
      if (t.arrived && !(t.need === w.food ? food : water)) this.gather(w, t);
      return;
    }
    if (!missing) return;
    const low = this.share(w, missing);
    if (low < DETOUR && (tick >= missing.searchAt || low <= SPENT)) this.search(w, missing);
    else this.warn(w, missing);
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
      this.fill(w);
    } else {
      let s = this.portion(w.rec, food);
      if (s < 0 && !w.task && w.c.open && w.c.open === w.st.home) {
        const box = this.home(w);
        if (box && this.serve(w, box, food)) s = this.portion(w.rec, food);
      }
      if (s < 0 || this.ctx.use(w.c, s, this.ctx.items.inv(w.rec).item[s]!) !== RESULT_OK) return false;
    }
    if (this.share(w, need) <= share) return false;
    need.at = tick;
    return true;
  }

  /** Prefer the bag to the hotbar. A blueprint never counts as a serving. */
  private portion(rec: EntityRecord, food: boolean): number {
    const inv = this.ctx.items.inv(rec), defs = this.ctx.world.reg.defs;
    const slots = inv.bag + (inv.hotbar >= 0 ? HOTBAR_SLOTS : 0);
    for (let k = 0; k < slots; k++) {
      const s = k < inv.bag ? k : inv.hotbar + k - inv.bag, item = inv.item[s]!;
      if (item === 0 || (inv.flags[s]! & FLAG_BLUEPRINT) !== 0) continue;
      const def = defs[item] as ItemDef;
      if (food ? safeFood(def) : inv.dur[s]! > 0 && def.use?.holds) return s;
    }
    return -1;
  }

  private serve(w: Ward, box: EntityRecord, food: boolean): boolean {
    const { world, items } = this.ctx;
    if (w.c.open !== box.pid || !world.trust.sameTribe(box.team, w.rec.team)) return false;
    const slot = this.portion(box, food);
    return slot >= 0 && this.ctx.move(w.c, BOX_OPEN, slot, BOX_SELF, MOVE_AUTO, 1, items.inv(box).item[slot]!) === RESULT_OK;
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

  private home(w: Ward): EntityRecord | null {
    const box = w.st.home ? this.ctx.jobs.home(w.c, w.st) : "";
    return typeof box === "string" ? null : box;
  }

  private close(w: Ward): void {
    const t = w.task;
    if (t?.kind === "search" && t.source.kind === "box" && w.c.open === t.source.key) this.ctx.close(w.c);
  }

  /** Visit the assigned tribe box before foraging. Its contents are read only once it opens. */
  private source(w: Ward, need: Need, origin: Spot, tried: Source[]): Source | null {
    if (tried.length >= 5) return null;
    if (need === w.water) {
      const water = shore(this.ctx.world, w.c.ent, origin, tried);
      if (water) return water;
    }
    const box = this.home(w);
    if (box && this.ctx.world.trust.sameTribe(box.team, w.rec.team) && Math.hypot(box.x - origin.x, box.z - origin.z) <= 45 && !tried.some(t => t.kind === "box")) {
      return { kind: "box", x: box.x, y: box.y - this.ctx.world.reg.halfY[box.kind]!, z: box.z, key: box.pid };
    }
    return need === w.food ? berries(this.ctx, w.c.ent, origin, tried) : null;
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
    const words = s.kind === "box" ? `Checking home for ${t.need === w.food ? "food" : "water"}` :
      s.kind === "plant" ? "Looking for berries" : "Heading to shallow water";
    if (this.share(w, t.need) <= SPENT) ee.alarm(w.c, words);
    else ee.doing(w.c, words);
    const y = s.kind === "box" ? s.y : NaN;
    const why = led.go(w.c, s.x, y, s.z, { run: true, reach: s.kind === "box" ? 1.5 : 1 });
    if (why) this.next(w, t);
  }

  private next(w: Ward, t: Search): void {
    this.close(w);
    if (this.share(w, t.need) >= DETOUR) return this.resume(w);
    const source = this.source(w, t.need, t.origin, t.tried);
    if (!source) return this.empty(w, t.need);
    t.source = source;
    this.walk(w, t);
  }

  private empty(w: Ward, need: Need): void {
    if (this.share(w, need) <= SPENT) {
      const why = need === w.food ? "no safe food nearby" : "no drinking water nearby";
      this.help(w.c, why);
      return this.stop(w, why);
    }
    need.searchAt = this.ctx.world.tick + RETRY_TICKS;
    this.warn(w, need);
    if (w.task) this.resume(w);
  }

  /** Face the target for a tick first. The normal use ray and inventory checks still decide the outcome. */
  private gather(w: Ward, t: Search): void {
    const { ee, led, harvest, world } = this.ctx, c = w.c, s = t.source;
    if (s.kind === "shore") {
      if (t.attempts++ > 0) return this.next(w, t);
      return ee.doing(c, "Drinking and filling water");
    }
    if (this.portion(w.rec, t.need === w.food) >= 0) {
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
    const box = this.home(w);
    if (!box || box.pid !== s.key || !world.trust.sameTribe(box.team, w.rec.team)) return this.next(w, t);
    if (c.open !== box.pid) {
      if (t.attempts++ >= 2 || c.open !== 0) return this.next(w, t);
      led.face(c, box.x, box.y, box.z);
      return led.use(c, box.at, box.kind);
    }
    if (!this.serve(w, box, t.need === w.food)) return this.next(w, t);
    ee.doing(c, t.need === w.food ? "Eating at home" : "Drinking at home");
  }

  private suspend(w: Ward): void {
    w.job = !!w.st.job;
    this.ctx.suspend(w.c);
  }

  private resume(w: Ward): void {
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
    if (w.task?.kind === "escape") {
      const t = w.task;
      t.from = from;
      if (t.clear >= 0 || (tick - t.sent >= 2 * TICK_RATE && !this.away(w, from, t.to))) {
        t.failures = 0;
        this.run(w, t);
      }
      return;
    }
    if (w.task) this.close(w);
    else this.suspend(w);
    const t: Escape = {
      kind: "escape", from, to: this.refuge(w, from, 0), sent: tick, started: tick,
      clear: -1, failures: 0, unsafe: tick < w.unsafeUntil,
    };
    w.task = t;
    this.help(c, hit ? "under attack" : "danger nearby");
    ee.alarm(c, hit ? `Taking you ${t.to.home ? "home" : "clear"}: you were attacked` : "Danger nearby, retreating");
    if (hit) ee.speak(c, SAY_HURT, t.to.home ? "home" : "clear of it");
    this.run(w, t);
  }

  private run(w: Ward, t: Escape): void {
    const { world, led, ee } = this.ctx;
    if (t.clear >= 0 || t.sent !== world.tick || t.failures) {
      t.to = this.refuge(w, t.from, t.failures);
      ee.doing(w.c, "Finding another escape route");
    }
    t.clear = -1;
    t.sent = world.tick;
    const why = led.go(w.c, t.to.x, t.to.y, t.to.z, { run: true, fly: true });
    if (why) this.tripped(w.c, false, why);
  }

  private shelter(w: Ward, t: Escape, tick: number): void {
    const left = CLEAR_TICKS - (tick - t.clear);
    if (left > 0) return this.ctx.ee.doing(w.c, `Sheltering for ${Math.ceil(left / TICK_RATE)}s`);
    if (t.unsafe) return this.stop(w, "the work site is still unsafe");
    w.unsafeUntil = tick + UNSAFE_TICKS;
    this.resume(w);
  }

  /** Avoid routes back through the threat, even if home lies on that side. */
  private away(w: Ward, from: Spot, to: Spot): boolean {
    const { x, z } = this.at(w), dx = x - from.x, dz = z - from.z;
    return (to.x - x) * dx + (to.z - z) * dz >= -0.45 * Math.hypot(dx, dz) * Math.hypot(to.x - x, to.z - z);
  }

  private refuge(w: Ward, from: Spot, failures: number): Refuge {
    const { world } = this.ctx, { hf, ents } = world, { x, z } = this.at(w);
    if (!failures) {
      const box = this.home(w), d = box ? Math.hypot(box.x - x, box.z - z) : 0;
      if (box && d >= REFUGE_NEAR && d <= BED_FAR && this.away(w, from, box)) return { x: box.x, y: box.y - world.reg.halfY[box.kind]!, z: box.z, home: true };
      let bed: Place | null = null, least = BED_FAR;
      for (const p of this.ctx.beds(w.rec)) {
        const d = Math.hypot(p.x - x, p.z - z);
        if (d >= REFUGE_NEAR && d <= least && this.away(w, from, p)) (bed = p), (least = d);
      }
      if (bed) return { x: bed.x, y: bed.y, z: bed.z, home: true };
    }
    const yaw = Math.hypot(x - from.x, z - from.z) < 0.1 ? ents.yaw[w.c.ent]! * TAU / 65536 : Math.atan2(x - from.x, z - from.z);
    const within = (v: number, most: number): number => Math.max(EDGE, Math.min(most - EDGE, v));
    const turns = [0, 1, -1, 2, -2];
    let best: Refuge | null = null, far = -1;
    for (let i = failures; i < turns.length; i++) {
      const a = yaw + turns[i]! * TAU / 8;
      const tx = within(x + Math.sin(a) * AWAY, hf.sizeX), tz = within(z + Math.cos(a) * AWAY, hf.sizeZ);
      const dist = Math.hypot(x - tx, z - tz), ground = hf.heightAt(tx, tz);
      if (dist > far) {
        best = { x: tx, y: NaN, z: tz, home: false };
        if (dist >= REFUGE_NEAR && ground >= hf.waterTop(tx, ground, tz)) return best;
        far = Math.min(dist, REFUGE_NEAR - 1);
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
