// Sir. EE checks food and water once a second and reacts to a hit as soon as it lands.

import type { ItemDef } from "../../shared/content/defs.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { FLAG_BLUEPRINT, HOTBAR_SLOTS } from "../../shared/sim/items.ts";
import { V_FOOD, V_WATER } from "../../shared/sim/vitals.ts";
import type { Place } from "../beds.ts";
import type { Client } from "../game.ts";
import type { Items } from "../items.ts";
import { LED_TOOK, type Led } from "../led.ts";
import type { EntityRecord, Records } from "../records.ts";
import type { Signal } from "../signal.ts";
import type { ServerWorld } from "../world.ts";
import { ALARM_TICKS, EE, EE_SENT, EE_TOLD, type Ee, type EeCare, type EeState } from "./ee.ts";
import type { JobEnd, Jobs } from "./jobs.ts";
import { SAY_BLOCKED, SAY_BROUGHT, SAY_HURT, SAY_JOB_YOURS, SAY_NO_FOOD, SAY_SPENT, SAY_WELCOME, SAY_WELCOME_OVER, inHisWords, tally } from "./lines.ts";
import { ago } from "./orders.ts";

/** Fractions of full food or water that trigger feeding, end it, or call for home. */
export const HUNGRY = 0.3, FED = 0.6, SPENT = 0.1;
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

/** The HUD describes the trip in progress and gives the reason afterward. */
interface Reason {
  readonly why: string;
  readonly now: string;
}
const ATTACKED: Reason = { why: "you were attacked", now: "you were attacked" };
const STARVING: Reason = { why: "you were starving", now: "you are starving" };
const PARCHED: Reason = { why: "you were parched", now: "you are parched" };
const NO_HOME = "he found no home to take you to";

/** The destination has a long name for speech and a short one for the HUD. */
interface Refuge {
  x: number;
  y: number;
  z: number;
  place: string;
  to: string;
  chip: string;
}

/** Food and water have their own cooldowns and warnings. */
interface Need {
  on: boolean;
  at: number;
  told: boolean;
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
  /** A retreat keeps the interrupted job's tally until the trip ends. */
  home: { reason: Reason; place: string; job: boolean; end: JobEnd | null } | null;
  /** Its player has been away AWAY_TICKS. */
  away: boolean;
  /** He has said a door stands open. */
  door: boolean;
}

export interface CareContext {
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

/** A meal must be edible without side effects, including doses and buffs. */
export function safeFood(def: ItemDef): boolean {
  const eat = def.eat, use = def.use;
  if (def.class !== "consumable" || !eat || !((eat.food ?? 0) > 0) || def.dose || use?.holds || use?.buffs?.length) return false;
  if ((eat.health ?? 0) < 0 || (eat.water ?? 0) < 0) return false;
  return !(use?.adds ?? []).some((a) => (a.stat === "torpidity" ? a.amount > 0 : a.amount < 0));
}

export class Care implements EeCare {
  private readonly ctx: CareContext;
  private readonly list: Ward[] = [];
  private readonly byClient = new Map<Client, Ward>();
  private readonly byPid = new Map<number, Ward>();
  /** A player who was away may miss the reason the job stopped. */
  private readonly waiting: { c: Client; st: EeState; since: number; job: boolean }[] = [];

  constructor(ctx: CareContext) {
    this.ctx = ctx;
    ctx.harm.on((victim, points, _by, x, z) => {
      const w = points > 0 && this.byPid.size > 0 ? this.byPid.get(victim.pid) : undefined;
      // Struck again on the way, he keeps going.
      if (w && !w.home) this.flee(w, ATTACKED, x, z);
    });
  }

  /** Survivors he looks after now. */
  get count(): number {
    return this.list.length;
  }

  began(c: Client): void {
    const rec = this.ctx.records.byPid.get(c.pid);
    if (!rec) return;
    let w = this.byClient.get(c);
    if (!w) {
      const need = (): Need => ({ on: false, at: -MEAL_TICKS, told: false });
      w = { c, rec, st: rec.own(EE), wake: this.ctx.world.tick + LOOK_TICKS, food: need(), water: need(), home: null, away: false, door: false };
      this.list.push(w);
      this.byClient.set(c, w);
      this.byPid.set(rec.pid, w);
    }
    // A new order overrides the retreat.
    w.home = null;
    const i = this.waiting.findIndex((t) => t.c === c);
    if (i >= 0) this.waiting.splice(i, 1);
  }

  step(tick: number): void {
    const list = this.list;
    for (let i = list.length - 1; i >= 0; i--) if (tick >= list[i]!.wake) this.look(list[i]!, tick);
    if (this.waiting.length > 0 && tick % LOOK_TICKS === 0) this.returned(tick);
  }

  tripped(c: Client, arrived: boolean, why: string): boolean {
    const w = this.byClient.get(c), h = w?.home;
    if (!w || !h) return false;
    const reason = arrived ? h.reason.why : `${h.reason.why}, and ${why}`;
    const tail = h.job ? tally(w.st.trips, w.st.stored) : "";
    h.end = arrived ? { occasion: SAY_BROUGHT, word: `${h.place}, because ${h.reason.why}`, tail } : { occasion: SAY_BLOCKED, word: inHisWords(reason), tail };
    this.ctx.led.release(c, reason);
    return true;
  }

  over(c: Client, why: string): JobEnd | null {
    const w = this.byClient.get(c);
    if (!w) return null;
    this.list.splice(this.list.indexOf(w), 1);
    this.byClient.delete(c);
    this.byPid.delete(w.rec.pid);
    const own = why === LED_TOOK || why === EE_TOLD || why === EE_SENT, h = w.home;
    const job = !!(w.st.job || h?.job);
    if (!own && !c.closed && w.away && (job || h)) this.waiting.push({ c, st: w.st, since: this.ctx.world.tick, job });
    if (!h) return null;
    if (h.end) return h.end;
    // A hand-back can interrupt the retreat too.
    if (!h.job) return null;
    return { occasion: own ? SAY_JOB_YOURS : SAY_BLOCKED, word: inHisWords(why), tail: tally(w.st.trips, w.st.stored) };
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
    if (!w.rec.vitals) return;
    this.feed(w, tick, V_FOOD, w.food);
    if (c.led !== null) this.feed(w, tick, V_WATER, w.water);
  }

  /** Once hungry, the survivor gets meals until comfortably fed. */
  private feed(w: Ward, tick: number, vital: number, need: Need): void {
    const v = w.rec.vitals!, max = v.max[vital]!, food = vital === V_FOOD;
    if (!(max > 0)) return;
    const share = v.at(vital, tick) / max;
    if (share < HUNGRY) need.on = true;
    else if (share > FED) need.on = false;
    if (!need.on || tick - need.at < MEAL_TICKS) return;
    need.at = tick;
    if (this.meal(w, food) || w.home) return;
    if (share <= SPENT) return this.flee(w, food ? STARVING : PARCHED);
    if (!need.told) {
      need.told = true;
      this.ctx.ee.speak(w.c, SAY_NO_FOOD, food ? "eat" : "drink");
    }
  }

  /** Prefer standing water to vessels and the bag to the hotbar. */
  private meal(w: Ward, food: boolean): boolean {
    if (!food && this.ctx.drink(w.c)) return true;
    const inv = this.ctx.items.inv(w.rec), defs = this.ctx.world.reg.defs;
    const slots = inv.bag + (inv.hotbar >= 0 ? HOTBAR_SLOTS : 0);
    for (let k = 0; k < slots; k++) {
      const s = k < inv.bag ? k : inv.hotbar + k - inv.bag, item = inv.item[s]!;
      if (item === 0 || (inv.flags[s]! & FLAG_BLUEPRINT) !== 0) continue;
      const def = defs[item] as ItemDef;
      if (food ? !safeFood(def) : inv.dur[s] === 0 || !def.use?.holds) continue;
      if (this.ctx.use(w.c, s, item) === RESULT_OK) return true;
    }
    return false;
  }

  /** A retreat cancels the job. It never restarts on arrival. */
  private flee(w: Ward, reason: Reason, fromX?: number, fromZ?: number): void {
    const { led, ee, jobs, world } = this.ctx, c = w.c;
    const job = jobs.of(c) !== null, to = this.refuge(w, reason === ATTACKED ? REFUGE_NEAR : 0, fromX, fromZ);
    if (!to) {
      const why = `${reason.why}, and ${NO_HOME}`;
      jobs.drop(c, why);
      w.home = { reason, place: "", job, end: { occasion: SAY_BLOCKED, word: inHisWords(why), tail: job ? tally(w.st.trips, w.st.stored) : "" } };
      return led.release(c, why);
    }
    jobs.drop(c, reason.why);
    w.home = { reason, place: to.place, job, end: null };
    w.wake = Math.min(w.wake, world.tick + ALARM_TICKS);
    ee.alarm(c, `Taking you ${to.chip}: ${reason.now}`);
    if (reason === ATTACKED) ee.speak(c, SAY_HURT, to.to);
    else ee.speak(c, SAY_SPENT, reason === STARVING ? "starving" : "parched");
    const why = led.go(c, to.x, to.y, to.z, { run: true, fly: true });
    if (why !== "") this.tripped(c, false, why);
  }

  /** Only an attack rules out a nearby home. */
  private refuge(w: Ward, near: number, fromX?: number, fromZ?: number): Refuge | null {
    const { world, jobs } = this.ctx, ents = world.ents, e = w.c.ent, x = ents.x[e]!, z = ents.z[e]!;
    const box = w.st.home !== 0 ? jobs.home(w.c, w.st) : "";
    if (typeof box !== "string" && Math.hypot(box.x - x, box.z - z) >= near) return { x: box.x, y: box.y - world.reg.halfY[box.kind]!, z: box.z, place: "your home box", to: "home", chip: "home" };
    let bed: Place | null = null, least = BED_FAR;
    for (const p of this.ctx.beds(w.rec)) {
      const d = Math.hypot(p.x - x, p.z - z);
      if (d >= near && d <= least) (bed = p), (least = d);
    }
    if (bed) return { x: bed.x, y: bed.y, z: bed.z, place: "your bed", to: "home", chip: "home" };
    if (fromX === undefined || fromZ === undefined) return null;
    let dx = x - fromX, dz = z - fromZ;
    const d = Math.hypot(dx, dz), hf = world.hf;
    // Struck from where it stands, it goes the way it faces.
    if (d < 0.1) {
      const yaw = (ents.yaw[e]! / 65536) * TAU;
      dx = Math.sin(yaw);
      dz = Math.cos(yaw);
    } else {
      dx /= d;
      dz /= d;
    }
    const within = (v: number, most: number): number => Math.max(EDGE, Math.min(most - EDGE, v));
    return { x: within(x + dx * AWAY, hf.sizeX), y: NaN, z: within(z + dz * AWAY, hf.sizeZ), place: `open ground ${AWAY} m off`, to: "clear of it", chip: "clear" };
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
