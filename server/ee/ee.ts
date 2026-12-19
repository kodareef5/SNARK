// Sir. EE himself, for each player (planning/workstreams/sir-ee.md): whether he is out, what he says, and what his own
// player's page is told of him. He is no entity. Two cue bits on the survivor say he is out and that he leads, and each
// page draws him from those. All of it happens on a change; a tick costs one compare, which hears the setting change,
// and the jobs and care of active leads.

import "./contacts.ts";
import { retracing } from "./atlas.ts";
import { guide } from "./guide.ts";
import { CUE_EE_LEADS, CUE_EE_OUT } from "../../shared/anim/pose.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { fitBytes, type BitWriter } from "../../shared/net/codec.ts";
import { EE_JOB_NONE, EE_LABEL_BYTES, EE_QUEUE_MAX, writeEeNews, writePolicy, readPolicy, EE_DEFAULTS, type EePolicy, type EePilot } from "../../shared/net/ee.ts";
import { EE_DOING_BYTES, EE_END_ARRIVED, EE_END_OWN, EE_END_STOPPED, EE_WHY_BYTES, MAX_CHAT_CHARS, OWN_EE, TEXT_LOCAL } from "../../shared/net/protocol.ts";
import { JET_CUIRASS } from "../../shared/sim/character.ts";
import { F_ALIVE } from "../../shared/sim/entities.ts";
import type { Chat } from "../chat.ts";
import type { Client, GameServer } from "../game.ts";
import { LED_TOOK, type Led } from "../led.ts";
import { part, type EntityRecord, type Records } from "../records.ts";
import { moved, saved } from "../saved.ts";
import type { ServerWorld } from "../world.ts";
import { playerOrders, readHints, resumable, savedInterruption, validOrder } from "./saved-work.ts";
import { pending } from "./loads.ts";
import { validSite, type HomeSite } from "./homestead.ts";
import type { Tune } from "./mind/tune.ts";
import type { ProductionTask } from "./production.ts";
import type { Assignment, Work } from "./work.ts";
import type { Job, JobEnd } from "./jobs.ts";
import { SAY_ARRIVED, SAY_BLOCKED, SAY_CALLED, SAY_DISMISSED, SAY_DOOR, SAY_OFF_TO, SAY_SETTING, SAY_YOURS, URGENT, inHisWords, lineOf, pick } from "./lines.ts";

export const EE_PAD_MARKS = 64;
export const EE_NAME = "Sir. EE";
/** Metres from the survivor within which others see his line over him. The owner hears every line. */
export const EE_RANGE = 30;
/** Ticks after a line in which he keeps a line that is not urgent to himself. */
export const EE_QUIET_TICKS = 20 * TICK_RATE;
/** Ticks after a lead ends in which the owner is still told why. */
const WHY_TICKS = 10 * TICK_RATE;
/** How long after his player's page dropped he still takes his work up again when it is back. */
const DROP_RESUME_TICKS = 600 * TICK_RATE;
/** Characters of what he is doing, at the most. */
const DOING_MOST = 40;
/** Ticks the border is red after trouble he goes on leading through. */
export const ALARM_TICKS = TICK_RATE;
/** Why a lead ended when its player told him to stop, and when they sent him away. */
export const EE_TOLD = "you told him to stop";
export const EE_SENT = "you dismissed him";
const TURNED_OFF = "he is turned off on this server";
/** A manual order stays paused across a restart. */
const RESTARTED = "the server restarted";

export interface EeState {
  /** He is out beside the survivor. Saved. */
  out: boolean;
  /** The home box: its record's id, 0 for none, and where it stands. Saved. */
  carrier: number;
  boxes: number[];
  site?: HomeSite;
  queue: Assignment[];
  policy?: EePolicy;
  pads?: { pid: number; team: number; safe: boolean }[];
  directory?: EePilot["directory"];
  packup?: EePilot["packup"];
  listed?: Map<number, number>;
  active?: boolean;
  resumeAfterUpdate?: boolean;
  /** The tick his player's page went while he worked (Work.dropped). Not saved: a restart forgets it. */
  droppedAt?: number;
  manual?: Assignment[];
  paused?: Assignment;
  cooking?: Assignment;
  /** Jobs set aside while a station works on them, each taken up again when it is due. */
  aside?: Assignment[];
  stage?: string;
  failures?: { key: string; why: string; tick: number }[];
  anchored?: boolean;
  engram?: "ask" | "auto" | "never";
  proposal?: { order: Assignment; add: boolean; ids: number[]; words: string; resume: boolean };
  note: string;
  home: number;
  homeX: number;
  homeZ: number;
  /** The job that runs, or null (server/ee/jobs.ts). */
  job: Job | null;
  /** Of the job that runs, or of the last: its kind (EE_JOB_), the trips made and the items stored. Saved. */
  jobKind: number;
  trips: number;
  stored: number;
  /** Why the last job ended, and the tick: while one runs, "" and the tick of its last trip. Saved. */
  jobWhy: string;
  jobAt: number;
  /** He leads the body on a trip asked of him. */
  leading: boolean;
  /** What he is doing, as the chip says it. */
  doing: string;
  /** How his last lead ended (EE_END_), why in words, and the tick. */
  ended: number;
  why: string;
  endedAt: number;
  /** How the lead he is about to end himself ends, or -1. */
  ending: number;
  /** The tick trouble came that he leads on through: the border is red for ALARM_TICKS from it. */
  alarmAt: number;
  /** Changes with what the owner is told (OWN_EE). */
  decision?: string;
  rev: number;
  /** Lines he has said, and the tick of the last. */
  said: number;
  saidAt: number;
}

export const EE = part<EeState>(() => ({
  out: false, queue: [], note: "", carrier: 0, boxes: [], home: 0, homeX: 0, homeZ: 0, job: null, jobKind: EE_JOB_NONE, trips: 0, stored: 0, jobWhy: "", jobAt: 0,
  leading: false, doing: "", ended: EE_END_OWN, why: "", endedAt: 0, ending: -1, alarmAt: -ALARM_TICKS, rev: 0, said: 0, saidAt: -EE_QUIET_TICKS,
}));

const SAVED_OUT = 1, SAVED_HOME = 2, SAVED_JOB = 4, SAVED_WORK = 8, SAVED_SITE = 16, SAVED_AUTO = 32, SAVED_NEVER = 64, SAVED_ANCHOR = 128;
const SAVED_ASK = SAVED_AUTO | SAVED_NEVER;

// References into the content registry change with the save's dictionary.
function remap(a: Assignment, table: Uint16Array): Assignment {
  function convert(t: ProductionTask): ProductionTask {
    const task = { ...t, stores: undefined, opened: undefined, approved: undefined, item: table[t.item] ?? 0 };
    if (task.pending) task.pending = { ...task.pending, item: table[task.pending.item] ?? 0 };
    return task;
  }
  const stack = ([item, n]: [number, number]): [number, number] => [table[item] ?? 0, n];
  const cargo = a.cargo?.map(stack).filter(([item]) => item !== 0);
  const relay = a.relay && { ...a.relay, stacks: a.relay.stacks.map(stack) };
  return readHints({ ...a, approved: undefined, y: a.y ?? undefined, task: a.task && convert(a.task), house: a.house && convert(a.house), tools: a.tools?.map(convert), cargo, relay });
}

function inProgress(st: EeState, a: Assignment): Assignment {
  return a === st.queue[0] && st.job && !st.job.options.returnAt && (!st.job.options.bag || st.job.options.sweep) ? { ...a, cargo: [...pending(st.job)] } : a;
}

saved({
  name: "ee_autopilot",
  has(rec) {
    const st = rec.part(EE);
    return !!(st?.policy || st?.paused || st?.active || st?.pads?.length);
  },
  write(rec, w, to) {
    const st = rec.part(EE)!;
    const policy = st.policy ?? EE_DEFAULTS;
    writePolicy(w, policy, true);
    w.varint(st.pads?.length ?? 0);
    for (const p of st.pads ?? []) {
      w.uint53(p.pid);
      w.uint53(p.team);
      w.bool(p.safe);
    }
    const a = resumable(st);
    const task = a && st.active ? inProgress(st, a) : a;
    w.bool(!!task);
    if (task) w.string(JSON.stringify(remap(task, to.toSaved)));
    const aside = !!st.aside?.length;
    // The switch for collecting cars rides in the same byte, and only where it is not as the one for driving them.
    const collects = policy.collect === policy.car ? 0 : policy.collect ? 6 : 2, more = policy.drops || !!collects || !!st.cooking || aside;
    if (st.resumeAfterUpdate || more) w.u8(st.resumeAfterUpdate ? 1 : 0);
    if (more) w.u8((policy.drops ? 1 : 0) | collects);
    // An empty text stands for no cooking batch when jobs set aside follow it.
    if (st.cooking || aside) w.string(st.cooking ? JSON.stringify(remap(st.cooking, to.toSaved)) : "");
    if (aside) w.string(JSON.stringify(st.aside!.map(job => remap(job, to.toSaved))));
  },
  read(rec, r, from) {
    const st = rec.own(EE), policy = readPolicy(r, true);
    if (!policy) {
      from.refused = true;
      return;
    }
    st.policy = policy;
    const count = r.varint();
    if (count > EE_PAD_MARKS) {
      from.refused = true;
      return;
    }
    st.pads = Array.from({ length: count }, () => ({ pid: r.uint53(), team: r.uint53(), safe: r.bool() }));
    st.rev = 1;
    if (r.bool()) {
      try {
        const a: unknown = JSON.parse(r.string(32768));
        if (!savedInterruption(a)) {
          if (validOrder(a) && a.auto) st.paused = remap(a, from.toRuntime);
          else from.refused = true;
        }
      } catch {
        from.refused = true;
      }
    }
    // Older records end with at most seven padding bits.
    if (r.remainingBits >= 8 && r.u8() === 1) st.resumeAfterUpdate = true;
    if (r.remainingBits >= 8) {
      const bits = r.u8();
      policy.drops = (bits & 1) !== 0;
      if (bits & 2) policy.collect = (bits & 4) !== 0;
    }
    if (r.remainingBits >= 8) {
      try {
        const text = r.string(32768), a: unknown = text ? JSON.parse(text) : undefined;
        if (text) {
          if (validOrder(a) && a.mode === "stock" && a.auto === "meals" && a.item === "core:meat_cooked" && a.task?.pending?.fired) {
            st.cooking = remap(a, from.toRuntime);
          } else from.refused = true;
        }
        if (r.remainingBits >= 8) {
          const list: unknown = JSON.parse(r.string(131072));
          if (Array.isArray(list) && list.every(job => validOrder(job) && !!job.auto)) st.aside = list.map(job => remap(job as Assignment, from.toRuntime));
          else from.refused = true;
        }
      } catch {
        from.refused = true;
      }
    }
  },
});

saved({
  name: "sir_ee",
  has: (rec) => {
    const st = rec.part(EE);
    return !!st && (st.out || !!st.anchored || !!st.engram || !!st.site || st.queue.length > 0 || st.carrier !== 0 || st.home !== 0 || st.jobKind !== EE_JOB_NONE);
  },
  write(rec, w, to) {
    const st = rec.part(EE)!;
    const queue = playerOrders(st);
    const work = queue.length > 0 || st.carrier !== 0;
    const policy = st.engram === "auto" ? SAVED_AUTO : st.engram === "never" ? SAVED_NEVER : st.engram === "ask" ? SAVED_ASK : 0;
    const home = st.home !== 0 || st.anchored;
    w.u8(policy | (st.anchored ? SAVED_ANCHOR : 0) | (st.site ? SAVED_SITE : 0) | (work ? SAVED_WORK : 0) | (st.out ? SAVED_OUT : 0) | (home ? SAVED_HOME : 0) | (st.jobKind !== EE_JOB_NONE ? SAVED_JOB : 0));
    if (home) {
      w.uint53(st.home);
      w.f32(st.homeX);
      w.f32(st.homeZ);
    }
    if (st.jobKind !== EE_JOB_NONE) {
      w.u8(st.jobKind);
      const unloading = st.job?.moved ?? 0;
      w.varint(st.trips + (unloading > 0 ? 1 : 0));
      w.varint(st.stored + unloading);
      w.uint53(st.jobAt);
      w.string(st.jobWhy);
    }
    if (work) {
      w.uint53(st.carrier);
      const orders = queue.map((a, i) => {
        if (!i && !st.active) a = inProgress(st, a);
        return remap(a, to.toSaved);
      });
      w.string(JSON.stringify(orders));
    }
    if (st.site) w.string(JSON.stringify(st.site));
  },
  read(rec, r, from) {
    const st = rec.own(EE), has = r.u8();
    if ((has & SAVED_ASK) === SAVED_ASK) st.engram = "ask";
    else if (has & SAVED_AUTO) st.engram = "auto";
    else if (has & SAVED_NEVER) st.engram = "never";
    if (has & SAVED_ANCHOR) st.anchored = true;
    st.out = (has & SAVED_OUT) !== 0;
    if ((has & SAVED_HOME) !== 0) {
      st.home = r.uint53();
      st.homeX = r.f32();
      st.homeZ = r.f32();
    }
    if ((has & SAVED_JOB) !== 0) {
      st.jobKind = r.u8();
      st.trips = r.varint();
      st.stored = r.varint();
      st.jobAt = r.uint53();
      st.jobWhy = r.string(EE_WHY_BYTES) || RESTARTED;
    }
    if ((has & SAVED_WORK) !== 0) {
      st.carrier = r.uint53();
      const raw = r.string(32768);
      if (r.overflow) return;
      try {
        const list: unknown = JSON.parse(raw);
        const queue = Array.isArray(list) && list.filter(a => !savedInterruption(a));
        if (!queue || queue.length > EE_QUEUE_MAX || !queue.every(validOrder)) {
          from.refused = true;
          return;
        }
        st.queue = queue.map(a => remap(a, from.toRuntime));
      } catch {
        from.refused = true;
        return;
      }
      if (st.queue.length) st.note = "Paused after restart";
    }
    if ((has & SAVED_SITE) !== 0) {
      try {
        const site: unknown = JSON.parse(r.string(16384));
        if (!validSite(site)) {
          from.refused = true;
          return;
        }
        st.site = site;
        st.boxes = site.boxes;
      } catch {
        from.refused = true;
        return;
      }
    }
    if (st.queue.some(a => a.house) && !st.site) from.refused = true;
    st.rev = 1;
  },
  rebase(rec, delta) {
    const st = rec.part(EE);
    if (!st) return;
    st.jobAt = moved(st.jobAt, delta);
    if (st.site?.pen?.restUntil) st.site.pen.restUntil = moved(st.site.pen.restUntil, delta);
    for (const a of st.paused ? [...st.queue, st.paused] : st.queue) {
      for (const task of [a.task, a.house, ...a.tools ?? []]) {
        if (task?.pending) task.pending.until = moved(task.pending.until, delta);
      }
    }
  },
});

/** What his jobs ask of him and he of them (server/ee/jobs.ts), set once they are made. */
export interface EeJobs {
  /** His jobs' turn in the tick. */
  step(tick: number): void;
  /** A setting changed: with jobs off, those that run end. */
  settings(): void;
  /** A trip of `c`'s ended. Whether it was a job's, which then goes on or stops by it. */
  tripped(c: Client, arrived: boolean, why: string): boolean;
  /** `c`'s lead ended for `why`: its job is over, and this is what he says of it. Null where it had none. */
  over(c: Client, why: string): JobEnd | null;
}

/** His care for a survivor he leads (server/ee/care.ts), set once it is made. */
export interface EeCare {
  /** Its turn in the tick. */
  step(tick: number): void;
  /** He leads `c` from now, or on a new order. */
  began(c: Client): void;
  busy(c: Client): boolean;
  canSupply?(c: Client, item: number): boolean;
  supply?(c: Client, item: number): boolean;
  unsafe(c: Client, x: number, z: number): boolean;
  unsafeLeg(c: Client, x: number, z: number, tx: number, tz: number, escaping: boolean): boolean;
  /** A trip of `c`'s ended. Whether it was one he took it to safety by, whose lead then ends. */
  tripped(c: Client, arrived: boolean, why: string): boolean;
  /** A retreat may have a final report. */
  over(c: Client, why: string): JobEnd | null;
  /** A door he opened for `c` is left open, and why in his words. Whether he should say so. */
  doorLeft(c: Client): boolean;
}

export interface EeContext {
  readonly world: ServerWorld;
  readonly game: GameServer;
  readonly records: Records;
  readonly chat: Chat;
  readonly led: Led;
  /** The setting (SirEE), and a number that changes when any setting does. */
  allowed(): boolean;
  settings(): number;
}

/** Whether his suit flies him on his trips: a home past wood, the suit not forbidden him, and its cuirass on him. */
export function flies(world: ServerWorld, c: Client, st: EeState | undefined): boolean {
  return !!st?.site?.finished && st.site.finished !== "wood" && st.policy?.suit !== false &&
    c.ent >= 0 && !!(world.ents.jetGear[c.ent]! & JET_CUIRASS);
}

/**
 * Metres from home he goes to prey he knows of: farther where his suit flies him than on foot. One figure for the trap,
 * the tame and the hunt, so that none of them is fenced nearer than he gets in a few minutes.
 */
export function preyReach(world: ServerWorld, tune: Tune, c: Client, st: EeState | undefined): number {
  return flies(world, c, st) ? Math.max(tune.PreyFlyMetres, tune.PreyFarMetres) : tune.PreyFarMetres;
}

export class Ee {
  private readonly ctx: EeContext;
  /** Lines waiting for the tick's end, so a command's answer comes before what he says of it. */
  private readonly who: Client[] = [];
  private readonly what: string[] = [];
  private seen: number;
  /** His jobs, and his care for whom he leads, once the host has made them. */
  jobs: EeJobs | null = null;
  work: Work | null = null;
  care: EeCare | null = null;

  constructor(ctx: EeContext) {
    this.ctx = ctx;
    this.seen = ctx.settings();
    ctx.led.onTrip.on((c, arrived, why) => this.tripped(c, arrived, why));
    ctx.led.onEnd.on((c, why) => this.ended(c, why));
    ctx.led.onDoorLeft.on((c, why) => {
      if (this.care?.doorLeft(c)) this.speak(c, SAY_DOOR, why);
    });
    ctx.game.own.add<number>({
      kind: OWN_EE,
      unsent: 0,
      version: (_c, rec) => {
        const s = rec.part(EE);
        return s?.rev && s.active && s.leading && ctx.led.progress(_c) !== null
          ? s.rev + 0x100000 * (1 + Math.floor(ctx.world.tick / TICK_RATE)) : s?.rev ?? 0;
      },
      write: (w, c, rec) => this.write(w, rec.part(EE)!, c, rec),
    });
  }

  /** What is kept of him for `c`'s survivor, or undefined where he was never called. */
  state(c: Client): EeState | undefined {
    return this.ctx.records.byPid.get(c.pid)?.part(EE);
  }

  // The waiting page closes its socket before the last save.
  prepareRestart(): void {
    for (const c of this.ctx.game.clients) {
      if (!c?.active || c.closed) continue;
      const st = this.state(c);
      if (!st?.active || !st.out || st.resumeAfterUpdate) continue;
      st.resumeAfterUpdate = true;
      this.touch(c);
    }
  }

  returned(c: Client): void {
    const st = this.state(c);
    if (!st) return;
    // A page that dropped while he worked and is back within minutes: he goes on, as after a restart of the server.
    // Back later than that its player had gone, and finds him paused where he was left.
    const dropped = st.droppedAt !== undefined && this.ctx.world.tick - st.droppedAt <= DROP_RESUME_TICKS;
    delete st.droppedAt;
    if (!st.resumeAfterUpdate && !dropped) return;
    delete st.resumeAfterUpdate;
    this.touch(c);
    if (st.out && !st.active && this.ctx.allowed()) this.work?.returned(c, st);
  }

  safeTrip(c: Client, x: number, z: number, pads = true): boolean {
    // Direct source checks only. Leave manual orders, local errands and return travel alone.
    if (!pads) {
      const me = this.ctx.records.byPid.get(c.pid), st = me?.part(EE);
      if (me && st?.active && st.site && (!st.queue.length || st.queue[0]?.auto) &&
          retracing(this.ctx.world, me, st.site, x, z)) return false;
    }
    return !this.care?.unsafe(c, x, z) || pads && this.ctx.led.safeByPad(c, x, z);
  }

  /** Brings him out beside `c`'s survivor. "" or why not, in words. */
  call(c: Client): string {
    const rec = this.ctx.records.byPid.get(c.pid);
    if (!rec) return "you have no survivor";
    if (!this.ctx.allowed()) return "Sir. EE is turned off on this server";
    const st = rec.own(EE);
    if (st.out) return "Sir. EE is with you already";
    this.show(c, rec, st, true);
    return this.say(c, st, SAY_CALLED) ? "" : "Sir. EE is with you";
  }

  /** Sends him away, ending a lead of his. "" or why not, in words. */
  dismiss(c: Client): string {
    const rec = this.ctx.records.byPid.get(c.pid), st = rec?.part(EE);
    if (!rec || !st?.out) return "Sir. EE is not with you";
    this.work?.cancelWait(c);
    this.ctx.led.release(c, EE_SENT);
    this.say(c, st, SAY_DISMISSED);
    this.show(c, rec, st, false);
    return "";
  }

  /** A trip to `place` that `c` asked of him has begun: he is out, he leads, and he says where to. */
  leads(c: Client, place: string, spoken = place): void {
    const rec = this.ctx.records.byPid.get(c.pid);
    if (!rec) return;
    const st = rec.own(EE);
    this.sets(c, rec, st, `To ${place}`);
    this.say(c, st, SAY_OFF_TO, spoken);
  }

  /** A job of his for `c` has begun: he is out, he leads, the chip has `words`, and he says `occasion`'s line. */
  works(c: Client, words: string, occasion: number, word = ""): void {
    const rec = this.ctx.records.byPid.get(c.pid);
    if (!rec) return;
    const st = rec.own(EE);
    this.sets(c, rec, st, words);
    this.say(c, st, occasion, word);
  }

  /** What he is doing for `c` is now `words`: the owner is told where they changed. */
  doing(c: Client, words: string): void {
    const st = this.state(c);
    if (!st || st.doing === (words = fit(words))) return;
    st.doing = words;
    st.rev++;
  }

  /** Trouble he leads `c` on through: the chip has `words`, and the border is red for a moment. */
  alarm(c: Client, words: string): void {
    const st = this.state(c);
    if (!st) return;
    st.doing = fit(words);
    st.alarmAt = this.ctx.world.tick;
    st.rev++;
  }

  /** The red moment is over: the owner is told again. */
  calm(c: Client): void {
    const st = this.state(c);
    if (!st) return;
    st.alarmAt = -ALARM_TICKS;
    st.rev++;
  }

  /** Urgent reports skip the usual pause between remarks. */
  speak(c: Client, occasion: number, word = "", tail = ""): void {
    const st = this.state(c);
    if (st) this.say(c, st, occasion, word, tail);
  }

  /** Something the owner is told of him changed, and it is kept: his home box, a trip counted. */
  touch(c: Client): void {
    const rec = this.ctx.records.byPid.get(c.pid), st = rec?.part(EE);
    if (!rec || !st) return;
    st.rev++;
    this.ctx.records.dirty.add(rec.pid);
  }

  private sets(c: Client, rec: EntityRecord, st: EeState, words: string): void {
    st.leading = true;
    st.alarmAt = -ALARM_TICKS;
    st.ending = -1;
    st.doing = fit(words);
    st.ended = EE_END_OWN;
    st.why = "";
    this.show(c, rec, st, true);
    this.care?.began(c);
  }

  /** Ends a lead because its player said so. */
  stop(c: Client): void {
    this.work?.cancelWait(c);
    this.ctx.led.release(c, EE_TOLD);
  }

  /** Once a tick: a change of the settings is looked at, his jobs have their turn, and the lines of this tick are said. */
  step(tick: number): void {
    const now = this.ctx.settings();
    if (now !== this.seen) {
      this.seen = now;
      for (const c of this.ctx.game.clients) {
        if (!c) continue;
        const st = this.state(c);
        if (st?.proposal || st?.queue.some(a => a.approved)) this.work?.revoke(c);
      }
      if (!this.ctx.allowed()) this.retire();
      else this.jobs?.settings();
    }
    this.jobs?.step(tick);
    this.care?.step(tick);
    this.work?.step(tick);
    if (this.who.length > 0) this.flush();
  }

  /** Jobs and retreats handle their own arrivals. */
  private tripped(c: Client, arrived: boolean, why: string): void {
    if (this.jobs?.tripped(c, arrived, why) || this.care?.tripped(c, arrived, why) || this.work?.tripped(c, arrived, why)) return;
    const st = this.state(c);
    if (st?.leading) {
      st.ending = arrived ? EE_END_ARRIVED : EE_END_STOPPED;
      this.say(c, st, arrived ? SAY_ARRIVED : SAY_BLOCKED, inHisWords(why));
    }
    this.ctx.led.release(c, arrived ? "arrived" : why);
  }

  /** A lead ended: the body is its player's again, and the owner is told how it ended. */
  private ended(c: Client, why: string): void {
    const rec = this.ctx.records.byPid.get(c.pid), st = rec?.part(EE);
    if (!rec || !st?.leading) return;
    this.work?.ended(c, why);
    // A retreat keeps the report for the job it interrupted.
    const job = this.care?.over(c, why) ?? this.jobs?.over(c, why) ?? null;
    const own = why === LED_TOOK || why === EE_TOLD || why === EE_SENT;
    st.ended = st.ending >= 0 ? st.ending : own ? EE_END_OWN : EE_END_STOPPED;
    st.why = st.ended === EE_END_STOPPED ? fitBytes(why, EE_WHY_BYTES) : "";
    st.endedAt = this.ctx.world.tick;
    st.ending = -1;
    st.leading = false;
    st.doing = "";
    if (!this.ctx.allowed()) {
      // The setting went off under him: he says so and is put away.
      st.why = TURNED_OFF;
      if (job) st.jobWhy = TURNED_OFF;
      this.say(c, st, SAY_SETTING, "", job?.tail);
      this.show(c, rec, st, false);
      return;
    }
    if (job) this.say(c, st, job.occasion, job.word, job.tail);
    else if (why === LED_TOOK || why === EE_TOLD) this.say(c, st, SAY_YOURS);
    this.show(c, rec, st, st.out);
  }

  /** A body was made for `c` and given its record (server/host.ts): one whose companion is out wears his bit from its first snapshot. */
  embody(c: Client): void {
    const rec = this.ctx.records.byPid.get(c.pid), st = rec?.part(EE);
    if (!rec || !st?.out) return;
    this.show(c, rec, st, this.ctx.allowed());
  }

  /** The setting went off: every companion that is out says so and is put away. One that leads goes as its lead ends. */
  private retire(): void {
    for (const c of this.ctx.game.clients) {
      if (!c?.active) continue;
      const rec = this.ctx.records.byPid.get(c.pid), st = rec?.part(EE);
      if (!rec || !st?.out || st.leading) continue;
      this.say(c, st, SAY_SETTING);
      this.show(c, rec, st, false);
    }
  }

  /** Sets whether he is out, brings the body's cue bits up to date with that and with whether he leads, and has the owner told. */
  private show(c: Client, rec: EntityRecord, st: EeState, out: boolean): void {
    if (st.out !== out) {
      st.out = out;
      this.ctx.records.dirty.add(rec.pid);
    }
    st.rev++;
    const world = this.ctx.world, ents = world.ents, e = c.ent;
    if (e < 0) return;
    const word = ((ents.cue[e]! & ~(CUE_EE_OUT | CUE_EE_LEADS)) | (st.out ? CUE_EE_OUT : 0) | (st.leading ? CUE_EE_LEADS : 0)) >>> 0;
    if (word === ents.cue[e]) return;
    ents.cue[e] = word;
    world.history.cued(e);
  }

  /** He says one of `occasion`'s lines, unless he spoke too lately for one that can wait. Whether he said it. `tail` follows it whole. */
  private say(c: Client, st: EeState, occasion: number, word = "", tail = ""): boolean {
    const tick = this.ctx.world.tick;
    if (!URGENT[occasion] && tick - st.saidAt < EE_QUIET_TICKS) return false;
    const line = lineOf(occasion, pick(occasion, c.pid, st.said), word);
    this.who.push(c);
    // A chat line has a longest: his words are cut for the tail, not the tail for his words.
    this.what.push(tail === "" ? line : `${line.slice(0, Math.max(0, MAX_CHAT_CHARS - tail.length - 1)).trimEnd()} ${tail}`.trimStart());
    st.said++;
    st.saidAt = tick;
    return true;
  }

  /** Says the lines kept this tick: over the survivor for those within EE_RANGE of it, and to its player alone where it has no body. */
  private flush(): void {
    const { chat, game, world } = this.ctx, ents = world.ents;
    for (let i = 0; i < this.who.length; i++) {
      const c = this.who[i]!, e = c.ent;
      if (c.closed) continue;
      if (e >= 0 && (ents.flags[e]! & F_ALIVE) !== 0) chat.npcSay(EE_NAME, ents.x[e]!, ents.y[e]!, ents.z[e]!, this.what[i]!, EE_RANGE, e, true);
      else game.sendChat(c, TEXT_LOCAL, chat.format(EE_NAME, TEXT_LOCAL, this.what[i]!));
    }
    this.who.length = this.what.length = 0;
  }

  private write(w: BitWriter, st: EeState, c: Client, rec: EntityRecord): void {
    const tick = this.ctx.world.tick, told = st.ended !== EE_END_OWN && tick - st.endedAt < WHY_TICKS;
    // An alarm shares the stop signal while the lead stays active.
    const alarm = st.leading && tick - st.alarmAt < ALARM_TICKS;
    w.bits((st.out ? 1 : 0) | (st.leading ? 2 : 0) | ((alarm ? EE_END_STOPPED : told ? st.ended : 0) << 2), 4);
    w.bits(st.jobKind, 4);
    w.string(st.doing);
    w.string(told ? st.why : "");
    // From here, on a byte's edge, his page reads once its late code has come.
    const job = st.jobKind === EE_JOB_NONE ? null : { kind: st.jobKind, runs: st.job !== null, trips: st.trips, stored: st.stored, ago: Math.max(0, Math.floor((tick - st.jobAt) / TICK_RATE)), why: st.jobWhy };
    writeEeNews(w, job, !st.home && !st.anchored ? null : { x: st.homeX, z: st.homeZ }, this.work?.news(st), {
      policy: st.policy ?? EE_DEFAULTS, active: !!st.active, stage: st.stage ?? "",
      directory: st.directory,
      packup: st.packup,
      guide: guide(this.ctx.world, this.ctx.led, rec, c, st),
      failures: st.failures?.map(f => fitBytes(f.key + " · " + f.why, EE_LABEL_BYTES)),
    });
  }
}

/** What he is doing, cut to what the chip and the wire take. */
function fit(words: string): string {
  return fitBytes([...words].slice(0, DOING_MOST).join(""), EE_DOING_BYTES);
}
