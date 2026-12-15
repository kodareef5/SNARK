// Gather orders use the survivor’s own tools, inventory and carrying capacity.

import type { ItemDef } from "../../shared/content/defs.ts";
import { CHUNK_SIZE, chunkCx, chunkCz, TICK_RATE } from "../../shared/coords.ts";
import { fitBytes } from "../../shared/net/codec.ts";
import { EE_JOB_ALL, EE_JOB_BERRIES, EE_JOB_FIBER, EE_JOB_FLINT, EE_JOB_METAL, EE_JOB_STONE, EE_JOB_THATCH, EE_JOB_WOOD } from "../../shared/net/ee.ts";
import { BOX_OPEN, BOX_SELF, EE_WHY_BYTES, MOVE_AUTO, RESULT_FULL, RESULT_OK } from "../../shared/net/protocol.ts";
import { BTN_PRIMARY, stanceEye } from "../../shared/sim/character.ts";
import { F_ALIVE, F_HELD, F_PLAYER, F_PROP } from "../../shared/sim/entities.ts";
import { FLAG_BLUEPRINT, HOTBAR_SLOTS } from "../../shared/sim/items.ts";
import { HIT_NODE, castWorld, rayHit } from "../../shared/world/ray.ts";
import type { Behavior } from "../behavior.ts";
import { castBeast } from "../cast/mark.ts";
import { REACH } from "../containers.ts";
import type { Client } from "../game.ts";
import type { Gathered, Harvest } from "../harvest.ts";
import type { Items } from "../items.ts";
import { LED_TOOK, LED_UNSAFE, type Led } from "../led.ts";
import { repairPrice } from "../own.ts";
import { DID_STRIKE } from "../players.ts";
import type { EntityRecord, Records } from "../records.ts";
import type { ServerWorld } from "../world.ts";
import { EE, EE_SENT, EE_TOLD, type Ee, type EeJobs, type EeState } from "./ee.ts";
import { Deposits, swims, type Patch } from "./deposits.ts";
import { findInSweep, ringRadius, safeHands, sweepResources, validSweep, type Sweep } from "./foraging.ts";
import { available, canHaul, carrierRoom, carrierWeight, fits, kilograms, nextYield, pending, staged } from "./loads.ts";
import { SAY_ARRIVED, SAY_OFF_TO, SAY_BAG_FULL, SAY_BLOCKED, SAY_BOX_FULL, SAY_CHOP, SAY_JOB_YOURS, SAY_NO_BOX, SAY_NO_JOBS, SAY_NO_TOOL, SAY_NO_TREE, SAY_STORED, inHisWords, tally } from "./lines.ts";
import type { Spot } from "./mind/land.ts";
import { TOUCH, type Stores } from "./storage.ts";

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

const MINERALS: JobKind[] = ["obsidian", "crystal", "oil"].map(name => ({
  ...ROCK, id: EE_JOB_STONE, name, doing: "Mining " + name, load: name, keeps: ["core:" + name],
  none: "No reachable deposits of " + name,
}));

const ALL: JobKind = {
  id: EE_JOB_ALL, name: "all", tool: "", gathers: "fiber",
  keeps: [...new Set(JOB_KINDS.flatMap(kind => kind.keeps))],
  doing: "Gathering supplies", place: "the gathering area", load: "supplies",
  sayOff: SAY_OFF_TO, sayNone: SAY_BLOCKED, sayNoTool: SAY_BLOCKED,
  none: "he found no more supplies nearby", noTool: "",
};

/** A job's steps: to the site, choosing a node, to the node, working it, to the home box, storing. */
export const JOB_OUT = 0, JOB_PICK = 1, JOB_NEAR = 2, JOB_WORK = 3, JOB_HOME = 4, JOB_STORE = 5;

/** Metres about a site he looks for a node within, as Cast's people do (server/cast/verbs/harvest.ts NODE_M). */
export const SITE_RADIUS = 45;
/** Extend collection within two loaded chunks of the requested site. A clear order keeps its boundary. */
const SEARCH_RADIUS = 2 * CHUNK_SIZE;
const JOB_WATCH = -1;
/** The share of what the survivor carries at which he goes home: the heavy mark is 0.85 (server/survival.ts). */
export const LOAD_SHARE = 0.8;
/** The share of his limit a light pack stops at. From 0.85 on he neither runs nor flies (server/survival.ts). */
export const LIGHT_SHARE = 0.84;
/** The share of his limit a gather beside his own crafting stops at, what his hands are making counted in. */
const CRAFT_SHARE = 0.7;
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
const CARRIER_NEAR = 24;
export const BAG_FULL = "your bag is too full of other things to carry more";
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

const BOX_GONE = "the home box is gone";
const BOX_FULL = "the box is full";
const NO_JOBS = "he takes no jobs on this server";
const REPLACED = "you gave him another order";

export type Intervention = "pack" | "tool" | "storage" | "blocked" | "danger" | "depleted";

export interface Relay {
  pid: number;
  stacks: [number, number][];
  /** How much of each stack the carrier already had. */
  reserve?: number[];
}

export interface GatherOptions {
  intervene?: (what: Intervention, why: string, cargo: Map<number, number>, kind?: JobKind) => boolean;
  sweep?: Sweep;
  relay?: Relay;
  amount?: number;
  /** A blocked foundation asks for one particular node, until it is gone. */
  node?: number;
  bag?: boolean;
  /** He turns back while he is still light enough to fly home. */
  light?: boolean;
  starter?: boolean;
  crafting?: { item: number; count: number; range?: number };
  homeOnly?: boolean;
  /** Automatic stocking accepts the full harvest when the last hit exceeds the target. */
  bulk?: boolean;
  returnAt?: number;
  hands?: boolean;
  grow?: boolean;
  repaired?: boolean;
  cargo?: Map<number, number>;
  resume?: boolean;
  clear?: boolean;
  onGain?: (units: number) => void;
  onDone?: (why: string, pending?: Map<number, number>) => void;
}

function byHand(kind: JobKind, options: GatherOptions): boolean {
  return !!(options.bag && options.hands && (kind.name === "wood" || kind.name === "thatch" || kind.name === "stone"));
}

export interface Job {
  portion?: Map<number, number>;
  readonly options: GatherOptions;
  /** Units of the requested resource still owed. */
  remaining: number;
  /** Primary units in the pack at the start of the last swing. */
  before: number;
  /** Existing supplies that must stay with the survivor. */
  readonly reserve: Map<number, number>;
  /** A storage destination is pinned by persistent id for the duration of the trip. */
  destination: number;
  /** A reachable store with room for the projected powered load. */
  haulTo: number;
  /** A temporary carrier transfer never counts as a completed delivery. */
  transfer: "stage" | "fetch" | "deliver";
  /** The last personal carrier seen at the work site. */
  backup: number;
  readonly triedStores: Set<number>;
  /** A final drop still due after a site ran out or the last tool broke. */
  ending: { occasion: number; why: string } | null;
  readonly kind: JobKind;
  /** The current node determines the tool during a mixed run. */
  target: JobKind;
  covered: number;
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
  gathered?: number;
  approachBest?: { distance: number; tick: number };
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
  readonly stores: Stores;
  readonly mind: Behavior;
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
  readonly stores: Stores;
  private readonly list: Job[] = [];
  private readonly byClient = new Map<Client, Job>();
  /** Per node, who works it or walks to it and the tick he last said so: another's Sir. EE passes over it. */
  private readonly claims = new Map<number, { pid: number; t: number }>();
  private readonly deposits: Deposits | null;

  constructor(ctx: JobsContext) {
    this.ctx = ctx;
    this.stores = ctx.stores;
    this.deposits = ctx.harvest && new Deposits(ctx.world, ctx.harvest);
    if (ctx.harvest) ctx.harvest.portion = (rec, node) => {
      const job = rec.part(EE)?.job;
      if (job?.step !== JOB_WORK || job.node !== node || !job.st.active) return;
      const portion = job.portion;
      delete job.portion;
      return portion;
    };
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
    return name === "all" ? ALL : JOB_KINDS.find((k) => k.name === name) ?? null;
  }

  supply(name: string): JobKind | null {
    return this.kind(name) ?? MINERALS.find(k => k.name === name) ?? null;
  }

  material(kind: number): number {
    const id = JOB_KINDS.find((k) => k.id === kind)?.keeps[0];
    return id ? this.ctx.world.reg.index.get(id) ?? 0 : 0;
  }

  private yields(key: number, kind: JobKind): boolean {
    const def = this.ctx.world.reg.defs[this.ctx.harvest!.field.standing(key >> 8, key & 255)];
    return def?.type === "node" && def.yields.some(y => y.item === kind.keeps[0] && y.max > 0);
  }

  /** A worker waiting at home can check for regrowth before setting out. */
  depleted(c: Client, kind: JobKind, x: number, z: number): boolean {
    const harvest = this.ctx.harvest;
    if (kind === ALL) {
      const rec = this.ctx.records.byPid.get(c.pid);
      return !rec || JOB_KINDS.every(k => k.tool && !safeHands(rec) && this.best(rec, k) < 0 || this.depleted(c, k, x, z));
    }
    return !harvest || c.ent < 0 || !this.source(kind, x, z);
  }

  source(kind: JobKind, x: number, z: number): { node: number; distance: number } | undefined {
    const harvest = this.ctx.harvest;
    if (!harvest) return;
    const key = harvest.nearest(x, z, SEARCH_RADIUS, kind.gathers, k => !this.yields(k, kind));
    if (key < 0) return;
    const table = harvest.field.store.chunks[key >> 8]!, i = key & 255;
    return { node: key, distance: Math.hypot(table.x[i]! - x, table.z[i]! - z) };
  }

  /** Where to fill a pack with what `kind` is for, within `radius` metres of `home` (Deposits.patch). */
  patch(kind: JobKind, home: Spot, radius: number, skip?: (x: number, z: number) => boolean): Patch | null | undefined {
    return this.deposits ? this.deposits.patch(kind.gathers, kind.keeps[0]!, home, radius, skip) : null;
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

  // A car’s bumpers stick out beyond its body radius.
  private carrierReach(kind: number): number {
    const { reg } = this.ctx.world, vehicle = reg.vehicle[kind];
    const reach = TOUCH + reg.bodyRadius[kind]!;
    return vehicle ? Math.max(reach, Math.min(REACH, TOUCH + vehicle.spec.halfLength)) : reach;
  }

  /** Fetch one stack from an assigned carrier, leaving room to walk home. */
  collect(c: Client, pid: number, item: number, want: number): string | number | { x: number; y: number; z: number; reach: number } {
    const target = this.carrier(c, pid);
    if (typeof target === "string") return target;
    const { items, records, world, led } = this.ctx, { ents, reg } = world;
    const rec = records.byPid.get(c.pid)!, e = records.entOf.get(pid)!;
    const x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!, reach = this.carrierReach(target.kind);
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

  private nearby(c: Client, rec: EntityRecord, st: EeState, tried: Set<number>, cargo: number | readonly number[], backup = 0): EntityRecord | null {
    const { world, items } = this.ctx, { ents, dims } = world, e = c.ent;
    const load = typeof cargo === "number" ? [cargo] : cargo;
    const fit = (pid: number): EntityRecord | null => {
      if (tried.has(pid)) return null;
      const target = this.carrier(c, pid);
      if (typeof target === "string") return null;
      const inv = items.inv(target), kg = this.ctx.load(target);
      return load.some(item => inv.room(item, 0, items.table) && carrierRoom(world, target, item, kg) > 0) ? target : null;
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
    if (options.node !== undefined && (!options.bag || options.sweep || !kind.tool || !Number.isSafeInteger(options.node) || options.node < 0)) return "Choose one tree or rock to clear";
    if (options.amount !== undefined && !(Number.isSafeInteger(options.amount) && options.amount > 0)) return "Ask for a whole number above zero";
    const st = rec.own(EE);
    if (kind === ALL) options.sweep ??= { ring: 0, mask: 0 };
    if (options.sweep && (!validSweep(options.sweep) || kind !== ALL || options.clear || options.homeOnly)) return "Choose gather all for a mixed run";
    const keep = options.sweep ? sweepResources(world.reg, JOB_KINDS).items : kind.keeps.map((id) => world.reg.index.get(id) ?? 0);
    if (!keep[0]) return "Sir. EE cannot find that resource on this map";
    let backup = 0;
    if (!options.bag) {
      const home = this.home(c, st, { x, z });
      if (typeof home === "string") {
        const target = options.homeOnly ? null : this.nearby(c, rec, st, new Set(), options.sweep ? keep : keep[0]);
        if (!target) {
          if (st.home === 0 || options.grow && home === BOX_GONE) return "Sir. EE has no home box or nearby storage. Choose Build → Storage box or assign a carrier";
          return `Sir. EE cannot work for you: ${home}; choose Home is here near a tribe box`;
        }
        if (target.pid !== st.carrier) backup = target.pid;
      }
    }
    if (kind.tool && !byHand(kind, options) && !options.cargo?.size && !options.relay?.stacks.length && this.best(rec, kind) < 0) return `Sir. EE cannot work for you: you carry no tool for ${kind.load}`;
    const inv = this.ctx.items.inv(rec), reserve = new Map<number, number>();
    for (const item of keep) {
      const def = world.reg.defs[item];
      if (options.sweep || options.amount !== undefined || def?.type === "item" && def.class === "consumable") reserve.set(item, Math.max(0, inv.total(item) - (options.cargo?.get(item) ?? 0)));
    }
    const job: Job = {
      options, backup, remaining: options.node !== undefined || options.bulk && st.active ? Infinity : options.amount ?? Infinity, before: 0, reserve, destination: 0, haulTo: 0, transfer: "deliver", triedStores: new Set(), ending: null,
      kind, target: kind, covered: 0, c, rec, st, x, z, keep, step: JOB_OUT, wake: world.tick + LOOK_TICKS, node: -1, ax: 0, ay: 0, az: 0, ux: 0, uz: 1,
      hits: 0, idle: 0, swungAt: 0, near: false, gaveUp: new Set(), none: 0, carried: 0, tries: 0, slot: 0, moved: 0, stuck: false, refused: false, opened: 0, stacks: [], occasion: -1, why: "",
    };
    if (!options.resume && !options.relay?.stacks.length && this.full(job) && !pending(job).size) return BAG_FULL;
    this.drop(c, REPLACED);
    const refused = led.take(c);
    if (refused !== "") return `Sir. EE cannot lead you: ${refused}`;
    this.list.push(job);
    this.byClient.set(c, job);
    st.job = job;
    st.jobKind = kind.id;
    if (!options.resume) st.trips = st.stored = 0;
    st.jobWhy = "";
    st.jobAt = world.tick;
    records.dirty.add(rec.pid);
    ee.works(c, this.words(job), kind.sayOff, kind.place);
    if (!options.bag && options.relay?.stacks.length) this.shuttle(job);
    else if (!options.bag && options.cargo?.size && pending(job).size && (!options.repaired || available(job, keep[0]!) >= job.remaining)) this.unload(job);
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
      else if (job.transfer === "fetch") this.shuttle(job);
      else this.homeward(job);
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
    if (!this.stores.isBox(this.kindAt(ref))) return "that is no storage box";
    const box = this.stores.at(c, ref), st = rec.own(EE);
    if (!box) return "Choose a storage box your tribe owns";
    delete st.anchored;
    st.home = box.pid;
    st.homeX = box.x;
    st.homeZ = box.z;
    this.ctx.ee.touch(c);
    return box;
  }

  /** `c`'s home box as it stands now: its record, or what is wrong with it in words. Asked at each use of it. */
  home(c: Client, st: EeState, anchor?: { x: number; z: number }): EntityRecord | string {
    const named = this.storage(c, st.home);
    if (typeof named !== "string") return named;
    return this.stores.list(c, anchor)[0] ?? named;
  }

  private storage(c: Client, pid: number): EntityRecord | string {
    const box = pid === 0 ? undefined : this.ctx.records.byPid.get(pid);
    if (!box || box.at < 0) return BOX_GONE;
    if (!this.stores.isBox(this.kindAt(box.at))) return "the home box is no longer a box";
    if (!this.stores.box(c, pid)) return "the home box is no longer yours to open";
    return box;
  }

  /** A job's turn: a swing of it that landed this tick, each tick at the box, and else a look once a second. */
  step(tick: number): void {
    const list = this.list;
    for (let i = list.length - 1; i >= 0; i--) {
      const job = list[i]!;
      if (job.step === JOB_STORE) this.storing(job, tick);
      else if (job.step === JOB_WORK && job.target.tool && (job.c.did & DID_STRIKE) !== 0) this.struck(job, tick);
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
    else if (!arrived && job.step === JOB_OUT && this.distance(job) <= SEARCH_RADIUS) this.pick(job);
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
    if (why === LED_UNSAFE) return this.guard(job);
    job.occasion = occasion;
    job.why = why;
    if (why && job.options.intervene && occasion !== SAY_NO_JOBS) {
      const what: Intervention = why === BAG_FULL ? "pack" : why === job.kind.noTool ? "tool" : why === job.kind.none ? "depleted" :
        why === BOX_FULL || why === "the carrier is full" || job.options.grow && why === BOX_GONE ? "storage" : why === "the route is unsafe" ? "danger" : "blocked";
      if (job.options.intervene(what, why, pending(job))) {
        this.ctx.led.halt(job.c);
        return this.finish(job, why);
      }
    }
    if (job.options.onDone) {
      const cargo = why ? pending(job) : undefined;
      this.ctx.led.halt(job.c);
      // A lone failed order gives control back with the job's own reason and tally.
      if (why && job.st.queue.length === 1) {
        job.options.onDone(why, cargo);
        if (job.st.job === job) this.finish(job, why);
        return;
      }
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
    if (job.options.node !== undefined) return k.tool === "wood" ? "Clearing a tree for the base" : "Clearing a rock for the base";
    if (job.options.crafting && job.rec.jobs[0]?.item === job.options.crafting.item) return `${k.doing} while crafting`;
    if (job.options.returnAt && job.step < JOB_HOME) return k.doing + " while smelting";
    if (job.step === JOB_OUT) return `To ${k.place} · trip ${trip}`;
    if (job.step < JOB_HOME && job.options.sweep) {
      const what = job.options.bag ? "Filling your pack" : job.step === JOB_PICK ? k.doing : job.target.doing;
      return `${what} · ${ringRadius(job.options.sweep)} m`;
    }
    if (job.step < JOB_HOME) return `${k.doing} · trip ${trip}`;
    const target = this.ctx.records.byPid.get(job.destination);
    const where = target && target.at >= 0 ? "home" : this.ctx.world.reg.vehicle[target?.kind ?? 0] ? "to your vehicle" : "to your tame";
    if (job.transfer === "fetch") return "Collecting the load for home";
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

  private distance(job: Job): number {
    const ents = this.ctx.world.ents, e = job.c.ent;
    return Math.hypot(ents.x[e]! - job.x, ents.z[e]! - job.z);
  }

  private unsafe(job: Job, x: number, z: number): boolean {
    return !this.ctx.ee.safeTrip(job.c, x, z);
  }

  private guard(job: Job): void {
    const { ee, world } = this.ctx;
    if (!ee.care) return this.stop(job, SAY_BLOCKED, "the route is unsafe");
    // A direct order is attached to the queue just after begin returns.
    if (job.st.active && job.st.jobAt !== world.tick) return this.stop(job, SAY_BLOCKED, "the route is unsafe");
    // A watching job looks again: setting out comes back here while the way is still unsafe.
    if (job.step === JOB_WATCH && job.st.jobAt !== world.tick) {
      job.step = JOB_OUT;
      return this.out(job);
    }
    this.unclaim(job);
    job.step = JOB_WATCH;
    job.wake = world.tick + (job.st.jobAt === world.tick ? 1 : 2 * TICK_RATE);
  }

  /** A dangerous site can still have a safe stand within the search area. */
  private out(job: Job): void {
    if (this.full(job)) return this.unload(job);
    if (job.options.crafting || job.options.node !== undefined || job.options.bulk && this.distance(job) <= SEARCH_RADIUS) return this.pick(job);
    this.enter(job, JOB_OUT);
    const atHome = (job.st.anchored || job.st.home) && job.x === job.st.homeX && job.z === job.st.homeZ;
    if (this.distance(job) <= (atHome ? 31 : SITE_REACH) || this.unsafe(job, job.x, job.z)) this.pick(job);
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
    const target = job.options.node;
    if (target !== undefined && !harvest.field.standing(target >> 8, target & 255)) return this.stop(job, SAY_ARRIVED, "");
    if (!job.haulTo && this.full(job)) return this.unload(job);
    const pid = job.rec.pid, claims = this.claims, gave = job.gaveUp, sweep = job.options.sweep;
    let blocked = false, danger = false, radius = SITE_RADIUS, across = false, ford = false;
    const laden = this.ctx.load(job.rec) >= (job.rec.carryWeight?.[1] ?? Infinity);
    // The next one is the nearest to him, not to the middle of the site: he works his way through a place.
    const x = world.ents.x[job.c.ent]!, z = world.ents.z[job.c.ent]!;
    const skip = (key: number): boolean => {
      const table = harvest.field.store.chunks[key >> 8]!, slot = key & 255;
      const nx = table.x[slot]!, nz = table.z[slot]!;
      if (!sweep && (Math.hypot(nx - job.x, nz - job.z) > radius || !this.yields(key, job.kind))) return true;
      if (this.unsafe(job, nx, nz)) return danger = true;
      if (this.claimed(job.c, key) || gave.has(key)) return blocked = true;
      // One over deep water waits until nothing is left on his own bank.
      if (!ford && target === undefined && swims(world, { x, z }, { x: nx, z: nz })) return across = true;
      return false;
    };
    for (let attempt = 0; ; attempt++) {
      if (attempt >= 8) return;
      const choice = sweep && findInSweep(this.ctx, job, JOB_KINDS, k => this.best(job.rec, k) >= 0, skip);
      const range = job.options.crafting ? job.options.crafting.range ?? 12 : radius + Math.hypot(x - job.x, z - job.z);
      if (target !== undefined && skip(target)) {
        if (danger) return this.guard(job);
        return this.stop(job, SAY_BLOCKED, "he could not reach the tree or rock blocking the base");
      }
      const key = target ?? (sweep ? choice?.key ?? -1 : harvest.nearest(x, z, range, job.kind.gathers, skip));
      if (key < 0) {
        if (job.options.crafting) return this.stop(job, SAY_ARRIVED, "");
        if (job.options.returnAt) return this.last(job, SAY_ARRIVED, "");
        if (job.options.bulk && pending(job).size && (radius >= SEARCH_RADIUS ||
            this.ctx.load(job.rec) >= LOAD_SHARE * (job.rec.carryWeight?.[1] ?? Infinity))) return this.unload(job);
        if (!sweep && !job.options.clear && radius < SEARCH_RADIUS) {
          radius = Math.min(radius * 2, SEARCH_RADIUS);
          continue;
        }
        if (across && !ford) {
          ford = true;
          radius = SITE_RADIUS;
          continue;
        }
        if (danger || this.unsafe(job, job.x, job.z)) return this.guard(job);
        if (job.options.clear && !blocked) return this.last(job, SAY_ARRIVED, "");
        if (++job.none >= NONE_MOST) {
          if (blocked) this.last(job, SAY_BLOCKED, "he could not reach a free resource");
          else this.exhausted(job);
        } else job.wake = tick + RETRY_TICKS;
        return;
      }
      if (!sweep && job.kind.tool && !byHand(job.kind, job.options) && this.best(job.rec, job.kind) < 0) return this.last(job, job.kind.sayNoTool, job.kind.noTool);
      if (choice) {
        job.target = choice.kind;
        job.covered = choice.covered;
      }
      job.node = key;
      if (this.aim(job)) {
        const via = { x: job.ax + job.ux * STAND, z: job.az + job.uz * STAND };
        if (!this.unsafe(job, via.x, via.z)) {
          if (laden && job.options.starter) {
            if (!canHaul(world, job.c.ent, job, SITE_REACH, ref => led.mayPass(job.c, ref), via, undefined, this.ctx.mind)) return this.unload(job);
          } else if (laden) {
            const box = this.storage(job.c, job.haulTo);
            if (typeof box === "string" || !canHaul(world, job.c.ent, box, this.stores.reach(job.c), ref => led.mayPass(job.c, ref), via, job, this.ctx.mind)) return this.unload(job);
          }
          if (choice?.missing) {
            if (laden) return this.unload(job);
            if (this.requestTool(job, choice.kind.noTool)) return;
            if (!safeHands(job.rec)) return this.exhausted(job);
          }
          break;
        }
        danger = true;
      }
      gave.add(key);
      job.node = -1;
    }
    job.none = 0;
    claims.set(job.node, { pid, t: tick });
    this.approach(job, false);
  }

  private exhausted(job: Job): void {
    const sweep = job.options.sweep;
    if (sweep) sweep.mask = sweep.ring = 0;
    this.last(job, job.kind.sayNone, job.kind.none);
  }

  /** Avoid turning a mixed run into a search for ingredients absent from the entire area. */
  private toolSupplies(job: Job): boolean {
    const { items, world } = this.ctx, inv = items.inv(job.rec), { reg } = world;
    const canGet = (item: number, count: number): boolean => {
      let have = inv.total(item);
      if (have >= count) return true;
      for (const box of this.stores.list(job.c, job)) {
        have += box.inv?.total(item) ?? 0;
        if (have >= count) return true;
      }
      const source = JOB_KINDS.find(k => k.keeps[0] === reg.ids[item]);
      return !!source && (safeHands(job.rec) || this.best(job.rec, source) >= 0) && !this.depleted(job.c, source, job.x, job.z);
    };
    for (let slot = 0; slot < inv.cap; slot++) {
      const def = reg.defs[inv.item[slot]!];
      if (inv.dur[slot]! > 1 || def?.type !== "item" || def.tool?.on !== job.target.tool) continue;
      if (repairPrice(this.ctx, inv, slot)?.every(n => canGet(n.item, n.count))) return true;
    }
    const def = reg.defs[reg.index.get(job.target.tool === "wood" ? "core:hatchet" : "core:pick") ?? 0];
    return def?.type === "item" && !!def.craft?.needs.every(n => canGet(reg.index.get(n.item)!, n.count));
  }

  private requestTool(job: Job, why: string): boolean {
    if (!job.options.intervene || job.options.sweep && !this.toolSupplies(job)) return false;
    if (!job.options.intervene("tool", why, pending(job), job.target)) return false;
    this.ctx.led.halt(job.c);
    this.finish(job, why);
    return true;
  }

  /** Walks to where a swing reaches the node, on the side found for it; `near`, a step further in. */
  private approach(job: Job, near: boolean): void {
    const ents = this.ctx.world.ents, e = job.c.ent, off = near ? STEP_IN : STAND;
    const x = job.ax + job.ux * off, z = job.az + job.uz * off;
    job.near = near;
    delete job.approachBest;
    job.idle = 0;
    this.enter(job, JOB_NEAR);
    const here = { x: ents.x[e]!, z: ents.z[e]! }, far = Math.hypot(here.x - x, here.z - z);
    const why = this.ctx.led.go(job.c, x, NaN, z, { run: far > RUN_OVER, reach: 1, fly: far > RUN_OVER && swims(this.ctx.world, here, { x, z }) });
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
    if (job.target.tool && !this.arm(job)) return;
    const x = job.ax - job.ux * AIM_INTO, z = job.az - job.uz * AIM_INTO;
    led.face(c, x, job.ay, z);
    if (!this.meets(job, x, z)) return job.near ? this.giveUp(job) : this.approach(job, true);
    this.enter(job, JOB_WORK);
    job.hits = this.hitsLeft(job);
    job.idle = 0;
    job.swungAt = world.tick;
    job.wake = world.tick + (job.target.tool ? LOOK_TICKS : 2);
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
    const reach = !job.target.tool ? 3.5 : reg.reach[job.rec.held >= 0 ? inv.item[inv.hotbar + job.rec.held]! : ents.kind[e]!]!;
    return castWorld(world, ex, ey, ez, dx / l, dy / l, dz / l, reach) === HIT_NODE && rayHit.ref === this.nodeRef(job);
  }

  /** Check every possible drop before committing a swing or a pick. */
  private ready(job: Job): void {
    const { world, harvest, items, led } = this.ctx, inv = items.inv(job.rec);
    if (job.target.tool) {
      const held = inv.hotbar + job.rec.held;
      const heldTool = job.rec.held >= 0 && inv.dur[held]! > 0 ? (world.reg.defs[inv.item[held]!] as ItemDef)?.tool : undefined;
      if (heldTool?.on !== job.target.tool && !this.arm(job)) return;
    }
    const slot = job.rec.held >= 0 ? inv.hotbar + job.rec.held : -1;
    const tool = job.target.tool && slot >= 0 ? inv.item[slot]! : 0;
    const next = nextYield(world, harvest!, job.node, tool);
    if (job.options.sweep) {
      if (!job.keep.some(item => next.has(item))) return this.giveUp(job);
    } else if (!next.has(job.keep[0]!)) return this.last(job, SAY_BLOCKED, "the harvest settings give none of that resource");
    delete job.portion;
    const product = job.options.crafting;
    if (product && job.rec.jobs[0]?.item === product.item) {
      // The craft has already spent its ingredients. Its product must still fit after this hit.
      const load = new Map(next);
      load.set(product.item, (load.get(product.item) ?? 0) + product.count);
      if (!fits(inv, items.table, load) || this.full(job, load)) return this.stop(job, SAY_ARRIVED, "");
    }
    if (!fits(inv, items.table, next)) return this.unload(job);
    const full = this.full(job, next), mixed = job.st.active && !job.st.home && !!job.options.bag;
    if ((mixed || full) && !this.portion(job, next, mixed) && full) return this.unload(job);
    if (tool && job.options.returnAt && inv.dur[slot] === 1) return this.last(job, SAY_ARRIVED, "");
    if (tool && inv.dur[slot] === 1 && job.options.intervene && this.best(job.rec, job.target, slot) < 0) {
      if (!job.options.bag && this.ctx.load(job.rec) >= (job.rec.carryWeight?.[1] ?? Infinity) && pending(job).size) return this.unload(job);
      const why = job.target.tool === "wood" ? "the last wood tool has one use left" : "the last pick has one use left";
      if (this.requestTool(job, why)) return;
    }
    if (job.options.bag) job.before = this.inBag(job);
    if (job.target.tool) led.press(job.c, BTN_PRIMARY, HOLD_TICKS, this.nodeRef(job));
  }

  private inBag(job: Job): number {
    const inv = this.ctx.items.inv(job.rec);
    return job.options.sweep ? job.keep.reduce((sum, item) => sum + inv.total(item), 0) : inv.total(job.keep[0]!);
  }

  /** Production counts gains in the pack. Deliveries count what the destination accepted. */
  private gain(job: Job, units: number): void {
    if (units <= 0) return;
    job.remaining -= units;
    job.options.onGain?.(units);
  }

  private struck(job: Job, tick: number): void {
    const rec = job.rec, left = this.hitsLeft(job);
    if (job.options.sweep && left < job.hits) job.options.sweep.mask |= job.covered;
    job.idle = left < job.hits ? 0 : job.idle + 1;
    job.hits = left;
    job.swungAt = tick;
    const claim = this.claims.get(job.node);
    if (claim?.pid === rec.pid) claim.t = tick;
    if (job.options.bulk && !job.idle) {
      job.gathered = (job.gathered ?? 0) + 1;
      // Limit even weightless harvests and powered trips to one useful load.
      if (job.gathered >= 12 || this.ctx.load(rec) >= 3 * (rec.carryWeight?.[1] ?? Infinity)) return this.unload(job);
    }
    if (job.options.bag) {
      this.gain(job, this.inBag(job) - job.before);
      if (job.remaining <= 0) return this.stop(job, SAY_ARRIVED, "");
    } else if (job.options.sweep && job.options.amount) {
      if (job.keep.reduce((sum, item) => sum + available(job, item) + staged(job, item), 0) >= job.remaining) return this.unload(job);
    } else if (available(job, job.keep[0]!) + staged(job, job.keep[0]!) >= job.remaining) return this.unload(job);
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
    if (job.options.crafting && job.rec.jobs[0]?.item !== job.options.crafting.item) return this.stop(job, SAY_ARRIVED, "");
    if (job.step === JOB_WATCH) return this.guard(job);
    if (job.options.returnAt && tick >= job.options.returnAt && job.step < JOB_HOME) return this.last(job, SAY_ARRIVED, "");
    if (job.step === JOB_PICK) return this.pick(job);
    if (job.step === JOB_HOME) {
      const target = this.destination(job);
      if (typeof target === "string") return this.reroute(job, SAY_NO_BOX, target);
    }
    if (job.step !== JOB_NEAR && job.step !== JOB_WORK) return;
    if (this.unsafe(job, job.ax, job.az)) return this.pick(job);
    if (this.hitsLeft(job) === 0) return this.pick(job);
    if ((job.st.active || job.options.bulk) && job.step === JOB_NEAR) {
      const { led } = this.ctx, distance = led.progress(job.c);
      if (distance === null) return this.approach(job, job.near);
      if (!job.approachBest || distance < job.approachBest.distance - 1 || led.resting(job.c)) job.approachBest = { distance, tick };
      else if (tick - job.approachBest.tick >= 6 * TICK_RATE) return this.giveUp(job);
    }
    if (job.step !== JOB_WORK) return;
    if (tick - job.swungAt >= IDLE_TICKS) return this.missed(job);
    if (job.target.tool) return this.ctx.led.press(job.c, BTN_PRIMARY, HOLD_TICKS, this.nodeRef(job));
    job.wake = tick + Math.ceil(TICK_RATE / 2);
    if (this.pickPlant(job.c, job.node)) this.struck(job, tick);
    else this.missed(job);
  }

  pending(c: Client): Map<number, number> {
    const job = this.of(c);
    return job ? pending(job) : new Map();
  }

  private last(job: Job, occasion: number, why: string): void {
    job.ending = { occasion, why };
    if (!job.options.bag && pending(job).size) return this.unload(job);
    if (!job.options.bag && job.options.relay?.stacks.length) return this.shuttle(job);
    this.stop(job, occasion, why);
  }

  private handOver(job: Job): boolean {
    return !job.options.amount && !job.options.clear && job.st.queue.length > 1 && job.st.queue[0]?.mode === "gather";
  }

  private unload(job: Job): void {
    if (job.options.sweep && job.options.bag) {
      if (this.handOver(job)) return this.stop(job, SAY_ARRIVED, "");
      return this.stop(job, SAY_BLOCKED, "your pack is full. Build storage or assign a carrier");
    }
    if (job.options.bag || !pending(job).size) return this.stop(job, SAY_BLOCKED, BAG_FULL);
    job.transfer = "deliver";
    job.triedStores.clear();
    this.homeward(job);
  }

  private reroute(job: Job, occasion: number, why: string): void {
    this.close(job);
    if (job.transfer === "fetch") return this.stop(job, occasion, why);
    if (job.remaining <= 0) return this.stop(job, SAY_ARRIVED, "");
    job.transfer = "deliver";
    job.triedStores.add(job.destination);
    this.homeward(job, occasion, why);
  }

  /** Use the same storage preference for the weight check and the actual delivery. */
  private destinations(job: Job, load: Map<number, number>, item = 0): EntityRecord[] {
    const boxes = this.stores.list(job.c, job, item);
    return job.options.bulk ? this.stores.delivery(job.c, boxes, item, load.get(item) ?? 0) : boxes;
  }

  /** A full, missing or inaccessible box can leave a partial load for a carrier. */
  private homeward(job: Job, occasion = SAY_NO_BOX, why = ""): void {
    const c = job.c, st = job.st;
    const load = pending(job), item = load.keys().next().value;
    let box = this.stores.box(c, job.haulTo);
    if (!box || job.triedStores.has(box.pid) || item && !this.ctx.items.inv(box).room(item, 0, this.ctx.items.table)) {
      const boxes = this.destinations(job, load, item).filter(b => !job.triedStores.has(b.pid));
      box = boxes[0];
      if (job.options.bulk && boxes.length > 1) {
        const { items } = this.ctx;
        box = boxes.find(b => fits(items.inv(b), items.table, load) && !this.unsafe(job, b.x, b.z)) ?? box;
      }
    }
    if (item !== undefined && !job.options.homeOnly && !job.options.relay?.stacks.length) {
      const spare = this.nearby(c, job.rec, st, job.triedStores, item, job.backup);
      if (spare && spare.pid !== st.carrier) job.backup = spare.pid;
      if (!box || (spare && !this.ctx.items.inv(box).room(item, 0, this.ctx.items.table))) box = spare ?? box;
      else if (spare && this.stageHere(job, spare, box)) {
        box = spare;
        job.transfer = "stage";
      }
    } else if (box && !job.ending && job.options.relay?.stacks.length && !job.triedStores.size && job.transfer !== "fetch") {
      const target = this.carrier(c, job.options.relay.pid);
      if (typeof target !== "string" && this.stageHere(job, target, box)) {
        box = target;
        job.transfer = "stage";
      }
    }
    if (job.transfer === "fetch") job.transfer = "deliver";
    if (!box) {
      const home = this.storage(c, st.home);
      return this.stop(job, occasion, why || (st.home && typeof home === "string" ? home : "no carrier nearby can take the load"));
    }
    this.toStore(job, box);
  }

  /** Stay near the work while more full loads are due, then bring the carrier's share home. */
  private stageHere(job: Job, target: EntityRecord, home: EntityRecord): boolean {
    if (job.haulTo || job.ending || job.transfer === "fetch" || job.options.sweep && job.options.amount || this.handOver(job)) return false;
    const { world, items, records } = this.ctx, ents = world.ents, e = job.c.ent, i = records.entOf.get(target.pid)!;
    const here = Math.hypot(ents.x[i]! - ents.x[e]!, ents.z[i]! - ents.z[e]!);
    const far = Math.hypot(home.x - ents.x[e]!, home.z - ents.z[e]!);
    if (far <= Math.max(job.st.carrier === target.pid ? CARRIER_NEAR : SITE_RADIUS, 2 * here)) return false;
    if (this.unsafe(job, ents.x[i]!, ents.z[i]!)) return false;
    const load = pending(job), primary = job.keep[0]!;
    if ((load.get(primary) ?? 0) + staged(job, primary) >= job.remaining) return false;
    let kg = this.ctx.load(target);
    for (const [item, units] of load) kg += carrierWeight(world, target, item) * units;
    return kg <= (target.carryWeight?.[1] ?? 0) * 0.95 && fits(items.inv(target), items.table, load);
  }

  private toStore(job: Job, box: EntityRecord): void {
    const { world, led, records } = this.ctx, c = job.c;
    this.unclaim(job);
    job.destination = box.pid;
    job.carried = job.options.sweep ? [...pending(job).values()].reduce((n, v) => n + v, 0) : available(job, job.keep[0]!);
    this.enter(job, JOB_HOME);
    const kg = this.ctx.load(job.rec), limit = job.rec.carryWeight?.[1] ?? Infinity, heavy = kg >= limit;
    if (box.at >= 0) {
      if (this.unsafe(job, box.x, box.z)) return this.guard(job);
      if (kg >= LOAD_SHARE * limit) this.ctx.ee.speak(c, SAY_BAG_FULL);
      const y = box.y - world.reg.halfY[box.kind]!;
      const refused = led.go(c, box.x, y, box.z, { run: true, reach: this.stores.reach(c, box), fly: !heavy, pad: true });
      if (refused) this.reroute(job, SAY_BLOCKED, refused);
    } else {
      const e = records.entOf.get(box.pid)!, ents = world.ents;
      const reach = this.carrierReach(box.kind);
      if (this.unsafe(job, ents.x[e]!, ents.z[e]!)) return this.guard(job);
      const refused = led.go(c, ents.x[e]!, ents.y[e]!, ents.z[e]!, { run: true, reach });
      if (refused) this.reroute(job, SAY_BLOCKED, refused);
    }
  }

  private destination(job: Job): EntityRecord | string {
    const rec = this.ctx.records.byPid.get(job.destination);
    if (!rec || rec.at >= 0 || job.destination === job.st.home) return this.storage(job.c, job.destination);
    if (job.destination !== job.st.carrier && !this.ctx.personal(job.rec)) return "the carrier needs an assignment";
    return this.carrier(job.c, job.destination);
  }

  private arrive(job: Job): void {
    const box = this.destination(job);
    if (typeof box === "string") return this.reroute(job, SAY_NO_BOX, box);
    this.enter(job, JOB_STORE);
    job.tries = job.slot = job.moved = job.opened = job.stacks.length = 0;
    job.stuck = job.refused = false;
    if (box.at < 0 && job.c.open !== job.destination) this.knock(job, box);
  }

  private knock(job: Job, box: EntityRecord): void {
    const { led, world, records } = this.ctx;
    const e = records.entOf.get(box.pid)!, ents = world.ents;
    led.face(job.c, ents.x[e]!, ents.y[e]! + world.reg.bodyHeight[box.kind]! / 2, ents.z[e]!);
    this.ctx.openCarrier(job.c, e);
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

  private stage(job: Job, item: number, n: number, before: number): void {
    const relay: Relay = job.options.relay ??= { pid: 0, stacks: [] };
    relay.pid = job.destination;
    const row = relay.stacks.find(([id]) => id === item);
    if (row) row[1] += n;
    else {
      relay.stacks.push([item, n]);
      (relay.reserve ??= []).push(before);
    }
    this.ctx.ee.touch(job.c);
  }

  /** A resume can find part of the load in the pack and part on the carrier. */
  private shuttle(job: Job): void {
    job.transfer = "fetch";
    job.triedStores.clear();
    job.haulTo = 0;
    if (pending(job).size) return this.homeward(job);
    const target = this.carrier(job.c, job.options.relay!.pid);
    if (typeof target === "string") return this.stop(job, SAY_NO_BOX, target);
    this.toStore(job, target);
  }

  /** Pick up byproducts first so the last primary unit arrives home on the last trip. */
  private fetch(job: Job, target: EntityRecord): void {
    const relay = job.options.relay!, inv = this.ctx.items.inv(target);
    const i = relay.stacks.length - 1, [item, count] = relay.stacks[i]!;
    const spare = inv.total(item) - (relay.reserve?.[i] ?? 0);
    if (spare < count) return this.stop(job, SAY_NO_BOX, "some of the carrier load is missing");
    const taken = this.collect(job.c, relay.pid, item, count);
    if (typeof taken === "number") {
      if (taken === count) {
        relay.stacks.pop();
        relay.reserve?.pop();
      } else relay.stacks[i]![1] -= taken;
      this.ctx.ee.touch(job.c);
      if (relay.stacks.length) return;
      relay.pid = 0;
    } else if (!pending(job).size) {
      return this.stop(job, SAY_NO_BOX, typeof taken === "string" ? taken : "the carrier moved out of reach");
    }
    this.close(job);
    job.triedStores.clear();
    this.homeward(job);
  }

  /** Recheck identity and access while open. At most MOVES_A_TICK stacks move in one tick. */
  private storing(job: Job, tick: number): void {
    const { items, ee } = this.ctx, c = job.c, rec = job.rec, box = this.destination(job);
    if (typeof box === "string") return this.reroute(job, SAY_NO_BOX, box);
    if (box.at >= 0) {
      if (!job.opened || !this.stores.reached(c, box)) {
        const action = this.stores.open(c, job, box);
        if (action?.kind === "blocked") return this.reroute(job, SAY_NO_BOX, action.words);
        if (action) {
          this.close(job);
          this.enter(job, JOB_HOME);
          const why = this.ctx.led.go(c, action.x, action.y, action.z, { run: true, reach: action.reach });
          if (why) this.reroute(job, SAY_BLOCKED, why);
          return;
        }
      }
    } else if (c.open !== job.destination) {
      if (tick < job.wake) return;
      if (job.tries >= USE_TRIES) return this.reroute(job, SAY_NO_BOX, "he could not reach the carrier");
      return this.knock(job, box);
    }
    if (job.transfer === "fetch") {
      if (tick >= job.wake) this.fetch(job, box);
      return;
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
      const had = inv.count[s]!, want = Math.min(had, available(job, item), job.options.sweep ? job.remaining : Infinity);
      const send = box.at >= 0 ? want : Math.min(want, carrierRoom(this.ctx.world, box, item, this.ctx.load(box)));
      if (send < want) job.stuck = true;
      if (!send) continue;
      const before = job.transfer === "stage" ? items.inv(box).total(item) : 0;
      const code = box.at >= 0 ? this.stores.move(c, box, s, item, send)
        : this.ctx.move(c, BOX_SELF, s, BOX_OPEN, MOVE_AUTO, send, item);
      const moved = had - (inv.item[s] === item ? inv.count[s]! : 0);
      if (job.transfer === "stage") {
        if (moved > 0) this.stage(job, item, moved, before);
      } else {
        job.moved += moved;
        if (job.options.sweep || item === job.keep[0]) this.gain(job, moved);
      }
      if (moved < send) job.stuck = true;
      if (code !== RESULT_OK && code !== RESULT_FULL) job.refused = true;
    }
    if (job.slot < job.stacks.length || since < BOX_MOVE_TICKS + BOX_BEAT_TICKS) return;
    const moved = this.close(job);
    if (job.transfer === "stage" && !job.refused && !job.stuck) {
      if (this.handOver(job) && job.options.relay?.stacks.length) return this.shuttle(job);
      job.transfer = "deliver";
      return this.out(job);
    }
    if (job.remaining <= 0) return this.stop(job, SAY_ARRIVED, "");
    if (job.refused) return this.reroute(job, SAY_NO_BOX, "the destination would not take the load");
    if (job.stuck) return this.reroute(job, box.at >= 0 ? SAY_BOX_FULL : SAY_BLOCKED, box.at >= 0 ? BOX_FULL : "the carrier is full");
    if (job.options.relay?.stacks.length) return this.shuttle(job);
    if (moved > 0 && (job.options.bulk || this.handOver(job)) && !pending(job).size) return this.stop(job, SAY_ARRIVED, "");
    if (job.ending) return this.stop(job, job.ending.occasion, job.ending.why);
    if (job.options.grow && moved && box.at >= 0 && !job.st.carrier && !this.stores.free(c, job, 2)) {
      return this.stop(job, SAY_BOX_FULL, BOX_FULL);
    }
    if (moved > 0) ee.speak(c, SAY_STORED, moved.toLocaleString("en-US"));
    if (!moved || this.full(job)) return this.stop(job, SAY_BLOCKED, BAG_FULL);
    job.haulTo = 0;
    this.out(job);
  }

  // Put excess from the new hit in a harvest bag. Never drop existing inventory.
  private portion(job: Job, next: Map<number, number>, mixed = false): boolean {
    const { items, harvest } = this.ctx, limit = job.rec.carryWeight?.[1];
    if (!job.st.active || !job.options.amount || !limit || !items.spillHarvest || !harvest || job.options.sweep || pending(job).size) return false;
    const clearing = mixed && job.options.node !== undefined;
    if (!mixed && (harvest.rules?.num("HarvestAmountMultiplier") ?? 1) <= 1) return false;
    if (job.st.home && kilograms(items.table, next) < limit * LOAD_SHARE) return false;
    let free = limit * .9 - this.ctx.load(job.rec);
    if (free < limit * .05) return false;
    const primary = job.keep[0]!, take = new Map<number, number>();
    const inv = items.inv(job.rec);
    for (const item of new Set([primary, ...next.keys()])) {
      const kg = items.table.weight[item]!, max = next.get(item) ?? 0;
      // Before storage, share the pack between ingredients and keep the requested amount first.
      const share = mixed && kg > 0 ? Math.max(item === primary && !clearing ? job.remaining : 0, Math.floor(limit * .15 / kg) - inv.total(item)) : max;
      const units = kg > 0 ? Math.min(max, share, Math.max(0, Math.floor(free / kg))) : max;
      if (item === primary && !clearing && units < 1) return false;
      take.set(item, units);
      free -= units * kg;
    }
    job.portion = take;
    return true;
  }

  /** Check the charge for a dry route to a box with room for the entire load. */
  private full(job: Job, next?: Map<number, number>): boolean {
    const { items, world } = this.ctx, rec = job.rec, limit = rec.carryWeight?.[1] ?? Infinity;
    const kg = Math.max(this.ctx.load(rec), rec.carryWeight?.[0] ?? 0);
    const after = kg + (next ? kilograms(items.table, next) : 0);
    if (job.options.bag) {
      if (job.options.sweep) return after >= LOAD_SHARE * limit;
      // Beside his own crafting he stays light enough to run back with what his hands make.
      if (job.options.crafting) return after >= CRAFT_SHARE * limit;
      // One heavy rock may fill an empty pack: it is taken all the same.
      if (job.options.light && kg >= .3 * limit && after >= LIGHT_SHARE * limit) return true;
      if (after < limit) return false;
      // A starter can lack ingredients before there is anywhere to unload.
      if (job.st.active && !job.st.home && !job.options.starter) return true;
      if ((!next || kg >= limit) && !job.options.starter) return true;
      if (!job.options.amount || !this.ctx.ee.safeTrip(job.c, job.x, job.z, false)) return true;
      return !canHaul(world, job.c.ent, job, SITE_REACH, ref => this.ctx.led.mayPass(job.c, ref), undefined, undefined, this.ctx.mind);
    }
    if (kg < LOAD_SHARE * limit && after < limit) return false;
    if (!next && kg >= limit && !pending(job).size) return true;
    const load = pending(job);
    if (next) for (const [item, n] of next) load.set(item, (load.get(item) ?? 0) + n);
    const item = job.keep[0]!;
    if (!job.options.bulk && (load.get(item) ?? 0) > job.remaining) load.set(item, job.remaining);
    if (after - kilograms(items.table, load) >= limit) return true;
    const safe = (box: EntityRecord) => fits(items.inv(box), items.table, load) && !this.unsafe(job, box.x, box.z) &&
      canHaul(world, job.c.ent, box, this.stores.reach(job.c), ref => this.ctx.led.mayPass(job.c, ref), undefined, job, this.ctx.mind);
    if (job.haulTo) {
      const chosen = this.stores.box(job.c, job.haulTo);
      if (chosen && safe(chosen)) return false;
    }
    for (const box of this.destinations(job, load, item)) {
      if (box.pid === job.haulTo || !safe(box)) continue;
      job.haulTo = box.pid;
      return false;
    }
    return true;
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
    let slot = this.best(rec, job.target);
    if (slot < 0) {
      const hands = job.options.sweep ? safeHands(rec) : byHand(job.kind, job.options) && (!this.ctx.ee.state(c)?.active || safeHands(rec));
      if (hands && (rec.held < 0 || this.ctx.select(c, 255) === RESULT_OK)) return true;
      if (job.options.sweep) this.giveUp(job);
      else this.last(job, job.kind.sayNoTool, job.kind.noTool);
      return false;
    }
    if (slot < inv.hotbar) {
      let to = -1;
      for (let s = inv.hotbar; s < inv.hotbar + HOTBAR_SLOTS && to < 0; s++) {
        if (inv.item[s] === 0 || inv.item[s] === inv.item[slot] && inv.dur[s] === 0 && !(inv.flags[s]! & FLAG_BLUEPRINT)) to = s;
      }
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
  best(rec: EntityRecord, kind: JobKind, except = -1): number {
    const inv = this.ctx.items.inv(rec), defs = this.ctx.world.reg.defs;
    if (inv.hotbar < 0) return -1;
    let best = -1, power = 0;
    const end = inv.hotbar + HOTBAR_SLOTS;
    for (let k = 0; k < end; k++) {
      // The hotbar's slots first, then the bag's.
      const s = k < HOTBAR_SLOTS ? inv.hotbar + k : k - HOTBAR_SLOTS;
      const item = inv.item[s]!;
      if (s === except || item === 0 || inv.dur[s] === 0 || (inv.flags[s]! & FLAG_BLUEPRINT) !== 0) continue;
      const tool = (defs[item] as ItemDef).tool;
      if (tool && tool.on === kind.tool && (tool.power > power || tool.power === power && inv.dur[s]! > inv.dur[best]!)) (best = s), (power = tool.power);
    }
    return best;
  }

  private kindAt(ref: number): number {
    const t = this.ctx.world.structs.chunks[Math.floor(ref / 65536)], slot = ref & 0xffff;
    return t && slot < t.high ? t.kind[slot]! : 0;
  }
}
