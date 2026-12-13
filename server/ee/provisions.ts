// Keep a drink with the survivor and a filled spare at home.
import { TICK_RATE } from "../../shared/coords.ts";
import { EE_DEFAULTS } from "../../shared/net/ee.ts";
import { RESULT_OK, SESSION_ALIVE } from "../../shared/net/protocol.ts";
import { MODE_SWIM } from "../../shared/sim/character.ts";
import { FLAG_BLUEPRINT, HOTBAR_SLOTS } from "../../shared/sim/items.ts";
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
  hot: boolean;
}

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
    rows.push({ owner, slot, item, full: inv.dur[slot]! >= def.use.holds.water, hot: i >= inv.bag });
  }
  return rows.sort((a, b) => Number(b.hot) - Number(a.hot) || world.reg.weight[a.item]! - world.reg.weight[b.item]!);
}

function collect(own: Vessel[], stored: Vessel[]): Vessel | undefined {
  if (!own.length) return stored.find(v => v.full) ?? stored[0];
  if (own.length === 1 && !stored.some(v => v.full)) return stored[0];
}

type Recipe = "core:waterskin" | "core:water_jar";

/** Ordinary production handles the order. Do not start a hunt or a training run just for a spare. */
export function vesselOrder(world: ServerWorld, me: EntityRecord, boxes: EntityRecord[], learning: Learning): Recipe | undefined {
  const { reg, hf } = world, stock = [me, ...boxes];
  if (hf.seaLevel === -Infinity && !hf.water) return;
  if (!boxes.some(b => !b.inv || b.inv.used() < b.inv.bag)) return;
  let count = 0;
  for (const rec of stock) {
    count += vessels(world, rec).length;
    if (count >= 2) return;
  }
  const can = (name: Recipe): boolean => {
    const item = reg.index.get(name) ?? 0, def = reg.defs[item];
    if (def?.type !== "item" || !def.craft || !def.craft.needs.every(n => {
      const id = reg.index.get(n.item)!;
      return stock.reduce((sum, rec) => sum + (rec.inv?.total(id) ?? 0), 0) >= n.count;
    })) return false;
    const policy = me.part(EE)?.engram ?? "auto";
    const quote = learning.quote(me, [item], policy);
    return !quote.why && (!quote.ask || policy === "auto");
  };
  if (!count && can("core:waterskin")) return "core:waterskin";
  if (can("core:water_jar")) return "core:water_jar";
  if (count && can("core:waterskin")) return "core:waterskin";
}

function enabled(st: EeState): boolean {
  const p = st.policy ?? EE_DEFAULTS;
  return !!st.active && p.water === "auto" && p.inventory && p.stores && p.stock;
}

export class Provisions {
  private readonly ctx: ProvisionsContext;
  private readonly retry = new WeakMap<EeState, number>();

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
    const reserve = stored.some(v => v.full);
    const take = collect(held, stored);
    const fill = held.some(v => !v.full) || take && !take.full;
    if (!fill && !take && (reserve || !held.slice(1).some(v => !v.hot))) return;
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
      const ready = stock.some(v => v.full);
      if (collecting) {
        const next = collect(own, stock);
        if (next) {
          if (!bag.room(next.item, 0, items.table) ||
              bag.weight(items.table) + items.table.weight[next.item]! > .9 * (me.carryWeight?.[1] ?? Infinity)) {
            return blocked("No room for a water container");
          }
          return transfer(next, next.owner, true);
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
      const spare = !ready && own.slice(1).find(v => !v.hot);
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
