// Orders and production steps share the player's gather, open and move actions.

import type { ItemDef } from "../../shared/content/defs.ts";
import { chunkCx, chunkCz, TICK_RATE } from "../../shared/coords.ts";
import { fitBytes } from "../../shared/net/codec.ts";
import { EE_JOB_BERRIES, EE_JOB_FIBER, EE_JOB_FLINT, EE_JOB_METAL, EE_JOB_STONE, EE_JOB_THATCH, EE_JOB_WOOD } from "../../shared/net/ee.ts";
import { BOX_OPEN, BOX_SELF, EE_WHY_BYTES, MOVE_AUTO, RESULT_FULL, RESULT_OK } from "../../shared/net/protocol.ts";
import { BTN_PRIMARY, stanceEye } from "../../shared/sim/character.ts";
import { F_ALIVE, F_HELD, F_PLAYER, F_PROP } from "../../shared/sim/entities.ts";
import { FLAG_BLUEPRINT, HOTBAR_SLOTS } from "../../shared/sim/items.ts";
import { capsuleFree, groundUnder } from "../../shared/world/collide.ts";
import { HIT_NODE, castWorld, rayHit } from "../../shared/world/ray.ts";
import { castBeast } from "../cast/mark.ts";
import type { Client } from "../game.ts";
import type { Gathered, Harvest } from "../harvest.ts";
import type { Items } from "../items.ts";
import { LED_TOOK, type Led } from "../led.ts";
import { DID_STRIKE } from "../players.ts";
import type { EntityRecord, Records } from "../records.ts";
import type { ServerWorld } from "../world.ts";
import { EE, EE_SENT, EE_TOLD, type Ee, type EeJobs, type EeState } from "./ee.ts";
import { available, canHaul, carrierRoom, fits, kilograms, nextYield, pending } from "./loads.ts";
import { SAY_ARRIVED, SAY_OFF_TO, SAY_BAG_FULL, SAY_BLOCKED, SAY_BOX_FULL, SAY_CHOP, SAY_JOB_YOURS, SAY_NO_BOX, SAY_NO_JOBS, SAY_NO_TOOL, SAY_NO_TREE, SAY_STORED, inHisWords, tally } from "./lines.ts";

export { pending };

/** The first item in keeps is the one a production step asks for. */
export interface JobKind {
  /** Its number in OWN_EE and in a save (EE_JOB_). */
  readonly id: number;
  /** What he is asked for at the console. */
  readonly name: string;
  /** What Harvest.nearest finds for it, and the material its tool works (ToolFacet.on). */
  readonly gathers: Gathered;
  readonly tool: "wood" | "stone" | "";
  /** Kinds of cargo in transfer order. */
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

const ROCK = {
  gathers: "stone", tool: "stone", place: "the rocks", sayOff: SAY_OFF_TO, sayNone: SAY_BLOCKED, sayNoTool: SAY_BLOCKED,
  none: "he found no rock to mine", noTool: "no pick is left",
} as const;
const PLANT = {
  gathers: "fiber", tool: "", place: "the bushes", sayOff: SAY_OFF_TO, sayNone: SAY_BLOCKED, sayNoTool: SAY_BLOCKED,
  none: "he found no plants with fiber", noTool: "",
} as const;

export const JOB_KINDS: readonly JobKind[] = [
  {
    id: EE_JOB_WOOD, name: "wood", gathers: "wood", tool: "wood", keeps: ["core:wood", "core:thatch"],
    doing: "Chopping wood", place: "the trees", load: "wood",
    sayOff: SAY_CHOP, sayNone: SAY_NO_TREE, sayNoTool: SAY_NO_TOOL, none: "he found no tree to chop", noTool: "no wood tool is left",
  },
  {
    id: EE_JOB_THATCH, name: "thatch", gathers: "wood", tool: "wood", keeps: ["core:thatch", "core:wood"],
    doing: "Gathering thatch", place: "the trees", load: "thatch",
    sayOff: SAY_OFF_TO, sayNone: SAY_NO_TREE, sayNoTool: SAY_NO_TOOL, none: "he found no tree to chop", noTool: "no wood tool is left",
  },
  {
    ...ROCK, id: EE_JOB_STONE, name: "stone", doing: "Mining stone", load: "stone",
    keeps: ["core:stone", "core:flint", "core:ore", "core:obsidian"],
  },
  {
    ...ROCK, id: EE_JOB_FLINT, name: "flint", doing: "Mining flint", load: "flint", none: "he found no flint-bearing rocks",
    keeps: ["core:flint", "core:stone", "core:ore"],
  },
  {
    ...PLANT, id: EE_JOB_FIBER, name: "fiber", doing: "Picking fiber", load: "fiber",
    keeps: ["core:fiber", "core:berry", "core:narcoberry", "core:stimberry"],
  },
  {
    ...PLANT, id: EE_JOB_BERRIES, name: "berries", doing: "Picking berries", load: "berries", none: "he found no berry bushes",
    keeps: ["core:berry", "core:fiber", "core:narcoberry", "core:stimberry"],
  },
  {
    ...ROCK, id: EE_JOB_METAL, name: "metal", gathers: "metal", doing: "Mining metal", load: "metal ore",
    keeps: ["core:ore", "core:stone", "core:obsidian"], none: "he found no metal deposits",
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
const CARRIER_NEAR = 24;
const BAG_FULL = "your bag is too full of other things to carry more";
/** Metres out from where a swing meets a node that he walks to, and once he has stepped in. A trip ends a metre short. */
const STAND = 0.6;
const STEP_IN = -0.2;
/** Heights above a node's foot he looks for its shape at: the chest first. */
const AIM_HEIGHTS: readonly number[] = [1.2, 0.6, 1.8, 0.25, 0.1];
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

export interface GatherOptions {
  amount?: number;
  bag?: boolean;
  homeOnly?: boolean;
  cargo?: Map<number, number>;
  resume?: boolean;
  clear?: boolean;
  onGain?: (units: number) => void;
  onDone?: (why: string, pending?: Map<number, number>) => void;
}

export interface Job {
  readonly options: GatherOptions;
  /** Units of the requested resource still owed. */
  remaining: number;
  /** Primary units in the pack at the start of the last swing. */
  before: number;
  /** Existing supplies that must stay with the survivor. */
  readonly reserve: Map<number, number>;
  /** A storage destination is pinned by persistent id for the duration of the trip. */
  destination: number;
  /** The last personal carrier seen at the work site. */
  backup: number;
  readonly triedStores: Set<number>;
  /** A final drop still due after a site ran out or the last tool broke. */
  ending: { occasion: number; why: string } | null;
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
  readonly gaveUp: Set<number>;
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
  readonly stacks: number[];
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
  carrierAhead(c: Client, yaw: number, pitch: number): number;
  canCarry(c: Client, rec: EntityRecord): boolean;
  personal(rec: EntityRecord): boolean;
  openCarrier(c: Client, e: number): number;
  pickPlant(c: Client, key: number): boolean;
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

  material(kind: number): number {
    const id = JOB_KINDS.find((k) => k.id === kind)?.keeps[0];
    return id ? this.ctx.world.reg.index.get(id) ?? 0 : 0;
  }

  setCarrier(c: Client, yaw: number, pitch: number): EntityRecord | string {
    const rec = this.ctx.records.byPid.get(c.pid);
    if (!rec || c.ent < 0) return "you have no living body";
    const e = this.ctx.carrierAhead(c, yaw, pitch);
    if (e < 0) return "look at a tame or parked vehicle within reach";
    const target = this.carrier(c, this.ctx.world.ents.pid[e]!);
    if (typeof target === "string") return target;
    rec.own(EE).carrier = target.pid;
    this.ctx.ee.touch(c);
    return target;
  }

  /** Assignment can name shared property. Automatic selection is personal only. */
  carrier(c: Client, pid: number): EntityRecord | string {
    const { world, records } = this.ctx, { ents, reg } = world;
    const actor = records.byPid.get(c.pid), rec = records.byPid.get(pid), e = records.entOf.get(pid);
    if (!rec || e === undefined || ents.pid[e] !== pid || rec.dead || rec.stored !== 0) return "the carrier is gone";
    const def = reg.defs[rec.kind];
    if (def?.type !== "species" || (def.class !== "creature" && def.class !== "vehicle") || rec.keyHash || castBeast(rec)) return "that is no tame or vehicle";
    if (!actor || !world.trust.sameTribe(actor.team, rec.team)) return "that carrier is not yours to use";
    if ((ents.flags[e]! & (F_ALIVE | F_HELD | F_PLAYER | F_PROP)) !== F_ALIVE || rec.out || ents.driven[e] ||
        Math.hypot(ents.vx[e]!, ents.vy[e]!, ents.vz[e]!) > 0.2 || !this.ctx.canCarry(c, rec)) return "the carrier must be awake, still and unoccupied";
    if (this.ctx.items.inv(rec).bag === 0) return "that carrier has no storage";
    return rec;
  }

  /** Fetch one stack from an assigned carrier, leaving room to walk home. */
  collect(c: Client, pid: number, item: number, want: number): string | number | { x: number; y: number; z: number; reach: number } {
    const target = this.carrier(c, pid);
    if (typeof target === "string") return target;
    const { items, records, world, led } = this.ctx, { ents, reg } = world;
    const rec = records.byPid.get(c.pid)!, e = records.entOf.get(pid)!;
    const x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!, reach = STORE_REACH + reg.bodyRadius[target.kind]!;
    if (Math.hypot(x - ents.x[c.ent]!, z - ents.z[c.ent]!) > reach + 0.4) return { x, y, z, reach };
    if (c.open && c.open !== pid) return "Close the other inventory first";
    const opened = !c.open;
    if (opened) {
      led.face(c, x, y + reg.bodyHeight[target.kind]! / 2, z);
      if (this.ctx.openCarrier(c, e) !== RESULT_OK || c.open !== pid) return "I cannot reach the carrier";
    }
    try {
      const inv = items.inv(target), bag = items.inv(rec);
      const room = (rec.carryWeight?.[1] ?? 0) * LOAD_SHARE - this.ctx.load(rec);
      const weight = items.table.weight[item]!, limit = weight ? Math.floor(room / weight) : want;
      const n = Math.min(want, limit, bag.room(item, 0, items.table));
      if (n < 1) return "Make room in your pack for the load";
      for (let i = 0; i < inv.bag; i++) {
        if (inv.item[i] !== item || inv.flags[i]! & FLAG_BLUEPRINT) continue;
        const before = bag.total(item);
        this.ctx.move(c, BOX_OPEN, i, BOX_SELF, MOVE_AUTO, Math.min(n, inv.count[i]!), item);
        return bag.total(item) - before || "The carrier refused the transfer";
      }
      return "The carrier has no more of that material";
    } finally {
      if (opened && c.open === pid) this.ctx.close(c);
    }
  }

  private nearby(c: Client, rec: EntityRecord, st: EeState, tried: Set<number>, item: number, backup = 0): EntityRecord | null {
    const { world, items } = this.ctx, { ents, dims } = world, e = c.ent;
    const fit = (pid: number): EntityRecord | null => {
      if (tried.has(pid)) return null;
      const target = this.carrier(c, pid);
      if (typeof target === "string" || !items.inv(target).room(item, 0, items.table)) return null;
      return carrierRoom(world, target, item, this.ctx.load(target)) > 0 ? target : null;
    };
    if (st.carrier) {
      const assigned = fit(st.carrier);
      if (assigned) return assigned;
    }
    if (!this.ctx.personal(rec)) return null;
    const x = chunkCx(dims, ents.chunk[e]!), z = chunkCz(dims, ents.chunk[e]!);
    let nearest: EntityRecord | null = null, best = CARRIER_NEAR;
    for (let cz = Math.max(0, z - 1); cz <= Math.min(z + 1, dims.chunksZ - 1); cz++) {
      for (let cx = Math.max(0, x - 1); cx <= Math.min(x + 1, dims.chunksX - 1); cx++) {
        for (let i = ents.chunkHead[cz * dims.chunksX + cx]!; i >= 0; i = ents.next[i]!) {
          if (i === e || ents.team[i] !== rec.team) continue;
          const d = Math.hypot(ents.x[i]! - ents.x[e]!, ents.y[i]! - ents.y[e]!, ents.z[i]! - ents.z[e]!);
          if (d > best) continue;
          const target = fit(ents.pid[i]!);
          if (target) (nearest = target), (best = d);
        }
      }
    }
    if (nearest || !backup) return nearest;
    const last = this.ctx.records.entOf.get(backup);
    if (last === undefined || Math.hypot(ents.x[last]! - ents.x[e]!, ents.z[last]! - ents.z[e]!) > SITE_RADIUS + CARRIER_NEAR) return null;
    return fit(backup);
  }

  /** Starts a job of `kind` for `c` about (x, z). "" or why not, in words. */
  begin(c: Client, kind: JobKind, x: number, z: number, options: GatherOptions = {}): string {
    const { world, records, led, ee, harvest } = this.ctx;
    const rec = records.byPid.get(c.pid);
    if (!rec || c.ent < 0) return "Sir. EE cannot work for you: you have no living body";
    if (!this.ctx.allowed()) return "Sir. EE takes no jobs on this server";
    if (!harvest) return "Sir. EE finds nothing to gather on this map";
    if (options.amount !== undefined && !(Number.isSafeInteger(options.amount) && options.amount > 0)) return "Ask for a whole number above zero";
    const st = rec.own(EE);
    const keep = kind.keeps.map((id) => world.reg.index.get(id) ?? 0);
    if (!keep[0]) return "Sir. EE cannot find that resource on this map";
    let backup = 0;
    if (!options.bag) {
      const home = this.home(c, st);
      if (typeof home === "string") {
        const target = options.homeOnly ? null : this.nearby(c, rec, st, new Set(), keep[0]);
        if (!target) {
          if (st.home === 0) return "Sir. EE has no home box to store in: look at a storage box of yours and say ee box";
          return `Sir. EE cannot work for you: ${home}; look at a storage box of yours and say ee box`;
        }
        if (target.pid !== st.carrier) backup = target.pid;
      }
    }
    if (kind.tool && !options.cargo?.size && this.best(rec, kind) < 0) return `Sir. EE cannot work for you: you carry no tool for ${kind.load}`;
    this.drop(c, REPLACED);
    const refused = led.take(c);
    if (refused !== "") return `Sir. EE cannot lead you: ${refused}`;
    const inv = this.ctx.items.inv(rec), reserve = new Map<number, number>();
    for (const item of keep) {
      const def = world.reg.defs[item];
      if (options.amount !== undefined || def?.type === "item" && def.class === "consumable") reserve.set(item, Math.max(0, inv.total(item) - (options.cargo?.get(item) ?? 0)));
    }
    const job: Job = {
      options, backup, remaining: options.amount ?? Infinity, before: 0, reserve, destination: 0, triedStores: new Set(), ending: null,
      kind, c, rec, st, x, z, keep, step: JOB_OUT, wake: world.tick + LOOK_TICKS, node: -1, ax: 0, ay: 0, az: 0, ux: 0, uz: 1,
      hits: 0, idle: 0, swungAt: 0, near: false, gaveUp: new Set(), none: 0, carried: 0, tries: 0, slot: 0, moved: 0, stuck: false, refused: false, opened: 0, stacks: [], occasion: -1, why: "",
    };
    this.list.push(job);
    this.byClient.set(c, job);
    st.job = job;
    st.jobKind = kind.id;
    if (!options.resume) st.trips = st.stored = 0;
    st.jobWhy = "";
    st.jobAt = world.tick;
    records.dirty.add(rec.pid);
    ee.works(c, this.words(job), kind.sayOff, kind.place);
    if (options.cargo?.size && pending(job).size) this.unload(job);
    else this.out(job);
    return "";
  }

  /** A player can abandon a bad approach without losing the batch or its count. */
  unstick(c: Client): boolean {
    const job = this.of(c);
    if (!job) return false;
    this.ctx.led.halt(c);
    if (job.step >= JOB_HOME) {
      this.close(job);
      if (job.remaining <= 0) this.stop(job, SAY_ARRIVED, "");
      else if (!this.otherSide(job)) this.homeward(job);
    } else if (job.step === JOB_OUT) this.out(job);
    else this.giveUp(job);
    return true;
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
      else if (job.step === JOB_WORK && job.kind.tool && (job.c.did & DID_STRIKE) !== 0) this.struck(job, tick);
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
    else if (!arrived && job.step === JOB_HOME) this.reroute(job, SAY_BLOCKED, why);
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

  /** An order owns its lead across steps. A standalone job gives control back. */
  private stop(job: Job, occasion: number, why: string): void {
    job.occasion = occasion;
    job.why = why;
    if (job.options.onDone) {
      const cargo = why ? pending(job) : undefined;
      this.ctx.led.halt(job.c);
      this.finish(job, why);
      return job.options.onDone(why, cargo);
    }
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
    if (job.step === JOB_STORE) this.close(job);
    st.job = null;
    st.jobWhy = fitBytes(why, EE_WHY_BYTES);
    st.jobAt = this.ctx.world.tick;
    this.ctx.ee.touch(job.c);
  }

  /** The chip's words for the step he is on. */
  private words(job: Job): string {
    const k = job.kind, trip = job.st.trips + 1;
    if (job.step === JOB_OUT) return `To ${k.place} · trip ${trip}`;
    if (job.step < JOB_HOME) return `${k.doing} · trip ${trip}`;
    const target = this.ctx.records.byPid.get(job.destination);
    const where = job.destination === job.st.home ? "home" : this.ctx.world.reg.vehicle[target?.kind ?? 0] ? "to your vehicle" : "to your tame";
    if (!job.carried) return `Taking the load ${where}`;
    return `Carrying ${job.carried.toLocaleString("en-US")} ${k.load} ${where}`;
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
    if (this.full(job)) return this.unload(job);
    this.enter(job, JOB_OUT);
    if (Math.hypot(ents.x[e]! - job.x, ents.z[e]! - job.z) <= SITE_REACH) this.pick(job);
    else this.go(job, job.x, NaN, job.z, SITE_REACH);
  }

  private claimed(c: Client, key: number): boolean {
    const held = this.claims.get(key);
    return !!held && held.pid !== c.pid && held.t > this.ctx.world.tick - CLAIM_TICKS;
  }

  /** A foraging survivor honours the same claims and aim checks as a worker. */
  pickPlant(c: Client, key: number): boolean {
    return !this.claimed(c, key) && this.ctx.pickPlant(c, key);
  }

  /** The closest usable node may already be claimed by another worker. */
  private pick(job: Job): void {
    const { world, led } = this.ctx, harvest = this.ctx.harvest!, tick = world.tick;
    this.unclaim(job);
    led.halt(job.c);
    this.enter(job, JOB_PICK);
    job.wake = tick + LOOK_TICKS;
    if (this.full(job)) return this.unload(job);
    const pid = job.rec.pid, claims = this.claims, gave = job.gaveUp;
    let blocked = false;
    const skip = (key: number): boolean => {
      const def = world.reg.defs[harvest.field.standing(key >> 8, key & 255)];
      if (def?.type !== "node" || !def.yields.some((y) => y.item === job.kind.keeps[0] && y.max > 0)) return true;
      if (this.claimed(job.c, key) || gave.has(key)) {
        blocked = true;
        return true;
      }
      return false;
    };
    for (let attempt = 0; ; attempt++) {
      if (attempt >= 8) return;
      const key = harvest.nearest(job.x, job.z, SITE_RADIUS, job.kind.gathers, skip);
      if (key < 0) {
        if (job.options.clear && !blocked) return this.last(job, SAY_ARRIVED, "");
        if (++job.none >= NONE_MOST) this.last(job, job.kind.sayNone, job.kind.none);
        else job.wake = tick + RETRY_TICKS;
        return;
      }
      if (job.kind.tool && this.best(job.rec, job.kind) < 0) return this.last(job, job.kind.sayNoTool, job.kind.noTool);
      job.node = key;
      if (this.aim(job)) break;
      gave.add(key);
      job.node = -1;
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

  /** Try stepping closer once if the first approach leaves the node out of reach. */
  private work(job: Job): void {
    const { world, led } = this.ctx, c = job.c;
    if (this.hitsLeft(job) === 0) return this.pick(job);
    if (job.kind.tool && !this.arm(job)) return;
    const x = job.ax - job.ux * AIM_INTO, z = job.az - job.uz * AIM_INTO;
    led.face(c, x, job.ay, z);
    if (!this.meets(job, x, z)) return job.near ? this.giveUp(job) : this.approach(job, true);
    this.enter(job, JOB_WORK);
    job.hits = this.hitsLeft(job);
    job.idle = 0;
    job.swungAt = world.tick;
    job.wake = world.tick + (job.kind.tool ? LOOK_TICKS : 2);
    this.ready(job);
  }

  /** The harvest store packs a node into fewer bits than the world ray. */
  private nodeRef(job: Job): number {
    return (job.node >> 8) * 65536 + (job.node & 255);
  }

  /** Whether a swing from where the body stands, looking at (x, ay, z), meets the node: the swing's own ray (server/combat.ts). */
  private meets(job: Job, x: number, z: number): boolean {
    const world = this.ctx.world, ents = world.ents, reg = world.reg, e = job.c.ent, inv = job.rec.inv!;
    const ex = ents.x[e]!, ey = ents.y[e]! + stanceEye(reg.move[ents.kind[e]!]!, ents.stance[e]!), ez = ents.z[e]!;
    const dx = x - ex, dy = job.ay - ey, dz = z - ez, l = Math.hypot(dx, dy, dz);
    if (l < 1e-3) return true;
    const reach = !job.kind.tool ? 3.5 : reg.reach[job.rec.held >= 0 ? inv.item[inv.hotbar + job.rec.held]! : ents.kind[e]!]!;
    return castWorld(world, ex, ey, ez, dx / l, dy / l, dz / l, reach) === HIT_NODE && rayHit.ref === this.nodeRef(job);
  }

  /** Check every possible drop before committing a swing or a pick. */
  private ready(job: Job): void {
    const { world, harvest, items, led } = this.ctx, inv = items.inv(job.rec);
    if (job.kind.tool) {
      const held = inv.hotbar + job.rec.held;
      const heldTool = job.rec.held >= 0 && inv.dur[held]! > 0 ? (world.reg.defs[inv.item[held]!] as ItemDef)?.tool : undefined;
      if (heldTool?.on !== job.kind.tool && !this.arm(job)) return;
    }
    const tool = job.kind.tool ? inv.item[inv.hotbar + job.rec.held]! : 0;
    const next = nextYield(world, harvest!, job.node, tool);
    if (!next.has(job.keep[0]!)) return this.last(job, SAY_BLOCKED, "the harvest settings give none of that resource");
    if (!fits(inv, items.table, next) || this.full(job, next)) return this.unload(job);
    job.before = inv.total(job.keep[0]!);
    if (tool) led.press(job.c, BTN_PRIMARY, HOLD_TICKS, this.nodeRef(job));
  }

  /** Production counts gains in the pack. Deliveries count what the destination accepted. */
  private gain(job: Job, units: number): void {
    if (units <= 0) return;
    job.remaining -= units;
    job.options.onGain?.(units);
  }

  private struck(job: Job, tick: number): void {
    const rec = job.rec, inv = rec.inv!, left = this.hitsLeft(job);
    job.idle = left < job.hits ? 0 : job.idle + 1;
    job.hits = left;
    job.swungAt = tick;
    const claim = this.claims.get(job.node);
    if (claim?.pid === rec.pid) claim.t = tick;
    if (job.options.bag) {
      this.gain(job, inv.total(job.keep[0]!) - job.before);
      if (job.remaining <= 0) return this.stop(job, SAY_ARRIVED, "");
    } else if (available(job, job.keep[0]!) >= job.remaining) return this.unload(job);
    if (left === 0) return this.pick(job);
    if (job.idle >= IDLE_SWINGS) return this.missed(job);
    this.ready(job);
  }

  /** Swings that gained nothing: he steps in and tries once more, then gives the node up. */
  private missed(job: Job): void {
    if (job.near) this.giveUp(job);
    else this.approach(job, true);
  }

  private giveUp(job: Job): void {
    if (job.node >= 0) job.gaveUp.add(job.node);
    this.pick(job);
  }

  /** Once a second: his claim is renewed, a node another felled is left, and a wait is taken up again. */
  private look(job: Job, tick: number): void {
    job.wake = tick + LOOK_TICKS;
    const claim = job.node >= 0 ? this.claims.get(job.node) : undefined;
    if (claim?.pid === job.rec.pid) claim.t = tick;
    if (job.step === JOB_PICK) return this.pick(job);
    if (job.step === JOB_HOME) {
      const target = this.destination(job);
      if (typeof target === "string") return this.reroute(job, SAY_NO_BOX, target);
    }
    if (job.step !== JOB_NEAR && job.step !== JOB_WORK) return;
    if (this.hitsLeft(job) === 0) return this.pick(job);
    if (job.step !== JOB_WORK) return;
    if (tick - job.swungAt >= IDLE_TICKS) return this.missed(job);
    if (job.kind.tool) return this.ctx.led.press(job.c, BTN_PRIMARY, HOLD_TICKS, this.nodeRef(job));
    job.wake = tick + Math.ceil(TICK_RATE / 2);
    if (this.pickPlant(job.c, job.node)) this.struck(job, tick);
    else this.missed(job);
  }

  pending(c: Client): Map<number, number> {
    const job = this.of(c);
    return job ? pending(job) : new Map();
  }

  private last(job: Job, occasion: number, why: string): void {
    if (!pending(job).size) return this.stop(job, occasion, why);
    job.ending = { occasion, why };
    this.unload(job);
  }

  private unload(job: Job): void {
    if (!pending(job).size) return this.stop(job, SAY_BLOCKED, BAG_FULL);
    job.triedStores.clear();
    this.homeward(job);
  }

  private reroute(job: Job, occasion: number, why: string): void {
    this.close(job);
    if (job.remaining <= 0) return this.stop(job, SAY_ARRIVED, "");
    job.triedStores.add(job.destination);
    if (job.triedStores.size > 3) return this.stop(job, occasion, why);
    this.homeward(job, occasion, why);
  }

  /** A full, missing or inaccessible box can leave a partial load for a carrier. */
  private homeward(job: Job, occasion = SAY_NO_BOX, why = ""): void {
    const { world, led, records } = this.ctx, c = job.c, st = job.st;
    const home = this.home(c, st), item = pending(job).keys().next().value;
    let box = typeof home !== "string" && !job.triedStores.has(home.pid) ? home : null;
    if (item !== undefined && !job.options.homeOnly) {
      const spare = this.nearby(c, job.rec, st, job.triedStores, item, job.backup);
      if (spare && spare.pid !== st.carrier) job.backup = spare.pid;
      if (!box || (spare && !this.ctx.items.inv(box).room(item, 0, this.ctx.items.table))) box = spare;
    }
    if (!box) return this.stop(job, occasion, why || (st.home && typeof home === "string" ? home : "no carrier nearby can take the load"));
    this.unclaim(job);
    job.destination = box.pid;
    job.carried = available(job, job.keep[0]!);
    this.enter(job, JOB_HOME);
    const heavy = this.ctx.load(job.rec) >= (job.rec.carryWeight?.[1] ?? Infinity);
    if (box.at >= 0) {
      this.ctx.ee.speak(c, SAY_BAG_FULL);
      const y = box.y - world.reg.halfY[box.kind]!;
      const refused = led.go(c, box.x, y, box.z, { run: true, reach: STORE_REACH, fly: !heavy });
      if (refused) this.reroute(job, SAY_BLOCKED, refused);
    } else {
      const e = records.entOf.get(box.pid)!, ents = world.ents;
      const reach = STORE_REACH + world.reg.bodyRadius[box.kind]!;
      const refused = led.go(c, ents.x[e]!, ents.y[e]!, ents.z[e]!, { run: true, reach });
      if (refused) this.reroute(job, SAY_BLOCKED, refused);
    }
  }

  /** Aim for another open side when the straight approach put an obstacle in front of the lid. */
  private otherSide(job: Job): boolean {
    const { world, led } = this.ctx, { ents, reg } = world, c = job.c, e = c.ent;
    const box = this.destination(job);
    if (typeof box === "string" || box.at < 0 || this.ctx.load(job.rec) >= (job.rec.carryWeight?.[1] ?? Infinity)) return false;
    const p = reg.tamedMove[ents.kind[e]!]!, from = Math.atan2(ents.z[e]! - box.z, ents.x[e]! - box.x);
    for (const turn of [Math.PI / 2, -Math.PI / 2, Math.PI]) {
      const x = box.x + Math.cos(from + turn) * STORE_REACH, z = box.z + Math.sin(from + turn) * STORE_REACH;
      const y = groundUnder(world.hf, x, z, p.radius);
      if (Math.abs(y - box.y + reg.halfY[box.kind]!) > p.stepUp || !capsuleFree(world, x, y, z, p.radius, p.height)) continue;
      if (led.go(c, x, y, z, { reach: 1 })) continue;
      this.enter(job, JOB_HOME);
      return true;
    }
    return false;
  }

  private destination(job: Job): EntityRecord | string {
    if (job.destination === job.st.home) return this.home(job.c, job.st);
    if (job.destination !== job.st.carrier && !this.ctx.personal(job.rec)) return "the carrier needs an assignment";
    return this.carrier(job.c, job.destination);
  }

  private arrive(job: Job): void {
    const box = this.destination(job);
    if (typeof box === "string") return this.reroute(job, SAY_NO_BOX, box);
    this.enter(job, JOB_STORE);
    job.tries = job.slot = job.moved = job.opened = job.stacks.length = 0;
    job.stuck = job.refused = false;
    if (job.c.open !== job.destination) this.knock(job, box);
  }

  private knock(job: Job, box: EntityRecord): void {
    const { led, world, records } = this.ctx;
    if (box.at >= 0) {
      led.face(job.c, box.x, box.y, box.z);
      led.use(job.c, box.at, box.kind);
    } else {
      const e = records.entOf.get(box.pid)!, ents = world.ents;
      led.face(job.c, ents.x[e]!, ents.y[e]! + world.reg.bodyHeight[box.kind]! / 2, ents.z[e]!);
      this.ctx.openCarrier(job.c, e);
    }
    job.tries++;
    job.wake = world.tick + USE_TICKS;
  }

  /** An interruption can leave part of the load in storage. */
  private close(job: Job): number {
    if (job.destination && job.c.open === job.destination) this.ctx.close(job.c);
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

  /** Recheck identity and access while open. At most MOVES_A_TICK stacks move in one tick. */
  private storing(job: Job, tick: number): void {
    const { items, ee } = this.ctx, c = job.c, rec = job.rec, box = this.destination(job);
    if (typeof box === "string") return this.reroute(job, SAY_NO_BOX, box);
    if (c.open !== job.destination) {
      if (tick < job.wake) return;
      if (job.tries >= USE_TRIES) return this.reroute(job, SAY_NO_BOX, box.at >= 0 ? "he could not reach the home box" : "he could not reach the carrier");
      return this.knock(job, box);
    }
    const inv = items.inv(rec), kept = (s: number): boolean => inv.item[s] !== 0 && !(inv.flags[s]! & FLAG_BLUEPRINT) && job.keep.includes(inv.item[s]!);
    if (job.opened === 0) {
      job.opened = tick;
      // Give the ordered item first claim on a last empty slot.
      for (const item of job.keep) for (let s = 0; s < inv.bag; s++) if (inv.item[s] === item && kept(s)) job.stacks.push(s);
    }
    const since = tick - job.opened - BOX_BEAT_TICKS;
    if (since < 0) return;
    const due = Math.min(job.stacks.length, Math.ceil((job.stacks.length * (since + 1)) / BOX_MOVE_TICKS));
    for (let moves = 0; job.slot < due && moves < MOVES_A_TICK; job.slot++, moves++) {
      const s = job.stacks[job.slot]!, item = inv.item[s]!;
      if (!kept(s)) continue;
      const had = inv.count[s]!, want = Math.min(had, available(job, item));
      const send = box.at >= 0 ? want : Math.min(want, carrierRoom(this.ctx.world, box, item, this.ctx.load(box)));
      if (send < want) job.stuck = true;
      if (!send) continue;
      const code = this.ctx.move(c, BOX_SELF, s, BOX_OPEN, MOVE_AUTO, send, item);
      const moved = had - (inv.item[s] === item ? inv.count[s]! : 0);
      job.moved += moved;
      if (item === job.keep[0]) this.gain(job, moved);
      if (moved < send) job.stuck = true;
      if (code !== RESULT_OK && code !== RESULT_FULL) job.refused = true;
    }
    if (job.slot < job.stacks.length || since < BOX_MOVE_TICKS + BOX_BEAT_TICKS) return;
    const moved = this.close(job);
    if (job.remaining <= 0) return this.stop(job, SAY_ARRIVED, "");
    if (job.refused) return this.reroute(job, SAY_NO_BOX, "the destination would not take the load");
    if (job.stuck) return this.reroute(job, box.at >= 0 ? SAY_BOX_FULL : SAY_BLOCKED, box.at >= 0 ? BOX_FULL : "the carrier is full");
    if (job.ending) return this.stop(job, job.ending.occasion, job.ending.why);
    if (moved > 0) ee.speak(c, SAY_STORED, moved.toLocaleString("en-US"));
    if (!moved || this.full(job)) return this.stop(job, SAY_BLOCKED, BAG_FULL);
    this.out(job);
  }

  /** Overweight travel is only for a short, clear walk to a box that can hold the entire load. */
  private full(job: Job, next?: Map<number, number>): boolean {
    const { items, world } = this.ctx, rec = job.rec, limit = rec.carryWeight?.[1] ?? Infinity;
    const kg = Math.max(this.ctx.load(rec), rec.carryWeight?.[0] ?? 0);
    const after = kg + (next ? kilograms(items.table, next) : 0);
    if (job.options.bag) return after >= limit;
    if (kg < LOAD_SHARE * limit && after < limit) return false;
    if ((!next && kg >= limit) || after > 1.5 * limit) return true;
    const box = this.home(job.c, job.st);
    if (typeof box === "string" || !canHaul(world, job.c.ent, box, STORE_REACH)) return true;
    const load = pending(job);
    if (next) for (const [item, n] of next) load.set(item, (load.get(item) ?? 0) + n);
    const item = job.keep[0]!;
    if ((load.get(item) ?? 0) > job.remaining) load.set(item, job.remaining);
    return after - kilograms(items.table, load) >= limit || !fits(items.inv(box), items.table, load);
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
      this.last(job, job.kind.sayNoTool, job.kind.noTool);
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
    if (rec.held !== slot - inv.hotbar) {
      this.stop(job, SAY_BLOCKED, "he could not take the tool in hand");
      return false;
    }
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
