// The led body: the server presses a player's keys on that player's own survivor (planning/workstreams/sir-ee.md).
// It has no powers: the keys go through the player step as an input does (server/players.ts), so stamina, weight, reach
// and rights hold. Walking is the creature mind's (server/behavior.ts), sent on its way through Courses. The player's
// own input still arrives while led: a movement key or Space pressed takes the body back on that tick. A long trip in a
// working flight suit is flown by the server's suit pilot (server/led-suit.ts), and walked from where it lands.

import { chainedEmote } from "../shared/anim/emote.ts";
import { TICK_DT, TICK_RATE } from "../shared/coords.ts";
import { PITCH_LIMIT, SESSION_ALIVE } from "../shared/net/protocol.ts";
import { BTN_JUMP, BTN_SPRINT, BTN_USE, JET_CAPACITY, JET_CUIRASS, MF_LADEN, MF_DOWN, MF_LED, MF_NO_JUMP, MF_OUT, MF_ROOTED, MODE_SWIM, STAMINA_UNITS, stanceEye, stepOut, type MoveParams } from "../shared/sim/character.ts";
import { blockingReach, stadium } from "../shared/sim/blockers.ts";
import { F_ALIVE, F_GROUNDED } from "../shared/sim/entities.ts";
import { LED_REST_PITCH } from "../shared/sim/led.ts";
import { SUIT_STEP_DEFAULT } from "../shared/sim/suit-params.ts";
import { capsuleFree, groundStands, groundUnder } from "../shared/world/collide.ts";
import { course } from "../shared/world/course.ts";
import { openSky, GOAL_NONE, GOAL_RUN, GOAL_WALK, STANCE_PASSIVE, type Behavior } from "./behavior.ts";
import { blocks } from "./blocking.ts";
import type { CourseOwner, Courses } from "./courses.ts";
import type { Flight } from "./flight.ts";
import type { Client, LedKeys } from "./game.ts";
import { DOOR_MOST, LedDoors, type DoorRights, type Passage } from "./led-doors.ts";
import { chooseRide, flyerDelay, LedRide, type RideContext } from "./led-rides.ts";
import { LedRoute, LedWays, LONG_FLIGHT, LONG_TRIP, WAY_BARRED, WAY_FOUND, WAY_UNSAFE, type LedThreat } from "./led-route.ts";
import { StairWalk, flightUnder, landings, type Stair } from "./led-stairs.ts";
import { Headway } from "./ee/headway.ts";
import { LedDive } from "./led-dive.ts";
import type { EeRoute } from "../shared/net/ee.ts";
import { isolated, occupied, LedOut, type Foot } from "./led-out.ts";
import { BURSTS_A_TRIP, LedBurst, type BurstTry } from "./led-burst.ts";
import { FLY_OVER, LedSuit, ROOF_OVER, SUIT_OUT, SUIT_REST, WHY_NO_NEARER, type SuitTrip } from "./led-suit.ts";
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
/** Standing this far over the height a place is given at is at it too: a plot lifts its house's floor up to 2 m over the ground. */
export const LED_OVER = 2.5;
/** A body that can walk this far from where it stands is not shut in. */
export const SHUT_FAR = 6;
/** A trip that gets no nearer by STALL_METRES in STALL_TICKS is blocked. */
export const STALL_TICKS = 20 * TICK_RATE;
const STALL_METRES = 1;
/** A stalled walk checks for doors at most once every four seconds. */
export const DOOR_LOOK_TICKS = 4 * TICK_RATE;
/** A walk that moves under this many metres in a second stands. */
const STAND_METRES = 0.3;
/**
 * The stall ladder: ticks since a walker first stood against something, at which it jumps onto or over what is ahead
 * if a jump clears it, jumps or flies or looks for a way, steps aside, looks for another way, and gives the trip up.
 * It is the same stop while it stands within STALL_ROUND metres of where it first stood, and has stood there in the
 * last STALL_LAPSE ticks.
 */
export const STALL_LEAP = 4, STALL_JUMP = TICK_RATE, STALL_ASIDE = 2 * TICK_RATE, STALL_PLAN = 3 * TICK_RATE, STALL_END = 6 * TICK_RATE;
const STALL_ROUND = 2, STALL_LAPSE = 2 * TICK_RATE;
/** Ticks stood on one leg, over stops that came no nearer its end, at which the trip is given up. */
export const STALL_LEG = 2 * STALL_END;
/** Walks one body begins in a tick: a trip, its door, a way found again. More is a leg that ends where it begins. */
const WALKS_A_TICK = 6;
/** The rungs from the last, and the one for a body stopped on a leg of a door's passage. */
const RUNGS = [STALL_END, STALL_PLAN, STALL_ASIDE, STALL_JUMP, STALL_LEAP], RUNG_DOOR = -1;
/** A walker that goes under this share of its walking pace in a tick stands. */
const STAND_SHARE = 0.3;
/** Stopped on a leg of a door's passage this long, the passage is told: its legs are a few steps each. */
const DOOR_STALL = TICK_RATE;
/** A point of the way is reached within this many metres, or once passed. */
const WAY_AT = 0.5;
/** A walker stops this far along its way before a shut door, for the passage to begin from. */
const DOOR_OFF = 1.2;
/** Metres from a ledge at which a walker bound up it jumps, and ticks before it jumps again. */
const JUMP_FROM = 1.3, JUMP_AGAIN = 20;
/** Ease off at a fifth of a bar. Keep walking until four fifths are back. */
const LOW_RESERVE = 0.2, RESTED = 0.8;
/**
 * A swimmer sprints where this many metres of straight water lie before his next turn or his mark. It costs stamina alone:
 * the suit's reserve is not spent in water. He keeps this share of it, to come ashore fit to run or fly.
 */
const STROKE_STRAIGHT = 6, STROKE_KEEPS = 0.5;
/** An open door delays the next leg until he can shut it. */
const AFTER_NONE = 0, AFTER_STAND = 1, AFTER_GO = 2;
/** Input after a pause can mean the player returned to a hidden tab. */
const SILENT_TICKS = 2 * TICK_RATE;
/** The pitch a led body's camera rests at, in the input's units. */
const REST_PITCH = Math.round((LED_REST_PITCH / (Math.PI / 2)) * PITCH_LIMIT);
const BARRED = "a door on the way is not yours to open";
/** The same for a door of his that he could not get through on this trip. */
const HELD = "a door on the way would not let him through";
/** Metres from a passage's standing point that count as on it. */
const DOOR_REACH = 0.5;
/** How near the foot of a flight a walk to it ends: the flight's own walk takes him the rest of the way, straight. */
const STAIR_FOOT = 0.6;
/** How a leg finds its way: to the trip's end (no way ends the trip), to a place on the way (no way known is walked straight), or straight. */
const WALK_END = 0, WALK_ON = 1, WALK_STRAIGHT = 2;
const NO_WAY = "he found no way there";
/** Why a trip is refused or ended where the ways there are, and every one goes through a threat's range. */
export const LED_UNSAFE = "he found no safe way there: a threat is on every way";
/** A place given at the ground's height under a floor this far over it is taken as on the floor. */
const HINT_SPAN = 3;
const TAU = Math.PI * 2;
/** Metres a step aside goes at the most. */
const ASIDE = 3.2;
/** The share of a jump's rise that what is jumped may stand, and the deepest fall beyond it. */
const HOP_SHARE = 0.85, HOP_DROP = 3;
/** Metres between the places a jump's way is tried at. */
const HOP_STEP = 0.3;

/** Why a trip failed: no way on foot, a door on the only way that is not his to open, stopped on the way, or a threat on every way. */
export type TripFaultCode = "unreachable" | "barred" | "stalled" | "unsafe";
export interface TripFault {
  code: TripFaultCode;
  /** Where: the place for "unreachable", the door for "barred", where he stood for "stalled", the threat for "unsafe". */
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
  dive?: LedDive;
  gx = 0;
  gy = 0;
  gz = 0;
  route: LedRoute | null = null;
  /** Why its last trip failed or was refused, null since a trip began. */
  fault: TripFault | null = null;
  /**
   * The way the walker follows to its leg's end: `wayN` points with the height stood at each, the first where it began,
   * and the next to reach. None (0) on a straight leg.
   */
  readonly wayX: number[] = [];
  readonly wayY: number[] = [];
  readonly wayZ: number[] = [];
  wayN = 0;
  wayNext = 0;
  /** Its course ends at the way's last point, not within reach of the leg's end: the two differ where the way climbs. */
  wayEnd = false;
  /** The shut door the leg stops before, or -1; and whether the leg ends short of its place, to be planned again there. */
  wayDoor = -1;
  wayShort = false;
  /** The leg is the straight line from somewhere the search does not know. */
  wayBlind = false;
  /** Doors that would not open on this trip, and cells the walker was stopped at. */
  readonly closed = new Set<number>();
  readonly avoid: number[] = [];
  /** Ticks since it first stood against something at one place, the tick it last stood there, the place, and the tick of its last jump. */
  stood = 0;
  stoodLast = 0;
  stoodX = 0;
  stoodZ = 0;
  /** The rung of the ladder its last step came to, taken before the next step: a STALL_ rung, RUNG_DOOR, or 0. */
  rung = 0;
  /** The flight of stairs down it walks to the head of, or is on: its way off an upper floor. */
  stair: Stair | null = null;
  floorsTried = 0;
  /** A flight he took in place of the suit failed him on this trip: the rest of it may fly. */
  stairsFailed = false;
  /** Ticks stood against things on this leg since a stop last came nearer its end than `stoodNear` metres. */
  stoodLeg = 0;
  stoodNear = Infinity;
  /** The directions he was pushed off in where he was held, on this trip (server/led-burst.ts). */
  detours = 0;
  readonly bursts: BurstTry[] = [];
  /** Nothing stops it now: the trip sets off, or goes on past a door, a pad, a ride or a leg of a long way. */
  unstopped(): void {
    this.stood = this.rung = this.stoodLeg = 0;
    this.stoodNear = Infinity;
  }
  /** Walks begun in the tick `walkTick`. */
  walks = 0;
  walkTick = -1;
  jumpedAt = -TICK_RATE;
  /** A jump over what stands ahead: the tick it is pressed and the way it faces. */
  hopAt = -TICK_RATE;
  hopYaw = 0;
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
  /** What `tryFlight` was when the trip was ordered. */
  mayFly = false;
  /** The leg walked: its own end, the metres from it that count as there, and how its way is found (a WALK_). */
  tx = 0;
  tz = 0;
  walkReach = LED_REACH;
  walkMode = WALK_STRAIGHT;
  /** Where the walker is bound now, which progress is measured to: the leg's end, or a point before a door on the way. */
  wx = 0;
  wz = 0;
  best = 0;
  bestAt = 0;
  retries = 0;
  sideStep = false;
  charging = false;
  recovering = false;
  /** Swimming, he has the wind to sprint: from RESTED down to STROKE_KEEPS. */
  wind = false;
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
    return Number.isNaN(this.gy) || (this.gy - y <= LED_HEIGHT && y - this.gy <= LED_OVER);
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
  /** Maximum descent a walker can survive with a reserve. */
  descent?(c: Client): number;
  assist?(c: Client, from: Foot, to: Foot): boolean;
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
  /** A body held at (x, z) was pushed off in the suit: whether it got out. */
  readonly onBurst = new Signal<[c: Client, out: boolean, x: number, z: number]>();
  readonly onRoom = new Signal<[c: Client, event: "indoors" | "assisted", fields: string]>();
  readonly headway = new WeakMap<Client, Headway>();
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

  /**
   * The threats a session's body knows of now, set by what leads it. Its ways on foot keep out of their ranges, it comes
   * down from no flight in one, and a trip into one is refused. Null: none.
   */
  get threats(): ((c: Client) => readonly LedThreat[]) | null {
    return this.ways.threats;
  }
  set threats(of: ((c: Client) => readonly LedThreat[]) | null) {
    this.ways.threats = of;
    if (this.suits) this.suits.threats = of;
  }

  constructor(ctx: LedContext) {
    this.ctx = ctx;
    const { world, mind, courses } = ctx, ents = world.ents;
    this.suits = ctx.flight ? new LedSuit(world, ctx.flight) : null;
    this.ways = new LedWays(world, ctx.doors ?? null, LED_HEIGHT, LED_OVER);
    this.doors = ctx.doors
      ? new LedDoors(world, ctx.doors, {
          walk: (l, x, z, via) => this.walkTo(l, x, z, DOOR_REACH, WALK_STRAIGHT, via),
          look: (l, x, y, z) => {
            this.stand(l);
            this.face(l.c, x, y, z);
          },
          use: (c, ref, kind, done) => this.use(c, ref, kind, done),
          done: (l, ref, through) => {
            // A door that would not let him through is a wall for the rest of the trip.
            if (!through) l.closed.add(ref);
            this.passed(l);
          },
          left: (l, why) => this.onDoorLeft.emit(l.c, why),
        })
      : null;
    const led = this;
    this.walk = {
      keys(l, tick, keys) {
        const e = l.e;
        mind.steer(e, tick, ents.act[e]!);
        keys.moveX = 0;
        keys.moveZ = mind.move[e]!;
        keys.yaw = mind.look[e]!;
        keys.pitch = mind.pitch[e]!;
        let buttons = mind.buttons[e]! | mind.pressed[e]!;
        const ledge = keys.moveZ !== 0 && led.along(l, keys);
        // In water it comes up for air, as a creature the mind walks does (server/creatures.ts).
        if (ents.mode[e] === MODE_SWIM) {
          const p = world.reg.tamedMove[ents.kind[e]!]!, eye = ents.y[e]! + (p.swimEyeHeight ?? stanceEye(p, ents.stance[e]!));
          const to = led.ahead(l), straight = Math.hypot(to.x - ents.x[e]!, to.z - ents.z[e]!);
          if (!led.strokes(l, straight)) buttons &= ~BTN_SPRINT;
          if (eye < world.hf.waterTop(ents.x[e]!, eye, ents.z[e]!)) buttons |= BTN_JUMP;
        } else if ((!l.fly || (ents.jetGear[e]! & JET_CUIRASS) !== 0) && !(ents.flags[e]! & F_GROUNDED)) {
          // In the suit's cuirass Sprint in the air is its boost and Jump its jet: off a bank or over a ledge he would fly on.
          buttons &= ~(BTN_JUMP | BTN_SPRINT);
        }
        const grounded = (ents.flags[e]! & F_GROUNDED) !== 0;
        if (!l.door && tick >= l.hopAt && tick - l.hopAt <= TICK_RATE / 2) {
          // A single tap clears what stands ahead. Jump is never held: that would start the jet.
          keys.moveZ = 127;
          keys.yaw = l.hopYaw;
          buttons = tick === l.hopAt && grounded ? BTN_JUMP : 0;
        } else if (ledge && grounded && tick - l.jumpedAt >= JUMP_AGAIN && (ents.mflags[e]! & (MF_NO_JUMP | MF_LADEN)) === 0) {
          buttons = (buttons & ~BTN_SPRINT) | BTN_JUMP;
          l.jumpedAt = tick;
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
        // A recharge is a wait, not a stall.
        if (l.charging) return;
        const pace = p.walkSpeed * (ents.speedQ[l.e]! / 1000) * TICK_DT;
        mind.moved(l.e, dx, dz, pace, stepOut.wallInto, stepOut.wallNx, stepOut.wallNz);
        led.stall(l, dx, dz, pace);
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
    this.ctx.mind.guided[e] = 1;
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

  suitReady(c: Client, takeOffHere = false): boolean {
    return c.ent >= 0 && (this.ctx.rides?.policy(c).suit ?? true) &&
      !!(takeOffHere ? this.suits?.lifts(c.ent) : this.suits?.ready(c.ent));
  }

  /** Sends the survivor to a place, using allowed transport. NaN accepts any height. */
  go(c: Client, x: number, y: number, z: number, o: TripOptions = {}): string {
    const l = this.byClient.get(c);
    if (!l) return "it is not led";
    this.halt(c);
    if (!o.urgent && this.headway.get(c)?.avoids(this.ctx.world.tick, x, z)) return NO_WAY;
    l.fault = null;
    l.walks = l.floorsTried = 0;
    l.stairsFailed = false;
    this.faults.delete(c);
    l.closed.clear();
    l.avoid.length = 0;
    l.bursts.length = l.detours = 0;
    l.unstopped();
    l.stair = null;
    l.gx = x;
    l.gy = y;
    l.gz = z;
    const threat = this.ways.threatAt(c, x, z, 0, o.urgent);
    if (threat) {
      this.faults.set(c, (l.fault = { code: "unsafe", x: threat.x, z: threat.z }));
      return LED_UNSAFE;
    }
    // A height given as the ground's, under a floor: he stands on the floor.
    const level = Number.isNaN(y) ? NaN : this.ways.level(c, l.e, x, y, z);
    if (level > y && level - y <= HINT_SPAN) l.gy = level;
    l.pace = o.run ? GOAL_RUN : GOAL_WALK;
    l.urgent = !!o.urgent;
    l.reach = Math.max(REACH_LEAST, o.reach ?? LED_REACH);
    const suit = this.ctx.rides?.policy(c).suit ?? true;
    const { ents } = this.ctx.world, distance = Math.hypot(x - ents.x[l.e]!, z - ents.z[l.e]!);
    l.tryFlight = l.mayFly = o.fly !== false && suit;
    l.fly = l.tryFlight && (!!o.fly || distance > LONG_TRIP);
    l.allowRide = o.fly !== false && !l.urgent;
    l.preferFlyer = o.preferFlyer ?? (l.allowRide && distance >= 800);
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
    const why = this.setOff(l);
    // Refused for want of a way: the fault says which.
    if (why !== "" && l.fault) this.faults.set(c, l.fault);
    return why;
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

  /**
   * Whether `c`'s body is shut in where it stands: no walk from there, through its own doors, comes to anywhere SHUT_FAR
   * metres off, and no suit it may use lifts it out. For whoever builds beside it, after each piece.
   */
  shut(c: Client): boolean {
    const e = c.ent;
    if (e < 0) return false;
    if ((this.ctx.rides?.policy(c).suit ?? true) && this.suits?.lifts(e)) return false;
    return this.ways.shut(c, e, SHUT_FAR);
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

  /** A lead that leads no body, kept for each session to ask what a trip would choose. */
  private readonly asked = new WeakMap<Client, Lead>();

  safeByPad(c: Client, x: number, z: number, within = Infinity): boolean {
    const { rides, world } = this.ctx;
    if (!rides || c.ent < 0 || !rides.free(c)) return false;
    // It is asked many times a second. A lead is a hundred fields and a dozen lists to make.
    let l = this.asked.get(c);
    if (!l || l.e !== c.ent || l.gen !== world.ents.gen[c.ent]) this.asked.set(c, (l = new Lead(c, c.ent, world.ents.gen[c.ent]!)));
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

  /** A bounded copy of just the leg being travelled. Never guess a walk beyond a partial search. */
  route(c: Client): EeRoute | undefined {
    const l = this.byClient.get(c);
    if (l?.dive && !l.source && this.ctx.world.tick <= l.dive.until) {
      const { x, y, z } = l.dive;
      return { mode: "diving", destination: {x, y, z}, path: [{x, y, z}], uncertain: false };
    }
    if (!l || l.state !== LED_GOING) return;
    const world = this.ctx.world, mode = this.transport(c), local = this.localRoute(c);
    const destination = { x: l.gx, y: Number.isFinite(l.gy) ? l.gy : world.hf.heightAt(l.gx, l.gz), z: l.gz };
    const path: EeRoute["path"] = [];
    if (local) {
      for (const { x, y, z } of local.path.slice(local.index, local.index + 24)) path.push({ x, y, z });
    } else if (mode === "flying" && l.suit) {
      const { x, y, z } = l.suit;
      path.push({ x, y, z });
    } else if (l.source === this.walk && !l.wayBlind) {
      for (let i = l.wayNext; i < l.wayN && path.length < 24; i++)
        path.push({ x: l.wayX[i]!, y: l.wayY[i]!, z: l.wayZ[i]! });
      if (!l.wayShort && !l.route?.hop && !l.sideStep && !l.door && !l.wayN) path.push(destination);
    }
    const end = path.at(-1);
    return { mode, path, destination, uncertain: !end || Math.hypot(end.x - l.gx, end.z - l.gz) > 1.5 ||
      Number.isFinite(l.gy) && Math.abs(end.y - l.gy) > 1.5 };
  }

  /** Horizontal metres to the destination, including the legs after this one. */
  progress(c: Client): number | null {
    const l = this.byClient.get(c);
    if (!l || l.state !== LED_GOING) return null;
    const { ents } = this.ctx.world;
    return Math.hypot(l.gx - ents.x[l.e]!, l.gz - ents.z[l.e]!);
  }

  localRoute(c: Client): LedOut | null {
    const source = this.byClient.get(c)?.source;
    return source instanceof LedOut ? source : null;
  }

  resting(c: Client): boolean {
    const l = this.byClient.get(c);
    return !!l && (l.charging || l.recovering);
  }

  /** What `c`'s led body is doing: a LED_ state, and why it is blocked. Null where it is not led. */
  state(c: Client): { readonly state: number; readonly why: string } | null {
    return this.byClient.get(c) ?? null;
  }

  swimTo(c: Client, x: number, y: number, z: number): boolean {
    const l = this.byClient.get(c), w = this.ctx.world;
    if (!l || l.source || l.ride || w.ents.mode[l.e] !== MODE_SWIM) return false;
    l.dive = new LedDive(w.tick, x, y, z);
    return true;
  }

  /** Standing, the led body turns its look to a point. A trip turns it as it walks. */
  face(c: Client, x: number, y: number, z: number): void {
    const l = this.byClient.get(c);
    if (!l) return;
    const { ents, reg } = this.ctx.world, e = l.e;
    delete l.dive;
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
      if (T % TICK_RATE === 0 && this.headway.has(c)) this.observe(l, this.headway.get(c)!);
      if (l.rung !== 0) {
        this.climb(l);
        if (c.led === null) continue;
      }
      // Off what the search did not know, its way is found at once: the straight line it began may lead up its stairs.
      // Still on it a plan would be that line again, and is not made.
      if (l.wayBlind && l.source === this.walk && !l.sideStep && !l.door && this.known(l)) {
        this.resume(l);
        if (c.led === null) continue;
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
        // Down the flight off an upper floor, the trip goes on from its foot.
        if (done && l.stair) this.follow(l);
        // Stairs taken in place of the suit, and they failed him: the suit, once.
        else if (done === false && l.fly && !l.stairsFailed && !l.flew) {
          l.stairsFailed = true;
          this.follow(l);
        } else if (done !== null) this.tripEnd(l, done, done ? "" : "he could not cross the stairs");
      } else if (l.source instanceof LedOut) {
        const trip = l.source, out = trip.advance(l, T);
        if (trip.door >= 0) {
          l.source = null;
          if (!this.doors?.enter(l, trip.door)) {
            l.closed.add(trip.door);
            this.follow(l);
          }
        } else if (out !== null) {
          l.source = null;
          if (trip.exact) {
            if (out && l.atHeight(ents.y[e]!) && Math.hypot(l.gx - ents.x[e]!, l.gz - ents.z[e]!) <= l.reach + .15)
              this.tripEnd(l, true, "");
            else {
              // No way along the floor: the suit, once, where the trip may fly (footFirst).
              if (out === false && l.fly) l.stairsFailed = true;
              this.follow(l);
            }
            continue;
          }
          const known = out && this.clear(l);
          if (trip.suit && trip.path.length) this.onBurst.emit(c, known, trip.start.x, trip.start.z);
          const h = this.headway.get(c);
          const assist = !out && h?.failed(T, trip.start, l.gx, l.gz, trip.sealed);
          if (assist && this.rescue(l)) this.follow(l);
          else if (out && (known || l.detours < 4)) this.follow(l);
          else this.stopped(l, true);
        }
      } else if (l.source instanceof LedBurst) {
        const out = l.source.advance(l, T);
        if (out !== null) this.pushed(l, out, l.source.made);
      } else if (l.suit?.part === SUIT_REST) {
        // It ran on while the reserve filled: the next hop is chosen from where it got to.
        if (this.suits!.rested(l)) this.follow(l);
      } else if (l.suit && l.suit.part !== SUIT_OUT) {
        const over = this.suits!.flies(l, T);
        if (over !== null && l.route?.hop && (over === "" || ents.mode[e] === MODE_SWIM)) this.follow(l);
        else if (over !== null) this.afoot(l, over);
      }
      // Set off on foot from where he could not take off, he flies once he is out in the open.
      else if (l.route && l.fly && !l.suit && !l.flew && l.source === this.walk && T % TICK_RATE === 0 && !l.door && !l.pad && !l.sideStep &&
          this.suits?.lifts(e)) {
        l.suit = this.suits.plan(l);
        if (l.suit) this.next(l);
      }
      if (c.led === null) continue;
      const keys = l.keys;
      if (l.source) {
        delete l.dive;
        l.source.keys(l, T, keys);
      }
      else {
        keys.moveX = keys.moveZ = keys.buttons = 0;
        keys.yaw = l.yaw;
        keys.pitch = l.pitch;
        if (l.dive && !l.dive.steer(this.ctx.world, l.e, keys)) delete l.dive;
        // A dive is one straight line to its mark.
        if (l.dive && keys.moveZ && this.strokes(l, l.dive.left(this.ctx.world, l.e))) keys.buttons |= BTN_SPRINT;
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
    // Aside of what stopped it, the leg is walked again from here.
    if (l.sideStep) return this.resume(l);
    if (l.door) return this.doors!.arrived(l);
    if (l.wayDoor >= 0) return this.atDoor(l);
    if (l.stair) {
      l.source?.stop(l);
      l.source = new StairWalk(this.ctx.world, l.stair, l.stair);
      l.unstopped();
      return;
    }
    // The way stopped short of the leg's end: the rest is found from here, and with none he does not walk on at a wall.
    if (l.wayShort) return this.resume(l, true);
    if (l.ride?.stage === "approach") return this.board(l);
    // Out from under the roof: into the air, or on foot where the suit is no longer ready.
    if (l.suit) return this.next(l);
    if (l.route?.hop) return this.follow(l);
    if (l.pad) return this.checkPad(l, true);
    const y = this.ctx.world.ents.y[e]!;
    if (l.atHeight(y)) return this.tripEnd(l, true, "");
    // Within reach on the flat, beside the floor the place is on: the rest of the way goes up or down to it.
    if (l.wayNext < l.wayN && !l.wayEnd) {
      const last = l.wayN - 1;
      if (this.ctx.courses.give(e, course([{ x: l.wayX[last]!, z: l.wayZ[last]!, radius: DOOR_REACH, kind: 0, priority: 0, pull: 0 }]), this, l.pace) === "") {
        l.wayEnd = true;
        l.wx = l.wayX[last]!;
        l.wz = l.wayZ[last]!;
        return;
      }
    }
    l.fault = { code: "unreachable", x: l.gx, z: l.gz };
    this.tripEnd(l, false, y < l.gy ? "the place is above where he could walk" : "the place is below where he could walk");
  }


  /** At the door its way goes through: the passage begins, or the way is found again where the door is shut no more. */
  private atDoor(l: Lead): void {
    const ref = l.wayDoor;
    l.wayDoor = -1;
    l.source?.stop(l);
    l.source = null;
    l.unstopped();
    if (this.doors?.enter(l, ref)) return;
    l.closed.add(ref);
    this.follow(l);
  }

  /** Walks the leg it was on again from where it stands, by a way found now. `known` refuses a leg no way is found for. */
  private resume(l: Lead, known = false): void {
    const why = this.walkTo(l, l.tx, l.tz, l.walkReach, l.walkMode, undefined, known);
    if (why !== "") this.blocked(l, why);
  }

  /** The walk cannot go on. Out from under a roof for a flight, the whole trip is walked instead; else the trip ends. */
  private blocked(l: Lead, why: string): void {
    if (l.suit) this.afoot(l);
    else this.tripEnd(l, false, why);
  }

  failed(e: number): void {
    const l = this.byEnt.get(e);
    if (!l) return;
    if (l.door) return this.doors!.stuck(l);
    if (l.sideStep) return this.resume(l);
    this.blocked(l, "he found no way there in the time a walk there takes");
  }

  /** Once a second on foot: a walk that gets no nearer for long is blocked. */
  watch(e: number): void {
    const l = this.byEnt.get(e);
    if (!l) return;
    const world = this.ctx.world, ents = world.ents, tick = world.tick, x = ents.x[e]!, z = ents.z[e]!;
    const d = this.left(l), stands = Math.hypot(x - l.px, z - l.pz) < STAND_METRES;
    l.px = x;
    l.pz = z;
    if (l.charging) {
      l.bestAt += TICK_RATE;
      return;
    }
    // A threat has come onto the way he walks: another is found from here, and with none the trip ends.
    if (l.source === this.walk && !l.sideStep && !l.wayBlind && this.ways.threatened(l.c, e, l.wayX, l.wayZ, l.wayNext, l.wayN, l.wx, l.wz)) return this.resume(l, true);
    if (d <= l.best - STALL_METRES) {
      l.retries = 0;
      l.best = d;
      l.bestAt = tick;
      return;
    }
    const still = tick - l.bestAt;
    if (l.door) {
      if (still >= DOOR_LOOK_TICKS) this.doors!.stuck(l);
      return;
    }
    if (l.route?.hop && !l.suit && stands && ents.mode[e] === MODE_SWIM && still >= DOOR_LOOK_TICKS) {
      if (l.route.retry(world, l)) return this.follow(l);
    }
    if (still >= (l.urgent ? 4 * TICK_RATE : STALL_TICKS) && !this.breakOut(l)) this.blocked(l, NO_WAY);
  }

  /** Whether the search knows where `l`'s body stands now, on its feet or afloat: a plan from there is no straight line. */
  private known(l: Lead): boolean {
    const { ents } = this.ctx.world, e = l.e;
    if ((ents.flags[e]! & F_GROUNDED) === 0 && ents.mode[e] !== MODE_SWIM) return false;
    return this.ways.knows(l.c, e, l.tx, l.walkMode === WALK_END ? l.gy : NaN, l.tz);
  }

  /** Landing on a fixture that has a floor height but no walk off it is not an escape. */
  private clear(l: Lead): boolean {
    return this.known(l) && !this.ways.shut(l.c, l.e, SHUT_FAR);
  }

  /** Metres left of the leg `l` walks: along its way, then to the leg's end. */
  private left(l: Lead): number {
    const { ents } = this.ctx.world;
    let x = ents.x[l.e]!, z = ents.z[l.e]!, d = 0;
    if (!l.sideStep) for (let i = l.wayNext; i < l.wayN; i++) {
      d += Math.hypot(l.wayX[i]! - x, l.wayZ[i]! - z);
      x = l.wayX[i]!;
      z = l.wayZ[i]!;
    }
    return d + Math.hypot(l.wx - x, l.wz - z);
  }

  /**
   * Turns the walker to the next point of its way. True where that point is up a ledge it is now near enough to jump.
   * Past the last point the mind's look stands: straight at the leg's end.
   */
  private along(l: Lead, keys: LedKeys): boolean {
    if (l.wayN === 0 || l.sideStep) return false;
    const { ents, reg } = this.ctx.world, e = l.e, x = ents.x[e]!, z = ents.z[e]!;
    while (l.wayNext < l.wayN) {
      const i = l.wayNext, px = l.wayX[i]!, pz = l.wayZ[i]!, dx = x - px, dz = z - pz;
      if (dx * dx + dz * dz > WAY_AT * WAY_AT && dx * (px - l.wayX[i - 1]!) + dz * (pz - l.wayZ[i - 1]!) < 0) break;
      l.wayNext++;
    }
    if (l.wayNext >= l.wayN) return false;
    const i = l.wayNext, dx = l.wayX[i]! - x, dz = l.wayZ[i]! - z, step = reg.tamedMove[ents.kind[e]!]!.stepUp;
    keys.yaw = Math.round((Math.atan2(dx, dz) / TAU) * 65536) & 0xffff;
    return l.wayY[i]! - ents.y[e]! > step && l.wayY[i]! - l.wayY[i - 1]! > step && dx * dx + dz * dz <= JUMP_FROM * JUMP_FROM;
  }

  /** Whether a swimmer with `straight` metres before him sprints this tick. */
  private strokes(l: Lead, straight: number): boolean {
    const { ents } = this.ctx.world;
    l.wind = ents.stamina[l.e]! > ents.staminaMax[l.e]! * STAMINA_UNITS * (l.wind ? STROKE_KEEPS : RESTED);
    return l.wind && straight >= STROKE_STRAIGHT;
  }

  /** The point the walker makes for now: the next of its way, or its leg's end. */
  private ahead(l: Lead): { x: number; z: number } {
    const i = l.wayNext;
    return !l.sideStep && i < l.wayN ? { x: l.wayX[i]!, z: l.wayZ[i]! } : { x: l.wx, z: l.wz };
  }

  /**
   * After a walker's step: counts the ticks it means to go and barely does, and at each rung of the stall ladder does
   * the next thing. A wait it chose (a door opening, a rest for the suit) is not counted: it presses no key then.
   */
  private stall(l: Lead, dx: number, dz: number, pace: number): void {
    const { ents } = this.ctx.world, e = l.e, x = ents.x[e]!, z = ents.z[e]!;
    if (l.keys.moveZ === 0 || dx * dx + dz * dz >= STAND_SHARE * STAND_SHARE * pace * pace || ents.mode[e] === MODE_SWIM) return;
    // Stopped somewhere else, or after walking freely a while, it is counted afresh. A jump, a step aside and back, and
    // being pushed about are the same stop.
    const tick = this.ctx.world.tick, was = l.stood === 0 || Math.hypot(x - l.stoodX, z - l.stoodZ) > STALL_ROUND || tick - l.stoodLast > STALL_LAPSE ? 0 : l.stood;
    if (was === 0) {
      l.stoodX = x;
      l.stoodZ = z;
    }
    l.stood = was === 0 ? 1 : was + tick - l.stoodLast;
    l.stoodLast = tick;
    if (l.door) {
      if (l.stood < DOOR_STALL) return;
      l.stood = 0;
      l.rung = RUNG_DOOR;
      return;
    }
    // Stops that each end short of the last rung still end the leg, unless they come nearer its end one after another.
    const far = Math.hypot(l.tx - x, l.tz - z);
    if (far < l.stoodNear - STALL_ROUND) {
      l.stoodNear = far;
      l.stoodLeg = 0;
    }
    l.stoodLeg += l.stood - was;
    if (l.stoodLeg >= STALL_LEG) {
      l.rung = STALL_END;
      return;
    }
    for (const rung of RUNGS) {
      if (was < rung && l.stood >= rung) {
        l.rung = rung;
        return;
      }
    }
  }

  /** Takes the rung the last step came to. It may end the trip and the lead, so it is not done inside the body's step. */
  private climb(l: Lead): void {
    const rung = l.rung;
    l.rung = 0;
    if (rung === RUNG_DOOR) {
      if (l.door) this.doors!.stuck(l);
    } else if (l.door || l.source !== this.walk) return;
    else if (rung === STALL_END) this.stopped(l);
    else if (rung === STALL_PLAN) this.around(l);
    else if (rung === STALL_ASIDE) this.unstick(l.c);
    else if (rung === STALL_JUMP) this.hop(l);
    // The search misses small ledges and the bodies of parked tames.
    else if (rung === STALL_LEAP && !this.aroundTame(l)) this.leap(l);
  }

  /** The terrain search cannot see a parked tame. Omit its footprint while finding a way past it. */
  private aroundTame(l: Lead): boolean {
    const { world, mind } = this.ctx, { ents, reg } = world, e = l.e;
    const x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!, p = reg.tamedMove[ents.kind[e]!]!;
    if (l.walkMode === WALK_STRAIGHT || l.sideStep) return false;
    const saved = l.avoid.length;
    for (const other of mind.owned) {
      const k = ents.kind[other]!, ox = ents.x[other]!, oy = ents.y[other]!, oz = ents.z[other]!;
      if (e === other || oy + reg.bodyHeight[k]! <= y || y + p.height <= oy + reg.bellyHeight[k]!) continue;
      if (Math.hypot(ox - x, oz - z) > blockingReach(reg, k) + p.radius + .5) continue;
      if (!blocks(world, other, ents.team[e]!)) continue;
      const segment = new Float64Array(4);
      stadium(reg, k, ox, oz, ents.yaw[other]! * TAU / 65536, segment);
      const ax = segment[0]!, az = segment[1]!, bx = segment[2]!, bz = segment[3]!;
      const dx = bx - ax, dz = bz - az, length2 = dx * dx + dz * dz;
      const r = reg.footRadius[k]! + p.radius + .5;
      // Close the metre cells along the torso, leaving the walker's own cell open for retreat.
      for (let u = Math.floor(Math.min(ax, bx) - r) + .5; u <= Math.max(ax, bx) + r; u++) {
        for (let v = Math.floor(Math.min(az, bz) - r) + .5; v <= Math.max(az, bz) + r; v++) {
          if (Math.floor(u) === Math.floor(x) && Math.floor(v) === Math.floor(z)) continue;
          const t = length2 ? Math.max(0, Math.min(1, ((u - ax) * dx + (v - az) * dz) / length2)) : 0;
          if (Math.hypot(u - ax - t * dx, v - az - t * dz) < r) l.avoid.push(u, v);
        }
      }
    }
    if (l.avoid.length === saved) return false;
    const found = this.walkTo(l, l.tx, l.tz, l.walkReach, l.walkMode, undefined, true) === "";
    l.avoid.length = saved;
    return found;
  }

  /**
   * Stopped a second: one jump over what stands ahead, where that clears it. Where it does not, over it in the suit,
   * where one is ready and the trip may fly; else by a way found now, which knows what was built since he set off.
   */
  private hop(l: Lead): void {
    if (this.leap(l)) return;
    if (l.tryFlight && !l.flew && !l.suit && this.suits?.ready(l.e)) {
      const suit = this.suits.plan(l, true);
      if (suit) {
        l.tryFlight = false;
        l.suit = suit;
        if (this.part(l) === "") return;
      }
    }
    this.resume(l, true);
  }

  /** Whether a jump is begun: he could stand beyond what stops him, and at the height a jump reaches the way there is free. */
  private leap(l: Lead): boolean {
    const world = this.ctx.world, { ents, reg } = world, e = l.e;
    if ((ents.flags[e]! & F_GROUNDED) === 0 || (ents.mflags[e]! & (MF_NO_JUMP | MF_LADEN)) !== 0) return false;
    const p = reg.tamedMove[ents.kind[e]!]!, x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!, to = this.ahead(l);
    const rise = (HOP_SHARE * p.jumpSpeed * p.jumpSpeed) / (2 * p.gravity), heading = Math.atan2(to.x - x, to.z - z);
    for (const turn of [0, 0.5, -0.5]) {
      const a = heading + turn, ux = Math.sin(a), uz = Math.cos(a);
      for (const d of [1.2, 1.7, 2.2]) {
        const floor = this.ways.stands(e, x + ux * d, z + uz * d);
        if (!(floor - y <= rise && y - floor <= HOP_DROP)) continue;
        let free = true;
        for (let t = HOP_STEP; free && t <= d; t += HOP_STEP) free = capsuleFree(world, x + ux * t, y + rise, z + uz * t, p.radius, p.height);
        if (!free) continue;
        l.hopAt = world.tick + 1;
        l.hopYaw = Math.round((a / TAU) * 65536) & 0xffff;
        return true;
      }
    }
    return false;
  }

  /**
   * Stopped three seconds: the cell ahead is kept out of the search, and the leg is found again. With no other way he
   * presses on by the one through that cell; with no way at all the walk is over.
   */
  private around(l: Lead): void {
    const { ents, reg } = this.ctx.world, e = l.e, x = ents.x[e]!, z = ents.z[e]!, to = this.ahead(l);
    const d = Math.hypot(to.x - x, to.z - z), ahead = reg.tamedMove[ents.kind[e]!]!.radius + 0.6;
    if (d <= 0.1) return;
    l.avoid.push(x + ((to.x - x) / d) * ahead, z + ((to.z - z) / d) * ahead);
    if (this.walkTo(l, l.tx, l.tz, l.walkReach, l.walkMode, undefined, true) === "") return;
    l.avoid.length -= 2;
    this.resume(l, true);
  }

  private observe(l: Lead, h: Headway): void {
    const { world } = this.ctx, { ents, tick } = world, e = l.e, c = l.c;
    const x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!;
    const walk = l.source === this.walk && !l.door && !l.ride && !l.pad && !l.sideStep;
    h.sample(tick, { x, y, z }, walk && !l.wayBlind && l.wayN > 0);
    const radius = world.reg.tamedMove[ents.kind[e]!]!.radius;
    const high = y - world.hf.heightAt(x, z);
    const indoors = !!(ents.flags[e]! & F_GROUNDED) && high > ROOF_OVER && !openSky(world, radius, x, y, z);
    if (indoors && !h.indoors) {
      this.onRoom.emit(c, "indoors", `how=${h.travel} x=${x.toFixed(1)} z=${z.toFixed(1)} height=${high.toFixed(1)}`);
    }
    h.indoors = indoors;
    h.travel = l.source instanceof LedOut ? "exit" : l.suit?.part === SUIT_REST ? "rest" : this.transport(c);
    if (walk && !l.urgent && !l.charging && (ents.flags[e]! & F_GROUNDED) && h.force(tick)) this.findExit(l, this.known(l));
  }

  /** Autopilot only, after repeated exhausted room searches. A failed search on the street never qualifies. */
  private rescue(l: Lead): boolean {
    const { world, assist } = this.ctx, { ents } = world, e = l.e, c = l.c;
    if (!assist || !this.suits || l.urgent || l.ride || l.pad || l.door || c.closed || ents.seat[e] ||
        !(ents.flags[e]! & F_GROUNDED) || (ents.mflags[e]! & (MF_ROOTED | MF_DOWN | MF_LADEN | MF_NO_JUMP))) return false;
    const x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!, p = world.reg.tamedMove[ents.kind[e]!]!;
    if (openSky(world, p.radius, x, y, z) || !isolated(world, e, x, z)) return false;
    const to = this.suits.openGround(p, x, z, l.gx, l.gz, 60);
    if (!to || !isolated(world, e, to.x, to.z) || !assist(c, { x, y, z }, to)) return false;
    this.onRoom.emit(c, "assisted", `cause=sealed x=${x.toFixed(1)} z=${z.toFixed(1)} to_x=${to.x.toFixed(1)} to_z=${to.z.toFixed(1)}`);
    this.headway.get(c)?.gain(world.tick);
    return true;
  }

  private findExit(l: Lead, ground: boolean): boolean {
    if (l.door || l.detours >= 4 || this.ctx.world.ents.mode[l.e] === MODE_SWIM) return false;
    const suit = !!this.suits?.equipped(l.e) && (this.ctx.rides?.policy(l.c).suit ?? true);
    l.detours++;
    l.source?.stop(l);
    l.suit = null;
    l.sideStep = l.charging = l.wayBlind = false;
    l.wayN = 0;
    l.source = new LedOut(this.ctx.world, this.ways, l, suit, ground, this.ctx.descent?.(l.c) ?? 3);
    l.unstopped();
    return true;
  }

  private breakOut(l: Lead): boolean {
    // Under a tower the straight flight could not clear, the long way round is still to come (tripEnd).
    if (l.flew === WHY_NO_NEARER && !l.route) return false;
    const { world } = this.ctx;
    if (occupied(world, l.e, world.ents.x[l.e]!, world.ents.z[l.e]!, 1.5)) return false;
    if (!l.detours && this.findExit(l, true)) return true;
    if (l.door || l.bursts.length >= BURSTS_A_TRIP || !(this.ctx.rides?.policy(l.c).suit ?? true) || !this.suits?.equipped(l.e)) return false;
    l.source?.stop(l);
    l.suit = null;
    l.sideStep = false;
    l.source = new LedBurst(this.ctx.world, l);
    l.unstopped();
    return true;
  }

  /**
   * `made` pushes are over. Out, the trip is planned afresh from here, and may fly where no flight of it has failed; held
   * still, the walk is given up.
   */
  private pushed(l: Lead, out: boolean, made: number): void {
    const from = l.bursts[l.bursts.length - made];
    l.source = null;
    out = out && this.clear(l);
    if (from) this.onBurst.emit(l.c, out, from.x, from.z);
    if (!out) return this.stopped(l, true);
    if (l.flew === "") l.tryFlight = l.mayFly;
    l.avoid.length = 0;
    this.follow(l);
  }

  /** Stopped six seconds, and no push has got him off: the trip ends where it stands, and the fault says where. */
  private stopped(l: Lead, tried = false): void {
    if (!tried && this.breakOut(l)) return;
    const { ents } = this.ctx.world, x = ents.x[l.e]!, z = ents.z[l.e]!;
    l.fault = { code: "stalled", x, z };
    this.blocked(l, `he was stopped at ${Math.round(x)}, ${Math.round(z)}`);
  }

  /**
   * A short step aside of what stops the walker, to the side with more room, at the height it stands. From there the
   * leg is walked again. Neither the step nor its end resets the deadline.
   */
  unstick(c: Client): boolean {
    const l = this.byClient.get(c);
    if (!l || l.door || l.source !== this.walk || l.charging || l.retries >= 2) return false;
    const { world, courses } = this.ctx, { ents } = world, e = l.e;
    if (ents.mode[e] === MODE_SWIM) return false;
    const x = ents.x[e]!, z = ents.z[e]!, to = this.ahead(l);
    const a = Math.atan2(to.z - z, to.x - x), sign = l.retries++ ? -1 : 1;
    let best = 0, bx = 0, bz = 0;
    for (const turn of [1.65, -1.65, 2.25, -2.25, 3.14]) {
      const dx = Math.cos(a + turn * sign), dz = Math.sin(a + turn * sign);
      const d = this.ways.clear(e, dx, dz, ASIDE, 0.4);
      if (d < 2 || d <= best) continue;
      best = d;
      bx = x + d * dx;
      bz = z + d * dz;
      if (d >= ASIDE - 0.4) break;
    }
    if (best === 0) return false;
    const via = { x: bx, z: bz, radius: REACH_LEAST, kind: 0, priority: 0, pull: 0 };
    const goal = { x: l.wx, z: l.wz, radius: l.walkReach, kind: 0, priority: 0, pull: 0 };
    if (courses.give(e, course([via, goal]), this, l.pace)) return false;
    l.sideStep = true;
    return true;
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
        if (!this.walkTo(l, d[0]!, d[2]!, REACH_LEAST, WALK_ON)) {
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
    l.unstopped();
    if (after === AFTER_STAND) {
      this.stand(l);
      l.state = LED_IDLE;
      l.why = "";
      return;
    }
    this.follow(l);
  }

  /** The trip goes on from where the body stands, by a way found now: after a door, a pad, a ride or a leg of a long way. */
  private follow(l: Lead): void {
    l.unstopped();
    l.stair = null;
    const why = this.setOff(l);
    if (why !== "") this.tripEnd(l, false, why, false);
  }

  /**
   * Whether `l`'s body goes on foot before the suit: up a flight to a floor over it under cover; or, up on a floor under
   * cover itself, along that floor to a place on it, down off the flight it stands on, or down the stairs. Indoors the
   * suit's way out is a walk to any open drop, and a stairwell is one: from the landing of his keep, four metres from a
   * box on that floor, he went for the suit, walked into the stairwell and down to the corner at the flight's foot, and
   * there every way out began with the suit, which rose a metre under the floor above and fell back (seed 7, 28 minutes).
   * The suit stays for open roofs and decks, and for when the way on foot fails him (`stairsFailed`).
   */
  private footFirst(l: Lead): boolean {
    const { world } = this.ctx, { ents } = world, e = l.e, feet = ents.y[e]!, x = ents.x[e]!, z = ents.z[e]!;
    if (l.route?.hop || !(ents.flags[e]! & F_GROUNDED)) return false;
    const radius = world.reg.tamedMove[ents.kind[e]!]!.radius;
    if (Number.isFinite(l.gy) && l.gy >= feet + 1)
      return !openSky(world, radius, l.gx, l.gy, l.gz) && !!this.ways.stairFor(l.c, e, { x: l.gx, y: l.gy, z: l.gz });
    if (feet - world.hf.heightAt(x, z) < 1 || openSky(world, radius, x, feet, z)) return false;
    if (flightUnder(world, e) >= 0) return true;
    if (Number.isFinite(l.gy) && l.atHeight(feet) && Math.hypot(l.gx - x, l.gz - z) < 27) return l.floorsTried < 2;
    return !!this.ways.stairFor(l.c, e);
  }

  /** Starts the part of the trip `l` is on: out from under a roof, into the air, or on foot to its end. "" or why not. */
  private part(l: Lead): string {
    let t = l.suit;
    l.source?.stop(l);
    l.source = null;
    // Indoors on foot, not the suit (footFirst): up by the stairs, not out of the building and in at a window or through its
    // roof. Miami, 2026-12-18: an hour of work in his keep and towers, half of it upstairs, and not a step on a flight.
    if (t && !l.stairsFailed && this.footFirst(l)) t = l.suit = null;
    if (t && t.part === SUIT_OUT) return this.walkTo(l, t.ox, t.oz, REACH_LEAST, WALK_ON);
    if (t && l.route && this.suits!.rest(l)) {
      l.source = this.suits!.runOn;
      return "";
    }
    if (t && this.suits!.takeOff(l)) {
      l.tryFlight = false;
      l.source = this.suits!.source;
      return "";
    }
    l.suit = null;
    const hop = l.route?.hop, { world } = this.ctx, feet = world.ents.y[l.e]!;
    const onFloor = (world.ents.flags[l.e]! & F_GROUNDED) !== 0;
    const above = l.gy > feet + 1 && !hop ? { x: l.gx, y: l.gy, z: l.gz } : undefined;
    // Standing on a flight he is at no floor's height, whatever his height says (led-stairs off).
    const flight = onFloor && flightUnder(world, l.e) >= 0;
    l.stair = onFloor && (Number.isNaN(l.gy) || !l.atHeight(feet) || flight) ? this.ways.stairFor(l.c, l.e, above) : null;
    if (l.stair) {
      // On an upper floor, which the walking grid does not know, along the way found there to the flight. From the floor
      // it knows, by a way of his own: through the doors on it, after each of which he looks for the flight again. Straight
      // along the way found, he walked past the door of his tower and round to the wall at the foot of its stairs.
      const ways = this.ways, via: number[] = [];
      for (let i = 1; i < ways.count; i++) via.push(ways.x[i]!, ways.z[i]!);
      via.push(l.stair.entry.x, l.stair.entry.z);
      const why = !l.stair.upper ? this.walkTo(l, l.stair.entry.x, l.stair.entry.z, STAIR_FOOT, WALK_ON)
        : this.walkTo(l, l.stair.entry.x, l.stair.entry.z, DOOR_REACH, WALK_STRAIGHT, via);
      if (why === "") return "";
      l.stair = null;
    }
    // A nearby landing deck is too close for a normal flight. For a named, exposed upper
    // surface, use a short suit hop after checking both the launch and the actual landing.
    if (above && onFloor && l.tryFlight && !l.flew && this.suits?.ready(l.e) &&
        l.gy > feet + 2.5 && openSky(world, world.reg.tamedMove[world.ents.kind[l.e]!]!.radius, l.gx, l.gy, l.gz)) {
      const up = this.suits.plan(l, true);
      if (up && up.part !== SUIT_OUT && Math.abs(up.y - l.gy) < .4) {
        l.suit = up;
        if (this.suits.takeOff(l)) {
          l.tryFlight = false;
          l.source = this.suits.source;
          return "";
        }
        l.suit = null;
      }
    }
    // Route to an explicit upper floor in three dimensions. An open roof or a drop is not
    // arrival. Start near the building, after any longer trip, and keep ordinary door checks.
    const dx = world.ents.x[l.e]! - l.gx, dz = world.ents.z[l.e]! - l.gz;
    const near = Math.hypot(dx, dz);
    if (!hop && !l.urgent && l.floorsTried < 2 && near < 27 && Number.isFinite(l.gy) &&
        l.gy - world.hf.heightAt(l.gx, l.gz) > 2.5 && (!l.atHeight(feet) || near > l.reach) &&
        (world.ents.flags[l.e]! & F_GROUNDED)) {
      l.floorsTried++;
      l.tx = l.gx;
      l.tz = l.gz;
      const suit = !!this.suits?.equipped(l.e) && (this.ctx.rides?.policy(l.c).suit ?? true);
      l.source = new LedOut(world, this.ways, l, suit, false, this.ctx.descent?.(l.c) ?? 3, true);
      return "";
    }
    // On a roof with no stairs down he does not walk it: off it in the suit, where one is ready and the trip may fly.
    if (!hop && l.tryFlight && !l.flew && (world.ents.flags[l.e]! & F_GROUNDED) !== 0 && this.suits?.ready(l.e) && this.ways.roofed(l.c, l.e, ROOF_OVER)) {
      const down = this.suits.plan(l, true, true);
      l.suit = down;
      if (down?.part === SUIT_OUT) return this.walkTo(l, down.ox, down.oz, REACH_LEAST, WALK_ON);
      if (down && this.suits.takeOff(l)) {
        l.source = this.suits.source;
        return "";
      }
      l.suit = null;
    }
    if (!hop && !l.atHeight(world.ents.y[l.e]!) && Math.hypot(l.gx - world.ents.x[l.e]!, l.gz - world.ents.z[l.e]!) <= 32) {
      l.source = StairWalk.plan(world, l);
      if (l.source) return "";
    }
    if (hop) return this.walkTo(l, hop.x, hop.z, 3, WALK_ON);
    const why = this.walkTo(l, l.gx, l.gz, l.reach, WALK_END);
    // No way on foot: over it in the suit, where one is ready.
    if (why !== "" && l.fault && l.tryFlight && !l.flew && this.suits) {
      l.tryFlight = false;
      l.suit = this.suits.plan(l, true);
      if (l.suit) {
        l.fault = null;
        return this.part(l);
      }
    }
    return why;
  }

  /**
   * The led body walks to within `reach` of (x, z). "" or why not. The way is searched for first, but on a WALK_STRAIGHT
   * leg, which goes by the `via` points given. A WALK_END leg with no way is refused, and the fault says why; a WALK_ON
   * leg with none known is walked straight, unless `known` asks for a way. A leg whose way goes through a shut door
   * ends before the door.
   */
  private walkTo(l: Lead, x: number, z: number, reach: number, mode = WALK_ON, via?: readonly number[], known = false): string {
    const world = this.ctx.world, ents = world.ents, e = l.e, ways = this.ways;
    let tx = x, tz = z, radius = reach, n = 0, door = -1, short = false, blind = false;
    // A leg whose end sets it walking again in the same tick could go on for ever. An order from outside counts afresh.
    if (l.walkTick !== world.tick) l.walks = 0;
    l.walkTick = world.tick;
    if (++l.walks > WALKS_A_TICK) return NO_WAY;
    if (mode !== WALK_STRAIGHT) {
      const found = ways.plan(l.c, e, x, mode === WALK_END ? l.gy : NaN, z, reach, l.closed, l.avoid, l.urgent);
      // With a threat on every way he does not walk the straight line, whatever the leg.
      if (found === WAY_UNSAFE) {
        l.fault = ways.fault;
        return LED_UNSAFE;
      }
      // Some refusals happen before the walker ever starts, so its stall ladder gets no ticks.
      if (found !== WAY_FOUND && found !== WAY_BARRED && !l.urgent && !l.door && !l.detours &&
          (ents.flags[e]! & F_GROUNDED) && this.headway.get(l.c)?.force(world.tick)) {
        this.legOf(l, x, z, reach, mode);
        if (this.findExit(l, true)) return "";
      }
      if (found !== WAY_FOUND && (mode === WALK_END || known)) {
        // A leg on the way that fails leaves the fault to say where he stood.
        if (mode === WALK_END) l.fault = ways.fault;
        if (found !== WAY_BARRED) return NO_WAY;
        return `${NO_WAY}: ${l.closed.has(ways.fault.door!) ? HELD : BARRED}`;
      }
      if (found === WAY_FOUND && ways.doors.length > 0 && (l.doorUses.get(ways.doors[0]!) ?? 0) >= DOOR_MOST) {
        // Back and forth through one door gets nowhere.
        l.closed.add(ways.doors[0]!);
        return this.walkTo(l, x, z, reach, mode, via, known);
      }
      if (found === WAY_FOUND && ways.blind && ents.mode[e] !== MODE_SWIM && !l.door) {
        this.legOf(l, x, z, reach, mode);
        return this.findExit(l, false) ? "" : NO_WAY;
      }
      if (found === WAY_FOUND) {
        n = ways.count;
        blind = ways.blind;
        short = ways.partial;
        let cut = Infinity;
        if (ways.doors.length > 0) {
          door = ways.doors[0]!;
          cut = Math.max(0, ways.doorAt[0]! - DOOR_OFF);
        }
        // The points up to the door, then the place DOOR_OFF short of it.
        let along = 0;
        l.wayX[0] = ways.x[0]!;
        l.wayY[0] = ways.y[0]!;
        l.wayZ[0] = ways.z[0]!;
        for (let i = 1; i < n; i++) {
          const ax = ways.x[i - 1]!, az = ways.z[i - 1]!, length = Math.hypot(ways.x[i]! - ax, ways.z[i]! - az);
          if (along + length >= cut) {
            const t = length > 0 ? (cut - along) / length : 0;
            l.wayX[i] = ax + (ways.x[i]! - ax) * t;
            l.wayY[i] = ways.y[i - 1]!;
            l.wayZ[i] = az + (ways.z[i]! - az) * t;
            n = i + 1;
            break;
          }
          along += length;
          l.wayX[i] = ways.x[i]!;
          l.wayY[i] = ways.y[i]!;
          l.wayZ[i] = ways.z[i]!;
        }
        if (door >= 0 || short) {
          tx = l.wayX[n - 1]!;
          tz = l.wayZ[n - 1]!;
          radius = DOOR_REACH;
        }
      }
    } else if (via) {
      l.wayX[0] = ents.x[e]!;
      l.wayY[0] = l.wayY[1] = ents.y[e]!;
      l.wayZ[0] = ents.z[e]!;
      n = 1;
      for (let i = 0; i + 1 < via.length; i += 2, n++) {
        l.wayX[n] = via[i]!;
        l.wayY[n] = ents.y[e]!;
        l.wayZ[n] = via[i + 1]!;
      }
    }
    // Already at the door: the passage begins from here.
    if (door >= 0 && Math.hypot(tx - ents.x[e]!, tz - ents.z[e]!) <= DOOR_REACH && this.doors) {
      l.source?.stop(l);
      l.source = null;
      this.legOf(l, x, z, reach, mode);
      if (this.doors.enter(l, door)) return "";
      l.closed.add(door);
      return this.walkTo(l, x, z, reach, mode, via, known);
    }
    const why = this.ctx.courses.give(e, course([{ x: tx, z: tz, radius, kind: 0, priority: 0, pull: 0 }]), this, l.pace);
    if (why !== "") return why;
    l.source = this.walk;
    l.retries = 0;
    l.sideStep = l.charging = false;
    l.fault = null;
    this.legOf(l, x, z, reach, mode);
    l.wayN = n;
    l.wayNext = 1;
    l.wayEnd = false;
    l.wayDoor = door;
    l.wayShort = short && door < 0;
    l.wayBlind = blind;
    l.wx = tx;
    l.wz = tz;
    l.px = l.pz = NaN;
    l.best = this.left(l);
    l.bestAt = world.tick;
    return "";
  }

  /** Notes the leg `l` walks, to be walked again from wherever it is stopped. */
  private legOf(l: Lead, x: number, z: number, reach: number, mode: number): void {
    l.tx = x;
    l.tz = z;
    l.walkReach = reach;
    l.walkMode = mode;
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
    // Under a tower too tall for the suit's reserve, on a ledge with no way down on foot, the same straight flight would
    // fail again. A short trip takes the long trips' way round it.
    if (retry && !arrived && !l.route && l.flew === WHY_NO_NEARER) {
      const left = Math.hypot(l.gx - this.ctx.world.ents.x[l.e]!, l.gz - this.ctx.world.ents.z[l.e]!);
      if (left > FLY_OVER) l.route = new LedRoute(left);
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
