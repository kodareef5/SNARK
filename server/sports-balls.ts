// A sports ball keeps the same prop and inventory slot from release through pickup.
import { TICK_DT, TICK_RATE } from "../shared/coords.ts";
import { RESULT_DENIED, RESULT_FAR, RESULT_FULL, RESULT_INVALID, RESULT_OK, RESULT_WAIT } from "../shared/net/protocol.ts";
import { bodyMass } from "../shared/sim/body-mass.ts";
import { youngScale } from "../shared/sim/breeding.ts";
import { MODE_GHOST, MODE_NONE, stanceEye } from "../shared/sim/character.ts";
import { F_ALIVE } from "../shared/sim/entities.ts";
import { FLAG_BLUEPRINT } from "../shared/sim/items.ts";
import { LOOSE_FLIGHT } from "../shared/sim/loose-flight.ts";
import type { Flight } from "../shared/sim/projectiles.ts";
import { advanceSportFlight, clampSportRelease, sportLaunch, sportWorldHit } from "../shared/sim/sport-flight.ts";
import { SPORT_UNDERHAND, type SportBallProfile } from "../shared/sim/sport-profile.ts";
import { castWorld, HIT_NONE } from "../shared/world/ray.ts";
import type { Combat } from "./combat.ts";
import type { Death } from "./death.ts";
import type { Client } from "./game.ts";
import type { Items } from "./items.ts";
import { placeFree, reachBarredTo, shellsStopping } from "./place.ts";
import { part, type EntityRecord, type Records } from "./records.ts";
import { saved } from "./saved.ts";
import type { ServerWorld } from "./world.ts";

const MAX_AWAKE = 128;
const SKIN = 0.001;
const REST_SPEED = 0.13;
const PICKUP_SPEED = 0.8;
const TAU = 2 * Math.PI;

/** A moving body absorbs momentum. The ball cannot continue into its contact surface. */
export function sportBodyRebound(world: ServerWorld, target: number, ball: SportBallProfile): number {
  const ents = world.ents, kind = ents.kind[target]!;
  const scale = ents.grown[target] ? youngScale(world.reg.birthScale[kind]!, ents.span[target]!, ents.grown[target]!, world.tick) : 1;
  const mass = bodyMass(world.reg, kind, scale);
  return Math.max(0, (mass * ball.rebound * 0.70 - ball.mass) / (mass + ball.mass));
}

const SPORT_MOTION = part(() => ({
  awake: true, by: 0, team: 0, clear: false, age: 0,
  vx: 0, vy: 0, vz: 0, phase: 0, heading: 0, hit: new Set<number>(),
}));

saved({
  name: "sports ball motion",
  has: rec => rec.part(SPORT_MOTION) !== undefined,
  write(rec, w) {
    const f = rec.part(SPORT_MOTION)!;
    w.bool(f.awake); w.f64(f.phase); w.f64(f.heading);
    if (!f.awake) return;
    w.f64(f.by); w.f64(f.team); w.bool(f.clear); w.varint(f.age);
    w.f64(f.vx); w.f64(f.vy); w.f64(f.vz);
    w.varint(f.hit.size);
    for (const pid of f.hit) w.f64(pid);
  },
  read(rec, r) {
    const f = rec.own(SPORT_MOTION);
    f.awake = r.bool(); f.phase = r.f64(); f.heading = r.f64();
    if (!f.awake) return;
    f.by = r.f64(); f.team = r.f64(); f.clear = r.bool(); f.age = r.varint();
    f.vx = r.f64(); f.vy = r.f64(); f.vz = r.f64();
    const count = r.varint();
    for (let i = 0; i < count && r.remainingBits >= 64; i++) f.hit.add(r.f64());
  },
});

interface SportsContext { world: ServerWorld; records: Records; items: Items; combat: Combat; death: Death }

interface MovingBall { rec: EntityRecord; ent: number; item: number; profile: SportBallProfile; flight: Flight }

export class SportsBalls {
  private readonly flying = new Map<number, MovingBall>();
  private readonly next: Flight = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
  private readonly eye = new Float64Array(3);
  assist: ((c: Client, profile: SportBallProfile, flight: Flight) => void) | null = null;
  onBounce: ((ent: number, x: number, y: number, z: number, speed: number, body: boolean) => void) | null = null;

  private readonly ctx: SportsContext;
  constructor(ctx: SportsContext) { this.ctx = ctx; }

  get awake(): number { return this.flying.size; }

  release(c: Client, rec: EntityRecord, slot: number, style: number, charge: number): boolean {
    const { world, items } = this.ctx, ents = world.ents, e = c.ent;
    if (e < 0 || c.pid !== rec.pid || c.drive >= 0 || ents.seat[e] !== 0 || rec.dead || rec.out
      || ents.mode[e] === MODE_GHOST || ents.mode[e] === MODE_NONE || !Number.isFinite(charge)) return false;
    const inv = items.inv(rec), item = inv.item[slot]!, p = world.reg.sportBall[item];
    if (!p || !p.grips.includes(style) || (inv.flags[slot]! & FLAG_BLUEPRINT) !== 0 || rec.held < 0 || inv.hotbar + rec.held !== slot) return false;
    const eyeHeight = stanceEye(world.reg.move[rec.kind]!, ents.stance[e]!);
    const flight = sportLaunch(p, style, charge, ents.x[e]!, ents.y[e]!, ents.z[e]!, eyeHeight, ents.yaw[e]!, ents.pitch[e]!, ents.vx[e]!, ents.vy[e]!, ents.vz[e]!);
    return this.create(rec, slot, flight, c);
  }

  /** An ordinary inventory drop releases one ball without a throw. */
  drop(rec: EntityRecord, slot: number, n: number): boolean | null {
    const { world, records, items } = this.ctx, ents = world.ents;
    const inv = items.inv(rec), item = inv.item[slot]!, profile = world.reg.sportBall[item];
    if (!profile || (inv.flags[slot]! & FLAG_BLUEPRINT) !== 0) return null;
    const e = records.entOf.get(rec.pid);
    if (e === undefined || (n !== 0 && n !== 1) || rec.dead || rec.out) return false;
    const eyeHeight = stanceEye(world.reg.move[rec.kind]!, ents.stance[e]!);
    const f = sportLaunch(profile, SPORT_UNDERHAND, 0, ents.x[e]!, ents.y[e]!, ents.z[e]!, eyeHeight, ents.yaw[e]!, 0);
    f.vx = f.vy = f.vz = 0;
    return this.create(rec, slot, f, null);
  }

  quick(c: Client): number | null {
    const rec = this.ctx.records.byPid.get(c.pid);
    if (!rec || c.ent < 0 || rec.held < 0) return null;
    const inv = this.ctx.items.inv(rec), slot = inv.hotbar + rec.held;
    if (!this.ctx.world.reg.sportBall[inv.item[slot]!]) return null;
    if (c.drive >= 0 || this.ctx.world.ents.seat[c.ent] !== 0 || rec.dead || rec.out) return RESULT_DENIED;
    return this.ctx.combat.quickSportThrow(c, rec, slot) ? RESULT_OK : RESULT_DENIED;
  }

  private create(source: EntityRecord, slot: number, flight: Flight, thrower: Client | null): boolean {
    const { world, records, items, combat, death } = this.ctx;
    const e = records.entOf.get(source.pid);
    if (e === undefined || this.flying.size >= MAX_AWAKE || world.ents.room === 0) return false;
    const item = items.inv(source).item[slot]!, profile = world.reg.sportBall[item]!, r = profile.radius;
    combat.eye(e, this.eye);
    const eye = { x: this.eye[0]!, y: this.eye[1]!, z: this.eye[2]! };
    const length = Math.hypot(flight.x - eye.x, flight.y - eye.y, flight.z - eye.z);
    const fields = shellsStopping(world, source.team, eye.x, eye.y, eye.z, length + r + 1);
    clampSportRelease(world, eye, flight, r, fields);
    if (!placeFree(world, flight.x, flight.y - r, flight.z, r, r * 2)) return false;
    if (thrower) this.assist?.(thrower, profile, flight);
    const def = world.reg.defs[item];
    const ball = records.create(world.reg.sportProp[item]!, def?.type === "item" ? def.label : undefined);
    ball.x = flight.x; ball.y = flight.y - r; ball.z = flight.z;
    ball.expiresAt = world.tick + death.lifetime(ball.kind);
    death.place(ball);
    const ent = records.entOf.get(ball.pid);
    if (ent === undefined || items.move(source, slot, ball, 0, 1) !== 1) { death.remove(ball); return false; }
    const state = ball.own(SPORT_MOTION);
    state.by = thrower ? source.pid : 0; state.team = source.team; state.clear = !thrower;
    state.heading = Math.atan2(flight.vx, flight.vz);
    const moving = { rec: ball, item, profile, flight, ent };
    this.flying.set(ball.pid, moving);
    this.show(moving);
    return true;
  }

  /** A saved awake ball resumes its existing flight and contact history. */
  resume(): void {
    const { records, world } = this.ctx;
    for (const rec of records.byPid.values()) {
      const item = world.reg.sportItem[rec.kind]!, p = world.reg.sportBall[item], s = rec.part(SPORT_MOTION);
      const ent = records.entOf.get(rec.pid);
      if (!p || !s || ent === undefined) continue;
      const f = { x: rec.x, y: rec.y + p.radius, z: rec.z, vx: s.vx, vy: s.vy, vz: s.vz };
      const m = { rec, ent, item, profile: p, flight: f };
      if (s.awake) this.flying.set(rec.pid, m);
      this.show(m);
    }
  }

  /** A sports pickup carries a generation-checked entity handle in CMD_TAKE. */
  take(c: Client, handle: number): number | null {
    const { world, records, items, combat, death } = this.ctx, ents = world.ents;
    const e = ents.resolve(handle);
    if (e < 0 || !world.reg.sportItem[ents.kind[e]!]) return null;
    const rec = records.byPid.get(ents.pid[e]!), me = records.byPid.get(c.pid);
    if (!rec || !me || c.ent < 0 || me.dead || me.out || records.entOf.get(rec.pid) !== e) return RESULT_INVALID;
    const m = this.flying.get(rec.pid);
    if (m && Math.hypot(m.flight.vx, m.flight.vy, m.flight.vz) > PICKUP_SPEED) return RESULT_WAIT;
    combat.eye(c.ent, this.eye);
    const x = this.eye[0]!, y = this.eye[1]!, z = this.eye[2]!, item = world.reg.sportItem[rec.kind]!;
    const r = world.reg.sportBall[item]!.radius, dx = ents.x[e]! - x, dy = ents.y[e]! + r - y, dz = ents.z[e]! - z;
    const d = Math.hypot(dx, dy, dz);
    if (d > 3.5 + r || (d > r && castWorld(world, x, y, z, dx / d, dy / d, dz / d, d - r, true) !== HIT_NONE)
      || reachBarredTo(world, c.ent, x, y, z, x + dx, y + dy, z + dz)) return RESULT_FAR;
    if (!items.give(rec, me, item, 1)) return RESULT_FULL;
    c.gain(item, 1);
    this.flying.delete(rec.pid);
    death.remove(rec);
    return RESULT_OK;
  }

  step(): void {
    const { world, records } = this.ctx;
    for (const [pid, m] of this.flying) {
      if (records.entOf.get(pid) !== m.ent || world.ents.pid[m.ent] !== pid || !(world.ents.flags[m.ent]! & F_ALIVE)) { this.flying.delete(pid); continue; }
      if (!this.move(m)) this.flying.delete(pid);
      this.show(m);
    }
  }

  private move(m: MovingBall): boolean {
    const { world, records, combat } = this.ctx;
    const { rec, flight: f, profile: p } = m, s = rec.part(SPORT_MOTION)!;
    const by = records.byPid.get(s.by), owner = records.entOf.get(s.by) ?? -1;
    s.age++;
    if (!s.clear && (owner < 0 || s.age > 8 || Math.hypot(f.x - world.ents.x[owner]!, f.z - world.ents.z[owner]!) > 1 + p.radius)) s.clear = true;
    let dt = TICK_DT, supported = false, supportX = 0, supportY = 1, supportZ = 0, travel = 0;
    for (let contacts = 0; dt > 0.00001 && contacts < 5; contacts++) {
      const next = Object.assign(this.next, f);
      advanceSportFlight(next, p.drag, dt);
      if (supported) {
        const into = (next.x - f.x) * supportX + (next.y - f.y) * supportY + (next.z - f.z) * supportZ;
        next.x -= into * supportX; next.y -= into * supportY; next.z -= into * supportZ;
        const vn = next.vx * supportX + next.vy * supportY + next.vz * supportZ;
        next.vx -= vn * supportX; next.vy -= vn * supportY; next.vz -= vn * supportZ;
      }
      const dx = next.x - f.x, dy = next.y - f.y, dz = next.z - f.z, length = Math.hypot(dx, dy, dz);
      const fields = shellsStopping(world, s.team, f.x, f.y, f.z, length + p.radius + 1);
      const wall = sportWorldHit(world, f, next, p.radius, fields);
      const allowed = wall?.fraction ?? 1, span = length * allowed;
      const age = dt * TICK_RATE;
      const actor = length > 0.00001 && span > 0.00001
        ? combat.sportSweep(s.clear ? -1 : owner, f.x, f.y, f.z, dx / length, dy / length, dz / length, span, p.radius, age * allowed, world.tick - age * (1 - allowed)) : null;
      const body = actor && (!wall || actor.distance < span - 0.00001)
        && ((f.vx - actor.vx) * actor.nx + (f.vy - actor.vy) * actor.ny + (f.vz - actor.vz) * actor.nz < -0.01) ? actor : null;
      if (!body && !wall) { Object.assign(f, next); travel += length; break; }
      const hit = body ?? wall!;
      const part = body ? body.distance / length : wall!.fraction;
      f.x += dx * part + hit.nx * SKIN; f.y += dy * part + hit.ny * SKIN; f.z += dz * part + hit.nz * SKIN;
      f.vx += (next.vx - f.vx) * part; f.vy += (next.vy - f.vy) * part; f.vz += (next.vz - f.vz) * part;
      travel += length * part;
      const rebound = body ? sportBodyRebound(world, body.target, p) : p.rebound;
      if (body && by) {
        const pid = world.ents.pid[body.target]!;
        if (!s.hit.has(pid)) {
          s.hit.add(pid);
          combat.sportLand(by, m.item, rec.inv!.quality[0]!, body, f.vx, f.vy, f.vz);
        }
      }
      const vx = f.vx - (body?.vx ?? 0), vy = f.vy - (body?.vy ?? 0), vz = f.vz - (body?.vz ?? 0);
      const approach = Math.max(0, -(vx * hit.nx + vy * hit.ny + vz * hit.nz));
      supported = !body && hit.ny > 0.55 && approach < 0.9;
      supportX = hit.nx; supportY = hit.ny; supportZ = hit.nz;
      const bounce = supported ? 0 : rebound;
      const tangent = supported ? 1 : 0.96;
      f.vx = (vx + approach * hit.nx) * tangent + bounce * approach * hit.nx + (body?.vx ?? 0);
      f.vy = (vy + approach * hit.ny) * tangent + bounce * approach * hit.ny + (body?.vy ?? 0);
      f.vz = (vz + approach * hit.nz) * tangent + bounce * approach * hit.nz + (body?.vz ?? 0);
      if (approach > 0.9) this.onBounce?.(m.ent, f.x - hit.nx * p.radius, f.y - hit.ny * p.radius, f.z - hit.nz * p.radius, approach, body !== null);
      dt *= 1 - Math.min(1, Math.max(0, part));
    }
    if (supported) {
      const speed = Math.hypot(f.vx, f.vy, f.vz);
      const remain = speed > 0 ? Math.max(0, 1 - p.rolling * TICK_DT / speed) : 0;
      f.vx *= remain; f.vy *= remain; f.vz *= remain;
      if (speed < REST_SPEED && Math.hypot(supportX, supportZ) * 9.81 <= p.rolling + 0.01) {
        s.awake = false; f.vx = f.vy = f.vz = 0;
        s.hit.clear();
      }
    }
    if (Math.hypot(f.vx, f.vz) > 0.1) s.heading = Math.atan2(f.vx, f.vz);
    s.phase = (s.phase + travel / p.radius) % TAU;
    return s.awake;
  }

  private show(m: MovingBall): void {
    const { world, records } = this.ctx, ents = world.ents;
    const { rec, ent, flight: f, profile } = m, s = rec.part(SPORT_MOTION)!;
    rec.x = f.x; rec.y = f.y - profile.radius; rec.z = f.z;
    s.vx = f.vx; s.vy = f.vy; s.vz = f.vz;
    ents.setPosition(ent, rec.x, rec.y, rec.z);
    ents.yaw[ent] = Math.round(s.phase * 65536 / TAU) & 65535;
    ents.pitch[ent] = Math.round(s.heading * 16384 / Math.PI);
    ents.hold[ent] = s.awake && Math.hypot(f.vx, f.vy, f.vz) > PICKUP_SPEED ? LOOSE_FLIGHT : 0;
    ents.pose(ent);
    records.dirty.add(rec.pid);
  }
}
