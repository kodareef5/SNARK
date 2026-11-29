import { TICK_RATE } from "../shared/coords.ts";
import { COMP_CAST } from "./cast/mark.ts";
import type { EntityRecord, Records } from "./records.ts";
import { moved, saved } from "./saved.ts";
import type { Rules } from "./settings/rules.ts";
import { friendly, type Tribes } from "./tribes.ts";
import type { ServerWorld } from "./world.ts";

interface ClaimContext {
  world: ServerWorld;
  records: Records;
  rules: Rules;
  tribes: Tribes;
  driverOf(car: EntityRecord): EntityRecord | undefined;
  reownTrailer(tractor: number, owner: number): void;
  notice(pid: number, text: string): void;
}

export class VehicleClaims {
  private readonly ctx: ClaimContext;

  constructor(ctx: ClaimContext) { this.ctx = ctx; }

  teamOf(car: EntityRecord, previousDriver?: EntityRecord | null): number {
    if (!car.claim?.driven) return car.team;
    const days = this.ctx.rules.num("VehicleClaimLapseDays");
    const age = (car.stored || this.ctx.world.tick) - car.claim.driven;
    if (days === 0 || age <= days * 86400 * TICK_RATE) return car.team;
    const driver = previousDriver === undefined ? this.ctx.driverOf(car) : previousDriver;
    return driver && driver.keyHash !== null && friendly(driver.team, car.team) ? car.team : 0;
  }

  settle(car: EntityRecord): void {
    if (this.teamOf(car) === car.team) return;
    car.team = 0;
    if (car.claim && this.hot(car)) car.claim.driven = 0;
    else car.claim = null;
    const { world, records } = this.ctx, e = records.entOf.get(car.pid);
    if (e !== undefined) world.ents.setTeam(e, 0);
    records.dirty.add(car.pid);
  }

  hot(car: EntityRecord): boolean {
    if (!car.claim?.taken) return false;
    const minutes = this.ctx.rules.num("StolenVehicleHotMinutes");
    return minutes > 0 && (car.stored || this.ctx.world.tick) - car.claim.taken < minutes * 60 * TICK_RATE;
  }

  release(car: EntityRecord, team: number): void {
    const { records, world } = this.ctx;
    car.team = team;
    car.claim = car.claim?.driven ? { driven: car.claim.driven, taken: 0, from: 0 } : null;
    const e = records.entOf.get(car.pid);
    if (e !== undefined) world.ents.setTeam(e, team);
    records.dirty.add(car.pid);
  }

  /** A vehicle taken at the wheel or by its hitch keeps the first robbed tribe in its hot chain. */
  transfer(car: EntityRecord, team: number, was = car.team, driven = 0): void {
    let taken = car.claim?.taken ?? 0, from = car.claim?.from ?? 0;
    if (was !== team) {
      if (!this.hot(car)) from = was;
      if (from === team) from = 0;
      if (from === 0) taken = 0;
      else if (was !== 0) taken = Math.max(1, this.ctx.world.tick);
    }
    car.team = team;
    car.claim = driven || taken ? { taken, from, driven } : null;
    car.extra.delete(COMP_CAST);
    this.ctx.records.dirty.add(car.pid);
  }

  claim(actor: EntityRecord, car: EntityRecord, victim: EntityRecord | null): void {
    if (actor.keyHash === null) return;
    const { world, rules, tribes, notice } = this.ctx;
    // The new driver is already seated. The old driver's membership decides whether the claim had lapsed.
    const was = this.teamOf(car, victim);
    if (rules.on("serverPVE") && was !== 0 && !friendly(was, actor.team)) return;
    const now = Math.max(1, world.tick);
    const driven = was === 0 || car.claim?.driven ? now : 0;
    this.transfer(car, actor.team, was, driven);
    const name = car.name || "the vehicle";
    if (was !== actor.team) {
      if (was !== 0) tribes.writeLog(was, `${actor.name} took ${name} for their tribe.`);
      const minutes = rules.num("StolenVehicleHotMinutes");
      let heat = "";
      if (car.claim?.taken && minutes > 0) {
        heat = was === 0 ? " It is still hot." : ` It is hot for ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
      }
      notice(actor.pid, "Vehicle taken. It is your tribe's now." + heat);
    }
    if (victim && victim.keyHash !== null) notice(victim.pid, `${actor.name} pulled you from the driver's seat of ${name}.`);
    this.ctx.reownTrailer(car.pid, actor.pid);
  }
}

saved({
  name: "vehicleClaim",
  has: rec => rec.claim !== null,
  write(rec, w) {
    const { taken, from, driven } = rec.claim!;
    w.uint53(taken);
    w.varint(from);
    w.uint53(driven);
  },
  read(rec, r) {
    rec.claim = { taken: r.uint53(), from: r.varint(), driven: r.uint53() };
  },
  rebase(rec, delta) {
    if (!rec.claim) return;
    rec.claim.taken = moved(rec.claim.taken, delta);
    rec.claim.driven = moved(rec.claim.driven, delta);
  },
});
