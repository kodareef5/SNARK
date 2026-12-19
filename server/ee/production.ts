// A turn checks the live recipe, inventory and plan again. The supervisor owns walking and harvesting.
import type { ItemDef } from "../../shared/content/defs.ts";
import { stationMakes, stationRecipe } from "../../shared/content/kinds/stations.ts";
import { STRUCT_UNITS, TICK_RATE } from "../../shared/coords.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { writeFill } from "../../shared/net/place.ts";
import { BOX_OPEN, BOX_SELF, MOVE_AUTO, RESULT_BODY, RESULT_ENEMY_NEAR, RESULT_FAR, RESULT_FULL, RESULT_LIMIT, RESULT_NO_SUPPORT, RESULT_OBSTRUCTED, RESULT_OK, RESULT_RATE, RESULT_TERRAIN, RESULT_WAIT, SESSION_ALIVE } from "../../shared/net/protocol.ts";
import { ARMOR_SLOTS, FLAG_BLUEPRINT, HOTBAR_SLOTS, blueprintCost, stackOf, type Inventory } from "../../shared/sim/items.ts";
import { group, holds } from "../../shared/sim/alike.ts";
import { poseOf } from "../../shared/world/lattice/frames.ts";
import { PLAN_FILL_REACH, filledAt, planFrame } from "../../shared/world/plan.ts";
import { Found, toldHealth } from "../../shared/world/structures.ts";
import { NO_PIN, STRUCT_LIGHT, STRUCT_REPAIR, STRUCT_USE, cost, repairCostOf } from "../../shared/world/upkeep.ts";
import type { Build } from "../build.ts";
import type { Containers } from "../containers.ts";
import type { Fixtures } from "../fixtures.ts";
import type { Client } from "../game.ts";
import type { Items } from "../items.ts";
import type { Led } from "../led.ts";
import type { Tune } from "./mind/tune.ts";
import type { Plan, Plans } from "../plans.ts";
import type { Progression } from "../progression.ts";
import type { EntityRecord, Records } from "../records.ts";
import type { ServerWorld } from "../world.ts";
import { repairPrice, repairSlot } from "../own.ts";
import { EE, type Ee } from "./ee.ts";
import { permission } from "./settings.ts";
import { preference } from "./guide.ts";
import { JOB_KINDS } from "./jobs.ts";
import { stowable } from "./foraging.ts";
import { Learning } from "./learning.ts";
import { fits, kilograms } from "./loads.ts";
import { STORAGE_NEAR, type Stores } from "./storage.ts";
import { emptyBall, roomFor, spares, type Spare } from "./kit.ts";
import { Homestead, type HomeSite } from "./homestead.ts";
import { Industry } from "./industry.ts";
import { Bags } from "./bags.ts";
import { Clams } from "./clams.ts";
import { Collector } from "./collect.ts";
import { Trap } from "./trap.ts";
import type { Corpses } from "../corpses.ts";
import type { Pins } from "../pins.ts";
import type { Rules } from "../settings/rules.ts";
import { Links } from "./links.ts";
import { Colonies } from "./colonies.ts";
import { Projects } from "./projects.ts";
import { Consolidator } from "./consolidate.ts";
import { CHANGED, Salvage, type SalvagePlan } from "./salvage.ts";
import type { JobKind, Jobs, JobsContext } from "./jobs.ts";

/** The part of its uses a thing has left when he mends it, so that it does not give out half way through a trip. */
const MEND_AT = 0.3;

export interface ProductionContext {
  readonly world: ServerWorld;
  readonly tune: Tune;
  readonly harvest: JobsContext["harvest"];
  readonly jobs: Pick<Jobs, "pickPlant">;
  /** Where a fallen animal's body lies, for what he takes from it (trap.ts). */
  readonly corpses: Pick<Corpses, "at" | "middle">;
  readonly records: Records;
  readonly items: Items;
  readonly led: Led;
  readonly build: Build;
  readonly plans: Plans;
  readonly containers: Containers;
  readonly fixtures: Fixtures;
  readonly progression: Progression;
  readonly move: JobsContext["move"];
  /** As CMD_SELECT does for him: the tool he takes in hand to salvage a wreck. */
  readonly select: JobsContext["select"];
  /** Whether he may safely go to a place (Ee.safeTrip). */
  readonly ee: Pick<Ee, "safeTrip" | "touch">;
  readonly stores: Stores;
  readonly rules: Pick<Rules, "num">;
  /** The tribe's pins on the map, on which he marks an animal worth having (collect.ts). */
  readonly pins?: Pick<Pins, "of" | "place" | "edit" | "remove" | "onTaken">;
  /** Names a creature of his tribe's (Taming.call). */
  readonly name?: (c: Client, rec: EntityRecord, name: string) => number;
  /** The survivor whose harvest or pack left a bag that lies on the ground, or 0 (Death.ownerOf). */
  readonly bagOwner?: (pid: number) => number;
}

interface Pending {
  pid: number;
  item: number;
  count: number;
  total: number;
  before: number;
  until: number;
  fired: boolean;
  lit: boolean;
  charcoal?: number;
  spoiled?: number;
  prior: Record<number, number>;
}

/** The share of what he can carry at which he takes what he took down for the Tek hall to the boxes. */
const LADEN = 0.8;

export interface ProductionTask {
  /** "works" is an order of the home's industry: a station to build when its item is a station's piece, else a round of them all. */
  mode: "make" | "build" | "repair" | "works" | "project";
  item: number;
  amount: number;
  plan: number;
  autopilot?: boolean;
  field?: string;
  link?: string;
  noBuild?: boolean;
  noProcess?: boolean;
  noStores?: boolean;
  approved?: number[] | "menu";
  home?: number;
  stores?: number[];
  slot?: number;
  /** The uses a tool may have left and still be mended, 1 unless given. */
  worn?: number;
  made?: number;
  cursor?: number;
  retry?: number;
  deferred?: number;
  retried?: boolean;
  opened?: number;
  fire?: number;
  pending?: Pending;
  anchor?: { x: number; z: number };
}

export type Supplies = { item: number; count: number }[];
/** What went into a box, which one, and how many of it he held before. */
export interface Stored { pid: number; item: number; count: number; held: number }

export interface HandCraft {
  item: number;
  count: number;
  nearby?: { item: number; count: number; pid: number }[];
  ingredient?: { material: string; amount: number };
  approach?: { x: number; y: number; z: number; reach: number };
}

export type ProductionStep = { words: string; progress?: number } & (
  // With `pad` false, a walk that finds no way there does not turn into a trip by teleport pad: for a place near home.
  // `missed`, as an outing's `failed`: the walk ended short, and true says the job has another place to try next. A job
  // that knows other places must give it, for a walk with no way is tried only once more before the job is given up.
  { kind: "go"; x: number; y: number; z: number; reach: number; pad?: false; fly?: false; missed?(why: string): boolean }
  | { kind: "train"; level: number; ingredient?: HandCraft["ingredient"] }
  | { kind: "gather"; material: string; amount: number; keep: Supplies }
  | { kind: "supply"; item: number; amount: number; keep: Supplies }
  | { kind: "wait"; wake?: number; taken?: { item: number; count: number }; craft?: HandCraft }
  | { kind: "blocked"; approval?: number[] } | { kind: "done" }
);

const gather = new Map([
  ["core:wood", "wood"], ["core:thatch", "thatch"], ["core:stone", "stone"], ["core:flint", "flint"],
  ["core:fiber", "fiber"], ["core:berry", "berries"], ["core:ore", "metal"],
]);

const blocked = (words: string): ProductionStep => ({ kind: "blocked", words });
const wait = (words: string, wake?: number): ProductionStep => ({ kind: "wait", words, wake });
const done = (words: string): ProductionStep => ({ kind: "done", words });
const STATION_RADIUS = 32;
const MAX_DEPTH = 8;
const bulk = new Set(["core:ingot", "core:paste", "core:polymer", "core:sparkpowder"]);

// A fire cooks one piece at a time. At the same tick spoilage settles first.
export function freshBatch({ world: { reg }, items: { table } }: Pick<ProductionContext, "world" | "items">, raw: number): number {
  const cooked = reg.cooksInto[raw]!, ticks = reg.cookTicks[raw]!, life = table.spoilTicks[raw]!;
  if (!cooked || !ticks) return 0;
  return Math.max(1, Math.min(stackOf(raw, 0, table), stackOf(cooked, 0, table), life ? Math.floor((life - 1) / ticks) : Infinity));
}

function slotOf(inv: Inventory, item: number, blueprint = false, prior?: Record<number, number>): number {
  for (let s = 0; s < inv.cap; s++) {
    if (inv.item[s] === item && ((inv.flags[s]! & FLAG_BLUEPRINT) !== 0) === blueprint && inv.count[s]! > (prior?.[s] ?? 0)) return s;
  }
  return -1;
}

export function spareSlot(inv: Inventory, item: number): number {
  return inv.item.findIndex((id, i) => id === item && !(inv.flags[i]! & FLAG_BLUEPRINT) && inv.dur[i]! > 0);
}

export class Production {
  readonly homestead: Homestead;
  readonly salvage: Salvage;
  readonly learning: Learning;
  readonly industry: Industry;
  readonly clams: Clams;
  /** His pen and his crossbow, for the keratin of what fights back (trap.ts). */
  readonly trap: Trap;
  /** The animals he has seen and would have, and the trips on which he tames them (collect.ts). */
  readonly collector: Collector;
  /** The bags that lie about him, and which of them are worth a step aside (bags.ts). */
  readonly bags: Bags;
  /** What a finished home builds next, from plans (projects.ts). */
  readonly projects: Projects;
  /** Moves what many chests hold into the vaults (consolidate.ts). */
  readonly consolidator: Consolidator;
  readonly colonies: Colonies;
  readonly links: Links;
  private readonly ctx: ProductionContext;
  private readonly found = new Found();

  constructor(ctx: ProductionContext) {
    this.ctx = ctx;
    this.homestead = new Homestead(ctx);
    this.salvage = new Salvage(ctx);
    this.learning = new Learning(ctx);
    this.clams = new Clams(ctx, this);
    this.trap = new Trap(ctx, this);
    this.collector = new Collector(ctx, this);
    this.bags = new Bags(ctx, c => this.trap.busy(c) || this.collector.busy(c));
    this.industry = new Industry(ctx, this);
    this.projects = new Projects(ctx, this);
    this.consolidator = new Consolidator(ctx, this);
    this.colonies = new Colonies(ctx, this);
    this.links = new Links(ctx, this);
  }

  /** What of a home he is taking down for its Tek hall: one batch at a time (Homestead.takeDown). */
  private readonly rebuilding = new WeakMap<HomeSite, SalvagePlan>();
  private tekItems?: Set<number>;
  /** The settle jobs whose survivor is on his way to the boxes with what he took down. */
  private readonly unloading = new WeakSet<ProductionTask>();

  /** The items that set down a piece of the Tek tier. */
  private tekPieces(): Set<number> {
    const { reg } = this.ctx.world;
    return this.tekItems ??= new Set(reg.pieceItem.filter((item, kind) => item && reg.ids[kind]?.endsWith("_tek")));
  }

  /**
   * His next step in taking down what the Tek hall replaces, or nothing when it is the builder's turn. A batch is planned
   * afresh when the last is done or the house changed under it. Inside the house he walks. What he takes down comes into
   * his pack: when it is full he puts it in the home's boxes and comes back.
   */
  rebuild(c: Client, site: HomeSite, task: ProductionTask): ProductionStep | undefined {
    // Once he has set off for the boxes he puts all of it away before he goes back to the house.
    const me = this.ctx.records.byPid.get(c.pid)!, bag = this.ctx.items.inv(me), tek = this.tekPieces();
    const unload = () => {
      const put = this.putAway(c, task, { pick: slot => !tek.has(bag.item[slot]!) });
      if (!put) this.unloading.delete(task);
      else this.unloading.add(task);
      return put && (put.kind === "go" ? { ...put, fly: false } : put) as ProductionStep | undefined;
    };
    // What an older piece comes down as is heavy: he unloads before he is too laden to walk to the next.
    const [load, most] = me.carryWeight ?? [0, Infinity];
    if (this.unloading.has(task) || load >= LADEN * most) {
      const put = unload();
      if (put) return put;
    }
    let plan = this.rebuilding.get(site);
    for (let tries = 0; tries < 2; tries++) {
      if (!plan?.rows.length) {
        const pids = this.homestead.takeDown(c, site);
        if (!pids.length) {
          this.rebuilding.delete(site);
          return;
        }
        const made = this.salvage.rebuild(c, site, pids);
        if (typeof made === "string") return { kind: "blocked", words: made };
        this.rebuilding.set(site, plan = made);
        site.hall = true;
      }
      const step = this.salvage.step(c, plan);
      if (step.kind === "blocked" && step.words === CHANGED && !tries) {
        plan = undefined;
        continue;
      }
      if (step.kind === "blocked" && /pack/.test(step.words)) {
        // The game gives a piece back whole only for a while after it went up: an older one comes down as part of what it
        // cost. All that goes in the boxes but the Tek pieces he builds with (spares() keeps his gear).
        const put = unload();
        if (put) return put;
      }
      if (step.kind === "done") {
        this.rebuilding.delete(site);
        return { kind: "wait", words: step.words };
      }
      return step.kind === "go" ? { ...step, fly: false } : step;
    }
    return { kind: "blocked", words: CHANGED };
  }

  interrupt(c: Client, task: ProductionTask): void {
    if (task.fire) {
      const box = this.ctx.records.byPid.get(task.fire), me = this.ctx.records.byPid.get(c.pid);
      if (box?.fire && me && !box.jobs.length && this.owns(c, me, box)) this.ctx.stores.quench(c, box);
      delete task.fire;
    }
    if (task.opened && c.open === task.opened) this.ctx.containers.close(c);
    delete task.opened;
  }

  next(c: Client, task: ProductionTask): ProductionStep {
    const { records, world, plans } = this.ctx;
    const me = records.byPid.get(c.pid);
    if (!me || me.out || c.ent < 0 || c.state !== SESSION_ALIVE) return blocked("I need you awake to work");
    if (task.mode === "build" && task.noBuild) return blocked("Building is off");
    const plan = task.mode === "build" ? plans.byId.get(task.plan) : undefined;
    if (task.mode === "build" && (!plan || !world.trust.sameTribe(me.team, plan.team))) {
      this.interrupt(c, task);
      return blocked("I need an active plan from your tribe");
    }
    task.anchor ??= { x: world.ents.x[c.ent]!, z: world.ents.z[c.ent]! };
    const result = task.pending ? this.finish(c, me, task, task.pending)
      : task.mode === "works" ? this.industry.step(c, me, task)
      : task.mode === "project" && task.link ? this.links.step(c, me, task)
      : task.mode === "project" && task.field ? this.colonies.step(c, me, task)
      : task.mode === "project" ? this.projects.step(c, me, task)
      : task.slot !== undefined ? this.mend(c, me, task, task.slot)
      : plan ? this.fill(c, me, task, plan)
      : task.mode === "repair" ? this.repair(c, me, task)
      : (task.made ?? 0) >= task.amount ? this.completed(task)
      : this.make(c, me, task, task.item, [], task.amount - (task.made ?? 0));
    if (result.kind !== "wait") this.interrupt(c, task);
    // Units of his own queue count as each comes out.
    const queue = result.kind === "wait" && task.pending?.pid === me.pid ? task.pending : undefined;
    // A step that counts its own headway says so (trap.ts): its arrows and its walls are no units made.
    result.progress ??= (task.made ?? 0) + (queue ? Math.max(0, Math.min(queue.count, this.ctx.items.inv(me).total(queue.item) - queue.before)) : 0);
    return result;
  }

  /** Brings one of a station's piece to his pack: from a box, or made of what the boxes hold. */
  piece(c: Client, me: EntityRecord, task: ProductionTask, item: number): ProductionStep {
    return this.source(c, me, task, item, 1, []);
  }

  private supplies(c: Client, task: ProductionTask, item: number): EntityRecord[] {
    if (task.noStores) return [];
    const { stores } = this.ctx;
    const boxes = stores.list(c, task.anchor, 0, [task.home, ...task.stores ?? []]).filter(box => box.inv?.total(item));
    const open = task.autopilot ? stores.forHome(c, boxes) : boxes;
    return open.length ? open : stores.shutWith(c, item);
  }

  /** Prefer one stop for what fits this trip. A box already open takes precedence. */
  private supply(c: Client, task: ProductionTask, item: number, count: number): EntityRecord | undefined {
    const boxes = this.supplies(c, task, item);
    if (!task.autopilot || boxes.length < 2) return boxes[0];
    const opened = task.opened && boxes.find(b => b.pid === task.opened);
    if (opened) return opened;
    let best = boxes[0], most = 0;
    for (const box of boxes) {
      const held = box.inv!.total(item);
      if (held >= count) return box;
      if (held > most) (most = held), (best = box);
    }
    return best;
  }

  /** What the boxes hold of an ingredient, with what stands for it (shared/sim/alike.ts). */
  boxed(c: Client, task: ProductionTask, item: number): number {
    return group(this.ctx.world.reg, item).reduce((sum, k) => sum + this.supplies(c, task, k).reduce((n, box) => n + box.inv!.total(k), 0), 0);
  }

  /**
   * A bill with each ingredient that another stands for told as the stacks he will use: what the station holds already,
   * then his pack's, then the boxes', the material the recipe names before the other. What none of them holds is left
   * under the name of the recipe, and that is what he looks for. A recipe counts both together, and every step that
   * fetches or loads moves one of them, so the choice is made here and nowhere else.
   */
  private stacks(c: Client, me: EntityRecord, task: ProductionTask, on: EntityRecord, bill: Supplies): { item: number; count: number }[] {
    const { items, world: { reg } } = this.ctx;
    return bill.flatMap(({ item, count }) => {
      if (!reg.alike[item]) return [{ item, count }];
      const kin = group(reg, item), use = new Map<number, number>();
      let left = count;
      const draw = (from: (k: number) => number) => {
        for (const k of kin) {
          const n = Math.min(left, from(k));
          if (n > 0) use.set(k, (use.get(k) ?? 0) + n);
          left -= Math.max(0, n);
        }
      };
      draw(k => items.inv(on).total(k));
      if (on !== me) draw(k => items.inv(me).total(k));
      draw(k => this.supplies(c, task, k).reduce((n, box) => n + box.inv!.total(k), 0));
      if (left > 0) use.set(item, (use.get(item) ?? 0) + left);
      return [...use].map(([k, n]) => ({ item: k, count: n }));
    });
  }

  /** Whether he has learned to make a thing, or may learn it for the order. */
  private known(me: EntityRecord, id: number): boolean {
    const def = this.ctx.world.reg.defs[id];
    return def?.type === "item" && !!def.craft && !this.learning.quote(me, [id], me.part(EE)?.engram).why;
  }

  /** Whether he can pay `n` of an ingredient: out of his pack and his boxes, or off the ground. */
  private canSupply(c: Client, me: EntityRecord, task: ProductionTask, id: number, n: number): boolean {
    const { items, world: { reg } } = this.ctx, inv = items.inv(me);
    if (holds(reg, inv, id) + this.boxed(c, task, id) >= n) return true;
    const raw = gather.get(reg.ids[id]!);
    if (raw === "thatch" || raw === "wood" || raw === "stone") return true;
    if (raw !== "flint") return false;
    return this.known(me, reg.index.get("core:pick") ?? 0) || inv.item.some((k, i) =>
      inv.dur[i]! > 0 && (reg.defs[k] as ItemDef | null)?.tool?.on === "stone");
  }

  /** The task that mends a spent tool of `kind`, or makes one. */
  tool(c: Client, kind: JobKind, home: number, stores: number[], x: number, z: number): ProductionTask | undefined {
    const { records, items, world } = this.ctx, { reg } = world;
    const me = records.byPid.get(c.pid);
    if (!me || !kind.tool) return;
    const inv = items.inv(me);
    const item = reg.index.get(kind.tool === "wood" ? "core:hatchet" : "core:pick") ?? 0;
    const task: ProductionTask = { mode: "make", amount: 1, item, plan: 0, home, stores, anchor: { x, z } };
    const st = me.part(EE);
    if (st && !permission(st, "stores")) task.noStores = true;
    let power = 0, best: ProductionTask | undefined;
    const mend = !st || permission(st, "mend");
    for (let slot = 0; mend && slot < inv.cap; slot++) {
      const id = inv.item[slot]!, def = reg.defs[id];
      if (inv.dur[slot]! > 1 || def?.type !== "item" || def.tool?.on !== kind.tool || def.tool.power <= power) continue;
      if (!repairPrice(this.ctx, inv, slot)?.every(n => this.canSupply(c, me, task, n.item, n.count))) continue;
      best = { ...task, item: id, slot };
      power = def.tool.power;
    }
    if (best) return best;
    const def = reg.defs[item];
    if (this.known(me, item) && def?.type === "item" && def.craft?.needs.every(n => this.canSupply(c, me, task, reg.index.get(n.item)!, n.count))) return task;
  }

  /**
   * What he carries that is mostly spent or broken and that he can pay to mend, one of each kind: what his hotbar holds,
   * then the armor on him, then a tool or weapon in his pack of which he carries no sound one. Broken things come first.
   * `out` is one that is broken where he uses it, which is worth the way home.
   */
  gear(c: Client, home: number, stores: number[], x: number, z: number): { task: ProductionTask; name: string; out: boolean }[] {
    const { records, items, world: { reg } } = this.ctx, me = records.byPid.get(c.pid), found: { task: ProductionTask; name: string; out: boolean }[] = [];
    if (!me) return found;
    const inv = items.inv(me), st = me.part(EE), seen = new Set<number>();
    const worn = (slot: number) => Math.floor(items.maxDur(inv.item[slot]!, inv.quality[slot]!) * MEND_AT);
    const spent = (slot: number) => inv.dur[slot]! <= worn(slot);
    const used = inv.hotbar < 0 ? [] : Array.from({ length: HOTBAR_SLOTS + ARMOR_SLOTS }, (_, i) => inv.hotbar + i);
    for (const slot of [...used, ...Array.from({ length: inv.bag }, (_, i) => i)]) {
      const item = inv.item[slot]!, def = reg.defs[item];
      // What a vessel has left is its water, which he fills and does not mend.
      if (!item || seen.has(item) || def?.type !== "item" || def.use?.holds || !spent(slot)) continue;
      const price = repairPrice(this.ctx, inv, slot);
      if (!price) continue;
      if (slot < inv.bag && (!def.tool && !reg.weapon[item] ||
        inv.item.some((k, i) => k === item && i !== slot && !(inv.flags[i]! & FLAG_BLUEPRINT) && !spent(i)))) continue;
      const task: ProductionTask = { mode: "make", amount: 1, item, plan: 0, home, stores, anchor: { x, z }, slot, worn: worn(slot) };
      if (st && !permission(st, "stores")) task.noStores = true;
      if (!price.every(n => this.canSupply(c, me, task, n.item, n.count))) continue;
      seen.add(item);
      found.push({ task, name: this.ctx.progression.made(item), out: slot >= inv.bag && !inv.dur[slot] });
    }
    return found.sort((a, b) => Number(b.out) - Number(a.out));
  }

  private mend(c: Client, me: EntityRecord, task: ProductionTask, slot: number): ProductionStep {
    const inv = this.ctx.items.inv(me);
    if (inv.item[slot] !== task.item || inv.dur[slot]! > (task.worn ?? 1)) return done("Checking tools");
    const price = repairPrice(this.ctx, inv, slot);
    if (!price) return blocked("I cannot repair that tool");
    const cost = this.stacks(c, me, task, me, price);
    for (const n of cost) {
      const short = n.count - inv.total(n.item);
      if (short > 0) return this.source(c, me, task, n.item, short, [], cost);
    }
    const name = this.ctx.progression.made(task.item);
    return repairSlot(this.ctx, c, slot) === RESULT_OK ? done(`Repaired ${name}`) : blocked(`I could not repair ${name}`);
  }

  /** Mends the thing in a slot of his for other work he is at, out of his pack and his boxes. Null where they do not pay for it. */
  refit(c: Client, me: EntityRecord, task: ProductionTask, slot: number): ProductionStep | null {
    const { items, progression, world: { reg } } = this.ctx, inv = items.inv(me), price = repairPrice(this.ctx, inv, slot);
    if (!price?.every(n => holds(reg, inv, n.item) + this.boxed(c, task, n.item) >= n.count)) return null;
    const cost = this.stacks(c, me, task, me, price);
    for (const n of cost) {
      const short = n.count - inv.total(n.item);
      if (short <= 0) continue;
      const step = this.source(c, me, task, n.item, short, [], cost);
      if (step.kind !== "wait") this.interrupt(c, task);
      return step;
    }
    this.interrupt(c, task);
    return repairSlot(this.ctx, c, slot) === RESULT_OK ? wait(`Mended ${progression.made(inv.item[slot]!)}`) : null;
  }

  // Take the pieces for a whole stretch while the store is open. Leave room for walking.
  /** The first material the rest of a bill lacks that he can gather while his hands work, and how much of it. */
  ahead(c: Client, bill: Supplies, stock?: readonly EntityRecord[]): HandCraft["ingredient"] {
    const { records, items, world: { reg } } = this.ctx, me = records.byPid.get(c.pid);
    if (!me) return;
    const bag = items.inv(me), lack = new Map<number, number>();
    for (const part of bill) {
      const craft = (reg.defs[part.item] as ItemDef | undefined)?.craft;
      for (const n of craft?.needs ?? []) {
        const item = reg.index.get(n.item)!;
        lack.set(item, (lack.get(item) ?? 0) + n.count * Math.ceil(part.count / (craft!.count ?? 1)));
      }
    }
    // A pack holds part of the bill. He gathers each material up to that part, the least covered first.
    let kg = 0;
    for (const [item, count] of lack) kg += count * items.table.weight[item]!;
    // While earning a level, fill gaps across the entire bill, including goods already put away.
    const part = stock ? 1 : Math.min(1, (me.carryWeight?.[1] ?? Infinity) * .6 / Math.max(kg, 1e-6));
    let best: HandCraft["ingredient"], least = 1;
    for (const [item, count] of lack) {
      const material = gather.get(reg.ids[item]!), want = Math.ceil(count * part);
      const have = bag.total(item) + (stock?.reduce((n, box) => n + items.inv(box).total(item), 0) ?? 0);
      if (material && have < want && have / want < least) least = have / want, best = { material, amount: want - have };
    }
    return best;
  }

  prefetch(c: Client, task: ProductionTask, bill: { item: number; count: number }[]): ProductionStep | undefined {
    const me = this.ctx.records.byPid.get(c.pid);
    if (!me || me.out || c.ent < 0) return;
    const { items } = this.ctx, inv = items.inv(me), room = (me.carryWeight?.[1] ?? Infinity) * .9 - inv.weight(items.table);
    for (const n of bill) {
      // Leave room for the workshop when the next part still has to be made.
      if (task.autopilot && n !== bill[0]) break;
      const kg = items.table.weight[n.item]!;
      const take = Math.min(n.count, inv.room(n.item, 0, items.table), kg ? Math.floor(room / kg) : n.count);
      if (take <= 0) continue;
      const box = this.supply(c, task, n.item, take);
      if (!box || (task.opened && box.pid !== task.opened)) continue;
      return this.transfer(c, me, task, box, n.item, take, true);
    }
  }

  prepare(c: Client, task: ProductionTask, bill: { item: number; count: number }[]): ProductionStep {
    const me = this.ctx.records.byPid.get(c.pid);
    if (!me || me.out || c.ent < 0) return blocked("I need you awake to build");
    const first = bill[0];
    const result = task.pending ? this.finish(c, me, task, task.pending) : first ?
      this.prefetch(c, task, bill) ?? this.source(c, me, task, first.item, first.count, []) : done("Pieces ready");
    if (result.kind !== "wait") this.interrupt(c, task);
    return result;
  }

  private completed(task: ProductionTask): ProductionStep {
    return done(`Made ${task.made} × ${this.ctx.progression.made(task.item)}`);
  }

  /** With `near`, the box with room that is nearest him comes before a fuller stack across the house. */
  inventory(c: Client, task: ProductionTask, item: number, near = false): { pid: number; count: number; space: number } {
    const { stores, items, records } = this.ctx;
    // A dedicated box is only for its own thing, his player's orders too: one put in it first would be all it ever held.
    let boxes = stores.fit(c, stores.list(c, task.anchor, near ? 0 : item, [task.home, ...task.stores ?? []]), item);
    if (task.autopilot) boxes = stores.delivery(c, boxes, item, records.byPid.get(c.pid)?.inv?.total(item) ?? 0);
    let count = 0, pid = 0, space = 0;
    for (const box of boxes) {
      const inv = items.inv(box);
      count += inv.total(item);
      const room = inv.room(item, 0, items.table);
      if (!pid && room > 0) pid = box.pid;
      space += room;
    }
    return { pid: pid || boxes[0]?.pid || 0, count, space };
  }

  stocked(c: Client, pid: number, item: number): number | null {
    const { stores, items } = this.ctx, box = stores.box(c, pid);
    if (!box || !stores.reached(c, box)) return null;
    return items.inv(box).total(item);
  }

  store(c: Client, task: ProductionTask, pid: number, item: number, amount: number, take: boolean | "tool" = false): ProductionStep {
    const { records } = this.ctx;
    const me = records.byPid.get(c.pid), box = this.ctx.stores.box(c, pid);
    if (!me || me.out || c.ent < 0 || c.state !== SESSION_ALIVE || !box) return blocked("I need access to that store");
    if (amount === 0) return this.open(c, me, task, box) ?? done("Checking supplies");
    if (!(amount > 0) || !item) return blocked("I need an item and quantity to move");
    const step = this.transfer(c, me, task, box, item, amount, take);
    if (step.kind === "blocked" || step.kind === "go") this.interrupt(c, task);
    return step;
  }

  private repair(c: Client, me: EntityRecord, task: ProductionTask): ProductionStep {
    const { world, items, progression, led } = this.ctx, { structs, reg, ents } = world;
    const home = this.home(c, me, task);
    const { x, z } = home ?? task.anchor!, r = task.autopilot && me.part(EE)?.site?.progressive ? 32 : 20;
    const n = structs.query(x - r, z - r, x + r, z + r, this.found);
    let best = -1, distance = Infinity;
    for (let i = 0; i < n; i++) {
      const ref = this.found.refs[i]!, s = ref & 0xffff, t = structs.chunks[ref >>> 16]!, k = t.kind[s]!;
      if (t.hp[s]! >= reg.maxHp[k]! || !world.trust.sameTribe(me.team, t.owner[s]!)) continue;
      if (Math.hypot(t.x[s]! - x, t.z[s]! - z) > r || !repairCostOf(reg, k, toldHealth(t.hp[s]!, reg.maxHp[k]!))) continue;
      const d = Math.hypot(t.x[s]! - ents.x[c.ent]!, t.z[s]! - ents.z[c.ent]!, t.y[s]! - ents.y[c.ent]!);
      if (d < distance) {
        distance = d;
        best = ref;
      }
    }
    if (best < 0) return done(task.made ? `Repaired ${task.made} pieces` : "No damaged tribe pieces nearby");
    const s = best & 0xffff, t = structs.chunks[best >>> 16]!, k = t.kind[s]!;
    const name = progression.made(reg.pieceItem[k]!);
    const inv = items.inv(me);
    repairCostOf(reg, k, toldHealth(t.hp[s]!, reg.maxHp[k]!));
    for (let i = 0; i < cost.n; i++) {
      const item = cost.item[i]!, short = cost.count[i]! - holds(reg, inv, item);
      if (short > 0) return this.source(c, me, task, item, short, []);
    }
    const tx = t.x[s]!, ty = t.y[s]!, tz = t.z[s]!;
    led.face(c, tx, ty, tz);
    const code = this.act(c, best, STRUCT_REPAIR);
    if (code === RESULT_FAR && Math.hypot(tx - ents.x[c.ent]!, tz - ents.z[c.ent]!) > 2.5) {
      return { kind: "go", x: tx, y: ty - reg.halfY[k]!, z: tz, reach: 2.5, words: `Going to repair ${name}` };
    }
    if (code === RESULT_WAIT) return blocked(`${name} took damage too recently to repair`);
    if (code !== RESULT_OK) return blocked(`I couldn't repair ${name}`);
    task.made = (task.made ?? 0) + 1;
    return task.amount > 0 && task.made >= task.amount ? done(`Repaired ${name}`) : wait(`Repaired ${name}`);
  }

  /** Fills a plan of his tribe's a piece at a time, for a project of his own (projects.ts) as for a player's order. */
  fillPlan(c: Client, me: EntityRecord, task: ProductionTask, plan: Plan): ProductionStep {
    return this.fill(c, me, task, plan);
  }

  private fill(c: Client, me: EntityRecord, task: ProductionTask, plan: Plan): ProductionStep {
    const { items, world, build, progression } = this.ctx;
    const { reg, ents } = world;
    let cursor = task.cursor ?? 0;
    while (cursor < plan.order.length && filledAt(plan.filled, plan.order[cursor]!)) cursor++;
    if (cursor >= plan.order.length && task.deferred !== undefined) {
      cursor = task.deferred;
      delete task.deferred;
      task.retried = true;
      while (cursor < plan.order.length && filledAt(plan.filled, plan.order[cursor]!)) cursor++;
    }
    if (task.cursor !== cursor) task.retry = 0;
    task.cursor = cursor;
    if (plan.left === 0) return done("Plan complete");
    if (cursor >= plan.order.length) return blocked("I lost the next piece of the plan");
    const i = plan.order[cursor]!, p = plan.placed, kind = p.kind[i]!, item = reg.pieceItem[kind]!;
    if (!item) return blocked("The next piece has no matching item");
    const bag = items.inv(me);
    const pose = { x: 0, y: 0, z: 0, yaw: 0, tw: 0 };
    poseOf(planFrame(world.structs, plan), p.k0[i]!, p.k1[i]!, reg.forms, kind, pose);
    const x = pose.x / STRUCT_UNITS, y = pose.y / STRUCT_UNITS, z = pose.z / STRUCT_UNITS;
    const flat = Math.hypot(x - ents.x[c.ent]!, z - ents.z[c.ent]!);
    if (!bag.total(item) || task.opened) {
      const totals = new Map<number, number>();
      for (let j = cursor; j < plan.order.length; j++) {
        const index = plan.order[j]!;
        if (filledAt(plan.filled, index)) continue;
        const part = reg.pieceItem[p.kind[index]!]!;
        totals.set(part, (totals.get(part) ?? 0) + 1);
      }
      const bill = [...totals].map(([item, n]) => ({ item, count: n - bag.total(item) })).filter(n => n.count > 0);
      if (!bag.total(item)) {
        const step = this.prepare(c, task, bill);
        if (step.kind === "wait" && step.craft?.item === item && flat > PLAN_FILL_REACH - 2) {
          step.craft.approach = { x, y: world.hf.heightAt(x, z), z, reach: 6 };
        }
        return step;
      }
      const more = this.prefetch(c, task, bill);
      if (more) return more;
      this.interrupt(c, task);
    }
    const name = progression.made(item);
    if (Math.hypot(flat, y - ents.y[c.ent]!) > PLAN_FILL_REACH - 2) {
      if (flat < 6) return blocked(`${name} is out of vertical reach`);
      return { kind: "go", x, y: world.hf.heightAt(x, z), z, reach: 6, words: `Approaching the plan for ${name}` };
    }
    const w = new BitWriter(32);
    writeFill(w, plan.id, i);
    const code = build.place(c, new BitReader(w.bytes()));
    if (code === RESULT_RATE) return wait("Waiting for the next building turn");
    if (code === RESULT_BODY && flat < 3 && (task.retry ?? 0) < 2) {
      task.retry = (task.retry ?? 0) + 1;
      const dx = ents.x[c.ent]! - x, dz = ents.z[c.ent]! - z;
      const sx = x + (flat ? dx / flat : 1) * 4, sz = z + (flat ? dz / flat : 0) * 4;
      return { kind: "go", x: sx, y: world.hf.heightAt(sx, sz), z: sz, reach: 1, words: `Stepping clear of ${name}` };
    }
    if (code === RESULT_BODY || code === RESULT_OBSTRUCTED || code === RESULT_NO_SUPPORT) {
      if (!task.retried && cursor + 1 < plan.order.length) {
        task.deferred ??= cursor;
        task.cursor++;
        task.retry = 0;
        return wait(`I'll come back to ${name} once the way is clear`);
      }
      if ((task.retry ?? 0) < 4) {
        task.retry = (task.retry ?? 0) + 1;
        return wait(`Waiting for space or support for ${name}`);
      }
    }
    if (code !== RESULT_OK || !filledAt(plan.filled, i)) {
      const reason = code === RESULT_BODY ? "someone is in the way" : code === RESULT_NO_SUPPORT ? "support is missing"
        : code === RESULT_OBSTRUCTED ? "another structure is in the way" : code === RESULT_FAR ? "out of reach"
        : code === RESULT_LIMIT ? "structure limit reached" : code === RESULT_ENEMY_NEAR ? "enemy base nearby"
        : code === RESULT_TERRAIN ? "ground in the way" : "placement refused";
      return blocked(`${name} — ${reason}`);
    }
    task.cursor++;
    task.retry = 0;
    task.made = (task.made ?? 0) + 1;
    return plan.left === 0 ? done("Plan complete") : wait(`Placed ${name}, ${plan.left} left`);
  }

  owns(c: Client, me: EntityRecord, box: EntityRecord): boolean {
    const { world, build } = this.ctx;
    const t = world.structs.chunks[box.at >>> 16], s = box.at & 0xffff;
    return !!t && box.at >= 0 && t.kind[s] === box.kind && world.trust.sameTribe(me.team, t.owner[s]!) && build.keeps(c, box.at);
  }

  private home(c: Client, me: EntityRecord, task: ProductionTask): EntityRecord | undefined {
    const box = task.home ? this.ctx.records.byPid.get(task.home) : undefined;
    return box && this.owns(c, me, box) ? box : undefined;
  }

  stationFor(c: Client, anchor: { x: number; z: number } | undefined, item: number): EntityRecord | undefined {
    const { records, world } = this.ctx, me = records.byPid.get(c.pid);
    if (!me || c.ent < 0) return;
    const st = me.part(EE), cook = world.reg.cooksInto.includes(item);
    const home = st && (st.home || st.anchored) ? { x: st.homeX, z: st.homeZ } : undefined;
    const station = this.station(me, anchor, item, cook) ?? this.station(me, home, item, cook);
    if (station && this.owns(c, me, station)) return station;
  }

  private station(me: EntityRecord, center: { x: number; z: number } | undefined, item: number, cook: boolean): EntityRecord | undefined {
    if (!center) return undefined;
    const { world, fixtures } = this.ctx;
    const { reg, structs } = world;
    const { x, z } = center, r = STATION_RADIUS;
    const n = structs.query(x - r, z - r, x + r, z + r, this.found);
    let best = -1, distance = Infinity;
    for (let i = 0; i < n; i++) {
      const ref = this.found.refs[i]!, s = ref & 0xffff, t = structs.chunks[ref >>> 16]!, kind = t.kind[s]!;
      if (!reg.structSlots[kind]) continue;
      if (cook ? !reg.lights[kind] || !reg.stationCooks[kind] : !stationMakes(reg, kind, item)) continue;
      if (!world.trust.sameTribe(me.team, t.owner[s]!)) continue;
      const d = Math.hypot(t.x[s]! - x, t.z[s]! - z);
      if (d > r) continue;
      const box = fixtures.find(ref);
      // Prefer the bulk forge when ready. With no gasoline to start it, use a regular forge if one is available.
      const recipe = stationRecipe(reg, kind, item);
      let rank = 0;
      if (reg.stationGrid[kind]) {
        if (!box?.fire) continue;
        rank = -2;
      } else if (recipe && recipe.batches > 1) {
        const gas = reg.index.get("core:gasoline")!;
        rank = box?.fire || box?.inv?.total(gas) || me.inv?.total(gas) ? -1 : 1;
      }
      const score = d + (rank + (box?.jobs.length ? 3 : 0)) * (r + 1);
      if (score >= distance) continue;
      best = ref;
      distance = score;
    }
    return best < 0 ? undefined : fixtures.ensure(best);
  }

  act(c: Client, ref: number, action: number): number {
    const w = new BitWriter(8);
    w.u32(ref);
    w.u8(action);
    if (action === STRUCT_USE) w.u16(NO_PIN);
    return this.ctx.build.act(c, new BitReader(w.bytes()));
  }

  light(c: Client, station: EntityRecord): number {
    return this.ctx.stores.works(c, station) ? this.ctx.stores.light(c, station) : this.act(c, station.at, STRUCT_LIGHT);
  }

  open(c: Client, me: EntityRecord, task: ProductionTask, box: EntityRecord): ProductionStep | null {
    if (box === me) return null;
    if (!this.owns(c, me, box)) return blocked("I lost access to that station or box");
    const { world, led, containers, stores } = this.ctx, { ents, reg } = world;
    if (task.opened && task.opened !== box.pid) this.interrupt(c, task);
    if (stores.isBox(box.kind)) {
      const next = stores.open(c, task, box);
      if (next) return next;
      task.opened = box.pid;
      return stores.settle(c, box);
    }
    if (stores.works(c, box)) {
      task.opened = box.pid;
      return null;
    }
    const { x, z } = box, y = box.y - reg.halfY[box.kind]!;
    const away = Math.hypot(x - ents.x[c.ent]!, z - ents.z[c.ent]!, y - ents.y[c.ent]!);
    if (away > 2.8) {
      // One on the floor of a tower may have a wall at its back: he goes to the side it is open to, not the nearest. The
      // stations in his house have their own places to stand (Homestead.approach).
      const floor = world.structs.deck.at(box.at)?.fr, front = floor && floor !== me.part(EE)?.site?.fr && !stores.remotely(c) ? stores.front(c, box) : undefined;
      if (front) return { kind: "go", ...front, reach: 1, words: `Going to ${box.name || "the box"}` };
      // He goes no nearer than he has to: the edge of his reach will do.
      return { kind: "go", x, y, z, reach: Math.max(2.2, Math.min(stores.reach(c, box), Math.hypot(x - ents.x[c.ent]!, z - ents.z[c.ent]!) - .6)), words: `Going to ${box.name || "the box"}` };
    }
    if (c.open !== box.pid) {
      this.interrupt(c, task);
      if (c.open) return blocked("Close the other inventory to continue");
      led.face(c, x, box.y, z);
      const code = this.act(c, box.at, STRUCT_USE);
      if (code === RESULT_FAR) {
        const site = me.part(EE)?.site;
        const approach = site && this.homestead.approach(c, site, box) || stores.front(c, box);
        if (approach && Math.hypot(approach.x - ents.x[c.ent]!, approach.z - ents.z[c.ent]!) > 1.1) {
          return { kind: "go", ...approach, reach: 1, words: "Approaching the station from inside" };
        }
      }
      if (code !== RESULT_OK || c.open !== box.pid) return blocked(`I can't reach ${box.name || "that box"}`);
      task.opened = box.pid;
    }
    return containers.openOf(c) === box ? stores.settle(c, box) : blocked("I lost access to the inventory");
  }

  transfer(c: Client, me: EntityRecord, task: ProductionTask, box: EntityRecord, item: number, n: number, take: boolean | "tool", prior?: Record<number, number>): ProductionStep {
    const action = this.open(c, me, task, box);
    if (action) return action;
    const inv = this.ctx.items.inv(take ? box : me);
    // Of animals in their balls he moves his own catches alone: what else lies in a box is where its player put it.
    const slot = take === "tool" ? spareSlot(inv, item) : this.ctx.world.reg.ballEmpty[item] ? this.collector.balls(me, inv)[0] ?? -1 : slotOf(inv, item, false, prior);
    if (slot < 0) return blocked("The supplies moved");
    const before = inv.count[slot]!, count = Math.min(n, before - (prior?.[slot] ?? 0));
    const code = this.ctx.stores.isBox(box.kind) ? this.ctx.stores.move(c, box, slot, item, count, !!take)
      : this.ctx.stores.works(c, box) ? this.ctx.stores.serve(c, box, slot, item, count, !!take)
      : this.ctx.move(c, take ? BOX_OPEN : BOX_SELF, slot, take ? BOX_SELF : BOX_OPEN, MOVE_AUTO, count, item);
    const name = this.ctx.progression.made(item);
    if (code === RESULT_FULL) return blocked(take ? "My pack is full" : "The station is full");
    if (code !== RESULT_OK) return blocked(`I couldn't move ${name}`);
    const taken = take && this.ctx.stores.isBox(box.kind) ? { item, count: before - inv.count[slot]! } : undefined;
    return { kind: "wait", words: `${take ? "Taking" : "Loading"} ${name}`, taken };
  }

  /** What each is putting away: the box he is at, and those that would not have it. */
  private readonly putting = new WeakMap<ProductionTask, { to: number; refused: Set<number> }>();

  /**
   * Puts one stack that is not of his kit where it belongs: an animal in its ball into the soul vault, where it keeps,
   * and all else into a box. `stored` tells what went and where. Undefined once nothing is spare that has a place.
   * He empties all he can into the box he stands at before he goes to the next, so a full pack is a walk or two.
   * `only` names the items he may touch, `pick` the slots, and `into` the boxes that will do.
   */
  putAway(c: Client, task: ProductionTask, o: { only?: ReadonlySet<number>; pick?: (slot: number) => boolean; into?: (pid: number) => boolean } = {}): (ProductionStep & { stored?: Stored }) | undefined {
    const { records, items, stores, world } = this.ctx, me = records.byPid.get(c.pid), home = task.anchor;
    if (!me || c.ent < 0 || !home) return;
    const bag = items.inv(me), keep = preference(me, world.mapHash).keep;
    const put = this.putting.get(task) ?? { to: 0, refused: new Set<number>() };
    this.putting.set(task, put);
    // His own home alone: the boxes about a camp he stops at have their own use.
    const all = stores.list(c, home, 0, [task.home, ...task.stores ?? []]).filter(b => Math.hypot(b.x - home.x, b.z - home.z) <= STORAGE_NEAR && !put.refused.has(b.pid) && (!o.into || o.into(b.pid)));
    const vaults = (this.industry.plan(c, home).stations.get(world.reg.index.get("core:soul_vault") ?? 0) ?? []).filter(v => !put.refused.has(v.pid));
    let next: { box: EntityRecord; spare: Spare; room: number } | undefined;
    for (const spare of spares(world, items.table, me, bag, keep, o.only)) {
      if (o.pick && !o.pick(spare.slot)) continue;
      const ball = !!world.reg.ballEmpty[spare.item];
      const boxes = [...ball ? vaults : [], ...stores.delivery(c, all, spare.item, spare.count)].flatMap(box => {
        const room = roomFor(items.inv(box), items.table, bag, spare.slot);
        return room > 0 ? [{ box, spare, room }] : [];
      });
      // A ball goes to the vault before any box, and the rest where the box he is at will have it.
      const at = ball ? boxes[0] : boxes.find(b => b.box.pid === put.to) ?? boxes[0];
      if (!at || next && at.box.pid !== put.to) continue;
      next = at;
      if (at.box.pid === put.to) break;
    }
    if (!next) {
      this.putting.delete(task);
      this.interrupt(c, task);
      return;
    }
    const { box, spare: { slot, item }, room } = next;
    put.to = box.pid;
    const step = this.open(c, me, task, box);
    if (step?.kind === "blocked") {
      this.interrupt(c, task);
      put.refused.add(box.pid);
      return wait("Trying another box");
    }
    if (step) return step;
    const held = bag.total(item), had = bag.count[slot]!, count = Math.min(next.spare.count, room);
    const code = stores.isBox(box.kind) ? stores.move(c, box, slot, item, count)
      : stores.works(c, box) ? stores.serve(c, box, slot, item, count, false)
      : this.ctx.move(c, BOX_SELF, slot, BOX_OPEN, MOVE_AUTO, count, item);
    const moved = had - (bag.item[slot] === item ? bag.count[slot]! : 0);
    if (code !== RESULT_OK || moved <= 0) {
      put.refused.add(box.pid);
      return wait("Trying another box");
    }
    return { ...wait(`Putting away ${this.ctx.progression.made(item)}`), stored: { pid: box.pid, item, count: moved, held } };
  }

  /** How many stacks on him are not of his kit. */
  extra(me: EntityRecord): number {
    const { items, world } = this.ctx;
    return spares(world, items.table, me, items.inv(me), preference(me, world.mapHash).keep).length;
  }

  /** The empty ball of his kit, where a box or the fabricator has one and he carries none. Undefined when there is nothing to take. */
  takeBall(c: Client, task: ProductionTask): ProductionStep | undefined {
    const { records, items, world: { reg } } = this.ctx, me = records.byPid.get(c.pid), item = reg.index.get("core:soul_ball") ?? 0;
    const from = me && item && !emptyBall(this.ctx.world, items.inv(me)) ? this.ballAt(c, task) : undefined;
    const step = me && from && this.transfer(c, me, task, from, item, 1, true);
    if (step && step.kind !== "blocked") return step;
    this.interrupt(c, task);
  }

  /** The box at home, or the station, that holds an empty ball. A fabricator keeps what it made until it is taken out. */
  ballAt(c: Client, task: ProductionTask): EntityRecord | undefined {
    const { items, stores, world: { reg } } = this.ctx, home = task.anchor!, item = reg.index.get("core:soul_ball") ?? 0;
    const holds = (b: EntityRecord) => items.inv(b).total(item) > 0;
    return stores.list(c, home, item).find(holds) ?? [...this.industry.plan(c, home).stations.values()].flat().find(holds);
  }

  /** Tasks whose pack took all it could of a load: he crafts with what he has before he gathers again. */
  readonly laden = new WeakSet<ProductionTask>();

  // Only store loose resources. Leave the hotbar and the next recipe intact.
  lighten(c: Client, task: ProductionTask, keep: Supplies, inReach = false): ProductionStep | undefined {
    const { items, records, world, stores } = this.ctx, me = records.byPid.get(c.pid);
    if (!me) return;
    const st = me.part(EE);
    if (st && !permission(st, "stock")) return;
    const bag = items.inv(me), { table } = items;
    // A light pack can be full of small stacks. Free a slot from the largest
    // surplus pile first, rather than putting back the ingredient just fetched.
    const full = task.autopilot && !bag.item.subarray(0, bag.bag).includes(0);
    const goods = full ? stowable(world.reg, JOB_KINDS) : undefined;
    const held = task.autopilot ? preference(me, world.mapHash).keep : [];
    const spare = new Map<number, number>(), slots = new Map<number, number>();
    for (let s = 0; s < bag.bag; s++) {
      const item = bag.item[s]!;
      const name = world.reg.ids[item]!;
      if (!item || bag.flags[s] || held.includes(name) || !gather.has(name) && name !== "core:narcoberry" && name !== "core:stimberry" &&
        !(task.autopilot && bulk.has(name)) && !goods?.includes(item)) continue;
      if (full) slots.set(item, 1 + (slots.get(item) ?? 0));
      spare.set(item, (spare.get(item) ?? 0) + bag.count[s]!);
    }
    for (const n of keep) spare.set(n.item, (spare.get(n.item) ?? 0) - n.count);
    const weight = (item: number) => table.weight[item]! * spare.get(item)!;
    for (const item of [...spare.keys()].sort((a, b) => (slots.get(b) ?? 0) - (slots.get(a) ?? 0) || weight(b) - weight(a))) {
      const amount = spare.get(item)!;
      if (amount <= 0) continue;
      let boxes = stores.list(c, task.anchor, item, [task.home, ...task.stores ?? []]);
      if (task.autopilot) boxes = stores.delivery(c, boxes, item, amount);
      for (const box of boxes) {
        if (inReach && !stores.reached(c, box)) continue;
        const n = Math.min(amount, items.inv(box).room(item, 0, table));
        if (n <= 0) continue;
        const step = this.store(c, task, box.pid, item, n);
        if (step.kind === "wait") step.words = "Storing spare " + this.ctx.progression.made(item);
        return step;
      }
    }
  }

  private source(c: Client, me: EntityRecord, task: ProductionTask, item: number, n: number, path: number[], keep: Supplies = []): ProductionStep {
    const { items } = this.ctx, bag = items.inv(me), kg = items.table.weight[item]!;
    const remaining = (me.carryWeight?.[1] ?? Infinity) * .96 - bag.weight(items.table);
    const fit = Math.min(bag.room(item, 0, items.table), kg ? Math.floor(remaining / kg) : n);
    const home = this.supply(c, task, item, Math.min(fit, n));
    if (home) {
      if (fit < 1) return this.lighten(c, task, keep) ?? blocked("I need more carrying room for the next recipe");
      return this.transfer(c, me, task, home, item, Math.min(fit, n), true);
    }
    const { world, progression } = this.ctx, name = progression.made(item);
    const material = gather.get(world.reg.ids[item]!);
    if (material) return { kind: "gather", material, amount: n, keep, words: `Gathering ${n} more ${name}` };
    const def = world.reg.defs[item];
    if (task.autopilot && def?.type === "item" && !def.craft && !world.reg.cooksInto.includes(item)) {
      return { kind: "supply", item, amount: n, keep, words: `Looking for ${n} more ${name}` };
    }
    return this.make(c, me, task, item, path, n);
  }

  /** What he must go out for comes first. What a box holds is taken last, so he leaves with an empty pack. */
  private afield(c: Client, task: ProductionTask, needs: Supplies): Supplies {
    const boxed = (item: number) => this.supplies(c, task, item).length ? 1 : 0;
    return [...needs].sort((a, b) => boxed(a.item) - boxed(b.item));
  }

  private fuelLeft(on: EntityRecord): number {
    const { world, items } = this.ctx, { reg } = world;
    const fuel = reg.stationFuel[on.kind] ?? reg.fuelTicks, inv = items.inv(on);
    let left = on.fire?.fuel ?? 0;
    for (let s = 0; s < inv.bag; s++) {
      if ((inv.flags[s]! & FLAG_BLUEPRINT) === 0) left += fuel[inv.item[s]!]! * inv.count[s]!;
    }
    return left;
  }

  /** Extra fuel to put in a station before starting the next run. */
  fuelFor(me: EntityRecord, on: EntityRecord, ticks: number) {
    const { world, items } = this.ctx, { reg } = world;
    const fuel = reg.stationFuel[on.kind] ?? reg.fuelTicks, bag = items.inv(me);
    if (reg.stationGrid[on.kind]) return;
    const need = ticks - this.fuelLeft(on);
    if (need <= 0) return;
    let item = reg.index.get("core:wood") ?? 0;
    if (!fuel[item]) item = fuel.findIndex((t) => t > 0);
    const thatch = reg.index.get("core:thatch") ?? 0;
    if (fuel[item]! * bag.total(item) < need && fuel[thatch]! * bag.total(thatch) >= need) item = thatch;
    return { item, count: item > 0 ? Math.ceil(need / fuel[item]!) : 0 };
  }

  private meals(c: Client, me: EntityRecord, task: ProductionTask, on: EntityRecord, raw: number, requested: number): number {
    const { world: { reg }, items } = this.ctx, { table } = items;
    const inv = items.inv(on), bag = items.inv(me), cooked = reg.cooksInto[raw]!;
    const stock = (item: number, want: number) => {
      const held = bag.total(item);
      return held >= want ? held : this.supplies(c, task, item).reduce((n, b) => n + items.inv(b).total(item), held);
    };
    const cap = Math.min(requested, freshBatch(this.ctx, raw));
    let runs = Math.min(cap, inv.total(raw) + stock(raw, cap - inv.total(raw)));
    const ticks = reg.cookTicks[raw]!, fuel = this.fuelFor(me, on, runs * ticks);
    if (fuel && fuel.item > 0) {
      const have = stock(fuel.item, fuel.count);
      const time = this.fuelLeft(on) + have * (reg.stationFuel[on.kind] ?? reg.fuelTicks)[fuel.item]!;
      if (time >= ticks) runs = Math.min(runs, Math.floor(time / ticks));
    }
    // Raw meat and wood take two of the three campfire slots.
    const partial = inv.room(cooked, 0, table) - (inv.bag - inv.used()) * stackOf(cooked, 0, table);
    if (partial > 0 && inv.bag === 3) runs = Math.min(runs, partial);
    return Math.max(1, runs);
  }

  private make(c: Client, me: EntityRecord, task: ProductionTask, item: number, path: number[], short = 1): ProductionStep {
    const { world, items, progression } = this.ctx, { reg } = world;
    const def = reg.defs[item] as ItemDef | undefined, name = progression.made(item);
    if (def?.type !== "item") return blocked("I don't know that item");
    if (path.includes(item) || path.length >= MAX_DEPTH) return blocked(`The recipe chain for ${name} is too long or circular`);
    const craft = def.craft, raw = craft ? -1 : reg.cooksInto.indexOf(item);
    if (!craft && raw <= 0) return blocked(`I need ${short} more ${name} in my pack or home box`);
    const cook = raw > 0, fired = cook || !!craft?.fired;
    const station = reg.craftAt[item]!;
    if (task.noProcess && (station || fired)) return blocked(`Processing is off. Supply ${name} in storage`);
    const on = cook || station ? this.stationFor(c, task.anchor, item) : me;
    if (!on) {
      const site = me.part(EE)?.site;
      const workshop = task.mode === "build" && !task.plan && site?.tier === "metal"
        || task.mode === "make" && task.approved === "menu" && site?.finished;
      if (site && !task.noBuild && (workshop || task.autopilot && site.progressive && site.finished)
        && station && !cook && this.homestead.supports(station, site)) {
        const plan = this.learning.quote(me, [item], me.part(EE)?.engram, undefined, true);
        if (plan.why) return blocked(plan.why);
        // A smithy can be built long before its first metal foundation.
        if (plan.train && !(task.autopilot && site.finished === "stone" && site.tier === "metal")) {
          return { kind: "train", level: plan.train, words: `Earning level ${plan.train} for ${name}` };
        }
        if (this.station(me, site, item, false)) return blocked("I need access to the tribe station");
        const step = this.homestead.station(c, site, station);
        if (step.kind === "need") return this.source(c, me, task, step.item, 1, [...path, item]);
        if (step.kind === "box") return blocked("I need a crafting station");
        return step;
      }
      const where = cook ? "campfire" : progression.made(reg.pieceItem[station]!);
      return blocked(`I need a free tribe ${where} within ${STATION_RADIUS} m`);
    }
    if (on !== me && !this.owns(c, me, on)) return blocked("I lost access to the station");
    if (on.jobs.length) return wait(`Waiting to make ${name}`, on.jobs[0]!.doneAt);
    const bag = items.inv(me), inv = items.inv(on);
    const recipe = fired && !cook ? stationRecipe(reg, on.kind, item) : undefined;
    const batches = recipe?.batches ?? 1;
    if (cook && task.autopilot && on.fire && inv.total(raw) && task.opened !== on.pid) return blocked("That fire is already cooking");
    const needLevel = craft?.level && progression.level(me) < craft.level;
    let bp = -1;
    if (!fired && (needLevel || !progression.knowsRecipe(me, item))) {
      const plan = this.learning.quote(me, [item], me.part(EE)?.engram, on, true);
      if (plan.train && !plan.why) {
        const approved = task.approved;
        if (plan.ask && approved !== "menu" && plan.ids.some(id => !approved?.includes(id))) {
          return { kind: "blocked", words: `Approve ${plan.cost} engram points for ${name}`, approval: plan.ids };
        }
        return { kind: "train", level: plan.train, words: `Gathering to earn level ${plan.train} for ${name}` };
      }
    }
    if (!fired && !progression.knowsRecipe(me, item)) {
      const policy = me.part(EE)?.engram;
      const why = this.learning.learn(me, item, policy, task.approved, on);
      if (why) {
        const quote = this.learning.quote(me, [item], policy, on);
        if (quote.ask && !quote.why) return { kind: "blocked", words: why, approval: quote.ids };
        return blocked(why);
      }
    }
    if (!fired && (!progression.knowsRecipe(me, item) || needLevel)) {
      bp = slotOf(inv, item, true);
      if (bp < 0) {
        const where = on === me ? "your pack" : "the station";
        const unlock = needLevel ? `level ${craft!.level}` : "the engram";
        return blocked(`${name} needs ${unlock} or a blueprint in ${where}`);
      }
    }
    let needs = craft ? craft.needs.map((n) => ({
      item: reg.index.get(n.item)!,
      count: bp < 0 ? n.count : blueprintCost(n.count, inv.quality[bp]!),
    })) : [{ item: raw, count: 1 }];
    // Stock a bounded run of the intermediates that a single foundation can need by the dozen.
    let runs = 1;
    if (cook && short > 1) {
      runs = this.meals(c, me, task, on, raw, short);
      needs[0]!.count = runs;
    }
    if (batches > 1 && recipe) {
      // One industrial cycle at a time. Preserve the recipe ratio for the last, possibly short, load.
      runs = Math.min(batches, Math.ceil(short / recipe.makes));
      for (const n of needs) n.count *= runs;
    } else if (task.autopilot && craft && on !== me && bulk.has(reg.ids[item]!) && bp < 0) {
      const weight = needs.reduce((kg, n) => kg + items.table.weight[n.item]! * n.count, 0);
      const pack = (me.carryWeight?.[1] ?? 100) * .7;
      // A forge smelts all the ore there is, and when that is too little he mines a packful, not the few an order
      // asked for: the ingots left over are the next order's.
      const asked = Math.ceil(short / (craft.count ?? 1)), most = fired ? this.ctx.tune.SmeltRuns : asked;
      const held = Math.min(...needs.map(n => Math.floor((holds(reg, bag, n.item) + holds(reg, inv, n.item) + this.boxed(c, task, n.item)) / n.count)));
      runs = Math.max(1, Math.min(25, held >= asked ? Math.max(asked, Math.min(most, held)) : most, Math.floor(pack / weight)));
      for (const n of needs) n.count *= runs;
    }
    const ready = on === me && bp < 0 && needs.every(n => holds(reg, bag, n.item) >= n.count);
    // By hand he fills the pack for the whole batch before he makes the first of it.
    const whole = ready && needs.every(n => holds(reg, bag, n.item) >= n.count * Math.ceil(short / (craft?.count ?? 1)));
    if (craft && !fired && !whole && runs === 1 && short > (craft.count ?? 1)) {
      const free = (me.carryWeight?.[1] ?? Infinity) * .8 - bag.weight(items.table);
      const kg = needs.reduce((w, n) => w + items.table.weight[n.item]! * n.count, 0);
      const units = Math.ceil(short / (craft.count ?? 1));
      let loads = Math.max(1, Math.min(units, kg > 0 ? Math.floor(free / kg) : units,
        ...needs.map(n => Math.floor((holds(reg, bag, n.item) + bag.room(n.item, 0, items.table)) / n.count))));
      // The ingredients share the empty slots, and the finished piece needs one too. A pack filled past that has to put
      // some back before he can make anything, and then fetches it again.
      const packs = (loads: number) => fits(bag, items.table, new Map([[item, craft.count ?? 1],
        ...needs.map(n => [n.item, Math.max(0, n.count * loads - bag.total(n.item))] as [number, number])]));
      while (on === me && loads > 1 && !packs(loads)) loads--;
      // Gather a packful, then use the normal single craft so a pause cannot spend the rest. He goes out for what the
      // boxes lack before he takes what they hold: a pack loaded from the box has no room for the next harvest.
      const load = needs.map(n => ({ item: n.item, count: n.count * loads }));
      if (loads > 1) for (const take of [false, true]) for (const n of load) {
        const have = bag.total(n.item) + (on === me ? 0 : inv.total(n.item));
        const missing = n.count - have, name = reg.ids[n.item]!;
        if (missing <= 0 || !gather.has(name)) continue;
        if (have >= n.count / loads && path.length) continue;
        const boxed = this.supplies(c, task, n.item).reduce((total, box) => total + box.inv!.total(n.item), 0);
        if (take && boxed > 0) return this.source(c, me, task, n.item, Math.min(missing, boxed), [...path, item], load);
        if (!take && missing > boxed && !this.laden.has(task)) {
          return { kind: "gather", material: gather.get(name)!, amount: missing - boxed, keep: load, words: `Gathering ${missing - boxed} more ${progression.made(n.item)}` };
        }
      }
    }
    // By hand he queues every unit the pack has the parts for, and places them all after: not one piece at a time.
    if (craft && !fired && ready && short > (craft.count ?? 1)) {
      const carry = (me.carryWeight?.[1] ?? Infinity) * .9 - bag.weight(items.table);
      const gain = items.table.weight[item]! * (craft.count ?? 1) - needs.reduce((kg, n) => kg + items.table.weight[n.item]! * n.count, 0);
      runs = Math.max(1, Math.min(Math.ceil(short / (craft.count ?? 1)), this.ctx.tune.HandBatch, gain > 0 ? Math.floor(carry / gain) : Infinity,
        ...needs.map(n => Math.floor(holds(reg, bag, n.item) / n.count))));
      for (const n of needs) n.count *= runs;
    }
    const cycle = craft ? Math.max(1, Math.round((recipe?.seconds ?? craft.seconds) * TICK_RATE)) : reg.cookTicks[raw]!;
    const elapsed = batches > 1 ? on.fire?.lanes?.find((lane) => lane.item === item)?.ticks ?? 0 : 0;
    const ticks = Math.max(1, Math.ceil(runs / batches) * cycle - elapsed);
    const burnsProduct = reg.stationFuel[on.kind]?.[item] ?? 0;
    const power = fired || !!reg.powered[on.kind];
    if (power) {
      // A fire takes its next fuel at the same tick as a completed batch. Reserve enough to leave this order intact.
      const fuel = this.fuelFor(me, on, ticks + (burnsProduct ? 1 : 0));
      if (fuel) {
        if (fuel.item <= 0) return blocked(`I can't fuel the station for ${name}`);
        if (batches > 1 && !bag.total(fuel.item) && !this.supplies(c, task, fuel.item).length) {
          return blocked(`I need ${progression.made(fuel.item)} to start the industrial forge`);
        }
        needs.unshift({ item: fuel.item, count: inv.total(fuel.item) + fuel.count });
      }
    }
    if (cook) {
      const load = new Map([[item, runs]]);
      for (const n of needs) load.set(n.item, Math.max(0, n.count - inv.total(n.item)));
      if (!fits(inv, items.table, load)) return blocked(`Make room in the station for ${name}`);
    }
    // From here on a need is the very stack he moves: chitin, or the keratin that stands for it.
    needs = this.stacks(c, me, task, on, needs);
    // Check for rare materials before spending supplies on the parts we can make.
    for (const n of needs) {
      const stock = on === me ? 0 : inv.total(n.item);
      const lack = n.count - stock - bag.total(n.item);
      if (lack <= 0 || gather.has(reg.ids[n.item]!) || (reg.defs[n.item] as ItemDef).craft || reg.cooksInto.includes(n.item)) continue;
      const available = this.supplies(c, task, n.item).reduce((total, box) => total + box.inv!.total(n.item), 0);
      if (lack > available && task.autopilot) {
        return { kind: "supply", item: n.item, amount: lack - available, keep: needs, words: `Looking for ${lack - available} more ${progression.made(n.item)}` };
      }
      if (lack > available) return blocked(`I need ${lack - available} more ${progression.made(n.item)} in my pack or home box`);
    }
    path.push(item);
    for (const n of this.afield(c, task, needs)) {
      const missing = n.count - inv.total(n.item);
      if (missing <= 0) continue;
      if (on !== me && bag.total(n.item)) return this.transfer(c, me, task, on, n.item, missing, false);
      return this.source(c, me, task, n.item, missing, path, needs);
    }
    const action = this.open(c, me, task, on);
    if (action) return action;
    const count = Math.floor(runs * (recipe?.makes ?? craft?.count ?? 1));
    if (on !== me && inv.room(item, 0, items.table) < count) return blocked(`Make room in the station for ${name}`);
    if (on === me && !fired && bp < 0 && !this.lands(bag, item, craft?.count ?? 1, needs.map(n => ({ item: n.item, count: n.count / runs })))) {
      // A finished piece waits in the hands until a slot opens, and nothing else would open one.
      return this.lighten(c, task, needs) ?? blocked(`I need a free pack slot to make ${name}`);
    }
    const lit = power && !on.fire;
    const wood = cook && lit ? reg.index.get("core:wood") : 0;
    const charcoal = wood && !inv.total(reg.burnsInto[wood]!) ? inv.total(wood) : 0;
    if (lit && this.light(c, on) !== RESULT_OK) return blocked(`I couldn't light the station for ${name}`);
    // The first can was spent on ignition. Discount any more the forge will take from the first stacks by completion.
    const prior: Record<number, number> = {};
    let before = inv.total(item);
    if (on !== me) {
      let fuel = burnsProduct && on.fire ? Math.max(0, 1 + Math.floor((ticks - on.fire.fuel) / burnsProduct)) : 0;
      for (let s = 0; s < inv.cap; s++) if (inv.item[s] === item && !(inv.flags[s]! & FLAG_BLUEPRINT)) {
        const burnt = Math.min(fuel, inv.count[s]!);
        fuel -= burnt;
        before -= burnt;
        prior[s] = inv.count[s]! - burnt;
      }
    }
    if (!fired) {
      const result = bp >= 0 ? progression.craftBlueprint(me, on, bp, 1)
        : on === me ? progression.craft(me, item, runs) : progression.craftAt(me, on, item, runs);
      if (result !== RESULT_OK) {
        if (lit && !on.jobs.length && on.fire) this.light(c, on);
        return blocked(`The ${name} recipe was refused`);
      }
      this.laden.delete(task);
    }
    task.pending = { pid: on.pid, item, count, total: count, before, prior, until: world.tick + ticks + 15 * TICK_RATE, fired, lit: lit || task.fire === on.pid };
    if (charcoal) task.pending.charcoal = charcoal;
    if (cook && lit && task.autopilot && !inv.total(reg.spoilsInto[raw]!)) task.pending.spoiled = 0;
    delete task.fire;
    // His own queue is waited for whole: its units come one after another.
    const wake = on === me && runs > 1 ? world.tick + ticks : on.jobs[0]?.doneAt ?? world.tick + ticks;
    const making = runs > 1 && on === me ? `Making ${count} ${name}` : `Making ${name}`;
    if (on !== me || bp >= 0 || fired || wake - world.tick < TICK_RATE) return wait(making, wake);
    const hand: HandCraft = { item, count };
    if (short > count) {
      for (const n of needs) {
        const material = gather.get(reg.ids[n.item]!);
        const amount = n.count - bag.total(n.item);
        if (!material || amount <= 0) continue;
        const supplies = this.supplies(c, task, n.item);
        if (supplies.length) {
          const box = supplies.find(b => this.ctx.stores.reached(c, b));
          if (box) (hand.nearby ??= []).push({ ...n, pid: box.pid });
          continue;
        }
        hand.ingredient = { material, amount };
        break;
      }
    }
    return { kind: "wait", words: making, wake, craft: hand };
  }

  /** Whether the pack takes the first piece, counting the slots its own ingredients leave empty. */
  private lands(bag: Inventory, item: number, count: number, needs: Supplies): boolean {
    const { table } = this.ctx.items;
    if (bag.room(item, 0, table) >= count) return true;
    return needs.some(n => {
      let least = Infinity;
      for (let s = 0; s < bag.bag; s++) if (bag.item[s] === n.item && !bag.flags[s]) least = Math.min(least, bag.count[s]!);
      return least <= n.count;
    });
  }

  // Stage one stack without moving, reserving the slot and weight of the pending output.
  stageNext(c: Client, hand: HandCraft): string | undefined {
    const { records, items, stores, containers } = this.ctx, me = records.byPid.get(c.pid);
    if (!me || c.open || me.jobs[0]?.item !== hand.item) return;
    const bag = items.inv(me);
    while (hand.nearby?.length) {
      const { item, count, pid } = hand.nearby.shift()!;
      const box = stores.box(c, pid), missing = count - bag.total(item);
      if (!box || missing <= 0 || !stores.reached(c, box)) continue;
      const load = new Map([[hand.item, hand.count], [item, missing]]);
      if (!fits(bag, items.table, load) || bag.weight(items.table) + kilograms(items.table, load) > .9 * (me.carryWeight?.[1] ?? Infinity)) continue;
      if (stores.open(c, hand, box)) return;
      const source = items.inv(box), slot = slotOf(source, item, false);
      const ok = slot >= 0 && stores.move(c, box, slot, item, Math.min(missing, source.count[slot]!), true) === RESULT_OK;
      if (c.open === box.pid) containers.close(c);
      if (ok) return this.ctx.progression.made(item);
    }
  }

  private finish(c: Client, me: EntityRecord, task: ProductionTask, pending: Pending): ProductionStep {
    const { records, items, progression, world } = this.ctx;
    const { item, count, before, pid, prior } = pending, name = progression.made(item);
    const on = records.byPid.get(pid);
    if (!on || (on !== me && !this.owns(c, me, on))) return blocked(`I lost the station making ${name}`);
    const inv = items.inv(on);
    const working = !pending.fired && on.jobs.some((j) => j.item === item && (j.by ?? pid) === me.pid);
    const raw = pending.fired ? world.reg.cooksInto.indexOf(item) : -1;
    const ready = inv.total(item) - before;
    // A stale piece can spoil in a long batch. Bring back only the net gain.
    if (raw > 0 && ready > 0 && ready < count && (!on.fire || !inv.total(raw) || world.tick > pending.until)) {
      if (pending.spoiled !== undefined) pending.spoiled += count - ready;
      pending.total -= count - ready;
      pending.count = ready;
    }
    if (working || ready < pending.count) {
      if (!working && !pending.fired) return blocked(`The ${name} job ended without its output`);
      if ((pending.fired || world.reg.powered[on.kind]) && !on.fire) return blocked(`The station went out making ${name}`);
      if (world.tick > pending.until) return blocked(`Check fuel, ingredients and space for ${name}`);
      // His own queue of several is due when its last unit is.
      const last = on === me && pending.total > 1 ? Math.max(on.jobs[0]?.doneAt ?? 0, pending.until - 15 * TICK_RATE) : on.jobs[0]?.doneAt;
      return wait(`Making ${name}`, last ?? (task.autopilot && pending.fired ? pending.until - 15 * TICK_RATE : undefined));
    }
    if (on !== me) {
      const action = this.open(c, me, task, on);
      if (action) return action;
      // A powered station keeps the same piece of fuel between units of this order.
      if (pending.lit && !on.jobs.length && on.fire && !(raw > 0 && inv.total(raw))) task.fire = on.pid;
      pending.lit = false;
      const old = inv.total(item);
      const step = this.transfer(c, me, task, on, item, pending.count, true, prior);
      if (step.kind !== "wait") return step;
      const left = pending.count - (old - inv.total(item));
      if (left > 0) {
        pending.count = left;
        return step;
      }
      // Only clear byproducts from this batch. A campfire needs all three slots again.
      if (raw > 0) {
        const take = (id: number, limit: number) => {
          const n = id && Math.min(inv.total(id), limit);
          if (n > 0 && items.inv(me).room(id, 0, items.table) >= n) this.transfer(c, me, task, on, id, n, true);
        };
        const wood = world.reg.index.get("core:wood") ?? 0;
        if (pending.charcoal) take(world.reg.burnsInto[wood]!, pending.charcoal - inv.total(wood));
        if (pending.spoiled) take(world.reg.spoilsInto[raw]!, pending.spoiled);
      }
    }
    delete task.pending;
    if (task.mode === "make" && item === task.item) {
      task.made = (task.made ?? 0) + pending.total;
      if (task.autopilot && raw > 0) task.amount = task.made;
      if (task.made >= task.amount) return this.completed(task);
    } else if (task.fire) this.interrupt(c, task);
    return wait(`Made ${name}`);
  }
}
