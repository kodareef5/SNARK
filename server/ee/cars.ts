// A scavenger inspects a parked street car. Only a garage order may get in.
import { rare } from "./pack.ts";
import { CHUNK_SIZE } from "../../shared/coords.ts";
import { BOX_OPEN, BOX_SELF, MOVE_AUTO, RESULT_OK, SESSION_ALIVE } from "../../shared/net/protocol.ts";
import { F_ALIVE, F_HELD, F_PLAYER, F_PROP } from "../../shared/sim/entities.ts";
import { isSkateboard, isWheelVehicle } from "../../shared/sim/vehicle.ts";
import type { Client } from "../game.ts";
import { roadworthy } from "../led-rides.ts";
import { LOOT_TAG } from "../loot.ts";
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
}

interface Spot { x: number; z: number }

export interface CarTrip extends Spot {
  mode: "cars" | "garage";
  until: number;
  seen?: number[];
  only?: boolean;
  target?: number;
  driving?: Spot;
  parked?: number;
}

const RANGE = 150;
const LIMIT = 3;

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
    if (t.mode === "garage") return home > 22 && roadworthy(world, e, home / 7 + 10);
    const car = records.byPid.get(pid)!;
    return car.extra.has(LOOT_TAG) || !t.only && !!car.inv?.used();
  }

  nearby(c: Client, radius: number, seen?: Map<number, number>): (Spot & { car: number }) | undefined {
    const { records, world: { tick, ents } } = this.ctx;
    const skip = [...travelPolicy(records.byPid.get(c.pid)).excluded];
    if (seen) for (const [key, until] of seen) if (key < 0 && until > tick) skip.push(-key);
    const x = ents.x[c.ent]!, z = ents.z[c.ent]!;
    const e = this.closest(c, { mode: "cars", x, z, until: tick, only: true }, skip);
    if (e >= 0 && Math.hypot(x - ents.x[e]!, z - ents.z[e]!) <= radius) return { x: ents.x[e]!, z: ents.z[e]!, car: ents.pid[e]! };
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
      if (led.riding(c)) return { kind: "wait", words: "Driving the car home" };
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
      return { kind: "go", x, y: NaN, z, reach: 1, words: "Walking to a parked car" };
    }
    if (t.mode === "cars") {
      delete t.target;
      return this.loot(c, e, t.only);
    }
    const place = this.spot(c, t, e);
    if (!place) return { kind: "blocked", words: "No safe parking space by home" };
    if (!led.park(c, e, place.x, place.z)) {
      delete t.target;
      return { kind: "wait", words: "I could not board that car" };
    }
    t.driving = place;
    return { kind: "wait", words: "Taking the driver seat" };
  }
}
