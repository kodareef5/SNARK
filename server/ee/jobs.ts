// Sir. EE's jobs (planning/workstreams/sir-ee.md). A job is data: a kind, a site, the home box, what is kept, and counts.
// One machine works every kind. The first kind is the wood run: to the site, chop to four fifths of a load, home to the
// box, store, and again. He presses the keys a player has, on the led body (server/led.ts): the swing is the player's
// swing, the box opens by the use key, and a stack moves by the rule CMD_MOVE obeys. A job has its turn where a trip of
// it ends, where a swing of it lands, and once a second. A player with no job costs nothing.

import type { ItemDef } from "../../shared/content/defs.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { fitBytes } from "../../shared/net/codec.ts";
import { EE_JOB_WOOD } from "../../shared/net/ee.ts";
import { BOX_OPEN, BOX_SELF, EE_WHY_BYTES, MOVE_AUTO, RESULT_FULL, RESULT_OK } from "../../shared/net/protocol.ts";
import { BTN_PRIMARY, stanceEye } from "../../shared/sim/character.ts";
import { FLAG_BLUEPRINT, HOTBAR_SLOTS } from "../../shared/sim/items.ts";
import { HIT_NODE, castWorld, rayHit } from "../../shared/world/ray.ts";
import type { Client } from "../game.ts";
import type { Gathered, Harvest } from "../harvest.ts";
import type { Items } from "../items.ts";
import { LED_TOOK, type Led } from "../led.ts";
import { DID_STRIKE } from "../players.ts";
import type { EntityRecord, Records } from "../records.ts";
import type { ServerWorld } from "../world.ts";
import { EE, EE_SENT, EE_TOLD, type Ee, type EeJobs, type EeState } from "./ee.ts";
import { SAY_BAG_FULL, SAY_BLOCKED, SAY_BOX_FULL, SAY_CHOP, SAY_JOB_YOURS, SAY_NO_BOX, SAY_NO_JOBS, SAY_NO_TOOL, SAY_NO_TREE, SAY_STORED, inHisWords, tally } from "./lines.ts";

/** A kind of job. Stone or fiber is another row here, and no other code. */
export interface JobKind {
  /** Its number in OWN_EE and in a save (EE_JOB_). */
  readonly id: number;
  /** What he is asked for at the console. */
  readonly name: string;
  /** What Harvest.nearest finds for it, and the material its tool works (ToolFacet.on). */
  readonly gathers: Gathered;
  readonly tool: string;
  /** The items he stores, by id. The first is the one the chip counts. */
  readonly keeps: readonly string[];
  /** The chip's words: at work, where the work is, and what he carries home. */
  readonly doing: string;
  readonly place: string;
  readonly load: string;
  /** His lines (SAY_): setting off, none left to gather, and no tool left. */
  readonly sayOff: number;
  readonly sayNone: number;
  readonly sayNoTool: number;
  /** Why he stopped, in words, for none left to gather and for no tool left. */
  readonly none: string;
  readonly noTool: string;
}

export const JOB_KINDS: readonly JobKind[] = [
  {
    id: EE_JOB_WOOD, name: "wood", gathers: "wood", tool: "wood", keeps: ["core:wood", "core:thatch"],
    doing: "Chopping wood", place: "the trees", load: "wood",
    sayOff: SAY_CHOP, sayNone: SAY_NO_TREE, sayNoTool: SAY_NO_TOOL, none: "he found no tree to chop", noTool: "no wood tool is left",
  },
];

/** A job's steps: to the site, choosing a node, to the node, working it, to the home box, storing. */
export const JOB_OUT = 0, JOB_PICK = 1, JOB_NEAR = 2, JOB_WORK = 3, JOB_HOME = 4, JOB_STORE = 5;

/** Metres about a site he looks for a node within, as Cast's people do (server/cast/verbs/harvest.ts NODE_M). */
export const SITE_RADIUS = 45;
/** The share of what the survivor carries at which he goes home: the heavy mark is 0.85 (server/survival.ts). */
export const LOAD_SHARE = 0.8;
/** Stacks moved into the box in a tick, at the most. */
export const MOVES_A_TICK = 4;
/** An unload takes one second, including a pause before and after the moves. */
export const BOX_BEAT_TICKS = 6;
export const BOX_MOVE_TICKS = 18;
/** Looks that find no node, running, before the job ends, and the ticks between them. */
const NONE_MOST = 3;
const RETRY_TICKS = 3 * TICK_RATE;
/** Ticks a claim on a node lasts unless renewed, as Cast's verb keeps its own. */
const CLAIM_TICKS = 10 * TICK_RATE;
/** Ticks between a job's looks at how it stands. */
const LOOK_TICKS = TICK_RATE;
/** Ticks the attack button stays down after it was last pressed: a job that is gone lets go by itself. */
const HOLD_TICKS = 2 * LOOK_TICKS;
/** Swings that gain nothing before he steps in, and then before he gives the node up; ticks with no swing count as those. */
const IDLE_SWINGS = 4;
const IDLE_TICKS = 4 * TICK_RATE;
/** Metres from a site, and from the home box, that count as there. */
const SITE_REACH = 4;
const STORE_REACH = 1.5;
/** Metres out from where a swing meets a node that he walks to, and once he has stepped in. A trip ends a metre short. */
const STAND = 0.6;
const STEP_IN = -0.2;
/** Heights above a node's foot he looks for its shape at: the chest first. */
const AIM_HEIGHTS: readonly number[] = [1.2, 0.6, 1.8];
/** Metres into the shape he aims, so the look does not graze it. */
const AIM_INTO = 0.05;
/** Metres over which he runs to a node; nearer, he walks. */
const RUN_OVER = 8;
/** Presses of the use key at the home box before he gives up, and the ticks he waits on each. */
const USE_TRIES = 3;
const USE_TICKS = 10;

const BOX_FULL = "the box is full";
const NO_JOBS = "he takes no jobs on this server";
const REPLACED = "you gave him another order";

export interface Job {
  readonly kind: JobKind;
  readonly c: Client;
  readonly rec: EntityRecord;
  readonly st: EeState;
  /** The site. */
  readonly x: number;
  readonly z: number;
  /** What he stores, by content index. */
  readonly keep: readonly number[];
  /** A JOB_ step, and the tick of his next look. */
  step: number;
  wake: number;
  /** The node he works or walks to, chunk * 256 + slot, or -1. */
  node: number;
  /** Where a swing meets it, and the way out from there on the flat. */
  ax: number;
  ay: number;
  az: number;
  ux: number;
  uz: number;
  /** The hits it had left at his last swing, the swings since one gained, the tick of the last, and whether he has stepped in. */
  hits: number;
  idle: number;
  swungAt: number;
  near: boolean;
  /** Nodes given up on this job. */
  readonly gaveUp: number[];
  /** Looks that found no node, running. */
  none: number;
  /** Going home: how many of the first kept item he carries. */
  carried: number;
  /** At the box: presses of the use key, the bag slot he has come to, items moved, and whether a stack did not go, or was refused. */
  tries: number;
  slot: number;
  moved: number;
  stuck: boolean;
  refused: boolean;
  /** Track when unloading started and how many stacks are due. */
  opened: number;
  stacks: number;
  tried: number;
  /** His line for why it stopped (SAY_), -1 until it has, and the reason in words. */
  occasion: number;
  why: string;
}

/** What he says of a job that is over: his line's occasion, its word, and what the job did. */
export interface JobEnd {
  readonly occasion: number;
  readonly word: string;
  readonly tail: string;
}

export interface JobsContext {
  readonly world: ServerWorld;
  readonly records: Records;
  readonly items: Items;
  /** Null on a map where nothing grows. */
  readonly harvest: Harvest | null;
  readonly led: Led;
  readonly ee: Ee;
  /** The setting (SirEEJobs). */
  allowed(): boolean;
  /** The built piece `c`'s use key would act on by a look, or -1 (Containers.builtAhead). */
  builtAhead(c: Client, yaw: number, pitch: number): number;
  /** Whether `c` may open the box at `ref` now: its tribe's, unlocked, or its PIN given (Build.keeps). */
  mayOpen(c: Client, ref: number): boolean;
  /** The record of the built piece at `ref`, made where it had none (Fixtures.ensure). */
  boxAt(ref: number): EntityRecord;
  /** As CMD_MOVE, CMD_SELECT and CMD_CLOSE do for `c` (server/own.ts). */
  move(c: Client, fromBox: number, fromSlot: number, toBox: number, toSlot: number, count: number, expect: number): number;
  select(c: Client, slot: number): number;
  close(c: Client): void;
  /** Kilograms `rec` carries now, as its load counts them. */
  load(rec: EntityRecord): number;
}

export class Jobs implements EeJobs {
  private readonly ctx: JobsContext;
  private readonly list: Job[] = [];
  private readonly byClient = new Map<Client, Job>();
  /** Per node, who works it or walks to it and the tick he last said so: another's Sir. EE passes over it. */
  private readonly claims = new Map<number, { pid: number; t: number }>();

  constructor(ctx: JobsContext) {
    this.ctx = ctx;
  }

  /** Jobs that run. */
  get count(): number {
    return this.list.length;
  }

  /** The job `c` has, or null. */
  of(c: Client): Job | null {
    return this.byClient.get(c) ?? null;
  }

  /** The kind asked for by `name`, or null. */
  kind(name: string): JobKind | null {
    return JOB_KINDS.find((k) => k.name === name) ?? null;
  }

  /** Starts a job of `kind` for `c` about (x, z). "" or why not, in words. */
  begin(c: Client, kind: JobKind, x: number, z: number): string {
    const { world, records, led, ee, harvest } = this.ctx;
    const rec = records.byPid.get(c.pid);
    if (!rec || c.ent < 0) return "Sir. EE cannot work for you: you have no living body";
    if (!this.ctx.allowed()) return "Sir. EE takes no jobs on this server";
    if (!harvest) return "Sir. EE finds nothing to gather on this map";
    const st = rec.own(EE);
    if (st.home === 0) return "Sir. EE has no home box to store in: look at a storage box of yours and say ee box";
    const home = this.home(c, st);
    if (typeof home === "string") return `Sir. EE cannot work for you: ${home}; look at a storage box of yours and say ee box`;
    if (this.best(rec, kind) < 0) return `Sir. EE cannot work for you: you carry no tool for ${kind.load}`;
    this.drop(c, REPLACED);
    const refused = led.take(c);
    if (refused !== "") return `Sir. EE cannot lead you: ${refused}`;
    const keep = kind.keeps.map((id) => world.reg.index.get(id) ?? 0).filter((k) => k !== 0);
    const job: Job = {
      kind, c, rec, st, x, z, keep, step: JOB_OUT, wake: world.tick + LOOK_TICKS, node: -1, ax: 0, ay: 0, az: 0, ux: 0, uz: 1,
      hits: 0, idle: 0, swungAt: 0, near: false, gaveUp: [], none: 0, carried: 0, tries: 0, slot: 0, moved: 0, stuck: false, refused: false, opened: 0, stacks: 0, tried: 0, occasion: -1, why: "",
    };
    this.list.push(job);
    this.byClient.set(c, job);
    st.job = job;
    st.jobKind = kind.id;
    st.trips = st.stored = 0;
    st.jobWhy = "";
    st.jobAt = world.tick;
    records.dirty.add(rec.pid);
    ee.works(c, this.words(job), kind.sayOff);
    this.out(job);
    return "";
  }

  /** Ends `c`'s job, not its lead, where another order takes its place. He says nothing of it. */
  drop(c: Client, why: string): void {
    const job = this.byClient.get(c);
    if (!job) return;
    this.ctx.led.halt(c);
    this.finish(job, why);
  }

  /** Makes the storage box `c` looks at, by `yaw` and `pitch`, its home box. Its record, or why not in words. */
  setHome(c: Client, yaw: number, pitch: number): EntityRecord | string {
    const rec = this.ctx.records.byPid.get(c.pid);
    if (!rec || c.ent < 0) return "you have no living body";
    const ref = this.ctx.builtAhead(c, yaw, pitch);
    if (ref < 0) return "look at a storage box from within reach";
    if (!this.isBox(this.kindAt(ref))) return "that is no storage box";
    if (!this.ctx.mayOpen(c, ref)) return "that box is locked, and not yours to open";
    const box = this.ctx.boxAt(ref), st = rec.own(EE);
    st.home = box.pid;
    st.homeX = box.x;
    st.homeZ = box.z;
    this.ctx.ee.touch(c);
    return box;
  }

  /** `c`'s home box as it stands now: its record, or what is wrong with it in words. Asked at each use of it. */
  home(c: Client, st: EeState): EntityRecord | string {
    const box = st.home === 0 ? undefined : this.ctx.records.byPid.get(st.home);
    if (!box || box.at < 0) return "the home box is gone";
    if (!this.isBox(this.kindAt(box.at))) return "the home box is no longer a box";
    if (!this.ctx.mayOpen(c, box.at)) return "the home box is no longer yours to open";
    return box;
  }

  /** A job's turn: a swing of it that landed this tick, each tick at the box, and else a look once a second. */
  step(tick: number): void {
    const list = this.list;
    for (let i = list.length - 1; i >= 0; i--) {
      const job = list[i]!;
      if (job.step === JOB_STORE) this.storing(job, tick);
      else if (job.step === JOB_WORK && (job.c.did & DID_STRIKE) !== 0) this.struck(job, tick);
      else if (tick >= job.wake) this.look(job, tick);
    }
  }

  settings(): void {
    if (this.ctx.allowed()) return;
    for (let i = this.list.length - 1; i >= 0; i--) this.stop(this.list[i]!, SAY_NO_JOBS, NO_JOBS);
  }

  tripped(c: Client, arrived: boolean, why: string): boolean {
    const job = this.byClient.get(c);
    if (!job) return false;
    if (job.step === JOB_NEAR) arrived ? this.work(job) : this.giveUp(job);
    else if (!arrived) this.stop(job, SAY_BLOCKED, why);
    else if (job.step === JOB_OUT) this.pick(job);
    else if (job.step === JOB_HOME) this.arrive(job);
    return true;
  }

  over(c: Client, why: string): JobEnd | null {
    const job = this.byClient.get(c);
    if (!job) return null;
    // Ended from outside: by its player, or by what became of the body.
    if (job.occasion < 0) {
      job.occasion = why === LED_TOOK || why === EE_TOLD || why === EE_SENT ? SAY_JOB_YOURS : SAY_BLOCKED;
      job.why = why;
    }
    this.finish(job, job.why);
    return { occasion: job.occasion, word: inHisWords(job.why), tail: tally(job.st.trips, job.st.stored) };
  }

  /** Ends the job and its lead: `why` in words, and `occasion` his line for it. */
  private stop(job: Job, occasion: number, why: string): void {
    job.occasion = occasion;
    job.why = why;
    this.ctx.led.release(job.c, why);
    // A lead that was gone already told nobody.
    if (job.st.job === job) this.finish(job, why);
  }

  /** The job is over: its node is let go, a box he opened is shut, and why is kept with what it did. */
  private finish(job: Job, why: string): void {
    const i = this.list.indexOf(job), st = job.st;
    if (i < 0) return;
    this.list.splice(i, 1);
    this.byClient.delete(job.c);
    this.unclaim(job);
    if (job.step === JOB_STORE) {
      if (job.c.open !== 0 && job.c.open === st.home) this.ctx.close(job.c);
      this.countLoad(job);
    }
    st.job = null;
    st.jobWhy = fitBytes(why, EE_WHY_BYTES);
    st.jobAt = this.ctx.world.tick;
    this.ctx.ee.touch(job.c);
  }

  /** The chip's words for the step he is on. */
  private words(job: Job): string {
    const k = job.kind, trip = job.st.trips + 1;
    return job.step === JOB_OUT ? `To ${k.place} · trip ${trip}` : job.step >= JOB_HOME ? `Carrying ${job.carried.toLocaleString("en-US")} ${k.load} home` : `${k.doing} · trip ${trip}`;
  }

  private enter(job: Job, step: number): void {
    job.step = step;
    this.ctx.ee.doing(job.c, this.words(job));
  }

  /** Sets off on a trip of the job, running, and in the suit where that is ready. False once the job stopped for it. */
  private go(job: Job, x: number, y: number, z: number, reach: number): boolean {
    const why = this.ctx.led.go(job.c, x, y, z, { run: true, reach, fly: true });
    if (why !== "") this.stop(job, SAY_BLOCKED, why);
    return why === "";
  }

  /** To the site, or to work at once where he stands in it. */
  private out(job: Job): void {
    const ents = this.ctx.world.ents, e = job.c.ent;
    this.enter(job, JOB_OUT);
    if (Math.hypot(ents.x[e]! - job.x, ents.z[e]! - job.z) <= SITE_REACH) this.pick(job);
    else this.go(job, job.x, NaN, job.z, SITE_REACH);
  }

  /** Chooses the nearest node to the site that stands, that no other Sir. EE has, and that he has not given up; and sets off for it. */
  private pick(job: Job): void {
    const { world, led } = this.ctx, harvest = this.ctx.harvest!, tick = world.tick;
    this.unclaim(job);
    led.halt(job.c);
    this.enter(job, JOB_PICK);
    job.wake = tick + LOOK_TICKS;
    if (this.full(job)) return this.homeward(job);
    if (this.best(job.rec, job.kind) < 0) return this.stop(job, job.kind.sayNoTool, job.kind.noTool);
    const pid = job.rec.pid, claims = this.claims, gave = job.gaveUp, stale = tick - CLAIM_TICKS;
    const skip = (key: number): boolean => {
      const held = claims.get(key);
      return (held !== undefined && held.pid !== pid && held.t > stale) || gave.includes(key);
    };
    for (;;) {
      const key = harvest.nearest(job.x, job.z, SITE_RADIUS, job.kind.gathers, skip);
      if (key < 0) {
        if (++job.none >= NONE_MOST) this.stop(job, job.kind.sayNone, job.kind.none);
        else job.wake = tick + RETRY_TICKS;
        return;
      }
      job.node = key;
      if (this.aim(job)) break;
      gave.push(key);
    }
    job.none = 0;
    claims.set(job.node, { pid, t: tick });
    this.approach(job, false);
  }

  /** Walks to where a swing reaches the node, on the side found for it; `near`, a step further in. */
  private approach(job: Job, near: boolean): void {
    const ents = this.ctx.world.ents, e = job.c.ent, off = near ? STEP_IN : STAND;
    const x = job.ax + job.ux * off, z = job.az + job.uz * off;
    job.near = near;
    job.idle = 0;
    this.enter(job, JOB_NEAR);
    const why = this.ctx.led.go(job.c, x, NaN, z, { run: Math.hypot(ents.x[e]! - x, ents.z[e]! - z) > RUN_OVER, reach: 1 });
    if (why !== "") this.stop(job, SAY_BLOCKED, why);
  }

  /**
   * Finds where a level look meets the node's shape: from the side the body is on, else from a quarter turn on, and at
   * the chest first. Fills the point (ax, ay, az) and the way out from it (ux, uz). False where none meets it.
   */
  private aim(job: Job): boolean {
    const world = this.ctx.world, ents = world.ents, e = job.c.ent, field = this.ctx.harvest!.field;
    const chunk = job.node >> 8, slot = job.node & 255, t = field.store.chunks[chunk];
    if (!t) return false;
    const nx = t.x[slot]!, ny = t.y[slot]!, nz = t.z[slot]!, form = t.kind[slot]!, ref = chunk * 65536 + slot;
    // From outside its shape, however it is turned.
    const far = Math.hypot(field.forms.halfX[form]!, field.forms.halfZ[form]!) + 1;
    let ux = ents.x[e]! - nx, uz = ents.z[e]! - nz;
    const d = Math.hypot(ux, uz);
    if (d < 1e-3) (ux = 0), (uz = 1);
    else (ux /= d), (uz /= d);
    for (let turn = 0; turn < 4; turn++) {
      for (const h of AIM_HEIGHTS) {
        if (castWorld(world, nx + ux * far, ny + h, nz + uz * far, -ux, 0, -uz, far + 0.5) !== HIT_NODE || rayHit.ref !== ref) continue;
        const out = far - rayHit.t;
        job.ax = nx + ux * out;
        job.ay = ny + h;
        job.az = nz + uz * out;
        job.ux = ux;
        job.uz = uz;
        return true;
      }
      [ux, uz] = [uz, -ux];
    }
    return false;
  }

  /** At the node: the tool in hand, the look on it, and the attack button held. A look that would swing at air steps in, once. */
  private work(job: Job): void {
    const { world, led } = this.ctx, c = job.c;
    if (this.hitsLeft(job) === 0) return this.pick(job);
    if (!this.arm(job)) return;
    const x = job.ax - job.ux * AIM_INTO, z = job.az - job.uz * AIM_INTO;
    led.face(c, x, job.ay, z);
    if (!this.meets(job, x, z)) return job.near ? this.giveUp(job) : this.approach(job, true);
    this.enter(job, JOB_WORK);
    job.hits = this.hitsLeft(job);
    job.idle = 0;
    job.swungAt = world.tick;
    job.wake = world.tick + LOOK_TICKS;
    led.press(c, BTN_PRIMARY, HOLD_TICKS, this.treeRef(job));
  }

  /** The harvest store packs a node into fewer bits than the world ray. */
  private treeRef(job: Job): number {
    return (job.node >> 8) * 65536 + (job.node & 255);
  }

  /** Whether a swing from where the body stands, looking at (x, ay, z), meets the node: the swing's own ray (server/combat.ts). */
  private meets(job: Job, x: number, z: number): boolean {
    const world = this.ctx.world, ents = world.ents, reg = world.reg, e = job.c.ent, inv = job.rec.inv!;
    const ex = ents.x[e]!, ey = ents.y[e]! + stanceEye(reg.move[ents.kind[e]!]!, ents.stance[e]!), ez = ents.z[e]!;
    const dx = x - ex, dy = job.ay - ey, dz = z - ez, l = Math.hypot(dx, dy, dz);
    if (l < 1e-3) return true;
    const reach = reg.reach[job.rec.held >= 0 ? inv.item[inv.hotbar + job.rec.held]! : ents.kind[e]!]!;
    return castWorld(world, ex, ey, ez, dx / l, dy / l, dz / l, reach) === HIT_NODE && rayHit.ref === this.treeRef(job);
  }

  /** A swing of his landed this tick, and combat has resolved it: what it gained says what he does next. */
  private struck(job: Job, tick: number): void {
    const { led } = this.ctx, c = job.c, rec = job.rec, inv = rec.inv!;
    const left = this.hitsLeft(job);
    job.idle = left < job.hits ? 0 : job.idle + 1;
    job.hits = left;
    job.swungAt = tick;
    const claim = this.claims.get(job.node);
    if (claim?.pid === rec.pid) claim.t = tick;
    if (left === 0) return this.pick(job);
    if (this.full(job)) return this.homeward(job);
    // The tool that wore out with this swing is changed before the next begins: bare hands are not used.
    if (rec.held < 0 || inv.dur[inv.hotbar + rec.held] === 0) {
      if (this.best(rec, job.kind) < 0) return this.stop(job, job.kind.sayNoTool, job.kind.noTool);
      if (!this.arm(job)) return;
    }
    if (job.idle >= IDLE_SWINGS) return this.missed(job);
    led.press(c, BTN_PRIMARY, HOLD_TICKS, this.treeRef(job));
  }

  /** Swings that gained nothing: he steps in and tries once more, then gives the node up. */
  private missed(job: Job): void {
    if (job.near) this.giveUp(job);
    else this.approach(job, true);
  }

  private giveUp(job: Job): void {
    if (job.node >= 0) job.gaveUp.push(job.node);
    this.pick(job);
  }

  /** Once a second: his claim is renewed, a node another felled is left, and a wait is taken up again. */
  private look(job: Job, tick: number): void {
    job.wake = tick + LOOK_TICKS;
    const claim = job.node >= 0 ? this.claims.get(job.node) : undefined;
    if (claim?.pid === job.rec.pid) claim.t = tick;
    if (job.step === JOB_PICK) return this.pick(job);
    if (job.step !== JOB_NEAR && job.step !== JOB_WORK) return;
    if (this.hitsLeft(job) === 0) return this.pick(job);
    if (job.step !== JOB_WORK) return;
    if (tick - job.swungAt >= IDLE_TICKS) return this.missed(job);
    this.ctx.led.press(job.c, BTN_PRIMARY, HOLD_TICKS, this.treeRef(job));
  }

  /** Sets off for the home box with what he gathered. */
  private homeward(job: Job): void {
    const box = this.home(job.c, job.st);
    if (typeof box === "string") return this.stop(job, SAY_NO_BOX, box);
    this.unclaim(job);
    job.carried = job.keep.length > 0 ? job.rec.inv!.total(job.keep[0]!) : 0;
    this.enter(job, JOB_HOME);
    this.ctx.ee.speak(job.c, SAY_BAG_FULL);
    // The floor it stands on: a box on a storey he cannot walk to is not arrived at from under it.
    this.go(job, box.x, box.y - this.ctx.world.reg.halfY[box.kind]!, box.z, STORE_REACH);
  }

  /** At the home box: he faces it and presses the use key. */
  private arrive(job: Job): void {
    const box = this.home(job.c, job.st);
    if (typeof box === "string") return this.stop(job, SAY_NO_BOX, box);
    this.enter(job, JOB_STORE);
    job.tries = job.slot = job.moved = job.opened = job.stacks = job.tried = 0;
    job.stuck = job.refused = false;
    // Pressed on a box that is open already, the use key would shut it.
    if (job.c.open === 0 || job.c.open !== job.st.home) this.knock(job, box);
  }

  private knock(job: Job, box: EntityRecord): void {
    const led = this.ctx.led;
    led.face(job.c, box.x, box.y, box.z);
    led.use(job.c, box.at, box.kind);
    job.tries++;
    job.wake = this.ctx.world.tick + USE_TICKS;
  }

  /** An interruption can leave part of the load in the box. */
  private countLoad(job: Job): number {
    const moved = job.moved;
    if (moved > 0) {
      job.st.trips++;
      job.st.stored += moved;
      job.st.jobAt = this.ctx.world.tick;
      job.moved = 0;
      this.ctx.ee.touch(job.c);
    }
    return moved;
  }

  /** The box stays open for one second. At most MOVES_A_TICK stacks move in one tick. */
  private storing(job: Job, tick: number): void {
    const { items, ee } = this.ctx, c = job.c, st = job.st, rec = job.rec;
    if (c.open === 0 || c.open !== st.home) {
      if (tick < job.wake) return;
      // The use key did not open it: it is his to open or it is not, and a look that missed is tried again.
      const box = this.home(c, st);
      if (typeof box === "string") return this.stop(job, SAY_NO_BOX, box);
      if (job.tries >= USE_TRIES) return this.stop(job, SAY_NO_BOX, "he could not reach the home box");
      return this.knock(job, box);
    }
    const inv = items.inv(rec), kept = (s: number): boolean => inv.item[s] !== 0 && (inv.flags[s]! & FLAG_BLUEPRINT) === 0 && job.keep.includes(inv.item[s]!);
    if (job.opened === 0) {
      job.opened = tick;
      for (let s = 0; s < inv.bag; s++) if (kept(s)) job.stacks++;
    }
    const since = tick - job.opened - BOX_BEAT_TICKS;
    if (since < 0) return;
    // So many of the load's stacks are due by now.
    const due = since >= BOX_MOVE_TICKS ? Infinity : Math.ceil((job.stacks * (since + 1)) / BOX_MOVE_TICKS);
    for (let moves = 0; job.slot < inv.bag; job.slot++) {
      const s = job.slot, item = inv.item[s]!;
      if (!kept(s)) continue;
      // The rest go in their turn.
      if (job.tried >= due || moves++ === MOVES_A_TICK) return;
      job.tried++;
      const had = inv.count[s]!;
      const code = this.ctx.move(c, BOX_SELF, s, BOX_OPEN, MOVE_AUTO, 0, item);
      const left = inv.item[s] === item ? inv.count[s]! : 0;
      job.moved += had - left;
      // The box took none of the stack, or a part of it: he goes on to the stacks it may still take.
      if (left > 0) job.stuck = true;
      if (code !== RESULT_OK && code !== RESULT_FULL) job.refused = true;
    }
    if (since < BOX_MOVE_TICKS + BOX_BEAT_TICKS) return;
    this.ctx.close(c);
    const moved = this.countLoad(job);
    if (job.refused) return this.stop(job, SAY_NO_BOX, "the home box would not take the load");
    if (job.stuck) return this.stop(job, SAY_BOX_FULL, BOX_FULL);
    if (moved > 0) ee.speak(c, SAY_STORED, moved.toLocaleString("en-US"));
    // What else the bag holds leaves no room to gather more.
    if (this.full(job)) return this.stop(job, SAY_BLOCKED, "your bag is too full of other things to carry more");
    this.out(job);
  }

  /** Whether he should go home: the load is at LOAD_SHARE of what the survivor carries, or the bag has no empty slot. */
  private full(job: Job): boolean {
    const rec = job.rec, most = rec.carryWeight?.[1] ?? Infinity;
    return this.ctx.items.inv(rec).free() < 0 || this.ctx.load(rec) >= LOAD_SHARE * most;
  }

  /** The hits the job's node has left, 0 where it no longer stands. */
  private hitsLeft(job: Job): number {
    const field = this.ctx.harvest!.field, chunk = job.node >> 8, slot = job.node & 255;
    return job.node < 0 || field.standing(chunk, slot) === 0 ? 0 : field.store.chunks[chunk]!.hp[slot]!;
  }

  private unclaim(job: Job): void {
    if (job.node >= 0 && this.claims.get(job.node)?.pid === job.rec.pid) this.claims.delete(job.node);
    job.node = -1;
  }

  /**
   * Takes the best tool for the job in hand as a player does: one on the hotbar is selected as CMD_SELECT selects it, and
   * one in the bag is first moved to a free hotbar slot by the move rule. False once the job stopped for want of one.
   */
  private arm(job: Job): boolean {
    const rec = job.rec, c = job.c, inv = this.ctx.items.inv(rec);
    let slot = this.best(rec, job.kind);
    if (slot < 0) {
      this.stop(job, job.kind.sayNoTool, job.kind.noTool);
      return false;
    }
    if (slot < inv.hotbar) {
      let to = -1;
      for (let s = inv.hotbar; s < inv.hotbar + HOTBAR_SLOTS && to < 0; s++) if (inv.item[s] === 0) to = s;
      if (to < 0 || this.ctx.move(c, BOX_SELF, slot, BOX_SELF, to, 0, inv.item[slot]!) !== RESULT_OK) {
        this.stop(job, SAY_BLOCKED, "your hotbar has no free slot for the tool");
        return false;
      }
      slot = to;
    }
    if (rec.held !== slot - inv.hotbar) this.ctx.select(c, slot - inv.hotbar);
    return true;
  }

  /** The slot of the strongest tool for `kind` that `rec` carries and that is not worn out, the hotbar's before the bag's; -1 for none. */
  best(rec: EntityRecord, kind: JobKind): number {
    const inv = this.ctx.items.inv(rec), defs = this.ctx.world.reg.defs;
    if (inv.hotbar < 0) return -1;
    let best = -1, power = 0;
    const end = inv.hotbar + HOTBAR_SLOTS;
    for (let k = 0; k < end; k++) {
      // The hotbar's slots first, then the bag's.
      const s = k < HOTBAR_SLOTS ? inv.hotbar + k : k - HOTBAR_SLOTS;
      const item = inv.item[s]!;
      if (item === 0 || inv.dur[s] === 0 || (inv.flags[s]! & FLAG_BLUEPRINT) !== 0) continue;
      const tool = (defs[item] as ItemDef).tool;
      if (tool && tool.on === kind.tool && tool.power > power) (best = s), (power = tool.power);
    }
    return best;
  }

  private kindAt(ref: number): number {
    const t = this.ctx.world.structs.chunks[Math.floor(ref / 65536)], slot = ref & 0xffff;
    return t && slot < t.high ? t.kind[slot]! : 0;
  }

  /** Whether a built kind is a box to store in: a storage box, a large one, a vault. */
  private isBox(kind: number): boolean {
    const def = this.ctx.world.reg.defs[kind];
    return def?.type === "structure" && def.class === "container";
  }
}
