// Fill a batch together, then trade a spent skin for a full spare at home.
import { needStatus } from "../../shared/autopilot/index.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { EE_DEFAULTS } from "../../shared/net/ee.ts";
import { RESULT_OK, SESSION_ALIVE } from "../../shared/net/protocol.ts";
import { MODE_SWIM } from "../../shared/sim/character.ts";
import { FLAG_BLUEPRINT, HOTBAR_SLOTS } from "../../shared/sim/items.ts";
import { V_WATER } from "../../shared/sim/vitals.ts";
import type { Client } from "../game.ts";
import type { EntityRecord } from "../records.ts";
import type { ServerWorld } from "../world.ts";
import { EE, type EeState } from "./ee.ts";
import type { Jobs } from "./jobs.ts";
import type { Learning } from "./learning.ts";
import type { Outing } from "./outings.ts";
import type { ProductionStep } from "./production.ts";
import type { AfterDeath } from "./recovery.ts";
import { shore, type Source } from "./senses.ts";
import { STORAGE_NEAR } from "./storage.ts";

export interface ProvisionsContext extends AfterDeath {
  jobs: Jobs;
  use(c: Client, slot: number, item: number): number;
}

interface Vessel {
  owner: EntityRecord;
  slot: number;
  item: number;
  full: boolean;
  empty: boolean;
  hot: boolean;
}

const BATCH = 3;
const RETRY = 60 * TICK_RATE;
const blocked = (words: string): ProductionStep => ({ kind: "blocked", words });
const wait = (words: string): ProductionStep => ({ kind: "wait", words });

function vessels(world: ServerWorld, owner: EntityRecord): Vessel[] {
  const inv = owner.inv, rows: Vessel[] = [];
  if (!inv) return rows;
  const slots = inv.bag + (inv.hotbar >= 0 ? HOTBAR_SLOTS : 0);
  for (let i = 0; i < slots; i++) {
    const slot = i < inv.bag ? i : inv.hotbar + i - inv.bag;
    const item = inv.item[slot]!;
    if (!item || inv.flags[slot]! & FLAG_BLUEPRINT) continue;
    const def = world.reg.defs[item];
    if (def?.type !== "item" || !def.use?.holds) continue;
    rows.push({ owner, slot, item, full: inv.dur[slot]! >= def.use.holds.water, empty: !inv.dur[slot], hot: i >= inv.bag });
  }
  return rows.sort((a, b) => Number(b.hot) - Number(a.hot) || world.reg.weight[a.item]! - world.reg.weight[b.item]!);
}

function collect(own: Vessel[], stored: Vessel[]): Vessel | undefined {
  if (!own.length) return stored.find(v => v.full) ?? stored[0];
  if (own.length + stored.filter(v => v.full).length < BATCH && own.some(v => !v.full)) return stored.find(v => !v.full);
}

type Recipe = "core:waterskin" | "core:water_jar";

export function vesselOrder(world: ServerWorld, me: EntityRecord, boxes: EntityRecord[], learning: Learning): Recipe | undefined {
  return vesselBatch(world, me, boxes, learning)?.item;
}

/** Ordinary production handles the order. Do not start a hunt or a training run just for a spare. */
export function vesselBatch(world: ServerWorld, me: EntityRecord, boxes: EntityRecord[], learning: Learning):
    { item: Recipe; amount: number } | undefined {
  const { reg, hf } = world, stock = [me, ...boxes];
  if (hf.seaLevel === -Infinity && !hf.water) return;
  const free = boxes.reduce((n, b) => n + (b.inv ? b.inv.bag - b.inv.used() : 1), 0);
  if (!free) return;
  const held = vessels(world, me), all = held.concat(boxes.flatMap(b => vessels(world, b))), count = all.length;
  const skin = reg.index.get("core:waterskin");
  const target = all.some(v => v.item !== skin) || count >= 2 && all.some(v => v.full) ? 2 : BATCH;
  const room = Math.min(target - count, free + 1 - held.length);
  if (room <= 0) return;
  const st = me.part(EE), policy = st?.engram ?? "auto";
  const available = (name: Recipe): number => {
    const item = reg.index.get(name) ?? 0, def = reg.defs[item];
    if (def?.type !== "item" || !def.craft) return 0;
    let amount = room;
    for (const n of def.craft.needs) {
      const id = reg.index.get(n.item)!;
      const have = stock.reduce((sum, rec) => sum + (rec.inv?.total(id) ?? 0), 0);
      const enough = Math.floor(have / n.count);
      amount = Math.min(amount, enough);
      // Leave a recipe's worth of materials for the first house before adding a second spare.
      if (st?.site?.progressive && !st.site.finished && enough + count === BATCH) amount = Math.min(amount, enough - 1);
    }
    if (amount < 1) return 0;
    const quote = learning.quote(me, [item], policy);
    return !quote.why && (!quote.ask || policy === "auto") ? amount : 0;
  };
  if (count === 1 && available("core:water_jar")) return { item: "core:water_jar", amount: 1 };
  const amount = available("core:waterskin");
  if (amount) return { item: "core:waterskin", amount };
  if (!count && available("core:water_jar")) return { item: "core:water_jar", amount: 1 };
}

function enabled(st: EeState): boolean {
  const p = st.policy ?? EE_DEFAULTS;
  return !!st.active && p.water === "auto" && p.inventory && p.stores && p.stock;
}

export class Provisions {
  private readonly ctx: ProvisionsContext;
  private readonly retry = new WeakMap<EeState, number>();
  private readonly deferred = new WeakMap<EeState, number>();

  constructor(ctx: ProvisionsContext) {
    this.ctx = ctx;
  }

  next(c: Client, st: EeState): Outing | undefined {
    const { world, records, jobs, items, ee, containers, use } = this.ctx;
    const { ents, tick, hf } = world, { stores } = jobs;
    const me = records.byPid.get(c.pid);
    const home = st.home || st.anchored ? { x: st.homeX, z: st.homeZ } : st.site;
    if (!me || !home || !enabled(st) || c.ent < 0 || c.open || c.drive >= 0 || tick < (this.retry.get(st) ?? 0)) return;
    const here = () => ({ x: ents.x[c.ent]!, z: ents.z[c.ent]! });
    const distance = () => Math.hypot(here().x - home.x, here().z - home.z);
    if (distance() > STORAGE_NEAR) return;
    const boxes = stores.list(c, home).filter(box => Math.hypot(box.x - home.x, box.z - home.z) <= STORAGE_NEAR);
    if (!boxes.length) return;
    const held = vessels(world, me), stored = boxes.flatMap(box => vessels(world, box));
    const reserve = stored.filter(v => v.full).length;
    const swap = held.length === 1 && held[0]!.empty && !held[0]!.hot && reserve > 0;
    const take = collect(held, stored);
    const fill = !swap && (held.some(v => !v.full) || take && !take.full);
    if (!swap && !fill && !take && (reserve >= BATCH - 1 || !held.slice(1).some(v => !v.hot))) return;
    // Give the planner one chance per batch size to finish a short order before walking out.
    const count = held.length + stored.length, vitals = me.vitals;
    if (fill && !reserve && count < BATCH && this.deferred.get(st) !== count && (st.policy ?? EE_DEFAULTS).tools &&
        vitals && !needStatus(vitals.at(V_WATER, tick) / vitals.max[V_WATER]!, "auto") &&
        vesselBatch(world, me, boxes, ee.work!.production.learning)) {
      this.deferred.set(st, count);
      return;
    }
    this.deferred.delete(st);
    const tried: Source[] = [];
    const safe = (x: number, z: number) => ee.safeTrip(c, x, z, false);
    const wet = () => ents.mode[c.ent] !== MODE_SWIM && ents.y[c.ent]! < hf.waterTop(here().x, ents.y[c.ent]!, here().z);
    const find = () => shore(world, c.ent, here(), tried, (x, z) => !safe(x, z), undefined, 160);
    let source = fill && !wet() ? find() : null;
    if (fill && !wet() && !source) {
      this.retry.set(st, tick + RETRY);
      return;
    }
    const until = tick + 180 * TICK_RATE;
    const valid = () => enabled(st) && world.tick < until && c.ent >= 0 && c.state === SESSION_ALIVE && !c.closed &&
      !!c.led && records.byPid.get(c.pid) === me && !me.dead && !me.out;
    const owner = {};
    let collecting = true, fetching = false;
    const transfer = (v: Vessel, box: EntityRecord, take: boolean): ProductionStep => {
      if (!safe(box.x, box.z)) return blocked("Home storage is unsafe");
      const action = stores.open(c, owner, box);
      if (action) return action;
      const code = stores.move(c, box, v.slot, v.item, 1, take);
      if (c.open === box.pid) containers.close(c);
      if (code !== RESULT_OK) return blocked("I could not move the water container");
      return wait(take ? "Collecting a water container" : "Storing drinking water");
    };
    const step = (): ProductionStep => {
      if (!valid() || c.open || c.drive >= 0) return blocked("Water run interrupted");
      const bag = items.inv(me), own = vessels(world, me);
      const live = boxes.filter(box => stores.box(c, box.pid) === box);
      if (!live.length) return blocked("I lost access to home storage");
      const stock = live.flatMap(box => vessels(world, box));
      const ready = stock.filter(v => v.full).length;
      if (swap) {
        const spent = own.find(v => v.empty && !v.hot);
        if (spent && own.some(v => v.full)) {
          const box = live.find(b => items.inv(b).room(spent.item, 0, items.table));
          if (!box) return blocked("No room to store the empty water container");
          return transfer(spent, box, false);
        }
        if (!spent) return { kind: "done", words: "Collected a drink from home" };
        if (!ready) return blocked("No filled spare left at home");
      }
      if (collecting) {
        const next = swap ? stock.find(v => v.full) : collect(own, stock);
        if (next) {
          const fits = bag.room(next.item, 0, items.table) &&
            bag.weight(items.table) + items.table.weight[next.item]! <= .9 * (me.carryWeight?.[1] ?? Infinity);
          if (fits) return transfer(next, next.owner, true);
          if (!own.length || swap) return blocked("No room for a water container");
        }
        collecting = false;
      }
      if (!own.length) return blocked("No room for a water container");
      const empty = own.find(v => !v.full);
      if (empty) {
        // Use outside the shallows drinks from a partial jar instead of filling it.
        if (wet()) {
          if (use(c, empty.slot, empty.item) !== RESULT_OK) return blocked("I could not fill this water container");
          return wait("Filling drinking water");
        }
        if (tried.length >= 3) return blocked("No shallow water in reach");
        const spot = source ?? find();
        source = null;
        if (!spot || !safe(spot.x, spot.z)) return blocked("No safe shallows nearby");
        tried.push(spot);
        const at = here(), dx = spot.x - at.x, dz = spot.z - at.z, d = Math.max(1, Math.hypot(dx, dz));
        fetching = true;
        return { kind: "go", x: spot.x + dx / d, y: NaN, z: spot.z + dz / d, reach: 1, words: "Walking to shallow water" };
      }
      const spare = ready < BATCH - 1 && own.slice(1).find(v => !v.hot);
      if (spare) {
        const box = live.find(b => items.inv(b).room(spare.item, 0, items.table));
        if (!box) return blocked("Home storage has no room for drinking water");
        return transfer(spare, box, false);
      }
      if (distance() > 5) return { kind: "go", x: home.x, y: NaN, z: home.z, reach: 3, words: "Taking drinking water home" };
      return { kind: "done", words: ready ? "Drinking water stocked at home" : "Water container filled" };
    };
    return {
      label: "Stocking drinking water", walk: true, check: valid,
      arrived: () => { fetching = false; },
      failed: () => {
        if (fetching && valid() && tried.length < 3) return true;
        this.retry.set(st, world.tick + RETRY);
        return false;
      },
      step: () => {
        const action = step();
        if (action.kind === "blocked") this.retry.set(st, world.tick + RETRY);
        return action;
      },
    };
  }
}
