// A route earns two real, private pads. The module remains the authority on placement,
// tribe access, power and travel. A player can still mark either end off limits.
import { STRUCT_UNITS as U, TICK_RATE } from "../../shared/coords.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { RESULT_OK, RESULT_BODY, RESULT_RATE } from "../../shared/net/protocol.ts";
import { writeNew } from "../../shared/net/place.ts";
import { makeVerdict, validateFree } from "../../shared/world/lattice/place.ts";
import { ENEMY_FOUNDATION, ENEMY_PILLAR } from "../build.ts";
import type { Client } from "../game.ts";
import type { EntityRecord } from "../records.ts";
import { EE, EE_PAD_MARKS } from "./ee.ts";
import { localPlaces, settlements, type Settlement } from "./settlement.ts";
import type { Production, ProductionContext, ProductionTask, ProductionStep, Supplies } from "./production.ts";

const blocked = (words: string): ProductionStep => ({ kind: "blocked", words });
const wait = (words: string): ProductionStep => ({ kind: "wait", words });
const POWER_OFFSET = 18;
const reach = (s: Settlement) => (s.stage === "outpost" || s.stage === "settlement") && s.purpose !== "home";
type Spot = { x: number; z: number };

export class Links {
  private readonly ctx: ProductionContext;
  private readonly shop: Production;
  private readonly searches = new WeakMap<EntityRecord, { id: string; tick: number; next: number }>();
  constructor(ctx: ProductionContext, shop: Production) { this.ctx = ctx; this.shop = shop; }

  private site(me: EntityRecord, s: Settlement, index: number): Spot | undefined {
    const { world } = this.ctx, { reg, hf, structs } = world, { x, z } = s.ground;
    const angle = index * Math.PI / 8, radius = 38 + Math.floor(index / 16) * 18;
    const px = Math.round(x + radius * Math.cos(angle)), pz = Math.round(z + radius * Math.sin(angle));
    if (px < 19 || pz < 19 || px + 19 >= hf.sizeX || pz + 19 >= hf.sizeZ ||
        world.claims.enemyNear(me.team, px, pz, ENEMY_FOUNDATION, ENEMY_PILLAR)) return;
    const y = hf.heightAt(px,pz);
    for (let i = -12; i <= 12; i += 4) for (let j = -12; j <= 12; j += 4) {
      if (i*i+j*j > 156) continue;
      const height = hf.heightAt(px+i,pz+j);
      if (Math.abs(height-y) > .45 || hf.waterTop(px+i,height,pz+j) > height) return;
    }
    const ask = { structs, tables: reg, heightAt: (x: number, z: number) => hf.heightAt(x,z) };
    for (const name of ["core:teleporter_large", "core:tek_generator"]) {
      const k = reg.index.get(name);
      if (!k) return;
      const z = pz + (name === "core:tek_generator" ? POWER_OFFSET : 0), y = hf.heightAt(px,z);
      const pose = { x: px*U, y: Math.round((y+reg.halfY[k]!)*U), z: z*U, yaw: 0 };
      if (validateFree(ask, k, pose, NaN, NaN, NaN, makeVerdict()) !== RESULT_OK) return;
    }
    return { x: px, z: pz };
  }

  /** Only examine a couple of plots in a planning turn. Leave other, closer work available while saving. */
  pair(c: Client, me: EntityRecord): Settlement[] | undefined {
    const { world, progression, ee, records } = this.ctx;
    if (!this.ctx.build.devices || progression.level(me) < 80 || me.part(EE)?.policy?.teleport === false) return;
    const all = localPlaces(me, world), home = all.find(s => s.purpose === "home");
    if (!home) return;
    const far = all.filter(s => reach(s) && Math.hypot(s.ground.x-home.ground.x,s.ground.z-home.ground.z) >= 110)
      .sort((a,b) => Number(!!b.link)-Number(!!a.link) || b.deliveries-a.deliveries)[0];
    if (!far) return;
    for (const end of [home,far]) {
      if (end.link) {
        // Resolve both fixtures before costing a repair, including after a save and reload.
        for (const part of ["pad", "generator"] as const) {
          const pid = end.link[part];
          if (!pid) continue;
          const rec = records.byPid.get(pid);
          if (rec && rec.at >= 0 && !rec.dead) {
            const kind = world.reg.ids[rec.kind];
            if (!world.trust.sameTribe(me.team, rec.team) || (part === "pad" ? kind !== "core:teleporter_large" && kind !== "core:teleporter_large_on" :
                kind !== "core:tek_generator" && kind !== "core:tek_generator_lit")) return;
            continue;
          }
          delete end.link[part];
          if (part === "pad") delete end.link.reviewed;
          records.dirty.add(me.pid);
        }
        continue;
      }
      let look = this.searches.get(me);
      if (!look || look.id !== end.id) this.searches.set(me, look = { id: end.id, tick: -1, next: 0 });
      if (world.tick < look.tick) return;
      look.tick = world.tick + TICK_RATE;
      for (let i = 0; i < 2; i++) {
        const at = this.site(me, end, look.next++);
        if (!at || !ee.safeTrip(c, at.x, at.z, false)) continue;
        if (settlements.replace(me, settlements.list(me).map(s => s === end ? { ...s, link: at } : s))) records.dirty.add(me.pid);
        this.searches.delete(me);
        return;
      }
      if (look.next >= 64) { look.next = 0; look.tick += 1800 * TICK_RATE; }
      return;
    }
    return [home,far];
  }

  /** Lighting a stocked generator needs a visit even though its bill is empty. */
  needsVisit(ends: readonly Settlement[]): boolean {
    return ends.some(({ link }) => !link?.pad || !link.generator || !link.reviewed ||
      !this.ctx.records.byPid.get(link.generator)?.fire);
  }

  bill(ends: readonly Settlement[]): Supplies {
    const { reg } = this.ctx.world;
    const needs = new Map<number, number>();
    const add = (name: string) => {
      const item = reg.index.get("core:" + name);
      if (item) needs.set(item, (needs.get(item) ?? 0) + 1);
    };
    for (const s of ends) {
      if (!s.link?.pad) add("piece_teleporter_large");
      if (!s.link?.generator) add("piece_tek_generator");
      const g = s.link?.generator && this.ctx.records.byPid.get(s.link.generator);
      if (!g || !g.fire && !g.inv?.total(reg.index.get("core:element")!)) add("element");
    }
    return [...needs].map(([item,count]) => ({ item, count }));
  }

  private place(c: Client, me: EntityRecord, end: Settlement, part: "pad" | "generator"): ProductionStep {
    const { build, fixtures, world, records } = this.ctx, { reg, ents, hf } = world;
    const link = end.link!, pad = part === "pad", name = pad ? "teleporter_large" : "tek_generator";
    const x = link.x, z = link.z + (pad ? 0 : POWER_OFFSET), d = Math.hypot(ents.x[c.ent]!-x, ents.z[c.ent]!-z);
    const stand = z + (pad ? 14 : -3);
    if (d < (pad ? 13 : 2) || d > (pad ? 16 : 5))
      return { kind: "go", x, y: hf.heightAt(x,stand), z: stand, reach: .75, words: "Going to the " + part + " site" };
    const item = reg.index.get("core:piece_" + name)!;
    if (!this.shop.projects.hold(c, me, item)) return blocked("No place on the hotbar for the " + part);
    const writer = new BitWriter(32);
    writeNew(writer, reg.places[item]!.indexOf(reg.index.get("core:" + name)!), x * U, z * U, 0, 0, item);
    const code = build.place(c, new BitReader(writer.bytes()));
    if (code === RESULT_RATE || code === RESULT_BODY) return wait("Waiting for a clear pad site");
    if (code !== RESULT_OK) {
      if (!link.generator && !link.pad) delete end.link;
      records.dirty.add(me.pid);
      return blocked("The " + part + " site is obstructed");
    }
    const fixture = fixtures.ensure(build.last);
    link[part] = fixture.pid;
    records.dirty.add(me.pid);
    return wait("Placed the " + part);
  }

  step(c: Client, me: EntityRecord, task: ProductionTask): ProductionStep {
    const { records, items, world, build } = this.ctx, st = me.part(EE), ends = this.pair(c, me);
    if (!ends || !st || !task.autopilot || task.noBuild || ends[1]!.id !== task.link) return blocked("The pad route changed");
    const bag = items.inv(me), element = world.reg.index.get("core:element")!;
    for (const end of ends) {
      const site = end.link!;
      if (!this.ctx.ee.safeTrip(c, site.x, site.z, false)) return blocked("Waiting for safe access to the pad");
      const missing = this.bill([end]).map(n => ({ item:n.item, count:n.count-bag.total(n.item) })).filter(n => n.count > 0);
      if (missing.length) return this.shop.prepare(c, task, missing);
      if (!site.pad || !site.generator) {
        const step = this.place(c,me,end,site.pad ? "generator" : "pad");
        task.made = ends.reduce((n,s) => n + Number(!!s.link?.pad) + Number(!!s.link?.generator), 0);
        return step;
      }
      const gen = records.byPid.get(site.generator)!;
      if (!gen.fire) {
        if (!items.inv(gen).total(element)) return this.shop.transfer(c,me,task,gen,element,1,false);
        const step = this.shop.open(c,me,task,gen);
        if (step) return step;
        if (this.shop.light(c, gen) !== RESULT_OK) return blocked("Could not start the pad generator");
        this.shop.interrupt(c,task);
        return wait("Starting pad power");
      }
      const pad = build.devices?.pad(me, site.pad);
      if (!pad) return blocked("Pad unavailable to this survivor");
      if (!site.reviewed) {
        if (!st.pads?.some(p => p.pid === pad.pid) && (st.pads?.length ?? 0) < EE_PAD_MARKS)
          (st.pads ??= []).push({ pid: pad.pid, team: pad.team, safe: true });
        // A survivor who explicitly clears a mark must not have it set again on every refuel.
        site.reviewed = true;
        records.dirty.add(me.pid);
      }
    }
    task.made = task.amount;
    return { kind: "done", words: "Both teleporter pads are built and powered" };
  }
}
