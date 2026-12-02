// The city family (scenes.ts) played: a suited flyer on a route through the Miami slice's streets, over a block and
// through a gap, whose objective changes a seeded moment after it passes the route's middle (or at a slow flyer's pace
// if it never does): its landing moves elsewhere, to be reached by its own line, or a dinosaur comes into sight and its
// course is swapped as the spot family swaps one (tools/flight/spot.ts). Besides what every play counts, the speed it
// carries through each turn of the route: the level speed as it passes the turn's gate against the leg's mean in the air.

import { TICK_RATE } from "../../shared/coords.ts";
import { GATE_LAND } from "../../shared/flight/course.ts";
import { suitEnvelope } from "../../shared/flight/suit-envelope.ts";
import { build, playBuilt, SUIT_MODES, type BuiltScene, type SceneHook } from "./lab.ts";
import { flightWay } from "./oracle.ts";
import type { Mode, Played } from "./played.ts";
import type { CityScene, Scene, Spot } from "./scenes.ts";
import { sliceCity } from "../learn/cityroutes.ts";
import type { SheetKeeper } from "./sheet.ts";
import { pointTime, SpotRun } from "./spot.ts";
import { SwitchWatcher } from "./watch.ts";

/** Metres a second under which a turn is taken at a walking pace. */
export const WALK_TURN = 2.5;

const r2 = (v: number): number => Math.round(v * 100) / 100;

class CityRun implements SceneHook {
  private readonly b: BuiltScene;
  private readonly c: CityScene;
  private readonly spot: SpotRun | null;
  private readonly watcher: SwitchWatcher | null;
  /** The route's course as built: its gates passed are counted while it is the course flown. */
  private readonly version: number;
  private readonly turnSet: Set<number>;
  private gate = 0;
  private legSum = 0;
  private legN = 0;
  private readonly turns: [number, number][] = [];
  /** Ticks played when gate `half` was passed, at the change, and at the landing; -1 before. */
  private passedT = -1;
  private changeT = -1;
  private endT = -1;
  private planned = NaN;

  private readonly estimate: boolean;

  constructor(b: BuiltScene, estimate: boolean) {
    this.estimate = estimate;
    this.b = b;
    this.c = b.scene.city!;
    this.version = b.flyer.course.version;
    this.turnSet = new Set(this.c.turns);
    const ch = this.c.change, toward = b.scene.gates[Math.min(this.c.half + 1, b.scene.gates.length - 1)]!;
    if (ch.kind === "move") {
      this.spot = null;
      this.watcher = new SwitchWatcher("move", SUIT_MODES);
    } else {
      const spot: Spot = { ...ch, start: "open-low", at: this.c.latest, when: "any" };
      this.spot = new SpotRun(b, spot, { estimate, comes: (n) => this.due(n), toward, title: ` ${ch.kind} ${ch.species.replace("core:", "")}` });
      this.watcher = null;
    }
  }

  /** Whether the objective changes at `n` ticks played. */
  private due(n: number): boolean {
    return (this.passedT >= 0 && n >= this.passedT + Math.round(this.c.delay * TICK_RATE)) || n >= Math.round(this.c.latest * TICK_RATE);
  }

  tick(t: number, keeper: SheetKeeper): boolean {
    const n = t + 1, f = keeper.flyer!, p = this.b.flyer.pilot;
    if (t === 0 && this.watcher) {
      keeper.swap = this.watcher;
      keeper.sheet.title += ` landing moves${this.c.change.kind === "move" && this.c.change.roof ? " to a roof" : ""}`;
    }
    if (this.changeT < 0 && p.course.version === this.version) {
      // Each gate of the route passed: at a turn, the level speed then against the mean in the air on the leg to it.
      while (this.gate < p.gate) {
        if (this.turnSet.has(this.gate)) this.turns.push([r2(f.level), r2(this.legN ? this.legSum / this.legN : f.level)]);
        this.gate++;
        this.legSum = this.legN = 0;
      }
      if (!f.grounded) {
        this.legSum += f.level;
        this.legN++;
      }
      if (this.passedT < 0 && p.gate > this.c.half) this.passedT = n;
    }
    if (this.spot) {
      const end = this.spot.tick(t, keeper);
      if (this.changeT < 0 && this.spot.seenT >= 0) this.changeT = this.spot.seenT;
      return end;
    }
    const swap = this.changeT < 0 && this.due(n);
    if (swap) this.moveTo(keeper);
    const ch = this.c.change;
    this.watcher!.tick(f, swap, this.changeT >= 0 && ch.kind === "move" ? { x: ch.x, y: ch.y + 0.9, z: ch.z } : null, false);
    // The pilot takes the new course on its next tick: until then its gate is the old course's.
    if (this.changeT >= 0 && n > this.changeT && p.done) {
      this.endT = n;
      this.watcher!.ended(n, "landed");
      return true;
    }
    return false;
  }

  /** The landing moved: the course is that one place, to be reached by the flyer's own line. */
  private moveTo(keeper: SheetKeeper): void {
    const ch = this.c.change, b = this.b, w = b.lab.world, ents = w.ents, e = b.e;
    if (ch.kind !== "move") return;
    this.changeT = keeper.flyer!.t;
    const course = b.flyer.course;
    b.flyer.target = -1;
    course.clear().add(GATE_LAND, ch.x, ch.y, ch.z, 0, 1, 2, 2, ch.roof ? 2 : 3);
    course.faceAlong(ents.x[e]!, ents.z[e]!);
    // The plan: the oracle's way there flown at the suit's best boost from the velocity it has now.
    const pm = w.reg.move[ents.kind[e]!]!, env = suitEnvelope(pm);
    const m = this.estimate ? flightWay(w, ents.x[e]!, ents.y[e]!, ents.z[e]!, ch.x, ch.y, ch.z, pm.radius, pm.height, ch.roof ? 2 : 3) : NaN;
    const dx = ch.x - ents.x[e]!, dz = ch.z - ents.z[e]!, d = Math.hypot(dx, dz) || 1;
    const along = (ents.vx[e]! * dx + ents.vz[e]! * dz) / d, side = Math.hypot(ents.vx[e]! - (along * dx) / d, ents.vz[e]! - (along * dz) / d);
    this.planned = m === m ? pointTime(m, along, side, env.boostAccel, env.boost) : NaN;
    this.watcher!.plan = this.planned;
    keeper.sheet.swap = { t: r2(this.changeT / TICK_RATE), kind: "move", species: "", x: r2(ents.x[e]!), y: r2(ents.y[e]!), z: r2(ents.z[e]!), plan: r2(this.planned) };
    (keeper.sheet.marks ??= []).push({ role: "new landing", path: [[r2(this.changeT / TICK_RATE), r2(ch.x), r2(ch.y), r2(ch.z)]] });
  }

  finish(out: Played): void {
    if (this.spot) this.spot.finish(out);
    else {
      out.arrived = this.endT >= 0;
      out.seconds = this.endT >= 0 ? this.endT / TICK_RATE : NaN;
      out.bound = this.changeT >= 0 && this.planned === this.planned ? r2(this.changeT / TICK_RATE + this.planned) : 0;
    }
    out.turns = this.turns;
    out.route = [this.gate, this.c.half + 1];
    out.routeOf = this.b.scene.gates.length;
    out.middle = [this.passedT, this.changeT];
  }
}

/** Plays a city scene: built as any suit scene, its change laid over the play. */
export function playCity(s: Scene, mode: Mode, trace?: string[], estimate = true): Played {
  if (s.city?.none) return { family: s.family, seed: s.seed, mode, gates: 0, of: 0, arrived: false, seconds: NaN, bound: 0, contacts: 0, worst: 0, health: 0, reserve: 0, stamina: 0, switches: 0, turn: 0, stopped: 0, decisions: 0, steps: 0, faults: ["no way", s.city.none], hash: 0 };
  let b: BuiltScene;
  try {
    b = build(s, mode);
  } catch (err) {
    return { family: s.family, seed: s.seed, mode, gates: 0, of: s.gates.length, arrived: false, seconds: NaN, bound: s.bound, contacts: 0, worst: 0, health: 0, reserve: 0, stamina: 0, switches: 0, turn: 0, stopped: 0, decisions: 0, steps: 0, faults: [`not built: ${(err as Error).message}`], hash: 0 };
  }
  try {
    b.hook = new CityRun(b, estimate);
    return playBuilt(b, mode, trace);
  } finally {
    b.lab.host.shutdown();
  }
}

const mean = (v: number[]): number => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN);

/** A family that flies the city test's routes on a map window (tests/fixtures/<window>.gz): `city@las-vegas-86-102`. */
export const CITY_ON = "city@";
const drawers = new Map<string, (seed: number) => Scene>();

/** Seed `seed` of the city test drawn on `window`, named for its window; a seed with no route plays as "no way". */
export function cityOn(window: string, seed: number): Scene {
  let draw = drawers.get(window);
  if (!draw) drawers.set(window, (draw = sliceCity(window)));
  return { ...draw(seed), family: CITY_ON + window };
}

/** Whether seed `s` of a city family has a route to fly, as training's route lists count one (tools/learn/cityroutes.ts). */
export const hasRoute = (s: Scene): boolean => s.city !== undefined && s.city.none === undefined && s.gates.length >= 2;

/** A family's city line, where its scenes have turns: the speed carried through them, those at a walking pace, the route flown before the change, and how each change ended. */
export function cityLine(list: readonly Played[]): string {
  const counted = list.filter((p) => p.turns !== undefined && !p.faults.includes("no way"));
  if (counted.length === 0) return "";
  const turns = counted.flatMap((p) => p.turns!), f1 = (v: number) => (v === v ? v.toFixed(1) : "-"), f2 = (v: number) => (v === v ? v.toFixed(2) : "-");
  const kept = turns.filter(([, legMean]) => legMean > 0.5).map(([apex, legMean]) => apex / legMean);
  const ends = (kind: string, end: string) => counted.filter((p) => p.watch?.swap?.kind === kind && p.watch.swap.end === end).length;
  const kinds = (kind: string) => counted.filter((p) => p.watch?.swap?.kind === kind).length;
  const passed = counted.filter((p) => p.route && p.route[0] >= p.route[1]).length;
  return [
    `${turns.length} turns, speed through them ${f1(mean(turns.map((t) => t[0])))} m/s against the leg's ${f1(mean(turns.map((t) => t[1])))} (carried ${f2(mean(kept))}), at a walking pace ${turns.filter((t) => t[0] < WALK_TURN).length}`,
    `past the middle before the change ${passed} of ${counted.length}`,
    `moves ${kinds("move")} (landed ${ends("move", "landed")}), threats ${kinds("threat")} (away ${ends("threat", "away")}, caught ${ends("threat", "caught") + ends("threat", "hurt")}), quarries ${kinds("quarry")} (caught ${ends("quarry", "catch")})`,
  ].join(", ");
}
