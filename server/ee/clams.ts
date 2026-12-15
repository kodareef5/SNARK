// Short surface swims only. The ordinary use ray reaches a clam on a shallow shelf. Deeper beds require a player.
import { CHUNK_SIZE, TICK_RATE } from "../../shared/coords.ts";
import { MICRO } from "../../shared/sim/lazy.ts";
import { V_HEALTH, V_OXYGEN } from "../../shared/sim/vitals.ts";
import type { Client } from "../game.ts";
import type { EntityRecord } from "../records.ts";
import { ENEMY_FOUNDATION, ENEMY_PILLAR } from "../build.ts";
import { fits, kilograms } from "./loads.ts";
import { swims } from "./deposits.ts";
import type { Production, ProductionContext, ProductionStep, ProductionTask } from "./production.ts";

type Spot = { x: number; z: number };
interface Bed extends Spot {
  y: number;
  key: number;
  bank: Spot;
}
interface Trip {
  bed: Bed;
  before: Map<number, number>;
  phase: "bank" | "pick" | "back" | "home" | "store";
  walks: number;
  looks: number;
}

const SHELF = 3.35, SWIM = 45, CACHE = 20 * TICK_RATE;
const go = (spot: Spot, words: string, water = false): ProductionStep =>
  ({ kind: "go", x: spot.x, z: spot.z, y: NaN, reach: water ? 1 : 2, words, ...(water && { fly: false, pad: false }) });

export class Clams {
  private readonly trips = new WeakMap<ProductionTask, Trip>();
  private readonly seen = new WeakMap<Client, { home: Spot; tick: number; bed?: Bed }>();
  private readonly missed = new WeakMap<Client, Map<number, number>>();
  private readonly ctx: ProductionContext;
  private readonly shop: Production;
  constructor(ctx: ProductionContext, shop: Production) {
    this.ctx = ctx;
    this.shop = shop;
  }

  private ready(c: Client, me: EntityRecord, item: number, home: Spot): boolean {
    const { items, harvest, world: { tick } } = this.ctx, v = me.vitals;
    if (!harvest || c.ent < 0 || me.out || !v || v.at(V_HEALTH, tick) < .6 * v.max[V_HEALTH]!) return false;
    // Leave at least half a minute of air even if movement under the surface consumes three points per second.
    if (v.max[V_OXYGEN]! && v.at(V_OXYGEN, tick) < Math.max(.75 * v.max[V_OXYGEN]!, 90 * MICRO)) return false;
    const clam = this.ctx.world.reg.defs[this.ctx.world.reg.index.get("core:clam") ?? 0];
    if (clam?.type !== "node") return false;
    const amount = harvest.rules?.num("HarvestAmountMultiplier") ?? 1;
    const each = harvest.lists?.multipliers("HarvestResourceItemAmountClassMultipliers");
    const goods = new Map<number, number>();
    for (const y of clam.yields) {
      const id = this.ctx.world.reg.index.get(y.item)!;
      const n = Math.round(y.max * amount * (each?.get(id) ?? 1));
      if (n > 0) goods.set(id, n);
    }
    const [load, cap] = me.carryWeight ?? [0, Infinity], { stores } = this.ctx;
    if (!goods.has(item) || load + kilograms(items.table, goods) > cap * .8 || !fits(items.inv(me), items.table, goods)) return false;
    return stores.forHome(c, stores.list(c, home)).some(box => fits(items.inv(box), items.table, goods));
  }

  private stands(key: number): boolean {
    const { harvest, world: { reg } } = this.ctx, chunk = key >> 8, slot = key & 255;
    if (!harvest) return false;
    return harvest.field.store.chunks[chunk]
      ? harvest.field.standing(chunk, slot) === reg.index.get("core:clam")
      : harvest.regrowsAt(chunk, slot) === 0;
  }

  // Choose the first dry bank on the home side. Reject channels that deepen, or require a second swim to get home.
  private bank(c: Client, home: Spot, at: Spot): Spot | undefined {
    const { world: { hf }, ee } = this.ctx;
    const d = Math.hypot(home.x - at.x, home.z - at.z);
    for (let i = 1; i <= Math.min(SWIM, d); i++) {
      const x = at.x + (home.x - at.x) * i / d, z = at.z + (home.z - at.z) * i / d;
      const y = hf.heightAt(x, z), deep = hf.waterTop(x, y, z) - y;
      if (deep > SHELF || !ee.safeTrip(c, x, z, false)) return;
      if (deep <= 0) return swims(this.ctx.world, home, { x, z }) ? undefined : { x, z };
    }
  }

  private find(c: Client, me: EntityRecord, home: Spot): Bed | undefined {
    const { world, harvest, tune, ee } = this.ctx, { dims, hf, tick, reg } = world;
    if (!harvest) return;
    const last = this.seen.get(c);
    if (last && last.home.x === home.x && last.home.z === home.z && tick - last.tick < CACHE) {
      return last.bed && this.stands(last.bed.key) ? last.bed : undefined;
    }
    const source = harvest.field.source, clam = reg.index.get("core:clam"), skip = this.missed.get(c);
    const r = Math.min(tune.PatchMetres, 600), p = { kind: 0, form: 0, x: 0, y: 0, z: 0, yaw: 0 };
    let best: Bed | undefined, least = r;
    const lo = (v: number) => Math.max(0, Math.floor((v - r) / CHUNK_SIZE));
    const hi = (v: number, n: number) => Math.min(n - 1, Math.floor((v + r) / CHUNK_SIZE));
    for (let z = lo(home.z); z <= hi(home.z, dims.chunksZ); z++) for (let x = lo(home.x); x <= hi(home.x, dims.chunksX); x++) {
      const chunk = z * dims.chunksX + x;
      for (let i = 0; i < source.perChunk; i++) {
        source.at(chunk, i, p);
        if (p.kind !== clam) continue;
        const key = chunk * 256 + i, d = Math.hypot(home.x - p.x, home.z - p.z);
        if (d > least || (skip?.get(key) ?? 0) > tick || !this.stands(key)) continue;
        const depth = hf.waterTop(p.x, p.y, p.z) - p.y;
        if (depth <= 0 || depth > SHELF || !ee.safeTrip(c, p.x, p.z, false)
          || world.claims.enemyNear(me.team, p.x, p.z, ENEMY_FOUNDATION, ENEMY_PILLAR)) continue;
        const bank = this.bank(c, home, p);
        if (bank) { best = { key, bank, x: p.x, y: p.y, z: p.z }; least = d; }
      }
    }
    this.seen.set(c, { home: { x: home.x, z: home.z }, bed: best, tick });
    return best;
  }

  any(c: Client, home: Spot): boolean {
    const { records, world: { reg } } = this.ctx, me = records.byPid.get(c.pid), item = reg.index.get("core:silica_pearls");
    return !!(c.ent >= 0 && me && item && this.find(c, me, home) && this.ready(c, me, item, home));
  }

  step(c: Client, me: EntityRecord, task: ProductionTask): ProductionStep {
    const { led, world, items, jobs, stores, ee } = this.ctx, { reg, ents, tick } = world;
    const home = task.anchor!, item = reg.index.get("core:silica_pearls")!, bag = items.inv(me);
    const here = (at: Spot) => Math.hypot(ents.x[c.ent]! - at.x, ents.z[c.ent]! - at.z);
    const blocked: ProductionStep = { kind: "blocked", words: "No shallow clam in reach" };
    let t = this.trips.get(task);
    if (!t) {
      if (!this.ready(c, me, item, home) || !ee.safeTrip(c, home.x, home.z, false)) return blocked;
      const bed = this.find(c, me, home);
      if (!bed) return blocked;
      const before = new Map([item, reg.index.get("core:chitin")!].map(id => [id, bag.total(id)] as const));
      this.trips.set(task, t = { bed, before, phase: "bank", walks: 0, looks: 0 });
    }
    const bed = t.bed, bank = bed.bank;
    if (t.phase === "bank") {
      if (here(bank) > 3 && t.walks++ < 2) return go(bank, "Walking to a clam bed");
      t.phase = here(bank) <= 3 ? "pick" : "home";
      t.walks = 0;
    }
    if (t.phase === "pick") {
      if (this.ready(c, me, item, home) && this.stands(bed.key) && ee.safeTrip(c, bed.x, bed.z, false)
        && ee.safeTrip(c, bank.x, bank.z, false) && ee.safeTrip(c, home.x, home.z, false)
        && !world.claims.enemyNear(me.team, bed.x, bed.z, ENEMY_FOUNDATION, ENEMY_PILLAR)
        && led.reachable(c, bank.x, NaN, bank.z, 1)) {
        if (here(bed) > 1.4) {
          if (t.walks++ < 2 && led.reachable(c, bed.x, NaN, bed.z, 1)) return go(bed, "Swimming to a shallow clam", true);
        } else if (t.looks < 4) {
          if (!t.looks || !jobs.pickPlant(c, bed.key)) {
            led.face(c, bed.x, bed.y + .1, bed.z);
            t.looks++;
            return { kind: "wait", words: "Picking a clam", wake: tick + 5 };
          }
          task.made = Math.max(0, bag.total(item) - t.before.get(item)!);
        }
      }
      this.seen.delete(c);
      if (!task.made) {
        let missed = this.missed.get(c);
        if (!missed) this.missed.set(c, missed = new Map());
        missed.set(bed.key, tick + 120 * TICK_RATE);
      }
      t.phase = "back";
      t.walks = 0;
    }
    if (t.phase === "back") {
      if (here(bank) > 2 && t.walks++ < 2) return go(bank, "Returning to shore", true);
      t.phase = "home";
      t.walks = 0;
    }
    if (t.phase === "home") {
      if (here(home) > 4 && t.walks++ < 2) return go(home, "Returning from the shore");
      if (!task.made || here(home) > 4) return blocked;
      t.phase = "store";
    }
    const goods = new Map<number, number>();
    for (const [id, before] of t.before) {
      const n = bag.total(id) - before;
      if (n > 0) goods.set(id, n);
    }
    const next = goods.entries().next().value;
    if (!next) return { kind: "done", words: "Stored the clam harvest" };
    const [id, n] = next;
    const box = stores.forHome(c, stores.list(c, home, id)).find(b => fits(items.inv(b), items.table, goods));
    if (!box) return { kind: "blocked", words: "No room for the clam harvest" };
    const step = this.shop.store(c, task, box.pid, id, n);
    return step.kind === "done" ? { kind: "wait", words: "Storing the clam harvest" } : step;
  }
}
