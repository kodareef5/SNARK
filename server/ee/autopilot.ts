import { JET_CUIRASS } from "../../shared/sim/character.ts";
import { surveyNearby, surveyOnReturn, turnedBack, retracing } from "./atlas.ts";
import { restingPen } from "./mind/pen-detour.ts";
import { rare } from "./pack.ts";
import { workshopBill } from "./round.ts";
import { rankTrips, type Candidate } from "./itinerary.ts";
import { settlements, place } from "./settlement.ts";
import { goals } from "./goals.ts";
import { preference, preferences } from "./guide.ts";
import type { Outing } from "./outings.ts";
import { geography } from "./geography.ts";
// A survivor keeps one commitment until it succeeds, becomes impossible or needs care.
import { PAR, chooseGoal, goalMoment, priority, Progress, resolveGoal } from "../../shared/autopilot/index.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { canon, holds } from "../../shared/sim/alike.ts";
import { FLAG_BLUEPRINT } from "../../shared/sim/items.ts";
import { ENEMY_FOUNDATION, ENEMY_PILLAR } from "../build.ts";
import { placeFree } from "../place.ts";
import { EE_DEFAULTS, type EePolicy } from "../../shared/net/ee.ts";
import type { Client } from "../game.ts";
import type { EntityRecord } from "../records.ts";
import type { Advice } from "./advice.ts";
import { TAME_ITEM } from "./collect.ts";
import type { EeState } from "./ee.ts";
import { found, landLeg, legOver, looked, newSearch, resting, spent, type Search } from "./mind/search.ts";
import type { Tune } from "./mind/tune.ts";
import { swims } from "./deposits.ts";
import { stowable } from "./foraging.ts";
import { JOB_KINDS, SITE_RADIUS, type Jobs, type JobsContext } from "./jobs.ts";
import { freshBatch, spareSlot, type ProductionTask } from "./production.ts";
import { vesselBatch } from "./provisions.ts";
import { shore } from "./senses.ts";
import { siteFor, stageOf } from "./stage.ts";
import { STORAGE_NEAR } from "./storage.ts";
import { wildSource } from "./wildlife.ts";
import type { Assignment } from "./work.ts";

type Context = Pick<JobsContext, "world" | "records" | "items" | "ee"> & { jobs: Jobs; advice?: Advice; tune: Tune };
/** Free slots he keeps at home: in a house still going up, and in a finished one, which also keeps as many as his pack has filled. */
const SPARE_EARLY = 8, SPARE = 16;

type Day = NonNullable<ReturnType<Autopilot["assess"]>>;
type HomeNeeds = ReturnType<Autopilot["homeNeeds"]>;
type StockTrips = ReturnType<Autopilot["stockTrips"]>;

const NAMES = { wood: "Wood 3×3", stone: "Stone 5×5", metal: "Metal 6×6", vault: "Vault room", compound: "Perimeter", outpost: "Gated outpost" };

/**
 * The order of work of a home that runs as a factory. What can be done at home now comes first, since it changes the
 * home at once: the stations before he leaves them for a trip, and the pieces they have made. Then one trip for what
 * the goal nearest to done is short of, the quick ones first, and after a trip a building, so that the home grows
 * between two hunts. Last what later goals and his stores will want.
 *
 * A trip once stood over the stations: two rounds in ninety minutes, the fires out, and twenty ingots left beside
 * thirty thousand ore. And plain gathering was asked for only when nothing else was to do, so he had no stone for two
 * hours while his paste and every wall waited on it.
 */
const ORDER = {
  stations: 83, stationsAgain: 57, station: 82, pieces: 81, arm: 80,
  gather: 78, hunt: 77, wrecks: 76, clams: 75, prey: 74,
  build: 79, buildLater: 64, unload: 78.8, deliver: 82.5, tame: 78.5, tameLater: 63.5,
  huntLater: 63, wrecksLater: 62, preyLater: 61, clamsLater: 60, stow: 59, relay: 58,
} as const;
/** The share of what he can carry from which he unloads before a trip. */
const TRIP_LOAD = 0.5;
/** Free slots of his pack under which he unloads before anything else: an animal's body or a rock fills that many. */
const SLOTS_LEAST = 6;
/** Rounds of the stations in a row, after which whatever else there is to do has a turn first. */
const ROUNDS_MOST = 5;
/** The trips after which a building has its turn. */
const TRIPS = new Set(["trap", "tame", "salvage", "clams", "away", "relay", "scout"]);

/** What only wildlife gives. */
const WILD = ["hide", "chitin", "oil", "silica_pearls"];

const WORKSHOP = [
  ["piece_turret_auto", 2], ["round_advanced_rifle", 200], ["piece_foundation_metal", 12],
  ["electronics", 70], ["polymer", 90], ["paste", 150], ["ingot", 700],
] as const;

/** What the home's industry asks of his settings: to craft, store and build there. */
function industrious(p: EePolicy): boolean {
  return p.stock && p.inventory && p.stores && p.process && p.build && p.expand;
}

export function permitted(a: Assignment, p: EePolicy): boolean {
  if (a.auto === "collection") return p.car && p.inventory && p.stock && p.stores;
  if (a.auto === "street") return p.gather && p.inventory && p.stock && p.stores;
  if (a.auto === "drops") return p.drops && p.inventory && p.stores && p.stock;
  if (a.auto === "survey") return p.gather;
  if (a.auto === "recon") return p.gather && p.expand;
  if (a.auto === "relay") return p.stock && p.stores && p.inventory && p.gather;
  if (a.auto === "clams" || a.auto === "salvage") return industrious(p) && p.gather;
  if (a.auto === "trap" || a.auto === "tame") return industrious(p) && p.gather && p.hunt && p.build;
  if (a.auto?.startsWith("upgrade-")) return p.tools && p.stores && p.inventory && p.process && p.upgrade;
  if (a.task?.mode === "works" || a.task?.mode === "project") return industrious(p);
  switch (a.mode) {
    case "settle": return p.build && (a.tier === "wood" || p.expand && (!!a.project || p.upgrade));
    case "repair": return p.build && p.repair;
    case "storage": return p.build && p.stock && (a.auto !== "extra-vault" || p.expand && p.process && p.stores && p.inventory);
    case "empty": return p.stock && (!a.auto?.startsWith("hunt-") || p.hunt && p.inventory && p.stores);
    case "stock":
      if (a.auto?.startsWith("workshop-")) return industrious(p);
      return p.stock && (a.item === "core:meat_cooked" ? p.inventory && p.process && p.stores && p.food === "auto" : p.gather);
    case "pack": return p.gather;
    case "take": return p.stores && p.inventory;
    case "make": return a.auto === "pantry" ? p.inventory && p.process && p.food !== "off"
      : a.auto === "vessel" ? p.tools && p.stock && p.stores && p.inventory && p.water === "auto"
      : a.target ? p.tools && p.stores : a.task?.slot !== undefined ? p.mend : p.tools;
    case "trip": return a.auto !== "scout" || p.build && p.hunt && p.stores && p.inventory && p.stock;
    default: return false;
  }
}

/** Metres round the spot of prey he went to that he does not go to again for a while. */
const PREY_SPOT = 25;

/** A stage's name: the ladder's, or for a house of the older kind its tier. */
function stageName(key: keyof typeof NAMES, site: EeState["site"]): string {
  return site && !site.progressive && (key === "stone" || key === "metal") ? (key === "stone" ? "Stone" : "Metal") + " house" : NAMES[key];
}

export class Autopilot {
  private readonly surveyed = new WeakMap<EeState,number>();
  private readonly blockedRounds = new WeakMap<EeState, string[]>();
  private readonly bills = new WeakMap<Assignment, string>();
  private readonly nextRound = new WeakMap<EeState, number>();
  /** The rounds of the stations he has gone one after the other, with no other work between them. */
  private readonly rounds = new WeakMap<EeState, number>();
  private readonly history = new WeakMap<EeState, Progress>();
  private readonly ctx: Context;
  private readonly initial = new WeakMap<Assignment, number>();
  /** Those whose last harvest found no room in the pack. */
  private readonly heavy = new WeakSet<EeState>();
  /** What a stage is short of: `lack` more than home and pack held, which makes `count` at the first look after. */
  private readonly needs = new WeakMap<EeState, { key: string; item: number; lack: number; count?: number }>();
  private readonly searches = new WeakMap<EeState, Search>();
  /** Those whose last job was a trip for goods: a building has its turn before the next one. */
  private readonly fetched = new WeakSet<EeState>();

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

  unload(st: EeState): void {
    this.heavy.add(st);
  }

  /** A job he leaves to his stations for now ends as work that came to something, whether or not a piece went down in it. */
  handedOver(a: Assignment): void {
    this.initial.set(a, Infinity);
  }

  retry(st: EeState, key: string): void {
    this.memory(st).gain(key);
  }

  canCollect(st: EeState, job?: Assignment): boolean {
    return !this.memory(st).barred(job?.auto ?? "meals", this.time());
  }

  /** The stage `a` needs `lack` more of an item than home and pack hold. */
  shortage(st: EeState, a: Assignment, item: number, lack: number): void {
    if (a.auto && a.mode === "settle") this.needs.set(st, { key: a.auto, item, lack });
  }

  private search(st: EeState): Search {
    let s = this.searches.get(st);
    if (!s) this.searches.set(st, s = newSearch());
    return s;
  }

  /** Whether prey that gives `name` is in sight and a hunt for it may start. */
  private prey(c: Client, st: EeState, name: string): boolean {
    return !this.memory(st).barred("hunt-" + name, this.time()) &&
      !!this.ctx.ee.care?.canSupply?.(c, this.ctx.world.reg.index.get("core:" + name) ?? 0);
  }

  /** Whether the prey that the leg `a` of his search looks for has come in sight. */
  sights(c: Client, st: EeState, a: Assignment): boolean {
    return !!a.item && this.prey(c, st, a.item.slice(5));
  }

  /** The prey nearest home that gives `item` and that `skip` does not refuse. He knows the land, and where its herds are. */
  private herd(item: string, home: { x: number; z: number }, skip: (x: number, z: number) => boolean): { x: number; z: number } | undefined {
    const { world, records } = this.ctx, { ents, reg } = world;
    const gives = new Set(reg.defs.flatMap((d, kind) => d?.type === "species" && d.drops?.some(q => q.item === item) ? [kind] : []));
    let best: { x: number; z: number } | undefined, least = Infinity;
    for (let e = 0; e < ents.kind.length; e++) {
      if (!gives.has(ents.kind[e]!)) continue;
      const x = ents.x[e]!, z = ents.z[e]!, d = Math.hypot(x - home.x, z - home.z);
      if (d >= least || skip(x, z)) continue;
      const rec = wildSource(world, records, e);
      if (!rec || rec.corpse) continue;
      least = d;
      best = { x, z };
    }
    return best;
  }

  /**
   * The next leg of his search for `name`: to prey he knows of, over land for hide, along the shore for the rest, or over
   * land with no shore left. With `known` he goes only to prey he knows of: he does not roam for what his stations lack.
   */
  private leg(c: Client, st: EeState, me: EntityRecord, home: { x: number; z: number }, name: string, known = false): Assignment | undefined {
    const { world, tune } = this.ctx, { hf, claims, ents } = world, s = this.search(st), far = tune.ScoutFarMetres, now = this.time();
    const unsafe = (x: number, z: number) => !this.ctx.ee.safeTrip(c, x, z, false) ||
      claims.enemyNear(me.team, x, z, ENEMY_FOUNDATION, ENEMY_PILLAR);
    const off = (x: number, z: number) => Math.hypot(x - home.x, z - home.z);
    // The nearest shore to him that he has not looked along, no farther from home than his farthest leg.
    const here = { x: ents.x[c.ent]!, z: ents.z[c.ent]! };
    const dry = (x: number, z: number) => hf.waterAt(x, z) <= hf.heightAt(x, z) + 1;
    const prey = this.herd("core:" + name, home, (x, z) => off(x, z) > tune.PreyFarMetres || !dry(x, z) || looked(s, tune, x, z, now) || unsafe(x, z));
    if (prey) return { ...prey, mode: "trip", reach: 10, fly: true, known: true, item: "core:" + name, label: "Out for " + name };
    if (known) return;
    // He does not swim from one shore to the next: a shore over the water is another day's.
    const coast = name !== "hide" && shore(world, c.ent, here, [], (x, z) => off(x, z) > far || looked(s, tune, x, z, now) || unsafe(x, z) || swims(world, here, { x, z }),
      undefined, far + off(here.x, here.z));
    if (coast) return { x: coast.x, z: coast.z, mode: "trip", reach: 2, fly: false, item: "core:" + name, label: "Shore for " + name };
    // With every shore looked along of late he goes over land. A shore is his to look along again when hours have passed.
    const deep = (x: number, z: number) => hf.waterAt(x, z) > hf.heightAt(x, z) + 0.5;
    const to = landLeg(s, tune, home, (x, z) => {
      if (x < 2 || z < 2 || x >= hf.sizeX - 2 || z >= hf.sizeZ - 2) return false;
      const y = hf.heightAt(x, z), d = off(x, z);
      if (hf.waterTop(x, y, z) >= y || unsafe(x, z) || !placeFree(world, x, y, z, .6, 2)) return false;
      // He does not swim to look: the straight way out from home is no deeper than a wade.
      for (let m = 12; m < d; m += 12) if (deep(home.x + (x - home.x) * m / d, home.z + (z - home.z) * m / d)) return false;
      return true;
    });
    return to && { ...to, mode: "trip", reach: 5, fly: false, item: "core:" + name, label: "Scout for " + name };
  }

  /** What his home's boxes hold, as counts for the log's ledger line. */
  stock(c: Client): string {
    const { jobs, items, ee, world: { reg, ents } } = this.ctx, st = ee.state(c);
    if (!st || c.ent < 0) return "";
    const home = st.home || st.anchored ? { x: st.homeX, z: st.homeZ } : st.site ?? { x: ents.x[c.ent]!, z: ents.z[c.ent]! };
    const boxes = jobs.stores.forHome(c, jobs.stores.list(c, home));
    let free = 0, slots = 0;
    for (const box of boxes) {
      const inv = items.inv(box);
      slots += inv.bag;
      free += inv.bag - inv.used();
    }
    const held = (name: string) => boxes.reduce((n, b) => n + items.inv(b).total(reg.index.get("core:" + name) ?? 0), 0);
    const look = this.ctx.ee.work?.production.industry.last(c), d = look?.deferred;
    const pending = d ? ` deferred=${reg.ids[d.item]} reason=${d.reason} input=${d.input ? reg.ids[d.input] : "-"}` : "";
    return `boxes=${boxes.length} slots=${slots} free=${free} ` +
      ["ore", "ingot", "wood", "thatch", "stone", "gunpowder", "round_pistol", "round_shotgun", "round_advanced_rifle", "silica_pearls", "crystal", "paste", "chitin", "keratin"].map(name => `${name}=${held(name)}`).join(" ") +
      (look ? ` installed=${look.installed ?? 0}` : "") + pending;
  }

  clearApprovals(st: EeState): void {
    for (const f of st.failures ?? []) if (f.why.includes("engram")) this.retry(st, f.key);
  }

  log(st: EeState, key: string, why: string): void {
    const log = st.failures ??= [];
    log.unshift({ key, why, tick: this.ctx.world.tick });
    if (log.length > 8) log.pop();
  }

  /** Whether his home runs as a factory (industry.ts): it stands, and he may craft, store and build there. */
  private industrial(st: EeState, p: EePolicy): boolean {
    return !!st.site?.finished && !st.site.starter && industrious(p);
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
      // A house of the older kind is done when its tier stands. Its own count always has one more box to place, which
      // read as a job that gained nothing.
      if (!site.progressive) return 0;
      const status = this.ctx.ee.work!.production.homestead.status(c, { ...site, project: a.project });
      return status.ready ? 0 : status.missing || 1;
    }
    if (a.mode === "repair") return this.damaged(st);
    if (a.mode === "storage") return -st.boxes.length;
    if (a.mode === "trip") return Math.max(0, Math.hypot(world.ents.x[c.ent]! - a.x, world.ents.z[c.ent]! - a.z) - (a.reach ?? 1) - .5);
    const bag = items.inv(me);
    if (a.auto === "relay") return (a.amount ?? 0) - (a.done ?? 0);
    if (a.mode === "empty") return a.auto?.startsWith("hunt-") ? -(a.done ?? 0) : bag.weight(items.table);
    if (a.task?.mode === "works") return this.ctx.ee.work!.production.industry.left(c, a.task);
    if (a.task?.field || a.task?.link) return Math.max(0, (a.amount ?? 1) - (a.task.made ?? 0));
    if (a.task?.mode === "project") return this.ctx.ee.work!.production.projects.left(c, st);
    if (a.auto?.startsWith("upgrade-")) return bag.total(world.reg.index.get(a.item!)!) ? 0 : 1;
    if (a.task?.worn !== undefined) return bag.item.filter((id, i) => id === a.task?.item && !(bag.flags[i]! & FLAG_BLUEPRINT) && bag.dur[i]! <= a.task!.worn!).length;
    if (a.mode === "make") return a.auto === "vessel" ? -(a.task?.made ?? 0) : jobs.best(me, jobs.kind(a.item === "core:pick" ? "stone" : "wood")!) < 0 ? 1 : 0;
    const id = world.reg.index.get(a.item!) ?? 0;
    if (a.mode === "pack") return -bag.total(id);
    return a.amount! - jobs.stores.list(c, a).reduce((n, box) => n + (box.inv?.total(id) ?? 0), 0);
  }

  finish(c: Client, st: EeState, a: Assignment, reason?: string): void {
    const memory = this.memory(st), key = a.auto!;
    const me = this.ctx.records.byPid.get(c.pid);
    if (!me) return;
    if (key === "recon") this.surveyed.set(st, this.ctx.world.tick);
    if (key === "survey" && !reason) {
      const map = this.ctx.world.mapHash;
      const survey = place(this.ctx.world, "selected-" + Math.round(a.x) + "-" + Math.round(a.z), "reach", a.x, a.z);
      const selection = preference(me, map);
      if (!selection.explore && selection.settle) {
        const old = settlements.list(me);
        if (!old.some(s => s.map === map && s.id === survey.id)) {
          survey.stage = "surveyed";
          if (!settlements.replace(me, [...old, survey])) { st.note = "The list of settlements is full"; return; }
        }
      }
      const rows = preferences.list(me).map(p => {
        if (p.map !== map) return p;
        const done = { ...p };
        if (done.explore) delete done.explore;
        else delete done.settle;
        return done;
      });
      if (preferences.replace(me, rows)) this.ctx.records.dirty.add(me.pid);
    }
    if (key === "scout") {
      const { hf } = this.ctx.world, y = hf.heightAt(a.x, a.z), s = this.search(st);
      // A trip to prey he knew of rules out that spot: another of the herd a hundred metres along is still his to go to.
      legOver(s, !reason, a.fly || hf.waterTop(a.x, y, a.z) > y ? a : undefined, this.time(), a.fly ? PREY_SPOT : undefined);
      // A leg that failed gives its place to the next heading. Only a failure on every heading is a strike.
      if (reason && !spent(s)) return;
    }
    if (!reason && key === "works") this.nextRound.set(st, this.time() + 60_000);
    if (key === "works") this.rounds.set(st, (this.rounds.get(st) ?? 0) + 1);
    else this.rounds.delete(st);
    if (TRIPS.has(key)) this.fetched.add(st);
    else if (key === "project") this.fetched.delete(st);
    // A building that is finished is a gain, and what is then left to build is the next one's: counted together, every
    // building he finished read as work that came to nothing, and he left the next alone for minutes.
    const after = reason || a.mode === "trip" || key === "project" ? 0 : this.left(c, st, a, me);
    // A spare trip comes directly from Mind, outside the candidate list. Its gain counter
    // starts at departure, so a stack already in the pack never counts as a fresh harvest.
    // What was left at the start is not saved. Of a job that went on after the server stopped, what it made itself tells
    // that it came to something: a hunt that brought two hundred keratin home was called fruitless and put off.
    const before = this.initial.get(a) ?? (a.task?.made ? Infinity : key === "away" && a.mode === "pack" ? after + (a.done ?? 0) : after === 0 ? 1 : after);
    const bill = this.bills.get(a);
    if (bill) {
      if (!reason && after < before) this.blockedRounds.delete(st);
      else if (!reason || /no gain|no measurable|no room|blocked|would not|cannot hold/i.test(reason)) {
        const previous = this.blockedRounds.get(st) ?? [];
        this.blockedRounds.set(st, [bill, ...previous.filter(k => k !== bill)].slice(0, 12));
      }
    }
    // A harvest his pack had no room for: he unloads before he gathers again, whatever the pack weighs.
    if (a.mode === "empty") this.heavy.delete(st);
    else if (reason && /carry weight|pack slots/.test(reason)) this.heavy.add(st);
    if (reason && /unsafe|safe way/i.test(reason)) {
      const { world, records } = this.ctx;
      if (TRIPS.has(key) && key !== "away" && st.site && c.ent >= 0) {
        turnedBack(world, records, me, world.ents.x[c.ent]!, world.ents.z[c.ent]!, st.site);
      }
      memory.defer(key, this.time(), this.ctx.tune.DangerRetrySeconds * 1000, reason);
    } else if (reason) memory.strike(key, this.time(), reason);
    else if (memory.settle(key, this.time(), before, after, "No measurable gain") && this.ctx.advice) this.ctx.advice.totals.progress++;
    if (!reason && a.mode === "storage") memory.roomier();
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

  /**
   * His next job. With `last`, nothing else of his is to do, not even a pack to fetch for the home (Mind.spare), and a
   * home that runs as a factory may then look for prey. `pack` finds the place for a pack of the plain goods that press
   * (Industry.pressing, Mind.spare), where that comes next; "waiting" is its word while it looks.
   */
  next(c: Client, st: EeState, last = false, pack?: () => Assignment | "waiting" | undefined, trips: readonly Outing[] = []): Assignment | "thinking" | undefined {
    const day = this.assess(c, st, last, pack, trips);
    if (!day) return;
    const home = this.homeNeeds(day);
    const idle = this.provisions(day, home);
    this.workshop(day, home);
    const stocks = this.stockTrips(day, home);
    this.expeditions(day, idle);
    return this.select(day, home, stocks);
  }

  private assess(c: Client, st: EeState, last: boolean, pack?: () => Assignment | "waiting" | undefined, trips: readonly Outing[] = []) {
    const { world, jobs, records, advice, items } = this.ctx, { ents, reg } = world;
    const me = records.byPid.get(c.pid);
    if (!me || c.ent < 0) return;
    const p = st.policy ?? EE_DEFAULTS, now = this.time(), memory = this.memory(st);
    const here = { x: ents.x[c.ent]!, z: ents.z[c.ent]! };
    const home = st.home || st.anchored ? { x: st.homeX, z: st.homeZ } : st.site ?? here;
    const pos = { x: home.x, z: home.z };
    const options: Candidate[] = [], retries: Candidate[] = [];
    const eligible = (key: string) => {
      // Recovering an unfinished structure resumes at its old coordinates, bypassing the
      // usual search for a source. Leave it intact and come back when the approach clears.
      const pen = st.site?.pen;
      if (pen && key === (pen.tame ? "tame" : "trap") && retracing(world, me, home, pen.w.x, pen.w.z)) return false;
      return !memory.barred(key, now) || memory.retryWeight(key, now) > 0;
    };
    const add = (key: string, score: number, when: string, action: Assignment, remaining?: number) => {
      // The job set aside at a station comes back when it is due, not as a new job.
      if (!permitted({ ...action, auto: key }, p) || st.proposal?.order.auto === key || st.cooking?.auto === key || st.aside?.some(job => job.auto === key)) return;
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
    const boxes = p.stock || p.tools && p.stores ? jobs.stores.forHome(c, jobs.stores.list(c, home)) : [];
    const bag = items.inv(me), limit = me.carryWeight?.[1] ?? Infinity;
    const load = bag.weight(items.table) / limit;
    const projects = this.ctx.ee.work!.production.projects, field = projects.fieldItem(c);
    // With no room for anything he carries a trip to the boxes is wasted: the new box goes up first.
    const pref = preference(me, world.mapHash), keep = pref.keep;
    const paused = (key: string) => goals.list(me).some(g => g.map === world.mapHash && g.key === key && g.priority === "paused");
    const carried = boxes.length ? stowable(reg, JOB_KINDS).filter(id => bag.total(id) && !keep.includes(reg.ids[id]!)) : [];
    // A pack is full by its slots as well as by its weight. Meat and hide of a few hunts once took all but three of
    // forty slots at a tenth of the weight: nothing he went out for had room, and he did nothing else for three hours.
    const cramped = carried.length > 0 && bag.item.subarray(0, bag.bag).reduce((n, item) => n + Number(!item), 0) < SLOTS_LEAST;
    if (load < .3 && !cramped && !projects.harvested(c, field, bag.total(field))) this.heavy.delete(st);
    const valuables = carried.some(id => rare.has(reg.ids[id]!) && boxes.some(b => items.inv(b).room(id, 0, items.table) > 0));
    if (valuables && p.stock && p.stores && p.inventory) {
      add("empty", 99, "Secure valuables before setting out", { ...pos, mode: "empty", label: "Storing valuables" });
    }
    const loaded = projects.returning(c) && load > 0 || load >= .85 || cramped || !bag.item.subarray(0, bag.bag).includes(0) || this.heavy.has(st);
    const fits = boxes.some(b => carried.some(id => items.inv(b).room(id, 0, items.table)));
    if (priority({ danger: false, critical: false, overloaded: loaded, needs: false, working: true }) === "unload" && fits && !options.some(o => o.key === "empty")) {
      add("empty", 100, "Free room before gathering", { ...pos, mode: "empty", label: "Unloading supplies" });
    }
    let next: keyof typeof NAMES | undefined = stageOf(st.site, p);
    const site = st.site, homeBuilder = this.ctx.ee.work!.production.homestead;
    // One look at the home's stations and stock says what its industry can do now, and what it is short of.
    const works = boxes.length && this.industrial(st, p) ? this.ctx.ee.work!.production.industry.plan(c, pos) : undefined;
    // What stands for a material counts as it, here as at the stations: keratin for chitin (shared/sim/alike.ts).
    const supply = (id: number) => boxes.reduce((n, b) => n + holds(reg, items.inv(b), id), holds(reg, bag, id));
    const need = this.needs.get(st);
    if (need) need.count ??= supply(need.item) + need.lack;
    const supplied = need && need.key === next && supply(need.item) >= need.count!;
    if (need && (need.key !== next || supplied)) {
      if (need.key === next) memory.gain(need.key);
      this.needs.delete(st);
    }
    return { c, st, last, pack, trips, world, jobs, advice, items, reg, me, p, now, memory, here, home, pos, options, retries, eligible, add, boxes, bag, load, limit, pref, paused, loaded, fits, next, site, homeBuilder, works, supply, need, supplied };
  }

  private homeNeeds(day: Day) {
    let next: keyof typeof NAMES | undefined = day.next;
    const { c, st, jobs, items, reg, me, p, now, memory, here, pos, eligible, add, boxes, bag, paused, loaded, site, homeBuilder, works, supply, need, supplied } = day;
    if (p.stock && p.build && site?.fr) {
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
      // The next load has to fit, or it is the one that finds the boxes full.
      let packed = 0;
      for (let i = 0; i < bag.bag; i++) packed += Number(bag.item[i] !== 0);
      const low = free < (site.finished && !site.starter ? Math.max(SPARE, packed) : SPARE_EARLY);
      if ((upgrade || low) && homeBuilder.hasShelf(c, site, low)) {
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
    // At home he mends whatever he uses that is mostly spent: tools, bow, blade and armor. For one that is broken in his
    // hotbar or on him he comes home.
    if (p.mend && boxes.length && !loaded) {
      const near = Math.hypot(here.x - pos.x, here.z - pos.z) < 24;
      for (const { task, name, out } of this.ctx.ee.work!.production.gear(c, st.home, st.boxes, pos.x, pos.z)) {
        const item = reg.ids[task.item]!;
        if (near || out) add("mend-" + item.replace(/^.*:/, ""), 88, "Mend worn gear before the next trip", {
          ...pos, mode: "make", task, amount: 1, item, label: "Mending " + name,
        });
      }
    }
    // Make a useful upgrade before another expansion. Never spend materials on a tool already carried or stored, nor the
    // metal that the next goal is short of.
    if (works && !works.next?.lacks.has(reg.index.get("core:ore")!) && !loaded && p.upgrade && p.tools && p.inventory && p.process && p.stores) {
      const smithy = works.stations.get(reg.index.get("core:smithy")!);
      for (const [name, material] of tools) {
        const item = reg.index.get("core:" + name + "_metal"), current = jobs.best(me, jobs.kind(material)!);
        if (!item || current < 0 || bag.total(item)) continue;
        const def = reg.defs[item], held = reg.defs[bag.item[current]!];
        if (def?.type !== "item" || !def.tool || held?.type !== "item" || (held.tool?.power ?? 0) >= def.tool.power) continue;
        const spare = boxes.find(b => b.inv && spareSlot(b.inv, item) >= 0);
        if (!spare) {
          if (!smithy?.some(s => !s.jobs.length) || !def.craft?.needs.every(n => supply(reg.index.get(n.item)!) >= n.count)) continue;
          const quote = this.ctx.ee.work!.production.learning.quote(me, [item], st.engram);
          if (quote.why || quote.ask && (st.engram ?? "auto") !== "auto") continue;
        }
        add("upgrade-" + name, 86, "Upgrade gathering tools", {
          ...pos, mode: "make", item: reg.ids[item]!, amount: 1, target: spare?.pid,
          label: (spare ? "Collecting " : "Making ") + def.label,
        }, 1);
      }
    }
    if (p.build && p.repair && this.damaged(st)) add("repair", 90, "Repair the home before upgrading it", { ...pos, mode: "repair", label: "Repairing home" });
    const project = next, shortage = this.needs.get(st);
    if (site?.progressive && p.build && p.expand && !site.outpost && !shortage &&
        (site.finished === "stone" && next === "metal" && memory.barred("metal", now) ||
         site.finished === "metal" && site.compound && !next)) next = "outpost";
    // A plot does not clear because the retry timer elapsed. Ask the builder without issuing another job.
    if (next && site?.fr && (next === "outpost" || site.progressive && memory.failure(next))) {
      const check = next === "outpost" ? { ...site, project: "outpost" as const } : siteFor(site, next);
      if (homeBuilder.status(c, check).blocked) next = undefined;
    }
    if (next && !paused("house")) {
      const project = next === "compound" || next === "vault" || next === "outpost" ? next : undefined;
      const tier = next === "outpost" ? site!.finished! : next === "wood" || next === "stone" ? next : "metal";
      // Pieces that his stations make he sets down when they are made. He used to make each of them himself, standing by
      // the mortar and then the smithy, and the job failed as often as he asked for it while its chitin was short.
      const house = works?.house?.made && next !== "outpost" ? works.house : undefined;
      if (!house || house.ready > 0) add(next, house ? ORDER.pieces : supplied && next === need?.key ? 89 : st.home || st.site ? 80 : 95, "Make progress on the next home stage", {
        ...pos, mode: "settle", label: stageName(next, site), tier, project,
      });
    }
    return { missing, project, shortage, next };
  }

  private provisions(day: Day, plan: HomeNeeds) {
    const { c, st, world, jobs, items, reg, me, p, now, memory, pos, options, eligible, add, boxes, loaded, site, works, supply } = day;
    const { missing, project, shortage } = plan;
    let idle: (() => Assignment | undefined) | undefined;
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
        const sighted = (name: string, score: number, when: string): boolean => {
          if (!this.prey(c, st, name)) return false;
          add("hunt-" + name, score, when, { ...pos, mode: "empty", item: "core:" + name, label: "Hunting for " + name }, 0);
          return true;
        };
        const wanted = shortage && WILD.find(name => id(name) === shortage.item);
        // What he looks for: the stage's shortage first, then a reserve under its mark.
        let look = wanted && p.build && p.expand && room(wanted) ? wanted : undefined;
        const short = !!look;
        let seen = !!look && sighted(look, 89, "Unblock construction");
        const building = project === "metal" || site?.finished === "metal";
        const needs: Record<string, number> = { hide: building ? 110 : 40, meat: !st.cooking && meals < 6 && p.process && p.food === "auto" ? 6 - meals : 0, chitin: building ? 400 : 20 };
        // What he may range out to look for: the reserves above while they are under their marks.
        const roams = new Set(Object.keys(needs).filter(name => have(name) < needs[name]!));
        // What the stations are short of that only prey gives is hunted for too: hide, chitin, and a trilobite's pearls.
        // For these he goes to prey in sight or prey he knows of, and never walks the land to look: a turret's pearls
        // once cost him most of a day on shores that had none.
        for (const [item, lack] of works?.wild ?? []) {
          const name = reg.ids[item]!.slice("core:".length);
          needs[name] = Math.max(needs[name] ?? 0, have(name) + lack);
          if (name === "chitin" && works?.workshop === "saving") {
            roams.add(name);
            look ??= name;
          }
        }
        for (const [name, target] of Object.entries(needs)) {
          if (seen) break;
          if (have(name) >= target || !room(name)) continue;
          if (name !== "meat") look ??= name;
          seen = sighted(name, 82, "Gather missing supplies from nearby wildlife");
        }
        const search = this.search(st);
        if (seen) found(search);
        // A search has its rounds and its rests, and a rest is kept whatever else there is to do.
        else if (look && !missing.length && !memory.barred("scout", now) && !resting(search, this.ctx.tune, now)) {
          // No prey in sight: he ranges out to look. Only sight can identify prey.
          // The hour's allowance of looking (Activity.searchSpent) holds back a look at the land, and never a trip to
          // prey he knows of: that is a trip for supplies, and what the stations lack waits on it.
          const spent = this.ctx.ee.work!.activity.searchSpent(c);
          const item = look, blind = short || roams.has(item), leg = () => this.leg(c, st, me, pos, item, !blind || spent);
          const trip = short || !blind ? leg() : works?.workshop === "saving" && item === "chitin" ? this.leg(c, st, me, pos, item, true) : undefined;
          if (trip && short) add("scout", 83, "Look for what the build is short of", trip);
          else if (trip) add("scout", works?.next?.lacks.has(id(item)) ? ORDER.prey : ORDER.preyLater, "Go to " + item.replace(/_/g, " ") + " prey he knows of, for what the stations lack", trip);
          else if (blind && !spent) idle = leg;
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
    return idle;
  }

  private workshop(day: Day, plan: HomeNeeds) {
    const { c, st, pack, jobs, items, reg, me, p, now, boxes, pos, options, eligible, add, bag, load, limit, paused, loaded, site, works, supply } = day;
    const { shortage } = plan;
    if (!loaded && !options.length && !works?.workshop && !works?.pad && site?.progressive && site.finished === "metal" && site.vault && site.compound &&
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
    // While a home upgrade is smelting, keep a small bill intact. A well stocked yard can still expand.
    const building = st.aside?.some(a => a.mode === "settle");
    const spare = !building || supply(reg.index.get("core:stone")!) >= 4000 &&
      supply(reg.index.get("core:wood")!) >= 2000 && supply(reg.index.get("core:thatch")!) >= 1000;
    if (works && !loaded && spare) {
      // A real load through an outpost takes precedence over a new gathering trip.
      if (p.gather && site?.works && eligible("relay")) {
        let demand: string[] | undefined;
        for (const w of site.works) {
          if (!w.done || !w.depot || !w.resource) continue;
          // A cached load replaces a mining trip when the home next needs that resource.
          demand ??= this.ctx.ee.work!.production.industry.fetch(c, pos, true);
          if (!demand.includes(w.resource) && !demand.some(material => !material.includes(":") && jobs.supply(material)?.keeps[0] === w.resource)) continue;
          const field = jobs.stores.box(c, w.depot), id = reg.index.get(w.resource);
          if (!field || !id || !field.inv?.total(id) || !this.ctx.ee.safeTrip(c, field.x, field.z, false)) continue;
          const room = Math.max(0, ...boxes.filter(b => b.pid !== field.pid && Math.hypot(b.x - pos.x, b.z - pos.z) <= 54)
            .map(b => items.inv(b).room(id, 0, items.table)));
          const count = Math.min(10000, room, field.inv.total(id), bag.room(id, 0, items.table),
            Math.floor((.8 - load) * limit / (items.table.weight[id] || 1)));
          if (count > 0) add("relay", ORDER.relay, "Bring the outpost load home", {
            ...pos, mode: "take", item: w.resource, target: w.depot, amount: count, label: "Collecting a field load",
          }, count);
          if (count > 0) break;
        }
      }
      // The home's industry: a station the list calls for, then one round of them all. Both name only what can be done now.
      const task = (item: number, amount: number): ProductionTask =>
        ({ mode: "works", item, amount, plan: 0, autopilot: true, home: st.home, stores: st.boxes, anchor: { ...pos } });
      const colonies = this.ctx.ee.work!.production.colonies;
      const field = p.expand && p.build && p.gather && site?.fr && site.finished && !paused("camp") &&
        eligible("camp") && colonies.offer(c, me);
      if (field) {
        const amount = colonies.bill(field).reduce((n, row) => n + row.count, 0);
        add("camp", field.purpose === "reach" ? 87 : field.camp ? 80 : 76,
          field.purpose === "reach" ? "Settle the site you chose" : "Build a workshop on a productive delivery route", {
            ...pos, mode: "make", task: { ...task(reg.index.get("core:template_hammer")!, amount), mode: "project", field: field.id },
            amount, item: "core:template_hammer", label: "Building the field camp", destination: field.ground,
          });
      }
      const links = this.ctx.ee.work!.production.links;
      const pair = p.teleport && p.expand && p.build && site?.finished && eligible("link") && !paused("link") && links.pair(c, me);
      if (pair) {
        const due = links.bill(pair);
        if (links.needsVisit(pair) && due.every(row => supply(row.item) >= row.count)) {
          const item = reg.index.get("core:piece_teleporter_large")!;
          add("link", 86, "Both sites and the complete teleporter kit are ready", {
            ...pos, mode: "make", task: { ...task(item, 6), mode: "project", link: pair[1]!.id },
            amount: 6, item: reg.ids[item]!, label: "Linking the two bases", destination: pair[1]!.link,
          });
        }
      }
      const { build } = works, piece = build && reg.defs[build.piece];
      if (build) {
        add("station", ORDER.station, "Another station makes more at once", {
          ...pos, mode: "make", task: task(build.piece, build.count), amount: build.count, item: reg.ids[build.piece]!,
          label: "Adding a " + (piece?.type === "item" && piece.label || "station"),
        });
      }
      // He tends them when he is home. From further off he comes only for a forge that is out or low, or for a goal: what
      // was ground for the house once lay in the mortar while he went from a building he had finished on to the next trip.
      const stops = works.chores + works.goalSteps;
      // Opening a free slot, dropping a heavy load or collecting a required input changes what he can do.
      const bill = stops ? workshopBill(works) + "#" + bag.used() + "/" + Math.floor(load * 10) : "";
      if (bill && !this.blockedRounds.get(st)?.includes(bill) && (works.chores || now >= (this.nextRound.get(st) ?? 0))) {
        // Its count is the steps of the round, so that his progress reads as theirs. One that only puts goods away waits,
        // unless they are the pieces he is to set down.
        const makes = works.chores > 0 || works.steps.some(s => s.kind !== "move" || s.item === works.house?.item);
        // With enough forges one of them is always low, and a round was always the first thing to do: one home went
        // seventy-six of them in a row and smelted nineteen thousand ingots, while the pearls it lacked lay in the sea.
        const again = (this.rounds.get(st) ?? 0) >= ROUNDS_MOST;
        const order: Assignment = {
          ...pos, mode: "make", task: task(reg.index.get("core:ingot")!, stops), amount: stops,
          item: "core:ingot", label: "Working the stations",
        };
        this.bills.set(order, bill);
        add("works", again ? ORDER.stationsAgain : makes ? ORDER.stations : ORDER.stow, "Keep the stations working", order);
      }
      // What the goal nearest to done is short of. Stone, wood and the like come first: they lie near, and all waits on them.
      const wanted = works.next?.lacks, industry = this.ctx.ee.work!.production.industry;
      if (pack && p.gather && industry.pressing(c, pos).length) {
        add("gather", ORDER.gather, "Fetch the plain goods that the next thing to make waits on", { ...pos, mode: "pack", label: "Gathering" }, 1);
      }
      // What the home builds next, from a plan. A turret for an empty place goes up at once. The rest has its turn when
      // he comes home from a trip, and else after every trip for what the next goal is short of.
      const project = this.ctx.ee.work!.production.projects.offer(c, st), hammer = reg.index.get("core:template_hammer");
      if (project && !paused("project") && hammer && (p.gather || project.key === "foundry") && (project.arm || !works.halted)) {
        const turn = project.arm ? ORDER.arm : !project.spare || this.fetched.has(st) ? ORDER.build : ORDER.buildLater;
        add("project", project.key === "foundry" ? 85 : turn, "Build what the home has room and goods for", {
          ...pos, mode: "make", task: { ...task(hammer, project.left), mode: "project" }, amount: project.left,
          item: "core:template_hammer", label: project.title,
        });
      }
      // What no rock gives him the street's wrecks do: he takes them apart while one with it stands in reach.
      const pearl = reg.index.get("core:silica_pearls")!, pearlBill = works.wild.get(pearl) ?? 0;
      const clam = reg.index.get("core:clam"), { clams } = this.ctx.ee.work!.production;
      // Keep the first hour for the house and tools. Once the first workshop has run for
      // an hour, use a spare voyage to save for electronics even while another bill waits.
      const mature = site?.finished && site.finished !== "wood" &&
        goals.list(me).some(g => g.map === day.world.mapHash && day.world.tick - g.started >= 3600 * TICK_RATE);
      const pearls = Math.max(pearlBill, mature ? clams.reserve(c, pearl) - supply(pearl) : 0);
      if (clam && p.gather && pearls && eligible("clams") && clams.any(c, pos)) {
        const waiting = goals.list(me).some(g => g.map === this.ctx.world.mapHash && g.priority !== "paused" &&
          !g.completed && g.missing.some(([item]) => item === "core:silica_pearls") &&
          this.ctx.world.tick - g.started >= 10 * 60 * TICK_RATE);
        add("clams", waiting ? 87 : !pearlBill || wanted?.has(pearl) ? ORDER.clams : ORDER.clamsLater,
          pearlBill ? "Gather pearls on a coastal route" : "Save pearls for the next electronics order", {
          ...pos, mode: "make", task: task(clam, pearls), amount: pearls, item: "core:clam", label: "Gathering pearls",
          destination: clams.destination(c), packing: 60, risk: .1,
        });
      }
      // Keratin does for chitin, and what gives it stands in every district: he pens one and shoots it (trap.ts). It
      // comes before a flight to a far shore for trilobites, and first of all when the house itself waits on it.
      // He hunts for what the next goal is short of and a quarter over, and then comes home and spends it. For all that
      // every goal will want he once stayed out for twenty minutes while the house stood waiting for thirty-four.
      const chitin = canon(reg, reg.index.get("core:chitin") ?? 0), keratin = reg.index.get("core:keratin");
      const held = shortage && canon(reg, shortage.item) === chitin ? shortage.lack : 0, soon = Math.ceil(1.25 * (wanted?.get(chitin) ?? 0));
      const lack = soon || Math.max(held, works.wild.get(chitin) ?? 0);
      if (keratin && lack && p.gather && p.hunt && p.build && !restingPen(st, "trap", day.world.tick) && eligible("trap") && this.ctx.ee.work!.production.trap.any(c, pos)) {
        add("trap", held ? 88 : soon ? ORDER.hunt : ORDER.huntLater, "Pen what gives keratin and shoot it, for the paste the build waits on", {
          ...pos, mode: "make", task: task(keratin, lack), amount: lack, item: "core:keratin", label: "Trapping for keratin",
        });
      }
      // The animals on his list. Now and then one of them comes before his other trips, or a busy home would never see
      // one; between two of them he goes only when there is nothing nearer to do.
      const tame = reg.index.get(TAME_ITEM), { collector } = this.ctx.ee.work!.production;
      if (tame && p.gather && p.hunt && p.build && !restingPen(st, "tame", day.world.tick) && eligible("tame") && collector.any(c, pos)) {
        add("tame", collector.due(st.site) ? ORDER.tame : ORDER.tameLater, "Tame the best animal on the list and bring it home", {
          ...pos, mode: "make", task: task(tame, 1), amount: 1, item: TAME_ITEM, label: "Taming an animal",
        });
      }
      if (tame && collector.bringing(me)) {
        add("deliver", ORDER.deliver, "Bring the animal in his pack home", { ...pos, mode: "make", task: task(tame, 1), amount: 1, item: TAME_ITEM, label: "Bringing an animal home" });
      }
      const dry = works.scrap.has(pearl) && geography(day.world).dry;
      const scrap = dry ? pearl : works.scrap.keys().next().value;
      if (scrap !== undefined && p.gather && industry.scrap.any(c, pos, new Set(works.scrap.keys()))) {
        const priority = works.powerStock ? 24 : dry ? 82 : [...works.scrap.keys()].some(item => wanted?.has(item)) ? ORDER.wrecks : ORDER.wrecksLater;
        add("salvage", priority, works.powerStock ? "Save pearls for power at the first landing camp" : dry ? "Heavy wrecks supply pearls here" : "Take the street's wrecks apart for what the stations lack", {
          ...pos, mode: "make", task: task(scrap, 1), amount: 1, item: reg.ids[scrap]!, label: dry ? "Salvaging heavy wrecks" : "Salvaging wrecks",
        });
      }
    }
  }

  private stockTrips(day: Day, plan: HomeNeeds) {
    const { c, st, jobs, items, reg, me, p, home, pos, options, add, boxes, bag, load, loaded, fits, site, works } = day;
    const { project } = plan;
    const low: string[] = [], nearby: string[] = [];
    const shortages: Record<string, number> = {};
    let noRoom = false;
    // He sets out light. Heavy he cannot fly, and he once walked home from a hunt two kilometres off.
    if (load >= TRIP_LOAD && fits && options.some(o => TRIPS.has(o.key)) && !options.some(o => o.key === "empty")) {
      add("empty", ORDER.unload, "Set out with a light pack", { ...pos, mode: "empty", label: "Unloading supplies" });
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
        const [first, second] = other.score >= candidate.score ? [other, candidate] : [candidate, other];
        options.splice(options.indexOf(second), 1);
        trips.set(source.node, first);
        if (shortages[second.action.material!]! >= 8) {
          first.when = errand(first.action.material!) + " Also covers a second major shortage of " + second.action.material + ".";
          first.score += .2;
        }
      }
    }
    // Once the basic shelves are full, rotate reserve loads while room remains for new goods. A home that runs as a
    // factory goes out for what its list is short of instead (Mind.spare).
    if (!options.length && !loaded && !works && p.stock && p.gather && boxes.length && jobs.stores.free(c, home, 8)) {
      const reserve = this.reserves(st, me, pos, boxes, project === "metal" || site?.finished === "metal");
      for (const o of reserve.options) add(o.key, o.score, o.when, o.action, o.remaining);
      Object.assign(shortages, reserve.shortages);
      nearby.push(...reserve.nearby);
      low.push(...reserve.low);
    }
    return { low, nearby, shortages, noRoom };
  }

  private expeditions(day: Day, idle?: () => Assignment | undefined) {
    const { c, st, last, trips, p, here, pos, options, retries, add, load, pref, loaded, fits, works } = day;
    if (!loaded && p.inventory && p.stock && p.stores) for (const trip of trips) {
      const leg = { ...pos, mode: "trip" as const, label: trip.label, destination: trip.destination };
      if (trip.collection) {
        const asked = trip.collection === "requested";
        if (p.car) add("collection", asked ? 89 : 56, asked ? "You requested this car" : "A new type of street car is nearby", { ...leg, packing: 25 }, 1);
      } else if (trip.street) {
        const need = works?.wild.has(day.reg.index.get("core:silica_pearls")!);
        const landed = day.world.tick - (this.surveyed.get(st) ?? -Infinity) < 20 * TICK_RATE &&
          Math.hypot(here.x - pos.x, here.z - pos.z) > 150;
        if (p.gather) add("street", landed ? 89 : need || geography(day.world).dry ? 76 : 54,
          landed ? "Check this street before leaving the district" : "Check public street finds on foot", { ...leg, packing: 15 }, 1);
      } else if (p.drops) add("drops", 74, "A supply drop will still be there when I arrive", { ...leg, packing: 12, fly: true }, 1);
    }
    const survey = pref.explore ?? pref.settle;
    if (survey && !loaded && p.gather && this.ctx.ee.safeTrip(c, survey.x, survey.z, false))
      add("survey", 88, pref.explore ? "You asked for a survey" : "Check your second base site", {
        ...survey, mode: "trip", fly: true, label: "Surveying the requested site", reach: 5,
      }, 1);
    // With no other work he looks for prey. A home that runs as a factory first fetches what it is short of (Mind.spare),
    // which is asked only when this gives nothing: so there the look waits for the last call.
    const leg = !options.length && !retries.length && (last || !works) ? idle?.() : undefined;
    if (leg) add("scout", 2, "Look for prey while nothing else is to do", leg);
    // A home that runs as a factory is all of its yard: among his boxes and stations he is home, and does not walk
    // back to the first box after every round.
    if (!options.length && (st.anchored || st.home) && Math.hypot(pos.x - here.x, pos.z - here.z) > (works ? STORAGE_NEAR : 8)) {
      const { world, me } = day;
      const spot = !loaded && load < .3 && p.gather && !st.note &&
        world.tick - (this.surveyed.get(st) ?? -Infinity) > 20 * 60 * TICK_RATE &&
        surveyOnReturn(world, me, here, pos, (x,z) => this.ctx.ee.safeTrip(c,x,z,false));
      if (spot) add("recon", 2, "Visit new ground on the way home", {
        ...spot, mode: "trip", fly: true, reach: 6, label: "Charting the way home",
      });
      add("home", 1, "Return home when finished", { ...pos, mode: "trip", fly: true, reach: 5, label: "Home" });
    }
    // This is the last pass, after even the station supply list has found no work.
    // Keep long journeys out of the starter hour and never send a loaded pack exploring.
    if (last && !options.length && !retries.length && !survey && !loaded && (load < .3 || fits) && p.gather && p.expand &&
        p.suit && day.world.ents.jetGear[c.ent]! & JET_CUIRASS && works && st.site?.finished && st.site.finished !== "wood" &&
        !st.cooking && !st.aside?.length && !st.proposal && Math.hypot(here.x - pos.x, here.z - pos.z) <= STORAGE_NEAR &&
        day.world.tick - (this.surveyed.get(st) ?? -Infinity) > 300 * TICK_RATE &&
        goals.list(day.me).some(g => g.map === day.world.mapHash && !g.completed && g.priority !== "paused" &&
          g.missing.length && day.world.tick - g.started >= 3600 * TICK_RATE)) {
      if (load >= .3) {
        add("empty", 100, "Store supplies before scouting", { ...pos, mode: "empty", label: "Unloading supplies" });
        return;
      }
      const post = p.stores && p.stock && p.inventory ? geography(day.world).mailboxes : [];
      const spot = surveyNearby(day.world, day.me, pos, (x, z) => this.ctx.ee.safeTrip(c, x, z, false) &&
        !day.world.claims.enemyNear(day.me.team, x, z, ENEMY_FOUNDATION, ENEMY_PILLAR), post);
      if (spot) add("recon", 2, "A project is waiting for supplies. Scout new ground while the workshop waits", {
        ...spot, mode: "trip", fly: true, reach: 6, label: "Scouting a new district",
      });
      else this.surveyed.set(st, day.world.tick);
    }
    // With nothing else to do he stores a pack half full or more, and the next gather starts light.
    if (!options.length && !retries.length && load >= .5 && fits) {
      add("empty", 100, "Store supplies while nothing else is to do", { ...pos, mode: "empty", label: "Unloading supplies" });
    }
  }

  private select(day: Day, planAtHome: HomeNeeds, stocks: StockTrips) {
    const { c, st, pack, world, jobs, advice, reg, me, p, now, memory, here, home, pos, options, retries, boxes, loaded, site, works } = day;
    const { missing, project, shortage, next } = planAtHome;
    const { low, nearby, shortages, noRoom } = stocks;
    // Keep every fresh option ahead of a retry, even a low priority supply run.
    const retry = !options.length && retries.length > 0;
    if (retry) options.push(...retries);
    rankTrips(world, me, here, pos, options, p.suit || p.fly);
    let best = chooseGoal(options);
    if (pack && best === "gather") {
      const load = pack();
      if (load) return load === "waiting" ? "thinking" : load;
      // There is none to be had in reach: he goes on to what comes after it.
      options.splice(options.findIndex(o => o.key === best), 1);
      best = chooseGoal(options);
    }
    if (!best) {
      const starter = next === "wood" && !site?.finished && memory.barred("wood", now) ? memory.failure("wood") : undefined;
      const words = st.proposal ? "Review engrams to unlock more work"
        : loaded && !p.stock ? "Turn on stocking to unload supplies"
        : loaded && !boxes.length && !p.build ? "No box · Choose Home + storage"
        : loaded && !boxes.length ? starter || st.note || "Need storage to unload supplies"
        : noRoom || loaded && !jobs.stores.free(c, home, 1) ? "Need space in home storage"
        : loaded ? st.note || "Waiting to unload supplies"
        : st.note || (low.length ? "Waiting for supplies or tools" : works ? this.ctx.ee.work!.production.industry.words(works, true)
          : p.gather ? "Stock ready. Watching for work" : "Watching for work");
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
        WILD.find(k => reg.index.get("core:" + k) === shortage.item) }),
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
    const route = selected.estimate;
    st.decision = route ? selected.when + " · about " + Math.ceil(route.minutes) + " min round trip" : selected.when;
    st.stage = next ? stageName(next, st.site) : st.site?.finished ? stageName(st.site.finished, st.site) : "";
    return selected.action;
  }
}
