// The led body: the server presses a player's keys on that player's own survivor (planning/workstreams/sir-ee.md).
// It has no powers: the keys go through the player step as an input does (server/players.ts), so stamina, weight, reach
// and rights hold. Walking is the creature mind's (server/behavior.ts), sent on its way through Courses. The player's
// own input still arrives while led: a movement key or Space pressed takes the body back on that tick. A long trip in a
// working flight suit is flown by the server's suit pilot (server/led-suit.ts), and walked from where it lands.

import { chainedEmote } from "../shared/anim/emote.ts";
import { TICK_DT, TICK_RATE } from "../shared/coords.ts";
import { SESSION_ALIVE } from "../shared/net/protocol.ts";
import { BTN_JUMP, BTN_SPRINT, MF_DOWN, MF_LED, MF_OUT, MF_ROOTED, MODE_SWIM, stanceEye, stepOut, type MoveParams } from "../shared/sim/character.ts";
import { F_ALIVE } from "../shared/sim/entities.ts";
import { course } from "../shared/world/course.ts";
import { GOAL_NONE, GOAL_RUN, GOAL_WALK, STANCE_PASSIVE, type Behavior } from "./behavior.ts";
import type { CourseOwner, Courses } from "./courses.ts";
import type { Flight } from "./flight.ts";
import type { Client, LedKeys } from "./game.ts";
import { LedSuit, SUIT_OUT, type SuitTrip } from "./led-suit.ts";
import { Signal } from "./signal.ts";
import type { ServerWorld } from "./world.ts";

export const LED_IDLE = 0, LED_GOING = 1, LED_ARRIVED = 2, LED_BLOCKED = 3;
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
const TAU = Math.PI * 2;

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
  /** On foot: the trip's pace (a GOAL_), and the metres from its end that count as there. */
  pace = GOAL_WALK;
  reach = LED_REACH;
  /** A trip in the suit, until it has landed: its flight, and the open sky it walks out to first. */
  suit: SuitTrip | null = null;
  /** Why the trip's flight ended short of its landing, or "": a trip blocked on foot after it says so. */
  flew = "";
  /** On foot, the nearest it has been on the flat to where it walks, and the tick it last got STALL_METRES nearer. */
  best = 0;
  bestAt = 0;
  /** Standing, the look it holds. */
  yaw = 0;
  pitch = 0;
  /** Buttons held until tick `until`. */
  held = 0;
  until = 0;
  /** A tick of the player's input with no movement key and no Space has come: the next press takes the body back. */
  armed = false;

  constructor(c: Client, e: number, gen: number) {
    this.c = c;
    this.e = e;
    this.gen = gen;
  }
}

export interface LedContext {
  readonly world: ServerWorld;
  readonly mind: Behavior;
  readonly courses: Courses;
  /** The server's flyers (server/flight.ts). Without them every trip is walked. */
  readonly flight?: Flight;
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
  /** Metres from the place that count as there. */
  reach?: number;
  /** In the flight suit, where it is ready and the way is over FLY_OVER metres (server/led-suit.ts). */
  fly?: boolean;
}

export class Led implements CourseOwner {
  /** A lead ended, and why in words. */
  readonly onEnd = new Signal<[c: Client, why: string]>();
  /** A trip ended: arrived, or blocked and why. The lead goes on, standing. */
  readonly onTrip = new Signal<[c: Client, arrived: boolean, why: string]>();
  private readonly ctx: LedContext;
  private readonly list: Lead[] = [];
  private readonly byClient = new Map<Client, Lead>();
  private readonly byEnt = new Map<number, Lead>();
  /** The walker: the creature mind steers the body to its goal, as it does one of Cast's people. */
  private readonly walk: KeySource;
  /** Trips in the suit, where the server has flyers. */
  private readonly suits: LedSuit | null;

  constructor(ctx: LedContext) {
    this.ctx = ctx;
    const { world, mind, courses } = ctx, ents = world.ents;
    this.suits = ctx.flight ? new LedSuit(world, ctx.flight) : null;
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
        }
        keys.buttons = buttons;
      },
      stepped(l, dx, dz, p) {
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
    if ((flags & MF_ROOTED) !== 0) return "you carry too much to move, or are held fast";
    return "";
  }

  /** Takes `c`'s body: from the next tick its keys are pressed here. "" or why not, in words. */
  take(c: Client): string {
    if (c.led) return "";
    const why = this.refuse(c);
    if (why !== "") return why;
    const ents = this.ctx.world.ents, e = c.ent;
    const l = new Lead(c, e, ents.gen[e]!);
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

  /**
   * Sends `c`'s led body to a place: on foot, round what is in the way, or with `fly` in the suit where that is ready and
   * the way is long. `y` is NaN where any height will do. "" or why not.
   */
  go(c: Client, x: number, y: number, z: number, o: TripOptions = {}): string {
    const l = this.byClient.get(c);
    if (!l) return "it is not led";
    this.halt(c);
    l.gx = x;
    l.gy = y;
    l.gz = z;
    l.pace = o.run ? GOAL_RUN : GOAL_WALK;
    l.reach = Math.max(REACH_LEAST, o.reach ?? LED_REACH);
    l.suit = o.fly && this.suits ? this.suits.plan(l) : null;
    l.flew = "";
    const why = this.part(l);
    if (why === "") l.state = LED_GOING;
    else l.suit = null;
    return why;
  }

  /** Whether `c`'s trip is one in the suit that has not landed yet. */
  flying(c: Client): boolean {
    return !!this.byClient.get(c)?.suit;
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
  press(c: Client, buttons: number, ticks: number): void {
    const l = this.byClient.get(c);
    if (!l) return;
    l.held = buttons;
    l.until = this.ctx.world.tick + ticks;
  }

  /** Ends the led body's trip where it is, and lets go of any button. It stays led, idle. */
  halt(c: Client): void {
    const l = this.byClient.get(c);
    if (!l) return;
    l.held = 0;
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
      if (c.closed || c.drive >= 0 || c.state !== SESSION_ALIVE || (ents.flags[e]! & F_ALIVE) === 0 || (ents.mflags[e]! & (MF_DOWN | MF_OUT | MF_ROOTED)) !== 0 || ents.seat[e] !== 0 || chainedEmote(ents.emote[e]!) || this.ctx.eyeAway(c)) {
        this.end(l, this.refuse(c), !c.closed);
        continue;
      }
      // The player's own input for this tick. One that comes after its tick is not read.
      const inputs = c.inputs;
      if (inputs.has(T)) {
        const k = T & inputs.mask;
        const quiet = inputs.moveX[k] === 0 && inputs.moveZ[k] === 0 && (inputs.buttons[k]! & BTN_JUMP) === 0;
        if (quiet) l.armed = true;
        else if (l.armed) {
          this.end(l, LED_TOOK, false);
          continue;
        }
      }
      // A flight that is down, or over, goes on foot from here; a trip that ends there may end the lead.
      const over = l.suit && l.suit.part !== SUIT_OUT ? this.suits!.flies(l, T) : null;
      if (over !== null) {
        this.afoot(l, over);
        if (c.led === null) continue;
      }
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
  }

  arrived(e: number): void {
    const l = this.byEnt.get(e);
    if (!l) return;
    // Out from under the roof: into the air, or on foot where the suit is no longer ready.
    if (l.suit) return this.next(l);
    const y = this.ctx.world.ents.y[e]!;
    if (l.gy === l.gy && Math.abs(y - l.gy) > LED_HEIGHT) this.tripEnd(l, false, y < l.gy ? "the place is above where he could walk" : "the place is below where he could walk");
    else this.tripEnd(l, true, "");
  }

  failed(e: number): void {
    const l = this.byEnt.get(e);
    if (!l) return;
    // No way out from under the roof: the whole trip on foot.
    if (l.suit) this.afoot(l);
    else this.tripEnd(l, false, "he found no way there in the time a walk there takes");
  }

  /** Once a second on foot: a walk that gets no nearer for long is blocked. */
  watch(e: number): void {
    const l = this.byEnt.get(e);
    if (!l) return;
    const world = this.ctx.world, ents = world.ents, t = l.suit;
    const d = t ? Math.hypot(t.ox - ents.x[e]!, t.oz - ents.z[e]!) : Math.hypot(l.gx - ents.x[e]!, l.gz - ents.z[e]!);
    if (d <= l.best - STALL_METRES) {
      l.best = d;
      l.bestAt = world.tick;
    } else if (world.tick - l.bestAt < STALL_TICKS) return;
    else if (t) this.afoot(l);
    else this.tripEnd(l, false, "he found no way there");
  }

  /** Starts the part of the trip `l` is on: out from under a roof, into the air, or on foot to its end. "" or why not. */
  private part(l: Lead): string {
    const t = l.suit;
    l.source?.stop(l);
    l.source = null;
    if (t && t.part === SUIT_OUT) return this.walkTo(l, t.ox, t.oz, REACH_LEAST);
    if (t && this.suits!.takeOff(l)) {
      l.source = this.suits!.source;
      return "";
    }
    l.suit = null;
    return this.walkTo(l, l.gx, l.gz, l.reach);
  }

  /** The led body walks to within `reach` of (x, z). "" or why not. */
  private walkTo(l: Lead, x: number, z: number, reach: number): string {
    const world = this.ctx.world, ents = world.ents, e = l.e;
    const why = this.ctx.courses.give(e, course([{ x, z, radius: reach, kind: 0, priority: 0, pull: 0 }]), this, l.pace);
    if (why !== "") return why;
    l.source = this.walk;
    l.best = Math.hypot(x - ents.x[e]!, z - ents.z[e]!);
    l.bestAt = world.tick;
    return "";
  }

  /** The trip's next part begins; one that cannot ends the trip. */
  private next(l: Lead): void {
    if (l.suit) l.suit.part++;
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

  private tripEnd(l: Lead, arrived: boolean, why: string): void {
    if (!arrived && l.flew !== "") why = `${why}, after ${l.flew}`;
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
    c.led = null;
    // The last keys pressed for it are let go: with no input of its own, as from a hidden tab, the body stands.
    c.heldX = c.heldZ = c.heldButtons = 0;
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
