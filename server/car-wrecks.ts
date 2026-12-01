// Road crashes can disable the car in place. The save keeps the last sighting of each wreck.
import { TICK_RATE } from "../shared/coords.ts";
import { viewIndex, type SentView } from "../shared/net/view.ts";
import { cycleTicks } from "../shared/sim/clock.ts";
import { MICRO } from "../shared/sim/lazy.ts";
import type { DeadlineHeap } from "../shared/sim/schedule.ts";
import { isSkateboard, isWheelVehicle } from "../shared/sim/vehicle.ts";
import { V_HEALTH } from "../shared/sim/vitals.ts";
import { CAR_CHECK_SECONDS } from "./car-return.ts";
import type { EntityRecord, Records } from "./records.ts";
import type { Rules } from "./settings/rules.ts";
import type { Survival } from "./survival.ts";
import type { ServerWorld } from "./world.ts";

interface Context {
  world: ServerWorld;
  records: Records;
  rules: Rules;
  survival: Survival;
  deadlines: DeadlineHeap;
  changed(e: number): void;
  keep(rec: EntityRecord, e: number): boolean;
  clear(rec: EntityRecord): void;
}

export class CarWrecks {
  private readonly last = new Map<number, number>();
  private readonly deadline: number;
  readonly saved = { dirty: false, serialize: () => JSON.stringify([...this.last]) };

  private readonly ctx: Context;

  constructor(ctx: Context) {
    this.ctx = ctx;
    this.deadline = ctx.deadlines.kind("car wreck", pid => this.check(pid));
  }

  begin(saved: string | null): void {
    for (const [pid, tick] of JSON.parse(saved ?? "[]") as [number, number][]) this.remember(pid, tick);
  }

  private remember(pid: number, last: number): void {
    if (!this.last.has(pid)) this.schedule(pid);
    this.last.set(pid, last);
    this.saved.dirty = true;
  }

  private schedule(pid: number): void {
    const { deadlines, world, rules } = this.ctx;
    const wait = rules.num("WreckClearDays") * cycleTicks(world.clock);
    const period = CAR_CHECK_SECONDS * TICK_RATE;
    deadlines.push(world.tick + Math.max(1, Math.ceil(Math.min(wait || period, period))), this.deadline, pid, 0);
  }

  readonly hurt = (rec: EntityRecord, points: number, by: number): number => {
    const { survival, world, records, rules } = this.ctx, def = world.reg.vehicle[rec.kind];
    if (!def || !isWheelVehicle(def) || isSkateboard(def) || def.spec.kingpin) return survival.hurt(rec, points, by);
    const damage = points * rules.num("VehicleCrashDamageMultiplier");
    if (!(damage > 0) || !rec.vitals || rec.dead || survival.gods.has(rec.pid)) return 0;
    const room = Math.max(0, survival.value(rec, V_HEALTH) - Math.ceil(rec.vitals.max[V_HEALTH]! / 10) / MICRO);
    const taken = survival.hurt(rec, Math.min(room, damage), by);
    if (damage >= room) {
      const e = records.entOf.get(rec.pid);
      if (e === undefined || rec.dead) return taken;
      const ents = world.ents, v = ents.vrow[e]!;
      ents.vehicleEngineOn[v] = ents.vehicleEngineCondition[v] = ents.vehicleHullCondition[v] = 0;
      this.ctx.changed(e);
      this.remember(rec.pid, world.tick);
    }
    return taken;
  };

  seen(view: SentView): void {
    const { records, world } = this.ctx;
    if (this.last.size > view.count) {
      for (let i = 0; i < view.count; i++) {
        const pid = world.ents.pid[view.id[i]!]!;
        if (this.last.has(pid)) this.sight(pid);
      }
    } else for (const pid of this.last.keys()) {
      const e = records.entOf.get(pid);
      if (e !== undefined && viewIndex(view, e) >= 0) this.sight(pid);
    }
  }

  private sight(pid: number): void {
    const now = this.ctx.world.tick;
    if (this.last.get(pid) === now) return;
    this.last.set(pid, now);
    this.saved.dirty = true;
  }

  private check(pid: number): void {
    const { world, records, rules } = this.ctx, e = records.entOf.get(pid), rec = records.byPid.get(pid);
    const last = this.last.get(pid);
    if (last === undefined) return;
    if (rec && !rec.dead && (e !== undefined || rec.stored)) {
      const v = e === undefined ? -1 : world.ents.vrow[e]!;
      if (v < 0 || (world.ents.vehicleHullCondition[v] === 0 && world.ents.vehicleEngineCondition[v] === 0)) {
        const days = rules.num("WreckClearDays");
        if (e === undefined || rec.team || rec.stored || rec.inv?.used() || this.ctx.keep(rec, e)) this.remember(pid, world.tick);
        else if (days > 0 && world.tick - last >= days * cycleTicks(world.clock)) {
          this.ctx.clear(rec);
          this.last.delete(pid);
          this.saved.dirty = true;
          return;
        }
        this.schedule(pid);
        return;
      }
    }
    this.last.delete(pid);
    this.saved.dirty = true;
  }
}
