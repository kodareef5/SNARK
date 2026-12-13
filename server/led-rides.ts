// The survivor borrows an idle tribe ride for one leg. Boarding, travel and exit all use the ordinary player systems.
import { mountSeats } from "../shared/anim/seat.ts";
import { chooseTravel, type TravelOption } from "../shared/autopilot/index.ts";
import { CHUNK_SIZE, TICK_RATE } from "../shared/coords.ts";
import { BTN_JUMP, MF_DOWN, MF_LADEN, MF_OUT, MF_ROOTED, MODE_FLYER, STAMINA_UNITS } from "../shared/sim/character.ts";
import { F_ALIVE, F_GROUNDED, F_HELD, F_PLAYER, F_PROP } from "../shared/sim/entities.ts";
import { isSkateboard, isWheelVehicle } from "../shared/sim/vehicle.ts";
import { vehicleWouldRun } from "../shared/sim/vehicle-presentation.ts";
import { V_HEALTH } from "../shared/sim/vitals.ts";
import type { Behavior } from "./behavior.ts";
import type { Build } from "./build.ts";
import type { Devices } from "./devices.ts";
import type { Teleports } from "./teleport.ts";
import type { CastHost } from "./cast/host.ts";
import { castBeast } from "./cast/mark.ts";
import type { travelPolicy } from "./ee/settings.ts";
import type { Flight } from "./flight.ts";
import type { Client } from "./game.ts";
import type { Lead } from "./led.ts";
import { LedFlyer } from "./led-flyer.ts";
import { LedRoad, LedRunner } from "./led-road.ts";
import type { EntityRecord, Records } from "./records.ts";
import type { Riding } from "./riding.ts";
import type { Urban } from "./urban.ts";
import type { ServerWorld } from "./world.ts";

type Policy = ReturnType<typeof travelPolicy>;
type Mode = "car" | "ride" | "fly";
type Stage = "approach" | "boarding" | "travel" | "stopping" | "exiting";
type Outcome = "wait" | "walk" | "retry" | "release";

export interface RideContext {
  world: ServerWorld;
  records: Records;
  riding: Riding;
  urban: Urban;
  cast: CastHost;
  flight: Flight;
  mind: Behavior;
  devices: Devices;
  build: Build;
  teleports(): Teleports;
  free(c: Client): boolean;
  policy(c: Client): Policy;
  team(rec: EntityRecord): number;
  available(c: Client, e: number): boolean;
  board(c: Client, e: number, yaw: number, pitch: number): boolean;
  unsafe(c: Client, ax: number, az: number, x: number, z: number, escape: boolean): boolean;
}

const NEAR = 48;
const MAX_TRIES = 3;
const HEALTH = 0.35;
const STALL = 20 * TICK_RATE;

function healthy(ctx: RideContext, rec: EntityRecord): boolean {
  const v = rec.vitals;
  return !!v && v.at(V_HEALTH, ctx.world.tick) > HEALTH * v.max[V_HEALTH]!;
}

export function roadworthy(world: ServerWorld, e: number, seconds: number): boolean {
  const { ents, reg } = world, v = ents.vrow[e]!, def = reg.vehicle[ents.kind[e]!];
  return v >= 0 && !!def && isWheelVehicle(def) && !isSkateboard(def) && !def.spec.kingpin &&
    def.seats.some(s => s.driver) && ents.fuel[v]! >= def.spec.fuelPerSecond * seconds &&
    vehicleWouldRun(ents.fuel[v]!, ents.vehicleEngineCondition[v]!, ents.vehicleHullCondition[v]!, ents.vehicleFlooding[v]!) &&
    1 - 2 * (ents.vehicleQx[v]! ** 2 + ents.vehicleQz[v]! ** 2) >= 0.7;
}

function usable(ctx: RideContext, l: Lead, rec: EntityRecord, e: number, mode: Mode, policy: Policy, parking = false): boolean {
  const { world, riding, urban } = ctx, { ents, reg } = world, c = l.c;
  if ((!parking && !policy[mode]) || policy.excluded.includes(rec.pid) || rec.dead || rec.out || rec.grown || rec.stored ||
      (parking ? !urban.freeStreetCar(e) : !world.trust.sameTribe(ents.team[l.e]!, ctx.team(rec))) || !healthy(ctx, rec) ||
      (ents.flags[e]! & (F_ALIVE | F_GROUNDED | F_HELD | F_PLAYER | F_PROP)) !== (F_ALIVE | F_GROUNDED) ||
      ents.driven[e] || ents.seat[e] || (ents.mflags[e]! & (MF_DOWN | MF_OUT | MF_ROOTED | MF_LADEN)) || !ctx.available(c, e)) return false;
  const left = Math.hypot(l.gx - ents.x[e]!, l.gz - ents.z[e]!);
  if (mode === "car") return urban.parked(e) && !urban.busy(e) && roadworthy(world, e, left / 7 + 10);
  const rated = rec.carryWeight, carried = ctx.records.byPid.get(c.pid)?.carryWeight?.[0] ?? 0;
  const p = reg.tamedMove[rec.kind];
  return !!p && !p.aquatic && !castBeast(rec) && !rec.wander && !rec.follow && !riding.occupied(e) &&
    Math.hypot(ents.vx[e]!, ents.vy[e]!, ents.vz[e]!) < 0.45 &&
    (!rated || rated[0] + carried * reg.riderWeight[rec.kind]! < 0.85 * rated[1]) &&
    ents.stamina[e]! >= ents.staminaMax[e]! * STAMINA_UNITS * 0.5 &&
    !!mountSeats(reg, rec.kind, rec.saddle)?.some(s => s.driver);
}

function* nearby(ctx: RideContext, l: Lead, policy: Policy) {
  const { world, records } = ctx, { ents, reg, dims } = world;
  const here = l.e, x = ents.x[here]!, z = ents.z[here]!;
  const lo = (v: number) => Math.max(0, Math.floor((v - NEAR) / CHUNK_SIZE));
  const hi = (v: number, size: number) => Math.min(size - 1, Math.floor((v + NEAR) / CHUNK_SIZE));
  for (let cz = lo(z); cz <= hi(z, dims.chunksZ); cz++) for (let cx = lo(x); cx <= hi(x, dims.chunksX); cx++) {
    for (let e = ents.chunkHead[cz * dims.chunksX + cx]!; e >= 0; e = ents.next[e]!) {
      if (ents.team[e] !== ents.team[here] || !ents.team[e] || e === here || l.tried.has(ents.pid[e]!)) continue;
      const px = ents.x[e]!, pz = ents.z[e]!, approach = Math.hypot(px - x, pz - z);
      if (approach > NEAR || Math.abs(ents.y[e]! - ents.y[here]!) > 5) continue;
      const rec = records.byPid.get(ents.pid[e]!);
      if (!rec) continue;
      const mode: Mode = reg.vehicle[rec.kind] ? "car" : reg.flies[rec.kind] ? "fly" : "ride";
      if (!usable(ctx, l, rec, e, mode, policy) || ctx.unsafe(l.c, x, z, px, pz, false)) continue;
      yield { e, rec, px, pz, approach, mode };
    }
  }
}

export function flyerDelay(ctx: RideContext, l: Lead, policy: Policy): number {
  const { ents, reg } = ctx.world;
  const walk = reg.tamedMove[ents.kind[l.e]!]!.walkSpeed;
  let best = Infinity;
  for (const { approach } of nearby(ctx, l, { ...policy, ride: false, car: false })) best = Math.min(best, approach / walk + 5);
  return best;
}

export function chooseRide(ctx: RideContext, l: Lead, suit: boolean): LedRide | null {
  const { ents, reg } = ctx.world, policy = ctx.policy(l.c);
  if ((!policy.ride && !policy.car && !policy.fly) || l.tried.size >= MAX_TRIES) return null;
  const left = Math.hypot(l.gx - ents.x[l.e]!, l.gz - ents.z[l.e]!);
  const walk = reg.tamedMove[ents.kind[l.e]!]!.walkSpeed;
  const ways: TravelOption[] = [{ id: "walk", seconds: left / walk, personal: true }];
  if (suit) ways.push({ id: "suit", seconds: left / 16 + 3, personal: true });
  const rides = new Map<string, LedRide>();
  for (const { e, rec, px, pz, approach, mode } of nearby(ctx, l, policy)) {
    const p = reg.tamedMove[rec.kind]!;
    const speed = mode === "car" ? 9 : (mode === "fly" ? p.flySpeed : p.walkSpeed * (1 + p.sprintMul) / 2) * ents.speedQ[e]! / 1000;
    const id = mode + ":" + rec.pid;
    const seconds = approach / walk + Math.hypot(l.gx - px, l.gz - pz) / speed + (mode === "fly" ? 5 : 3);
    // A drop hunter values a usable flyer for the return leg too.
    ways.push({ id, seconds: l.preferFlyer && mode === "fly" ? seconds * .8 : seconds });
    rides.set(id, new LedRide(ctx, l.c, e, rec.pid, mode, seconds));
  }
  return rides.get(chooseTravel(ways) ?? "") ?? null;
}

export class LedRide {
  readonly e: number;
  readonly gen: number;
  readonly pid: number;
  readonly mode: Mode;
  readonly seconds: number;
  readonly door: number[];
  private readonly ctx: RideContext;
  private readonly parking: boolean;
  private readonly c: Client;
  stage: Stage = "approach";
  private road: LedRoad | LedRunner | null = null;
  private flyer: LedFlyer | null = null;
  private next = 0;
  private best = Infinity;
  private since = 0;
  private failed = false;
  private attempts = 0;
  private land = false;

  constructor(ctx: RideContext, c: Client, e: number, pid: number, mode: Mode, seconds: number, parking = false) {
    this.ctx = ctx;
    this.c = c;
    this.e = e;
    this.pid = pid;
    this.mode = mode;
    this.seconds = seconds;
    this.parking = parking;
    const { ents, reg } = ctx.world;
    this.gen = ents.gen[e]!;
    this.door = [ents.x[e]!, ents.y[e]!, ents.z[e]!];
    if (mode === "car") {
      const seat = reg.vehicle[ents.kind[e]!]!.seats.find(s => s.driver)!;
      ctx.urban.door(e, seat, reg.move[ents.kind[c.ent]!]!.radius, this.door);
    }
  }

  private readonly unsafe = (ax: number, az: number, x: number, z: number, escape: boolean) =>
    this.ctx.unsafe(this.c, ax, az, x, z, escape);

  private seats() {
    return this.mode === "car" ? this.ctx.urban : this.ctx.riding;
  }

  ownsSeat(): boolean {
    const { c, e, gen, stage } = this, { ents } = this.ctx.world;
    return stage !== "approach" && !c.apart && (c.drive < 0 || (c.drive === e && c.driveGen === gen)) &&
      (!ents.seat[c.ent] || (ents.seat[c.ent] === e + 1 && ents.seatGen[c.ent] === gen));
  }

  near(): boolean {
    const { c, e, door } = this, { ents, reg } = this.ctx.world;
    if (ents.gen[e] !== this.gen || ents.pid[e] !== this.pid) return false;
    if (this.mode === "car") return Math.hypot(ents.x[c.ent]! - door[0]!, ents.z[c.ent]! - door[2]!) <= 1.1;
    // A sloped ray needs more reach than the flat distance to the body.
    return Math.hypot(ents.x[c.ent]! - ents.x[e]!, ents.z[c.ent]! - ents.z[e]!) <= reg.bodyRadius[ents.kind[e]!]! + 2.5;
  }

  board(l: Lead): boolean {
    const { c, e, ctx } = this, { ents } = ctx.world, rec = ctx.records.byPid.get(this.pid);
    if (!rec || ents.gen[e] !== this.gen || ents.pid[e] !== this.pid || !this.near() ||
        !usable(ctx, l, rec, e, this.mode, ctx.policy(c), this.parking) ||
        this.unsafe(ents.x[l.e]!, ents.z[l.e]!, ents.x[e]!, ents.z[e]!, false)) return false;
    if (this.parking) l.keys.collect = this.pid;
    if (!ctx.board(c, e, l.yaw, l.pitch)) return false;
    this.stage = "boarding";
    return true;
  }

  redirect(land: boolean, urgent = false): void {
    this.land = land;
    if (urgent && this.mode !== "fly") this.failed = false;
    if (!land && this.stage === "stopping" && !this.failed) {
      this.stage = "travel";
      this.flyer = null;
    }
    this.road = null;
    this.best = Infinity;
  }

  stepped(): void {
    if (this.stage === "travel") this.flyer?.stepped(this.c);
  }

  stop(): void {
    if (this.parking && this.c.led) delete this.c.led.collect;
    this.flyer?.stop();
    const seats = this.seats(), pending = seats.occupancy.pending(this.c.pid);
    if (pending?.host === this.pid && pending.kind === "enter") seats.dismount(this.c);
  }

  private atRest(): boolean {
    const { ents } = this.ctx.world, e = this.e;
    return !!(ents.flags[e]! & F_GROUNDED) && ents.mode[e] !== MODE_FLYER &&
      Math.hypot(ents.vx[e]!, ents.vy[e]!, ents.vz[e]!) < 0.45;
  }

  turn(l: Lead): Outcome {
    const { ctx, c, e, pid, mode } = this, { world } = ctx, { ents, tick } = world;
    const seats = this.seats(), pending = seats.occupancy.pending(c.pid), keys = l.keys;
    keys.moveX = keys.moveZ = keys.buttons = 0;
    keys.yaw = l.yaw;
    keys.pitch = l.pitch;
    if (mode === "car" && c.drive === e) keys.buttons = BTN_JUMP;
    if (pending?.host === pid) return "wait";
    if (c.drive !== e || c.driveGen !== this.gen || ents.pid[e] !== pid) {
      if (c.drive >= 0 || ents.seat[l.e]) return "release";
      return this.stage === "exiting" && !this.failed ? "walk" : "retry";
    }
    if (this.stage === "boarding") this.stage = "travel";
    const x = ents.x[e]!, z = ents.z[e]!, rec = ctx.records.byPid.get(pid);
    if (!rec || !world.trust.sameTribe(ents.team[l.e]!, ctx.team(rec))) return "release";
    if (this.stage === "travel") {
      if ((tick + e) % TICK_RATE === 0 || !Number.isFinite(this.best)) {
        const policy = ctx.policy(c);
        if ((!this.parking && !policy[mode]) || policy.excluded.includes(pid) || !healthy(ctx, rec) ||
            (mode === "car" && !roadworthy(world, e, 5)) || (ents.mflags[e]! & (MF_ROOTED | MF_LADEN))) this.failed = true;
      }
      const d = Math.hypot(l.gx - x, l.gz - z);
      if (d < this.best - 1) {
        this.best = d;
        this.since = tick;
      } else if (mode !== "fly" && tick - this.since > STALL) this.failed = true;
      const stop = this.land || this.failed;
      if (mode === "fly") {
        this.flyer ??= new LedFlyer(world, ctx.flight, e, this.unsafe);
        const state = this.flyer.turn(l, keys, stop);
        if (state === "flying") return "wait";
        if (!(ents.flags[e]! & F_GROUNDED) || ents.mode[e] === MODE_FLYER) {
          this.land = true;
          return "wait";
        }
        if (state !== "landed") this.failed = true;
      } else if (!stop) {
        this.road ??= mode === "car" ? new LedRoad(ctx, this.unsafe, this.parking) : new LedRunner(ctx, e, this.unsafe);
        keys.buttons = 0;
        const state = this.road.turn(l, keys);
        if (state === "going") return "wait";
        if (state === "blocked") this.failed = true;
      }
      this.flyer?.stop();
      this.stage = "stopping";
      this.since = tick;
    }
    keys.moveX = keys.moveZ = 0;
    keys.buttons = mode === "car" ? BTN_JUMP : 0;
    if (this.atRest() && tick >= this.next && !this.unsafe(x, z, x, z, false)) {
      if (++this.attempts > 2) return "release";
      this.next = tick + TICK_RATE;
      seats.dismount(c);
      this.stage = "exiting";
    } else if (tick - this.since > 8 * TICK_RATE) return "release";
    return "wait";
  }
}
