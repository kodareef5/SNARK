import { PenDetour } from "./pen-detour.ts";
import { bulkCeiling } from "../pack.ts";
// One mind for the survivor. Four times a second it reads him, does what costs no body time, and says whether
// something more urgent than his act has come up. Work runs the act it names with the same hands as any order.

import { TICK_RATE } from "../../../shared/coords.ts";
import { MODE_SWIM } from "../../../shared/sim/character.ts";
import type { Client } from "../../game.ts";
import type { Led } from "../../led.ts";
import { flightUnder } from "../../led-stairs.ts";
import type { EntityRecord, Records } from "../../records.ts";
import type { Signal } from "../../signal.ts";
import { EE, type Ee, type EeState } from "../ee.ts";
import type { Jobs } from "../jobs.ts";
import { SAY_HURT } from "../lines.ts";
import { carrier, safeFood } from "../senses.ts";
import { STORAGE_NEAR } from "../storage.ts";
import type { Assignment } from "../work.ts";
import { Danger, type DangerContext } from "./danger.ts";
import { carried, foodRoom, meals, read, vessels, type Facts } from "./facts.ts";
import { Land, type Spot } from "./land.ts";
import { emergencyMeal } from "./meal.ts";
import { interrupts } from "../saved-work.ts";
import { permission } from "../settings.ts";
import { eat, sideActs, type Refused, type SideContext } from "./side.ts";

export interface MindContext extends SideContext, DangerContext {
  readonly records: Records;
  readonly led: Led;
  readonly ee: Ee;
  readonly jobs: Jobs;
  /** A blow harmed a body (Combat.onHarm): who dealt it, and where it came from on the flat. */
  readonly harm: Signal<[victim: EntityRecord, points: number, by?: EntityRecord | null, x?: number, z?: number]>;
  /** Tells his tribe where he is and why he needs them. */
  distress(c: Client, why: string): void;
}

const RECENT_VISIT = 300 * TICK_RATE;
const TURN = Math.ceil(TICK_RATE / 4);
/** How long after his last sight of a threat he goes on getting out of its range. */
const CLEAR_TICKS = 20 * TICK_RATE;
/** Ticks a place that gave him nothing is left alone: a rock he cannot get at now is no nearer in five minutes. */
const POOR_TICKS = 1800 * TICK_RATE;

interface Head {
  withdrawing?: boolean;
  calledAbout?: number;
  wake: number;
  /** Where the threat was when last seen or felt, the tick of that, and the headings tried in this escape. */
  threat?: Spot & { wild?: number };
  /** The tick before which he starts no other gather of his own. */
  rest?: number;
  /** Places that gave him nothing of late, and how many in a row did. */
  poor?: { x: number; z: number; until: number }[];
  misses?: number;
  threatAt: number;
  look: number;
  turn: number;
  /** The tick of the last blow, and the tick before which he does not call his tribe again. */
  hitAt: number;
  fledHit?: number;
  called: number;
  /** Targets that failed him, and the tick each may be tried again. */
  bars: Map<string, number>;
}

const cell = (x: number, z: number): string => `${Math.round(x / 16)},${Math.round(z / 16)}`;

export class Mind {
  readonly land: Land;
  readonly danger: Danger;
  private readonly detour = new PenDetour();
  private readonly ctx: MindContext;
  /** Pre-trip food is optional. The trip may offload it with the rest of
   * the pack or get fewer servings than expected. Do not keep interrupting it. */
  private readonly provisioned = new WeakSet<Assignment>();
  private readonly heads = new WeakMap<Client, Head>();
  private readonly tended = new Map<number, Client>();

  constructor(ctx: MindContext) {
    this.ctx = ctx;
    this.land = new Land(ctx.world);
    const spares = (c: Client, e: number) => {
      const shop = ctx.ee.work?.production;
      return !!shop && (shop.trap.spares(c, e) || shop.collector.spares(c, e));
    };
    this.danger = new Danger({ ...ctx, spared: spares });
    ctx.led.threats = c => this.detour.route(c, ctx.records.byPid.get(c.pid)?.part(EE)?.queue[0], this.danger);
    ctx.harm.on((victim, points, by, x, z) => {
      if (points <= 0) return;
      // A blow on what he rides is a blow on him.
      const c = this.tended.get(victim.pid) ?? [...this.tended.values()].find(r => ctx.world.ents.pid[carrier(ctx.world, r)] === victim.pid);
      if (!c || c.closed || c.ent < 0 || !ctx.led.has(c) && c.pid === victim.pid) return;
      // A nip from the slow beast he is shooting sends him a few steps off, by his own hunt, and not into flight.
      const striker = by && ctx.records.entOf.get(by.pid);
      if (typeof striker === "number" && spares(c, striker)) return;
      const { ents } = ctx.world, h = this.head(c);
      const known = x !== undefined && z !== undefined;
      h.threat = known ? { x, z } : { x: ents.x[c.ent]!, z: ents.z[c.ent]! };
      h.threatAt = h.hitAt = ctx.world.tick;
      h.wake = 0;
      // Only a blow with a source marks a place: where he stands is not the danger.
      if (known) this.danger.hit(c, h.threat);
      // The immediate retreat also protects manual orders. Only autonomous work abandons the district for hours.
      if (ctx.ee.state(c)?.active && typeof striker === "number" && this.danger.people.hurt(c, striker)) h.withdrawing = true;
    });
  }

  ended(c: Client): void {
    // Getting in the saddle ends a walk. Keep watching the mount until its rider leaves.
    if (!c.closed && c.ent >= 0 && carrier(this.ctx.world, c) >= 0) return;
    if (this.tended.get(c.pid) === c) this.tended.delete(c.pid);
    const h = this.heads.get(c);
    if (h) {
      h.threatAt = h.hitAt = -Infinity;
      delete h.withdrawing;
      h.turn = 0;
    }
  }

  private head(c: Client): Head {
    let h = this.heads.get(c);
    if (!h) this.heads.set(c, h = { wake: 0, threatAt: -Infinity, hitAt: -Infinity, called: 0, look: 0, turn: 0, bars: new Map() });
    return h;
  }

  private barred(h: Head, key: string, tick: number): boolean {
    const until = h.bars.get(key);
    if (until === undefined) return false;
    if (until > tick) return true;
    h.bars.delete(key);
    return false;
  }

  /**
   * Work clear of a threat that sits on his work: wood, thatch or stone near a place the threat does not reach,
   * on the side away from it first. With a heavy pack he has no room to gather, and only goes there.
   */
  away(c: Client, st: EeState): Assignment | undefined {
    const { world, jobs, records, items, tune } = this.ctx, { ents, hf } = world;
    const me = records.byPid.get(c.pid);
    if (!me || c.ent < 0 || !st.active || !permission(st, "gather")) return;
    const heavy = items.inv(me).weight(items.table) > (me.carryWeight?.[1] ?? Infinity) * .7;
    const x = ents.x[c.ent]!, z = ents.z[c.ent]!, h = this.head(c), from = h.threat;
    const back = from ? Math.atan2(x - from.x, z - from.z) : 0;
    // He gathers what the home has room to use. With plenty of all three he only gets clear: a home once held nine
    // hundred thousand wood, in four of every five slots, from packs like these.
    const home = st.home || st.anchored ? { x: st.homeX, z: st.homeZ } : st.site ?? { x, z }, boxes = jobs.stores.list(c, home);
    const plenty = (material: string): boolean => {
      const item = world.reg.index.get(jobs.supply(material)?.keeps[0] ?? "") ?? 0;
      return !!item && boxes.reduce((n, b) => n + items.inv(b).total(item), 0) >= tune.StockCeiling;
    };
    const wanted = heavy ? [] : ["wood", "thatch", "stone"].filter(material => !plenty(material));
    for (const far of [tune.AwayMetres, tune.AwayMetres * 2]) for (const turn of [0, 1, -1, 2, -2, 3, -3, 4]) {
      const a = back + turn * Math.PI / 4, px = x + Math.sin(a) * far, pz = z + Math.cos(a) * far;
      // He leaves a threat's range by a way that does not come nearer it.
      if (px < 16 || pz < 16 || px > hf.sizeX - 16 || pz > hf.sizeZ - 16 || this.danger.unsafe(c, x, z, px, pz, true)) continue;
      const y = hf.heightAt(px, pz);
      if (!wanted.length && hf.waterTop(px, y, pz) < y) return { auto: "away", mode: "trip", x: px, z: pz, reach: 3, fly: true, label: "a place clear of danger" };
      for (const material of wanted) {
        const kind = jobs.supply(material), source = kind && jobs.source(kind, px, pz);
        if (!source || source.distance > 40) continue;
        return { auto: "away", mode: "pack", x: px, z: pz, material, item: "core:" + material, label: "Gathering clear of danger" };
      }
    }
  }

  /**
   * The work for when no job is open: a pack of what his home wants (Industry.fetch: the basics it is low on, what its
   * stations are short of, else ore), from the best place near home, and from that same place until it is used up.
   * "waiting" while he still looks for it. With `pressing`, only what the next thing to make waits on.
   */
  spare(c: Client, st: EeState, pressing = false): Assignment | "waiting" | undefined {
    const { world, jobs, records, items, tune, ee } = this.ctx, me = records.byPid.get(c.pid);
    if (!me || c.ent < 0 || !st.active || !permission(st, "gather") || world.tick < (this.head(c).rest ?? 0)) return;
    if (items.inv(me).weight(items.table) > (me.carryWeight?.[1] ?? Infinity) * .7) return;
    const home = st.home || st.anchored ? { x: st.homeX, z: st.homeZ } : st.site ?? { x: world.ents.x[c.ent]!, z: world.ents.z[c.ent]! };
    const boxes = jobs.stores.forHome(c, jobs.stores.list(c, home)), poor = this.head(c).poor ?? [], threats = this.danger.ranges(c);
    const skip = (x: number, z: number) => poor.some(p => Math.hypot(p.x - x, p.z - z) < 24 && p.until > world.tick) ||
      threats.some(t => Math.hypot(t.x - x, t.z - z) < t.radius);
    const industry = ee.work?.production.industry;
    for (const material of (pressing ? industry?.pressing(c, home) : industry?.fetch(c, home)) ?? []) {
      const kind = jobs.supply(material), item = world.reg.index.get(kind?.keeps[0] ?? "") ?? 0;
      if (!kind || !item || boxes.length && !boxes.some(b => items.inv(b).room(item, 0, items.table))) continue;
      const max = bulkCeiling[kind.keeps[0]!];
      if (!pressing && max && boxes.reduce((n, b) => n + items.inv(b).total(item), 0) >= max) continue;
      if (kind.tool && jobs.best(me, kind) < 0) continue;
      // Give a new depot its first run while its patch still yields. A depleted or unsafe patch never blocks work.
      const field = st.site?.works?.find(w => w.done && w.depot && !w.delivered && w.resource === kind.keeps[0]);
      const depot = field?.depot && jobs.stores.box(c, field.depot);
      if (depot && permission(st, "stock") && permission(st, "stores") && permission(st, "inventory") &&
          Math.hypot(depot.x - home.x, depot.z - home.z) <= tune.PatchMetres && ee.safeTrip(c, depot.x, depot.z, false)) {
        const near = jobs.patch(kind, depot, 55, (x, z) => skip(x, z) || Math.hypot(x - home.x, z - home.z) > tune.PatchMetres);
        if (near && ee.safeTrip(c, near.x, near.z, false)) {
          return { auto: "away", mode: "pack", x: near.x, z: near.z, material, item: kind.keeps[0]!, label: "Gathering at the outpost" };
        }
      }
      const at = jobs.patch(kind, home, tune.PatchMetres, skip);
      if (at === undefined) return "waiting";
      if (at) return { auto: "away", mode: "pack", x: at.x, z: at.z, material, item: kind.keeps[0]!, label: "Gathering " + material };
    }
  }

  /** A gather of his own ended, with a `full` pack or without. A place that gave nothing is left alone, and after three he rests. */
  gathered(c: Client, a: Assignment, full: boolean): void {
    const h = this.head(c), tick = this.ctx.world.tick;
    h.poor = (h.poor ?? []).filter(p => p.until > tick);
    if (full) h.misses = 0;
    else {
      h.poor.push({ x: a.x, z: a.z, until: tick + POOR_TICKS });
      if ((h.misses = (h.misses ?? 0) + 1) % 3 === 0) h.rest = tick + 20 * TICK_RATE;
    }
  }

  leaving(c: Client): boolean { return !!this.head(c).withdrawing; }

  /** Whether `a` is an act the mind added, which it alone ends. */
  owns(a: Assignment | undefined): boolean {
    return interrupts(a);
  }

  private refused(h: Head, tick: number): Refused {
    return {
      has: item => this.barred(h, "use@" + item, tick),
      add: item => void h.bars.set("use@" + item, tick + this.ctx.tune.RefusedSeconds * TICK_RATE),
    };
  }

  /**
   * Food he took for himself is eaten as he takes it, before any other work has its turn. Left for his next turn, the job
   * he went back to put it away again as haul, and he took it out again, four times a second with no end. A box whose
   * food does not feed him is left alone for a while, whatever the reason.
   */
  private dine(c: Client, a: Assignment): void {
    const { records, world } = this.ctx, me = records.byPid.get(c.pid), st = me?.part(EE);
    if (!me || !st || me.dead || c.ent < 0) return;
    const h = this.head(c), before = read(world, c, st, me), { tune: t } = this.ctx;
    eat(this.ctx, before, this.refused(h, world.tick));
    const hungry = before.food <= (before.auto && before.policy.food === "auto" ? t.SeekFoodBelow : t.Critical);
    if (hungry && read(world, c, st, me).food <= before.food) h.bars.set("box@" + a.target, world.tick + t.BarSeconds * TICK_RATE);
  }

  /** His turn. Does the side acts, and returns an act that must take the body now, if there is one. */
  tend(c: Client, st: EeState, tick: number): Assignment | undefined {
    const h = this.head(c);
    if (tick < h.wake) return;
    h.wake = tick + TURN;
    const { records, world, led, ee } = this.ctx, me = records.byPid.get(c.pid);
    if (!me || me.dead || c.ent < 0 || c.closed || !led.has(c)) {
      if (c.closed) this.tended.delete(c.pid);
      return;
    }
    this.tended.set(c.pid, c);
    const f = read(world, c, st, me);
    sideActs(this.ctx, f, this.refused(h, tick));
    if (tick >= h.look) {
      h.look = tick + 2 * TURN;
      const person = st.active && this.danger.people.look(c);
      if (person) {
        h.threat = { x: person.x, z: person.z };
        h.threatAt = tick;
        h.withdrawing = true;
        if (person.standing === "watching" && (h.calledAbout ?? 0) <= tick) {
          h.calledAbout = tick + RECENT_VISIT;
          this.ctx.distress(c, "a visitor has stayed close, returning by another route");
        }
      }
      const seen = this.danger.scan(c);
      if (seen) (h.threat = seen), (h.threatAt = tick);
    }
    // In the saddle, in the air or in deep water the body is not his to turn.
    if (led.riding(c) || led.flying(c) || carrier(world, c) >= 0 || !f.grounded && world.ents.mode[c.ent] !== MODE_SWIM) return;
    const top = st.queue[0];
    if (h.threat && tick - h.threatAt <= TICK_RATE) {
      if (top && this.detour.has(top)) {
        if (this.detour.following(top, h.threat.wild) && !h.withdrawing && h.fledHit === h.hitAt && f.health >= .8) return;
        return this.flee(f, h);
      }
      // Run again only when the way he is on now leads back through it.
      if (top?.auto !== "flee" || h.fledHit !== h.hitAt || this.danger.unsafe(c, f.x, f.z, top.x, top.z, true)) return this.flee(f, h);
      return;
    }
    if (ee.care?.busy(c) || this.owns(top)) return;
    const need = this.thirst(f, h) ?? this.hunger(f, h);
    if (need) return need;
    if (h.withdrawing && f.auto) {
      delete h.withdrawing;
      if ((st.home || st.anchored) && Math.hypot(f.x - st.homeX, f.z - st.homeZ) > 15 &&
          ee.safeTrip(c, st.homeX, st.homeZ, false)) {
        return { auto: "home", mode: "trip", x: st.homeX, z: st.homeZ, reach: 4, fly: false, label: "Returning by a safer route" };
      }
    }
    return f.auto && f.policy.inventory ? ee.work?.production.bags.next(c, st) : undefined;
  }

  /** Where he looks for a home: around him, or around the nearest water when that is a long walk. undefined while the land is read. */
  homeland(x: number, z: number): Spot | undefined {
    const water = this.land.water(x, z, this.ctx.tune.WaterRangeMetres);
    if (water === undefined) return;
    return water && Math.hypot(water.x - x, water.z - z) > this.ctx.tune.HomeByWaterBeyond ? water : { x, z };
  }

  /** Whether an act of the mind's own has met its need and may end where he stands. */
  over(c: Client, st: EeState, a: Assignment): boolean {
    if (!this.detour.has(a)) return this.dwell(c, st, a) === "done";
    const { ents, tick } = this.ctx.world;
    return this.detour.stop(a, tick, this.danger, { c, x: ents.x[c.ent]!, z: ents.z[c.ent]! });
  }

  private flee(f: Facts, h: Head): Assignment {
    if (h.fledHit !== h.hitAt) h.turn = 0;
    h.fledHit = h.hitAt;
    const { ee, world, led } = this.ctx;
    if (!h.withdrawing && f.tick - h.hitAt > 5 * TICK_RATE && f.st.site?.pen && led.suitReady(f.c, true)) {
      const before = f.st.site.pen.restUntil;
      const circle = this.detour.start(world, this.danger, f, h.threat!);
      if (f.st.site.pen.restUntil !== before) this.ctx.records.dirty.add(f.me.pid);
      if (circle) {
        ee.work?.activity.diversion(f.c, "start");
        ee.alarm(f.c, circle.label);
        return circle;
      }
    }
    const to = this.danger.refuge(f.c, f.st, h.threat!, h.turn++);
    ee.alarm(f.c, "Danger close. Getting clear");
    if (f.tick >= h.called && (!h.withdrawing || f.tick - h.hitAt < CLEAR_TICKS)) {
      const hit = f.tick - h.hitAt <= TICK_RATE;
      h.called = f.tick + this.ctx.tune.CallSeconds * TICK_RATE;
      this.ctx.distress(f.c, hit ? "under attack" : "danger nearby");
      if (hit) ee.speak(f.c, SAY_HURT, "clear of it");
    }
    return { auto: "flee", mode: "trip", x: to.x, z: to.z, ...(Number.isFinite(to.y) && { y: to.y }), reach: to.y > f.y + 1 ? .6 : 1.5, fly: true, label: "Getting clear of danger" };
  }

  private thirst(f: Facts, h: Head): Assignment | undefined {
    const { world, items, ee } = this.ctx, mode = f.policy.water;
    const free = f.auto && mode === "auto";
    // A long walk to water starts sooner.
    const t = this.ctx.tune;
    if (mode === "off" || f.depth > 0 || f.water > (free ? t.SeekWaterBelow + t.SeekWaterFar : t.Critical)) return;
    if (f.policy.inventory && vessels(world, items.inv(f.me)).wet) return;
    const spot = this.land.water(f.x, f.z, f.auto ? t.WaterRangeMetres : t.OrderRangeMetres,
      (x, z) => this.barred(h, "water@" + cell(x, z), f.tick) || !ee.safeTrip(f.c, x, z));
    if (!spot) {
      // A manual route with no drinking water can at least bring him back to his marked stores.
      if (spot === null && !f.auto && f.st.home && ee.safeTrip(f.c, f.st.homeX, f.st.homeZ)) {
        return { auto: "drink", mode: "trip", target: f.st.home, x: f.st.homeX, z: f.st.homeZ, reach: 1.5, fly: true, label: "Home for water" };
      }
      return;
    }
    if (free && f.water > t.SeekWaterBelow + Math.min(1, Math.hypot(spot.x - f.x, spot.z - f.z) / t.FarWaterMetres) * t.SeekWaterFar) return;
    return { auto: "drink", mode: "trip", x: spot.x, y: world.hf.heightAt(spot.x, spot.z), z: spot.z, reach: 1.5, fly: true, label: "Water" };
  }

  private hunger(f: Facts, h: Head): Assignment | undefined {
    const { world, items, jobs, ee } = this.ctx, mode = f.policy.food, { st, c } = f;
    const t = this.ctx.tune;
    if (mode === "off" || !f.policy.inventory) return;
    const order = st.queue[0], threshold = f.auto && mode === "auto" ? t.SeekFoodBelow : t.Critical;
    // An empty pack can turn a long expedition into a return trip just for
    // lunch. Take food on departure while we can still reach a nearby box.
    const packing = f.food > threshold;
    if (packing && !(f.auto && mode === "auto" && f.policy.stores && order?.auto && order.voyage && !this.provisioned.has(order) &&
        (order.intent?.minutes ?? 0) >= 3 && f.food <= Math.max(t.EatTo, threshold) &&
        (st.home || st.anchored) && Math.hypot(f.x - st.homeX, f.z - st.homeZ) <= 18)) return;
    if (meals(world, items.inv(f.me)) > 0) return;
    const home = st.home || st.anchored ? { x: st.homeX, z: st.homeZ } : { x: f.x, z: f.z };
    const range = f.auto ? STORAGE_NEAR : t.OrderRangeMetres;
    if (f.policy.stores) for (const box of jobs.stores.list(c, home)) {
      if (!box.inv || packing && Math.hypot(box.x - f.x, box.z - f.z) > 18 || Math.hypot(box.x - f.x, box.z - f.z) > Math.max(range, Math.hypot(home.x - f.x, home.z - f.z) + STORAGE_NEAR)) continue;
      if (this.barred(h, "box@" + box.pid, f.tick) || Math.hypot(box.x - f.x, box.z - f.z) > 2.5 && !ee.safeTrip(c, box.x, box.z)) continue;
      for (const { slot, item, def } of carried(world, box.inv)) {
        if (!safeFood(def)) continue;
        if (packing && order) this.provisioned.add(order);
        const want = Math.max(1, Math.ceil((2 * t.EatTo - f.food) * foodRoom(f.me) / (def.eat!.food ?? 1)));
        return { auto: "pantry", mode: "take", x: box.x, z: box.z, target: box.pid, item: world.reg.ids[item]!,
          amount: Math.min(want, box.inv.count[slot]!), label: "Taking food from the box" };
      }
    }
    if (packing) return;
    if (f.food <= t.Critical && !this.barred(h, "cook", f.tick)) {
      const meal = emergencyMeal(this.ctx, f);
      if (meal) return meal;
    }
    if (!f.policy.berries || !f.policy.gather || this.barred(h, "berries@" + cell(f.x, f.z), f.tick)) return;
    const kind = jobs.kind("berries");
    if (!kind || jobs.depleted(c, kind, f.x, f.z)) return;
    return { auto: "forage", mode: "pack", x: f.x, z: f.z, material: "berries", item: "core:berry", amount: t.Berries, label: "Picking berries to eat" };
  }

  /** An act of the mind's own has its turn: go on to its place, stay there, or it is done. Else what is wrong, in words. */
  dwell(c: Client, st: EeState, a: Assignment): "go" | "stay" | "done" | string {
    const { records, world } = this.ctx, me = records.byPid.get(c.pid);
    if (!me || c.ent < 0) return "You need a living survivor";
    const f = read(world, c, st, me);
    if (a.auto === "flee") {
      const h = this.head(c);
      if (this.detour.has(a)) {
        const step = h.withdrawing || !this.ctx.led.suitReady(c) ? "done" : this.detour.next(world, this.danger, f, a);
        if (step === "done") {
          records.dirty.add(me.pid);
          this.ctx.ee.work?.activity.diversion(c, st.site?.pen?.restUntil ? "rest" : "return");
        }
        if (step) return step;
      }
      // Out of its sight and reach the escape is over: he goes back to work at once, somewhere it is not.
      // A refuge up a flight is its landing: the flight's top step stands within a tenth of its height and a metre of it,
      // and from there the walk back to work turns down the flight again (Led part, a way off a flight).
      const near = Math.hypot(a.x - f.x, a.z - f.z) <= (a.reach ?? 1) + .5 &&
        (a.y === undefined || Math.abs(a.y - f.y) < .1 && flightUnder(world, c.ent) < 0);
      // In its range still, though out of its sight, he is not clear of it: from there every way he is asked to go leads
      // through it, and he once stood six metres from a raptor for a quarter of an hour.
      const unseen = world.tick - h.threatAt, close = st.active && unseen < CLEAR_TICKS && this.danger.inside(c, f.x, f.z);
      if (unseen > TICK_RATE && !close) {
        // An unseen blow gives just one sighting. Finish reaching cover before turning back.
        if (!near && h.hitAt === h.threatAt && unseen < 15 * TICK_RATE && !st.active) return "go";
        h.turn = 0;
        return "done";
      }
      if (near) {
        if (world.tick > h.threatAt + 2 * TURN && !close) return "stay";
        const to = this.danger.refuge(c, st, h.threat!, h.turn++);
        a.x = to.x;
        a.z = to.z;
        if (Number.isFinite(to.y)) a.y = to.y;
        else delete a.y;
      }
      return "go";
    }
    if (a.auto === "loot") return this.ctx.ee.work!.production.bags.turn(c, st, a);
    if (a.auto !== "drink") return "go";
    if (f.water >= this.ctx.tune.DrinkTo) return "done";
    if (f.depth > 0) return "stay";
    if (a.target && Math.hypot(a.x - f.x, a.z - f.z) <= (a.reach ?? 1) + 1) return "dry";
    return Math.hypot(a.x - f.x, a.z - f.z) <= (a.reach ?? 1) + 1 ? "No water to stand in here" : "go";
  }

  /** An act of the mind's own ended. A failure bars its target for a while, never the need. */
  finish(c: Client, a: Assignment, why?: string): void {
    if (!why) return a.auto === "pantry" && a.mode === "take" ? this.dine(c, a) : undefined;
    const h = this.head(c), until = this.ctx.world.tick + this.ctx.tune.BarSeconds * TICK_RATE;
    if (a.auto === "drink") h.bars.set("water@" + cell(a.x, a.z), until);
    else if (a.auto === "pantry") h.bars.set(a.mode === "make" ? "cook" : "box@" + a.target, until);
    else if (a.auto === "forage") h.bars.set("berries@" + cell(a.x, a.z), until);
    else if (a.auto === "loot") this.ctx.ee.work?.production.bags.failed(c, a, why);
  }
}
