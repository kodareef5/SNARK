// The hunt, and the greeting for a player who comes back. Food, water and danger are the mind's (mind/).

import { TICK_RATE } from "../../shared/coords.ts";
import { fitBytes } from "../../shared/net/codec.ts";
import { EE_WHY_BYTES, RESULT_OK } from "../../shared/net/protocol.ts";
import { BTN_PRIMARY, JET_GREAVES, MF_LADEN, MODE_SWIM } from "../../shared/sim/character.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { V_FOOD } from "../../shared/sim/vitals.ts";
import type { Behavior } from "../behavior.ts";
import type { Place } from "../beds.ts";
import type { Corpses } from "../corpses.ts";
import type { Client } from "../game.ts";
import type { Items } from "../items.ts";
import { LED_TOOK, type Led } from "../led.ts";
import type { EntityRecord, Records } from "../records.ts";
import type { Rules } from "../settings/rules.ts";
import type { Signal } from "../signal.ts";
import type { ServerWorld } from "../world.ts";
import { ALARM_TICKS, EE, EE_SENT, EE_TOLD, type Ee, type EeCare, type EeState } from "./ee.ts";
import { safeHands } from "./foraging.ts";
import type { JobEnd, Jobs, JobsContext } from "./jobs.ts";
import { SAY_BLOCKED, SAY_JOB_YOURS, SAY_WELCOME, SAY_WELCOME_OVER, inHisWords, tally } from "./lines.ts";
import { ago } from "./orders.ts";
import { carrier, type Spot } from "./senses.ts";
import { permission } from "./settings.ts";
import { takeTool, wildBudget, wildlife, wildSlot, wildSource, wildTool, type WildSource } from "./wildlife.ts";

export { safeFood } from "./senses.ts";

const CHASE_LIMIT = 96;
const SUPPLY_RANGE = CHASE_LIMIT - 8;
const RETRY_TICKS = 20 * TICK_RATE;
/** A minute without input counts as away. */
export const AWAY_TICKS = 60 * TICK_RATE;
/** The camera returns to the player on its own after a lead ends. */
const GRACE_TICKS = 2 * TICK_RATE;
const LOOK_TICKS = TICK_RATE;

interface Hunt {
  kind: "hunt";
  item: number;
  before: number;
  origin: Spot;
  source: WildSource;
  started: number;
  moving: boolean;
  progress: number;
  distance: number;
  left: number;
  lost?: number;
}

/** A survivor he leads. */
interface Ward {
  readonly c: Client;
  readonly rec: EntityRecord;
  readonly st: EeState;
  /** The tick of his next look at it. */
  wake: number;
  task: Hunt | null;
  huntAt?: number;
  job: boolean;
  /** Its player has been away AWAY_TICKS. */
  away: boolean;
  /** He has said a door stands open. */
  door: boolean;
}

export interface CareContext extends Pick<JobsContext, "harvest" | "close" | "select" | "move"> {
  readonly rules: Rules;
  readonly corpses: Corpses;
  readonly mind: Behavior;
  visible(c: Client, e: number): boolean;
  pvp(): boolean;
  suspend(c: Client): void;
  resume(c: Client): boolean;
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
  /** A player who was away may miss the reason the job stopped. */
  private readonly waiting: { c: Client; st: EeState; since: number; job: boolean }[] = [];

  constructor(ctx: CareContext) {
    this.ctx = ctx;
    ctx.harm.on((victim, points, by) => {
      if (points <= 0) return;
      // Another's blow on his prey ends that hunt.
      for (let i = this.list.length - 1; i >= 0; i--) {
        const w = this.list[i]!;
        if (!w.c.closed && w.c.ent >= 0 && w.task?.source.animal === victim && by !== w.rec) this.missed(w, w.task);
      }
    });
  }

  /** Survivors he looks after now. */
  get count(): number {
    return this.list.length;
  }

  busy(c: Client): boolean {
    return !!this.byClient.get(c)?.task;
  }

  canSupply(c: Client, item: number): boolean {
    const w = this.byClient.get(c);
    return !!w && !w.task && !c.closed && c.ent >= 0 && !this.travelling(c) && !!this.prey(w, item, this.at(w));
  }

  supply(c: Client, item: number): boolean {
    const w = this.byClient.get(c);
    return !!w && !w.task && !w.c.closed && c.ent >= 0 && !this.travelling(c) && this.hunt(w, item);
  }

  /** Whether a trip to (x, z) is refused: it ends inside a threat's range. The walker takes his way round the rest. */
  unsafe(c: Client, x: number, z: number): boolean {
    return c.ent < 0 || !!this.ctx.ee.work?.mind.danger.inside(c, x, z);
  }

  unsafeLeg(c: Client, ax: number, az: number, tx: number, tz: number, escaping: boolean): boolean {
    return c.ent < 0 || !!this.ctx.ee.work?.mind.danger.unsafe(c, ax, az, tx, tz, escaping);
  }

  began(c: Client): void {
    const rec = this.ctx.records.byPid.get(c.pid);
    if (!rec) return;
    let w = this.byClient.get(c);
    if (!w) {
      w = { c, rec, st: rec.own(EE), wake: this.ctx.world.tick + 1, task: null, job: false, away: false, door: false };
      this.list.push(w);
      this.byClient.set(c, w);
    }
    this.drop(w);
    w.job = false;
    const i = this.waiting.findIndex((t) => t.c === c);
    if (i >= 0) this.waiting.splice(i, 1);
  }

  step(tick: number): void {
    const list = this.list;
    for (let i = list.length - 1; i >= 0; i--) {
      const w = list[i]!;
      if (w.task) {
        const meal = w.st.queue[0]?.auto === "pantry";
        if (!w.st.active || !permission(w.st, "hunt") || !permission(w.st, "inventory") || meal && !this.urgent(w, w.task.item)) {
          this.resume(w);
          continue;
        }
        // A broken or replaced tool must not hold primary on an unrelated item.
        if (w.c.led?.gatherRef !== undefined && !wildTool(this.ctx.world, w.rec) && !(w.rec.held < 0 && meal)) {
          this.ctx.led.halt(w.c);
          w.task.moving = false;
          w.wake = tick;
        }
      }
      if (tick >= w.wake) this.look(w, tick);
    }
    if (this.waiting.length > 0 && tick % LOOK_TICKS === 0) this.returned(tick);
  }

  tripped(c: Client, arrived: boolean, why: string): boolean {
    const w = this.byClient.get(c), t = w?.task;
    if (!w || !t) return false;
    const tick = this.ctx.world.tick;
    {
      t.moving = false;
      if (arrived) w.wake = tick + 1;
      else this.missed(w, t);
    }
    return true;
  }

  over(c: Client, why: string): JobEnd | null {
    const w = this.byClient.get(c);
    if (!w) return null;
    this.list.splice(this.list.indexOf(w), 1);
    this.byClient.delete(c);
    if (w.task) this.ctx.led.halt(c);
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
    if (w.task && led.has(c) && !this.travelling(c)) this.follow(w, w.task);
  }

  private travelling(c: Client): boolean {
    const { led, world } = this.ctx, { ents } = world;
    return led.riding(c) || led.flying(c) || carrier(world, c) >= 0 ||
      !(ents.flags[c.ent]! & F_GROUNDED) && ents.mode[c.ent] !== MODE_SWIM;
  }

  private at(w: Ward): Spot {
    const { ents } = this.ctx.world, e = w.c.ent;
    return { x: ents.x[e]!, z: ents.z[e]! };
  }

  private urgent(w: Ward, item: number): boolean {
    const { world, ee } = this.ctx, a = w.st.queue[0], v = w.rec.vitals;
    return a?.auto === "pantry" && a.mode === "make" && world.reg.ids[item] === "core:meat" &&
      !!v && !!ee.work && v.at(V_FOOD, world.tick) <= v.max[V_FOOD]! * ee.work.tune.Critical &&
      permission(w.st, "process") && w.st.policy?.food !== "off" && safeHands(w.rec);
  }

  private prey(w: Ward, item: number, origin: Spot): WildSource | undefined {
    const { world, items } = this.ctx, { c, st } = w;
    if (!st.active || !permission(st, "hunt") || !permission(st, "inventory") || world.tick < (w.huntAt ?? 0) || !item) return;
    const { ents } = world;
    if (!safeHands(w.rec) || (ents.mflags[c.ent]! & MF_LADEN) && !(ents.jetGear[c.ent]! & JET_GREAVES)) return;
    const inv = items.inv(w.rec);
    if (!inv.room(item, 0, items.table)) return;
    const budget = wildBudget(this.ctx, w.rec);
    const urgent = this.urgent(w, item);
    if ((!urgent && budget.available <= 0) || budget.harvest <= 0 || budget.live <= 0) return;
    const p = wildlife(this.ctx, c, item, origin, SUPPLY_RANGE, (x, z) => this.unsafe(c, x, z), undefined, urgent ? undefined : budget);
    if (p && !this.ctx.ee.work?.mind.danger.scan(c) && !this.unsafe(c, p.x, p.z)) return p;
  }

  private hunt(w: Ward, item: number): boolean {
    const { world, items } = this.ctx, { tick } = world;
    const origin = this.at(w);
    const source = this.prey(w, item, origin);
    if (!source) return false;
    if (!w.task) this.suspend(w);
    const t: Hunt = { kind: "hunt", origin, source, item, before: items.inv(w.rec).total(item),
      moving: false, started: tick, progress: tick, distance: Infinity, left: source.left };
    w.task = t;
    this.follow(w, t);
    return true;
  }

  private missed(w: Ward, t: Hunt): void {
    w.huntAt = this.ctx.world.tick + RETRY_TICKS;
    this.resume(w);
  }

  private harvested(w: Ward, t: Hunt): void {
    if (this.ctx.items.inv(w.rec).total(t.item) <= t.before) return this.missed(w, t);
    this.resume(w);
  }

  private follow(w: Ward, t: Hunt): void {
    const { c, st } = w, { items, world, led } = this.ctx;
    const inv = items.inv(w.rec);
    if (!st.active || !permission(st, "hunt") || !permission(st, "inventory")) return this.resume(w);
    const here = this.at(w);
    const p = wildlife(this.ctx, c, t.item, here, CHASE_LIMIT, (x, z) => this.unsafe(c, x, z), t.source.animal);
    // At close quarters a small animal can leave sight for one step. Release all inputs until it returns.
    if (!p && t.distance < 4 && t.source.pid === t.source.animal.pid && world.tick - t.progress < 5 * TICK_RATE) {
      const e = this.ctx.records.entOf.get(t.source.pid);
      if (e !== undefined && wildSource(world, this.ctx.records, e, true) === t.source.animal &&
          !this.unsafe(c, t.source.x, t.source.z) && world.tick - (t.lost ??= world.tick) < 2 * TICK_RATE) {
        led.halt(c);
        t.moving = false;
        w.wake = world.tick + Math.ceil(TICK_RATE / 8);
        return;
      }
    }
    delete t.lost;
    // Follow only the same animal beyond the initial search area.
    if (!p || Math.hypot(p.x - t.origin.x, p.z - t.origin.z) > CHASE_LIMIT ||
        p.pid === p.animal.pid && world.tick - t.started >= 90 * TICK_RATE ||
        !inv.room(t.item, 0, items.table)) return this.harvested(w, t);
    const species = world.reg.ids[p.animal.kind]!.slice(5);
    const need = world.reg.ids[t.item]!.slice(5).replaceAll("_", " ");
    this.ctx.ee.doing(c, p.pid === p.animal.pid ? `Hunting a ${species} for ${need}` : `Gathering ${need} from a ${species}`);
    w.wake = world.tick + Math.ceil(TICK_RATE / 4);
    const distance = Math.hypot(here.x - p.x, here.z - p.z);
    if (distance < t.distance - 0.5 || p.left < t.left || t.source.pid !== p.pid) {
      t.progress = world.tick;
      t.distance = distance;
      t.left = p.left;
      if (t.source.pid !== p.pid) {
        led.halt(c);
        t.moving = false;
        t.source = p;
      }
    } else if (world.tick - t.progress > 5 * TICK_RATE) return this.harvested(w, t);
    const slot = wildSlot(world, inv, p, t.item);
    if (slot >= 0) {
      if (!takeTool(this.ctx, c, w.rec, slot)) return this.harvested(w, t);
    } else if (!this.urgent(w, t.item) || w.rec.held >= 0 && this.ctx.select(c, 255) !== RESULT_OK) return this.harvested(w, t);
    const radius = world.reg.bodyRadius[p.animal.kind]!;
    if (distance > 1.15) {
      if (!t.moving || Math.hypot(t.source.x - p.x, t.source.z - p.z) >= 0.6) {
        t.source = p;
        t.moving = true;
        if (led.go(c, p.x, NaN, p.z, { run: species !== "trilobite" || distance > 4, fly: false, reach: 1 })) return this.missed(w, t);
      }
      // A running parasaur's body is within reach before its centre is.
      const hand = w.rec.held < 0 ? w.rec.kind : inv.item[inv.hotbar + w.rec.held]!;
      if (radius < 1 || distance > world.reg.reach[hand]! + radius) return;
    } else {
      if (t.moving) led.halt(c);
      t.moving = false;
    }
    led.face(c, p.x, p.y, p.z);
    led.press(c, BTN_PRIMARY, w.wake - world.tick, -p.pid);
  }

  /** Ends his hunt, letting go of the body first. */
  private drop(w: Ward): void {
    if (w.task) this.ctx.led.halt(w.c);
    w.task = null;
  }

  private suspend(w: Ward): void {
    w.job = !!w.st.job;
    this.ctx.suspend(w.c);
  }

  private resume(w: Ward): void {
    this.drop(w);
    if (!this.ctx.resume(w.c)) this.stop(w, "he brought you to safety");
  }

  private stop(w: Ward, why: string): void {
    if (w.st.active) {
      this.drop(w);
      if (this.ctx.ee.work?.blocked(w.c, why)) return;
    }
    this.ctx.led.release(w.c, why);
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
