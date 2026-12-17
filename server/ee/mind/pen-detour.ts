// Give a pursuing wild animal room to follow the survivor away from his own pen.
// Use ordinary movement. The animal chooses whether to follow and when to give up.
import { TICK_RATE } from "../../../shared/coords.ts";
import { JET_CAPACITY } from "../../../shared/sim/character.ts";
import { openSky } from "../../behavior.ts";
import { isolated, occupied } from "../../led-out.ts";
import type { ServerWorld } from "../../world.ts";
import type { HomeSite } from "../homestead.ts";
import type { Assignment } from "../work.ts";
import type { EeState } from "../ee.ts";
import type { Danger } from "./danger.ts";
import type { Facts } from "./facts.ts";
import type { Spot } from "./land.ts";

type Pen = NonNullable<HomeSite["pen"]>;
type Turn = { pen: Pen; wild: number; until: number; run: Spot; wing: Spot; flank: Spot; far: Spot; part: "show" | "run" | "lift" | "circle" | "flank" };
const LIMIT = 35 * TICK_RATE, SHOW = 3 * TICK_RATE, REST = 30 * 60 * TICK_RATE;
const gap = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.z - b.z);

export function restingPen(st: EeState, job: string | undefined, tick: number): boolean {
  const pen = st.site?.pen;
  return !!pen && job === (pen.tame ? "tame" : "trap") && (pen.restUntil ?? 0) > tick;
}

// Do not keep making the same long trip to an animal that will not budge.
function rest(pen: Pen, tick: number): void {
  if ((pen.restUntil ?? 0) > tick) return;
  pen.returns = Math.min(3, (pen.returns ?? 0) + 1);
  pen.restUntil = tick + REST * 2 ** (pen.returns - 1);
}

/** A route may fail before he gets close enough for a diversion. Rest only that pen. */
export function crowdedPen(st: EeState, job: string | undefined, tick: number, here: Spot): boolean {
  const pen = st.site?.pen;
  if (!pen?.w.fr || job !== (pen.tame ? "tame" : "trap") || gap(here, pen.w) > 100) return false;
  rest(pen, tick);
  return true;
}

export class PenDetour {
  private readonly turns = new WeakMap<Assignment, Turn>();
  // Finishing the next wall replaces the pen record but keeps its build plan.
  private readonly returned = new WeakMap<Pen["w"], number>();

  stop(a: Assignment, tick: number, danger: Danger, f: Pick<Facts, "c" | "x" | "z">): boolean {
    const t = this.turns.get(a);
    if (!t) return false;
    if (tick > t.until) return true;
    if (t.part !== "show") return false;
    const p = danger.sighting(f.c, t.wild);
    return !p || gap(f, p) <= 14 || tick >= t.until - LIMIT + SHOW;
  }

  /** For these few steps he can enter this one animal’s sight while keeping his distance. */
  route(c: Facts["c"], a: Assignment | undefined, danger: Danger) {
    const ranges = danger.ranges(c), t = a && this.turns.get(a);
    if (t?.part !== "show") return ranges;
    const animal = danger.sighting(c, t.wild);
    return ranges.map(p => p === animal ? { ...p, radius: 9 } : p);
  }

  following(a: Assignment, wild?: number): boolean {
    return !!wild && this.turns.get(a)?.wild === wild;
  }

  has(a: Assignment | undefined): boolean {
    return !!a && this.turns.has(a);
  }

  private fit(w: ServerWorld, f: Facts): boolean {
    return f.auto && f.policy.suit && f.grounded && f.depth <= 0 && f.health >= .8 && f.water >= .2 && f.food >= .2 &&
      !occupied(w, f.c.ent, f.x, f.z, 140);
  }

  start(w: ServerWorld, danger: Danger, f: Facts, from: Spot & { wild?: number }): Assignment | undefined {
    const pen = f.st.site?.pen;
    if (!pen?.w.fr || !from.wild || pen.pid === from.wild || (pen.restUntil ?? 0) > w.tick ||
        f.st.queue[0]?.auto !== (pen.tame ? "tame" : "trap") || !this.fit(w, f) ||
        gap(pen.w, f) > 65 || gap(pen.w, from) > 55 || w.ents.jetSpent[f.c.ent]! > JET_CAPACITY * .4) return;
    // A second encounter on the return leg is a failed clearance. Yield the pen.
    if ((this.returned.get(pen.w) ?? 0) > w.tick) {
      rest(pen, w.tick);
      return;
    }
    const { hf } = w;
    const dry = (p: Spot) => {
      if (p.x < 5 || p.z < 5 || p.x > hf.sizeX - 5 || p.z > hf.sizeZ - 5) return false;
      const y = hf.heightAt(p.x, p.z);
      return hf.waterTop(p.x, y, p.z) <= y && openSky(w, 1, p.x, y + .2, p.z);
    };
    const out = (p: Spot) => dry(p) && isolated(w, f.c.ent, p.x, p.z) && !danger.inside(f.c, p.x, p.z);
    const heading = Math.atan2(f.x - from.x, f.z - from.z);
    // Just inside sight, out in the open. Stop the approach as soon as it closes the gap.
    const distance = gap(f, from), sight = danger.sighting(f.c, from.wild);
    let show: Spot | undefined;
    if (distance > 18 && distance < 34 && sight && w.tick === sight.last) {
      const others = danger.ranges(f.c).filter(p => p !== sight);
      for (const angle of [0, .35, -.35, .7, -.7]) {
        const at = { x: from.x + 12 * Math.sin(heading + angle), z: from.z + 12 * Math.cos(heading + angle) };
        if (dry(at) && !others.some(p => gap(p, at) < p.radius)) {
          show = at;
          break;
        }
      }
    }
    for (const angle of [0, .65, -.65, 1.15, -1.15]) {
      const x = Math.sin(heading + angle), z = Math.cos(heading + angle);
      const offset = (ahead: number, side = 0) => ({ x: f.x + ahead * x + side * z, z: f.z + ahead * z - side * x });
      const mid = offset(30), short = offset(60), far = offset(117);
      if (!isolated(w, f.c.ent, mid.x, mid.z) || !out(short) || !out(far) || gap(far, pen.w) < 73 || danger.unsafe(f.c, f.x, f.z, far.x, far.z, true)) continue;
      // A pursuer can lose interest as soon as we lift. On clear ground give it
      // another 25 metres to follow before flying around the side of the pen.
      const longer = offset(85), run = out(longer) ? longer : short;
      for (const side of [1, -1]) {
        const wing = offset(117, 96 * side), flank = offset(0, 96 * side);
        if (!out(wing) || !out(flank) || !out(offset(117, 48 * side)) || gap(wing, pen.w) < 48) continue;
        const lift = distance < 5;
        const a: Assignment = { auto: "flee", mode: "trip", ...(show ?? (lift ? far : run)), reach: 2, fly: lift,
          label: show ? "Getting the animal’s attention" : "Drawing a wild animal away from the pen" };
        this.turns.set(a, { pen, wild: from.wild, until: w.tick + LIMIT, run, wing, flank, far, part: show ? "show" : lift ? "lift" : "run" });
        // Remains in force if the escape is interrupted or the server restarts.
        rest(pen, w.tick);
        return a;
      }
    }
  }

  /** Never wait in place for a pursuer. Turn back only after seeing it move clear. */
  next(w: ServerWorld, danger: Danger, f: Facts, a: Assignment): "go" | "done" | undefined {
    const t = this.turns.get(a);
    if (!t) return;
    if (f.st.site?.pen !== t.pen || w.tick > t.until || !this.fit(w, f)) return "done";
    if (t.part === "show" && (gap(a, f) <= 3 || this.stop(a, w.tick, danger, f))) {
      const p = danger.sighting(f.c, t.wild);
      const lift = !p || gap(f, p) < 8;
      t.part = lift ? "lift" : "run";
      Object.assign(a, lift ? t.far : t.run, { fly: lift, label: "Drawing a wild animal away from the pen" });
      return "go";
    }
    if (gap(a, f) > 3) return "go";
    if (t.part === "run") {
      t.part = "lift";
      Object.assign(a, t.far, { fly: true, label: "Flying clear of the pen" });
      return "go";
    }
    const p = danger.sighting(f.c, t.wild);
    if (!p || gap(p, t.pen.w) < p.radius + 5 || danger.inside(f.c, t.pen.w.x, t.pen.w.z)) return "done";
    if (t.part === "lift") {
      if (danger.unsafe(f.c, f.x, f.z, t.wing.x, t.wing.z, true)) return "done";
      t.part = "circle";
      Object.assign(a, t.wing, { fly: true, label: "Circling back to the pen" });
      return "go";
    }
    // Never cut back diagonally. The landing approach can cross the animal's
    // sight again even when the line to the pen clears its last known position.
    if (t.part === "circle") {
      if (!isolated(w, f.c.ent, t.flank.x, t.flank.z) || danger.unsafe(f.c, f.x, f.z, t.flank.x, t.flank.z)) return "done";
      t.part = "flank";
      Object.assign(a, t.flank);
      return "go";
    }
    if (!danger.unsafe(f.c, f.x, f.z, t.pen.w.x, t.pen.w.z)) {
      this.returned.set(t.pen.w, w.tick + 5 * 60 * TICK_RATE);
      delete t.pen.restUntil;
      delete t.pen.returns;
    }
    return "done";
  }
}
