import { JET_CUIRASS } from "../../shared/sim/character.ts";
import { surveyNearby, surveyOnReturn, turnedBack, retracing } from "./atlas.ts";
import { rare } from "./pack.ts";
import { compare, prerequisite, type Purpose } from "./agenda.ts";
import { workshopReceipts } from "./round.ts";
import { productionOffers } from "./offers.ts";
import { rankTrips, type Candidate } from "./itinerary.ts";
import { settlements, place } from "./settlement.ts";
import { goals } from "./goals.ts";
import { preference, preferences } from "./guide.ts";
import type { Outing } from "./outings.ts";
import { geography } from "./geography.ts";
// A survivor keeps one commitment until it succeeds, becomes impossible or needs care.
import { PAR, goalMoment, priority, Progress } from "../../shared/autopilot/index.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { improvements } from "./programme.ts";
import { recordVisit, type Voyage } from "./voyage.ts";
import { holds } from "../../shared/sim/alike.ts";
import { FLAG_BLUEPRINT } from "../../shared/sim/items.ts";
import { ENEMY_FOUNDATION, ENEMY_PILLAR } from "../build.ts";
import { placeFree } from "../place.ts";
import { EE_DEFAULTS, type EePolicy } from "../../shared/net/ee.ts";
import type { Client } from "../game.ts";
import type { EntityRecord } from "../records.ts";
import type { Advice } from "./advice.ts";
import { preyReach, type EeState } from "./ee.ts";
import { found, landLeg, legOver, looked, newSearch, resting, spent, type Search } from "./mind/search.ts";
import type { Tune } from "./mind/tune.ts";
import { swims } from "./deposits.ts";
import { stowable } from "./foraging.ts";
import { CHESTS_OVER, CHESTS_WORTH, FORGES, VAULT } from "./consolidate.ts";
import { emptyBall, roomFor, spares, type Spare } from "./kit.ts";
import { JOB_KINDS, SITE_RADIUS, type Jobs, type JobsContext } from "./jobs.ts";
import { freshBatch, spareSlot } from "./production.ts";
import { vesselBatch } from "./provisions.ts";
import { shore } from "./senses.ts";
import { siteFor, stageOf } from "./stage.ts";
import { STORAGE_NEAR } from "./storage.ts";
import { wildSource } from "./wildlife.ts";
import type { Assignment } from "./work.ts";

export type Context = Pick<JobsContext, "world" | "records" | "items" | "ee" | "led"> & { jobs: Jobs; advice?: Advice; tune: Tune };
/** Free slots he keeps at home: in a house still going up, and in a finished one, which also keeps as many as his pack has filled. */
const SPARE_EARLY = 8, SPARE = 16;

export type Day = NonNullable<ReturnType<Autopilot["assess"]>>;
export type HomeNeeds = ReturnType<Autopilot["homeNeeds"]>;
type StockTrips = ReturnType<Autopilot["stockTrips"]>;

const NAMES = { wood: "Wood 3×3", stone: "Stone 5×5", metal: "Metal 6×6", vault: "Vault room", compound: "Perimeter", outpost: "Gated outpost", tek: "Tek hall" };

/** The share of what he can carry from which he unloads before a trip. */
const TRIP_LOAD = 0.5;
/** Free slots of his pack under which he unloads before anything else: an animal's body or a rock fills that many. */
const SLOTS_LEAST = 6;
/** The trips after which a building has its turn. */
const TRIPS = new Set(["trap", "tame", "salvage", "clams", "away", "relay", "scout"]);

/** What only wildlife gives. */
const WILD = ["hide", "chitin", "oil", "silica_pearls"];

/** What the home's industry asks of his settings: to craft, store and build there. */
function industrious(p: EePolicy): boolean {
  return p.stock && p.inventory && p.stores && p.process && p.build && p.expand;
}

export function permitted(a: Assignment, p: EePolicy): boolean {
  if (a.auto === "collection") return (p.collect || !!a.asked) && p.inventory && p.stock && p.stores;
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
    case "storage": return p.build && p.stock && (a.auto !== "extra-vault" && !a.auto?.startsWith("tek-") || p.expand && p.process && p.stores && p.inventory);
    case "sort": return (a.auto === "consolidate" || a.auto === "retire-forges") && industrious(p);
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
  private readonly beforeBuild = new WeakMap<Assignment, number>();
  private readonly milestones = new WeakMap<EeState, Set<string>>();
  private readonly departed = new WeakMap<Assignment, { tick: number; counts: number[] }>();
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

  /** Those who have been away since they last put their things away, or whose player had the body until now. */
  private readonly away = new WeakSet<EeState>();

  returned(st: EeState): void {
    this.away.add(st);
  }

  /** Follows him about: once he has left home, what he has on him is looked through when he is back. */
  watch(c: Client, st: EeState): void {
    const { ents } = this.ctx.world;
    if ((st.home || st.anchored) && c.ent >= 0 && Math.hypot(ents.x[c.ent]! - st.homeX, ents.z[c.ent]! - st.homeZ) > STORAGE_NEAR) this.away.add(st);
  }

  /** What he has on him that is not of his kit, as far as his player lets him at the pack. */
  private extra(me: EntityRecord, st: EeState): Spare[] {
    const { world, items } = this.ctx, p = st.policy ?? EE_DEFAULTS;
    return spares(world, items.table, me, items.inv(me), preference(me, world.mapHash).keep,
      p.stores && p.inventory ? undefined : new Set(stowable(world.reg, JOB_KINDS)));
  }

  /** Whether he still carries what is not of his kit. */
  encumbered(c: Client, st: EeState): boolean {
    const me = this.ctx.records.byPid.get(c.pid);
    return !!me && this.extra(me, st).length > 0;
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
    const reach = preyReach(world, tune, c, st);
    const prey = this.herd("core:" + name, home, (x, z) => off(x, z) > reach || !dry(x, z) || looked(s, tune, x, z, now) || unsafe(x, z));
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
    // Every chest he takes down is one of his boxes the fewer.
    if (a.mode === "sort") return st.boxes.length;
    if (a.mode === "trip") return Math.max(0, Math.hypot(world.ents.x[c.ent]! - a.x, world.ents.z[c.ent]! - a.z) - (a.reach ?? 1) - .5);
    const bag = items.inv(me);
    if (a.auto === "relay") return (a.amount ?? 0) - (a.done ?? 0);
    if (a.mode === "empty") return a.auto?.startsWith("hunt-") ? -(a.done ?? 0) : this.extra(me, st).reduce((n, s) => n + s.count, 0);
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

  private cargo(c: Client, me: EntityRecord, home: Assignment, route: Voyage): number[] {
    const { jobs, items, world: { reg } } = this.ctx;
    const holders = [me, ...jobs.stores.forHome(c, jobs.stores.list(c, home))];
    return route.want.map(([item]) =>
      holders.reduce((n, holder) => n + holds(reg, items.inv(holder), reg.index.get(item)!), 0));
  }

  /**
   * Books what a trip gave since he set out, and returns it: undefined where the job was no trip. What he carries counts
   * wherever he stands, for a trip cut short with a full pack came to something, and the district it was in did pay.
   */
  private arrival(c: Client, me: EntityRecord, a: Assignment, reason?: string): number | undefined {
    const route = a.voyage, start = this.departed.get(a);
    if (!route || !start || c.ent < 0) return;
    this.departed.delete(a);
    const { world, records, ee } = this.ctx, { x, z } = world.ents;
    const seconds = (world.tick - start.tick) / TICK_RATE;
    const home = Math.hypot(x[c.ent]! - a.x, z[c.ent]! - a.z) <= STORAGE_NEAR;
    const counts = this.cargo(c, me, a, route);
    let gained = 0;
    for (const [i, [name, wanted]] of route.want.entries()) {
      const got = Math.max(0, counts[i]! - start.counts[i]!);
      gained += got;
      if (i && !got) continue;
      const state = got ? "success" : reason || !home ? "access" : "empty";
      recordVisit(world, records, me, route.where, a.auto!, name, got, seconds, state);
      ee.work!.activity.voyage(c, a.auto!, a.intent?.project ?? a.auto!, name, got, wanted, seconds, state);
    }
    return gained;
  }

  /**
   * A threat stopped a trip's walk out there: the place is kept now, where he stands (atlas.ts turnedBack), and the next
   * trip does not go the same way to the same place for an hour. Kept when it happens, not when the job ends: the trap
   * walks him home before it fails, and booked at home it kept nothing. Miami, 2026-12-19: the one trike in reach stood
   * by a rex, and he flew the two kilometres to it and back every thirteen minutes for eight hours.
   */
  turnedAway(c: Client, st: EeState, a: Assignment | undefined): void {
    const me = this.ctx.records.byPid.get(c.pid), { world, records } = this.ctx;
    if (!me || !a?.auto || !TRIPS.has(a.auto) || a.auto === "away" || !st.site || c.ent < 0) return;
    turnedBack(world, records, me, world.ents.x[c.ent]!, world.ents.z[c.ent]!, st.site);
  }

  finish(c: Client, st: EeState, a: Assignment, reason?: string): void {
    const memory = this.memory(st), key = a.auto!;
    const me = this.ctx.records.byPid.get(c.pid);
    if (!me) return;
    const gained = this.arrival(c, me, a, reason);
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
    if (!reason && key === "works") {
      const due = this.ctx.ee.work!.production.industry.last(c)?.readyAt;
      this.nextRound.set(st, due ? Math.min(this.time() + 90_000, due * 1000 / TICK_RATE) : this.time() + 60_000);
    }
    if (key === "works") this.rounds.set(st, (this.rounds.get(st) ?? 0) + 1);
    else this.rounds.delete(st);
    if (TRIPS.has(key)) this.fetched.add(st);
    else if (key === "project") this.fetched.delete(st);
    // A building that is finished is a gain, and what is then left to build is the next one's: counted together, every
    // building he finished read as work that came to nothing, and he left the next alone for minutes.
    // A trip is judged by what it brought. What the home is short of grows while he is away, and 700 crystal in one trip
    // were once called no gain.
    const trip = gained !== undefined;
    const after = reason || trip || a.mode === "trip" || key === "project" ? 0 : this.left(c, st, a, me);
    // A spare trip comes directly from Mind, outside the candidate list. Its gain counter
    // starts at departure, so a stack already in the pack never counts as a fresh harvest.
    // What was left at the start is not saved. Of a job that went on after the server stopped, what it made itself tells
    // that it came to something: a hunt that brought two hundred keratin home was called fruitless and put off.
    const before = trip ? gained : this.initial.get(a) ?? (a.task?.made ? Infinity : key === "away" && a.mode === "pack" ? after + (a.done ?? 0) : after === 0 ? 1 : after);
    const bill = this.bills.get(a);
    if (bill) {
      if (reason ? !gained && /no gain|no measurable|no room|blocked|would not|cannot hold|no way/i.test(reason) : after >= before) {
        const previous = this.blockedRounds.get(st) ?? [];
        this.blockedRounds.set(st, [bill, ...previous.filter(k => k !== bill)].slice(0, 12));
      }
    }
    const intent = a.intent;
    const receipts = a.task && workshopReceipts.get(a.task);
    if (receipts) for (const [item, amount] of receipts)
      this.ctx.ee.work!.activity.advance(c, intent?.project ?? "works", "input", this.ctx.world.reg.ids[item], amount);
    if (intent && !a.voyage && !reason && after < before && key !== "works" && a.mode !== "trip" && a.mode !== "empty") {
      const built = this.ctx.ee.work!.activity.built(c);
      const count = intent.result === "build" ? built - (this.beforeBuild.get(a) ?? built)
        : Math.max(0, Math.floor(Number.isFinite(before) ? before - after : a.task?.made ?? 0));
      if (count) this.ctx.ee.work!.activity.advance(c, intent.project, intent.result, intent.item, count);
    }
    // A harvest his pack had no room for: he unloads before he gathers again, whatever the pack weighs.
    if (a.mode === "empty") {
      this.heavy.delete(st);
      if (key === "empty") this.away.delete(st);
    }
    else if (reason && /carry weight|pack slots/.test(reason)) this.heavy.add(st);
    if (reason && /unsafe|safe way/i.test(reason)) {
      const { world, records } = this.ctx;
      if (TRIPS.has(key) && key !== "away" && st.site && c.ent >= 0) {
        turnedBack(world, records, me, world.ents.x[c.ent]!, world.ents.z[c.ent]!, st.site);
      }
      memory.defer(key, this.time(), this.ctx.tune.DangerRetrySeconds * 1000, reason);
    } else if (reason && gained) memory.gain(key);
    else if (reason) memory.strike(key, this.time(), reason);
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
      const action: Assignment = {
        ...pos, mode: "stock", label: "Building a reserve of " + material, item: reg.ids[id]!, material, amount: Math.min(10000, held + 1000),
      };
      options.push({ key, when: use, purpose: "reserve", shortage: missing, distance: source.distance, action, remaining: action.amount! - held });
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
    productionOffers(day, home, this.ctx, {
      blockedRounds: this.blockedRounds, bills: this.bills, nextRound: this.nextRound, rounds: this.rounds, fetched: this.fetched,
    });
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
    const add = (key: string, purpose: Purpose, when: string, action: Assignment, remaining?: number) => {
      // The job set aside at a station comes back when it is due, not as a new job.
      if (!permitted({ ...action, auto: key }, p) || st.proposal?.order.auto === key || st.cooking?.auto === key || st.aside?.some(job => job.auto === key)) return;
      const weight = memory.barred(key, now) ? memory.retryWeight(key, now) : 1;
      if (!weight) return;
      const override = this.ctx.tune.score(key, NaN);
      const candidate: Candidate = { key, purpose, retry: weight, override: Number.isFinite(override) ? override : undefined, when, action, remaining: remaining ?? this.left(c, st, action, me) };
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
    const pref = preference(me, world.mapHash);
    if (st.active && st.site?.finished) {
      const before = this.milestones.get(st), built = improvements(world, me, st, pid => !!records.byPid.get(pid)?.fire);
      if (before) for (const key of built) if (!before.has(key)) this.ctx.ee.work!.activity.milestone(c, key);
      this.milestones.set(st, built);
    }
    const paused = (key: string) => goals.list(me).some(g => g.map === world.mapHash && g.key === key && g.priority === "paused");
    const extra = boxes.length ? this.extra(me, st) : [], goods = new Set(stowable(reg, JOB_KINDS));
    const carried = extra.filter(s => goods.has(s.item)).map(s => s.item);
    const fitting = (s: Spare) => boxes.some(b => roomFor(items.inv(b), items.table, bag, s.slot) > 0);
    // A pack is full by its slots as well as by its weight. Meat and hide of a few hunts once took all but three of
    // forty slots at a tenth of the weight: nothing he went out for had room, and he did nothing else for three hours.
    const cramped = extra.some(s => s.slot < bag.bag) && bag.item.subarray(0, bag.bag).reduce((n, item) => n + Number(!item), 0) < SLOTS_LEAST;
    if (load < .3 && !cramped && !projects.harvested(c, field, bag.total(field))) this.heavy.delete(st);
    const valuables = carried.some(id => rare.has(reg.ids[id]!) && boxes.some(b => items.inv(b).room(id, 0, items.table) > 0));
    if (valuables && p.stock && p.stores && p.inventory) {
      add("empty", "recover", "Secure valuables before setting out", { ...pos, mode: "empty", label: "Storing valuables" });
    }
    const loaded = projects.returning(c) && load > 0 || load >= .85 || cramped || !bag.item.subarray(0, bag.bag).includes(0) || this.heavy.has(st);
    const fits = extra.some(s => s.slot < bag.bag && fitting(s));
    // Home from anywhere he puts away all that is not of his kit, once: what a job of his at home leaves in the pack is
    // that job's, and the two would take it in and out of the box in turns.
    if (this.away.has(st) && boxes.length && Math.hypot(here.x - home.x, here.z - home.z) <= STORAGE_NEAR) {
      const ball = p.collect && p.stores && p.inventory && !emptyBall(world, bag) && !!this.ctx.ee.work!.production.ballAt(c, { mode: "make", item: 0, amount: 0, plan: 0, anchor: home });
      if (!ball && !extra.some(fitting)) this.away.delete(st);
      else if (!options.some(o => o.key === "empty")) {
        add("empty", "recover", "Put the finds away and travel light", { ...pos, mode: "empty", label: "Putting things away" },
          extra.reduce((n, s) => n + s.count, Number(ball)));
      }
    }
    if (priority({ danger: false, critical: false, overloaded: loaded, needs: false, working: true }) === "unload" && fits && !options.some(o => o.key === "empty")) {
      add("empty", "recover", "Free room before gathering", { ...pos, mode: "empty", label: "Unloading supplies" });
    }
    let next: keyof typeof NAMES | undefined = stageOf(st.site, p, !!st.site && this.ctx.ee.work!.production.projects.tekHome(c, st.site));
    const site = st.site, homeBuilder = this.ctx.ee.work!.production.homestead;
    // One look at the home's stations and stock says what its industry can do now, and what it is short of.
    const works = boxes.length && this.industrial(st, p) ? this.ctx.ee.work!.production.industry.plan(c, pos) : undefined;
    // What stands for a material counts as it, here as at the stations: keratin for chitin (shared/sim/alike.ts).
    const supply = (id: number) => boxes.reduce((n, b) => n + holds(reg, items.inv(b), id), holds(reg, bag, id));
    const need = this.needs.get(st);
    if (need) need.count ??= supply(need.item) + need.lack;
    const supplied = need && need.key === next && supply(need.item) >= need.count!;
    if (need && (need.key !== next || supplied)) {
      if (need.key === next) {
        memory.gain(need.key);
        this.ctx.ee.work!.activity.advance(c, need.key, "supplied", reg.ids[need.item], need.lack);
      }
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
      const consolidator = this.ctx.ee.work!.production.consolidator, storage = consolidator.look(c, site, st.home, pos);
      if ((free < 32 || storage.over >= CHESTS_OVER) && site.finished === "metal" && site.vault && boxes.some(b => b.pid === site.vault) &&
          p.expand && p.process && p.inventory && p.stores && !loaded && eligible("extra-vault")) {
        const vault = reg.pieceItem[reg.index.get("core:vault")!]!, def = reg.defs[vault];
        const funded = supply(vault) || def?.type === "item" && def.craft?.needs.every(n => supply(reg.index.get(n.item)!) >= n.count);
        if (funded && homeBuilder.hasVaultSpace(c, site)) {
          add("extra-vault", "prerequisite", "Expand the vault room", { ...pos, mode: "storage", label: "Adding a vault" });
        }
      }
      // Tek stores, once the industry list has made one (industry.ts): a dedicated box for each bulk thing that fills a
      // dozen chests and more, and a Tek vault for what the chests still hold. Their goods follow (Stores.gather).
      if (site.finished === "metal" && p.expand && p.process && p.inventory && p.stores && !loaded) {
        const { stores } = jobs;
        for (const [key, name, wanted] of [["tek-store", "core:tek_dedicated_storage", () => stores.unserved(c).length > 0],
          ["tek-vault", "core:tek_vault", () => true]] as const) {
          const kind = reg.index.get(name), piece = kind && reg.pieceItem[kind];
          if (!kind || !piece || !supply(piece) || !eligible(key) || !wanted() || !homeBuilder.hasTekRoom(c, site, kind)) continue;
          add(key, "prerequisite", key === "tek-store" ? "Give a bulk thing a box of its own" : "Add a Tek vault for what the chests hold",
            { ...pos, mode: "storage", label: key === "tek-store" ? "Setting up Tek storage" : "Adding a Tek vault" });
        }
      }
      // A Tek forge alight smelts for the small forges: they come down as their last loads are done.
      if (!loaded && eligible("retire-forges") && consolidator.forges(c, me, pos).length) {
        add("retire-forges", "optional", "The Tek forge smelts for the small ones", { ...pos, mode: "sort", material: FORGES, label: "Taking the small forges down" });
      }
      // Many chests with little in them, and a vault with the room: one walk the fewer for every thing he fetches.
      if (storage.chests.length >= CHESTS_WORTH && !loaded) {
        add("consolidate", "optional", "Bring the chests' goods into the vault", { ...pos, mode: "sort", material: VAULT, label: "Moving the chests into the vault" });
      }
      // The next load has to fit, or it is the one that finds the boxes full.
      let packed = 0;
      for (let i = 0; i < bag.bag; i++) packed += Number(bag.item[i] !== 0);
      const low = free < (site.finished && !site.starter ? Math.max(SPARE, packed) : SPARE_EARLY);
      if ((upgrade || low) && homeBuilder.hasShelf(c, site, low)) {
        add("storage", "prerequisite", "Add storage before the last slots fill", { ...pos, mode: "storage", label: "Adding storage" });
      }
    }
    if (p.build && site?.progressive && site.finished && p.repair && site.finished === site.tier) {
      // A failed extension must not turn into a permanent repair of the main house.
      // The hall under way is its own stage: a gap in it is the next piece of the hall, not a repair to the metal house.
      if (!homeBuilder.status(c, { ...site, project: undefined }).ready) next = site.hall ? "tek" : site.tier;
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
        add(name, "prerequisite", "Take a spare gathering tool from home", {
          ...pos, mode: "make", target: spare.pid, amount: 1, item: reg.ids[item]!, label: "Collecting a " + name,
        });
      } else if (p.mend || p.tools) {
        const task = this.ctx.ee.work!.production.tool(c, jobs.kind(kind)!, st.home, st.boxes, pos.x, pos.z);
        if (task) add(name, "prerequisite", "Restore a missing gathering tool", {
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
        if (near || out) add("mend-" + item.replace(/^.*:/, ""), "prerequisite", "Mend worn gear before the next trip", {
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
        add("upgrade-" + name, "prerequisite", "Upgrade gathering tools", {
          ...pos, mode: "make", item: reg.ids[item]!, amount: 1, target: spare?.pid,
          label: (spare ? "Collecting " : "Making ") + def.label,
        }, 1);
      }
    }
    if (p.build && p.repair && this.damaged(st)) add("repair", "prerequisite", "Repair the home before upgrading it", { ...pos, mode: "repair", label: "Repairing home" });
    const project = next, shortage = this.needs.get(st);
    if (site?.progressive && p.build && p.expand && !site.outpost && !shortage &&
        (site.finished === "stone" && next === "metal" && memory.barred("metal", now) ||
         site.finished === "metal" && site.compound && !next)) next = "outpost";
    // A plot does not clear because the retry timer elapsed. Ask the builder without issuing another job.
    if (next && site?.fr && (next === "outpost" || site.progressive && memory.failure(next))) {
      const check = next === "outpost" ? { ...site, project: "outpost" as const } : siteFor(site, next);
      if (homeBuilder.status(c, check).blocked) next = undefined;
    }
    if (next && !paused("house") && (supplied || need?.key !== next)) {
      const project = next === "compound" || next === "vault" || next === "outpost" || next === "tek" ? next : undefined;
      const tier = next === "outpost" ? site!.finished! : next === "wood" || next === "stone" ? next : "metal";
      // Pieces that his stations make he sets down when they are made. He used to make each of them himself, standing by
      // the mortar and then the smithy, and the job failed as often as he asked for it while its chitin was short.
      const house = works?.house?.made && next !== "outpost" ? works.house : undefined;
      if (!house || house.ready > 0) add(next, supplied || !site?.finished ? "prerequisite" : "finish", "Make progress on the next home stage", {
        ...pos, mode: "settle", label: stageName(next, site), tier, project,
      });
    }
    return { missing, project, shortage, next };
  }

  private provisions(day: Day, plan: HomeNeeds) {
    const { c, st, world, jobs, items, reg, me, p, now, memory, pos, options, eligible, add, boxes, loaded, site, works, supply } = day;
    const { missing, project, shortage } = plan;
    let idle: (() => Assignment | undefined) | undefined;
    if (!loaded && boxes.length && p.stock && p.inventory && p.stores && !options.some(o => o.purpose === "recover" || o.purpose === "survive")) {
      const id = (name: string) => reg.index.get("core:" + name)!;
      const stored = (name: string) => boxes.reduce((n, b) => n + items.inv(b).total(id(name)), 0);
      const have = (name: string) => supply(id(name));
      const room = (name: string) => boxes.some(b => items.inv(b).room(id(name), 0, items.table));
      const kitchen = this.ctx.ee.work!.production;
      if (p.tools && p.water === "auto" && eligible("vessel")) {
        const vessel = vesselBatch(world, me, boxes, kitchen.learning);
        if (vessel) add("vessel", "prerequisite", "Carry water and keep filled spares at home", {
          ...pos, mode: "make", item: vessel.item, amount: vessel.amount,
          label: "Making " + vessel.amount + (vessel.item === "core:waterskin" ? " waterskin" : " water jar") + (vessel.amount > 1 ? "s" : ""),
        }, 0);
      }
      const meals = stored("meat_cooked"), raw = have("meat");
      if (!st.cooking && p.process && p.food === "auto" && raw && meals < 6 && room("meat_cooked") &&
          kitchen.stationFor(c, pos, id("meat_cooked"))) {
        const batch = Math.min(raw, freshBatch(this.ctx, id("meat")));
        add("meals", "prerequisite", "Cook fresh meat and save meals for later", {
          ...pos, mode: "stock", label: "Cooking " + batch + " for the pantry", item: "core:meat_cooked", amount: meals + batch,
        });
      }
      if (p.hunt && !options.some(o => o.purpose === "prerequisite")) {
        const sighted = (name: string, purpose: Purpose, when: string): boolean => {
          if (!this.prey(c, st, name)) return false;
          add("hunt-" + name, purpose, when, { ...pos, mode: "empty", item: "core:" + name, label: "Hunting for " + name }, 0);
          return true;
        };
        const wanted = shortage && WILD.find(name => id(name) === shortage.item);
        // What he looks for: the stage's shortage first, then a reserve under its mark.
        let look = wanted && p.build && p.expand && room(wanted) ? wanted : undefined;
        const short = !!look;
        let seen = !!look && sighted(look, "prerequisite", "Unblock construction");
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
          seen = sighted(name, "supply", "Gather missing supplies from nearby wildlife");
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
          if (trip && short) add("scout", "prerequisite", "Look for what the build is short of", trip);
          else if (trip) add("scout", works?.next?.lacks.has(id(item)) ? "supply" : "reserve", "Go to " + item.replace(/_/g, " ") + " prey he knows of, for what the stations lack", trip);
          else if (blind && !spent) idle = leg;
        }
      }
      const crystal = jobs.supply("crystal")!;
      if (p.gather && have("crystal") < 12 && room("crystal") && jobs.best(me, crystal) >= 0 &&
          eligible("crystal") && !jobs.depleted(c, crystal, pos.x, pos.z)) {
        add("crystal", "reserve", "Keep crystal for water jars and later recipes", {
          ...pos, mode: "stock", label: "Mining crystal", item: "core:crystal", material: "crystal", amount: 12,
        });
      }
    }
    return idle;
  }

  private stockTrips(day: Day, plan: HomeNeeds) {
    const { c, st, jobs, items, reg, me, p, home, pos, options, add, boxes, bag, load, loaded, fits, site, works } = day;
    const { project } = plan;
    const low: string[] = [], nearby: string[] = [];
    const shortages: Record<string, number> = {};
    let noRoom = false;
    // He sets out light. Heavy he cannot fly, and he once walked home from a hunt two kilometres off.
    // Don't miss a local sighting by unloading ordinary materials first.
    // Overload, scarce cargo and a full pack already trigger recovery.
    const leaving = options.some(o => TRIPS.has(o.key) && (o.key !== "scout" || !o.action.known ||
      Math.hypot(o.action.x - pos.x, o.action.z - pos.z) > 150));
    if (load >= TRIP_LOAD && fits && leaving && !options.some(o => o.key === "empty")) {
      add("empty", "recover", "Set out with a light pack", { ...pos, mode: "empty", label: "Unloading supplies" });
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
            add("empty", "recover", "Store supplies already carried", { ...pos, mode: "empty", label: "Unloading supplies" });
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

        const errand = (name: string) => "Gather " + name + " from " + kind.place + ".";
        const candidate = add("stock-" + material, "supply", errand(material) + (missing >= 8 ? " Covers one major shortage." : ""), {
          ...pos, mode: stocking ? "stock" : "pack", item: reg.ids[id]!, material, label: "Collecting " + material,
          amount: goal,
        }, stocking ? goal - held : -held);
        if (!candidate) continue;
        candidate.shortage = missing;
        candidate.distance = source.distance;
        // One tree or rock is one errand even when two of its drops are low.
        const other = trips.get(source.node);
        if (!other) {
          trips.set(source.node, candidate);
          continue;
        }
        const [first, second] = compare(other, candidate) <= 0 ? [other, candidate] : [candidate, other];
        options.splice(options.indexOf(second), 1);
        trips.set(source.node, first);
        if (shortages[second.action.material!]! >= 8) {
          first.when = errand(first.action.material!) + " Also covers a second major shortage of " + second.action.material + ".";
          first.shared = (first.shared ?? 0) + 1;
        }
      }
    }
    // Once the basic shelves are full, rotate reserve loads while room remains for new goods. A home that runs as a
    // factory goes out for what its list is short of instead (Mind.spare).
    if (!options.length && !loaded && !works && p.stock && p.gather && boxes.length && jobs.stores.free(c, home, 8)) {
      const reserve = this.reserves(st, me, pos, boxes, project === "metal" || site?.finished === "metal");
      for (const o of reserve.options) Object.assign(add(o.key, o.purpose, o.when, o.action, o.remaining) ?? {}, { shortage: o.shortage, distance: o.distance });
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
        add("collection", asked ? "prerequisite" : "optional", asked ? "You requested this car" : "A new type of street car is parked in reach",
          { ...leg, packing: 25, fly: true, ...(asked && { asked }) }, 1);
      } else if (trip.street) {
        const need = works?.wild.has(day.reg.index.get("core:silica_pearls")!);
        const landed = day.world.tick - (this.surveyed.get(st) ?? -Infinity) < 20 * TICK_RATE &&
          Math.hypot(here.x - pos.x, here.z - pos.z) > 150;
        if (p.gather) add("street", landed ? "supply" : need && geography(day.world).dry ? "reserve" : "optional",
          landed ? "Check this street before leaving the district" : "Check public street finds on foot", { ...leg, packing: 15 }, 1);
      } else if (p.drops) add("drops", trip.chitin ? "supply" : "optional", trip.chitin ? `A kind of drop that holds chitin, some ${trip.chitin} one with another, for the paste the build waits on`
        : "A supply drop will still be there when I arrive", { ...leg, packing: 12, fly: true }, 1);
    }
    const survey = pref.explore ?? pref.settle;
    if (survey && !loaded && p.gather && this.ctx.ee.safeTrip(c, survey.x, survey.z, false))
      add("survey", "survive", pref.explore ? "You asked for a survey" : "Check your second base site", {
        ...survey, mode: "trip", fly: true, label: "Surveying the requested site", reach: 5,
      }, 1);
    // With no other work he looks for prey. A home that runs as a factory first fetches what it is short of (Mind.spare),
    // which is asked only when this gives nothing: so there the look waits for the last call.
    const leg = !options.length && !retries.length && (last || !works) ? idle?.() : undefined;
    if (leg) add("scout", "optional", "Look for prey while nothing else is to do", leg);
    // A home that runs as a factory is all of its yard: among his boxes and stations he is home, and does not walk
    // back to the first box after every round.
    // The walk home waits for the look above where that is the last call's: offered a call before it, home came between
    // every two legs of one round, and on Miami he ran to a shore and back home four times over, where the round is one
    // way out along the shores and one way back.
    const looking = !!idle && !!works && !last && !retries.length;
    if (!options.length && !looking && (st.anchored || st.home) && Math.hypot(pos.x - here.x, pos.z - here.z) > (works ? STORAGE_NEAR : 8)) {
      const { world, me } = day;
      const spot = !loaded && load < .3 && p.gather && !st.note &&
        world.tick - (this.surveyed.get(st) ?? -Infinity) > 20 * 60 * TICK_RATE &&
        surveyOnReturn(world, me, here, pos, (x,z) => this.ctx.ee.safeTrip(c,x,z,false));
      if (spot) add("recon", "optional", "Visit new ground on the way home", {
        ...spot, mode: "trip", fly: true, reach: 6, label: "Charting the way home",
      });
      add("home", "optional", "Return home when finished", { ...pos, mode: "trip", fly: true, reach: 5, label: "Home" });
    }
    // This is the last pass, after even the station supply list has found no work.
    // Keep long journeys out of the starter hour and never send a loaded pack exploring.
    if (last && !options.length && !retries.length && !survey && !loaded && (load < .3 || fits) && p.gather && p.expand &&
        p.suit && day.world.ents.jetGear[c.ent]! & JET_CUIRASS && works && st.site?.finished && st.site.finished !== "wood" &&
        !st.cooking && !st.aside?.length && !st.proposal && Math.hypot(here.x - pos.x, here.z - pos.z) <= STORAGE_NEAR &&
        day.world.tick - (this.surveyed.get(st) ?? -Infinity) > 300 * TICK_RATE &&
        goals.list(day.me).some(g => g.map === day.world.mapHash && !g.completed && g.priority !== "paused" &&
          (g.missing.length || g.blocked || g.key === "upgrade") && day.world.tick - g.started >= 3600 * TICK_RATE)) {
      if (load >= .3) {
        add("empty", "recover", "Store supplies before scouting", { ...pos, mode: "empty", label: "Unloading supplies" });
        return;
      }
      const post = p.stores && p.stock && p.inventory ? geography(day.world).mailboxes : [];
      const spot = surveyNearby(day.world, day.me, pos, (x, z) => this.ctx.ee.safeTrip(c, x, z, false) &&
        !day.world.claims.enemyNear(day.me.team, x, z, ENEMY_FOUNDATION, ENEMY_PILLAR), post);
      if (spot) add("recon", "optional", "A project is waiting for supplies. Scout new ground while the workshop waits", {
        ...spot, mode: "trip", fly: true, reach: 6, label: "Scouting a new district",
      });
      else this.surveyed.set(st, day.world.tick);
    }
    // With nothing else to do he stores a pack half full or more, and the next gather starts light.
    if (!options.length && !retries.length && load >= .5 && fits) {
      add("empty", "recover", "Store supplies while nothing else is to do", { ...pos, mode: "empty", label: "Unloading supplies" });
    }
  }

  private select(day: Day, planAtHome: HomeNeeds, stocks: StockTrips) {
    const { c, st, pack, world, jobs, advice, reg, me, p, now, memory, here, home, pos, options, retries, boxes, loaded, site, works } = day;
    const { missing, project, shortage, next } = planAtHome;
    const { low, nearby, shortages, noRoom } = stocks;
    // Keep every fresh option ahead of a retry, even a low priority supply run.
    const retry = !options.length && retries.length > 0;
    if (retry) options.push(...retries);
    // Estimate only pads the owner has approved and the device service says
    // are usable. Led still rechecks the actual approach, safety and charge.
    const pads = p.teleport && (st.pads?.length ?? 0) >= 2 ? this.ctx.led.pads(c).flatMap(pad => {
      if (!pad.ready || !st.pads?.some(v => v.safe && v.pid === pad.pid && v.team === pad.team)) return [];
      const place = this.ctx.records.byPid.get(pad.pid);
      return place ? [{ x: place.x, z: place.z }] : [];
    }) : [];
    rankTrips(world, me, here, pos, options, p.suit || p.fly, works, pads);
    let best = options[0]?.key;
    if (pack && best === "gather") {
      const load = pack();
      if (load) return load === "waiting" ? "thinking" : load;
      // There is none to be had in reach: he goes on to what comes after it.
      options.splice(options.findIndex(o => o.key === best), 1);
      best = options[0]?.key;
    }
    if (!best) {
      const starter = next === "wood" && !site?.finished && memory.barred("wood", now) ? memory.failure("wood") : undefined;
      const words = st.proposal ? "Review engrams to unlock more work"
        : loaded && !p.stock ? "Turn on stocking to unload supplies"
        : loaded && !boxes.length && !p.build ? "No box · Choose Home + storage"
        : loaded && !boxes.length ? starter || st.note || "Need storage to unload supplies"
        : noRoom || loaded && !jobs.stores.free(c, home, 1) ? "Need space in home storage"
        : loaded ? st.note || "Waiting to unload supplies"
        // Not the last job's failure, which the note shows by itself: "No clear ground at the field site" stood here as
        // what he was doing for minutes after the job had ended, and read as a search that was not going on.
        : low.length ? "Waiting for supplies or tools" : works ? this.ctx.ee.work!.production.industry.words(works, true)
          : p.gather ? "Stock ready. Watching for work" : "Watching for work";
      this.ctx.ee.doing(c, words);
      return;
    }
    const top = options[0]!;
    // Only comparable shortages justify waiting for advice about travel and byproducts.
    const ranked = options.filter(o => o === top || o.purpose === top.purpose && o.first === top.first && top.key.startsWith("stock-") && o.key.startsWith("stock-")
      && shortages[o.action.material!]! >= shortages[top.action.material!]! - 2);
    const moment = !retry && ranked.length > 1 && advice ? goalMoment(ranked, {
      has_tools: !missing.length, base: st.site?.finished ? [st.site.finished] : [],
      stores_low: low, next_base_step: project ?? null, shortages, nearby,
      ...(top.purpose === "reserve" && { reserve: true, waiting_for: shortage &&
        WILD.find(k => reg.index.get("core:" + k) === shortage.item) }),
    }) : undefined;
    const suggested = moment && advice?.pick(c, me.pid, moment, "goal", best);
    if (suggested === null) return "thinking";
    const selected = prerequisite(options, ranked.find(o => o.key === suggested) ?? top);
    if (!selected) return;
    if (!memory.start(selected.key, now, selected.remaining, retry)) return;
    this.initial.set(selected.action, selected.remaining);
    selected.action.auto = selected.key;
    if (selected.action.intent?.result === "build") this.beforeBuild.set(selected.action, this.ctx.ee.work!.activity.built(c));
    if (selected.action.voyage) this.departed.set(selected.action, {
      tick: world.tick, counts: this.cargo(c, me, selected.action, selected.action.voyage),
    });
    const route = selected.estimate;
    st.decision = route ? selected.when + " · about " + Math.ceil(route.minutes) + " min round trip" : selected.when;
    st.stage = next ? stageName(next, st.site) : st.site?.finished ? stageName(st.site.finished, st.site) : "";
    return selected.action;
  }
}
