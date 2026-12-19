// What a finished home does when nothing presses. Its stations are a factory and he is the hauler: each time he is home he
// fills and lights the forges, queues every craft the stock allows and puts what is done in the boxes, all in one round;
// then he goes out for a pack of what the list is shortest of, which is ore when it is short of nothing.
//
// One walk of the recipes (plan) over what the boxes and stations hold says what can be done now. The planner asks it
// whether there is work and the round does what it says, so he starts nothing he cannot finish and waits at no station.
import { carWish } from "./catalogue.ts";
import { publish, type Detail } from "./programme.ts";
import { localPlaces } from "./settlement.ts";
import { observeGoals, goals as recordsOfGoals, reserveFor } from "./goals.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { surveyHome } from "./settlement.ts";
import { resourceSource } from "../../shared/resource-hints.ts";
import { stationRecipe } from "../../shared/content/kinds/stations.ts";
import type { ItemDef } from "../../shared/content/defs.ts";
import { EE_DEFAULTS } from "../../shared/net/ee.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { canon, group, holds } from "../../shared/sim/alike.ts";
import { FLAG_BLUEPRINT } from "../../shared/sim/items.ts";
import { Found } from "../../shared/world/structures.ts";
import type { Client } from "../game.ts";
import type { EntityRecord } from "../records.ts";
import { SHELLS_LEAST, SHELLS_MOST } from "./trap.ts";
import { TAME_ITEM } from "./collect.ts";
import { EE, type EeState } from "./ee.ts";
import { MOVES_A_TICK } from "./jobs.ts";
import type { Production, ProductionContext, ProductionStep, ProductionTask } from "./production.ts";
import { Hauls } from "./haul.ts";
import { Rounds } from "./round.ts";
import { geography } from "./geography.ts";
import { Scrap } from "./scrap.ts";
import { CHESTS_OVER } from "./consolidate.ts";
import { siteFor, stageOf, unfinished } from "./stage.ts";

type Spot = { x: number; z: number };
type Counts = Map<number, number>;

/** Count one combined bill, so the same electronics cannot fund both a pad
 * and its generator. Installed pieces are already deducted by the caller. */
export function networkBill(reg: ProductionContext["world"]["reg"], have: Counts, coming: Counts,
  generators: number, pads: number): Counts {
  const id = (key: string) => reg.index.get("core:" + key) ?? 0;
  const counts: Counts = new Map([[id("piece_tek_generator"), generators], [id("piece_teleporter_large"), pads]]);
  // These recipes depend on each other in order. Read amounts and batch
  // sizes from content, including indirect costs through element.
  for (const name of ["piece_tek_generator", "piece_teleporter_large", "element", "electronics"]) {
    const k = id(name), n = (counts.get(k) ?? 0) - (have.get(k) ?? 0) - (coming.get(k) ?? 0);
    counts.delete(k);
    const def = reg.defs[k];
    if (!k || n <= 0 || def?.type !== "item" || !def.craft) continue;
    const batches = Math.ceil(n / (def.craft.count ?? 1));
    for (const part of def.craft.needs) {
      const item = reg.index.get(part.item);
      if (item) counts.set(item, (counts.get(item) ?? 0) + batches * part.count);
    }
  }
  return counts;
}

/** Pearls still needed for the first power supply on a dry map. */
export function generatorPearls(reg: ProductionContext["world"]["reg"], have: Counts, coming: Counts): number {
  const item = reg.index.get("core:silica_pearls") ?? 0;
  return Math.max(0, (networkBill(reg, have, coming, 1, 0).get(item) ?? 0) -
    (have.get(item) ?? 0) - (coming.get(item) ?? 0));
}

/**
 * What the home is to have, once and for all: a station by the number standing, a thing by the count at home. The
 * forges' number and the turrets' are his tuning's (Forges, Turrets), the turrets standing and in store together.
 *
 * The order counts only between two that are as near to done. He once went down such a list from the top, and what he
 * could not finish held what he could: a home with the goods of three turrets in its boxes had none of them made in
 * six hours, as its one mortar ground powder for rounds, which stood first; and another had all of a generator and
 * made it six hours late, as the first turret held its pearls. So the one with the least left to fetch goes first.
 */
export const GOALS: readonly (readonly [id: string, count: number])[] = [
  // One turret that is fed and powered is worth more than four that are not: so the first of them, then its box and
  // its generator, and the rest of the turrets last.
  // The shotgun he hunts with (trap.ts): eighty ingots that save him two minutes of every hunt.
  ["core:forge", 1], ["core:shotgun", 1], ["core:piece_turret_auto", 1],
  // What he has tamed lives a month in its ball, and for good in a vault that burns.
  ["core:soul_vault", 1],
  ["core:piece_ammo_box", 1], ["core:piece_tek_generator", 1], ["core:element", 2], ["core:piece_turret_auto", 0],
  // The Tek forge smelts four times what an industrial forge does on the generator's power, with no gasoline: the home
  // that has one smelts there, and its small forges come down (consolidate.ts).
  ["core:forge_tek", 1],
];
/**
 * What he keeps topped up, in order. It is spent as it is made, the turrets' rounds above all, so it has no end and has
 * the stations only when no goal waits for them. A want whose goods he cannot get on land is passed over, and holds
 * back nothing from those after it. The last is whatever ore is at home: it all goes through the forges. The forges past
 * the first stand here too: four of them once took the hide that the house's one smithy was to be made of.
 */
export const STOCK: readonly (readonly [id: string, count: number])[] = [
  ["core:forge", 0], ["core:round_rifle", 200], ["core:round_advanced_rifle", 200], ["core:round_pistol", 200], ["core:round_shotgun", 100],
  // Paste is what every turret, vault and metal piece waits on, and its chitin has to be fetched. With every goal met
  // nothing asked for either: a home with fourteen paste and the prey for more in reach stood idle for over an hour.
  ["core:gunpowder", 1000], ["core:paste", 600], ["core:ingot", Infinity],
];
/** The pieces of a house or a project that are made ahead of him: about what one good hunt pays for. */
const PIECES_AHEAD = 10, METAL_RESERVE = 5000;
/**
 * What he brings home of a thing in a minute, the way there with it, from his replays. Only the order of the goals
 * hangs on them, so they need not be better than about right.
 */
const PACE: Readonly<Record<string, number>> = {
  "core:chitin": 35, "core:hide": 100, "core:silica_pearls": 5, "core:gasoline": 10,
  "core:crystal": 40, "core:oil": 40, "core:electronics": 40, "core:polymer": 40,
};
/** The same for what a tool gathers, and the ore that one forge and one industrial forge smelt in a minute. */
const PACE_RAW = 400, SMELTED = 6, SMELTED_BULK = 100;
/** The most stations of a kind he raises for goals that wait, and the seconds of work in front of one that call for another. */
const STATIONS_MOST = 3, QUEUE_LONG = 90;
/** Wants that wait for his level: until he can make one it is left out, and holds up nothing. */
const LATER = new Set(["core:piece_ammo_box", "core:piece_tek_generator", "core:element"]);
/** Metres round the home within which what he has set up to defend it is his to keep fed: a tower stands some 30 m off. */
const DEFENCE = 48;
/** What a tool or his hands gather, and the job that gathers it. */
const RAW = new Map([
  ["core:wood", "wood"], ["core:thatch", "thatch"], ["core:stone", "stone"], ["core:flint", "flint"],
  ["core:fiber", "fiber"], ["core:ore", "metal"], ["core:obsidian", "obsidian"],
]);
/** What the street's wrecks give and no rock on dry land does. He takes wrecks apart for the shortage (scrap.ts). */
const SCRAP = new Set(["core:crystal", "core:oil", "core:electronics", "core:polymer", "core:gasoline"]);
/** What only prey gives. His hunts take the shortage from here. */
const WILD = new Set(["core:hide", "core:chitin", "core:silica_pearls"]);
/** What a home holds before he gathers for the list, by the job that gathers it. */
const BASICS: readonly (readonly [material: string, enough: number])[] = [["stone", 1000], ["wood", 1000], ["thatch", 1000]];

const RADIUS = 32, WORKSHOP_RADIUS = 54;
/** A forge's load: ore for some 50 minutes, and wood that burns an hour. He tops one up when it is under half of it. */
const ORE_LOAD = 300, WOOD_LOAD = 120;
/** The least ore worth a load, the least wood a fire is lit on, and the wood that stays in the boxes for building. */
const ORE_LEAST = 20, WOOD_LEAST = 10, WOOD_KEEP = 1000;
/** The ore that is smelted while one piece of wood burns, a little under what it is. */
const ORE_A_WOOD = 2.5;
/** What a station at work has to hold before he takes it out. One that stands still is emptied of whatever it has. */
const OUT_LEAST = 20;
/** The most units of one craft he queues at a time: a station's job takes no more. And the least goods a queue is started for. */
const BATCH = 100, CRAFT_LEAST = 12;
/** The share of what a goal asks of a craft, or of a full queue of it, that is worth a round by itself. */
const PART_LEAST = 0.3;
/** The most the home holds of a thing that is only made into another, before he makes more of it. */
const AHEAD = 500;
/**
 * Pieces of its fuel he puts in a station that runs on it and is out: half an hour of a fabricator's gasoline. And the
 * least goods he lights one for, since the first piece is burnt by the light itself.
 */
const FUEL_LOAD = 2, LIT_LEAST = 100;
/** Ore at home that one more forge is worth, and the most forges he sets up for it. */
const HEAP = 2500, FORGES_MOST = 9;
/** The gasoline he gives a soul vault, which burns one an hour. */
const VAULT_FUEL = 24;
/** The most steps of one round, so that a fault cannot hold him at home; and the most turns of one made by hand, of which a window takes some. */
const STEPS = 160, TURNS = 900;
/** The least rounds worth the walk to the ammunition box: by hand he once went to it every few minutes with four. */
const ROUNDS_LEAST = 60;
const DEPTH = 6;

type Step =
  | { kind: "move"; item: number; count: number; from: EntityRecord; to: EntityRecord }
  | { kind: "light"; station: EntityRecord }
  | { kind: "craft"; item: number; runs: number; station: EntityRecord };

/**
 * The chitin (keratin and paste come back to it) that the home waits on: what the goal nearest done lacks, a quarter
 * over, else the larger of the shortage at hand and what its stations must have fetched. The trap and the supply drops
 * he goes to for it read this one figure.
 */
export function chitinLack(reg: Parameters<typeof canon>[0] & { index: ReadonlyMap<string, number> }, works: Look | undefined,
  shortage?: { item: number; lack: number }): number {
  const chitin = canon(reg, reg.index.get("core:chitin") ?? 0);
  if (!chitin) return 0;
  const held = shortage && canon(reg, shortage.item) === chitin ? shortage.lack : 0, soon = Math.ceil(1.25 * (works?.next?.lacks.get(chitin) ?? 0));
  return soon || Math.max(held, works?.wild.get(chitin) ?? 0);
}

export interface Look {
  installed?: number;
  standingStock?: number;
  production?: { key: string; item: string; amount: number; minimum?: boolean };
  readyAt?: number;
  surplus?: boolean;
  /** A short, funded job while the principal order is queued. */
  organize?: boolean;
  travelStock?: number;
  /** First reason a real production request could not start this round. */
  deferred?: { item: number; input?: number; reason: "materials" | "reserved" | "busy" | "batch" | "recipe" };
  /** What a round would do now, in order. The first `chores` of them keep the forges burning, and are worth coming home for. */
  steps: Step[];
  /** Only offer the workshop when its most expensive fitting is physically available. */
  workshop?: "saving" | "ready";
  /** The four foundations travel together. Let the stations report shortages until the kit is in hand. */
  pad?: "saving" | "ready";
  /** Chitin still needed for this build alone, before discretionary restocking. */
  projectChitin?: number;
  chores: number;
  /** How many of the steps are toward a goal and not to top up his stock. They too are worth coming home for. */
  goalSteps: number;
  /** A station the list calls for, whose piece or its goods are at home. `count` is how many then stand. */
  build?: { piece: number; kind: number; count: number };
  /** The goal nearest to done that still lacks something, and all it lacks that he has to go out for, by content index. */
  next?: { key: string; item: number; lacks: Counts };
  /** The house's next pieces: the item of the first, how many of it are at home, and whether stations can make them. */
  house?: { item: number; ready: number; made: boolean };
  /** The building he has begun waits for goods that he cannot gather as he builds: hide for its boxes, as a rule. */
  halted?: boolean;
  /** Goals whose goods are all at home, so that only his stations and his hands stand between him and them. */
  ready: number[];
  /** The jobs that gather what the list is short of, in its order. */
  fetch: string[];
  /** What only prey gives that the list is short of, by content index. */
  wild: Counts;
  /** What the list is short of that wrecks give, by content index. */
  scrap: Counts;
  /** Spare-time salvage only, once direct orders and the starter reserve are covered. */
  powerStock?: boolean;
  /** The wants no step leads to, and for each the thing it waits for: goods from under the sea or a drop, or a level. */
  stuck: Map<number, number>;
  /** What lies loose, by who holds it: his pack, a box, or a station that has no use for it. */
  loose: Map<EntityRecord, Counts>;
  stations: Map<number, EntityRecord[]>;
}

interface Visit {
  /** Pairs he has walked to the middle of, and stations that refused him. */
  met: Set<string>;
  skip: Set<number>;
  /** A load in his pack on its way, and the craft whose goods are going in. */
  carry?: { item: number; from: number; to: number; count: number };
  detour?: ProductionStep;
  craft?: { pid: number; item: number; runs: number };
  /** By hand: the round only clears one box into another. */
  sorting?: boolean;
}

/** A thing the walk is asked for: a goal, or what is kept in stock. */
interface Want {
  minimum?: boolean;
  blocker?: number;
  reserve?: [number, number][];
  key: string;
  item: number;
  parts: { item: number; count: number }[];
  /** Minutes of fetching between the home and it, and what is to be fetched. */
  away?: number;
  lacks?: Counts;
}

const wait = (words: string): ProductionStep => ({ kind: "wait", words });
const add = (m: Counts, item: number, n: number) => m.set(item, (m.get(item) ?? 0) + n);
const take = (m: Counts, item: number, n: number): number => {
  const got = Math.min(n, m.get(item) ?? 0);
  if (got > 0) m.set(item, m.get(item)! - got);
  return got;
};

export class Industry {
  private readonly ctx: ProductionContext;
  private readonly shop: Production;
  private readonly found = new Found();
  /** His trips to the street's wrecks. */
  readonly scrap: Scrap;
  readonly hauls = new Hauls();
  private readonly rounds: Rounds;
  private readonly visits = new WeakMap<ProductionTask, Visit>();
  /** The last look of each survivor, good for the tick it was taken in, and until a round moves anything. */
  private readonly looks = new WeakMap<Client, { tick: number; x: number; z: number; look: Look }>();
  /** The interrupted load stays in his pack. Replan from actual inventories after the second failure. */
  reroute(c: Client, task: ProductionTask) {
    const { ents, tick } = this.ctx.world, visit = this.visits.get(task);
    if (!visit) return;
    const failed = this.hauls.failed(c, task, tick, ents.x[c.ent]!, ents.z[c.ent]!);
    if (!failed) return;
    if (failed.walk) visit.detour = failed.walk;
    else {
      delete visit.carry;
      delete visit.craft;
      this.looks.delete(c);
    }
    return failed;
  }

  /** The stations a craft is made at, by base kind. */
  private benches: Set<number> | null = null;

  constructor(ctx: ProductionContext, shop: Production) {
    this.ctx = ctx;
    this.shop = shop;
    this.scrap = new Scrap(ctx, shop);
    this.rounds = new Rounds(ctx, shop, this.hauls);
  }

  /** His tribe's stations round a place that he works, by base kind: its forges, and those a recipe names. */
  private stations(c: Client, me: EntityRecord, anchor: Spot): Map<number, EntityRecord[]> {
    const { world, fixtures } = this.ctx, { structs, reg } = world, forge = reg.index.get("core:forge")!;
    const bulk = reg.index.get("core:forge_industrial") ?? -1, tek = reg.index.get("core:forge_tek_lit") ?? -1;
    const tekForge = reg.index.get("core:forge_tek") ?? -1;
    const vault = reg.index.get("core:soul_vault") ?? -1, fridge = reg.index.get("core:piece_soul_vault_tek") ?? -1;
    if (!this.benches) {
      this.benches = new Set([forge, bulk, vault, tekForge]);
      for (let i = 1; i < reg.defs.length; i++) if (reg.craftAt[i]) this.benches.add(reg.craftAt[i]!);
    }
    const { x, z } = anchor, out = new Map<number, EntityRecord[]>();
    const n = structs.query(x - WORKSHOP_RADIUS, z - WORKSHOP_RADIUS, x + WORKSHOP_RADIUS, z + WORKSHOP_RADIUS, this.found);
    for (let i = 0; i < n; i++) {
      const ref = this.found.refs[i]!, s = ref & 0xffff, t = structs.chunks[ref >>> 16]!, kind = t.kind[s]!;
      const base = kind === tek ? bulk : reg.pieceItem[kind] === fridge ? vault : reg.stationBase[kind] ?? 0;
      if (!this.benches.has(base) || !world.trust.sameTribe(me.team, t.owner[s]!) || Math.hypot(t.x[s]! - x, t.z[s]! - z) > (base === bulk ? WORKSHOP_RADIUS : RADIUS)) continue;
      const station = fixtures.ensure(ref);
      if (!this.shop.owns(c, me, station)) continue;
      // A lit Tek forge smelts as an industrial forge does, and is counted as one for that. Lit or not it is also a
      // Tek forge, of which the home is to have one (GOALS).
      for (const key of kind === tek ? [bulk, tekForge] : [base]) {
        const list = out.get(key);
        if (list) list.push(station);
        else out.set(key, [station]);
      }
    }
    for (const list of out.values()) list.sort((a, b) => reg.charges[b.kind]! - reg.charges[a.kind]! || a.pid - b.pid);
    return out;
  }

  /** His tribe's turrets, ammunition boxes and generators round a place, by base kind. */
  private defences(me: EntityRecord, anchor: Spot, kinds: Set<number>): Map<number, EntityRecord[]> {
    const { world, fixtures } = this.ctx, { structs, reg } = world, { x, z } = anchor, out = new Map<number, EntityRecord[]>();
    const n = structs.query(x - DEFENCE, z - DEFENCE, x + DEFENCE, z + DEFENCE, this.found);
    for (let i = 0; i < n; i++) {
      const ref = this.found.refs[i]!, s = ref & 0xffff, t = structs.chunks[ref >>> 16]!, base = reg.stationBase[t.kind[s]!] || t.kind[s]!;
      if (!kinds.has(base) || !world.trust.sameTribe(me.team, t.owner[s]!)) continue;
      const list = out.get(base), rec = fixtures.ensure(ref);
      if (list) list.push(rec);
      else out.set(base, [rec]);
    }
    return out;
  }

  /** The stations another job of his waits at. What is in them is that job's. */
  private taken(st: EeState | undefined): Set<number | undefined> {
    return new Set([st?.cooking, ...st?.aside ?? []].flatMap(a => [a?.task?.pending?.pid, a?.house?.pending?.pid]));
  }

  /** Whether he makes an item: he knows it, or may learn it now with no leave asked. */
  private makes(me: EntityRecord, st: EeState | undefined, item: number): boolean {
    if (this.ctx.progression.knowsRecipe(me, item)) return true;
    const quote = this.shop.learning.quote(me, [item], st?.engram, undefined, true);
    return !quote.train && !quote.why && !(quote.ask && (st?.engram ?? "auto") !== "auto");
  }

  /** The one thing a station that runs on fuel burns (a fabricator's gasoline), or 0 for one that burns whatever does. */
  private fuel(kind: number): number {
    const table = this.ctx.world.reg.stationFuel[kind];
    return table ? table.findIndex(ticks => ticks > 0) : 0;
  }

  /** What a station's queue still takes from its slots, by item: the unit under way has taken its own. */
  private reserved(station: EntityRecord): Counts {
    const { reg } = this.ctx.world, out: Counts = new Map();
    for (const job of station.jobs) {
      const craft = (reg.defs[job.item] as ItemDef | undefined)?.craft, units = job.left - (job.doneAt || job.rest !== undefined ? 1 : 0);
      for (const n of craft?.needs ?? []) add(out, reg.index.get(n.item)!, units * n.count);
    }
    // Each is told as the stacks the queue will pay with, the named material first and what stands for it next
    // (Items.pay): counted as chitin alone, the keratin he had just loaded for a queue was carried out again.
    const inv = this.ctx.items.inv(station);
    for (const [item, n] of [...out]) {
      if (!reg.alike[item]) continue;
      out.delete(item);
      let left = n;
      for (const k of group(reg, item)) {
        const part = Math.min(left, inv.total(k));
        if (part > 0) add(out, k, part);
        left -= part;
      }
    }
    return out;
  }

  /** Use the most recent production decision without triggering a new planning pass. */
  last(c: Client): Look | undefined {
    return this.looks.get(c)?.look;
  }

  /**
   * One look at the home: what a round would do now, the station to build, and what to go out for. Every step it names
   * can be done with what is there.
   */
  plan(c: Client, anchor: Spot, fresh = false): Look {
    const { items, stores, records, tune, world: { reg, tick } } = this.ctx, me = records.byPid.get(c.pid);
    const seen = this.looks.get(c);
    if (!fresh && seen && seen.tick === tick && seen.x === anchor.x && seen.z === anchor.z) return seen.look;
    const look: Look = { steps: [], chores: 0, goalSteps: 0, ready: [], fetch: [], wild: new Map(), scrap: new Map(), stuck: new Map(), loose: new Map(), stations: new Map() };
    this.looks.set(c, { tick, x: anchor.x, z: anchor.z, look });
    if (!me || c.ent < 0) return look;
    // The walk counts a material and what stands for it under one name (chitin for keratin, shared/sim/alike.ts), so
    // a recipe that asks for either finds both. `loose` alone keeps them apart, for the moves.
    const st = me.part(EE), site = st?.site, id = (name: string) => canon(reg, reg.index.get(name) ?? 0);
    const ore = id("core:ore"), wood = id("core:wood"), ingot = id("core:ingot"), charcoal = id("core:charcoal"), forge = id("core:forge");
    const boxes = stores.forHome(c, stores.list(c, anchor)), stations = look.stations = this.stations(c, me, anchor), taken = this.taken(st);
    const bulk = id("core:forge_industrial"), gasoline = id("core:gasoline");
    const large = (stations.get(bulk) ?? []).filter(f => !taken.has(f.pid));
    large.sort((a, b) => reg.stationGrid[b.kind]! - reg.stationGrid[a.kind]!);
    const output = (kind: number, product: number) => stationRecipe(reg, kind, product)?.makes ?? 1;
    // With a Tek forge alight the small forges smelt nothing more and none is built: they are emptied and taken down
    // (Consolidator.retire), and the ore goes to the Tek forge and the industrial one.
    const tekLit = (stations.get(id("core:forge_tek")) ?? []).some(f => !!f.fire);
    const forges = tekLit ? [] : (stations.get(forge) ?? []).filter(f => !taken.has(f.pid));

    // What lies loose and who holds it, and what the stations will make of what is in them.
    const { loose } = look, have: Counts = new Map(), coming: Counts = new Map();
    /** Of what is coming, the part that a station's queue makes. */
    const brewing: Counts = new Map();
    const tally = (holder: EntityRecord, free: (item: number, n: number) => number = (_, n) => n) => {
      const inv = items.inv(holder), all: Counts = new Map(), held: Counts = new Map();
      for (let s = 0; s < inv.bag; s++) if (inv.item[s] && !(inv.flags[s]! & FLAG_BLUEPRINT)) add(all, inv.item[s]!, inv.count[s]!);
      for (const [item, n] of all) {
        const spare = free(item, n);
        if (spare <= 0) continue;
        held.set(item, spare);
        add(have, canon(reg, item), spare);
      }
      if (held.size) loose.set(holder, held);
    };
    // Of animals in their balls only those he tamed himself are his to carry about (collect.ts).
    const caught = id(TAME_ITEM), his = (holder: EntityRecord) => (item: number, n: number) => item === caught ? this.shop.collector.balls(me, items.inv(holder)).length : n;
    tally(me, his(me));
    for (const box of boxes) tally(box, his(box));
    /** What his pack and the boxes hold, which is what his own hands craft from. */
    const hand = new Map(have);
    for (const [base, list] of stations) for (const station of list) {
      // What lies in the vault stays there.
      if (taken.has(station.pid) || reg.ids[base] === "core:soul_vault") continue;
      if (base === forge || base === bulk) {
        const inv = items.inv(station);
        add(coming, ingot, Math.floor(Math.floor(inv.total(ore) / 2) * output(station.kind, ingot)));
        add(coming, charcoal, Math.floor(inv.total(wood) * output(station.kind, charcoal)));
        tally(station, (item, n) => item === ingot || item === charcoal ? n : 0);
        continue;
      }
      const reserved = this.reserved(station), fuel = reg.powered[station.kind] ? this.fuel(station.kind) : 0;
      for (const job of station.jobs) {
        const n = job.left * ((reg.defs[job.item] as ItemDef | undefined)?.craft?.count ?? 1);
        add(coming, canon(reg, job.item), n);
        add(brewing, canon(reg, job.item), n);
        if (job.doneAt > tick) look.readyAt = Math.min(look.readyAt ?? Infinity, job.doneAt);
      }
      // What its queue still takes stays in it, and so does the fuel it runs on.
      tally(station, (item, n) => item === fuel ? 0 : n - (reserved.get(item) ?? 0));
    }

    if (st) surveyHome(this.ctx.world, records, me, st, anchor, boxes, stations, loose);

    /**
     * Who holds some of an item loose, nearest a station. His pack is nearest of all. One that holds what stands for
     * it holds it: `loose` keeps the materials apart, as a move takes one of them, and the counts of the walk do not.
     */
    const nearest = (item: number, to: EntityRecord): EntityRecord | undefined => {
      let best: EntityRecord | undefined, least = Infinity;
      for (const [holder, held] of loose) {
        const d = holder === me ? 0 : Math.hypot(holder.x - to.x, holder.z - to.z);
        if (holder === to || d >= least) continue;
        if (group(reg, item).some(k => held.get(k) && this.hauls.available(c, tick, holder.pid, to.pid, k))) (best = holder), (least = d);
      }
      return best;
    };

    // The walk. `left` is the stock no earlier want has spoken for.
    let left = new Map(have), soon = new Map(coming), short: Counts = new Map(), smelt = 0, burn = 0, lacks = 0;
    /** The stations this look has seen to, and whether a step leads to each. */
    let sought = new Map<number, boolean>();
    /** The seconds of work this look has given each station, and those its queue still holds. */
    const busy = new Map<number, number>();
    const seconds = (item: number, runs: number) => runs * ((reg.defs[item] as ItemDef | undefined)?.craft?.seconds ?? 0);
    const ahead = (s: EntityRecord) => (busy.get(s.pid) ?? 0) + s.jobs.reduce((sum, job) => sum + seconds(job.item, job.left), 0);
    /** Kinds of station a goal has the goods for while every one of them has long work before it. */
    const crowded = new Set<number>();
    /** Whether the walk is only asked how far off a goal is, and whether it is at what he keeps in stock. */
    let trying = false, stocking = false, minimum = false;
    const standing = (kind: number) => stations.get(kind)?.length ?? 0;
    /** No step leads to this: the want it is for waits. */
    const never = (what: number): boolean => {
      lacks ||= what;
      return false;
    };
    const station = (kind: number, count: number, path: number[]): boolean => {
      if (standing(kind) >= count) return true;
      // Two wants for one station ask for its goods once.
      const known = sought.get(kind);
      if (known !== undefined) return known || never(reg.pieceItem[kind] || kind);
      const found = raise(kind, path);
      sought.set(kind, found);
      return found;
    };
    const raise = (kind: number, path: number[]): boolean => {
      const piece = reg.pieceItem[kind] ?? 0, craft = (reg.defs[piece] as ItemDef | undefined)?.craft;
      if (!piece || !site || !this.shop.homestead.stands(kind, site)) return never(piece || kind);
      const building = () => look.build ??= { piece, kind, count: standing(kind) + 1 };
      if ((hand.get(piece) ?? 0) >= 1 && take(left, piece, 1)) return building(), true;
      if (!craft || path.includes(piece) || path.length >= DEPTH || !this.makes(me, st, piece)) return never(piece);
      // The station its piece is made at comes before it.
      const at = reg.craftAt[piece]!;
      if (at && !standing(at)) return station(at, 1, [...path, piece]);
      let ok = true, ready = true;
      for (const n of craft.needs) {
        const k = id(n.item);
        if ((left.get(k) ?? 0) < n.count) ok = need(k, n.count, [...path, piece]) && ok;
        // His hands make the piece from his pack and the boxes: what a forge still holds is brought to a box first.
        if (Math.min(left.get(k) ?? 0, hand.get(k) ?? 0) < n.count) ready = false;
      }
      // With all its goods there it is built now. Built now or saved for, what it takes is spoken for: a second forge
      // must not have the hide of a smithy that only waits for five ingots.
      for (const n of craft.needs) take(left, id(n.item), n.count);
      // A finished piece can be placed immediately. To craft one, reserve its
      // materials but leave the trip off the list until a bench is available.
      if (ready && (!at || stations.get(at)?.some(s => !s.jobs.length && !taken.has(s.pid)))) building();
      return ok;
    };
    /**
     * Sees to `count` of an item: what the stock holds and what is coming count toward it, and a step is named toward the
     * rest. A step taken now speaks for its goods, and a want that waits holds what it is shortest of. False where no
     * step leads to it.
     */
    const need = (item: number, count: number, path: number[]): boolean => {
      count -= (left.get(item) ?? 0) + (soon.get(item) ?? 0);
      if (count <= 0) return true;
      const name = reg.ids[item]!, def = reg.defs[item] as ItemDef | undefined;
      if (item === ingot) {
        const target = !Number.isFinite(count) && st?.active && site?.finished
          ? Math.max(0, METAL_RESERVE - (have.get(item) ?? 0) - (coming.get(item) ?? 0)) : count;
        const raw = 2 * Math.ceil(target / output(large[0]?.kind ?? forge, ingot));
        const got = take(left, ore, raw);
        smelt += got;
        if (got < raw && Number.isFinite(count)) add(short, ore, raw - got);
        return true;
      }
      if (item === charcoal) {
        burn += count;
        return true;
      }
      if (RAW.has(name)) return add(short, item, count), true;
      if (WILD.has(name)) return add(look.wild, item, count), true;
      if (SCRAP.has(name)) return add(look.scrap, item, count), true;
      const craft = def?.type === "item" ? def.craft : undefined, at = reg.craftAt[item] ?? 0;
      // What no recipe makes lies under the sea or comes in a drop. What the hands make is not this list's.
      if (!craft || craft.fired || !at || path.includes(item) || path.length >= DEPTH || !this.makes(me, st, item)) return never(item);
      // What is only made into something else is not made far ahead of the rest that goes with it.
      if (path.length && path[0] !== id("core:piece_forge_industrial") && path[0] !== id("core:piece_teleporter_large") && (have.get(item) ?? 0) + (coming.get(item) ?? 0) >= AHEAD) return true;
      if (!standing(at)) return station(at, 1, [...path, item]);
      const idle = stations.get(at)!.filter(s => !s.jobs.length && !busy.has(s.pid) && !taken.has(s.pid));
      // One that runs on fuel has to be lit for it. One that is out is lit only for a queue worth its fuel.
      const free = idle.find(s => !reg.powered[s.kind] || !!s.fire), out = free ? undefined : idle[0];
      const runs = Math.ceil(count / (craft.count ?? 1));
      const can = Math.min(runs, BATCH, ...craft.needs.map(n => Math.floor((left.get(id(n.item)) ?? 0) / n.count)));
      // A handful is not worth a queue: it waits for more, unless it is all that is asked for.
      const size = craft.needs.reduce((sum, n) => sum + n.count, 0);
      // Nor is the first of a batch, for a goal, while another station is at work on what the rest of it takes.
      const soonMore = !stocking && can < runs / 2 && craft.needs.some(n => (brewing.get(id(n.item)) ?? 0) >= n.count);
      // A goal brings him home for its steps, so a part of one has to be worth that: charcoal that came by the handful for
      // sixty shells once kept him going round his forges for an hour.
      const part = stocking ? 0 : Math.min(BATCH, runs) * PART_LEAST;
      const worth = can >= 1 && (minimum || !soonMore && (can >= runs || can >= part && can * size >= (out ? LIT_LEAST : CRAFT_LEAST)));
      if (!trying && !stocking && (!worth || !idle.length)) {
        const n = craft.needs.find(n => (left.get(id(n.item)) ?? 0) < n.count);
        const input = n && id(n.item);
        look.deferred ??= { item, input, reason: !idle.length ? "busy" : !n ? "batch" :
          (have.get(input!) ?? 0) >= n.count ? "reserved" : "materials" };
      }
      if (worth && !free && !out && !trying && !stocking && stations.get(at)!.every(s => taken.has(s.pid) || ahead(s) >= QUEUE_LONG)) crowded.add(at);
      let ok = true, now = 0;
      if (free && worth) {
        now = can;
        busy.set(free.pid, seconds(item, can));
        for (const n of craft.needs) take(left, id(n.item), now * n.count);
        look.steps.push({ kind: "craft", item, runs: now, station: free });
      } else if (out && worth) {
        // Its fuel and a light at this look, and the queue at the next.
        busy.set(out.pid, 0);
        const fuel = this.fuel(out.kind);
        if (!fuel) return never(item);
        if (items.inv(out).total(fuel)) look.steps.push({ kind: "light", station: out });
        else {
          const from = take(left, fuel, FUEL_LOAD) ? nearest(fuel, out) : undefined;
          if (from) look.steps.push({ kind: "move", item: fuel, count: Math.min(FUEL_LOAD, loose.get(from)!.get(fuel)!), from, to: out });
          else ok = need(fuel, FUEL_LOAD, [...path, item]);
        }
      }
      if (runs <= now) return ok;
      // He saves up for the rest. What he is shortest of for it is held from the wants after this one. What he has
      // plenty of is not, so a want that is far from met does not starve them of what it cannot use yet.
      const lasts = craft.needs.map(n => Math.floor((left.get(id(n.item)) ?? 0) / n.count)), least = Math.min(...lasts);
      for (const [i, n] of craft.needs.entries()) {
        const k = id(n.item), more = (runs - now) * n.count;
        ok = need(k, more, [...path, item]) && ok;
        // The small usable batch takes precedence over discretionary stock. Keep
        // its other ingredients while the same bench makes an intermediate.
        if (minimum || lasts[i] === least) take(left, k, more);
      }
      return ok;
    };
    const industrial = !!site?.finished && !site.starter;
    // What he has set up to defend the home: turrets, the box that feeds them, the generator that powers them.
    const ammoBox = id("core:ammo_box"), generator = id("core:tek_generator"), advanced = id("core:round_advanced_rifle"), element = id("core:element");
    const defences = industrial ? this.defences(me, anchor, new Set([ammoBox, generator, id("core:turret_auto")].filter(Boolean))) : new Map<number, EntityRecord[]>();
    /** What stands of the kinds an item sets down: a turret on the roof is a turret the home has. */
    const placed = (item: number): number => {
      let n = 0;
      for (const kind of reg.places[item] ?? []) n += defences.get(reg.stationBase[kind] || kind)?.length ?? 0;
      return n;
    };
    const vault = id("core:soul_vault"), tamed = id(TAME_ITEM), tekForge = id("core:forge_tek");
    // Where ore lies in heaps and the industrial forge is out of reach yet, as where pearls are short, more of the small
    // ones burn: one home sat on thirty-one thousand ore for hours with four of them.
    const heap = (hand.get(ore) ?? 0) + forges.reduce((n, f) => n + items.inv(f).total(ore), 0);
    const kilns = tekLit ? 0 : standing(bulk) || (have.get(id("core:piece_forge_industrial")) ?? 0) > 0 ? tune.Forges : Math.max(tune.Forges, Math.min(FORGES_MOST, Math.floor(heap / HEAP)));
    // Keep two forge kits of uncommitted metal. Named bills still draw from
    // the entire backlog, even with the reserve full.
    look.surplus = !!st?.active && !!site?.finished && (have.get(ingot) ?? 0) + (coming.get(ingot) ?? 0) >= METAL_RESERVE;
    const goals: Want[] = [], stock: Want[] = [], policy = st?.policy ?? EE_DEFAULTS;
    // The house comes first of two that are as near: its next pieces, made by the stations while he is out.
    const stage = industrial && site.fr && (policy.expand || unfinished(site)) ? stageOf(site, policy, this.shop.projects.tekHome(c, site)) : undefined;
    const pieces = stage ? this.shop.homestead.ahead(c, siteFor(site!, stage), PIECES_AHEAD) : [];
    if (pieces.length) {
      const { item } = pieces[0]!, at = reg.craftAt[item]!;
      goals.push({ key: "house", item, parts: pieces });
      look.house = { item, ready: hand.get(canon(reg, item)) ?? 0, made: !!at && standing(at) > 0 && this.makes(me, st, item) };
    }
    // Commit only to an affordable production upgrade. Materials are reserved ahead of speculative stock.
    const upgrade = id("core:piece_forge_industrial"), fab = id("core:fabricator");
    const fuel = (hand.get(gasoline) ?? 0) + (stations.get(fab) ?? []).reduce((n, f) => n + items.inv(f).total(gasoline), 0);
    const backlog = (hand.get(ore) ?? 0) + forges.reduce((n, f) => n + items.inv(f).total(ore), 0);
    const ready = (hand.get(upgrade) ?? 0) > 0;
    const building = (have.get(upgrade) ?? 0) + (coming.get(upgrade) ?? 0) > 0;
    if (industrial && site.fr && upgrade && !standing(bulk) && standing(fab) && this.ctx.progression.level(me) >= 80 &&
        !site.works?.some(w => w.key === "foundry") && (building || backlog >= 5000 && fuel >= 2 && this.makes(me, st, upgrade))) {
      look.workshop = ready ? "ready" : "saving";
      if (!building) goals.push({ key: "upgrade", item: upgrade, parts: [{ item: upgrade, count: 1 }] });
    }
    if (industrial && standing(bulk) && this.shop.projects.collecting(c, site)) {
      const piece = id("core:piece_foundation_metal");
      look.pad = (hand.get(piece) ?? 0) >= 4 ? "ready" : "saving";
      if (look.pad === "saving") goals.push({ key: "pad", item: piece, parts: [{ item: piece, count: 4 }] });
    }
    // With the house done his stone buildings are plated in metal, a load at a time.
    const plates = industrial && !pieces.length ? this.shop.projects.plates(site).filter(item => this.makes(me, st, item)).slice(0, PIECES_AHEAD) : [];
    if (plates.length) goals.push({ key: "plate", item: plates[0]!, parts: [...new Set(plates)].map(item => ({ item, count: plates.filter(p => p === item).length })) });
    // The ball and the narcotics of his next taming trip, made here in one go while he is at other things.
    const taming = industrial ? this.shop.collector.wants(c, anchor) : [];
    const emptyBall = id("core:soul_ball");
    if (industrial && (st?.policy?.collect || me && carWish(this.ctx.world, me)) && emptyBall && !(have.get(emptyBall) ?? 0) &&
        !taming.some(r => r.item === emptyBall) && this.makes(me, st, emptyBall))
      goals.push({ key: "collection", item: emptyBall, parts: [{ item: emptyBall, count: 1 }] });
    if (taming.length) goals.push({ key: "tame", item: taming[0]!.item, parts: taming });
    /** What an earlier line of the list asked for of a thing, beyond what the home holds: a later line does not ask it again. */
    const asked: Counts = new Map();
    // A turret with next to no rounds is a statue, so its first are a goal like another, and the rest are stock.
    const turret = id("core:piece_turret_auto"), shells = id("core:round_shotgun");
    const held = (k: number) => (have.get(k) ?? 0) + (coming.get(k) ?? 0);
    // Installed stock satisfies deliveries, but cannot be spent at a bench. Count
    // a fixture only once if a mod also exposes its contents as ordinary storage.
    let delivered = 0;
    for (const kind of [ammoBox, id("core:turret_auto")]) for (const b of defences.get(kind) ?? [])
      if (!loose.has(b)) delivered += items.inv(b).total(advanced);
    look.installed = delivered;
    look.standingStock = placed(turret);
    const rounds = held(advanced) + delivered;
    // At the Tek tier every empty place on his buildings for a turret, an ammunition box or a generator is one more of
    // it wanted (the posts and bunkers of shared/autopilot/projects.ts): the number is what he has built room for.
    const tekTier = industrial && this.shop.projects.tekHome(c, site);
    const mounts = (item: number): number => {
      const kind = tekTier ? reg.places[item]?.[0] : undefined;
      return kind ? this.shop.projects.empty(site!, reg.ids[kind]!.replace(/^core:/, "")) : 0;
    };
    for (const [list, lines] of [[goals, GOALS], [stock, STOCK]] as const) for (const [name, line] of industrial ? lines : []) {
      // The first turret stays the one goal it was; the rest come by the tuning, raised to what the posts hold.
      const item = id(name), more = mounts(item), most = more && line === 1 && item !== turret ? placed(item) + more : line;
      const tuned = name === "core:forge" ? kilns : item === turret ? Math.max(tune.Turrets, more && placed(turret) + more) : Infinity;
      // Of a station the number is how many are to stand, the first one among them; of a thing, how many more he wants. The
      // one forge that is a goal was once taken off the others, and a home that was to have four got three.
      const first = item === advanced ? placed(turret) > 0 && rounds < most :
        item === shells && !!have.get(id("core:shotgun")) && held(item) < SHELLS_MOST;
      const minimum = first && item === shells && held(item) < SHELLS_LEAST;
      const all = item === shells && first ? (minimum ? SHELLS_LEAST : SHELLS_MOST) :
        item === advanced ? Math.min(most, (first ? most : tune.AmmoBoxRounds + most) - delivered) : Math.min(most || tuned, tuned);
      const count = reg.defs[item]?.type === "structure" ? all : all - placed(item) - (asked.get(item) ?? 0);
      if (!item || count <= 0) continue;
      // Element in store is for a generator, and there is none yet.
      if (item === vault && (!have.get(tamed) && !standing(vault) || !this.makes(me, st, reg.pieceItem[vault]!))) continue;
      if (item === element && !defences.get(generator)?.length && !have.get(id("core:piece_tek_generator"))) continue;
      // After the industrial forge, whose piece it is made of, and the generator that will power it.
      if (item === tekForge && (!standing(bulk) || !defences.get(generator)?.length || !this.makes(me, st, reg.pieceItem[tekForge]!))) continue;
      // What a survivor of his level cannot make yet is no want of his: it is not something the list waits on.
      if (LATER.has(name) && !this.makes(me, st, item)) continue;
      if (Number.isFinite(count)) add(asked, item, Math.max(0, count - (have.get(item) ?? 0) - (coming.get(item) ?? 0)));
      if (item === ingot && st?.active && site?.finished) {
        // Limit the unrequested smelting run to ore already here. Do not
        // manufacture a new shortage to fill a discretionary reserve.
        if (look.surplus) continue;
      }
      (first ? goals : list).push({ key: name, item, minimum, parts: [{ item, count }] });
    }
    if (industrial && policy.build && policy.expand && site.fr && site.finished) {
      const link = st?.active && policy.teleport && this.shop.links.pair(c, me);
      if (link && this.ctx.progression.level(me) >= 90) {
        const parts = this.shop.links.bill(link);
        if (parts.length) goals.push({ key: "link", item: id("core:piece_teleporter_large"), parts });
      }
      const colony = this.shop.colonies.offer(c, me);
      if (colony) {
        const parts = this.shop.colonies.bill(colony);
        if (parts.length) goals.push({ key: "camp", item: id("core:piece_bed"), parts });
      }
    }
    // Last of the goals, since what it is made of lies all about: the building he has begun from a plan.
    // Every building is set out with the template hammer.
    const plan = industrial ? this.shop.projects.ahead(site, 4 * PIECES_AHEAD) : [], hammer = id("core:template_hammer");
    if (industrial && site.fr && hammer && !have.get(hammer)) plan.unshift({ item: hammer, count: 1 });
    if (plan.length) goals.push({ key: "project", item: plan[0]!.item, parts: plan });
    // Chests are left over that the vault has no room for. After everything else, since the paste for another is dear.
    // Once he can make one it is a Tek vault, which holds seven vaults' worth, and stands where a chest would.
    const tekVault = id("core:piece_tek_vault"), tekKind = id("core:tek_vault");
    const tek = !!tekVault && !!me && !!st && this.makes(me, st, tekVault);
    const safe = tek ? tekVault : id("core:piece_vault");
    if (industrial && me && st && site.finished === "metal" && site.vault && policy.build && policy.expand && policy.stores && !(have.get(safe) ?? 0) &&
        this.makes(me, st, safe) && this.shop.consolidator.look(c, site, st.home, anchor).over >= CHESTS_OVER &&
        (tek ? this.shop.homestead.hasTekRoom(c, site, tekKind) : this.shop.homestead.hasVaultSpace(c, site)))
      goals.push({ key: tek ? "tek-vault" : "second-vault", item: safe, parts: [{ item: safe, count: 1 }] });
    // A bulk thing that fills a dozen chests and more is given a dedicated box of its own: one box for all the stone.
    const only = id("core:piece_tek_dedicated_storage");
    if (industrial && me && st && only && site.finished === "metal" && policy.build && policy.expand && policy.stores && !(have.get(only) ?? 0) &&
        this.ctx.stores.unserved(c).length && this.makes(me, st, only) && this.shop.homestead.hasTekRoom(c, site, id("core:tek_dedicated_storage")))
      goals.push({ key: "tek-store", item: only, parts: [{ item: only, count: 1 }] });

    // A second set of tools stays at home. Count the ones on the hotbar separately, since
    // the station bill counts only things available in bags. Avoid delaying an early base.
    if (industrial && st?.active && site.finished && policy.upgrade && policy.tools && policy.stores &&
        (hand.get(ingot) ?? 0) >= 100 && stations.get(id("core:smithy"))?.length) {
      const bag = items.inv(me);
      const spare = ["core:pick_metal", "core:hatchet_metal"].map(id)
        .filter(item => item && bag.item.subarray(bag.hotbar).includes(item) && !(hand.get(item) ?? 0))
        .map(item => ({ item, count: 1 }));
      if (spare.length) goals.push({ key: "spares", item: spare[0]!.item, parts: spare });
    }

    const mark = () => ({ left: new Map(left), soon: new Map(soon), short: new Map(short), sought: new Map(sought), wild: new Map(look.wild), scrap: new Map(look.scrap), smelt, burn, steps: look.steps.length, busy: new Map(busy), build: look.build });
    const back = (was: ReturnType<typeof mark>) => {
      ({ left, soon, short, sought, smelt, burn } = was);
      look.wild = was.wild;
      look.scrap = was.scrap;
      look.steps.length = was.steps;
      busy.clear();
      for (const [pid, s] of was.busy) busy.set(pid, s);
      look.build = was.build;
    };
    /**
     * Sees to every part of a want. What his own hands make is not for the stations: they and he see to what it is made
     * of, and he makes it when he sets it down.
     */
    const walk = (w: Want): boolean => {
      minimum = !!w.minimum;
      let ok = true;
      for (const part of w.parts) {
        const item = canon(reg, part.item), def = reg.defs[item], craft = def?.type === "item" ? def.craft : undefined;
        if (def?.type === "structure") ok = station(item, part.count, []) && ok;
        else if (!craft || craft.fired || reg.craftAt[item]) ok = need(item, part.count, []) && ok;
        else {
          const runs = Math.ceil((part.count - take(left, item, part.count)) / (craft.count ?? 1));
          if (runs > 0) for (const n of craft.needs) {
            const k = id(n.item), count = runs * n.count;
            ok = need(k, count, [item]) && ok;
            take(left, k, count);
          }
        }
      }
      return ok;
    };
    // How far off each goal is by itself, and then the nearest first: it has the stations, and what it is short of is
    // held from those after it. One he cannot finish yet takes nothing a nearer one could be finished with.
    trying = true;
    for (const w of goals) {
      const was = mark();
      look.wild = new Map();
      look.scrap = new Map();
      short = new Map();
      sought = new Map();
      smelt = lacks = 0;
      const ok = walk(w);
      if (!ok) w.blocker = lacks;
      w.lacks = new Map([...look.wild, ...look.scrap, ...short]);
      let away = smelt / (SMELTED * Math.max(1, forges.length) + SMELTED_BULK * large.length);
      for (const [item, n] of w.lacks) away += n / (PACE[reg.ids[item]!] ?? PACE_RAW);
      w.away = ok ? Math.round(away) : Infinity;
      if (ok && !w.lacks.size && !smelt) look.ready.push(w.item);
      back(was);
    }
    trying = false;
    const map = this.ctx.world.mapHash;
    const priority = new Map(recordsOfGoals.list(me).filter(g => g.map === map).map(g => [g.key, g.priority]));
    const first = (w: Want) => Number(priority.get(w.key) === "first" && Number.isFinite(w.away));
    goals.sort((a, b) => first(b) - first(a) || Number(!!b.minimum) - Number(!!a.minimum) || a.away! - b.away!);
    const long = goals.find(w => first(w)) ?? goals.find(w => w.key === "upgrade" || w.key === "pad") ?? goals.find(w => w.key === "link");
    if (long && priority.get(long.key) !== "paused") {
      const borrow = goals.some(w => w.key === "upgrade" && w !== long && !w.lacks?.size && Number.isFinite(w.away));
      long.reserve = reserveFor(long, have, borrow, new Set(["silica_pearls", "crystal", "polymer", "chitin", "paste"]
        .map(k => id("core:" + k))));
    }
    let future: Counts | undefined;
    if (st?.active) {
      const finished = new Set<string>();
      for (const b of site?.works ?? []) if (b.done && !b.left) {
        if (b.key === "foundry") finished.add("upgrade");
        if (b.key === "collection") finished.add("pad");
      }
      if (standing(bulk)) finished.add("upgrade");
      const places = localPlaces(me, this.ctx.world);
      if (places.some(s => s.camp?.done && !s.camp.left)) finished.add("camp");
      if (places.filter(s => s.link?.reviewed && s.link.pad && s.link.generator && records.byPid.get(s.link.generator)?.fire).length > 1) finished.add("link");
      if (["core:pick_metal", "core:hatchet_metal"].every(key => boxes.some(b => items.inv(b).total(id(key))))) finished.add("spares");
      const current = goals.filter(g => {
        if (!g.key.startsWith("core:")) return true;
        const done = g.parts.every(n => (reg.defs[n.item]?.type === "structure" ? standing(n.item) : have.get(n.item) ?? 0) >= n.count);
        if (done) finished.add(g.key);
        return !done;
      });
      const stage = site?.works?.find(w => !w.done);
      const rows: Detail[] = current.map(g => {
        const key = g.key, field = key === "camp" ? places.find(s => s.purpose !== "home" && !s.camp?.done) :
          key === "link" ? places.find(s => s.purpose !== "home" && s.link) : undefined;
        const at = field?.camp ?? field?.ground ?? (key === "project" && stage || anchor);
        // A supply line refers to the current batch. The amount coming
        // through a queue is disjoint from both available and held goods.
        const amounts = new Map<number, number>();
        for (const [k, shortage] of g.lacks ?? []) amounts.set(k, shortage + held(k));
        for (const part of g.parts) {
          const k = canon(reg, part.item);
          if (!amounts.has(k)) amounts.set(k, part.count);
        }
        const supplies = [...amounts].slice(0, 4).map(([k, n]) => ({
          item: reg.ids[k]!, required: Math.ceil(n), reserved: g.reserve?.find(([id]) => k === id)?.[1] ?? 0,
          available: reg.defs[k]?.type === "structure" ? standing(k) : have.get(k) ?? 0, incoming: coming.get(k) ?? 0,
        }));
        return { key, where: { x: at.x, z: at.z }, supplies, blocker: g.blocker ? reg.ids[g.blocker] : undefined,
          stage: key === "project" && stage ? stage.key : key };
      });
      // A shore camp requires two productive deliveries. While the foundry
      // smelts, fund the first landing pad and both generators.
      if (site?.finished && site.finished !== "wood" && policy.teleport && policy.expand &&
          this.ctx.progression.level(me) >= 90 && priority.get("link") !== "paused" &&
          !finished.has("link") && !current.some(g => g.key === "link") && !geography(this.ctx.world).dry &&
          (look.workshop || standing(bulk) || places.some(s => s.deliveries))) {
        const ends = Math.max(0, 2 - places.filter(s => s.link?.generator).length);
        const proven = places.some(s => s.purpose !== "home" && (s.camp || s.deliveries >= 2));
        const pads = Math.max(0, (proven ? 2 : 1) - places.filter(s => s.link?.pad).length);
        const bill = networkBill(reg, have, coming, ends, pads), pearls = id("core:silica_pearls");
        look.travelStock = bill.get(pearls) ?? 0;
        // Publish the saving stage without dispatching a station before
        // both sites have been surveyed. Save the rarest ingredients first.
        if (bill.size && policy.gather && policy.build && priority.get("camp") !== "paused") {
          const materials = [pearls, id("core:crystal"), id("core:polymer")].filter(k => bill.has(k));
          const lacks: Counts = new Map();
          for (const k of materials) {
            const n = bill.get(k)! - held(k);
            if (n > 0) lacks.set(k, n);
          }
          current.push({ key: "link", item: id("core:piece_teleporter_large"), parts: [],
            away: lacks.size ? [...lacks.values()].reduce((a, b) => a + b, 0) / PACE_RAW : Infinity, lacks });
          rows.push({ key: "link", stage: "funding", where: { x: anchor.x, z: anchor.z },
            supplies: materials.map(k => ({ item: reg.ids[k]!, required: bill.get(k)!, available: have.get(k) ?? 0,
              reserved: 0, incoming: coming.get(k) ?? 0 })) });
          if (standing(bulk)) future = lacks;
        }
      }
      observeGoals(this.ctx.world, records, me, current, finished);
      publish(me, map, rows);
    }
    for (let i = goals.length - 1; i >= 0; i--) if (priority.get(goals[i]!.key) === "paused") goals.splice(i, 1);
    const next = goals.find(w => w.lacks!.size && Number.isFinite(w.away));
    if (next) look.next = { key: next.key, item: next.item, lacks: next.lacks! };
    look.halted = goals.some(w => w.key === "project" && (w.away === Infinity || [...w.lacks!.keys()].some(item => !RAW.has(reg.ids[item]!))));
    look.projectChitin = goals.find(w => w.key === "upgrade" || w.key === "pad")?.lacks!.get(id("core:chitin"));
    for (const [k,n] of long?.reserve ?? []) take(left, k, n);
    for (const w of [...goals, ...stock]) {
      if (priority.get(w.key) === "paused") continue;
      if (w === long) for (const [k,n] of w.reserve ?? []) add(left, k, n);
      const was = mark();
      lacks = 0;
      stocking = stock.includes(w);
      if (!walk(w)) {
        // No step leads to it: what it spoke for goes back to those after it.
        back(was);
        look.stuck.set(w.item, lacks);
        if (!stocking) look.deferred ??= { item: w.item, input: lacks, reason: "recipe" };
      } else if (w.key === "upgrade") {
        // Count stock already consumed by the planning walk toward the reservation.
        for (const n of (reg.defs[upgrade] as ItemDef).craft!.needs) {
          const k = id(n.item);
          left.set(k, Math.min(left.get(k) ?? 0, Math.max(0, (have.get(k) ?? 0) - n.count)));
        }
      }
      if (!stocking) {
        look.goalSteps = look.steps.length;
        const step = look.steps[was.steps];
        if (step && !look.production) {
          const item = step.kind === "light" ? w.item : step.item;
          const amount = step.kind === "craft" ? step.runs * ((reg.defs[item] as ItemDef).craft?.count ?? 1) : 1;
          look.production = { key: w.key, item: reg.ids[item]!, amount, minimum: w.minimum };
        }
      }
    }
    // Goods that lie ready for a goal while the one station for them has long work before it call for another, where what
    // that takes is at home too. He goes out for nothing on its account.
    for (const kind of crowded) {
      const was = mark();
      if (look.build || standing(kind) >= STATIONS_MOST) continue;
      sought.delete(kind);
      station(kind, standing(kind) + 1, []);
      const { build } = look;
      back(was);
      look.build = build;
    }
    // The first fabricator delays the bill for electronics. On a dry map bring back a small
    // reserve while salvaging its fittings, then let actual demand determine later trips.
    const pearl = id("core:silica_pearls");
    // Only after evaluating the immediate production bill. Recover the
    // remaining parts of a funded expedition between useful workshop visits.
    // An outstanding chitin bill may have no safe source. Offer the pad's
    // fittings as reserve work while that expedition is unavailable.
    if (future && !look.scrap.size && [...look.wild.keys(), ...look.next?.lacks.keys() ?? []]
        .every(k => k === id("core:chitin"))) {
      for (const [k, n] of future) if (k !== pearl && this.scrap.any(c, anchor, new Set([k]))) look.scrap.set(k, n);
    }
    const reserve = industrial && geography(this.ctx.world).dry ? 12 - (have.get(pearl) ?? 0) : 0;
    let missingPearls = Math.max(reserve, look.wild.get(pearl) ?? 0);
    // While waiting on other supplies a mature dry base can bank the parts of one generator.
    // This never overrides an existing order or buys a part from a shop.
    if (!missingPearls && !look.scrap.size && industrial && site.finished !== "wood" && st?.active &&
        policy.teleport && policy.expand && policy.process && priority.get("link") !== "paused" &&
        geography(this.ctx.world).dry && !defences.get(generator)?.length && (standing(fab) || standing(id("core:smithy"))) &&
        recordsOfGoals.list(me).some(g => g.map === map && tick - g.started >= 3600 * TICK_RATE)) {
      missingPearls = generatorPearls(reg, have, coming);
      if (missingPearls > 0) look.powerStock = true;
    }
    if (missingPearls && this.scrap.any(c, anchor, new Set([pearl]))) look.scrap.set(pearl, missingPearls);
    for (const item of short.keys()) look.fetch.push(RAW.get(reg.ids[item]!)!);

    // The forges: ore that the list wants smelted, spread over those that are low, wood under it, and a light.
    const chores: Step[] = [];
    // One piece of gasoline sustains 45 bulk loads. Keep the second load in reserve when the first is running.
    for (const f of large) {
      const inv = items.inv(f), raw = inv.total(ore), gas = inv.total(gasoline);
      if (reg.stationGrid[f.kind] && !f.fire) continue;
      const canFuel = !!f.fire || gas > 0 || (hand.get(gasoline) ?? 0) > 0;
      if (!canFuel) {
        if (smelt >= 40 || raw >= 2) look.scrap.set(gasoline, FUEL_LOAD);
        continue;
      }
      const load = Math.min(smelt, 1800 - raw);
      const src = raw < 400 && load >= 40 ? nearest(ore, f) : undefined;
      if (src) {
        const count = Math.min(load, loose.get(src)!.get(ore)!);
        chores.push({ kind: "move", item: ore, count, from: src, to: f });
        smelt -= count;
      }
      if (!src && raw < 2) continue;
      if (!gas && !f.fire) {
        const from = nearest(gasoline, f);
        if (from) chores.push({ kind: "move", item: gasoline, count: 1, from, to: f });
      } else if (!f.fire) chores.push({ kind: "light", station: f });
    }
    // Charcoal runs alongside ore. Use only spare wood on a fire already burning,
    // and never light a second fire or spend gasoline just to cover a small shortage.
    let spare = Math.max(0, (have.get(wood) ?? 0) - WOOD_KEEP);
    for (const f of large) {
      const inv = items.inv(f);
      if (!f.fire || inv.total(ore) < 2 || burn < OUT_LEAST || spare < OUT_LEAST) continue;
      const from = nearest(wood, f);
      if (!from) continue;
      const count = Math.min(Math.ceil(burn / output(f.kind, charcoal)), spare, loose.get(from)!.get(wood)!, 900 - inv.total(wood), inv.room(wood, 0, items.table));
      if (count < OUT_LEAST) continue;
      look.steps.push({ kind: "move", item: wood, count, from, to: f });
      burn -= Math.floor(count * output(f.kind, charcoal));
      spare -= count;
    }
    const hungry = forges.filter(f => items.inv(f).total(ore) < ORE_LOAD / 2);
    const share = Math.min(ORE_LOAD, Math.floor(smelt / Math.max(1, hungry.length)));
    // The ore in a forge is counted as ingots on the way. With every fire out they never come, and what waits on them
    // waits for good: a home short of wood once stood so with the last foundation of its house to make. So one forge
    // has the wood its own ore takes, from under what is kept for building too.
    let cold = ![...forges, ...large].some(f => f.fire);
    for (const f of forges) {
      const inv = items.inv(f), o = inv.total(ore), w = inv.total(wood);
      const from = hungry.includes(f) && share - o >= ORE_LEAST ? nearest(ore, f) : undefined;
      if (from) chores.push({ kind: "move", item: ore, count: Math.min(share - o, loose.get(from)!.get(ore)!), from, to: f });
      if (o < 2 && !from && burn <= 0) continue;
      const fuel = w < WOOD_LOAD / 2 && spare >= WOOD_LOAD - w ? nearest(wood, f) : undefined;
      if (fuel) {
        const count = Math.min(WOOD_LOAD - w, loose.get(fuel)!.get(wood)!);
        chores.push({ kind: "move", item: wood, count, from: fuel, to: f });
        spare -= count;
      } else if (cold && w < WOOD_LEAST && (o >= 2 || from)) {
        const due = o + (from ? Math.min(share - o, loose.get(from)!.get(ore)!) : 0), src = nearest(wood, f);
        const count = src ? Math.min(Math.max(WOOD_LEAST, Math.ceil(due / ORE_A_WOOD)) - w, loose.get(src)!.get(wood)!) : 0;
        if (src && w + count >= WOOD_LEAST) chores.push({ kind: "move", item: wood, count, from: src, to: f });
      }
      if (fuel || w >= WOOD_LEAST || cold && (o >= 2 || from)) cold = false;
      if (!f.fire && w >= WOOD_LEAST) chores.push({ kind: "light", station: f });
    }
    // The defences: a turret with no rounds or no power is a statue. The box by the turrets feeds them of itself, so
    // he keeps the box full; and a generator burns one element for days, so he gives it one and lights it.
    for (const box of defences.get(ammoBox) ?? []) {
      const held = items.inv(box).total(advanced), worth = !held || (hand.get(advanced) ?? 0) >= Math.min(ROUNDS_LEAST, tune.AmmoBoxRounds / 2);
      const from = held < tune.AmmoBoxRounds / 2 && worth ? nearest(advanced, box) : undefined;
      if (from) chores.push({ kind: "move", item: advanced, count: Math.min(tune.AmmoBoxRounds - held, loose.get(from)!.get(advanced)!), from, to: box });
    }
    // A station that runs on fuel and went out under its queue makes nothing more and takes no other order: an
    // industrial forge once lay finished to the last second in a fabricator that was never lit again.
    for (const list of stations.values()) for (const s of list) {
      const fuel = reg.powered[s.kind] && !s.fire && s.jobs.length && !taken.has(s.pid) ? this.fuel(s.kind) : 0;
      if (!fuel) continue;
      const from = items.inv(s).total(fuel) ? undefined : nearest(fuel, s);
      if (from) chores.push({ kind: "move", item: fuel, count: Math.min(FUEL_LOAD, loose.get(from)!.get(fuel)!), from, to: s });
      else if (items.inv(s).total(fuel)) chores.push({ kind: "light", station: s });
      else look.scrap.set(fuel, FUEL_LOAD);
    }
    // A vault that burns keeps the balls in it charged. One that is out is lit again when there is something in it.
    for (const v of stations.get(vault) ?? []) {
      const inv = items.inv(v), ball = inv.room(tamed, 0, items.table) > 0 ? nearest(tamed, v) : undefined;
      if (ball) chores.push({ kind: "move", item: tamed, count: loose.get(ball)!.get(tamed)!, from: ball, to: v });
      if (!reg.lights[v.kind] || v.fire || (!ball && !inv.total(tamed))) continue;
      const from = inv.total(gasoline) ? undefined : nearest(gasoline, v);
      if (from) chores.push({ kind: "move", item: gasoline, count: Math.min(VAULT_FUEL, loose.get(from)!.get(gasoline)!), from, to: v });
      else if (inv.total(gasoline)) chores.push({ kind: "light", station: v });
    }
    for (const g of defences.get(generator) ?? []) {
      if (g.fire) continue;
      const from = items.inv(g).total(element) ? undefined : nearest(element, g);
      if (from) chores.push({ kind: "move", item: element, count: 1, from, to: g });
      else if (items.inv(g).total(element)) chores.push({ kind: "light", station: g });
    }
    for (let i = chores.length - 1; i >= 0; i--) {
      const step = chores[i]!;
      if (step.kind === "light" && !this.hauls.available(c, tick, me.pid, step.station.pid, 0)) chores.splice(i, 1);
    }
    const needed = new Set(look.steps.slice(0, look.goalSteps));
    look.steps = look.steps.filter(step => {
      if (step.kind === "light") return this.hauls.available(c, tick, me.pid, step.station.pid, 0);
      if (step.kind !== "craft") return true;
      const craft = (reg.defs[step.item] as ItemDef).craft!;
      return craft.needs.every(n => {
        const item = id(n.item);
        if (holds(reg, items.inv(step.station), item) >= n.count * step.runs) return true;
        return !!nearest(item, step.station);
      });
    });
    look.goalSteps = look.steps.filter(s => needed.has(s)).length;
    look.steps.unshift(...chores);
    look.chores = chores.length;

    // Last, what the stations hold and have no use for goes to the nearest box with room.
    for (const [holder, held] of loose) {
      if (holder === me || stores.isBox(holder.kind)) continue;
      const base = reg.stationGrid[holder.kind] ? bulk : reg.stationBase[holder.kind];
      const idle = base === forge || base === bulk ? !holder.fire : !holder.jobs.length;
      for (const [item, n] of held) {
        if (n < (base === bulk ? 200 : OUT_LEAST) && !idle) continue;
        let to: EntityRecord | undefined, least = Infinity;
        for (const box of boxes) {
          const d = Math.hypot(box.x - holder.x, box.z - holder.z);
          if (d < least && items.inv(box).room(item, 0, items.table) > 0 && this.hauls.available(c, tick, holder.pid, box.pid, item)) (to = box), (least = d);
        }
        if (to) {
          const pickup: Step = { kind: "move", item, count: n, from: holder, to };
          // A finished foundation in a smithy is still a project step. Collect it before any tidying.
          // The completed forge leaves the recipe queue before it reaches his hands.
          if (item === look.house?.item || item === upgrade && look.workshop === "saving" ||
              goals.some(g => g.parts.some(p => p.item === item))) {
            look.steps.splice(look.chores + look.goalSteps++, 0, pickup);
          } else look.steps.push(pickup);
        }
      }
    }
    // No special trip when there is already station work. The next round can clear more if needed.
    if (industrial && !look.chores && !look.goalSteps && !look.build && priority.get("warehouse") !== "paused") {
      const move = stores.overflow(c, boxes, loose, (from, to, item) => this.hauls.available(c, tick, from, to, item));
      if (move) {
        if (st?.active) {
          look.steps = [{ kind: "move", ...move }];
          look.organize = true;
          look.goalSteps = 1;
          look.production = { key: "warehouse", item: reg.ids[move.item]!, amount: move.count };
        } else if (!look.steps.length) look.steps.push({ kind: "move", ...move });
      }
    }
    return look;
  }

  /**
   * His word for a home whose stations need nothing from him now: that they work, and the first thing the list waits for:
   * what the wrecks give, then what no step of his leads to, then what only prey gives, which he no longer walks the
   * land to look for. His chip holds forty letters, so the want itself is left out.
   */
  words(look: Look, hint = false): string {
    if (hint && look.projectChitin) return look.projectChitin + " chitin · " + resourceSource["core:chitin"];
    const [want, lack] = look.stuck.entries().next().value ?? [0, 0], scrap = look.scrap.keys().next().value;
    const need = scrap ?? ((lack !== want ? lack : 0) || look.wild.keys().next().value);
    const where = need && hint && resourceSource[this.ctx.world.reg.ids[need]!];
    if (where) return this.ctx.progression.made(need) + " · " + where;
    return "Stations at work" + (need ? " · need " + this.ctx.progression.made(need) : "");
  }

  /** What is left to do for an order of his: stations still to stand, things still to salvage, or steps of a round. */
  left(c: Client, task: ProductionTask): number {
    const { reg } = this.ctx.world, look = this.plan(c, task.anchor!), kind = reg.stationBase[reg.places[task.item]?.[0] ?? 0] ?? 0;
    if (kind) return Math.max(0, task.amount - (look.stations.get(kind)?.length ?? 0));
    if (reg.ids[task.item] === "core:clam" || reg.ids[task.item] === "core:keratin" || reg.ids[task.item] === TAME_ITEM) return Math.max(0, task.amount - (task.made ?? 0));
    if (!SCRAP.has(reg.ids[task.item]!) && reg.ids[task.item] !== "core:silica_pearls") return Math.max(0, Math.min(look.steps.length, task.amount - (task.made ?? 0)));
    let short = 0;
    for (const n of look.scrap.values()) short += n;
    return short;
  }

  /**
   * The jobs that gather what a home wants, in order: the basics it is low on, what the list is short of, then ore, up
   * to what his tuning says a home keeps (OreKeep). With all of it there he stays by his stations.
   */
  fetch(c: Client, anchor: Spot, field = false): string[] {
    const { items, stores, tune, world: { reg } } = this.ctx, boxes = stores.forHome(c, stores.list(c, anchor));
    const held = (name: string) => boxes.reduce((n, b) => n + items.inv(b).total(reg.index.get("core:" + name) ?? 0), 0);
    const low = boxes.length ? BASICS.filter(([name, enough]) => held(name) < enough).map(([name]) => name) : BASICS.map(([name]) => name);
    const look = this.plan(c, anchor);
    // A relay can carry finished goods and rare resources that have no gathering job.
    const special = field ? [...look.wild.keys(), ...look.scrap.keys(), ...look.next?.lacks.keys() ?? []].map(i => reg.ids[i]!) : [];
    return [...new Set([...low, ...special, ...look.fetch, ...(!look.surplus && held("ore") < tune.OreKeep ? ["metal"] : [])])];
  }

  /**
   * The plain goods he fetches before he goes on: the basics the home has run low on, since its paste, its walls and
   * its fires all take them, and what a tool gathers of what the next goal is short of.
   */
  pressing(c: Client, anchor: Spot): string[] {
    const { items, stores, world: { reg } } = this.ctx, boxes = stores.forHome(c, stores.list(c, anchor));
    const low = BASICS.filter(([name, enough]) => boxes.reduce((n, b) => n + items.inv(b).total(reg.index.get("core:" + name) ?? 0), 0) < enough).map(([name]) => name);
    const raw = [...this.plan(c, anchor).next?.lacks.keys() ?? []].flatMap(item => RAW.get(reg.ids[item]!) ?? []);
    return boxes.length ? [...new Set([...low, ...raw])] : [];
  }

  /**
   * Whether his stations see to the next piece of a bill of the house and there is none of it at home yet: then he has
   * set down what there was, and does other work until they have made more.
   */
  making(c: Client, anchor: Spot, bill: readonly { item: number }[]): boolean {
    const { items, stores, records } = this.ctx, me = records.byPid.get(c.pid), first = bill[0]?.item;
    return !!me && !!first && !!this.plan(c, anchor).house?.made && !!this.ctx.world.reg.craftAt[first]
      && !stores.list(c, anchor).some(b => items.inv(b).total(first)) && !items.inv(me).total(first);
  }

  private salvage(c: Client, me: EntityRecord, task: ProductionTask): ProductionStep {
    const wanted = this.plan(c, task.anchor!, true).scrap;
    const pearls = this.ctx.world.reg.ids[task.item] === "core:silica_pearls";
    // A pearl trip must reach the fittings of a heavy vehicle. Nearer compacts give other
    // supplies but filling the pack on those can prevent ever reaching the first bus.
    return this.scrap.step(c, me, task, new Set(pearls ? (wanted.has(task.item) ? [task.item] : []) : wanted.keys()));
  }

  /** The next step of an order of his: of a station to build when its item is a station's piece, of a trip to the wrecks when it is a thing they give, else of a round. */
  step(c: Client, me: EntityRecord, task: ProductionTask): ProductionStep {
    const { reg } = this.ctx.world;
    // What his pack holds counts as the home's, so the things still wanted shrink as he takes wrecks apart.
    const step = reg.places[task.item]?.length ? this.build(c, me, task)
      : reg.ids[task.item] === "core:clam" ? this.shop.clams.step(c, me, task)
      : reg.ids[task.item] === "core:keratin" ? this.shop.trap.step(c, me, task)
      : reg.ids[task.item] === TAME_ITEM ? this.shop.collector.step(c, me, task)
      : SCRAP.has(reg.ids[task.item]!) || reg.ids[task.item] === "core:silica_pearls" ? this.salvage(c, me, task)
      : this.ctx.stores.remotely(c) ? this.round(c, me, task) : this.byHand(c, me, task);
    // What it did is not in the last look.
    this.looks.delete(c);
    return step;
  }

  /** A round where he has to stand at each box and station (round.ts). A walk that failed has another way to try first (reroute). */
  private byHand(c: Client, me: EntityRecord, task: ProductionTask): ProductionStep {
    let visit = this.visits.get(task);
    if (!visit) this.visits.set(task, visit = { met: new Set(), skip: new Set() });
    if (visit.detour) {
      const step = visit.detour;
      delete visit.detour;
      return step;
    }
    // Nothing for the stations, and a crowded box to clear into another: one load, one way.
    visit.sorting ??= this.plan(c, task.anchor!, true).steps.every(s => s.kind === "move" && this.ctx.stores.isBox(s.from.kind) && this.ctx.stores.isBox(s.to.kind));
    if (visit.sorting) return this.round(c, me, task);
    const over = (look: Look): ProductionStep => ({ kind: "done", words: this.words(look) });
    task.cursor = (task.cursor ?? 0) + 1;
    if (task.cursor > TURNS) return over(this.plan(c, task.anchor!, true));
    return this.rounds.step(c, me, task, () => this.plan(c, task.anchor!, true), over);
  }

  private build(c: Client, me: EntityRecord, task: ProductionTask): ProductionStep {
    const { reg } = this.ctx.world, site = me.part(EE)?.site, kind = reg.stationBase[reg.places[task.item]![0]!] ?? 0;
    const name = this.ctx.progression.made(task.item);
    if (!site || !kind) return { kind: "blocked", words: `I need a home for ${name}` };
    if ((this.stations(c, me, task.anchor!).get(kind)?.length ?? 0) >= task.amount) return { kind: "done", words: `${name} is ready` };
    const step = this.shop.homestead.raise(c, site, kind);
    if (!step) return { kind: "blocked", words: `I need clear ground at home for ${name}` };
    if (step.kind === "need") return this.shop.piece(c, me, task, step.item);
    return step.kind === "box" ? { kind: "done", words: step.words } : step;
  }

  /**
   * Moves a stack toward `count` of an item from one holder to another: straight across where both are in his reach,
   * from a place between them where there is one, and else through his pack. Null where it would not go.
   */
  private move(c: Client, me: EntityRecord, task: ProductionTask, visit: Visit, item: number, count: number, from: EntityRecord, to: EntityRecord, words: string): ProductionStep | null {
    const inv = this.ctx.items.inv(to), before = inv.total(item);
    const step = this.shift(c, me, task, visit, item, count, from, to, words);
    if (inv.total(item) > before) task.made = (task.made ?? 0) + 1;
    return this.hauls.track(task, this.ctx.world.tick, from.pid, to.pid, item, count, step);
  }

  private shift(c: Client, me: EntityRecord, task: ProductionTask, visit: Visit, item: number, count: number, from: EntityRecord, to: EntityRecord, words: string): ProductionStep | null {
    const { items, stores, world: { reg } } = this.ctx, bag = items.inv(me);
    const firm = (step: ProductionStep) => step.kind === "blocked" ? null : step.kind === "done" ? wait(words) : step;
    if (from === me) return firm(this.put(c, me, task, to, item, Math.min(count, bag.total(item))));
    if (stores.serves(c, from) && stores.serves(c, to)) {
      // A few stacks at a time, as he empties a pack into a box.
      const inv = items.inv(from);
      let moved = 0;
      for (let s = 0, stacks = 0; s < inv.bag && moved < count && stacks < MOVES_A_TICK; s++) {
        if (inv.item[s] !== item || inv.flags[s]! & FLAG_BLUEPRINT) continue;
        const n = Math.min(count - moved, inv.count[s]!);
        if (stores.pass(c, from, s, item, n, to) !== RESULT_OK) break;
        moved += n;
        stacks++;
      }
      return moved ? wait(words) : null;
    }
    const pair = from.pid + ":" + to.pid, reach = stores.reach(c), d = Math.hypot(from.x - to.x, from.z - to.z);
    if (!visit.met.has(pair) && stores.remotely(c) && reach - d / 2 > 2) {
      visit.met.add(pair);
      const near = reach - d >= 2, at = near ? { x: to.x, z: to.z } : { x: (from.x + to.x) / 2, z: (from.z + to.z) / 2 };
      return { kind: "go", ...at, y: to.y - reg.halfY[to.kind]!, reach: near ? reach - d : reach - d / 2 - .5, pad: false, words };
    }
    const kg = items.table.weight[item]!, free = (me.carryWeight?.[1] ?? Infinity) * .8 - bag.weight(items.table);
    const fit = Math.min(count, bag.room(item, 0, items.table), kg ? Math.floor(free / kg) : count);
    if (fit < 1) return null;
    const before = bag.total(item), step = this.shop.transfer(c, me, task, from, item, fit, true), got = bag.total(item) - before;
    if (got > 0) visit.carry = { item, from: from.pid, to: to.pid, count: got };
    return firm(step);
  }

  /** Puts what he carries of an item into a box or a station. */
  private put(c: Client, me: EntityRecord, task: ProductionTask, to: EntityRecord, item: number, n: number): ProductionStep {
    return this.ctx.stores.isBox(to.kind) ? this.shop.store(c, task, to.pid, item, n) : this.shop.transfer(c, me, task, to, item, n, false);
  }

  /** One step of a round: a load on its way first, then the craft whose goods are going in, then what the look says. */
  private round(c: Client, me: EntityRecord, task: ProductionTask): ProductionStep {
    const { items, records, progression, stores, world: { reg } } = this.ctx, bag = items.inv(me);
    let visit = this.visits.get(task);
    if (!visit) this.visits.set(task, visit = { met: new Set(), skip: new Set() });
    if (visit.detour) {
      const step = visit.detour;
      delete visit.detour;
      return step;
    }
    const look = this.plan(c, task.anchor!, true), over: ProductionStep = { kind: "done", words: this.words(look) };
    task.cursor = (task.cursor ?? 0) + 1;
    if (task.cursor > STEPS) return over;
    // The order counts the steps the look named when it began. Each one done is his progress, short of the last.
    task.made = Math.max(task.made ?? 0, Math.min(task.amount - 1, task.amount - look.steps.length));
    const refuse = (pid: number): ProductionStep => {
      visit.skip.add(pid);
      return wait("Going on to the next station");
    };
    if (visit.carry) {
      const { item, from, to, count } = visit.carry, target = records.byPid.get(to), held = bag.total(item);
      delete visit.carry;
      if (target && held > 0 && count > 0) {
        const step = this.put(c, me, task, target, item, Math.min(held, count)), rest = count - (held - bag.total(item));
        this.hauls.track(task, this.ctx.world.tick, from, to, item, count, step);
        if (step.kind === "blocked") return refuse(to);
        if (rest < count) task.made = (task.made ?? 0) + 1;
        if (rest > 0) visit.carry = { item, from, to, count: rest };
        return step.kind === "done" ? wait("Loading " + progression.made(item)) : step;
      }
    }
    if (visit.craft) {
      const { pid, item, runs } = visit.craft, station = records.byPid.get(pid), name = progression.made(item);
      const craft = (reg.defs[item] as ItemDef).craft!;
      if (!station || station.jobs.length || !this.shop.owns(c, me, station)) delete visit.craft;
      else {
        const inv = items.inv(station);
        for (const n of craft.needs) {
          // The station makes it from the ingredient and what stands for it together, so he loads either.
          const named = reg.index.get(n.item)!, lack = runs * n.count - holds(reg, inv, named);
          if (lack <= 0) continue;
          let from: EntityRecord | undefined, least = Infinity, k = named;
          for (const [holder, held] of look.loose) {
            if (holder === station) continue;
            for (const kin of group(reg, named)) {
              const available = held.get(kin) ?? 0;
              if (!available || !this.hauls.available(c, this.ctx.world.tick, holder.pid, pid, kin)) continue;
              // A full load is worth a longer walk. Avoid visiting every fire for its first unit of output.
              const d = holder === me ? 0 : (1 + Math.hypot(holder.x - station.x, holder.z - station.z)) / Math.min(lack, available);
              if (d < least) (from = holder), (least = d), (k = kin);
            }
          }
          const step = from && this.move(c, me, task, visit, k, Math.min(lack, look.loose.get(from)!.get(k)!), from, station, `Loading ${progression.made(k)} for ${name}`);
          if (step) return step;
          delete visit.craft;
          return refuse(pid);
        }
        delete visit.craft;
        const st = me.part(EE);
        if (!progression.knowsRecipe(me, item) && this.shop.learning.learn(me, item, st?.engram, "menu")) return refuse(pid);
        if (progression.craftAt(me, station, item, runs) !== RESULT_OK) return refuse(pid);
        task.made = (task.made ?? 0) + 1;
        return wait(`Making ${runs * (craft.count ?? 1)} ${name}`);
      }
    }
    const key = (s: Step) => s.kind === "move" ? (stores.isBox(s.to.kind) ? s.from : s.to).pid : s.station.pid;
    const next = look.steps.find(s => !visit.skip.has(key(s)));
    if (!next) return over;
    if (next.kind === "craft") {
      visit.craft = { pid: next.station.pid, item: next.item, runs: next.runs };
      return wait("Loading " + progression.made(next.item));
    }
    if (next.kind === "light") {
      const step = this.shop.open(c, me, task, next.station);
      if (step) {
        this.hauls.track(task, this.ctx.world.tick, me.pid, next.station.pid, 0, 0, step);
        return step.kind === "blocked" ? refuse(next.station.pid) : step;
      }
      const what = progression.made(reg.pieceItem[reg.stationBase[next.station.kind]!]!);
      if (this.shop.light(c, next.station) !== RESULT_OK) return refuse(next.station.pid);
      task.made = (task.made ?? 0) + 1;
      return wait(`Lighting the ${what}`);
    }
    const out = stores.isBox(next.to.kind), name = progression.made(next.item);
    return this.move(c, me, task, visit, next.item, next.count, next.from, next.to, out ? `Storing ${name}` : `Loading ${name}`) ?? refuse(key(next));
  }
}
