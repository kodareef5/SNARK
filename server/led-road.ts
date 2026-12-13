import { TICK_RATE } from "../shared/coords.ts";
import { Driver, inCone, type CarState } from "../shared/driving/drive.ts";
import { BASE } from "../shared/driving/style.ts";
import { BTN_JUMP, BTN_SPRINT, STAMINA_UNITS } from "../shared/sim/character.ts";
import { isWheelVehicle } from "../shared/sim/vehicle.ts";
import { GROUND_FREE, groundAt, PathFinder, PATH_FOUND, PATH_LEG } from "../shared/world/path.ts";
import { kerbSpot } from "./cast/stage.ts";
import type { LedKeys } from "./game.ts";
import type { Lead } from "./led.ts";
import type { RideContext } from "./led-rides.ts";

type Outcome = "going" | "done" | "blocked";
type Unsafe = (ax: number, az: number, x: number, z: number, escape: boolean) => boolean;
const ROAD_LEG = 600;

/** Cast's trained driver observes three ticks of movement between decisions. */
export class LedRoad {
  private readonly driver: Driver;
  private readonly car: CarState = { x: 0, z: 0, yaw: 0, speed: 0 };
  private readonly ctx: RideContext;
  private readonly unsafe: Unsafe;
  private tx = NaN;
  private tz = NaN;
  private last = false;
  private readonly parking: boolean;
  private escaping = false;

  constructor(ctx: RideContext, unsafe: Unsafe, parking = false) {
    this.parking = parking;
    this.ctx = ctx;
    this.unsafe = unsafe;
    this.driver = ctx.cast.stage.roadDriver?.() ?? new Driver();
    this.driver.sees = true;
  }

  private readonly ahead = (c: CarState): boolean => {
    const movers = this.ctx.cast.cast.world.movers?.(c.x, c.z, 20, c.self!);
    return !!movers?.some(m => !m.car && inCone(c, m.x, m.z));
  };

  private readonly safe = (x: number, z: number, tx: number, tz: number): boolean =>
    !this.unsafe(x, z, tx, tz, this.escaping);

  private goal(l: Lead): boolean {
    const road = this.ctx.cast.cast.world, car = this.car;
    const d = Math.hypot(l.gx - car.x, l.gz - car.z), share = Math.min(1, ROAD_LEG / d);
    const tx = car.x + (l.gx - car.x) * share, tz = car.z + (l.gz - car.z) * share;
    this.last = share === 1;
    const taken = (x: number, z: number) => this.unsafe(x, z, x, z, false);
    if (this.parking && this.last) {
      this.tx = tx;
      this.tz = tz;
      return !taken(tx, tz) && road.water(tx, tz) <= 0 && !road.blocked(tx, tz, car.size!.halfLength);
    }
    const kerb = kerbSpot(road, tx, tz, car, taken);
    if (kerb) {
      this.tx = kerb.x;
      this.tz = kerb.z;
      return true;
    }
    for (let r = 0; r <= 20; r += 4) {
      for (let i = 0; i < (r ? 12 : 1); i++) {
        const x = tx + Math.cos(i * Math.PI / 6) * r, z = tz + Math.sin(i * Math.PI / 6) * r;
        if (road.water(x, z) > 0 || road.blocked(x, z, car.size!.halfLength) || taken(x, z)) continue;
        this.tx = x;
        this.tz = z;
        return true;
      }
    }
    return false;
  }

  turn(l: Lead, keys: LedKeys): Outcome {
    const { world, cast, urban } = this.ctx, { ents, reg, tick } = world;
    const e = l.c.drive, v = ents.vrow[e]!, def = reg.vehicle[ents.kind[e]!];
    if (!def || !isWheelVehicle(def) || v < 0) return "blocked";
    const car = this.car, d = this.driver;
    const yaw = car.yaw = ents.vehicleYaw[v]!;
    car.x = ents.x[e]!;
    car.z = ents.z[e]!;
    car.vx = ents.vx[e]!;
    car.vz = ents.vz[e]!;
    car.speed = Math.hypot(car.vx, car.vz);
    car.along = car.vx * Math.sin(yaw) + car.vz * Math.cos(yaw);
    car.self = ents.pid[e]!;
    car.size = def.spec;
    car.lastStaticCrash = urban.lastStaticCrash(car.self);
    keys.yaw = Math.round(yaw * 32768 / Math.PI) & 65535;
    keys.pitch = 0;
    this.escaping = l.urgent;
    if (Math.hypot(l.gx - car.x, l.gz - car.z) < 3 && !this.unsafe(car.x, car.z, car.x, car.z, false)) return "done";
    if (Number.isNaN(this.tx)) {
      if (!this.goal(l)) return "blocked";
      d.style = l.urgent ? BASE.hurry : BASE.cruise;
      if (!this.safe(car.x, car.z, this.tx, this.tz)) d.pass = this.safe;
    }
    const r = d.route;
    if (r && !this.safe(car.x, car.z, r.x[d.next]!, r.z[d.next]!)) {
      d.reset();
      d.pass = this.safe;
      d.press(0, 0, true, "drive");
    }
    if ((tick + e) % 3 === 0) {
      const turn = d.turn(cast.cast.world, tick, car, this.tx, this.tz, this.ahead);
      if (turn === "none") return "blocked";
      if (turn === "done") {
        if (this.last) return "done";
        this.tx = NaN;
        d.reset();
      }
    }
    keys.moveX = d.moveX;
    keys.moveZ = d.moveZ;
    keys.buttons = d.handbrake ? BTN_JUMP : 0;
    return "going";
  }
}

/** A ridden creature uses the same path search budget as a led walker. */
export class LedRunner {
  private readonly ctx: RideContext;
  private readonly unsafe: Unsafe;
  private readonly path: PathFinder;
  private next = 0;
  private resting = false;
  private searching = false;
  private repath = 0;

  constructor(ctx: RideContext, e: number, unsafe: Unsafe) {
    this.ctx = ctx;
    this.unsafe = unsafe;
    this.path = new PathFinder(ctx.world, ctx.world.reg.tamedMove[ctx.world.ents.kind[e]!]!);
  }

  turn(l: Lead, keys: LedKeys): Outcome {
    const { world, mind } = this.ctx, { ents, tick } = world, e = l.c.drive;
    const x = ents.x[e]!, z = ents.z[e]!, p = this.path;
    if (Math.hypot(l.gx - x, l.gz - z) < Math.max(4, p.body.radius + 2, l.reach)) return "done";
    const stamina = ents.stamina[e]! / Math.max(1, ents.staminaMax[e]! * STAMINA_UNITS);
    this.resting = !l.urgent && stamina < (this.resting ? 0.8 : 0.2);
    if (this.resting) return "going";
    while (this.next < p.count && Math.hypot(p.x[this.next]! - x, p.z[this.next]! - z) < 1.5) this.next++;
    if (this.next === p.count || tick >= this.repath || this.unsafe(x, z, p.x[this.next]!, p.z[this.next]!, l.urgent)) {
      let blocked = false;
      mind.preview(tick, budget => {
        if (!this.searching) {
          p.avoids = (tx, tz) => !l.urgent && this.unsafe(tx, tz, tx, tz, false);
          if (!p.begin(x, z, l.gx, l.gz)) {
            blocked = true;
            return 0;
          }
          this.searching = true;
        }
        const before = p.expanded;
        if (p.run(budget)) {
          const result = p.finish();
          this.searching = false;
          blocked = result !== PATH_FOUND && result !== PATH_LEG;
          this.next = 0;
          this.repath = tick + 5 * TICK_RATE;
        }
        return p.expanded - before;
      });
      if (blocked) return "blocked";
      if (this.searching || this.next >= p.count || tick >= this.repath) return "going";
    }
    const tx = p.x[this.next]!, tz = p.z[this.next]!;
    if (this.unsafe(x, z, tx, tz, l.urgent) || groundAt(world, p.body, tx, tz) !== GROUND_FREE) return "blocked";
    const angle = Math.atan2(tx - x, tz - z);
    keys.yaw = Math.round(angle * 32768 / Math.PI) & 65535;
    keys.pitch = 0;
    if (Math.cos(angle - ents.yaw[e]! * Math.PI / 32768) > 0.6) {
      keys.moveZ = 127;
      if (l.urgent || Math.hypot(tx - x, tz - z) > 5) keys.buttons = BTN_SPRINT;
    }
    return "going";
  }
}
