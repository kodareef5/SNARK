// A survivor keeps one commitment until it succeeds, becomes impossible or needs care.
import { PAR, nextStage, chooseGoal, goalMoment, priority, Progress, resolveGoal } from "../../shared/autopilot/index.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { ENEMY_FOUNDATION, ENEMY_PILLAR } from "../build.ts";
import { placeFree } from "../place.ts";
import { EE_DEFAULTS, type EePolicy } from "../../shared/net/ee.ts";
import type { Client } from "../game.ts";
import type { EntityRecord } from "../records.ts";
import type { Advice } from "./advice.ts";
import type { EeState } from "./ee.ts";
import type { Tune } from "./mind/tune.ts";
import { SITE_RADIUS, type Jobs, type JobsContext } from "./jobs.ts";
import { freshBatch, spareSlot } from "./production.ts";
import { vesselBatch } from "./provisions.ts";
import { shore, type Source } from "./senses.ts";
import type { Assignment } from "./work.ts";

type Context = Pick<JobsContext, "world" | "records" | "items" | "ee"> & { jobs: Jobs; advice?: Advice; tune: Tune };
interface Candidate {
  key: string;
  when: string;
  score: number;
  action: Assignment;
  remaining: number;
}

const NAMES = { wood: "Wood 3×3", stone: "Stone 5×5", metal: "Metal 6×6", vault: "Vault room", compound: "Perimeter", outpost: "Gated outpost" };

const WORKSHOP = [
  ["piece_turret_auto", 2], ["round_advanced_rifle", 200], ["piece_foundation_metal", 12],
  ["electronics", 70], ["polymer", 90], ["paste", 150], ["ingot", 700],
] as const;

export function permitted(a: Assignment, p: EePolicy): boolean {
  switch (a.mode) {
    case "settle": return p.build && (a.tier === "wood" || p.expand && (!!a.project || p.upgrade));
    case "repair": return p.build && p.repair;
    case "storage": return p.build && p.stock && (a.auto !== "extra-vault" || p.expand && p.process && p.stores && p.inventory);
    case "empty": return p.stock && (!a.auto?.startsWith("hunt-") || p.hunt && p.inventory && p.stores);
    case "stock":
      if (a.auto?.startsWith("workshop-")) return p.stock && p.inventory && p.stores && p.process && p.build && p.expand;
      return p.stock && (a.item === "core:meat_cooked" ? p.inventory && p.process && p.stores && p.food === "auto" : p.gather);
    case "pack": return p.gather;
    case "take": return p.stores && p.inventory;
    case "make": return a.auto === "vessel" ? p.tools && p.stock && p.stores && p.inventory && p.water === "auto"
      : a.target ? p.tools && p.stores : a.task?.slot !== undefined ? p.mend : p.tools;
    case "trip": return a.auto !== "scout" || p.build && p.hunt && p.stores && p.inventory && p.stock;
    default: return false;
  }
}

export function starterFloor(site: EeState["site"]): boolean {
  return !!site?.corner && !!site.fr && !site.finished && !site.adopted && site.parts?.length === 1;
}

function stage(st: EeState, policy: EePolicy) {
  const s = st.site;
  if (!policy.build || s && !s.progressive && !starterFloor(s)) return;
  return nextStage(s?.finished, { ...policy, vault: !!s?.vault, compound: s?.compound });
}

export class Autopilot {
  private readonly history = new WeakMap<EeState, Progress>();
  private readonly ctx: Context;
  private readonly initial = new WeakMap<Assignment, number>();
  private readonly needs = new WeakMap<EeState, { key: string; item: number; count: number; scout: number; turn: number; shores: Source[] }>();

  constructor(ctx: Context) {
    this.ctx = ctx;
  }

  private time(): number {
    return this.ctx.world.tick * 1000 / TICK_RATE;
  }

  private memory(st: EeState): Progress {
    let log = this.history.get(st);
    if (!log) this.history.set(st, log = new Progress());
    return log;
  }

  cancel(st: EeState, a?: Assignment): void {
    if (a?.auto) this.memory(st).cancel(a.auto);
  }

  retry(st: EeState, key: string): void {
    this.memory(st).gain(key);
  }

  canCollect(st: EeState): boolean {
    return !this.memory(st).barred(st.cooking?.auto ?? "meals", this.time());
  }

  shortage(st: EeState, a: Assignment, item: number, count: number): void {
    if (!a.auto || a.mode !== "settle") return;
    const last = this.needs.get(st);
    if (last?.key === a.auto && last.item === item) last.count = count;
    else this.needs.set(st, { key: a.auto, item, count, scout: 0, turn: 0, shores: [] });
  }

  clearApprovals(st: EeState): void {
    for (const f of st.failures ?? []) if (f.why.includes("engram")) this.retry(st, f.key);
  }

  log(st: EeState, key: string, why: string): void {
    const log = st.failures ??= [];
    log.unshift({ key, why, tick: this.ctx.world.tick });
    if (log.length > 8) log.pop();
  }

  private damaged(st: EeState): number {
    const { records, world } = this.ctx;
    let damage = 0;
    for (const pid of st.site?.parts ?? []) {
      const ref = records.byPid.get(pid)?.at ?? -1;
      if (ref < 0) continue;
      const t = world.structs.chunks[ref >>> 16], i = ref & 65535;
      if (t?.kind[i]) damage += Math.max(0, world.reg.maxHp[t.kind[i]!]! - t.hp[i]!);
    }
    return damage;
  }

  private left(c: Client, st: EeState, a: Assignment, me: EntityRecord): number {
    const { world, items, jobs } = this.ctx;
    if (a.mode === "settle") {
      const site = st.site;
      if (!site || site.finished !== a.tier || a.project && !site[a.project]) return 1;
      const status = this.ctx.ee.work!.production.homestead.status(c, { ...site, project: a.project });
      return status.ready ? 0 : status.missing || 1;
    }
    if (a.mode === "repair") return this.damaged(st);
    if (a.mode === "storage") return -st.boxes.length;
    if (a.mode === "trip") return Math.max(0, Math.hypot(world.ents.x[c.ent]! - a.x, world.ents.z[c.ent]! - a.z) - (a.reach ?? 1) - .5);
    const bag = items.inv(me);
    if (a.mode === "empty") return a.auto?.startsWith("hunt-") ? -(a.done ?? 0) : bag.weight(items.table);
    if (a.mode === "make") return a.auto === "vessel" ? -(a.task?.made ?? 0) : jobs.best(me, jobs.kind(a.item === "core:pick" ? "stone" : "wood")!) < 0 ? 1 : 0;
    const id = world.reg.index.get(a.item!) ?? 0;
    if (a.mode === "pack") return -bag.total(id);
    return a.amount! - jobs.stores.list(c, a).reduce((n, box) => n + (box.inv?.total(id) ?? 0), 0);
  }

  finish(c: Client, st: EeState, a: Assignment, reason?: string): void {
    const memory = this.memory(st), key = a.auto!;
    const me = this.ctx.records.byPid.get(c.pid);
    if (!me) return;
    const after = reason || a.mode === "trip" ? 0 : this.left(c, st, a, me);
    const before = this.initial.get(a) ?? (after === 0 ? 1 : after);
    if (reason) memory.strike(key, this.time(), reason);
    else if (memory.settle(key, this.time(), before, after, "No measurable gain") && this.ctx.advice) this.ctx.advice.totals.progress++;
    if (reason || memory.barred(key, this.time())) {
      st.note = reason || memory.failure(key)!;
      this.log(st, key, st.note);
    } else st.note = "";
    this.ctx.ee.touch(c);
  }

  private reserves(st: EeState, me: EntityRecord, pos: { x: number; z: number }, boxes: EntityRecord[], industrial: boolean, local = false) {
    const { world: { reg }, jobs, items } = this.ctx, memory = this.memory(st), now = this.time();
    const options: Candidate[] = [], nearby: string[] = [], low: string[] = [];
    const shortages: Record<string, number> = {};
    const reserves = ["metal", "wood", "stone", "fiber", "thatch"].map(material => {
      const kind = jobs.kind(material)!, id = jobs.material(kind.id);
      const held = boxes.reduce((n, b) => n + items.inv(b).total(id), 0);
      const target = industrial && material === "metal" ? 6000 : industrial && material === "stone" ? 4000 : 2 * (PAR[material] ?? 200);
      return { material, kind, id, held, share: held / target };
    });
    const nodes = new Set<number>();
    for (const { material, kind, id, held, share } of reserves.sort((a, b) => a.share - b.share)) {
      const key = "stock-" + material, barred = memory.barred(key, now);
      if (barred && (local || !memory.retryWeight(key, now)) || kind.tool && jobs.best(me, kind) < 0 ||
          held >= 10000 || !boxes.some(b => items.inv(b).room(id, 0, items.table))) continue;
      const source = jobs.source(kind, pos.x, pos.z);
      if (!source || nodes.has(source.node) || local && source.distance > SITE_RADIUS) continue;
      const close = source.distance <= 24;
      const use = material === "metal" ? "ore for metal upgrades" : material === "stone" ? "stone for walls and cementing paste"
        : material === "fiber" ? "fiber for clothes and starter supplies" : material === "wood" ? "wood and thatch for walls, heat and the forge" : "thatch and wood for roofs and fuel";
      const missing = Math.max(0, Math.ceil(10 * (1 - share)));
      if (local && share >= 1 && material !== "stone" && material !== "metal") continue;
      const score = 20 + missing + (close ? .4 : 0) - Math.min(1, share * .1);
      const action: Assignment = {
        ...pos, mode: "stock", label: "Building a reserve of " + material, item: reg.ids[id]!, material, amount: Math.min(10000, held + 1000),
      };
      options.push({ key, when: use, score, action, remaining: action.amount! - held });
      if (!barred) nodes.add(source.node);
      shortages[material] = missing;
      if (close) nearby.push(material);
      if (missing) low.push(material);
    }
    return { options, nearby, low, shortages };
  }

  duringSmelt(c: Client, st: EeState): Assignment | "thinking" | undefined {
    const { jobs, records, advice } = this.ctx, me = records.byPid.get(c.pid), p = st.policy ?? EE_DEFAULTS;
    if (!me || !st.active || !st.home || st.carrier || !p.stock || !p.gather || !p.inventory || !p.stores || !p.process) return;
    const pos = { x: st.homeX, z: st.homeZ };
    if (!jobs.stores.free(c, pos, 8)) return;
    const { options, nearby, low, shortages } = this.reserves(st, me, pos, jobs.stores.list(c, pos), true, true);
    const key = chooseGoal(options);
    if (!key) return;
    const best = options.find(o => o.key === key)!;
    const ranked = options.filter(o => o.score >= best.score - 2);
    const moment = ranked.length > 1 && advice ? goalMoment(ranked, {
      has_tools: ["wood", "stone"].every(k => jobs.best(me, jobs.kind(k)!) >= 0),
      base: st.site?.finished ? [st.site.finished] : [], stores_low: low,
      next_base_step: "metal", shortages, nearby, reserve: true, waiting_for: "ingots",
    }) : undefined;
    const pick = moment && advice?.pick(c, me.pid, moment, "goal", key);
    if (pick === null) return "thinking";
    const selected = ranked.find(o => o.key === pick) ?? best;
    selected.action.auto = selected.key;
    this.initial.set(selected.action, selected.remaining);
    return selected.action;
  }

  next(c: Client, st: EeState): Assignment | "thinking" | undefined {
    const { world, jobs, records, advice, items } = this.ctx, { ents, reg } = world;
    const me = records.byPid.get(c.pid);
    if (!me || c.ent < 0) return;
    const p = st.policy ?? EE_DEFAULTS, now = this.time(), memory = this.memory(st);
    const here = { x: ents.x[c.ent]!, z: ents.z[c.ent]! };
    const home = st.home || st.anchored ? { x: st.homeX, z: st.homeZ } : st.site ?? here;
    const pos = { x: home.x, z: home.z };
    const options: Candidate[] = [], retries: Candidate[] = [];
    const eligible = (key: string) => !memory.barred(key, now) || memory.retryWeight(key, now) > 0;
    const add = (key: string, score: number, when: string, action: Assignment, remaining?: number) => {
      // The job set aside at a station comes back when it is due, not as a new job.
      if (!permitted({ ...action, auto: key }, p) || st.proposal?.order.auto === key || st.cooking?.auto === key) return;
      const weight = memory.barred(key, now) ? memory.retryWeight(key, now) : 1;
      if (!weight) return;
      const candidate = { key, score: this.ctx.tune.score(key, score) * weight, when, action, remaining: remaining ?? this.left(c, st, action, me) };
      if (weight < 1) {
        retries.push(candidate);
        return;
      }
      options.push(candidate);
      return candidate;
    };
    const boxes = p.stock || p.tools && p.stores ? jobs.stores.list(c, home) : [];
    const bag = items.inv(me), limit = me.carryWeight?.[1] ?? Infinity;
    const load = bag.weight(items.table) / limit;
    const loaded = load >= .85 || !bag.item.subarray(0, bag.bag).includes(0);
    if (priority({ danger: false, critical: false, overloaded: loaded, needs: false, working: true }) === "unload" && boxes.length) {
      add("empty", 100, "Free room before gathering", { ...pos, mode: "empty", label: "Unloading supplies" });
    }
    let next: keyof typeof NAMES | undefined = stage(st, p);
    const site = st.site, homeBuilder = this.ctx.ee.work!.production.homestead;
    const supply = (id: number) => boxes.reduce((n, b) => n + items.inv(b).total(id), bag.total(id));
    const need = this.needs.get(st);
    const supplied = need && need.key === next && supply(need.item) >= need.count;
    if (need && (need.key !== next || supplied)) {
      if (need.key === next) memory.gain(need.key);
      this.needs.delete(st);
    }
    if (p.stock && p.build && site?.progressive && site.fr) {
      const large = homeBuilder.container(c, st.engram);
      const upgrade = reg.ids[large] === "core:storage_large" && boxes.every(b => b.kind !== large && b.pid !== site.vault);
      const free = boxes.reduce((n, b) => {
        const inv = items.inv(b);
        return n + inv.bag - inv.used();
      }, 0);
      if (free < 32 && site.finished === "metal" && site.vault && boxes.some(b => b.pid === site.vault) &&
          p.expand && p.process && p.inventory && p.stores && !loaded && eligible("extra-vault")) {
        const vault = reg.pieceItem[reg.index.get("core:vault")!]!, def = reg.defs[vault];
        const funded = supply(vault) || def?.type === "item" && def.craft?.needs.every(n => supply(reg.index.get(n.item)!) >= n.count);
        if (funded && homeBuilder.hasVaultSpace(c, site)) {
          add("extra-vault", 98, "Expand the vault room", { ...pos, mode: "storage", label: "Adding a vault" });
        }
      }
      if ((upgrade || free < 6) && homeBuilder.hasShelf(c, site, free < 6)) {
        add("storage", 97, "Add storage before the last slots fill", { ...pos, mode: "storage", label: "Adding storage" });
      }
    }
    if (p.build && site?.progressive && site.finished && p.repair && site.finished === site.tier) {
      // A failed extension must not turn into a permanent repair of the main house.
      if (!homeBuilder.status(c, { ...site, project: undefined }).ready) next = site.tier;
      else if (site.vault && !homeBuilder.status(c, { ...site, project: "vault" }).ready) next = "vault";
    }
    const missing: string[] = [];
    const tools = [["pick", "stone"], ["hatchet", "wood"]] as const;
    for (const [name, kind] of tools) {
      if (jobs.best(me, jobs.kind(kind)!) >= 0) continue;
      missing.push(name);
      const item = reg.index.get("core:" + name)!;
      const spare = p.stores && p.tools && boxes.find(b => b.inv && spareSlot(b.inv, item) >= 0);
      if (spare) {
        add(name, name === "pick" ? 94 : 93, "Take a spare gathering tool from home", {
          ...pos, mode: "make", target: spare.pid, amount: 1, item: reg.ids[item]!, label: "Collecting a " + name,
        });
      } else if (p.mend || p.tools) {
        const task = this.ctx.ee.work!.production.tool(c, jobs.kind(kind)!, st.home, st.boxes, pos.x, pos.z);
        if (task) add(name, name === "pick" ? 92 : 91, "Restore a missing gathering tool", {
          ...pos, mode: "make", task, amount: 1, item: reg.ids[task.item]!, label: (task.slot === undefined ? "Making a " : "Mending a ") + name,
        });
      }
    }
    if (p.build && p.repair && this.damaged(st)) add("repair", 90, "Repair the home before upgrading it", { ...pos, mode: "repair", label: "Repairing home" });
    const project = next, shortage = this.needs.get(st);
    if (site?.progressive && p.build && p.expand && !site.outpost && !shortage &&
        (site.finished === "stone" && next === "metal" && memory.barred("metal", now) ||
         site.finished === "metal" && site.compound && !next)) next = "outpost";
    if (next) {
      const project = next === "compound" || next === "vault" || next === "outpost" ? next : undefined;
      const tier = next === "outpost" ? site!.finished! : next === "wood" || next === "stone" ? next : "metal";
      add(next, supplied && next === need.key ? 89 : st.home || st.site ? 80 : 95, "Make progress on the next home stage", {
        ...pos, mode: "settle", label: NAMES[next], tier, project,
      });
    }
    if (!loaded && boxes.length && p.stock && p.inventory && p.stores && !options.some(o => o.score >= 90)) {
      const id = (name: string) => reg.index.get("core:" + name)!;
      const stored = (name: string) => boxes.reduce((n, b) => n + items.inv(b).total(id(name)), 0);
      const have = (name: string) => supply(id(name));
      const room = (name: string) => boxes.some(b => items.inv(b).room(id(name), 0, items.table));
      const kitchen = this.ctx.ee.work!.production;
      if (p.tools && p.water === "auto" && eligible("vessel")) {
        const vessel = vesselBatch(world, me, boxes, kitchen.learning);
        if (vessel) add("vessel", 84, "Carry water and keep filled spares at home", {
          ...pos, mode: "make", item: vessel.item, amount: vessel.amount,
          label: "Making " + vessel.amount + (vessel.item === "core:waterskin" ? " waterskin" : " water jar") + (vessel.amount > 1 ? "s" : ""),
        }, 0);
      }
      const meals = stored("meat_cooked"), raw = have("meat");
      if (!st.cooking && p.process && p.food === "auto" && raw && meals < 6 && room("meat_cooked") &&
          kitchen.stationFor(c, pos, id("meat_cooked"))) {
        const batch = Math.min(raw, freshBatch(this.ctx, id("meat")));
        add("meals", 86, "Cook fresh meat and save meals for later", {
          ...pos, mode: "stock", label: "Cooking " + batch + " for the pantry", item: "core:meat_cooked", amount: meals + batch,
        });
      }
      if (p.hunt && !options.some(o => o.score > 80)) {
        const wanted = shortage && reg.ids[shortage.item]?.slice(5);
        if (shortage && wanted && ["hide", "chitin", "oil", "silica_pearls"].includes(wanted) &&
            p.build && p.expand && room(wanted) && memory.barred(shortage.key, now)) {
          if (!memory.barred("hunt-" + wanted, now) && this.ctx.ee.care?.canSupply?.(c, shortage.item)) {
            add("hunt-" + wanted, 89, "Unblock construction", {
              ...pos, mode: "empty", item: reg.ids[shortage.item]!, label: "Hunting for " + wanted,
            }, 0);
          } else if (now >= shortage.scout && !missing.length && !memory.barred("scout", now)) {
            const { hf, claims } = world;
            const unsafe = (x: number, z: number) => !this.ctx.ee.safeTrip(c, x, z, false) ||
              claims.enemyNear(me.team, x, z, ENEMY_FOUNDATION, ENEMY_PILLAR);
            // Search suitable habitat. Only sight can identify prey.
            const coast = wanted !== "hide" && shore(world, c.ent, pos, [], (x, z) =>
              shortage.shores.some(p => Math.hypot(p.x - x, p.z - z) < 60) || unsafe(x, z), undefined, 180);
            shortage.scout = now + 90_000;
            if (coast) {
              add("scout", 83, "Search the shallows", {
                x: coast.x, z: coast.z, mode: "trip", reach: 2, fly: false, label: "Shore for " + wanted,
              });
              shortage.shores.push(coast);
              if (shortage.shores.length > 5) shortage.shores.shift();
            } else if (wanted !== "hide") shortage.shores.shift();
            else for (let i = 0; i < 8; i++) {
              const a = (shortage.turn + i) * Math.PI / 4;
              const x = pos.x + 48 * Math.cos(a), z = pos.z + 48 * Math.sin(a);
              if (x < 2 || z < 2 || x >= hf.sizeX - 2 || z >= hf.sizeZ - 2) continue;
              const y = hf.heightAt(x, z);
              if (hf.waterTop(x, y, z) >= y || unsafe(x, z) || !placeFree(world, x, y, z, .6, 2)) continue;
              add("scout", 83, "Look for workshop supplies", { x, z, mode: "trip", reach: 5, fly: false, label: "Scout for " + wanted });
              shortage.turn = (shortage.turn + i + 3) % 8;
              break;
            }
          }
        }
        const building = project === "metal" || site?.finished === "metal";
        const needs = { hide: building ? 110 : 40, meat: !st.cooking && meals < 6 && p.process && p.food === "auto" ? 6 - meals : 0, chitin: building ? 400 : 20 };
        for (const [name, target] of Object.entries(needs)) {
          if (have(name) >= target || !room(name) || memory.barred("hunt-" + name, now) ||
              !this.ctx.ee.care?.canSupply?.(c, id(name))) continue;
          add("hunt-" + name, 82, "Gather missing supplies from nearby wildlife", {
            ...pos, mode: "empty", item: reg.ids[id(name)]!, label: "Hunting for " + name,
          }, 0);
          break;
        }
      }
      const crystal = jobs.supply("crystal")!;
      if (p.gather && have("crystal") < 12 && room("crystal") && jobs.best(me, crystal) >= 0 &&
          eligible("crystal") && !jobs.depleted(c, crystal, pos.x, pos.z)) {
        add("crystal", 81, "Keep crystal for water jars and later recipes", {
          ...pos, mode: "stock", label: "Mining crystal", item: "core:crystal", material: "crystal", amount: 12,
        });
      }
    }
    const low: string[] = [];
    const shortages: Record<string, number> = {};
    const nearby: string[] = [];
    let noRoom = false;
    if (!loaded && !options.length && site?.progressive && site.finished === "metal" && site.vault && site.compound &&
        p.stock && p.build && p.expand && p.process && p.inventory && p.stores && jobs.stores.free(c, pos, 8)) {
      const shop = this.ctx.ee.work!.production;
      for (const [name, target] of WORKSHOP) {
        const key = "workshop-" + name, item = "core:" + name, id = reg.index.get(item) ?? 0;
        const def = reg.defs[id];
        if (def?.type !== "item") continue;
        const craft = def.craft;
        if (!craft || !eligible(key) || supply(id) >= target) continue;
        const batches = Math.min(10, ...craft.needs.map(n => Math.floor(supply(reg.index.get(n.item)!) / n.count)));
        if (batches < 1) continue;
        const station = shop.stationFor(c, pos, id);
        if (!station || station.jobs.length) continue;
        const quote = shop.learning.quote(me, [id], st.engram, station);
        if (quote.train || quote.why || quote.ask && (st.engram ?? "auto") !== "auto") continue;
        const stored = supply(id) - bag.total(id);
        const amount = Math.min(target - bag.total(id), stored + batches * (craft.count ?? 1));
        if (add(key, 60, "Prepare supplies after the perimeter", {
          ...pos, mode: "stock", item, amount, label: "Stocking " + (def.label ?? name),
        }, amount - stored)) break;
      }
    }
    if (p.gather && !loaded && !options.length) {
      const stocking = p.stock && boxes.length > 0;
      const trips = new Map<number, Candidate>();
      for (const [material, amount] of Object.entries(PAR)) {
        const kind = jobs.kind(material)!, id = jobs.material(kind.id);
        const held = stocking ? boxes.reduce((n, b) => n + (b.inv?.total(id) ?? 0), 0) : bag.total(id);
        const target = stocking ? amount : Math.min(20, amount);
        if (held >= target) continue;
        low.push(material);
        if (stocking && !boxes.some(box => items.inv(box).room(id, 0, items.table))) {
          noRoom = true;
          continue;
        }
        if (stocking && bag.total(id) >= Math.min(target - held, target / 4)) {
          if (!options.some(o => o.key === "empty")) {
            add("empty", 70, "Store supplies already carried", { ...pos, mode: "empty", label: "Unloading supplies" });
          }
          continue;
        }
        if (stocking && kind.tool && jobs.best(me, kind) < 0) continue;
        const source = jobs.source(kind, pos.x, pos.z);
        if (!source) continue;
        const close = source.distance <= 24;
        if (close) nearby.push(material);
        const goal = stocking ? target : target - held;
        const missing = Math.ceil(10 * (target - held) / target);
        shortages[material] = missing;
        const score = 40 + missing + (close ? .4 : 0) - .1 * held / target;
        const errand = (name: string) => "Gather " + name + " from " + kind.place + ".";
        const candidate = add("stock-" + material, score, errand(material) + (missing >= 8 ? " Covers one major shortage." : ""), {
          ...pos, mode: stocking ? "stock" : "pack", item: reg.ids[id]!, material, label: "Collecting " + material,
          amount: goal,
        }, stocking ? goal - held : -held);
        if (!candidate) continue;
        // One tree or rock is one errand even when two of its drops are low.
        const other = trips.get(source.node);
        if (!other) {
          trips.set(source.node, candidate);
          continue;
        }
        const [first, second] = other.score >= score ? [other, candidate] : [candidate, other];
        options.splice(options.indexOf(second), 1);
        trips.set(source.node, first);
        if (shortages[second.action.material!]! >= 8) {
          first.when = errand(first.action.material!) + " Also covers a second major shortage of " + second.action.material + ".";
          first.score += .2;
        }
      }
    }
    // Once the basic shelves are full, rotate reserve loads while room remains for new goods.
    if (!options.length && !loaded && p.stock && p.gather && boxes.length && jobs.stores.free(c, home, 8)) {
      const reserve = this.reserves(st, me, pos, boxes, project === "metal" || site?.finished === "metal");
      for (const o of reserve.options) add(o.key, o.score, o.when, o.action, o.remaining);
      Object.assign(shortages, reserve.shortages);
      nearby.push(...reserve.nearby);
      low.push(...reserve.low);
    }
    if (!options.length && (st.anchored || st.home) && Math.hypot(pos.x - here.x, pos.z - here.z) > 8) {
      add("home", 1, "Return home when finished", { ...pos, mode: "trip", fly: true, reach: 5, label: "Home" });
    }
    // Keep every fresh option ahead of a retry, even a low priority supply run.
    const retry = !options.length && retries.length > 0;
    if (retry) options.push(...retries);
    const best = chooseGoal(options);
    if (!best) {
      const starter = next === "wood" && !site?.finished && memory.barred("wood", now) ? memory.failure("wood") : undefined;
      const words = st.proposal ? "Review engrams to unlock more work"
        : loaded && !p.stock ? "Turn on stocking to unload supplies"
        : loaded && !boxes.length && !p.build ? "No box · Choose Home + storage"
        : loaded && !boxes.length ? starter || st.note || "Need storage to unload supplies"
        : noRoom || loaded && !jobs.stores.free(c, home, 1) ? "Need space in home storage"
        : loaded ? st.note || "Waiting to unload supplies"
        : st.note || (low.length ? "Waiting for supplies or tools" : p.gather ? "Stock ready. Watching for work" : "Watching for work");
      this.ctx.ee.doing(c, words);
      return;
    }
    const top = options.find(o => o.key === best)!;
    // Only comparable shortages justify waiting for advice about travel and byproducts.
    const ranked = options.filter(o => o === top || top.key.startsWith("stock-") && o.key.startsWith("stock-")
      && shortages[o.action.material!]! >= shortages[top.action.material!]! - 2);
    const moment = !retry && ranked.length > 1 && advice ? goalMoment(ranked, {
      has_tools: !missing.length, base: st.site?.finished ? [st.site.finished] : [],
      stores_low: low, next_base_step: project ?? null, shortages, nearby,
      ...(top.score < 40 && { reserve: true, waiting_for: shortage &&
        ["hide", "chitin", "oil", "silica_pearls"].find(k => reg.index.get("core:" + k) === shortage.item) }),
    }) : undefined;
    const suggested = moment && advice?.pick(c, me.pid, moment, "goal", best);
    if (suggested === null) return "thinking";
    const key = chooseGoal(ranked, suggested);
    const candidate = ranked.find(o => o.key === key)!;
    const plan = resolveGoal<string, Assignment>(candidate.key, {
      key: k => k, label: k => k, met: () => false,
      next: k => {
        const option = options.find(o => o.key === k);
        if (!option) return { kind: "stuck", why: "No available task" };
        if (option.action.mode === "settle") {
          const needs = ["empty", "repair", "pick", "hatchet"].filter(tool => options.some(o => o.key === tool));
          if (needs.length) return { kind: "need", wants: needs };
        }
        if (k === "hatchet" && !option.action.target && options.some(o => o.key === "pick")) return { kind: "need", wants: ["pick"] };
        return { kind: "step", step: option.action };
      },
    });
    if (!plan.body) return;
    const selected = options.find(o => o.action === plan.body)!;
    if (!memory.start(selected.key, now, selected.remaining, retry)) return;
    this.initial.set(selected.action, selected.remaining);
    selected.action.auto = selected.key;
    st.stage = next ? NAMES[next] : st.site?.finished ? NAMES[st.site.finished] : "";
    return selected.action;
  }
}
