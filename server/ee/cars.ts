// Searching for supplies never boards a car. A collection trip drives an unclaimed car before keeping it.
import { KEEP_REACH } from "../../shared/sim/balls.ts";
import { FLAG_BLUEPRINT } from "../../shared/sim/items.ts";
import type { Balls } from "../balls.ts";
import { carKinds, carWish, firsts, recordKind } from "./catalogue.ts";
import { rememberCatch } from "./ownership.ts";
import { rare } from "./pack.ts";
import { CHUNK_SIZE } from "../../shared/coords.ts";
import { BOX_OPEN, BOX_SELF, MOVE_AUTO, RESULT_OK, SESSION_ALIVE } from "../../shared/net/protocol.ts";
import { F_ALIVE, F_HELD, F_PLAYER, F_PROP } from "../../shared/sim/entities.ts";
import { isSkateboard, isWheelVehicle } from "../../shared/sim/vehicle.ts";
import type { Client } from "../game.ts";
import { roadworthy } from "../led-rides.ts";
import { LOOT_TAG } from "../loot.ts";
import { placeFree } from "../place.ts";
import type { Urban } from "../urban.ts";
import { vehicleRestY } from "../vehicle-ball-place.ts";
import { vehiclePlaceFree, type VehicleService } from "../vehicle-service.ts";
import type { Jobs } from "./jobs.ts";
import type { ProductionStep } from "./production.ts";
import type { AfterDeath } from "./recovery.ts";
import { travelPolicy } from "./settings.ts";

export interface CarContext extends AfterDeath {
  jobs: Jobs;
  urban: Urban;
  vehicles: VehicleService;
  balls: Balls;
  /** Where the map parks its cars: public, as its wrecks and mailboxes are. Whether one stands there now he sees on the spot. */
  carPlaces?(): readonly CarPlace[];
}

export interface CarPlace {
  readonly origin: string;
  readonly at: { readonly kind: string; readonly x: number; readonly y?: number; readonly z: number };
}

interface Spot { x: number; z: number }

export interface CarTrip extends Spot {
  mode: "cars" | "garage" | "collection";
  boarded?: boolean;
  faced?: number;
  collected?: number;
  until: number;
  seen?: number[];
  only?: boolean;
  target?: number;
  driving?: Spot;
  parked?: number;
}

const RANGE = 150;
/** Metres round a parking place he judges its cars over from home: as far as he looks round him when he gets there (closest). */
const DUD_NEAR = RANGE;
const LIMIT = 3;
/**
 * Metres off a car's corners he rounds it at, how near its sides a straight walk may pass (he slides along one he only
 * brushes), and how near a corner counts as at it: a walk ends a step short of its place.
 */
const ROUND = 1, SKIRT = .15, AT_CORNER = 1.1;

/** Whether the line between two points of a car's own frame passes through a box of half sizes (w, l) about its middle. */
function crosses(ax: number, az: number, bx: number, bz: number, w: number, l: number): boolean {
  let from = 0, to = 1;
  for (const [a, d, half] of [[ax, bx - ax, w], [az, bz - az, l]] as const) {
    if (Math.abs(d) < 1e-6) {
      if (Math.abs(a) >= half) return false;
      continue;
    }
    const p = (-half - a) / d, q = (half - a) / d;
    from = Math.max(from, Math.min(p, q));
    to = Math.min(to, Math.max(p, q));
  }
  return from < to;
}

export class Cars {
  private readonly ctx: CarContext;

  constructor(ctx: CarContext) {
    this.ctx = ctx;
  }

  private eligible(c: Client, t: CarTrip, e: number, skip: number[]): boolean {
    const { urban, world, records, ee } = this.ctx, { ents, reg } = world;
    const pid = ents.pid[e]!, def = reg.vehicle[ents.kind[e]!];
    if (!def || !isWheelVehicle(def) || isSkateboard(def) || def.spec.kingpin || !def.seats.some(s => s.driver) ||
        (ents.flags[e]! & (F_ALIVE | F_HELD | F_PLAYER | F_PROP)) !== F_ALIVE || ents.driven[e] || skip.includes(pid) ||
        urban.busy(e) || !urban.freeStreetCar(e)) return false;
    const x = ents.x[e]!, z = ents.z[e]!, home = Math.hypot(x - t.x, z - t.z);
    if (home > 2 * RANGE || Math.abs(ents.y[e]! - ents.y[c.ent]!) > 5 || !ee.safeTrip(c, x, z, false)) return false;
    if (t.mode === "collection") {
      return this.wants(c, reg.ids[ents.kind[e]!]!) && roadworthy(world, e, 20);
    }
    if (t.mode === "garage") return home > 22 && roadworthy(world, e, home / 7 + 10);
    const car = records.byPid.get(pid)!;
    return car.extra.has(LOOT_TAG) || !t.only && !!car.inv?.used();
  }

  /** Whether his collection lacks a car of the kind: the one he was asked for, or else any he never had. */
  private wants(c: Client, kind: string): boolean {
    const { world, records } = this.ctx, me = records.byPid.get(c.pid)!, asked = carWish(world, me);
    return asked ? kind === asked : carKinds(world).includes(kind) && !firsts.list(me).some(row => row.kind === kind);
  }

  /** The parking place nearest `from`, within `radius` of `home`, of a kind his collection lacks. */
  place(c: Client, from: Spot, home: Spot, radius: number, rests: (origin: string) => boolean): CarPlace | undefined {
    const { world: { hf }, ee } = this.ctx;
    let best: CarPlace | undefined, least = Infinity;
    for (const p of this.ctx.carPlaces?.() ?? []) {
      const { kind, x, y, z } = p.at, d = Math.hypot(x - from.x, z - from.z);
      if (d >= least || Math.hypot(x - home.x, z - home.z) > radius || rests(p.origin) || !this.wants(c, kind) || this.dud(p.at)) continue;
      // On a deck or in a shed over the ground he would land on its roof.
      const ground = hf.heightAt(x, z);
      if (y !== undefined && Math.abs(y - ground) > 3 || hf.waterTop(x, ground, z) > ground || !ee.safeTrip(c, x, z)) continue;
      best = p;
      least = d;
    }
    return best;
  }

  /**
   * Whether the cars of a kind that stand at a parking place would none of them run. Miami's one bus has a dead engine:
   * he flew two kilometres to it six times, some four minutes each, and found every time that it would not go. The
   * server knows every parked car, near or far, so he looks from home. Where none stands he goes and sees, as before.
   */
  private dud(at: CarPlace["at"]): boolean {
    const { world, urban } = this.ctx, { ents, dims, reg } = world;
    const lo = (v: number) => Math.max(0, Math.floor((v - DUD_NEAR) / CHUNK_SIZE));
    const hi = (v: number, size: number) => Math.min(size - 1, Math.floor((v + DUD_NEAR) / CHUNK_SIZE));
    let seen = false;
    for (let cz = lo(at.z); cz <= hi(at.z, dims.chunksZ); cz++) for (let cx = lo(at.x); cx <= hi(at.x, dims.chunksX); cx++) {
      for (let e = ents.chunkHead[cz * dims.chunksX + cx]!; e >= 0; e = ents.next[e]!) {
        if (ents.vrow[e]! < 0 || ents.team[e] || reg.ids[ents.kind[e]!] !== at.kind || !urban.freeStreetCar(e) ||
            Math.hypot(ents.x[e]! - at.x, ents.z[e]! - at.z) > DUD_NEAR) continue;
        if (roadworthy(world, e, 20)) return false;
        seen = true;
      }
    }
    return seen;
  }

  /** Dry, free ground beside a parking place to land on: the suit comes down on the very spot it is sent to, and that is the car's roof. */
  landing(at: Spot, from: Spot): Spot {
    const { world } = this.ctx, { hf } = world, toward = Math.atan2(from.x - at.x, from.z - at.z);
    for (const d of [12, 18]) for (const turn of [0, 1, -1, 2, -2, 3, -3, 4]) {
      const a = toward + turn * Math.PI / 4, x = at.x + Math.sin(a) * d, z = at.z + Math.cos(a) * d, y = hf.heightAt(x, z);
      if (hf.waterTop(x, y, z) <= y && placeFree(world, x, y, z, .5, 1.8)) return { x, z };
    }
    return { x: at.x, z: at.z };
  }

  nearby(c: Client, radius: number, seen?: Map<number, number>): (Spot & { car: number }) | undefined {
    const { records, world: { tick, ents } } = this.ctx;
    const skip = [...travelPolicy(records.byPid.get(c.pid)).excluded];
    if (seen) for (const [key, until] of seen) if (key < 0 && until > tick) skip.push(-key);
    const x = ents.x[c.ent]!, z = ents.z[c.ent]!;
    const e = this.closest(c, { mode: "cars", x, z, until: tick, only: true }, skip);
    if (e >= 0 && Math.hypot(x - ents.x[e]!, z - ents.z[e]!) <= radius) return { x: ents.x[e]!, z: ents.z[e]!, car: ents.pid[e]! };
  }

  candidate(c: Client, t: CarTrip): number {
    return this.closest(c, t, travelPolicy(this.ctx.records.byPid.get(c.pid)).excluded);
  }

  private closest(c: Client, t: CarTrip, skip: number[]): number {
    const { ents, dims } = this.ctx.world, x = ents.x[c.ent]!, z = ents.z[c.ent]!;
    const lo = (v: number) => Math.max(0, Math.floor((v - RANGE) / CHUNK_SIZE));
    const hi = (v: number, size: number) => Math.min(size - 1, Math.floor((v + RANGE) / CHUNK_SIZE));
    let best = RANGE, found = -1;
    for (let cz = lo(z); cz <= hi(z, dims.chunksZ); cz++) for (let cx = lo(x); cx <= hi(x, dims.chunksX); cx++) {
      for (let e = ents.chunkHead[cz * dims.chunksX + cx]!; e >= 0; e = ents.next[e]!) {
        if (ents.vrow[e]! < 0 || ents.team[e] || t.seen?.includes(ents.pid[e]!)) continue;
        const d = Math.hypot(x - ents.x[e]!, z - ents.z[e]!);
        if (d >= best || !this.eligible(c, t, e, skip)) continue;
        found = e;
        best = d;
      }
    }
    return found;
  }

  private spot(c: Client, t: CarTrip, e: number): Spot | null {
    const { world, ee } = this.ctx, { ents, reg } = world, def = reg.vehicle[ents.kind[e]!]!;
    if (t.mode === "collection") {
      const yaw = ents.vehicleYaw[ents.vrow[e]!]!;
      for (const d of [12, 9]) {
        const x = ents.x[e]! + Math.sin(yaw) * d, z = ents.z[e]! + Math.cos(yaw) * d;
        const y = vehicleRestY(world, def, x, z, yaw);
        if (Number.isFinite(y) && vehiclePlaceFree(world, x, y, z, yaw, def) && ee.safeTrip(c, x, z, false)) return { x, z };
      }
      return null;
    }
    const dx = ents.x[e]! - t.x, dz = ents.z[e]! - t.z;
    const side = Math.round(Math.atan2(dx, dz) * 2 / Math.PI);
    // Try a row on the approach side first so the car stops short of the house.
    for (const turn of [0, 1, -1, 2]) {
      const yaw = (side + turn) * Math.PI / 2, a = Math.sin(yaw), b = Math.cos(yaw);
      for (const offset of [0, -9, 9]) {
        const x = t.x + a * 14 + b * offset, z = t.z + b * 14 - a * offset;
        const y = vehicleRestY(world, def, x, z, yaw);
        if (Number.isFinite(y) && vehiclePlaceFree(world, x, y, z, yaw, def) && ee.safeTrip(c, x, z, false)) return { x, z };
      }
    }
    return null;
  }

  private loot(c: Client, e: number, selective = false): ProductionStep {
    const { world, items, vehicles, containers, move, records } = this.ctx, { ents } = world;
    const pid = ents.pid[e]!, me = records.byPid.get(c.pid)!;
    if (vehicles.inspect(c, ents.handleOf(e)) !== RESULT_OK || c.open !== pid) return { kind: "wait", words: "That hold is out of reach" };
    let took = 0;
    try {
      const inv = containers.openOf(c)?.inv, bag = items.inv(me), table = items.table;
      if (!inv || !inv.used()) return { kind: "wait", words: "That hold is empty" };
      for (let i = 0; i < inv.bag; i++) {
        if (!inv.count[i] || selective && !rare.has(world.reg.ids[inv.item[i]!]!)) continue;
        const item = inv.item[i]!, kg = table.weight[item]!, room = .9 * (me.carryWeight?.[1] ?? Infinity) - bag.weight(table);
        const slots = bag.room(item, inv.quality[i]!, table, inv.flags[i]!, inv.editionOf(i), inv.dyeOf(i));
        const n = Math.min(slots, inv.count[i]!, kg ? Math.floor(room / kg) : Infinity);
        if (n > 0 && move(c, BOX_OPEN, i, BOX_SELF, MOVE_AUTO, n, item) === RESULT_OK) took += n;
      }
    } finally {
      if (c.open === pid) containers.close(c);
    }
    return took ? { kind: "done", words: "Bringing the car supplies home" } : { kind: "blocked", words: "I could not carry the car supplies" };
  }

  private keep(c: Client, t: CarTrip): ProductionStep {
    const { world, records, led, balls, items, containers, urban, ee } = this.ctx, { ents, reg } = world;
    const me = records.byPid.get(c.pid)!, e = records.entOf.get(t.target!) ?? -1, car = records.byPid.get(t.target!);
    if (!car || e < 0 || !t.boarded || !me.team || me.team !== car.team || !car.claim?.driven ||
        car.claim.from || !urban.parked(e) || urban.busy(e) || car.inv?.used() || car.extra.has(LOOT_TAG))
      return { kind: "blocked", words: "Leaving the car parked" };
    const bag = items.inv(me), ball = reg.index.get("core:soul_ball")!;
    if (!bag.total(ball) || !ee.work?.production.projects.hold(c, me, ball))
      return { kind: "blocked", words: "I need a free hand and a soul ball" };
    const x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!;
    led.face(c, x, y, z);
    t.faced ??= world.tick;
    if (world.tick === t.faced || containers.target(c, KEEP_REACH) !== e)
      return world.tick - t.faced < 90 ? { kind: "wait", words: "Facing my car" } : { kind: "blocked", words: "My car is out of reach" };
    const slot = bag.item.findIndex((i, s) => i === ball && !(bag.flags[s]! & FLAG_BLUEPRINT));
    if (slot < 0) return { kind: "blocked", words: "I need an empty soul ball" };
    const why = balls.keepIn(me, slot, e);
    if (why) return { kind: "blocked", words: why };
    rememberCatch(records, me, car);
    recordKind(me, reg.ids[car.kind]!, 1);
    t.collected = car.pid;
    ee.touch(c);
    return { kind: "done", words: "Bringing the car home in a soul ball" };
  }

  /**
   * Where he walks next for the door at (x, z) of car `e`: the door, or the corner of the car that is in his way. A way
   * on foot is planned round buildings alone, and from the far side he pushed at the car until his time ran out.
   */
  private toDoor(c: Client, e: number, x: number, z: number): Spot {
    const { ents, reg } = this.ctx.world, { halfWidth, halfLength } = reg.vehicle[ents.kind[e]!]!.spec;
    const yaw = ents.vehicleYaw[ents.vrow[e]!]!, s = Math.sin(yaw), k = Math.cos(yaw), cx = ents.x[e]!, cz = ents.z[e]!;
    const inside = (px: number, pz: number): [number, number] => [(px - cx) * k - (pz - cz) * s, (px - cx) * s + (pz - cz) * k];
    const [ax, az] = inside(ents.x[c.ent]!, ents.z[c.ent]!), [dx, dz] = inside(x, z);
    const blocked = (px: number, pz: number, qx: number, qz: number) => crosses(px, pz, qx, qz, halfWidth + SKIRT, halfLength + SKIRT);
    if (!blocked(ax, az, dx, dz)) return { x, z };
    let best: [number, number] | undefined, least = Infinity;
    for (const i of [-1, 1]) for (const j of [-1, 1]) {
      const px = i * (halfWidth + ROUND), pz = j * (halfLength + ROUND), d = Math.hypot(px - ax, pz - az);
      // Not the corner he stands at, and none he could reach only through the car.
      if (d < AT_CORNER || blocked(ax, az, px, pz)) continue;
      const left = d + Math.hypot(dx - px, dz - pz) + (blocked(px, pz, dx, dz) ? 2 * halfWidth : 0);
      if (left < least) (best = [px, pz]), (least = left);
    }
    return best ? { x: cx + best[0] * k + best[1] * s, z: cz - best[0] * s + best[1] * k } : { x, z };
  }

  cancel(c: Client, t: CarTrip): void {
    if (t.driving && this.ctx.led.riding(c)) this.ctx.led.halt(c);
  }

  step(c: Client, t: CarTrip): ProductionStep {
    const { world, led, records, urban } = this.ctx, { ents, reg } = world;
    if (c.ent < 0 || !c.led || c.closed || c.state !== SESSION_ALIVE || world.tick >= t.until) {
      this.cancel(c, t);
      return { kind: "blocked", words: "The car trip ended" };
    }
    if (t.driving) {
      if (c.drive >= 0 && ents.pid[c.drive] === t.target) t.boarded = true;
      if (led.riding(c)) return { kind: "wait", words: t.mode === "collection" ? "Taking a short drive" : "Driving the car home" };
      if (t.mode === "collection") return this.keep(c, t);
      const e = records.entOf.get(t.target!);
      if (e !== undefined && world.trust.sameTribe(ents.team[c.ent]!, ents.team[e]!)) {
        const x = ents.x[e]!, z = ents.z[e]!;
        if (!urban.parked(e) || Math.hypot(x - t.driving.x, z - t.driving.z) >= 6) {
          return { kind: "blocked", words: "I had to leave the car at " + Math.round(x) + ", " + Math.round(z) };
        }
        t.parked = (t.parked ?? 0) + 1;
      }
      delete t.target;
      delete t.driving;
    }
    if (c.open || c.drive >= 0 || ents.seat[c.ent] || led.riding(c)) return { kind: "blocked", words: "I need free hands and feet" };
    const seen = t.seen ??= [], skip = travelPolicy(records.byPid.get(c.pid)).excluded;
    let e = t.target ? records.entOf.get(t.target) ?? -1 : -1;
    if (e < 0 || !this.eligible(c, t, e, skip)) {
      delete t.target;
      e = t.only || seen.length >= LIMIT ? -1 : this.closest(c, t, skip);
      if (e < 0) return t.parked ? { kind: "done", words: "Parked " + t.parked + " by home" } :
        { kind: "blocked", words: t.mode === "cars" ? "No supplies in accessible street cars nearby" : "No more street cars I can bring home" };
      t.target = ents.pid[e]!;
      seen.push(t.target);
    }
    const seat = reg.vehicle[ents.kind[e]!]!.seats.find(s => s.driver)!;
    const door = [0, 0, 0];
    urban.door(e, seat, reg.move[ents.kind[c.ent]!]!.radius, door);
    const x = door[0]!, z = door[2]!;
    if (Math.hypot(ents.x[c.ent]! - x, ents.z[c.ent]! - z) > 1.1) {
      const to = this.toDoor(c, e, x, z), door = to.x === x && to.z === z;
      return { kind: "go", ...to, y: NaN, reach: door ? 1 : .6, words: "Walking to a parked car" };
    }
    if (t.mode === "cars") {
      delete t.target;
      return this.loot(c, e, t.only);
    }
    if (t.mode === "collection") {
      const record = records.byPid.get(t.target!)!, me = records.byPid.get(c.pid)!;
      if (!this.ctx.items.inv(me).total(reg.index.get("core:soul_ball")!)) return { kind: "blocked", words: "No empty soul ball" };
      if (record.extra.has(LOOT_TAG) || record.inv?.used()) {
        this.loot(c, e);
        if (record.extra.has(LOOT_TAG) || record.inv?.used()) return { kind: "blocked", words: "I would leave cargo behind" };
        return { kind: "wait", words: "Emptying the car before the drive" };
      }
    }
    const place = this.spot(c, t, e);
    if (!place) return { kind: "blocked", words: t.mode === "collection" ? "No room to drive it here" : "No safe parking space by home" };
    if (!led.park(c, e, place.x, place.z)) {
      delete t.target;
      return { kind: "wait", words: "I could not board that car" };
    }
    t.driving = place;
    return { kind: "wait", words: "Taking the driver seat" };
  }
}
