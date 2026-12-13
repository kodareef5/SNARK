// One mind for the survivor. Four times a second it reads him, does what costs no body time, and says whether
// something more urgent than his act has come up. Work runs the act it names with the same hands as any order.

import { TICK_RATE } from "../../../shared/coords.ts";
import { MODE_SWIM } from "../../../shared/sim/character.ts";
import type { Client } from "../../game.ts";
import type { Led } from "../../led.ts";
import type { EntityRecord, Records } from "../../records.ts";
import type { Signal } from "../../signal.ts";
import type { Ee, EeState } from "../ee.ts";
import type { Jobs } from "../jobs.ts";
import { SAY_HURT } from "../lines.ts";
import { carrier, safeFood } from "../senses.ts";
import { STORAGE_NEAR } from "../storage.ts";
import type { Assignment } from "../work.ts";
import { Danger, type DangerContext } from "./danger.ts";
import { carried, foodRoom, meals, read, vessels, type Facts } from "./facts.ts";
import { Land, type Spot } from "./land.ts";
import { CRITICAL, DRINK_TO, EAT_TO, sideActs, type SideContext } from "./side.ts";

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

/** He sets out for water or food below these shares, with none of it carried. */
const SEEK_WATER = 0.4, SEEK_FOOD = 0.35;
/** A walk of FAR_WATER metres or more to water starts this much sooner. Past WATER_NEAR metres he builds his home by the water. */
const SEEK_FAR = 0.3, FAR_WATER = 1200, WATER_NEAR = 150;
/** Metres he goes for water on a player's own order, and at the most. */
const ORDER_RANGE = 250, WATER_RANGE = 8000;
const TURN = Math.ceil(TICK_RATE / 4);
/** Seconds a target that failed is passed over. */
const BAR_SECONDS = 300;
/** Berries for a kit: two meals of them. */
const BERRIES = 40;

/** The acts the mind adds on its own, by their key. */
/** Seconds a refused food or drink is left alone, and between his calls to the tribe. */
const REFUSED_SECONDS = 60, CALL_SECONDS = 30;
const OWN = new Set(["flee", "drink", "pantry", "forage"]);

interface Head {
  wake: number;
  /** Where the threat was when last seen or felt, the tick of that, and the headings tried in this escape. */
  threat?: Spot;
  threatAt: number;
  look: number;
  turn: number;
  /** The tick of the last blow, and the tick before which he does not call his tribe again. */
  hitAt: number;
  called: number;
  /** Targets that failed him, and the tick each may be tried again. */
  bars: Map<string, number>;
}

const cell = (x: number, z: number): string => `${Math.round(x / 16)},${Math.round(z / 16)}`;

export class Mind {
  readonly land: Land;
  readonly danger: Danger;
  private readonly ctx: MindContext;
  private readonly heads = new WeakMap<Client, Head>();
  private readonly tended = new Map<number, Client>();

  constructor(ctx: MindContext) {
    this.ctx = ctx;
    this.land = new Land(ctx.world);
    this.danger = new Danger(ctx);
    ctx.harm.on((victim, points, _by, x, z) => {
      if (points <= 0) return;
      // A blow on what he rides is a blow on him.
      const c = this.tended.get(victim.pid) ?? [...this.tended.values()].find(r => ctx.world.ents.pid[carrier(ctx.world, r)] === victim.pid);
      if (!c || c.closed || c.ent < 0) return;
      const { ents } = ctx.world, h = this.head(c);
      const known = x !== undefined && z !== undefined;
      h.threat = known ? { x, z } : { x: ents.x[c.ent]!, z: ents.z[c.ent]! };
      h.threatAt = h.hitAt = ctx.world.tick;
      h.wake = 0;
      // Only a blow with a source marks a place: where he stands is not the danger.
      if (known) this.danger.hit(c, h.threat);
    });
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

  /** Whether `a` is an act the mind added, which it alone ends. */
  owns(a: Assignment | undefined): boolean {
    return !!a?.auto && OWN.has(a.auto);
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
    sideActs(this.ctx, f, {
      has: item => this.barred(h, "use@" + item, tick),
      add: item => void h.bars.set("use@" + item, tick + REFUSED_SECONDS * TICK_RATE),
    });
    if (tick >= h.look) {
      h.look = tick + 2 * TURN;
      const seen = this.danger.scan(c);
      if (seen) (h.threat = seen), (h.threatAt = tick);
    }
    // In the saddle, in the air or in deep water the body is not his to turn.
    if (led.riding(c) || led.flying(c) || carrier(world, c) >= 0 || !f.grounded && world.ents.mode[c.ent] !== MODE_SWIM) return;
    const top = st.queue[0];
    if (h.threat && tick - h.threatAt <= TICK_RATE) {
      // Run again only when the way he is on now leads back through it.
      if (top?.auto !== "flee" || this.danger.unsafe(c, f.x, f.z, top.x, top.z, true)) return this.flee(f, h);
      return;
    }
    if (ee.care?.busy(c) || this.owns(top)) return;
    return this.thirst(f, h) ?? this.hunger(f, h);
  }

  /** Where he looks for a home: around him, or around the nearest water when that is a long walk. undefined while the land is read. */
  homeland(x: number, z: number): Spot | undefined {
    const water = this.land.water(x, z, WATER_RANGE);
    if (water === undefined) return;
    return water && Math.hypot(water.x - x, water.z - z) > WATER_NEAR ? water : { x, z };
  }

  /** Whether an act of the mind's own has met its need and may end where he stands. */
  over(c: Client, st: EeState, a: Assignment): boolean {
    return this.dwell(c, st, a) === "done";
  }

  private flee(f: Facts, h: Head): Assignment {
    const to = this.danger.refuge(f.c, f.st, h.threat!, h.turn++), { ee } = this.ctx;
    ee.alarm(f.c, "Danger close. Getting clear");
    if (f.tick >= h.called) {
      const hit = f.tick - h.hitAt <= TICK_RATE;
      h.called = f.tick + CALL_SECONDS * TICK_RATE;
      this.ctx.distress(f.c, hit ? "under attack" : "danger nearby");
      if (hit) ee.speak(f.c, SAY_HURT, "clear of it");
    }
    return { auto: "flee", mode: "trip", x: to.x, z: to.z, ...(Number.isFinite(to.y) && { y: to.y }), reach: 1.5, fly: true, label: "Getting clear of danger" };
  }

  private thirst(f: Facts, h: Head): Assignment | undefined {
    const { world, items, ee } = this.ctx, mode = f.policy.water;
    const free = f.auto && mode === "auto";
    // A long walk to water starts sooner.
    if (mode === "off" || f.depth > 0 || f.water > (free ? SEEK_WATER + SEEK_FAR : CRITICAL)) return;
    if (f.policy.inventory && vessels(world, items.inv(f.me)).wet) return;
    const spot = this.land.water(f.x, f.z, f.auto ? WATER_RANGE : ORDER_RANGE,
      (x, z) => this.barred(h, "water@" + cell(x, z), f.tick) || !ee.safeTrip(f.c, x, z));
    if (!spot) return;
    if (free && f.water > SEEK_WATER + Math.min(SEEK_FAR, Math.hypot(spot.x - f.x, spot.z - f.z) / FAR_WATER * SEEK_FAR)) return;
    return { auto: "drink", mode: "trip", x: spot.x, y: world.hf.heightAt(spot.x, spot.z), z: spot.z, reach: 1.5, fly: true, label: "Water" };
  }

  private hunger(f: Facts, h: Head): Assignment | undefined {
    const { world, items, jobs, ee } = this.ctx, mode = f.policy.food, { st, c } = f;
    if (mode === "off" || !f.policy.inventory || f.food > (f.auto && mode === "auto" ? SEEK_FOOD : CRITICAL)) return;
    if (meals(world, items.inv(f.me)) > 0) return;
    const home = st.home || st.anchored ? { x: st.homeX, z: st.homeZ } : { x: f.x, z: f.z };
    const range = f.auto ? STORAGE_NEAR : ORDER_RANGE;
    if (f.policy.stores) for (const box of jobs.stores.list(c, home)) {
      if (!box.inv || Math.hypot(box.x - f.x, box.z - f.z) > Math.max(range, Math.hypot(home.x - f.x, home.z - f.z) + STORAGE_NEAR)) continue;
      if (this.barred(h, "box@" + box.pid, f.tick) || !ee.safeTrip(c, box.x, box.z)) continue;
      for (const { slot, item, def } of carried(world, box.inv)) {
        if (!safeFood(def)) continue;
        const want = Math.max(1, Math.ceil((2 * EAT_TO - f.food) * foodRoom(f.me) / (def.eat!.food ?? 1)));
        return { auto: "pantry", mode: "take", x: box.x, z: box.z, target: box.pid, item: world.reg.ids[item]!,
          amount: Math.min(want, box.inv.count[slot]!), label: "Taking food from the box" };
      }
    }
    if (!f.policy.berries || !f.policy.gather || this.barred(h, "berries@" + cell(f.x, f.z), f.tick)) return;
    const kind = jobs.kind("berries");
    if (!kind || jobs.depleted(c, kind, f.x, f.z)) return;
    return { auto: "forage", mode: "pack", x: f.x, z: f.z, material: "berries", item: "core:berry", amount: BERRIES, label: "Picking berries to eat" };
  }

  /** An act of the mind's own has its turn: go on to its place, stay there, or it is done. Else what is wrong, in words. */
  dwell(c: Client, st: EeState, a: Assignment): "go" | "stay" | "done" | string {
    const { records, world } = this.ctx, me = records.byPid.get(c.pid);
    if (!me || c.ent < 0) return "You need a living survivor";
    const f = read(world, c, st, me);
    if (a.auto === "flee") {
      const h = this.head(c);
      // Out of its sight and reach the escape is over: he goes back to work at once, somewhere it is not.
      if (world.tick - h.threatAt > TICK_RATE) {
        h.turn = 0;
        return "done";
      }
      if (Math.hypot(a.x - f.x, a.z - f.z) <= (a.reach ?? 1) + 1) {
        const to = this.danger.refuge(c, st, h.threat!, h.turn++);
        a.x = to.x;
        a.z = to.z;
        if (Number.isFinite(to.y)) a.y = to.y;
        else delete a.y;
      }
      return "go";
    }
    if (a.auto !== "drink") return "go";
    if (f.water >= DRINK_TO) return "done";
    if (f.depth > 0) return "stay";
    return Math.hypot(a.x - f.x, a.z - f.z) <= (a.reach ?? 1) + 1 ? "No water to stand in here" : "go";
  }

  /** An act of the mind's own ended. A failure bars its target for a while, never the need. */
  finish(c: Client, a: Assignment, why?: string): void {
    if (!why) return;
    const h = this.head(c), until = this.ctx.world.tick + BAR_SECONDS * TICK_RATE;
    if (a.auto === "drink") h.bars.set("water@" + cell(a.x, a.z), until);
    else if (a.auto === "pantry") h.bars.set("box@" + a.target, until);
    else if (a.auto === "forage") h.bars.set("berries@" + cell(a.x, a.z), until);
  }
}
