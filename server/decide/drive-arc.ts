// `drive.arc`: which steering arc one of Cast's cars takes. Its plain driver (server/cast/drive.ts) asks only when it
// sees something that moves, or a car, on its way and must slow for it; the answer weighs a few arcs at a few paces, stopping and backing, by the free run
// along each, how it lines up with the route, what it asks of the tyres and what closes on it, and the car keeps to the
// arc chosen for a moment. Off, the plain driver drives as it always has and does not even look; watched, it looks and
// asks, and drives as off.

import { answer as choose } from "../../shared/decide/forward.ts";
import { ARC, ARC_SECONDS } from "../../shared/decide/profiles.ts";
import { RULE_ARC } from "../../shared/decide/rules.ts";
import { tableFor } from "../../shared/decide/table.ts";
import { signed, unit } from "../../shared/decide/units.ts";
import { F_ALIVE } from "../../shared/sim/entities.ts";
import { HALF_L, HALF_W, MAX_STEER, TURNING, WHEELBASE, arcEnd, arcGround, arcRoom } from "../cast/drive.ts";
import type { ArcAsk, ArcQuestion, CastWorld } from "../cast/world.ts";
import type { ServerWorld } from "../world.ts";
import { COST_RING, type Ask, type Decide, type Point } from "./decide.ts";

/** The steers of the forward arcs, -1 to 1, and of the backing ones; the slow pace and the backing pace, metres a second. */
export const STEERS = [-1, -0.4, 0, 0.4, 1] as const;
export const BACK_STEERS = [-1, 0, 1] as const;
const SLOW = 2, BACKING = -2.5;
/** Candidates: the plain driver's own, each forward steer at its pace and slow, stopping, each backing steer. */
export const ARCS = 1 + 2 * STEERS.length + 1 + BACK_STEERS.length;
/** Metres a second squared the driver corners at (of the compact's 7.5 or so); the most an arc is looked along. */
const CORNERING = 4.5, MOST_M = 12;
/** Seconds held up that count fully in the state. */
const HELD_MOST_S = 4;

export class DriveArc {
  readonly point: Point;
  readonly ask: ArcAsk;
  private readonly cast: CastWorld;
  private readonly table = tableFor(ARC, ARCS);
  /** Each candidate's steer and pace in the last answer. */
  private readonly steer = new Float64Array(ARCS);
  private readonly pace = new Float64Array(ARCS);
  /** The question of each car this tick, by its entity, and the candidate each was given last. */
  private readonly asked = new Map<number, ArcQuestion>();
  private readonly last = new Map<number, number>();
  private readonly id: number;

  constructor(decide: Decide, world: ServerWorld, cast: CastWorld, entityOf: (pid: number) => number, background: (x: number, z: number) => boolean) {
    this.cast = cast;
    const arc = this;
    this.point = {
      name: "drive.arc", cost: COST_RING, horizon: 0, tables: [{ profile: ARC, table: this.table }],
      still: (e) => (world.ents.flags[e]! & F_ALIVE) !== 0 && arc.asked.has(e),
      answer: (e, _tick, _rung, ask) => arc.answer(e, ask),
      apply: (e, _tick, _rung, pick) => arc.apply(e, pick),
      release: () => {
        arc.asked.clear();
        arc.last.clear();
      },
    };
    if (!decide.rules.has(ARC.name)) decide.rules.set(ARC.name, RULE_ARC);
    this.id = decide.add(this.point);
    this.ask = {
      on: () => decide.on(this.id),
      acts: () => decide.acts(this.id),
      ask: (q) => {
        const e = q.car.self === undefined ? -1 : entityOf(q.car.self);
        if (e < 0) return;
        // Questions cut or watched are never applied: the map is emptied before it holds many.
        if (this.asked.size > 1024) this.asked.clear();
        this.asked.set(e, q);
        decide.put(this.id, e, q.stuck ? 2 : 1, background(q.car.x, q.car.z));
      },
    };
  }

  private answer(e: number, ask: Ask): number {
    const q = this.asked.get(e);
    if (!q) return -1;
    const t = this.table, c = ARC.c, s = ARC.s, car = q.car, w = this.cast;
    t.clear(ARCS);
    t.state[s.stuck] = q.stuck ? 1 : 0;
    t.state[s.held] = unit(q.held, HELD_MOST_S);
    t.state[s.speed] = unit(car.speed, q.cruise);
    t.state[s.ahead] = q.ahead ? 1 : 0;
    const fast = Math.max(TURNING, Math.min(q.cruise, q.want)), far = Math.hypot(q.aimX - car.x, q.aimZ - car.z);
    const movers = w.movers?.(car.x, car.z, MOST_M + 2 * HALF_L + 4, car.self ?? -1) ?? [];
    const last = this.last.get(e) ?? -1;
    let k = 0;
    const fill = (steer: number, pace: number, plain: boolean) => {
      const i = k++, at = i * t.width, dir = pace < 0 ? -1 : 1, speed = Math.abs(pace);
      this.steer[i] = steer;
      this.pace[i] = pace;
      const row = t.rows;
      row[at + c.pace] = signed(pace, q.cruise);
      row[at + c.back] = pace < 0 ? 1 : 0;
      row[at + c.stop] = pace === 0 ? 1 : 0;
      row[at + c.plain] = plain ? 1 : 0;
      row[at + c.held] = i === last ? 1 : 0;
      if (pace === 0) {
        // Standing still is neither free nor shut: half.
        row[at + c.clear] = 0.5;
        row[at + c.line] = Math.cos(Math.atan2(q.aimX - car.x, q.aimZ - car.z) - car.yaw);
        row[at + c.ground] = w.ground(car.x, car.z) === 1 ? 1 : 0;
        return;
      }
      const most = Math.min(MOST_M, speed * ARC_SECONDS + HALF_L);
      let room = arcRoom(w, car, steer, dir, most);
      const ex = arcEnd.x, ez = arcEnd.z, eyaw = arcEnd.yaw;
      row[at + c.ground] = arcGround.share;
      // What moves: where it will be when the car gets there, along the same arc, a metre at a time.
      let closing = 0;
      const bend = Math.tan(steer * MAX_STEER) / WHEELBASE;
      let x = car.x, z = car.z, yaw = car.yaw;
      for (let d = 1; d <= room && movers.length; d++) {
        yaw += dir * bend;
        x += dir * Math.sin(yaw);
        z += dir * Math.cos(yaw);
        const nx = x + dir * Math.sin(yaw) * HALF_L, nz = z + dir * Math.cos(yaw) * HALF_L, when = d / speed;
        let hit = false;
        for (const m of movers) {
          const mx = m.x + m.vx * when, mz = m.z + m.vz * when, reach = HALF_W + m.r + 0.3;
          const gap = m.car ? distanceToAxis(nx, nz, mx, mz, m.yaw, Math.max(0, m.halfLength - m.r)) : Math.hypot(nx - mx, nz - mz);
          if (gap >= reach) continue;
          hit = true;
          closing = Math.max(closing, speed - (m.vx * Math.sin(yaw) + m.vz * Math.cos(yaw)) * dir);
        }
        if (hit) {
          room = d - 1;
          break;
        }
      }
      // A forward arc with no room at all would touch at once.
      if (room < 1 && dir > 0) t.mask[i] = 1;
      row[at + c.clear] = unit(room / speed, ARC_SECONDS);
      row[at + c.closing] = unit(closing, q.cruise);
      row[at + c.curve] = unit(speed * speed * Math.abs(bend), CORNERING);
      row[at + c.line] = Math.cos(Math.atan2(q.aimX - ex, q.aimZ - ez) - eyaw);
      const went = Math.hypot(ex - car.x, ez - car.z);
      row[at + c.gain] = went > 0.5 ? signed(far - Math.hypot(q.aimX - ex, q.aimZ - ez), went) : 0;
    };
    fill(q.steer, q.stuck ? 0 : Math.max(0, q.want), true);
    for (const steer of STEERS) fill(steer, fast, false);
    for (const steer of STEERS) fill(steer, SLOW, false);
    fill(0, 0, false);
    for (const steer of BACK_STEERS) fill(steer, BACKING, false);
    return choose("choice", t, ask(ARC, t));
  }

  private apply(e: number, pick: number): void {
    const q = this.asked.get(e);
    this.asked.delete(e);
    if (!q || pick < 0) return;
    this.last.set(e, pick);
    q.answer(this.steer[pick]!, this.pace[pick]!);
  }
}

function distanceToAxis(px: number, pz: number, x: number, z: number, yaw: number, half: number): number {
  const fx = Math.sin(yaw), fz = Math.cos(yaw), t = Math.max(-half, Math.min(half, (px - x) * fx + (pz - z) * fz));
  return Math.hypot(px - x - fx * t, pz - z - fz * t);
}

/** Adds the steering point to `decide`, and hands Cast's drivers the way to ask it. */
export function addDriveArc(decide: Decide, world: ServerWorld, cast: CastWorld, entityOf: (pid: number) => number, background: (x: number, z: number) => boolean): DriveArc {
  const arc = new DriveArc(decide, world, cast, entityOf, background);
  cast.arc = arc.ask;
  return arc;
}
