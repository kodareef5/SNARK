// `drive.arc`: which steering arc one of Cast's cars takes. Its plain driver (server/cast/drive.ts) asks only when it
// sees something that moves, or a car, on its way and must slow for it; the answer weighs a few arcs at a few paces, stopping and backing, by the free run
// along each, how it lines up with the route, what it asks of the tyres and what closes on it, and the car keeps to the
// arc chosen for a moment. Off, the plain driver drives as it always has and does not even look; watched, it looks and
// asks, and drives as off.

import { answer as choose } from "../../shared/decide/forward.ts";
import { ARC } from "../../shared/decide/profiles.ts";
import { tableFor } from "../../shared/decide/table.ts";
import { signed, unit } from "../../shared/decide/units.ts";
import { F_ALIVE } from "../../shared/sim/entities.ts";
import { COMPACT_SIZE, TURNING, specOf } from "../cast/drive.ts";
import { holds } from "../cast/pace.ts";
import { straightPace, surfaceAt } from "../cast/plan.ts";
import { COMPACT } from "../../content/vehicles/compact.ts";
import { ASPHALT } from "../../shared/world/vehicle-surface.ts";
import type { ArcAsk, ArcQuestion, CastWorld, Mover } from "../cast/world.ts";
import type { ServerWorld } from "../world.ts";
import { COST_RING, type Ask, type Decide, type Point } from "./decide.ts";

/** The steers of the forward arcs, -1 to 1, and of the backing ones; the slow pace and the backing pace, metres a second. */
export const STEERS = [-1, -0.4, 0, 0.4, 1] as const;
export const BACK_STEERS = [-1, 0, 1] as const;
const SLOW = 2, BACKING = -2.5;
/** Candidates: the plain driver's own, each forward steer at its pace and slow, stopping, each backing steer, a pass on either side. */
export const ARCS = 1 + 2 * STEERS.length + 1 + BACK_STEERS.length + 2;
/** Passing: the gap kept to what is passed, the most moved over, the metres the move over takes, the room looked for beside. */
const PASS_GAP = 0.5, PASS_MOST = 3, SHIFT_M = 8, BESIDE_M = 2;
/** Seconds a pass counts against, and in which something coming the other way counts. */
const PASSING_S = 6, ONCOMING_S = 4;
const NONE: readonly Mover[] = [];
/** What moves that an answer weighs its arcs against, at most: the nearest, so a crowd costs no more than this many. */
export const ARC_MOVERS = 16;
/** The share of what the ground holds sideways that counts as a full `curve` (4.5 m/s² of a compact's on asphalt); the most an arc is looked along. */
const CORNERING = 4.5 / holds(COMPACT, ASPHALT), MOST_M = 20;
/** Seconds a car keeps to a forward arc (the driver's ARC_HOLD). */
const HOLD_S = 0.6;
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
  private readonly shift = new Float64Array(ARCS);
  /** The question being answered and what its candidates share, while they are filled. */
  private q: ArcQuestion | null = null;
  private movers: readonly Mover[] = NONE;
  /** The nearest ARC_MOVERS of a crowd, and how near each is. */
  private readonly nearest: Mover[] = [];
  private readonly nearD = new Float64Array(ARC_MOVERS);
  private fast = 0;
  private far = 0;
  private lastPick = -1;
  private k = 0;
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
    const t = this.table, st = ARC.s, car = q.car;
    t.clear(ARCS);
    t.state[st.stuck] = q.stuck ? 1 : 0;
    t.state[st.held] = unit(q.held, HELD_MOST_S);
    t.state[st.speed] = unit(car.speed, q.cruise);
    t.state[st.ahead] = q.ahead ? 1 : 0;
    this.q = q;
    this.fast = Math.max(TURNING, Math.min(q.cruise, q.want));
    this.far = Math.hypot(q.aimX - car.x, q.aimZ - car.z);
    const size = car.size ?? COMPACT_SIZE;
    const seen = this.cast.movers?.(car.x, car.z, MOST_M + 2 * size.halfLength + 6, car.self ?? -1) ?? NONE;
    this.movers = seen.length > ARC_MOVERS ? this.nearOf(seen, car.x, car.z) : seen;
    this.lastPick = this.last.get(e) ?? -1;
    this.k = 0;
    this.fill(q.steer, q.stuck ? 0 : Math.max(0, q.want), 0, true);
    for (const steer of STEERS) this.fill(steer, this.fast, 0, false);
    for (const steer of STEERS) this.fill(steer, SLOW, 0, false);
    this.fill(0, 0, 0, false);
    for (const steer of BACK_STEERS) this.fill(steer, BACKING, 0, false);
    // Passing: over to the right of what was seen, and to its left, by as much as the two need.
    const rx = -Math.cos(car.yaw), rz = Math.sin(car.yaw), sn = q.seen, side = (sn.x - car.x) * rx + (sn.z - car.z) * rz, need = size.halfWidth + sn.r + PASS_GAP;
    this.fill(0, this.fast, Math.min(PASS_MOST, Math.max(0, side + need)), false);
    this.fill(0, this.fast, Math.max(-PASS_MOST, Math.min(0, side - need)), false);
    return choose("choice", t, ask(ARC, t));
  }

  /** Fills candidate `k`: an arc of `steer` at `pace`, or with `shift`, a move over that many metres right (or left) at `pace`. */
  private fill(steer: number, pace: number, shift: number, plain: boolean): void {
    const q = this.q!, t = this.table, c = ARC.c, car = q.car, w = this.cast, movers = this.movers;
    const { halfWidth: hw, halfLength: hl, wheelbase, maxSteer } = car.size ?? COMPACT_SIZE;
    const i = this.k++, at = i * t.width, dir = pace < 0 ? -1 : 1, speed = Math.abs(pace), row = t.rows;
    const passing = i >= ARCS - 2;
    this.steer[i] = steer;
    this.pace[i] = pace;
    this.shift[i] = shift;
    row[at + c.pace] = signed(pace, q.cruise);
    row[at + c.back] = pace < 0 ? 1 : 0;
    row[at + c.stop] = pace === 0 ? 1 : 0;
    row[at + c.plain] = plain ? 1 : 0;
    row[at + c.held] = i === this.lastPick ? 1 : 0;
    row[at + c.pass] = passing ? 1 : 0;
    const spec = specOf(car.size);
    if (pace === 0) {
      // Standing still is neither free nor shut: half.
      row[at + c.clear] = 0.5;
      row[at + c.line] = Math.cos(Math.atan2(q.aimX - car.x, q.aimZ - car.z) - car.yaw);
      row[at + c.ground] = surfaceAt(w, car.x, car.z).id === "asphalt" ? 1 : 0;
      return;
    }
    // Along the way a metre at a time: something built at its leading end every other metre, and where each thing that
    // moves will be when the car gets there.
    // What its pace needs: the way it drives while it holds to the arc, then the way it stops in.
    const need = speed * HOLD_S + (speed * speed) / (2 * q.brake) + 1, most = Math.min(MOST_M, need + 1), bend = shift ? 0 : Math.tan(steer * maxSteer) / wheelbase;
    const fx0 = Math.sin(car.yaw), fz0 = Math.cos(car.yaw), sn = q.seen, level = (sn.x - car.x) * fx0 + (sn.z - car.z) * fz0;
    let x = car.x, z = car.z, yaw = car.yaw, room = most, closing = 0, meets = Infinity, on = 0, n = 0, by = Infinity, past = false, grip = Infinity;
    for (let d = 1; d <= most; d++) {
      if (shift) {
        const over = shift * Math.min(1, d / SHIFT_M);
        x = car.x + fx0 * d - fz0 * over;
        z = car.z + fz0 * d + fx0 * over;
      } else {
        yaw += dir * bend;
        x += dir * Math.sin(yaw);
        z += dir * Math.cos(yaw);
      }
      const nx = x + dir * Math.sin(yaw) * hl, nz = z + dir * Math.cos(yaw) * hl, when = d / speed;
      if ((d & 1) === 0 && w.blocked(nx, nz, hw)) {
        room = d - 1;
        break;
      }
      // Every other metre, the ground: whether it is road, how much of this pace it lets the car keep, and what it holds.
      if ((d & 1) === 1) {
        const s = surfaceAt(w, x, z);
        n++;
        if (s.id === "asphalt") on += Math.min(1, straightPace(spec, s, q.style, Infinity) / speed);
        grip = Math.min(grip, holds(spec, s));
      }
      // Beside what was seen: how near the car comes to it, and whether it gets level with it.
      if (q.ahead && dir > 0) {
        const sx = sn.x + fx0 * sn.along * when, sz = sn.z + fz0 * sn.along * when;
        by = Math.min(by, (sn.half ? axisDistance(x, z, sx, sz, sn.yaw, sn.half) : Math.hypot(x - sx, z - sz)) - hw - sn.r);
        if ((x - car.x) * fx0 + (z - car.z) * fz0 >= level + sn.along * when) past = true;
      }
      let hit = false;
      for (let m = 0; m < movers.length; m++) {
        const o = movers[m]!, mx = o.x + o.vx * when, mz = o.z + o.vz * when;
        const gap = o.car ? axisDistance(nx, nz, mx, mz, o.yaw, Math.max(0, o.halfLength - o.r)) : Math.hypot(nx - mx, nz - mz);
        if (gap >= hw + o.r + 0.3) continue;
        hit = true;
        const along = (o.vx * Math.sin(yaw) + o.vz * Math.cos(yaw)) * dir;
        closing = Math.max(closing, speed - along);
        if (along < -0.5) meets = Math.min(meets, when);
      }
      if (hit) {
        room = d - 1;
        break;
      }
    }
    // A forward way with no room at all would touch at once.
    if (room < 1 && dir > 0) t.mask[i] = 1;
    row[at + c.ground] = n ? on / n : 0;
    row[at + c.clear] = unit(room, need);
    row[at + c.beside] = past && by > 0 ? unit(by, BESIDE_M) : 0;
    row[at + c.closing] = unit(closing, q.cruise);
    row[at + c.oncoming] = meets === Infinity ? 0 : 1 - unit(meets, ONCOMING_S);
    row[at + c.curve] = unit(speed * speed * Math.abs(bend), CORNERING * (grip === Infinity ? holds(spec, ASPHALT) : grip));
    // Lined up with the route: the bearing to its aim from where the way ends, or from the car where the way runs past it.
    const ux = (q.aimX - car.x) / Math.max(0.01, this.far), uz = (q.aimZ - car.z) / Math.max(0.01, this.far), went = Math.hypot(x - car.x, z - car.z);
    const run = (x - car.x) * ux + (z - car.z) * uz;
    row[at + c.line] = run >= this.far - 1 ? Math.cos(Math.atan2(ux, uz) - yaw) : Math.cos(Math.atan2(q.aimX - x, q.aimZ - z) - yaw);
    row[at + c.gain] = went > 0.5 ? signed(run, went) : 0;
    // How long getting past what was seen takes at this pace.
    if (q.ahead && dir > 0) row[at + c.passing] = unit((level + 2 * (sn.half + sn.r) + 2 * hl) / Math.max(0.5, speed - sn.along), PASSING_S);
  }

  /** The ARC_MOVERS of `all` nearest (x, z), nearest first, in a list kept for it. */
  private nearOf(all: readonly Mover[], x: number, z: number): readonly Mover[] {
    const out = this.nearest, d = this.nearD;
    out.length = 0;
    for (const m of all) {
      const dm = (m.x - x) * (m.x - x) + (m.z - z) * (m.z - z);
      if (out.length === ARC_MOVERS && dm >= d[ARC_MOVERS - 1]!) continue;
      let i = out.length < ARC_MOVERS ? out.length++ : ARC_MOVERS - 1;
      for (; i > 0 && d[i - 1]! > dm; i--) {
        out[i] = out[i - 1]!;
        d[i] = d[i - 1]!;
      }
      out[i] = m;
      d[i] = dm;
    }
    return out;
  }

  private apply(e: number, pick: number): void {
    const q = this.asked.get(e);
    this.asked.delete(e);
    if (!q || pick < 0) return;
    this.last.set(e, pick);
    q.answer(this.steer[pick]!, this.pace[pick]!, this.shift[pick]!);
  }
}

function axisDistance(px: number, pz: number, x: number, z: number, yaw: number, half: number): number {
  const fx = Math.sin(yaw), fz = Math.cos(yaw), t = Math.max(-half, Math.min(half, (px - x) * fx + (pz - z) * fz));
  return Math.hypot(px - x - fx * t, pz - z - fz * t);
}

/** Adds the steering point to `decide`, and hands Cast's drivers the way to ask it. */
export function addDriveArc(decide: Decide, world: ServerWorld, cast: CastWorld, entityOf: (pid: number) => number, background: (x: number, z: number) => boolean): DriveArc {
  const arc = new DriveArc(decide, world, cast, entityOf, background);
  cast.arc = arc.ask;
  return arc;
}
