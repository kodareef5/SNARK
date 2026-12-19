// A led trip in the flight suit (planning/workstreams/sir-ee.md). The server's suit pilot (server/flight.ts) flies a
// led survivor to one landing by the trip's end, as it flies one of Cast's people, and the trip walks the rest
// (server/led.ts). The pilot chooses the keys after a tick's bodies have stepped; the player step presses them on the
// next tick, on the body the pilot saw. The suit's reserve, its pieces and its weight rules hold as for a hand on the keys.

import { TICK_RATE } from "../shared/coords.ts";
import { GATE_LAND, GATE_NEAR } from "../shared/flight/course.ts";
import { BTN_SPRINT, JET_CAPACITY, JET_CUIRASS, MF_LADEN, MF_NO_JUMP, MF_NO_SPRINT, MF_ROOTED, MODE_WALK, STAMINA_UNITS, type MoveParams } from "../shared/sim/character.ts";
import { F_GROUNDED } from "../shared/sim/entities.ts";
import { SUIT_STEP_DEFAULT } from "../shared/sim/suit-params.ts";
import { capsuleFree, groundUnder } from "../shared/world/collide.ts";
import { GROUND_FREE, groundAt } from "../shared/world/path.ts";
import { HIT_NONE, HIT_STRUCTURE, castWorld, rayHit } from "../shared/world/ray.ts";
import { Found } from "../shared/world/structures.ts";
import { openSky } from "./behavior.ts";
import type { Flight } from "./flight.ts";
import type { KeySource, Lead } from "./led.ts";
import { flownLeg, type LedThreat } from "./led-route.ts";
import type { Client } from "./game.ts";
import { reachBarredTo } from "./place.ts";
import type { ServerWorld } from "./world.ts";

/** Metres of way past which a trip is flown. */
export const FLY_OVER = 40;
/** A flown trip that gets no nearer its landing by STALL_METRES in STALL_TICKS, rests apart, changes hands, then walks. */
export const SUIT_STALL_TICKS = 20 * TICK_RATE;
/** Standing on a ledge it has that long to get nearer: about one reserve's climb, after which it is back where it began. */
const LEDGE_STALL_TICKS = 8 * TICK_RATE;
const STALL_METRES = 1;
/** Metres round its landing a flight comes down within, as Cast's does (server/cast/host.ts suitFly). */
const LAND_ROUND = 2.5;
/** Open ground is looked for in rings this far out at the most, this far apart, in this many directions. */
const OUT_MOST = 60, RING = 2, SPOKES = 16;
/** Open sky about a place: nothing built or growing over a head there and on eight sides this far round it, this far up. */
const OPEN_ROUND = 3, OPEN_OVER = 0.1, OPEN_UP = 40;
/**
 * Hemmed in under open sky, the suit goes straight up before it heads off: by CLIMB_STEP metres to the first height with
 * the ring OPEN_ROUND round it clear, CLIMB_OVER over that, CLIMB_MOST at the most. And how near that height it has been.
 */
const CLIMB_STEP = 0.5, CLIMB_OVER = 1, CLIMB_MOST = 20, CLIMB_NEAR = 1;
/** Metres a body is lifted off the ground it is tried on, and of water it may land in. */
const LIFT = 0.05, WADE = 0.5;
/** What is built at a place is a floor to land on where it is level, within FLOOR_LEVEL, this far each way. */
const FLOOR_ROUND = 1, FLOOR_LEVEL = 0.3;
/** A floor this far over the ground is a roof: a walk has no way off it, so no flight ends on one. */
export const ROOF_OVER = 2.5;
const ROOF_NEAR = 35;
const roofs = new Found(64);
/** Ticks a flight may hang over a landing it has made before its keys are let go. */
const HANG = TICK_RATE;
/** Ticks coming down to walk on may take. */
const DOWN_TICKS = 10 * TICK_RATE;
/** What holds the jet or its boost: a load at the heavy mark or over it, or a hurt that stops a sprint. */
const HEAVY = MF_NO_SPRINT | MF_NO_JUMP | MF_ROOTED | MF_LADEN;

/** The parts of a trip in the suit: on foot out from under a roof, in the air to the landing, coming down to walk on. */
export const SUIT_OUT = 1, SUIT_AIR = 2, SUIT_DOWN = 3, SUIT_REST = 4;
/** On the run while the reserve fills: it looks this far ahead, for a floor no further above or below it than that. */
const RUN_LOOK = [1, 2.2], RUN_STEP = 0.5;
/** The ways it tries, off the straight one, and the most it turns in a tick (of 65536 to the turn). */
const RUN_WAYS = [0, 0.5, -0.5, 1, -1], RUN_TURN = 1100;
/** The share of its stamina below which it does not sprint: spent, it could not boost either. */
const RUN_STAMINA = 0.35;
/** Metres a second he is counted to cover on foot, when he weighs a walk against a wait for the suit's reserve. */
const WALK_INSTEAD = 5;
/** Why a flight ended short of its landing, in words that follow "after": a trip blocked on foot from there says so. */
const WHY_LET_GO = "the suit's pilot let it go", WHY_CUIRASS = "the suit's cuirass stopped working", WHY_WATER = "the suit came down in water";
const WHY_HELD = "the suit could no longer boost";
export const WHY_NO_NEARER = "the suit got no nearer in the air";

/** One trip's flight. */
export class SuitTrip {
  part = SUIT_AIR;
  /** Where it comes down: the trip's end where that is under open sky, or open ground beside an end under a roof. */
  x = 0;
  y = 0;
  z = 0;
  /** Open ground it walks out to first, from under a roof. */
  ox = 0;
  oz = 0;
  /** The height its feet climb to straight up first, hemmed in under open sky (climb). NaN: it heads off at once. */
  top = NaN;
  /** The nearest it has been to the landing on the flat, and the tick it last got STALL_METRES nearer. */
  best = 0;
  bestAt = 0;
  /** The hand pilot has it, after a first stall. */
  hand = false;
  /** The reserve at the last tick. */
  spent = 0;
  /** Ticks hung over a landing made, and the tick by which coming down to walk on ends. */
  hung = 0;
  until = 0;
}

export class LedSuit {
  /** The threats a session's body knows of now, or null (server/led.ts): no flight comes down in their ranges. */
  threats: ((c: Client) => readonly LedThreat[]) | null = null;
  /** The ranges for the flight being planned. */
  private ranges: readonly LedThreat[] = [];
  private readonly world: ServerWorld;
  private readonly flight: Flight;
  /** The suit pilot's keys for a led body, a tick after it chose them. */
  readonly source: KeySource;
  /** Runs on toward the next hop while the reserve fills, over ground it could take off from. */
  readonly runOn: KeySource;

  constructor(world: ServerWorld, flight: Flight) {
    this.world = world;
    this.flight = flight;
    const ents = world.ents;
    this.source = {
      keys(l, tick, keys) {
        const e = l.e, f = flight.get(e);
        // Chosen after the last tick's step, from the body as that step left it. Before the pilot's first turn, no key.
        if (f && f.lastTick === tick - 1) {
          keys.moveX = f.moveX;
          keys.moveZ = f.moveZ;
          keys.yaw = f.yaw;
          keys.pitch = f.pitch;
          keys.buttons = f.buttons | f.pressed;
        } else {
          keys.moveX = keys.moveZ = keys.buttons = 0;
          keys.yaw = ents.yaw[e]!;
          keys.pitch = ents.pitch[e]!;
        }
      },
      stepped(l) {
        const f = flight.get(l.e);
        if (f && f.lastTick === world.tick - 1) flight.stepped(f, l.c.body);
      },
      stop(l) {
        flight.stop(l.e);
      },
    };
    this.runOn = {
      keys: (l, tick, keys) => {
        const e = l.e, x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!, hop = l.route?.hop;
        const grounded = (ents.flags[e]! & F_GROUNDED) !== 0, p = world.reg.tamedMove[ents.kind[e]!]!;
        const toward = Math.atan2((hop?.x ?? l.gx) - x, (hop?.z ?? l.gz) - z);
        if (tick % 3 === 0 && grounded) {
          const way = RUN_WAYS.find((off) => this.runs(p, x, y, z, toward + off));
          l.yaw = Math.round((toward + (way ?? 0)) / (2 * Math.PI) * 65536) & 65535;
        }
        const was = ents.yaw[e]!, turn = ((l.yaw - was + 98304) & 65535) - 32768;
        keys.yaw = (was + Math.max(-RUN_TURN, Math.min(RUN_TURN, turn))) & 65535;
        keys.pitch = Math.round(ents.pitch[e]! * 0.85);
        keys.moveX = keys.moveZ = keys.buttons = 0;
        // Sprint in the air is the boost.
        if (!grounded || !this.runs(p, x, y, z, keys.yaw / 65536 * 2 * Math.PI)) return;
        keys.moveZ = 127;
        if (ents.stamina[e]! > ents.staminaMax[e]! * STAMINA_UNITS * RUN_STAMINA) keys.buttons = BTN_SPRINT;
      },
      stop() {},
    };
  }

  /** Whether a body at (x, y, z) can run the next metres along bearing `a`, and take off from there. */
  private runs(p: MoveParams, x: number, y: number, z: number, a: number): boolean {
    let floor = y;
    for (const d of RUN_LOOK) {
      const px = x + Math.sin(a) * d, pz = z + Math.cos(a) * d, next = this.under(px, pz, floor + 1, floor - 1);
      if (Math.abs(next - floor) > RUN_STEP || !openSky(this.world, p.radius, px, next, pz) || !capsuleFree(this.world, px, next + LIFT, pz, p.radius, p.height)) return false;
      floor = next;
    }
    return this.launch(p, x + Math.sin(a) * RUN_LOOK[1]!, floor, z + Math.cos(a) * RUN_LOOK[1]!);
  }

  equipped(e: number): boolean {
    const ents = this.world.ents;
    return (ents.jetGear[e]! & JET_CUIRASS) !== 0 && (ents.mflags[e]! & HEAVY) === 0 && ents.mode[e] === MODE_WALK && ents.seat[e] === 0;
  }

  ready(e: number): boolean {
    return this.equipped(e) && this.world.ents.jetSpent[e]! < JET_CAPACITY;
  }

  /** Give the pilot a full reserve for the next crossing. Partial armour doubles recharge time. */
  rest(l: Lead): boolean {
    const { ents, reg, tick } = this.world, e = l.e, t = l.suit!;
    if (t.part === SUIT_REST || !(ents.flags[e]! & F_GROUNDED) || !ents.jetSpent[e] || !this.equipped(e)) return false;
    const sp = reg.tamedMove[ents.kind[e]!]!.suit ?? SUIT_STEP_DEFAULT;
    const ticks = Math.ceil(ents.jetSpent[e]! / sp.rechargePart) + TICK_RATE;
    // Where a walk there is shorter than the wait, he walks: over ground. Across water it is no walk, and choosing it
    // sent a survivor 471 m from home off to a teleporter two kilometres the other way, for twelve minutes.
    const x = ents.x[e]!, z = ents.z[e]!, d = Math.hypot(l.gx - x, l.gz - z);
    if (!openSky(this.world, reg.tamedMove[ents.kind[e]!]!.radius, x, ents.y[e]!, z)) return false;
    if (d < (ticks / TICK_RATE) * WALK_INSTEAD && !this.wet(x, z, l.gx, l.gz, d)) return false;
    t.part = SUIT_REST;
    l.yaw = ents.yaw[e]!;
    l.pitch = ents.pitch[e]!;
    t.until = tick + ticks;
    return true;
  }

  /** Whether the straight way from (ax, az) to (bx, bz), `d` metres, lies through water too deep to wade. */
  private wet(ax: number, az: number, bx: number, bz: number, d: number): boolean {
    const { hf } = this.world;
    for (let m = 4; m < d; m += 4) {
      const x = ax + (bx - ax) * m / d, z = az + (bz - az) * m / d;
      if (hf.waterAt(x, z) > hf.heightAt(x, z) + WADE) return true;
    }
    return false;
  }

  /** Whether the suit of body `e` is ready and there is open sky to take off into where it stands, or to climb out by. */
  lifts(e: number): boolean {
    const { ents, reg } = this.world, p = reg.tamedMove[ents.kind[e]!]!, x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!;
    return this.ready(e) && (ents.flags[e]! & F_GROUNDED) !== 0 && (this.launch(p, x, y, z) || !Number.isNaN(this.climb(p, x, y, z)));
  }

  rested(l: Lead): boolean {
    return this.world.tick >= l.suit!.until || !this.equipped(l.e) || this.world.ents.jetSpent[l.e] === 0;
  }

  /**
   * The flight for `l`'s trip, where the suit is ready, the way is long and there is somewhere to come down; else null.
   * A `blocked` way is flown from 5 m, and one `down` off a roof however short.
   */
  plan(l: Lead, blocked = false, down = false): SuitTrip | null {
    const { ents } = this.world, x = ents.x[l.e]!, z = ents.z[l.e]!;
    this.ranges = this.threats?.(l.c) ?? [];
    let t = this.flown(l, blocked, down);
    // A hop is flown low: over a range only a flight of FLY_OVER or more goes.
    if (t && this.ranges.length > 0 && Math.hypot(t.x - x, t.z - z) <= FLY_OVER) {
      const n = Math.max(1, Math.ceil(Math.hypot(t.x - x, t.z - z)));
      for (let k = 0; t && k <= n; k++) if (this.ranged(x + ((t.x - x) * k) / n, z + ((t.z - z) * k) / n, 0)) t = null;
    }
    this.ranges = [];
    return t;
  }

  /** Whether (x, z) is in a range of the flight being planned, `pad` metres added to each. */
  private ranged(x: number, z: number, pad: number): boolean {
    for (const t of this.ranges) if (Math.hypot(x - t.x, z - t.z) < t.radius + pad) return true;
    return false;
  }

  private flown(l: Lead, blocked: boolean, down: boolean): SuitTrip | null {
    const world = this.world, ents = world.ents, e = l.e, x = ents.x[e]!, z = ents.z[e]!;
    const hop = l.route?.hop, gx = hop?.x ?? l.gx, gz = hop?.z ?? l.gz;
    if (!(l.route ? this.equipped(e) : this.ready(e))) return null;
    const p = world.reg.tamedMove[ents.kind[e]!]!, distance = Math.hypot(gx - x, gz - z);
    if (l.urgent && !blocked && distance > 2 * LAND_ROUND && distance <= FLY_OVER) {
      const eye = ents.y[e]! + p.height / 2;
      if (this.launch(p, x, ents.y[e]!, z) && !reachBarredTo(world, e, x, eye, z, gx, eye, gz)) {
        blocked = castWorld(world, x, eye, z, (gx - x) / distance, 0, (gz - z) / distance, distance, true) !== HIT_NONE;
      }
    }
    const least = down ? -1 : blocked ? 2 * LAND_ROUND : FLY_OVER;
    if (distance <= least) return null;
    const t = new SuitTrip();
    // A landing beside the place may be no nearer it than the body is: then there is nothing to fly.
    if (!(hop && this.roof(l, p, gx, gz, t)) && !this.landing(p, x, z, gx, hop ? NaN : l.gy, gz, t, !!hop)) return null;
    if (Math.hypot(t.x - x, t.z - z) <= least) return null;
    // Hemmed in under open sky it climbs out (climb). Under a roof it cannot take off: it walks out to open sky first.
    if ((ents.flags[e]! & F_GROUNDED) !== 0 && !this.launch(p, x, ents.y[e]!, z) && Number.isNaN(t.top = this.climb(p, x, ents.y[e]!, z))) {
      const out = this.roofExit(p, x, ents.y[e]!, z, gx, gz) ?? this.openGround(p, x, z, gx, gz);
      if (!out) return null;
      t.part = SUIT_OUT;
      t.ox = out.x;
      t.oz = out.z;
    }
    return t;
  }

  /** Gives `l`'s body to the suit pilot, for its trip's landing. False where the flight's row will not fly it. */
  takeOff(l: Lead): boolean {
    const t = l.suit!, ents = this.world.ents, e = l.e;
    const f = this.ready(e) ? this.flight.fly(e, "suit", true) : null;
    if (!f) return false;
    f.target = -1;
    f.loop = false;
    f.policy = "";
    f.course.loose = false;
    f.course.clear();
    // Straight up first, over what stands about it: a way point's height is the body's middle. Only from where it was planned.
    if (!Number.isNaN(t.top)) f.course.add(GATE_NEAR, ents.x[e]!, t.top + this.world.reg.tamedMove[ents.kind[e]!]!.height / 2, ents.z[e]!, 0, 1, 2, 2, CLIMB_NEAR);
    t.top = NaN;
    f.course.add(GATE_LAND, t.x, t.y, t.z, 0, 1, 2, 2, LAND_ROUND);
    t.part = SUIT_AIR;
    t.hand = false;
    t.best = Math.hypot(t.x - ents.x[e]!, t.z - ents.z[e]!);
    t.bestAt = this.world.tick;
    t.spent = ents.jetSpent[e]!;
    t.hung = 0;
    return true;
  }

  /**
   * A flight's turn before its keys for `tick`. Null: it flies on. Else the trip goes on foot from here: "" down at its
   * landing, or in words why the flight ended short of it.
   */
  flies(l: Lead, tick: number): string | null {
    const t = l.suit!, ents = this.world.ents, e = l.e, f = this.flight.get(e);
    if (!f) return WHY_LET_GO;
    if ((ents.jetGear[e]! & JET_CUIRASS) === 0) return WHY_CUIRASS;
    if (ents.mode[e] !== MODE_WALK) return WHY_WATER;
    if ((ents.mflags[e]! & HEAVY) !== 0) return WHY_HELD;
    const grounded = (ents.flags[e]! & F_GROUNDED) !== 0, down = t.part === SUIT_DOWN ? WHY_NO_NEARER : "";
    // The pilot has a tolerance around its target. A missed landing under a roof is a failed flight,
    // even when the destination is directly below it. Hand the floor to the walker immediately.
    if (grounded && (f.pilot.done || t.part === SUIT_DOWN || ents.jetSpent[e]! < t.spent) &&
        !openSky(this.world, this.world.reg.tamedMove[ents.kind[e]!]!.radius, ents.x[e]!, ents.y[e]!, ents.z[e]!)) return WHY_NO_NEARER;
    // The landing may be beside the goal. Once down within reach the walker can finish immediately.
    if (grounded && !l.route?.hop && l.atHeight(ents.y[e]!) && Math.hypot(l.gx - ents.x[e]!, l.gz - ents.z[e]!) <= l.reach) return "";
    // A landing made is made 0.3 m up at the most: it is down, or its keys are let go a second on.
    if (f.pilot.done) return !grounded && ++t.hung <= HANG ? null : down;
    t.hung = 0;
    if (t.part === SUIT_DOWN) return !grounded && tick < t.until ? null : down;
    // On the ground with its reserve filling, it rests, and a rest's time is not a stall's.
    const spent = ents.jetSpent[e]!;
    if (grounded && spent < t.spent) t.bestAt++;
    t.spent = spent;
    const d = Math.hypot(t.x - ents.x[e]!, t.z - ents.z[e]!);
    if (d <= t.best - STALL_METRES) {
      t.best = d;
      t.bestAt = tick;
    } else if (grounded && tick - t.bestAt >= LEDGE_STALL_TICKS && d > FLY_OVER &&
        ents.y[e]! > this.world.hf.heightAt(ents.x[e]!, ents.z[e]!) + ROOF_OVER) {
      // Back on the ledge it climbed from, with a tower over it: the other pilot would climb the same wall.
      return WHY_NO_NEARER;
    } else if (tick - t.bestAt >= SUIT_STALL_TICKS) {
      if (!t.hand) {
        // The hand pilot takes it, and has as long.
        t.hand = true;
        f.policy = "off";
        t.best = d;
        t.bestAt = tick;
      } else if (grounded) return WHY_NO_NEARER;
      else {
        // A failed crossing needs a real landing too. Never aim through the roof at the street below.
        const p = this.world.reg.tamedMove[ents.kind[e]!]!, x = ents.x[e]!, z = ents.z[e]!;
        const at = this.openGround(p, x, z, t.x, t.z);
        if (!at) return WHY_NO_NEARER;
        t.part = SUIT_DOWN;
        t.until = tick + DOWN_TICKS;
        f.course.loose = false;
        f.course.clear().add(GATE_LAND, at.x, at.y, at.z, 0, 1, 2, 2, LAND_ROUND);
      }
    }
    return null;
  }

  // A landing needs room to miss. On a rooftop the suit can lift straight past a parapet.
  private launch(p: MoveParams, x: number, y: number, z: number): boolean {
    const { hf } = this.world;
    if (y > hf.heightAt(x, z) + 2 && hf.waterAt(x, z) <= y + WADE) return openSky(this.world, p.radius, x, y, z);
    return this.open(p, x, y, z);
  }

  /**
   * Where a body standing dry at (x, y, z) under open sky, with something about it too near to take off from (open), goes
   * straight up to before it heads off: its feet's height once the ring OPEN_ROUND round it is clear from there up, and
   * CLIMB_OVER more. NaN where the sky over it is not open, or the ring is not clear within CLIMB_MOST. As a player would:
   * in a pocket of fallen beams 2.5 m high in Miami he walked for open ground, found no way out and tried again for half
   * an hour, with clear sky over his head (2026-12-18).
   */
  private climb(p: MoveParams, x: number, y: number, z: number): number {
    const world = this.world;
    if (world.hf.waterAt(x, z) > y + WADE || !openSky(world, p.radius, x, y, z)) return NaN;
    for (let h = CLIMB_STEP; h <= CLIMB_MOST; h += CLIMB_STEP) {
      let clear = true;
      for (let k = 0; k < 8 && clear; k++) {
        const a = (k * Math.PI) / 4;
        clear = capsuleFree(world, x + Math.sin(a) * OPEN_ROUND, y + h, z + Math.cos(a) * OPEN_ROUND, p.radius, OPEN_UP);
      }
      if (clear) return y + h + CLIMB_OVER;
    }
    return NaN;
  }

  // Step away from a rooftop obstruction before looking for an exit on the street below.
  private roofExit(p: MoveParams, x: number, y: number, z: number, gx: number, gz: number) {
    if (y < this.world.hf.heightAt(x, z) + 2) return;
    const away = Math.atan2(x - gx, z - gz);
    for (let k = 0; k < 8; k++) {
      const a = away + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * Math.PI / 4;
      const dx = Math.sin(a), dz = Math.cos(a);
      for (let j = 1; j <= 6; j++) {
        const px = x + dx * j / 2, pz = z + dz * j / 2;
        if (!capsuleFree(this.world, px, y + LIFT, pz, p.radius, p.height) ||
            Math.abs(this.under(px, pz, y + FLOOR_LEVEL, y - 1) - y) > FLOOR_LEVEL) break;
        if (j === 6 && this.launch(p, px, y, pz)) return { x: px, z: pz };
      }
    }
  }

  /**
   * Whether a body of moves `p` standing at (x, y, z) is dry, with open sky about it: where a suit takes off and comes
   * down. A street or a yard, not a light well, as the agent's flyer has it (agent/controller.ts).
   */
  open(p: MoveParams, x: number, y: number, z: number): boolean {
    const world = this.world;
    if (world.hf.waterAt(x, z) > y + WADE || !openSky(world, p.radius, x, y, z)) return false;
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      if (!capsuleFree(world, x + Math.sin(a) * OPEN_ROUND, y + p.height + OPEN_OVER, z + Math.cos(a) * OPEN_ROUND, p.radius, OPEN_UP)) return false;
    }
    return true;
  }

  /** The nearest open ground to (x, z), in rings outward, each from the side toward (tx, tz). Null: none within OUT_MOST. */
  openGround(p: MoveParams, x: number, z: number, tx: number, tz: number, radius = OUT_MOST): { x: number; y: number; z: number } | null {
    const hf = this.world.hf, toward = Math.atan2(tx - x, tz - z);
    for (let r = RING; r <= radius; r += RING) {
      for (let k = 0; k < SPOKES; k++) {
        const a = toward + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * ((Math.PI * 2) / SPOKES);
        const px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r, py = groundUnder(hf, px, pz, p.radius);
        if (!this.ranged(px, pz, LAND_ROUND) && groundAt(this.world, p, px, pz) === GROUND_FREE && this.open(p, px, py, pz)) return { x: px, y: py, z: pz };
      }
    }
    return null;
  }

  /** Prefer a broad, open roof near a recharge stop. Leave the destination itself alone. */
  private roof(l: Lead, p: MoveParams, gx: number, gz: number, t: SuitTrip): boolean {
    const { ents, reg, structs, hf } = this.world, e = l.e;
    const sx = ents.x[e]!, sy = ents.y[e]!, sz = ents.z[e]!, raw = (p.suit ?? SUIT_STEP_DEFAULT).raw;
    const high = sy + raw.hoverSeconds * raw.climbSpeed * 0.4, range = flownLeg(raw);
    const n = structs.query(gx - ROOF_NEAR, gz - ROOF_NEAR, gx + ROOF_NEAR, gz + ROOF_NEAR, roofs, sy - ROOF_NEAR, high);
    let best = ROOF_NEAR;
    for (let i = 0; i < n; i++) {
      const ref = roofs.refs[i]!, chunk = structs.chunks[ref >>> 16]!, slot = ref & 65535;
      const kind = chunk.kind[slot]!;
      if (reg.halfX[kind]! < OPEN_ROUND || reg.halfZ[kind]! < OPEN_ROUND || reg.halfY[kind]! > 1) continue;
      const x = chunk.x[slot]!, y = chunk.y[slot]! + reg.halfY[kind]!, z = chunk.z[slot]!;
      const offset = Math.hypot(x - gx, z - gz), distance = Math.hypot(x - sx, z - sz);
      if (offset >= best || distance > range || distance <= FLY_OVER || y > high || y < hf.heightAt(x, z) + 2) continue;
      if (!this.open(p, x, y, z) || reachBarredTo(this.world, e, sx, sy + 1, sz, x, y + 1, z)) continue;
      if (!this.deck(x, y, z)) continue;
      t.x = x;
      t.y = y;
      t.z = z;
      best = offset;
    }
    return best < ROOF_NEAR;
  }

  /** The pilot may come down anywhere within LAND_ROUND, including near a broken edge. */
  private deck(x: number, y: number, z: number): boolean {
    for (let i = -1; i < 8; i++) {
      const a = i * Math.PI / 4, r = i < 0 ? 0 : OPEN_ROUND;
      if (castWorld(this.world, x + Math.cos(a) * r, y + 1, z + Math.sin(a) * r, 0, -1, 0, 1 + FLOOR_LEVEL, true) !== HIT_STRUCTURE || Math.abs(rayHit.t - 1) > FLOOR_LEVEL) return false;
    }
    return true;
  }

  /**
   * Where a flight from (fx, fz) to the place (x, y, z) comes down, into `t`: at the place, on the ground or a low deck,
   * where a body can stand there under open sky; else on the nearest open ground beside it, as for a place under a roof.
   * False where there is none.
   */
  private landing(p: MoveParams, fx: number, fz: number, x: number, y: number, z: number, t: SuitTrip, hop: boolean): boolean {
    const world = this.world, ground = groundUnder(world.hf, x, z, p.radius);
    // With no height of its own, the place is the ground where a body can stand on it, under a roof or not; else a floor built there.
    let feet = y;
    if (hop) feet = groundAt(world, p, x, z) === GROUND_FREE ? ground : NaN;
    else if (Number.isNaN(y)) {
      feet = capsuleFree(world, x, ground + LIFT, z, p.radius, p.height) ? ground : this.floorAt(x, z, ground);
      if (feet - ground > ROOF_OVER) feet = NaN;
    }
    const at = Number.isFinite(feet) && !this.ranged(x, z, LAND_ROUND) && this.open(p, x, feet, z) ? { x, y: feet, z } : this.openGround(p, x, z, fx, fz, hop ? 16 : OUT_MOST);
    if (!at) return false;
    t.x = at.x;
    t.y = at.y;
    t.z = at.z;
    return true;
  }

  /** The top of what is built at (x, z) where that is a floor, level a metre each way: a roof or a deck, not a box or a wall. Else NaN. */
  private floorAt(x: number, z: number, ground: number): number {
    const from = this.world.structs.topIn(x - FLOOR_ROUND, z - FLOOR_ROUND, x + FLOOR_ROUND, z + FLOOR_ROUND) + 1;
    if (!(from > ground)) return NaN;
    const y = this.under(x, z, from, ground);
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2;
      if (Math.abs(this.under(x + Math.sin(a) * FLOOR_ROUND, z + Math.cos(a) * FLOOR_ROUND, from, ground) - y) > FLOOR_LEVEL) return NaN;
    }
    return y;
  }

  /** The height of what is first under (x, z) from `from`, down to the ground. */
  private under(x: number, z: number, from: number, ground: number): number {
    return castWorld(this.world, x, from, z, 0, -1, 0, from - ground, true) !== HIT_NONE ? from - rayHit.t : ground;
  }
}
