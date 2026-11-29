import { answer as choose } from "../../shared/decide/forward.ts";
import { ARC } from "../../shared/decide/profiles.ts";
import { DrivingArcs } from "../../shared/driving/arc.ts";
import { F_ALIVE } from "../../shared/sim/entities.ts";
import type { ArcAsk, ArcQuestion, CastWorld } from "../cast/world.ts";
import type { ServerWorld } from "../world.ts";
import { COST_RING, type Ask, type Decide, type Point } from "./decide.ts";

export { STEERS, BACK_STEERS, ARCS, ARC_MOVERS } from "../../shared/driving/arc.ts";

export class DriveArc {
  readonly point: Point;
  readonly ask: ArcAsk;
  private readonly arcs: DrivingArcs;
  /** The question of each car this tick, by its entity, and the candidate each was given last. */
  private readonly asked = new Map<number, ArcQuestion>();
  private readonly last = new Map<number, number>();
  private readonly id: number;

  constructor(decide: Decide, world: ServerWorld, cast: CastWorld, entityOf: (pid: number) => number, background: (x: number, z: number) => boolean) {
    this.arcs = new DrivingArcs(cast);
    const arc = this;
    this.point = {
      name: "drive.arc", cost: COST_RING, horizon: 0, tables: [{ profile: ARC, table: this.arcs.table }],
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
    this.arcs.candidates(q, this.last.get(e) ?? -1);
    const t = this.arcs.table;
    return choose("choice", t, ask(ARC, t));
  }

  private apply(e: number, pick: number): void {
    const q = this.asked.get(e);
    this.asked.delete(e);
    if (!q || pick < 0) return;
    this.last.set(e, pick);
    this.arcs.apply(q, pick);
  }
}

/** Adds the steering point to `decide`, and hands Cast's drivers the way to ask it. */
export function addDriveArc(decide: Decide, world: ServerWorld, cast: CastWorld, entityOf: (pid: number) => number, background: (x: number, z: number) => boolean): DriveArc {
  const arc = new DriveArc(decide, world, cast, entityOf, background);
  cast.arc = arc.ask;
  return arc;
}
