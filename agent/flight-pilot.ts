import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { ownIndex, type ClientSession, type RemoteSample } from "../client/core/session.ts";
import { CUE_DEAD, CUE_HELD } from "../shared/anim/pose.ts";
import { TICK_RATE } from "../shared/coords.ts";
import { type BodyKeys, type BodyState } from "../shared/flight/body.ts";
import { Course, GATE_LAND, GATE_NEAR, GATE_STOP } from "../shared/flight/course.ts";
import { CreatureCraft, CreatureState } from "../shared/flight/creature.ts";
import { HELI_PRICES, HeliModelCraft, heliCourse, type HeliState } from "../shared/flight/heli.ts";
import { Budget, Crowd, Pilot } from "../shared/flight/pilot.ts";
import { SuitCraft } from "../shared/flight/suit.ts";
import { CityPlayer, cityKeys, readCityNet } from "../shared/flight/suit-city-player.ts";
import type { Net } from "../shared/learn/net.ts";
import { TAU } from "../shared/math/scalar.ts";
import { BTN_CROUCH, BTN_JUMP, BTN_MOD, BTN_PRIMARY, BTN_PRONE, BTN_SECONDARY, BTN_SPRINT, JET_CUIRASS, JET_UP } from "../shared/sim/character.ts";
import type { HelicopterInput } from "../shared/sim/helicopter.ts";
import { VIEW_PROP } from "./observe.ts";

export type FlightMode = "rotor" | "creature" | "suit";
type Rotor = { mode: "rotor"; craft: HeliModelCraft; pilot: Pilot<HeliState, HelicopterInput> };
type Flier = { mode: "creature" | "suit"; craft: CreatureCraft | SuitCraft; pilot: Pilot<BodyState, BodyKeys>; city: CityPlayer | null };
type Flight = Rotor | Flier;

const RAD = TAU / 65536;
const SEEN = 40;
/** The trained city flyer's weights (server/flight-weights), which fly the suit; without them the hand pilot does. */
const CITY_WEIGHTS = new URL("../server/flight-weights/suit-city-player.json.gz", import.meta.url);
/** The view's most turn a tick, as the server holds a flyer it flies (FlightTurnRate 720 degrees a second). */
const TURN_CAP = Math.round((2 * 65536) / TICK_RATE);
/** Metres within which a point on the way counts as passed, and seconds without getting nearer the gate before the hand pilot takes over. */
const VIA_RADIUS = 4;
const STALL_S = 20;
/** Metres nearer a gate that count as getting on. */
const ON = 2;

/** A point on the way to a pilot's destination, at its feet. */
export interface Via {
  x: number;
  y: number;
  z: number;
}

let cityRead: Net | string | null = null;
/** The city flyer's network, read once a process; null where it cannot be read. */
export function cityFlyer(): Net | null {
  if (cityRead === null) {
    try {
      cityRead = readCityNet(JSON.parse(gunzipSync(readFileSync(CITY_WEIGHTS)).toString("utf8")));
    } catch (err) {
      cityRead = err instanceof Error ? err.message : String(err);
    }
  }
  return typeof cityRead === "string" ? null : cityRead;
}

/** A player's slalom pilot. Only its predicted body, the map and bodies in view enter a look. */
export class AgentFlightPilot {
  private flight: Flight | null = null;
  private readonly budget = new Budget();
  private readonly crowd = new Crowd();
  private readonly seen = new Map<number, { gen: number; tick: number; x: number; y: number; z: number }>();
  private readonly keys = { moveX: 0, moveZ: 0, yaw: 0, pitch: 0, buttons: 0 };
  private sampleTick = -Infinity;
  private lastTick = -1;
  private driver = -1;
  private yawDuty = 0;
  private liftDuty = 0;
  /** The nearest the suit has come to the gate it makes for, and the tick it last got nearer. */
  private best = Infinity;
  private bestTick = 0;
  /** The suit got no nearer its gate for STALL_S under the city flyer and again under the hand pilot: the trip is stuck. */
  stuck = false;

  private readonly session: ClientSession;
  private readonly remote: RemoteSample;

  constructor(session: ClientSession, remote: RemoteSample) {
    this.session = session;
    this.remote = remote;
  }

  reset(): void {
    this.flight = null;
    this.seen.clear();
    this.sampleTick = -Infinity;
    this.lastTick = -1;
    this.yawDuty = this.liftDuty = 0;
    this.best = Infinity;
    this.stuck = false;
  }

  /** Whether the suit is being flown now: a new destination then carries the same flight on. */
  get flyingSuit(): boolean {
    return this.flight?.mode === "suit" && this.lastTick >= 0 && this.session.simTick - this.lastTick <= TICK_RATE;
  }

  /** Whether the trained city flyer has the suit's keys. */
  get cityFlying(): boolean {
    return this.flight?.mode === "suit" && this.flight.pilot.directKeys !== null;
  }

  /**
   * The next ordinary client input toward (x, y, z), measured at the craft's feet, by way of the points `via`. `fly` has
   * the suit fly where it would run.
   */
  step(mode: FlightMode, x: number, y: number, z: number, radius: number, land = false, fly = false, via: readonly Via[] = []): Readonly<typeof this.keys> | null {
    const s = this.session, w = s.world, b = s.own;
    if (!w) return null;
    if (this.driver !== s.driving || s.simTick < this.lastTick) this.reset();
    this.driver = s.driving;
    const f = this.craft(mode, fly);
    if (!f) return null;
    if (f !== this.flight) {
      this.reset();
      this.flight = f;
    }
    if (this.lastTick === s.simTick) return this.keys;
    const priorTick = this.lastTick;
    this.lastTick = s.simTick;
    this.look();
    const course = f.pilot.course, kind = land ? GATE_LAND : GATE_STOP;
    const gy = land ? y : y + course.h / 2, last = via.length, mid = course.h / 2;
    const same = course.n === last + 1 && course.kind[last] === kind && via.every((p, i) => course.gx[i] === p.x && course.gy[i] === p.y + mid && course.gz[i] === p.z);
    if (!same || (f.pilot.done && (course.gx[last] !== x || course.gy[last] !== gy || course.gz[last] !== z))) {
      course.clear();
      for (const p of via) course.add(GATE_NEAR, p.x, p.y + mid, p.z, 0, 1, 2, 2, VIA_RADIUS);
      course.add(kind, x, gy, z, 0, 1, 2, 2, radius);
      this.best = Infinity;
      this.stuck = false;
      // A new destination is the city flyer's again, though the hand pilot took the last one over.
      if (f.mode === "suit" && f.city && !f.pilot.directKeys) {
        f.pilot.directKeys = cityKeys(f.city, f.pilot);
        f.pilot.fair.turn = TURN_CAP;
      }
    } else {
      course.move(last, x, gy, z, 0, 0, 0);
      course.radius[last] = radius;
    }
    // A city flyer that gets no nearer its gate for a while hands the rest of the way to the hand pilot; the hand pilot
    // getting no nearer either, the trip is stuck.
    if (f.mode === "suit") {
      const i = Math.min(f.pilot.gate, course.n - 1), d = Math.hypot(course.gx[i]! - b.x, course.gy[i]! - mid - b.y, course.gz[i]! - b.z);
      if (d < this.best - ON || this.best === Infinity) {
        this.best = d;
        this.bestTick = s.simTick;
      } else if (s.simTick - this.bestTick > STALL_S * TICK_RATE) {
        if (f.pilot.directKeys) {
          f.pilot.directKeys = null;
          f.pilot.fair.turn = 0;
          this.bestTick = s.simTick;
        } else this.stuck = true;
      }
    }
    const k = this.keys, budget = this.budget;
    if (f.mode === "rotor") {
      f.craft.load(f.pilot.now, b);
      budget.full = budget.left = 120;
      const order = f.pilot.tick(w, s.simTick, this.crowd, budget);
      k.moveX = b.grounded ? 0 : order.right;
      k.moveZ = b.grounded ? 0 : order.forward;
      k.yaw = b.vehicleYaw;
      k.pitch = 0;
      k.buttons = (order.cruise ? BTN_SPRINT : 0) | (order.brake ? BTN_PRONE : 0) | (order.direct ? BTN_MOD : 0);
      // Signed remainders turn the two analog axes into keys once per physics tick.
      this.yawDuty += order.yaw;
      this.liftDuty += order.climb;
      if (Math.abs(this.yawDuty) >= 1) {
        k.buttons |= this.yawDuty > 0 ? BTN_PRIMARY : BTN_SECONDARY;
        this.yawDuty -= Math.sign(this.yawDuty);
      }
      if (Math.abs(this.liftDuty) >= 1) {
        k.buttons |= this.liftDuty > 0 ? BTN_JUMP : BTN_CROUCH;
        this.liftDuty -= Math.sign(this.liftDuty);
      }
    } else {
      const now = f.pilot.now;
      if (priorTick >= 0) {
        now.buttons = k.buttons;
        if (now instanceof CreatureState) {
          now.turned = ((b.yaw - now.body.yaw + 32768) & 0xffff) - 32768;
          if (b.rollWait > now.body.rollWait) now.fired = true;
        } else if (b.jetThrust >= JET_UP && b.jetRecovery > now.body.jetRecovery) now.fired = true;
      }
      now.body.copy(b);
      budget.full = budget.left = 300;
      const order = f.pilot.tick(w, s.simTick, this.crowd, budget);
      k.moveX = order.moveX / 127;
      k.moveZ = order.moveZ / 127;
      k.yaw = order.yaw * RAD;
      k.pitch = order.pitch * RAD;
      // A landing counts as made a hand over the ground, where the pilot would hover on: the keys are let go, and it sets down.
      k.buttons = land && f.pilot.done ? 0 : order.buttons;
    }
    return k;
  }

  private craft(mode: FlightMode, fly: boolean): Flight | null {
    const s = this.session, old = this.flight;
    if (mode === "rotor") {
      const def = s.registry.vehicle[s.bodyKind];
      if (s.driving < 0 || def?.movement !== "rotor") return null;
      if (old?.mode === mode && old.craft.def === def) return old;
      const craft = new HeliModelCraft(def, { impact: 5, landing: 6 });
      const course = heliCourse(craft.env);
      const pilot = new Pilot(craft, course, course.r, course.h);
      pilot.prices = HELI_PRICES;
      return { mode, craft, pilot };
    }
    if (mode === "creature" && (s.driving < 0 || !s.registry.flies[s.bodyKind])) return null;
    if (mode === "suit" && (s.driving >= 0 || s.own.seat || !(s.own.jetGear & JET_CUIRASS))) return null;
    const move = (s.driving >= 0 ? s.registry.tamedMove[s.bodyKind] : null) ?? s.registry.move[s.bodyKind];
    if (!move) return null;
    if (old?.mode === mode && old.craft.p === move && (old.craft instanceof CreatureCraft || old.craft.fly === fly)) return old;
    const craft = mode === "creature" ? new CreatureCraft(move) : new SuitCraft(move, fly);
    const course = new Course().fit(move.radius, move.height, craft.cruise, craft.climb, craft.accel);
    const pilot = new Pilot<BodyState, BodyKeys>(craft, course, course.r, course.h);
    // A suit that flies is the trained city flyer's, held to the turn the server holds a flyer to; without its weights,
    // or told it may run, the hand pilot's.
    const net = mode === "suit" && fly ? cityFlyer() : null, city = net ? new CityPlayer(net) : null;
    if (city) {
      pilot.directKeys = cityKeys(city, pilot);
      pilot.fair.turn = TURN_CAP;
    }
    return { mode, craft, pilot, city };
  }

  private look(): void {
    const s = this.session, r = this.remote, own = ownIndex(s), b = s.own;
    if (this.sampleTick === r.tick) return;
    this.sampleTick = r.tick;
    this.crowd.clear();
    for (let i = 0; i < r.count; i++) {
      const id = r.id[i]!;
      if (id === own || id === s.driving || r.seat[i] || (r.flags[i]! & VIEW_PROP) || (r.cue[i]! & (CUE_HELD | CUE_DEAD))) continue;
      const p = s.registry.move[r.kind[i]!];
      if (!p) continue;
      const x = r.x[i]!, y = r.y[i]!, z = r.z[i]!, gen = r.gen[i]!;
      const d2 = (x - b.x) ** 2 + (z - b.z) ** 2;
      if (d2 > SEEN * SEEN) continue;
      let last = this.seen.get(id);
      if (!last || last.gen !== gen) {
        last = { gen, tick: r.tick, x, y, z };
        this.seen.set(id, last);
      }
      const dt = (r.tick - last.tick) / TICK_RATE;
      const rate = dt > 0 && dt <= 1 ? 1 / dt : 0;
      this.crowd.near(d2, x, y, z, (x - last.x) * rate, (y - last.y) * rate, (z - last.z) * rate, p.radius, p.height);
      last.x = x;
      last.y = y;
      last.z = z;
      last.tick = r.tick;
    }
    for (const [id, body] of this.seen) if (body.tick !== r.tick) this.seen.delete(id);
  }
}
