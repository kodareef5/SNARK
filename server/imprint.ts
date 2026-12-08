// Imprinting, as ARK (ASE) does it. A claimed young creature wants care once every eight hours until it is grown: a cuddle,
// a walk behind its carer, or a food it names. The use key gives the care once the want is met, and each care adds a
// share of imprinting. Imprinting raises its stats (shared/sim/genome.ts statValue) and, while the survivor it is imprinted
// on rides it, the damage it deals and takes. A want left unmet past a grace loses imprinting until it is met.
// planning/workstreams/imprinting.md has the choices.

import { TICK_RATE } from "../shared/coords.ts";
import { RESULT_OK } from "../shared/net/protocol.ts";
import { Rng } from "../shared/rng.ts";
import { CARE_SECONDS, IMPRINT_RIDDEN, WALK_METRES, WANT_CUDDLE, WANT_FOOD, WANT_NONE, WANT_WALK, careShare, leftAtPeriod } from "../shared/sim/breeding.ts";
import type { DeadlineHeap } from "../shared/sim/schedule.ts";
import { sameTribe } from "../shared/tribe.ts";
import { event } from "./events/bus.ts";
import type { Client, GameServer } from "./game.ts";
import { part, type EntityRecord, type Records } from "./records.ts";
import { moved, saved } from "./saved.ts";
import type { Rules } from "./settings/rules.ts";
import type { ServerWorld } from "./world.ts";

const IMPRINTED = event("imprint");
/** Imprinting is lost a hundredth at a time. */
const LOSS_STEP = 0.01;
/** At BabyCuddleGracePeriodMultiplier 1, a want may go unmet this share of the time between wants: an hour at ARK's pace. */
const GRACE_SHARE = 1 / 8;
/** A body that moves further than this in a second was carried off some other way, and the walk does not count it. */
const WALK_STEP_MOST = 30;

/**
 * A creature's imprinting, 0 to 1, and the record id of the survivor it is imprinted on (0 for none). While it is young:
 * what it wants next (a WANT_), the food it names for WANT_FOOD (a content index), the tick that want is due (0 for none),
 * and the metres walked toward a walk. `due` is the tick of its deadline, and `x` and `z` where a walk was last measured
 * (NaN for not measuring): these are derived, not saved.
 */
export const IMPRINT = part(() => ({ quality: 0, by: 0, want: WANT_NONE, food: 0, wantAt: 0, walked: 0, due: 0, x: NaN, z: 0 }));
type Own = ReturnType<typeof IMPRINT.make>;

/** A record's imprinting, 0 to 1. */
export function imprintOf(rec: EntityRecord): number {
  return rec.part(IMPRINT)?.quality ?? 0;
}

export interface ImprintContext {
  readonly world: ServerWorld;
  readonly records: Records;
  readonly rules: Rules;
  readonly deadlines: DeadlineHeap;
  readonly game: GameServer;
  /** Recomputes a body's limits from its stats. */
  refresh(rec: EntityRecord): void;
  /** Does nothing if the survivor is not connected. */
  notice(pid: number, text: string): void;
  /** Takes one of `item` from survivor `rec`'s inventory. False if it holds none. */
  take(rec: EntityRecord, item: number): boolean;
}

/** What the open creature's sheet and the look at it are told. `walked` and `imprint` are 0 to 1. */
export interface Care {
  imprint: number;
  imprinter: string;
  want: number;
  wantItem: number;
  careAt: number;
  late: boolean;
  walked: number;
}

export const NO_CARE: Readonly<Care> = { imprint: 0, imprinter: "", want: WANT_NONE, wantItem: 0, careAt: 0, late: false, walked: 0 };

export class Imprint {
  /** Counters: wants met, and hundredths lost to wants left unmet. */
  cared = 0;
  lost = 0;
  /** The survivor riding a tame, or null (server/riding.ts). */
  riderOf: ((rec: EntityRecord) => EntityRecord | null) | null = null;
  /** The record id of whoever carries a creature in their arms, or 0 (server/carry.ts). */
  carrierOf: ((rec: EntityRecord) => number) | null = null;
  private readonly ctx: ImprintContext;
  private readonly rng: Rng;
  private readonly deadline: number;
  /** Pids of young creatures whose next want is a walk. */
  private readonly walks = new Set<number>();

  constructor(ctx: ImprintContext, seed: number) {
    this.ctx = ctx;
    this.rng = new Rng(seed);
    this.deadline = ctx.deadlines.kind("imprint", (pid, stamp) => this.due(pid, stamp));
  }

  /** Ticks between wants. */
  interval(): number {
    return Math.max(1, Math.round(CARE_SECONDS * TICK_RATE * this.ctx.rules.num("BabyCuddleIntervalMultiplier")));
  }

  /** Imprinting one want met adds to young `rec`, before BabyImprintAmountMultiplier. 0 where it grows up before its first want. */
  share(rec: EntityRecord): number {
    return rec.grown !== 0 ? careShare(rec.span, this.interval()) : 0;
  }

  private grace(): number {
    return Math.round(this.interval() * GRACE_SHARE * this.ctx.rules.num("BabyCuddleGracePeriodMultiplier"));
  }

  /** Ticks to lose a LOSS_STEP, or 0 when nothing is lost: at 1, a want's worth goes in the time between wants. */
  private lossTicks(rec: EntityRecord): number {
    const speed = this.ctx.rules.num("BabyCuddleLoseImprintQualitySpeedMultiplier");
    const share = this.share(rec);
    return speed > 0 && share > 0 ? Math.max(1, Math.round((LOSS_STEP * this.interval()) / (share * speed))) : 0;
  }

  /** Whether survivor `pid` may care for `rec`: the one it is imprinted on, or anyone of its tribe where the rule allows. */
  private may(rec: EntityRecord, own: Own, pid: number): boolean {
    if (pid === own.by) return true;
    if (own.by !== 0 && !this.ctx.rules.on("AllowAnyoneBabyImprintCuddle")) return false;
    const who = this.ctx.records.byPid.get(pid);
    return who !== undefined && sameTribe(who.team, rec.team);
  }

  /** Young `rec` was claimed by survivor `by`. Its first want comes one interval after it was born. */
  claimed(rec: EntityRecord, by: number): void {
    if (rec.grown === 0 || rec.egg !== null) return;
    const own = rec.own(IMPRINT);
    own.by = by;
    this.plan(rec, own, rec.grown - rec.span + this.interval());
    this.ctx.records.dirty.add(rec.pid);
  }

  /** Draws the next want, due at tick `at`, or none where `rec` is grown by then or never wants care. */
  private plan(rec: EntityRecord, own: Own, at: number): void {
    const tick = this.ctx.world.tick;
    own.walked = 0;
    own.x = NaN;
    own.food = 0;
    if (this.share(rec) === 0 || at >= rec.grown) {
      own.want = WANT_NONE;
      own.wantAt = 0;
    } else {
      const eats = this.ctx.world.reg.eats[rec.kind];
      const foods = eats ? eats.length / 3 : 0;
      own.want = WANT_CUDDLE + this.rng.int(foods > 0 ? 3 : 2);
      if (own.want === WANT_FOOD) own.food = eats![this.rng.int(foods) * 3]!;
      own.wantAt = at > tick ? at : tick;
    }
    this.follow(rec, own);
  }

  /** Sets what follows from a want: the deadline of its next loss, and whether its walk is measured. */
  private follow(rec: EntityRecord, own: Own): void {
    own.due = 0;
    if (own.want === WANT_WALK && rec.stored === 0) this.walks.add(rec.pid);
    else this.walks.delete(rec.pid);
    const loss = own.wantAt !== 0 && own.quality > 0 && rec.stored === 0 ? this.lossTicks(rec) : 0;
    if (loss === 0) return;
    const tick = this.ctx.world.tick;
    const from = own.wantAt + this.grace();
    own.due = (from > tick ? from : tick) + loss;
    this.ctx.deadlines.push(own.due, this.deadline, rec.pid, own.due);
  }

  /** A want went unmet past its grace for one more step. */
  private due(pid: number, stamp: number): void {
    const rec = this.ctx.records.byPid.get(pid);
    const own = rec?.part(IMPRINT);
    if (!rec || !own || own.due !== stamp || rec.stored !== 0) return;
    own.quality = Math.max(0, own.quality - LOSS_STEP);
    this.lost++;
    this.ctx.records.dirty.add(pid);
    this.ctx.refresh(rec);
    this.follow(rec, own);
  }

  /** `rec` is grown: it wants nothing more and keeps its imprinting. */
  grown(rec: EntityRecord): void {
    const own = rec.part(IMPRINT);
    if (!own) return;
    own.want = WANT_NONE;
    own.wantAt = own.food = own.walked = 0;
    this.follow(rec, own);
    this.ctx.records.dirty.add(rec.pid);
  }

  /** After a load, or back from a soul ball: its deadline and walk are set again. */
  resumed(rec: EntityRecord): void {
    const own = rec.part(IMPRINT);
    if (own && rec.stored === 0) this.follow(rec, own);
  }

  /** The time between wants went from `was` times ARK's to the server's current: a want to come keeps its share of the wait. */
  retimed(rec: EntityRecord, was: number): void {
    const own = rec.part(IMPRINT);
    if (!own || rec.stored !== 0) return;
    const tick = this.ctx.world.tick;
    const is = this.ctx.rules.num("BabyCuddleIntervalMultiplier");
    if (own.wantAt > tick && is !== was && was > 0) {
      own.wantAt = tick + leftAtPeriod(own.wantAt - tick, was, is);
      this.ctx.records.dirty.add(rec.pid);
    }
    this.follow(rec, own);
  }

  /** Each second, walks behind a carer are measured. */
  step(tick: number): void {
    if (tick % TICK_RATE !== 0 || this.walks.size === 0) return;
    const { records, world } = this.ctx;
    const ents = world.ents;
    for (const pid of this.walks) {
      const rec = records.byPid.get(pid);
      const own = rec?.part(IMPRINT);
      if (!rec || !own || own.want !== WANT_WALK || rec.grown === 0) {
        this.walks.delete(pid);
        continue;
      }
      const e = records.entOf.get(pid);
      if (own.wantAt > tick || e === undefined || own.walked >= WALK_METRES) continue;
      const carer = rec.follow !== 0 ? rec.follow : (this.carrierOf?.(rec) ?? 0);
      const x = ents.x[e]!;
      const z = ents.z[e]!;
      if (carer !== 0 && this.may(rec, own, carer) && !Number.isNaN(own.x)) {
        const step = Math.hypot(x - own.x, z - own.z);
        if (step <= WALK_STEP_MOST && step > 0) {
          own.walked = Math.min(WALK_METRES, own.walked + step);
          records.dirty.add(pid);
        }
      }
      own.x = carer !== 0 ? x : NaN;
      own.z = z;
    }
  }

  /**
   * Survivor `c` pressed the use key on `rec`. Gives the care its want asks for where it is due and met, and returns
   * RESULT_OK; otherwise -1, so the press does what else it does.
   */
  care(c: Client, rec: EntityRecord): number {
    const { world, records, rules } = this.ctx;
    const own = rec.part(IMPRINT);
    const tick = world.tick;
    if (!own || own.want === WANT_NONE || own.wantAt > tick || rec.grown === 0 || rec.team === 0) return -1;
    const me = records.byPid.get(c.pid);
    if (!me || me.dead || !sameTribe(me.team, rec.team)) return -1;
    if (!this.may(rec, own, c.pid)) {
      this.ctx.notice(c.pid, `It is imprinted on ${records.byPid.get(own.by)?.name || "another survivor"}, who alone may care for it.`);
      return -1;
    }
    if (own.want === WANT_WALK && own.walked < WALK_METRES) {
      this.ctx.notice(c.pid, `It wants a walk: ${Math.floor(own.walked)} of ${WALK_METRES} m behind you so far. Have it follow you.`);
      return -1;
    }
    if (own.want === WANT_FOOD && !this.ctx.take(me, own.food)) {
      this.ctx.notice(c.pid, `It wants ${itemWords(this.ctx.world, own.food)}. Carry some and press the use key again.`);
      return -1;
    }
    own.quality = Math.min(1, own.quality + this.share(rec) * rules.num("BabyImprintAmountMultiplier"));
    if (own.by === 0) own.by = c.pid;
    this.cared++;
    this.ctx.game.bus.after(IMPRINTED, { pid: rec.pid, byPid: c.pid, quality: own.quality });
    this.plan(rec, own, tick + this.interval());
    records.dirty.add(rec.pid);
    this.ctx.refresh(rec);
    this.ctx.notice(c.pid, `Imprinting ${Math.floor(own.quality * 100 + 1e-9)}%`);
    return RESULT_OK;
  }

  /** A cheat: young `rec`'s want is due now, drawn afresh if it had none. Returns what it wants, or why it wants nothing. */
  dueNow(rec: EntityRecord): string {
    if (rec.grown === 0 || rec.egg !== null) return "nothing young there";
    if (rec.team === 0) return "nobody has claimed it";
    if (this.share(rec) === 0) return "it grows up before its first want; lower BabyCuddleIntervalMultiplier";
    const own = rec.own(IMPRINT);
    const tick = this.ctx.world.tick;
    if (own.want === WANT_NONE) this.plan(rec, own, tick);
    else {
      own.wantAt = tick;
      this.follow(rec, own);
    }
    this.ctx.records.dirty.add(rec.pid);
    const what = own.want === WANT_CUDDLE ? "a cuddle" : own.want === WANT_WALK ? `a walk of ${WALK_METRES} m behind you` : itemWords(this.ctx.world, own.food);
    return `it wants ${what} now`;
  }

  /** The share of ARK's rider bonus `rec` takes now, 0 to IMPRINT_RIDDEN: its imprinting while its imprinter rides it. */
  ridden(rec: EntityRecord): number {
    const own = rec.part(IMPRINT);
    if (!own || own.quality <= 0 || own.by === 0 || this.ctx.rules.on("DisableImprintDinoBuff")) return 0;
    const rider = this.riderOf?.(rec) ?? null;
    return rider !== null && rider.pid === own.by ? IMPRINT_RIDDEN * own.quality : 0;
  }

  /** What is shown of `rec`'s imprinting. */
  shown(rec: EntityRecord): Care {
    const own = rec.part(IMPRINT);
    if (!own) return NO_CARE;
    const late = own.wantAt !== 0 && this.ctx.world.tick >= own.wantAt + this.grace();
    return { imprint: own.quality, imprinter: own.by !== 0 ? (this.ctx.records.byPid.get(own.by)?.name ?? "") : "", want: own.want, wantItem: own.food, careAt: own.wantAt, late, walked: own.walked / WALK_METRES };
  }
}

/** An item's name as a sentence says it. */
function itemWords(world: ServerWorld, item: number): string {
  const def = world.reg.defs[item];
  if (!def) return "food";
  return "label" in def && def.label ? def.label : def.id.slice(def.id.indexOf(":") + 1).replaceAll("_", " ");
}

/** Imprinting, whose it is, and a young creature's want with its due tick. A food is saved by content id. */
saved({
  name: "imprint",
  has: (rec) => {
    const own = rec.part(IMPRINT);
    return own !== undefined && (own.quality > 0 || own.by !== 0 || own.want !== WANT_NONE);
  },
  write(rec, w, to) {
    const own = rec.part(IMPRINT)!;
    w.f64(own.quality);
    w.uint53(own.by);
    w.u8(own.want);
    w.varint(own.food === 0 ? 0 : to.toSaved[own.food]!);
    w.uint53(own.wantAt);
    w.f32(own.walked);
  },
  read(rec, r, from) {
    const own = rec.own(IMPRINT);
    own.quality = r.f64();
    own.by = r.uint53();
    own.want = r.u8();
    const food = r.varint();
    own.food = food === 0 ? 0 : (from.toRuntime[food] ?? 0);
    own.wantAt = r.uint53();
    own.walked = r.f32();
    // A food this build lacks is asked for as a cuddle.
    if (own.want === WANT_FOOD && own.food === 0) own.want = WANT_CUDDLE;
  },
  rebase(rec, delta) {
    const own = rec.part(IMPRINT);
    if (!own) return;
    own.wantAt = moved(own.wantAt, delta);
    own.due = 0;
    own.x = NaN;
  },
});
