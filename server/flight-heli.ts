// Helicopters the server flies (shared/flight/heli.ts): one nobody sits in, given a course, is flown by a pilot that sets
// a player's controls. It flies by the carrier's driver path (server/urban.ts `autopilot`): as urban steps the aircraft,
// the pilot is asked for this tick's controls, takes its look ahead if one is due and the tick has room for it, and urban
// steps the aircraft with them as it steps the freight carrier. After the step it hears what the aircraft met.
//
// Nothing is hooked until something asks to fly one (heliFlight), so a world with no helicopter flown runs as before.

import type { Course } from "../shared/flight/course.ts";
import { gatePace, HELI_PRICES, HeliCraft, HeliCraftBase, heliCourse, heliHit, heliKeys, HeliModelCraft, type HeliHurt, type HeliState } from "../shared/flight/heli.ts";
import { HeliNear } from "../shared/flight/heli-near.ts";
import { Budget, Crowd, Pilot } from "../shared/flight/pilot.ts";
import { traitsOf, type Traits } from "../shared/flight/traits.ts";
import type { Body } from "../shared/sim/character.ts";
import { F_ALIVE } from "../shared/sim/entities.ts";
import type { HelicopterInput } from "../shared/sim/helicopter.ts";
import { vehicleStep } from "../shared/sim/vehicle-body.ts";
import { isRotorVehicle, type RotorVehicleDefinition } from "../shared/sim/vehicle.ts";
import type { Host } from "./host.ts";
import type { Lane } from "./lane.ts";
import { HURT_IMPACT, HURT_LANDING, type Urban } from "./urban.ts";
import type { ServerWorld } from "./world.ts";

/** The speeds the server takes a vehicle's health above (server/urban.ts applyImpact). */
const HURT: HeliHurt = { impact: HURT_IMPACT, landing: HURT_LANDING };
/** Metres round a helicopter it looks for bodies in. */
const SEEN = 40;

export class HeliFlown {
  readonly e: number;
  readonly gen: number;
  readonly craft: HeliCraftBase;
  readonly pilot: Pilot<HeliState, HelicopterInput>;
  /** This tick's controls, as urban steps the aircraft with them. */
  readonly input = heliKeys();
  /** Whether it stood before the step, and its velocity then, for what the step met. */
  grounded0 = false;
  vx0 = 0;
  vy0 = 0;
  vz0 = 0;
  /** Rotor strikes the real flight met (a run of ticks striking is one), and whether the last tick struck. */
  rotorHits = 0;
  private striking = false;

  /** What one real step met. */
  met(rotor: boolean, hit: number): void {
    if (rotor && !this.striking) this.rotorHits++;
    this.striking = rotor;
    this.pilot.struck(hit);
  }

  constructor(e: number, gen: number, craft: HeliCraftBase, pilot: Pilot<HeliState, HelicopterInput>) {
    this.e = e;
    this.gen = gen;
    this.craft = craft;
    this.pilot = pilot;
  }

  get course(): Course {
    return this.pilot.course;
  }
}

export interface HeliReport {
  flyers: number;
  decisions: number;
  steps: number;
  cutCap: number;
  cutLane: number;
  /** Look-ahead steps in the last tick flown and the most in one tick; grids of the world round a model made (heli-near.ts). */
  lastSteps: number;
  mostSteps: number;
  grids: number;
  /** Microseconds the pilots took in the last tick they flew, the most in one tick, and over all ticks flown. */
  lastMicros: number;
  mostMicros: number;
  micros: number;
  ticks: number;
  list: { e: number; gate: number; gates: number; hand: string; hits: number; decisions: number; switches: number; fuel: number }[];
}

export class HeliFlight {
  /** Looks ahead by the real rotor step in place of its model: the lab's control, as dear as it is true. */
  static real = false;
  private readonly world: ServerWorld;
  private readonly urban: Urban;
  private readonly flown = new Map<number, HeliFlown>();
  private readonly crafts = new Map<RotorVehicleDefinition, HeliCraftBase>();
  readonly budget = new Budget();
  /** Look-ahead steps all flown helicopters together may take in a tick (FlightHeliStepsPerTick). */
  private readonly steps: () => number;
  private readonly crowd = new Crowd();
  private tick = -1;
  private tickMicros = 0;
  private tickSteps = 0;
  private lastSteps = 0;
  private mostSteps = 0;
  private lastMicros = 0;
  private mostMicros = 0;
  private micros = 0;
  private ticks = 0;

  constructor(world: ServerWorld, urban: Urban, lane: Lane, steps: () => number) {
    this.world = world;
    this.steps = steps;
    this.urban = urban;
    this.budget.may = () => lane.may();
    const pilot = urban.autopilot, stepped = urban.autopiloted, flies = urban.autopiloting;
    urban.autopilot = (e, b) => pilot?.(e, b) ?? this.input(e, b);
    urban.autopiloted = (e, b) => {
      stepped?.(e, b);
      this.stepped(e, b);
    };
    urban.autopiloting = (e) => (flies?.(e) ?? false) || this.flies(e);
  }

  get count(): number {
    return this.flown.size;
  }

  /** Flies helicopter `e` from now on with an empty course (it holds where it is); null for one that is not a living rotor vehicle. */
  fly(e: number): HeliFlown | null {
    const ents = this.world.ents, def = this.world.reg.vehicle[ents.kind[e]!];
    if ((ents.flags[e]! & F_ALIVE) === 0 || !def || !isRotorVehicle(def)) return null;
    const had = this.get(e);
    if (had && had.craft.def === def) return had;
    let craft = this.crafts.get(def);
    // A definition the settings changed (urban.retable) is a craft of its own, its envelope read and measured again.
    if (!craft) this.crafts.set(def, (craft = HeliFlight.real ? new HeliCraft(def, HURT) : new HeliModelCraft(def, HURT)));
    // Its character from its id, as server/flight.ts draws a flyer's.
    const env = craft.env, traits = had?.pilot.traits ?? traitsOf(ents.pid[e]!);
    const course = had ? had.course.fit(env.radius, env.height, gatePace(env, traits), env.climb, env.accel, env.descent) : heliCourse(env, traits);
    const f = new HeliFlown(e, ents.gen[e]!, craft, new Pilot(craft, course, env.radius, env.height));
    f.pilot.prices = HELI_PRICES;
    f.pilot.traits = traits;
    this.flown.set(e, f);
    this.urban.rouse(e);
    return f;
  }

  /** Gives `f` the character `traits`: its pilot's, and the pace its course is planned at. */
  character(f: HeliFlown, traits: Traits): void {
    f.pilot.traits = traits;
    f.course.cruise = gatePace(f.craft.env, traits);
  }

  /** Lets `e` go: with nobody at its controls it comes down and shuts down as any empty aircraft does. */
  stop(e: number): void {
    this.flown.delete(e);
  }

  get(e: number): HeliFlown | undefined {
    const f = this.flown.get(e);
    if (!f) return undefined;
    const ents = this.world.ents;
    if (ents.gen[e] === f.gen && (ents.flags[e]! & F_ALIVE) !== 0) return f;
    this.flown.delete(e);
    return undefined;
  }

  /** Every helicopter flown now. */
  *all(): IterableIterator<HeliFlown> {
    for (const e of [...this.flown.keys()]) {
      const f = this.get(e);
      if (f) yield f;
    }
  }

  /** Whether `e` is flown here. */
  flies(e: number): boolean {
    return this.flown.size !== 0 && this.get(e) !== undefined;
  }

  /** urban's `autopilot`: this tick's controls for `e`, whose body is `b`, or null for one nobody flies here. */
  input(e: number, b: Body): HelicopterInput | null {
    if (this.flown.size === 0) return null;
    let f = this.get(e);
    if (!f) return null;
    if (this.world.reg.vehicle[this.world.ents.kind[e]!] !== f.craft.def) f = this.fly(e) ?? f;
    const at = performance.now(), world = this.world, tick = world.tick;
    if (tick !== this.tick) {
      this.close();
      this.tick = tick;
      this.budget.left = this.budget.full = Math.max(0, this.steps());
    }
    const pilot = f.pilot;
    f.craft.load(pilot.now, b);
    f.grounded0 = b.grounded;
    f.vx0 = b.vx;
    f.vy0 = b.vy;
    f.vz0 = b.vz;
    this.see(f);
    const keys = pilot.tick(world, tick, this.crowd, this.budget);
    const out = f.input;
    out.right = keys.right;
    out.forward = keys.forward;
    out.yaw = keys.yaw;
    out.climb = keys.climb;
    out.brake = keys.brake;
    out.cruise = keys.cruise;
    out.direct = keys.direct;
    out.pilot = keys.pilot;
    this.tickMicros += (performance.now() - at) * 1000;
    return out;
  }

  /** urban's `autopiloted`: what the step of `e` met (vehicleStep). */
  stepped(e: number, b: Body): void {
    const f = this.flown.size === 0 ? undefined : this.get(e);
    if (!f) return;
    const lost = vehicleStep.blocked === null ? 0 : Math.hypot(b.vx - f.vx0, b.vy - f.vy0, b.vz - f.vz0);
    f.met(vehicleStep.rotorHit, heliHit(f.craft.env, vehicleStep, f.pilot.now.landing, f.grounded0, b.grounded, lost));
  }

  /** The bodies within SEEN metres of `f` now, for its look to keep clear of. */
  private see(f: HeliFlown): void {
    const crowd = this.crowd, ents = this.world.ents, reg = this.world.reg, dims = this.world.dims;
    crowd.clear();
    const x = ents.x[f.e]!, z = ents.z[f.e]!;
    const size = this.world.hf.sizeX / dims.chunksX;
    const c0x = Math.max(0, Math.floor((x - SEEN) / size)), c1x = Math.min(dims.chunksX - 1, Math.floor((x + SEEN) / size));
    const c0z = Math.max(0, Math.floor((z - SEEN) / size)), c1z = Math.min(dims.chunksZ - 1, Math.floor((z + SEEN) / size));
    for (let cz = c0z; cz <= c1z; cz++) {
      for (let cx = c0x; cx <= c1x; cx++) {
        for (let o = ents.chunkHead[cz * dims.chunksX + cx]!; o >= 0; o = ents.next[o]!) {
          if (o === f.e || (ents.flags[o]! & F_ALIVE) === 0) continue;
          const dx = ents.x[o]! - x, dz = ents.z[o]! - z, d2 = dx * dx + dz * dz;
          if (d2 > SEEN * SEEN) continue;
          const p = reg.move[ents.kind[o]!];
          if (!p) continue;
          crowd.near(d2, ents.x[o]!, ents.y[o]!, ents.z[o]!, ents.vx[o]!, ents.vy[o]!, ents.vz[o]!, p.radius, p.height);
        }
      }
    }
  }

  /** Closes the last tick's count of time. */
  private close(): void {
    if (this.tick < 0) return;
    this.lastSteps = this.budget.steps - this.tickSteps;
    if (this.lastSteps > this.mostSteps) this.mostSteps = this.lastSteps;
    this.tickSteps = this.budget.steps;
    this.lastMicros = this.tickMicros;
    if (this.tickMicros > this.mostMicros) this.mostMicros = this.tickMicros;
    this.micros += this.tickMicros;
    this.ticks++;
    this.tickMicros = 0;
  }

  report(): HeliReport {
    const b = this.budget, list: HeliReport["list"] = [];
    for (const f of this.flown.values()) {
      const p = f.pilot, c = p.counts;
      list.push({ e: f.e, gate: p.gate, gates: p.course.n, hand: p.hand >= 0 ? p.craft.manoeuvres[p.hand]!.name : "", hits: c.hits, decisions: c.decisions, switches: c.switches, fuel: Math.round(p.now.body.fuel * 100) / 100 });
    }
    return { flyers: this.flown.size, decisions: b.decisions, steps: b.steps, cutCap: b.cutCap, cutLane: b.cutLane, lastSteps: this.lastSteps, mostSteps: this.mostSteps, grids: HeliNear.builds, lastMicros: Math.round(this.lastMicros), mostMicros: Math.round(this.mostMicros), micros: Math.round(this.micros + this.tickMicros), ticks: this.ticks, list };
  }
}

const systems = new WeakMap<Host, HeliFlight>();

/** The host's flown helicopters, made (and hooked into urban) the first time anything asks. */
export function heliFlight(host: Host): HeliFlight {
  let s = systems.get(host);
  if (!s) systems.set(host, (s = new HeliFlight(host.world, host.urban, host.game.lane, () => host.rules.num("FlightHeliStepsPerTick"))));
  return s;
}
