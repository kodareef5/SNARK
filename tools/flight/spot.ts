// The spot family (scenes.ts) played: a suited flyer on a leg toward a gate sees a dinosaur come into sight at a seeded
// moment, and a reaction later its course is swapped as the game swaps one (Flight.follow, as `flyer flee` and `flyer
// chase` call it): away from a threat, or after a quarry. The scene ends away (the flight's radius from the threat),
// caught or hurt, at the catch and the blow after it, or 20 s on. What a watcher sees of the swap is counted by
// SwitchWatcher (watch.ts) and drawn on the sheet.

import { spotComes, spotSwap } from "../../server/flight-spot.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { Aim } from "../../shared/flight/course.ts";
import { creatureEnvelope } from "../../shared/flight/creature-measure.ts";
import { suitEnvelope } from "../../shared/flight/suit-envelope.ts";
import { JET_BOOST, JET_COAST_ON } from "../../shared/sim/character.ts";
import { F_ALIVE, F_GROUNDED } from "../../shared/sim/entities.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { castWorld } from "../../shared/world/ray.ts";
import { build, LAB_SWITCH, playBuilt, STRIKE_WAIT, SUIT_MODES, type BuiltScene, type SceneHook } from "./lab.ts";
import { flightWay } from "./oracle.ts";
import type { Mode, Played } from "./played.ts";
import type { Scene, Spot } from "./scenes.ts";
import type { SheetKeeper } from "./sheet.ts";
import { SwitchWatcher } from "./watch.ts";

/** Seconds after the moment it comes at most, where the suit is never in the state the scene waits for; seconds after the swap a scene ends. */
const WAIT = 4, AFTER = 20;

const r2 = (v: number): number => Math.round(v * 100) / 100;

/** Seconds a body at `v` m/s along its way takes to fly `m` metres, gaining `acc` m/s² to `top` m/s; `side` m/s off its way to lose first. */
export function pointTime(m: number, v: number, side: number, acc: number, top: number): number {
  let t = side / acc, extra = 0;
  if (v < 0) {
    t += -v / acc;
    extra = (v * v) / (2 * acc);
    v = 0;
  }
  const d = m + extra, ramp = (top * top - v * v) / (2 * acc);
  if (v >= top) return t + d / Math.max(top, v);
  if (d <= ramp) return t + (-v + Math.sqrt(v * v + 2 * acc * d)) / acc;
  return t + (top - v) / acc + (d - ramp) / top;
}

/** Seconds to open a gap of `g` m to `radius` flying straight away from `v` m/s away, gaining `acc` to `top`, a pursuer closing at `close`; NaN past `most`. */
export function awayTime(g: number, radius: number, v: number, acc: number, top: number, close: number, most: number): number {
  const dt = 1 / TICK_RATE;
  for (let t = 0; t <= most; t += dt) {
    if (g >= radius) return t;
    v = Math.min(top, v + acc * dt);
    g += (v - close) * dt;
  }
  return NaN;
}

/** What brings a spot's dinosaur where a scene says when (tools/flight/city.ts): whether it comes at `n` ticks played, the point the flyer was making for, and the sheet's title. */
export interface SpotCue {
  estimate?: boolean;
  comes(n: number): boolean;
  toward: { x: number; z: number };
  title: string;
}

export class SpotRun implements SceneHook {
  private readonly b: BuiltScene;
  private readonly spot: Spot;
  private readonly cue: SpotCue | null;
  private readonly reaction: number;
  private readonly watcher: SwitchWatcher;
  private readonly aim = new Aim();
  private readonly body = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
  private readonly health: () => number;
  /** Ticks played at the moment it comes into sight, at the swap, and at the catch; -1 before. */
  seenT = -1;
  private swapT = -1;
  private catchT = -1;
  private other = -1;
  private otherGen = 0;
  private health0 = 0;
  private otherHealth = Infinity;
  private landed = false;
  private end = "none";
  private endT = -1;
  private planned = NaN;
  private hiddenT = 0;
  private aftT = 0;
  private clearTicks = 0;

  constructor(b: BuiltScene, spot: Spot = b.scene.spot!, cue: SpotCue | null = null) {
    this.b = b;
    this.spot = spot;
    this.cue = cue;
    this.reaction = Math.round(b.lab.host.rules.num("FlightReactionTicks"));
    this.watcher = new SwitchWatcher(this.spot.kind, SUIT_MODES);
    this.health = this.healthOf(b.e);
  }

  private healthOf(e: number): () => number {
    const l = this.b.lab, rec = l.host.records.byPid.get(l.world.ents.pid[e]!);
    return () => (rec?.vitals ? rec.vitals.at(V_HEALTH, l.world.tick) : 0);
  }

  /** Whether the suit is in the state the scene waits for before its dinosaur comes. */
  private ready(): boolean {
    const ents = this.b.lab.world.ents, e = this.b.e, when = this.spot.when;
    if (when === "boost") return ents.jetThrust[e] === JET_BOOST;
    if (when === "coast") return ((ents.jetCoast[e] === JET_COAST_ON && ents.jetThrust[e] === 0) || ents.glide[e] !== 0) && (ents.flags[e]! & F_GROUNDED) === 0;
    return true;
  }

  tick(t: number, keeper: SheetKeeper): boolean {
    const n = t + 1, s = this.spot, ents = this.b.lab.world.ents;
    if (t === 0) {
      keeper.swap = this.watcher;
      keeper.sheet.title += this.cue ? this.cue.title : ` ${s.kind} ${s.species.replace("core:", "")} ${s.start}`;
    }
    const at = Math.round(s.at * TICK_RATE);
    if (this.seenT < 0 && (this.cue ? this.cue.comes(n) : n >= at && (this.ready() || n >= at + WAIT * TICK_RATE))) {
      this.seenT = n;
      this.comes(keeper);
    }
    const swap = this.seenT >= 0 && this.swapT < 0 && n === this.seenT + this.reaction && this.other >= 0;
    if (swap) this.swapTo(keeper);
    const f = keeper.flyer!;
    let aim: { x: number; y: number; z: number } | null = null, hidden = false;
    const o = this.other, alive = o >= 0 && ents.gen[o] === this.otherGen && (ents.flags[o]! & F_ALIVE) !== 0;
    if (this.swapT >= 0) {
      const course = this.b.flyer.course, body = this.body;
      [body.x, body.y, body.z, body.vx, body.vy, body.vz] = [f.x, f.y, f.z, f.vx, f.vy, f.vz];
      if (!course.done(this.b.flyer.pilot.gate)) {
        course.aim(this.b.flyer.pilot.gate, body, 0, this.aim);
        aim = { x: this.aim.tx, y: this.aim.ty - course.h * 0.5, z: this.aim.tz };
      }
      if (alive && s.kind === "threat") hidden = this.hidden(o);
    }
    this.watcher.tick(f, swap, aim, hidden);
    if (keeper.sampled) {
      const sec = r2(n / TICK_RATE);
      if (alive && keeper.sheet.marks) keeper.sheet.marks[0]!.path.push([sec, r2(ents.x[o]!), r2(ents.y[o]!), r2(ents.z[o]!)]);
      if (aim) (keeper.sheet.aims ??= []).push([sec, r2(aim.x), r2(aim.y), r2(aim.z)]);
    }
    if (this.swapT < 0) return false;
    if (hidden) this.hiddenT++;
    this.aftT++;
    return this.judge(n, alive);
  }

  /** Whether something built stands between the threat's eye and the suit's middle. */
  private hidden(o: number): boolean {
    const w = this.b.lab.world, ents = w.ents, e = this.b.e, p = w.reg.move[ents.kind[o]!]!, me = w.reg.move[ents.kind[e]!]!;
    const ox = ents.x[o]!, oy = ents.y[o]! + p.height * 0.85, oz = ents.z[o]!;
    const dx = ents.x[e]! - ox, dy = ents.y[e]! + me.height * 0.5 - oy, dz = ents.z[e]! - oz, d = Math.hypot(dx, dy, dz) || 1;
    return castWorld(w, ox, oy, oz, dx / d, dy / d, dz / d, d, true) !== 0;
  }

  /** The gap between the suit's middle and the other's, metres. */
  private gap(o: number): number {
    const w = this.b.lab.world, ents = w.ents, e = this.b.e;
    const ho = w.reg.move[ents.kind[o]!]!.height * 0.5, he = w.reg.move[ents.kind[e]!]!.height * 0.5;
    return Math.hypot(ents.x[o]! - ents.x[e]!, ents.y[o]! + ho - ents.y[e]! - he, ents.z[o]! - ents.z[e]!);
  }

  /** The dinosaur set down where the scene says, from where the suit is and the way it is heading now. */
  private comes(keeper: SheetKeeper): void {
    const g = this.cue?.toward ?? this.b.scene.gates[0]!, o = spotComes(this.b.lab.host, this.b.e, this.spot, g.x, g.z);
    if (typeof o === "string") {
      this.b.faults.push(o);
      return;
    }
    this.other = o;
    this.otherGen = this.b.lab.world.ents.gen[o]!;
    keeper.sheet.marks = [{ role: this.spot.species.replace("core:", ""), path: [] }];
  }

  /** The suit's course swapped as the game swaps one, and the plan a flyer could make from its state now. */
  private swapTo(keeper: SheetKeeper): void {
    const l = this.b.lab, w = l.world, ents = w.ents, e = this.b.e, o = this.other, s = this.spot, f = this.b.flyer;
    this.swapT = this.seenT + this.reaction;
    this.health0 = this.health();
    // Who flies from the swap on, where the lab asks for another than before it (tools/learn/handover.ts).
    if (LAB_SWITCH.after) l.host.rules.assign("FlightSuitPolicy", LAB_SWITCH.after, "console");
    spotSwap(l.host.flight, f, o, s);
    if (s.kind === "quarry") this.otherHealth = this.healthOf(o)();
    // The plan: a body at the suit's best boost from its velocity now, along the oracle's way to a quarry, or straight away from a threat at its best.
    const pm = w.reg.move[ents.kind[e]!]!, env = suitEnvelope(pm), po = w.reg.move[ents.kind[o]!]!;
    const vx = ents.vx[e]!, vy = ents.vy[e]!, vz = ents.vz[e]!;
    if (s.kind === "quarry") {
      const m = this.cue?.estimate === false ? NaN : flightWay(w, ents.x[e]!, ents.y[e]!, ents.z[e]!, ents.x[o]!, ents.y[o]!, ents.z[o]!, pm.radius, pm.height, s.radius + po.radius);
      const dx = ents.x[o]! - ents.x[e]!, dy = ents.y[o]! - ents.y[e]!, dz = ents.z[o]! - ents.z[e]!, d = Math.hypot(dx, dy, dz) || 1;
      const along = (vx * dx + vy * dy + vz * dz) / d, side = Math.hypot(vx - (along * dx) / d, vy - (along * dy) / d, vz - (along * dz) / d);
      this.planned = m === m ? pointTime(m, along, side, env.boostAccel, env.boost) : NaN;
    } else {
      const dx = ents.x[e]! - ents.x[o]!, dz = ents.z[e]! - ents.z[o]!, d = Math.hypot(dx, dz) || 1;
      const away = (vx * dx + vz * dz) / d;
      const close = s.air ? creatureEnvelope(po).sprint : Math.max(0, -(ents.vx[o]! * dx + ents.vz[o]! * dz) / d);
      this.planned = awayTime(this.gap(o), s.radius, away, env.boostAccel, env.boost, close, AFTER);
    }
    this.watcher.plan = this.planned;
    keeper.sheet.swap = { t: r2(this.swapT / TICK_RATE), kind: s.kind, species: s.species, x: r2(ents.x[e]!), y: r2(ents.y[e]!), z: r2(ents.z[e]!), plan: r2(this.planned) };
  }

  /** Whether the scene is over at `n` ticks played. */
  private judge(n: number, alive: boolean): boolean {
    const s = this.spot, o = this.other;
    const stop = (end: string): boolean => {
      this.end = end;
      this.endT = n;
      this.watcher.ended(n, end);
      return true;
    };
    if (s.kind === "threat") {
      if (this.health() < this.health0 - 1e-6) return stop("hurt");
      if (alive) {
        const reach = this.b.lab.world.reg.reach[this.b.lab.world.ents.kind[o]!] ?? 0;
        const w = this.b.lab.world, near = w.reg.move[w.ents.kind[this.b.e]!]!.radius + w.reg.move[w.ents.kind[o]!]!.radius + reach;
        const gap = this.gap(o);
        if (gap < near) return stop("caught");
        this.clearTicks = gap >= s.radius ? this.clearTicks + 1 : 0;
        if (this.clearTicks >= (this.cue ? TICK_RATE : 1)) return stop("away");
      }
    } else {
      if (this.catchT < 0 && alive && this.gap(o) <= s.radius) {
        this.catchT = this.endT = n;
        this.end = "catch";
      }
      if (this.catchT >= 0) {
        if (alive && this.healthOf(o)() < this.otherHealth - 1e-6) this.landed = true;
        return n - this.catchT >= STRIKE_WAIT || !alive || n - this.swapT >= AFTER * TICK_RATE;
      }
    }
    if (n - this.swapT >= AFTER * TICK_RATE) return stop("none");
    return false;
  }

  finish(out: Played): void {
    if (this.catchT >= 0) this.watcher.ended(this.catchT, "catch", this.landed);
    const won = this.end === "away" || this.end === "catch";
    out.arrived = won;
    out.caught = this.spot.kind === "threat" ? this.end === "caught" || this.end === "hurt" : this.end === "catch";
    out.seconds = won ? this.endT / TICK_RATE : NaN;
    out.bound = this.swapT >= 0 && this.planned === this.planned ? r2(this.swapT / TICK_RATE + this.planned) : 0;
    if (this.spot.kind === "threat") out.unseen = r2(this.hiddenT / Math.max(1, this.aftT));
  }
}

/** Plays a spot scene: built as any suit scene, with its dinosaur and its swap laid over the play. */
export function playSpot(s: Scene, mode: Mode, trace?: string[]): Played {
  let b: BuiltScene;
  try {
    b = build(s, mode);
  } catch (err) {
    return { family: s.family, seed: s.seed, mode, gates: 0, of: s.gates.length, arrived: false, seconds: NaN, bound: s.bound, contacts: 0, worst: 0, health: 0, reserve: 0, stamina: 0, switches: 0, turn: 0, stopped: 0, decisions: 0, steps: 0, faults: [`not built: ${(err as Error).message}`], hash: 0 };
  }
  try {
    b.hook = new SpotRun(b);
    return playBuilt(b, mode, trace);
  } finally {
    b.lab.host.shutdown();
  }
}
