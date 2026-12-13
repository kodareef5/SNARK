// The led body: the server presses a player's keys on that player's own survivor (planning/workstreams/sir-ee.md).
// It has no powers: the keys go through the player step as an input does (server/players.ts), so stamina, weight, reach
// and rights hold. Walking is the creature mind's (server/behavior.ts), sent on its way through Courses. The player's
// own input still arrives while led: a movement key or Space pressed takes the body back on that tick. A long trip in a
// working flight suit is flown by the server's suit pilot (server/led-suit.ts), and walked from where it lands.

import { chainedEmote } from "../shared/anim/emote.ts";
import { TICK_DT, TICK_RATE } from "../shared/coords.ts";
import { PITCH_LIMIT, SESSION_ALIVE } from "../shared/net/protocol.ts";
import { BTN_JUMP, BTN_SPRINT, BTN_USE, JET_CAPACITY, MF_LADEN, MF_DOWN, MF_LED, MF_OUT, MF_ROOTED, MODE_SWIM, STAMINA_UNITS, stanceEye, stepOut, type MoveParams } from "../shared/sim/character.ts";
import { F_ALIVE, F_GROUNDED } from "../shared/sim/entities.ts";
import { LED_REST_PITCH } from "../shared/sim/led.ts";
import { SUIT_STEP_DEFAULT } from "../shared/sim/suit-params.ts";
import { capsuleFree, groundStands, groundUnder } from "../shared/world/collide.ts";
import { course } from "../shared/world/course.ts";
import { GOAL_NONE, GOAL_RUN, GOAL_WALK, STANCE_PASSIVE, type Behavior } from "./behavior.ts";
import type { CourseOwner, Courses } from "./courses.ts";
import type { Flight } from "./flight.ts";
import type { Client, LedKeys } from "./game.ts";
import { LedDoors, type DoorRights, type Passage } from "./led-doors.ts";
import { chooseRide, flyerDelay, LedRide, type RideContext } from "./led-rides.ts";
import { LedRoute, LedWays, LONG_FLIGHT, LONG_TRIP, WAY_BARRED, WAY_FOUND } from "./led-route.ts";
import { StairWalk, landings, type Stair } from "./led-stairs.ts";
import { LedSuit, SUIT_OUT, SUIT_REST, type SuitTrip } from "./led-suit.ts";
import { choosePads, knownPads, type KnownPad, type LedTeleport } from "./led-teleports.ts";
import { Signal } from "./signal.ts";
import type { ServerWorld } from "./world.ts";

export const LED_IDLE = 0, LED_GOING = 1, LED_ARRIVED = 2, LED_BLOCKED = 3;
export const LED_ROOTED = "you carry too much to move, or are held fast";
export const LED_STATES: readonly string[] = ["idle", "going", "arrived", "blocked"];

/** Why a lead ended when its player pressed a movement key or Space. Nobody is told: they did it. */
export const LED_TOOK = "you took the controls";
/** Metres from a trip's end that count as there, where not given, and at the least: the mind stands 0.9 m from its goal. */
export const LED_REACH = 1.5;
const REACH_LEAST = 1;
/** Metres above or below a trip's end within which the body is there. */
export const LED_HEIGHT = 1.5;
/** A trip that gets no nearer by STALL_METRES in STALL_TICKS is blocked. */
export const STALL_TICKS = 20 * TICK_RATE;
const STALL_METRES = 1;
/** A stalled walk checks for doors at most once every four seconds. */
export const DOOR_LOOK_TICKS = 4 * TICK_RATE;
/** A walk that moves under this many metres in a second stands: it looks for a door at once. */
const STAND_METRES = 0.3;
/** Ease off at a fifth of a bar. Keep walking until four fifths are back. */
const LOW_RESERVE = 0.2, RESTED = 0.8;
/** An open door delays the next leg until he can shut it. */
const AFTER_NONE = 0, AFTER_STAND = 1, AFTER_GO = 2;
/** Input after a pause can mean the player returned to a hidden tab. */
const SILENT_TICKS = 2 * TICK_RATE;
/** The pitch a led body's camera rests at, in the input's units. */
const REST_PITCH = Math.round((LED_REST_PITCH / (Math.PI / 2)) * PITCH_LIMIT);
const BARRED = "a door on the way is not yours to open";
const NO_WAY = "he found no way there";
/** A place given at the ground's height under a floor this far over it is taken as on the floor. */
const HINT_SPAN = 3;
const TAU = Math.PI * 2;

/** Why a trip failed: no way on foot, a door on the only way that is not his to open, or stopped on the way. */
export type TripFaultCode = "unreachable" | "barred" | "stalled";
export interface TripFault {
  code: TripFaultCode;
  /** Where: the place for "unreachable", the door for "barred", where he stood for "stalled". */
  x: number;
  z: number;
  /** The door's structure ref for "barred". */
  door?: number;
}

/** A stick returning to centre can still send a few units of its 127. */
function moved(x: number, z: number): boolean {
  return x * x + z * z >= 8 * 8;
}

/** Metres of uninterrupted footing ahead in the given unit direction. */
export function clearWalk(world: ServerWorld, e: number, dx: number, dz: number, range: number, step: number): number {
  const { ents, reg, hf } = world, p = reg.tamedMove[ents.kind[e]!]!;
  const x = ents.x[e]!, z = ents.z[e]!;
  let y = ents.y[e]!, distance = 0;
  for (let i = 1; i * step <= range; i++) {
    const t = i * step, px = x + dx * t, pz = z + dz * t;
    if (px < p.radius || pz < p.radius || px > hf.sizeX - p.radius || pz > hf.sizeZ - p.radius) break;
    const floor = groundUnder(hf, px, pz, p.radius);
    if (!groundStands(p.slopeCos) || floor > y + p.stepUp || floor < y - p.stepDown || hf.waterTop(px, floor, pz) > floor) break;
    if (!capsuleFree(world, px, floor, pz, p.radius, p.height)) break;
    y = floor;
    distance = t;
  }
  return distance;
}

/** What chooses a led body's keys while it is on a trip: the walker here, or the suit pilot (server/led-suit.ts). */
export interface KeySource {
  /** Fills `keys` for tick `tick`. */
  keys(l: Lead, tick: number, keys: LedKeys): void;
  /** After the body's step, which went (dx, dz) with moves `p`: what it met is in stepOut. */
  stepped?(l: Lead, dx: number, dz: number, p: MoveParams): void;
  /** The trip ended or another began: it lets the body go. */
  stop(l: Lead): void;
}

/** One led session. */
export class Lead {
  readonly c: Client;
  readonly e: number;
  readonly gen: number;
  readonly keys: LedKeys = { moveX: 0, moveZ: 0, yaw: 0, pitch: 0, buttons: 0 };
  /** A LED_ state, and why it is blocked. */
  state = LED_IDLE;
  why = "";
  /** The trip: what presses its keys, and where to (gy is NaN for any height). */
  source: KeySource | null = null;
  gx = 0;
  gy = 0;
  gz = 0;
  route: LedRoute | null = null;
  /** Why its last trip failed or was refused, null since a trip began. */
  fault: TripFault | null = null;
  ride: LedRide | null = null;
  pad: LedTeleport | null = null;
  allowPad = false;
  checkLeg = false;
  readonly failedPads = new Set<string>();
  allowRide = false;
  preferFlyer = false;
  readonly tried = new Set<number>();
  /** On foot: the trip's pace (a GOAL_), and the metres from its end that count as there. */
  pace = GOAL_WALK;
  reach = LED_REACH;
  /** A trip in the suit, until it has landed: its flight, and the open sky it walks out to first. */
  suit: SuitTrip | null = null;
  /** Why the trip's flight ended short of its landing, or "": a trip blocked on foot after it says so. */
  flew = "";
  /** The trip may be flown, where the suit is ready. */
  fly = false;
  tryFlight = false;
  /** Walking progress is measured against the current leg. */
  walkReach = LED_REACH;
  wx = 0;
  wz = 0;
  best = 0;
  bestAt = 0;
  retries = 0;
  sideStep = false;
  charging = false;
  recovering = false;
  urgent = false;
  /** Where the body was at the walk's last look, NaN before one. */
  px = NaN;
  pz = NaN;
  /** Count attempts per door to avoid a loop. */
  door: Passage | null = null;
  readonly doorUses = new Map<number, number>();
  /** The last search tick and the action to take after crossing. */
  doorAt = 0;
  after = AFTER_NONE;
  /** Standing, the look it holds. */
  yaw = 0;
  pitch = 0;
  /** Buttons held until tick `until`. */
  held = 0;
  until = 0;
  /** A tick of the player's input with no movement key and no Space has come: the next press takes the body back. */
  armed = false;
  /** Keep the last player input apart from the keys Sir. EE presses. */
  ownAt = 0;
  ownButtons = -1;
  ownPitch = NaN;
  hand = 0;

  constructor(c: Client, e: number, gen: number) {
    this.c = c;
    this.e = e;
    this.gen = gen;
  }

  atHeight(y: number): boolean {
    return Number.isNaN(this.gy) || Math.abs(y - this.gy) <= LED_HEIGHT;
  }
}

export interface LedContext {
  readonly world: ServerWorld;
  readonly mind: Behavior;
  readonly courses: Courses;
  /** The server's flyers (server/flight.ts). Without them every trip is walked. */
  readonly flight?: Flight;
  readonly rides?: RideContext;
  /** Doors stay shut unless the host supplies the player's rights. */
  readonly doors?: DoorRights;
  /** The setting (SirEE). */
  allowed(): boolean;
  /** Whether the session's eye is away from its body: a drone flown, a view from the sky. */
  eyeAway(c: Client): boolean;
  /** Words to the session, as a notice. */
  tell(c: Client, text: string): void;
}

export interface TripOptions {
  /** Sprint held, as a player in a hurry would. */
  run?: boolean;
  /** Escape with whatever stamina is left. */
  urgent?: boolean;
  /** Metres from the place that count as there. */
  reach?: number;
  /** True allows short suit flights. False keeps even a long journey on foot. */
  fly?: boolean;
  preferFlyer?: boolean;
  /** A heavy delivery may still use pads even when it cannot fly. */
  pad?: boolean;
}

export class Led implements CourseOwner {
  /** A lead ended, and why in words. */
  readonly onEnd = new Signal<[c: Client, why: string]>();
  /** A trip ended: arrived, or blocked and why. The lead goes on, standing. */
  readonly onTrip = new Signal<[c: Client, arrived: boolean, why: string]>();
  /** A door the led body opened is left open, and why in his words. */
  readonly onDoorLeft = new Signal<[c: Client, why: string]>();
  private readonly ctx: LedContext;
  private readonly list: Lead[] = [];
  private readonly byClient = new Map<Client, Lead>();
  private readonly byEnt = new Map<number, Lead>();
  /** The walker: the creature mind steers the body to its goal, as it does one of Cast's people. */
  private readonly walk: KeySource;
  /** Trips in the suit, where the server has flyers. */
  private readonly suits: LedSuit | null;
  /** Ways through shut doors, where the host says which a player may swing. */
  private readonly doors: LedDoors | null;
  /** The search every walk asks for its way. */
  private readonly ways: LedWays;
  private readonly faults = new WeakMap<Client, TripFault>();

  constructor(ctx: LedContext) {
    this.ctx = ctx;
    const { world, mind, courses } = ctx, ents = world.ents;
    this.suits = ctx.flight ? new LedSuit(world, ctx.flight) : null;
    this.ways = new LedWays(world, ctx.doors ?? null, LED_HEIGHT);
    this.doors = ctx.doors
      ? new LedDoors(world, ctx.doors, {
          walk: (l, x, z) => this.walkTo(l, x, z, REACH_LEAST),
          look: (l, x, y, z) => {
            this.stand(l);
            this.face(l.c, x, y, z);
          },
          use: (c, ref, kind, done) => this.use(c, ref, kind, done),
          done: (l) => this.passed(l),
          left: (l, why) => this.onDoorLeft.emit(l.c, why),
        })
      : null;
    this.walk = {
      keys(l, tick, keys) {
        const e = l.e;
        mind.steer(e, tick, ents.act[e]!);
        keys.moveX = 0;
        keys.moveZ = mind.move[e]!;
        keys.yaw = mind.look[e]!;
        keys.pitch = mind.pitch[e]!;
        let buttons = mind.buttons[e]! | mind.pressed[e]!;
        // In water it comes up for air and swims at its swim speed, as a creature the mind walks does (server/creatures.ts).
        if (ents.mode[e] === MODE_SWIM) {
          const p = world.reg.tamedMove[ents.kind[e]!]!, eye = ents.y[e]! + (p.swimEyeHeight ?? stanceEye(p, ents.stance[e]!));
          buttons = (buttons & ~BTN_SPRINT) | (eye < world.hf.waterTop(ents.x[e]!, eye, ents.z[e]!) ? BTN_JUMP : 0);
        } else if (!l.fly && !(ents.flags[e]! & F_GROUNDED)) {
          // A new Sprint press while stepping off a bank would engage the boost.
          buttons &= ~(BTN_JUMP | BTN_SPRINT);
        }
        if (l.route && !l.suit && !l.door && tick - l.route.jumpAt <= TICK_RATE / 2) {
          keys.moveZ = 127;
          keys.yaw = l.route.jumpYaw;
          buttons = tick === l.route.jumpAt && (ents.flags[e]! & F_GROUNDED) ? BTN_JUMP : 0;
        }
        // Swimming needs no greaves charge, and waiting underwater cannot refill it.
        if ((ents.mflags[e]! & MF_LADEN) !== 0 && ents.mode[e] !== MODE_SWIM) {
          const suit = world.reg.tamedMove[ents.kind[e]!]!.suit ?? SUIT_STEP_DEFAULT;
          const spent = ents.jetSpent[e]!;
          l.charging = l.charging ? JET_CAPACITY - spent < JET_CAPACITY * (l.urgent ? LOW_RESERVE : RESTED) : spent + suit.haulCost > JET_CAPACITY;
          if (l.charging) keys.moveZ = 0;
          buttons = keys.moveZ ? BTN_SPRINT : 0;
        } else {
          l.charging = false;
          const cap = ents.staminaMax[e]! * STAMINA_UNITS;
          l.recovering = !l.urgent && ents.stamina[e]! < cap * (l.recovering ? RESTED : LOW_RESERVE);
          if (l.recovering) buttons &= ~BTN_SPRINT;
        }
        keys.buttons = buttons;
      },
      stepped(l, dx, dz, p) {
        // Counting a recharge as six steps in place sends the walker on a needless detour.
        if (l.charging) return;
        mind.moved(l.e, dx, dz, p.walkSpeed * (ents.speedQ[l.e]! / 1000) * TICK_DT, stepOut.wallInto, stepOut.wallNx, stepOut.wallNz);
      },
      stop(l) {
        courses.stop(l.e);
        mind.goTo(l.e, ents.x[l.e]!, ents.z[l.e]!, GOAL_NONE);
      },
    };
  }

  get count(): number {
    return this.list.length;
  }

  has(c: Client): boolean {
    return c.led !== null;
  }

  /** Why `c`'s body may not be led now, in words, or "". */
  refuse(c: Client): string {
    const ents = this.ctx.world.ents, e = c.ent;
    if (!this.ctx.allowed()) return "Sir. EE is turned off on this server";
    if (c.closed) return "the connection closed";
    if (e < 0 || c.state !== SESSION_ALIVE || (ents.flags[e]! & F_ALIVE) === 0) return "you have no living body";
    if (c.drive >= 0) return c.apart ? "you are away as your tame" : "you are riding or driving";
    if (this.ctx.eyeAway(c)) return "your eye is away from your body";
    const flags = ents.mflags[e]!;
    if ((flags & MF_DOWN) !== 0) return "you are knocked down";
    if ((flags & MF_OUT) !== 0) return "you are unconscious";
    if (ents.seat[e] !== 0) return "you are seated";
    if (chainedEmote(ents.emote[e]!)) return "you are sitting or lying down";
    if ((flags & MF_ROOTED) !== 0) return LED_ROOTED;
    return "";
  }

  /** Takes `c`'s body: from the next tick its keys are pressed here. "" or why not, in words. */
  take(c: Client): string {
    if (c.led) return "";
    const why = this.refuse(c);
    if (why !== "") return why;
    const ents = this.ctx.world.ents, e = c.ent;
    const l = new Lead(c, e, ents.gen[e]!);
    l.hand = l.ownAt = this.ctx.world.tick;
    // A fresh key on the very next tick counts. A key held through the order must come up first.
    l.armed = !moved(c.heldX, c.heldZ) && (c.heldButtons & BTN_JUMP) === 0;
    this.list.push(l);
    this.byClient.set(c, l);
    this.byEnt.set(e, l);
    this.calm(e);
    c.led = l.keys;
    ents.mflags[e] = ents.mflags[e]! | MF_LED;
    this.stand(l);
    return "";
  }

  /** Gives `c` its body back. `why` goes to whoever listens (onEnd), and with `tell` to the player as a notice. */
  release(c: Client, why: string, tell = false): void {
    const l = this.byClient.get(c);
    if (l) this.end(l, why, tell);
  }

  /** Sends the survivor to a place, using allowed transport. NaN accepts any height. */
  go(c: Client, x: number, y: number, z: number, o: TripOptions = {}): string {
    const l = this.byClient.get(c);
    if (!l) return "it is not led";
    this.halt(c);
    l.fault = null;
    this.faults.delete(c);
    l.gx = x;
    l.gy = y;
    l.gz = z;
    // A height given as the ground's, under a floor: he stands on the floor.
    const level = Number.isNaN(y) ? NaN : this.ways.level(c, l.e, x, y, z);
    if (level > y && level - y <= HINT_SPAN) l.gy = level;
    l.pace = o.run ? GOAL_RUN : GOAL_WALK;
    l.urgent = !!o.urgent;
    l.reach = Math.max(REACH_LEAST, o.reach ?? LED_REACH);
    const suit = this.ctx.rides?.policy(c).suit ?? true;
    const { ents } = this.ctx.world, distance = Math.hypot(x - ents.x[l.e]!, z - ents.z[l.e]!);
    l.tryFlight = o.fly !== false && suit;
    l.fly = l.tryFlight && (!!o.fly || distance > LONG_TRIP);
    l.allowRide = o.fly !== false && !l.urgent;
    l.preferFlyer = !!o.preferFlyer;
    l.allowPad = !l.urgent && (o.pad ?? o.fly !== false);
    l.failedPads.clear();
    l.checkLeg = false;
    if (!l.urgent) l.tried.clear();
    l.flew = "";
    if (l.ride) {
      l.ride.redirect(o.fly === false && !l.urgent, l.urgent);
      l.state = LED_GOING;
      return "";
    }
    if (distance > (l.fly && this.suits?.ready(l.e) ? LONG_FLIGHT : LONG_TRIP)) l.route = new LedRoute();
    l.doorUses.clear();
    // A door he opened is shut first, and the trip sets off from there.
    if (l.door?.open) {
      l.after = AFTER_GO;
      l.state = LED_GOING;
      return "";
    }
    return this.setOff(l);
  }

  /** Board at the driver door. The garage order stays in charge until ordinary dismount. */
  park(c: Client, e: number, x: number, z: number): boolean {
    const l = this.byClient.get(c), rides = this.ctx.rides, { ents, reg } = this.ctx.world;
    if (!l || !rides || l.ride || l.door || !rides.free(c) || !rides.urban.freeStreetCar(e) ||
        !reg.vehicle[ents.kind[e]!]?.seats.some(s => s.driver)) return false;
    this.halt(c);
    l.gx = x;
    l.gz = z;
    l.gy = NaN;
    l.urgent = false;
    l.ride = new LedRide(rides, c, e, ents.pid[e]!, "car", 0, true);
    this.board(l);
    return this.riding(c);
  }

  /** Nearby upper landings with a clear way to climb from here. */
  stairs(c: Client, radius: number): readonly Stair[] {
    return c.ent < 0 ? [] : landings(this.ctx.world, c.ent, radius);
  }

  mayPass(c: Client, ref: number): boolean {
    return this.ctx.doors?.mayPass(c, ref) ?? false;
  }

  /** The fault of `c`'s last trip that failed or was refused, or null. Cleared when a trip starts; kept when the lead ends. */
  fault(c: Client): TripFault | null {
    return this.faults.get(c) ?? null;
  }

  /**
   * Whether a way exists for `c`'s body to within `reach` of the point (y NaN for any height), by the same search `go`
   * uses. An answer is kept two seconds while the body stays in its cell and nothing is built or swung near.
   */
  reachable(c: Client, x: number, y: number, z: number, reach: number): boolean {
    return c.ent >= 0 && this.ways.reachable(c, c.ent, x, y, z, Math.max(REACH_LEAST, reach));
  }

  /** Last sign of player input during a lead, or -1. */
  hand(c: Client): number {
    return this.byClient.get(c)?.hand ?? -1;
  }

  /** The door `c`'s led body is on its way through, or null: for a test or a tool. */
  passage(c: Client): Passage | null {
    return this.byClient.get(c)?.door ?? null;
  }

  /** A seat action or a borrowed ride keeps its own controls until the survivor is on foot. */
  riding(c: Client): boolean {
    const r = this.byClient.get(c)?.ride;
    return !!r && r.stage !== "approach";
  }

  /** Whether the current trip uses a flying tame or the suit. */
  flying(c: Client): boolean {
    const l = this.byClient.get(c);
    return !!l?.suit || l?.ride?.mode === "fly";
  }

  /** Check nearby rides once for all the destinations under consideration. */
  flightDelay(c: Client): number {
    const { rides, world } = this.ctx, e = c.ent;
    if (e < 0) return Infinity;
    const policy = rides?.policy(c);
    if ((policy?.suit ?? true) && this.suits?.ready(e)) return 3;
    if (!rides || !policy?.fly || !rides.free(c)) return Infinity;
    return flyerDelay(rides, new Lead(c, e, world.ents.gen[e]!), policy);
  }

  pads(c: Client): readonly KnownPad[] {
    return this.ctx.rides ? knownPads(this.ctx.rides, c) : [];
  }

  safeByPad(c: Client, x: number, z: number, within = Infinity): boolean {
    const { rides, world } = this.ctx;
    if (!rides || c.ent < 0 || !rides.free(c)) return false;
    const l = new Lead(c, c.ent, world.ents.gen[c.ent]!);
    l.gx = x;
    l.gz = z;
    const via = choosePads(rides, l, Infinity, false, true);
    return !!via && via.seconds < within;
  }

  transport(c: Client): "walking" | "flying" | "driving" | "riding" | "teleporting" {
    if (this.byClient.get(c)?.pad) return "teleporting";
    const mode = this.byClient.get(c)?.ride?.mode;
    return mode === "car" ? "driving" : mode === "ride" ? "riding" : this.flying(c) ? "flying" : "walking";
  }

  /** Horizontal metres to the destination, including the legs after this one. */
  progress(c: Client): number | null {
    const l = this.byClient.get(c);
    if (!l || l.state !== LED_GOING) return null;
    const { ents } = this.ctx.world;
    return Math.hypot(l.gx - ents.x[l.e]!, l.gz - ents.z[l.e]!);
  }

  resting(c: Client): boolean {
    const l = this.byClient.get(c);
    return !!l && (l.charging || l.recovering);
  }

  /** What `c`'s led body is doing: a LED_ state, and why it is blocked. Null where it is not led. */
  state(c: Client): { readonly state: number; readonly why: string } | null {
    return this.byClient.get(c) ?? null;
  }

  /** Standing, the led body turns its look to a point. A trip turns it as it walks. */
  face(c: Client, x: number, y: number, z: number): void {
    const l = this.byClient.get(c);
    if (!l) return;
    const { ents, reg } = this.ctx.world, e = l.e;
    const dx = x - ents.x[e]!, dz = z - ents.z[e]!, dy = y - ents.y[e]! - stanceEye(reg.tamedMove[ents.kind[e]!]!, ents.stance[e]!);
    l.yaw = Math.round((Math.atan2(dx, dz) / TAU) * 65536) & 0xffff;
    l.pitch = Math.round((Math.atan2(dy, Math.hypot(dx, dz)) / (Math.PI / 2)) * 16384);
  }

  /** Holds `buttons` (BTN_) down on the led body for `ticks` ticks from the next. */
  press(c: Client, buttons: number, ticks: number, gatherRef?: number): void {
    const l = this.byClient.get(c);
    if (!l) return;
    l.keys.gatherRef = gatherRef;
    l.held = buttons;
    l.until = this.ctx.world.tick + ticks;
  }

  /** Presses use only if the player's ray still meets this piece in the expected state. */
  use(c: Client, ref: number, kind: number, done?: () => void): void {
    if (!c.led) return;
    c.led.use = { ref, kind, done };
    this.press(c, BTN_USE, 1);
  }

  /** Ends the led body's trip where it is, and lets go of any button. It stays led, idle. */
  halt(c: Client): void {
    const l = this.byClient.get(c);
    if (!l) return;
    l.pad?.restore();
    l.route = null;
    l.allowPad = false;
    l.allowRide = false;
    if (l.keys.collect && l.ride?.stage === "boarding" && c.drive < 0) {
      l.ride.stop();
      l.ride = null;
    }
    if (l.ride?.stage === "approach") l.ride = null;
    else l.ride?.redirect(true);
    l.held = 0;
    l.keys.gatherRef = undefined;
    l.keys.use = undefined;
    // A door he opened is shut first, and he stands from there.
    if (l.door?.open) {
      l.after = AFTER_STAND;
      return;
    }
    l.door = null;
    this.stand(l);
    l.state = LED_IDLE;
    l.why = "";
  }

  /** Once a tick before bodies step: who is still led, who took their body back, and each led body's keys for the tick. */
  beforeStep(): void {
    const list = this.list;
    if (list.length === 0) return;
    const T = this.ctx.world.tick, ents = this.ctx.world.ents, off = !this.ctx.allowed();
    for (let i = list.length - 1; i >= 0; i--) {
      const l = list[i]!, c = l.c, e = l.e;
      if (c.ent !== e || ents.gen[e] !== l.gen || off) {
        this.end(l, this.refuse(c) || "your body changed", !c.closed);
        continue;
      }
      // What it refuses is checked every tick but for the words: a body in none of these states is the common case.
      // A disconnected body lingers long enough to finish crossing a doorway.
      const outside = (c.drive >= 0 || ents.seat[e] !== 0) && !l.ride?.ownsSeat();
      if ((c.closed && !l.door?.open) || outside || c.state !== SESSION_ALIVE || (ents.flags[e]! & F_ALIVE) === 0 || (ents.mflags[e]! & (MF_DOWN | MF_OUT | MF_ROOTED)) !== 0 || chainedEmote(ents.emote[e]!) || this.ctx.eyeAway(c)) {
        this.end(l, this.refuse(c), !c.closed);
        continue;
      }
      // The player's own input for this tick. One that comes after its tick is not read.
      const inputs = c.inputs;
      if (inputs.has(T)) {
        const k = T & inputs.mask, buttons = inputs.buttons[k]!, pitch = inputs.pitch[k]!;
        const keys = l.ride && l.ride.stage !== "approach" ? BTN_JUMP | BTN_USE : BTN_JUMP;
        const quiet = !moved(inputs.moveX[k]!, inputs.moveZ[k]!) && (buttons & keys) === 0;
        if (quiet) l.armed = true;
        else if (l.armed) {
          this.end(l, LED_TOOK, false);
          continue;
        }
        // The camera can only ease toward its resting pitch.
        if (buttons !== l.ownButtons || Math.abs(pitch - REST_PITCH) > Math.abs(l.ownPitch - REST_PITCH)) {
          if (l.ownButtons >= 0) c.activeAt = T;
          l.hand = T;
        } else if (T - l.ownAt > SILENT_TICKS) l.hand = T;
        l.ownButtons = buttons;
        l.ownPitch = pitch;
        l.ownAt = T;
      }
      // Closing the door may end the trip.
      if (l.door) {
        this.doors!.turn(l, T);
        if (c.led === null) continue;
      }
      if (l.pad && !l.door) {
        this.checkPad(l, false);
        if (!c.led) continue;
      }
      if (l.ride && !l.door) {
        if (l.ride.stage === "approach" && l.ride.near()) this.board(l);
        if (l.ride && l.ride.stage !== "approach") {
          const state = l.ride.turn(l);
          if (state === "release") this.end(l, "he cannot safely continue or leave the ride", true);
          else if (state !== "wait") this.afootAgain(l, state === "retry");
          continue;
        }
      }
      if (l.source instanceof StairWalk) {
        const done = l.source.advance(l, T);
        if (done !== null) this.tripEnd(l, done, done ? "" : "he could not cross the stairs");
      } else if (l.suit?.part === SUIT_REST) {
        if (this.suits!.rested(l)) this.next(l);
      } else if (l.suit && l.suit.part !== SUIT_OUT) {
        const over = this.suits!.flies(l, T);
        if (over !== null && l.route?.hop && (over === "" || ents.mode[e] === MODE_SWIM)) this.follow(l);
        else if (over !== null) this.afoot(l, over);
      }
      if (c.led === null) continue;
      const keys = l.keys;
      if (l.source) l.source.keys(l, T, keys);
      else {
        keys.moveX = keys.moveZ = keys.buttons = 0;
        keys.yaw = l.yaw;
        keys.pitch = l.pitch;
      }
      if (T <= l.until) keys.buttons |= l.held;
    }
  }

  /** After a led session's body stepped (dx, dz) by moves `p` (server/players.ts): what it met is in stepOut. */
  stepped(c: Client, dx: number, dz: number, p: MoveParams): void {
    const l = this.byClient.get(c);
    if (l?.source?.stepped) l.source.stepped(l, dx, dz, p);
    l?.ride?.stepped();
  }

  arrived(e: number): void {
    const l = this.byEnt.get(e);
    if (!l) return;
    if (l.sideStep) {
      l.sideStep = false;
      return;
    }
    if (l.door) return this.doors!.arrived(l);
    if (l.ride?.stage === "approach") return this.board(l);
    // Out from under the roof: into the air, or on foot where the suit is no longer ready.
    if (l.suit) return this.next(l);
    if (l.route?.hop) return this.follow(l);
    if (l.pad) return this.checkPad(l, true);
    const y = this.ctx.world.ents.y[e]!;
    if (!l.atHeight(y)) this.tripEnd(l, false, y < l.gy ? "the place is above where he could walk" : "the place is below where he could walk");
    else this.tripEnd(l, true, "");
  }

  failed(e: number): void {
    const l = this.byEnt.get(e);
    if (!l) return;
    if (l.door) return this.doors!.stuck(l);
    if (l.sideStep) {
      l.sideStep = false;
      return;
    }
    if (this.doors?.begin(l) || this.unstick(l.c)) return;
    // No way out from under the roof: the whole trip on foot.
    if (l.suit) this.afoot(l);
    else this.tripEnd(l, false, this.barred("he found no way there in the time a walk there takes"));
  }

  /** Once a second on foot: a walk that gets no nearer for long is blocked. */
  watch(e: number): void {
    const l = this.byEnt.get(e);
    if (!l) return;
    const world = this.ctx.world, ents = world.ents, tick = world.tick, x = ents.x[e]!, z = ents.z[e]!;
    const d = Math.hypot(l.wx - x, l.wz - z), stands = Math.hypot(x - l.px, z - l.pz) < STAND_METRES;
    l.px = x;
    l.pz = z;
    if (l.charging) {
      l.bestAt += TICK_RATE;
      return;
    }
    if (d <= l.best - STALL_METRES) {
      l.retries = 0;
      l.best = d;
      l.bestAt = tick;
      return;
    }
    const still = tick - l.bestAt;
    const retry = l.urgent ? TICK_RATE : DOOR_LOOK_TICKS;
    const stall = l.urgent ? 4 * TICK_RATE : STALL_TICKS;
    if (l.door) {
      if (still >= DOOR_LOOK_TICKS) this.doors!.stuck(l);
      return;
    }
    // Look for a door once more before giving up.
    if (this.doors && (stands || still >= DOOR_LOOK_TICKS) && (tick - l.doorAt >= DOOR_LOOK_TICKS || still >= STALL_TICKS)) {
      l.doorAt = tick;
      if (this.doors.begin(l)) return;
    }
    if (l.route?.hop && !l.suit && stands && ents.mode[e] === MODE_SWIM && still >= DOOR_LOOK_TICKS) {
      if (l.route.retry(world, l)) return this.follow(l);
    }
    if (still < stall) {
      if (stands && still >= (l.retries + 1) * retry && !this.unstick(l.c) && !l.suit) l.route?.climb(world, l);
      return;
    }
    if (l.suit) this.afoot(l);
    else this.tripEnd(l, false, this.barred("he found no way there"));
  }

  /** Try a short way around either side. Neither a retry nor its waypoint resets the deadline. */
  unstick(c: Client): boolean {
    const l = this.byClient.get(c);
    if (!l || l.door || l.source !== this.walk || l.charging || l.retries >= 2) return false;
    const { world, courses } = this.ctx, { ents } = world, e = l.e;
    if (ents.mode[e] === MODE_SWIM) return false;
    const x = ents.x[e]!, z = ents.z[e]!;
    const a = Math.atan2(l.wz - z, l.wx - x), sign = l.retries++ ? -1 : 1;
    for (const turn of [1.65, 2.25, -1.65, -2.25, 3.14]) {
      const dx = Math.cos(a + turn * sign), dz = Math.sin(a + turn * sign);
      const d = clearWalk(world, e, dx, dz, 3.2, 0.4);
      if (d < 2) continue;
      const via = { x: x + d * dx, z: z + d * dz, radius: REACH_LEAST, kind: 0, priority: 0, pull: 0 };
      const goal = { x: l.wx, z: l.wz, radius: l.walkReach, kind: 0, priority: 0, pull: 0 };
      if (courses.give(e, course([via, goal]), this, l.pace)) return false;
      l.sideStep = true;
      return true;
    }
    return false;
  }

  /** A locked door explains why the walk failed. */
  private barred(why: string): string {
    return this.doors?.barred ? `${why}: ${BARRED}` : why;
  }

  private board(l: Lead): void {
    const e = l.ride!.e, { ents, reg } = this.ctx.world;
    this.stand(l);
    this.face(l.c, ents.x[e]!, ents.y[e]! + reg.bodyHeight[ents.kind[e]!]! * 0.5, ents.z[e]!);
    if (!l.ride!.board(l)) this.afootAgain(l, true);
  }

  private afootAgain(l: Lead, retry: boolean): void {
    const ride = l.ride!, { ents } = this.ctx.world, x = ents.x[l.e]!, z = ents.z[l.e]!;
    ride.stop();
    this.stand(l);
    l.ride = null;
    l.tried.add(ride.pid);
    if (retry && ride.stage === "exiting" && l.state === LED_GOING) {
      const what = this.ctx.rides!.records.byPid.get(ride.pid)?.name || (ride.mode === "car" ? "the vehicle" : "the tame");
      this.ctx.tell(l.c, `Sir. EE left ${what} at ${Math.round(x)}, ${Math.round(z)} and will look for another way.`);
    }
    if (l.state !== LED_GOING) return;
    if (!retry) l.allowRide = false;
    const direct = l.fly && this.suits?.ready(l.e) ? LONG_FLIGHT : LONG_TRIP;
    l.route = Math.hypot(l.gx - x, l.gz - z) > direct ? new LedRoute() : null;
    this.follow(l);
  }

  private checkPad(l: Lead, arrived: boolean): void {
    const state = l.pad!.turn();
    if (state === "walk" && !arrived) return;
    if (state === "wait") return this.stand(l);
    this.restorePad(l, state === "done");
    this.follow(l);
  }

  private restorePad(l: Lead, went: boolean): void {
    const p = l.pad!, { ents } = this.ctx.world;
    this.stand(l);
    if (!went) l.failedPads.add(p.from + "/" + p.to);
    l.checkLeg = true;
    l.allowPad = !went && l.failedPads.size < 3;
    p.restore();
    const d = Math.hypot(l.gx - ents.x[l.e]!, l.gz - ents.z[l.e]!);
    l.route = d > (l.fly && this.suits?.ready(l.e) ? LONG_FLIGHT : LONG_TRIP) ? new LedRoute() : null;
  }

  /** A refused course may have a slower way around it. Failed pad approaches also have to release their goal. */
  private setOff(l: Lead, blocked = ""): string {
    const why = this.startLeg(l, blocked);
    if (!why) return "";
    if (l.pad) {
      this.restorePad(l, false);
      return this.setOff(l, blocked);
    }
    return !blocked && l.allowPad ? this.setOff(l, why) : why;
  }

  /** Recheck available transport before each new leg. */
  private startLeg(l: Lead, blocked: string): string {
    const { rides, world } = this.ctx, { ents } = world;
    if (rides && (l.tryFlight || l.fly) && !rides.policy(l.c).suit) l.fly = l.tryFlight = false;
    if (rides && !l.pad) {
      const x = ents.x[l.e]!, z = ents.z[l.e]!, d = Math.hypot(l.gx - x, l.gz - z);
      const suit = l.fly && !!this.suits?.ready(l.e);
      if (!blocked && l.allowRide && d > LONG_TRIP) l.ride ??= chooseRide(rides, l, suit);
      if (l.allowPad && d > l.reach) {
        const direct = l.ride?.seconds ?? (suit ? 3 + d / 16 : d / world.reg.tamedMove[ents.kind[l.e]!]!.walkSpeed);
        const flying = l.ride ? l.ride.mode === "fly" : suit;
        l.pad = choosePads(rides, l, direct, flying, !!blocked);
        if (l.pad) {
          l.ride = null;
          l.pad.approach();
          l.route = Math.hypot(l.gx - x, l.gz - z) > LONG_TRIP ? new LedRoute() : null;
        }
      }
      if (!l.pad && l.checkLeg && rides.unsafe(l.c, x, z, l.gx, l.gz, false)) {
        l.ride = null;
        return "the safe pad route is no longer available";
      }
      if (l.ride) {
        const d = l.ride.door;
        if (!this.walkTo(l, d[0]!, d[2]!, REACH_LEAST)) {
          l.state = LED_GOING;
          return "";
        }
        l.tried.add(l.ride.pid);
        l.ride = null;
      }
    }
    if (!l.pad && blocked) return blocked;
    if (l.route) {
      if (!l.route.plan(this.ctx.world, l, l.fly && !!this.suits?.equipped(l.e))) return "he found no way there";
      l.flew = "";
    }
    l.suit = l.fly && this.suits ? this.suits.plan(l) : null;
    const why = this.part(l);
    if (why === "") l.state = LED_GOING;
    else l.suit = null;
    return why;
  }

  /** Resume the trip after a crossing unless told to halt. */
  private passed(l: Lead): void {
    const after = l.after;
    l.after = AFTER_NONE;
    if (after === AFTER_STAND) {
      this.stand(l);
      l.state = LED_IDLE;
      l.why = "";
      return;
    }
    this.follow(l);
  }

  private follow(l: Lead): void {
    const why = this.setOff(l);
    if (why !== "") this.tripEnd(l, false, why, false);
  }

  /** Starts the part of the trip `l` is on: out from under a roof, into the air, or on foot to its end. "" or why not. */
  private part(l: Lead): string {
    const t = l.suit;
    l.source?.stop(l);
    l.source = null;
    if (t && t.part === SUIT_OUT) return this.walkTo(l, t.ox, t.oz, REACH_LEAST);
    if (t && l.route && this.suits!.rest(l)) return "";
    if (t && this.suits!.takeOff(l)) {
      l.tryFlight = false;
      l.source = this.suits!.source;
      return "";
    }
    l.suit = null;
    const hop = l.route?.hop, { world } = this.ctx;
    if (!hop && !l.atHeight(world.ents.y[l.e]!) && Math.hypot(l.gx - world.ents.x[l.e]!, l.gz - world.ents.z[l.e]!) <= 32) {
      l.source = StairWalk.plan(world, l);
      if (l.source) return "";
    }
    if (hop) return this.walkTo(l, hop.x, hop.z, 3);
    const why = this.walkTo(l, l.gx, l.gz, l.reach, true);
    // No way on foot: over it in the suit, where one is ready.
    if (why !== "" && l.fault && l.tryFlight && !l.flew && this.suits) {
      l.tryFlight = false;
      l.suit = this.suits.plan(l, true);
      if (l.suit) {
        l.fault = null;
        this.faults.delete(l.c);
        return this.part(l);
      }
    }
    return why;
  }

  /**
   * The led body walks to within `reach` of (x, z). "" or why not. With `end` it is the trip's own end: a way there is
   * looked for first, and the fault says why there is none.
   */
  private walkTo(l: Lead, x: number, z: number, reach: number, end = false): string {
    const world = this.ctx.world, ents = world.ents, e = l.e;
    if (end) {
      const found = this.ways.plan(l.c, e, x, l.gy, z, reach);
      if (found !== WAY_FOUND) {
        this.faults.set(l.c, (l.fault = this.ways.fault));
        return found === WAY_BARRED ? `${NO_WAY}: ${BARRED}` : NO_WAY;
      }
    }
    const why = this.ctx.courses.give(e, course([{ x, z, radius: reach, kind: 0, priority: 0, pull: 0 }]), this, l.pace);
    if (why !== "") return why;
    l.source = this.walk;
    l.retries = 0;
    l.sideStep = l.charging = false;
    l.walkReach = reach;
    l.wx = x;
    l.wz = z;
    l.px = l.pz = NaN;
    l.best = Math.hypot(x - ents.x[e]!, z - ents.z[e]!);
    l.bestAt = world.tick;
    return "";
  }

  /** The trip's next part begins; one that cannot ends the trip. */
  private next(l: Lead): void {
    if (l.suit?.part === SUIT_OUT) l.suit.part++;
    const why = this.part(l);
    if (why !== "") this.tripEnd(l, false, why);
  }

  /** The flight is over (`flew` says why, where it was not at its landing), or cannot begin: the rest is walked from here. */
  private afoot(l: Lead, flew = ""): void {
    l.suit = null;
    l.flew = flew;
    this.next(l);
  }

  /** The mind's state for `e` as a body nothing provokes: the index may hold a dead creature's columns. */
  private calm(e: number): void {
    const mind = this.ctx.mind;
    mind.reset(e);
    mind.stance[e] = STANCE_PASSIVE;
  }

  /** The body stands where it is, looking as it does. */
  private stand(l: Lead): void {
    const ents = this.ctx.world.ents;
    l.source?.stop(l);
    l.source = null;
    l.suit = null;
    l.yaw = ents.yaw[l.e]!;
    l.pitch = ents.pitch[l.e]!;
  }

  private tripEnd(l: Lead, arrived: boolean, why: string, retry = true): void {
    if (l.pad) {
      this.restorePad(l, false);
      return this.follow(l);
    }
    if (!arrived && l.ride?.stage === "approach") return this.afootAgain(l, true);
    if (retry && !arrived && l.tryFlight && !l.door && !l.suit && !l.flew && this.suits) {
      l.tryFlight = false;
      l.suit = this.suits.plan(l, true);
      if (l.suit && !this.part(l)) return;
    }
    if (retry && !arrived && l.route?.retry(this.ctx.world, l)) return this.follow(l);
    if (retry && !arrived && l.allowPad && !l.ride && !l.suit && !l.door && !this.setOff(l, why || "he found no way there")) return;
    l.route = null;
    if (!arrived && l.flew !== "") why = `${why}, after ${l.flew}`;
    if (!arrived) this.faults.set(l.c, (l.fault ??= { code: "stalled", x: this.ctx.world.ents.x[l.e]!, z: this.ctx.world.ents.z[l.e]! }));
    this.stand(l);
    l.state = arrived ? LED_ARRIVED : LED_BLOCKED;
    l.why = why;
    this.onTrip.emit(l.c, arrived, why);
  }

  private end(l: Lead, why: string, tell: boolean): void {
    const ents = this.ctx.world.ents, c = l.c, e = l.e;
    const i = this.list.indexOf(l);
    if (i < 0) return;
    this.list.splice(i, 1);
    this.byClient.delete(c);
    this.byEnt.delete(e);
    l.pad?.restore();
    l.ride?.stop();
    c.led = null;
    this.doors?.ended(l);
    // The last keys pressed for it are let go: with no input of its own, as from a hidden tab, the body stands.
    c.heldX = c.heldZ = c.heldButtons = c.pressed = 0;
    if (ents.gen[e] === l.gen) {
      l.source?.stop(l);
      this.calm(e);
      ents.mflags[e] = ents.mflags[e]! & ~MF_LED;
    }
    l.source = null;
    if (tell) this.ctx.tell(c, `Sir. EE hands you the controls: ${why}.`);
    this.onEnd.emit(c, why);
  }
}
