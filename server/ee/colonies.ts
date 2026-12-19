// A second base belongs to its own survey. Its plan and boxes stay out of the home inventory.
import type { Project } from "../../shared/autopilot/projects.ts";
import { filledAt } from "../../shared/world/plan.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import type { Client } from "../game.ts";
import type { EntityRecord } from "../records.ts";
import type { Production, ProductionContext, ProductionTask, ProductionStep, Supplies } from "./production.ts";
import { EE } from "./ee.ts";
import { draw } from "./blueprints.ts";
import { localPlaces, settlements, type Settlement } from "./settlement.ts";
import { seek } from "./plots.ts";

const CAMP: Project = {
  key: "field-camp", title: "Field camp", tier: "stone",
  layout: {
    about: "A bed, two stores and a flat roof for landing. Workshops follow a successful delivery.",
    rooms: [{ at: [0, 0], size: [3, 2], doors: ["s1"], windows: ["w0", "e0"] }],
  },
  fittings: [
    { item: "bed", cell: [0, 0], side: "c", level: 0 },
    { item: "storage_large", cell: [2, 0], side: "n", level: 0 },
    { item: "storage_large", cell: [2, 1], side: "e", level: 0 },
    { item: "mortar", cell: [0, 1], side: "w", level: 0 },
    { item: "smithy", cell: [1, 0], side: "n", level: 0 },
  ],
};

/** Metres round a field site that its camp may stand, the nearest kept clear when the site has a store or is a bank, and places judged a turn. */
const CAMP_NEAR = 14, CAMP_FAR = 60, CAMP_TRIES = 200;

const blocked = (words: string): ProductionStep => ({ kind: "blocked", words });
const wait = (words: string): ProductionStep => ({ kind: "wait", words });

export class Colonies {
  private readonly ctx: ProductionContext;
  private readonly shop: Production;
  private readonly resting = new WeakMap<Settlement, number>();
  /** Where his look for a camp's ground has got to, by site: rows are replaced as they change, their ids are not. */
  private readonly looking = new Map<string, { at: number }>();
  constructor(ctx: ProductionContext, shop: Production) {
    this.ctx = ctx;
    this.shop = shop;
  }

  private selected(me: EntityRecord, id?: string) {
    const { world } = this.ctx;
    return localPlaces(me, world).filter(p => p.purpose !== "home" && (!id || p.id === id))
      .sort((a,b) => Number(b.purpose === "reach") - Number(a.purpose === "reach") || b.units - a.units);
  }

  offer(c: Client, me: EntityRecord): Settlement | undefined {
    const { world, ee } = this.ctx, st = me.part(EE);
    for (const s of this.selected(me)) {
      if ((s.id === "shore" || s.id === "salvage") && !s.camp && (s.deliveries < 2 || !st?.site || st.policy?.teleport === false ||
          Math.hypot(s.ground.x - st.site.x, s.ground.z - st.site.z) < (s.id === "shore" ? 2000 : 500))) continue;
      if (s.camp?.done || world.tick < (this.resting.get(s) ?? 0)) continue;
      if (!s.units && s.purpose !== "reach") continue;
      if (ee.safeTrip(c, s.ground.x, s.ground.z, false)) return s;
    }
  }

  bill(s: Settlement): Supplies {
    const { reg } = this.ctx.world, d = draw(reg, CAMP);
    const w = s.camp, plan = w?.plan ? this.ctx.plans.byId.get(w.plan) : undefined;
    const due = new Map<number, number>();
    const add = (item: number) => { if (item) due.set(item, (due.get(item) ?? 0) + 1); };
    if (!w?.shell && !plan) add(reg.index.get("core:template_hammer") ?? 0);
    if (!w?.shell) for (let i = 0; i < d.placed.n; i++)
      if (!plan || !filledAt(plan.filled, i)) add(reg.pieceItem[d.placed.kind[i]!]!);
    for (const f of CAMP.fittings.slice(w?.fit ?? 0)) add(reg.pieceItem[reg.index.get("core:" + f.item) ?? 0]!);
    return [...due].map(([item, count]) => ({ item, count }));
  }

  /** What a camp's order asks for. A camp with its last fitting placed has an empty bill, and an order with no amount is refused at load. */
  amount(s: Settlement): number {
    return Math.max(1, this.bill(s).reduce((n, row) => n + row.count, 0));
  }

  step(c: Client, me: EntityRecord, task: ProductionTask): ProductionStep {
    const { world, records, items, ee } = this.ctx, { projects } = this.shop;
    const site = me.part(EE)?.site, s = this.selected(me, task.field)[0];
    if (!s || !site?.fr || !task.autopilot || task.noBuild) return blocked("This field site is unavailable");
    if (!ee.safeTrip(c, s.ground.x, s.ground.z, false)) return blocked("Waiting for a safe way to the field camp");
    const d = draw(world.reg, CAMP);
    if (!s.camp) {
      // The bank is the diver's way in and out, and a field store's front is his: keep them open.
      const near = s.boxes.length || s.id === "shore" ? CAMP_NEAR : 0;
      let cursor = this.looking.get(s.id);
      if (!cursor) this.looking.set(s.id, cursor = { at: 0 });
      // Twelve spots round the site, each just so, found none at the salvage site on 2026-12-18; nudged 5 m, six would do.
      const w = seek(cursor, s.ground, { near, far: CAMP_FAR }, CAMP_TRIES, (px, pz) => {
        if (s.id === "shore") {
          const y = world.hf.heightAt(px, pz);
          if (world.hf.waterTop(px, y, pz) > y) return;
        }
        return projects.groundAt(me, d, px, pz);
      });
      if (w === undefined) return wait("Looking for ground for the field camp");
      this.looking.delete(s.id);
      if (w && settlements.replace(me, settlements.list(me).map(row => row === s ? { ...row, camp: w } : row))) {
        records.dirty.add(me.pid);
        return wait("Found a level site for the field camp");
      }
      this.resting.set(s, world.tick + 3600 * TICK_RATE);
      return blocked("No clear ground at the field site");
    }
    const w = s.camp;
    const missing = this.bill(s).map(n => ({ item: n.item, count: n.count - items.inv(me).total(n.item) })).filter(n => n.count > 0);
    // A restarted camp or a second load may still need several fittings.
    // Pack them together before leaving home, even if the shell is up.
    const atHome = Math.hypot(world.ents.x[c.ent]! - site.x, world.ents.z[c.ent]! - site.z) <= 70;
    if (missing.length && (atHome || !w.plan && !w.shell)) {
      let room = .8 * (me.carryWeight?.[1] ?? Infinity) - items.inv(me).weight(items.table);
      const load: Supplies = [];
      for (const { item, count } of missing) {
        const kg = items.table.weight[item]!;
        const n = Math.min(count, kg > 0 ? Math.floor(room / kg) : count, items.inv(me).room(item, 0, items.table));
        if (n > 0) { load.push({ item, count: n }); room -= n * kg; }
      }
      if (load.length) return this.shop.prepare(c, task, load);
    }
    const before = [w.plan, w.fr, w.shell, w.fit].join();
    try {
      const step = projects.raise(c, me, task, site, w, d);
      if (step !== true) return step;
      const frame = w.fr && world.structs.frames.get(w.fr), f = CAMP.fittings[w.fit];
      if (!frame) return blocked("The field camp has lost its floor");
      if (f) {
        const set = projects.fit(c, me, task, site, frame, d, f, pid => {
          if (f.item === "bed") s.bed = pid;
          else {
            const ids = f.item === "storage_large" ? s.boxes : s.stations;
            if (!ids.includes(pid)) ids.push(pid);
          }
        });
        if (set !== true) return set;
        w.fit++;
        if (w.fit === 3) s.stage = "camp";
        return wait("Fitting out the field camp");
      }
      w.done = true;
      s.stage = s.deliveries >= 2 ? "settlement" : "outpost";
      records.dirty.add(me.pid);
      return { kind: "done", words: "Field workshop ready for deliveries" };
    } finally {
      if (before !== [w.plan, w.fr, w.shell, w.fit].join()) {
        task.made = (task.made ?? 0) + 1;
        records.dirty.add(me.pid);
      }
    }
  }
}
