// The way out of a spot no walk leads out of: behind a window's sill over a drop, in rubble, between a wall and a crate.
// By then the walker's ladder (server/led.ts) has tried a jump, a step aside and another way. In the suit he jumps, rises,
// and is pushed off level in a few directions, the likeliest first. He comes down under thrust, and the trip is planned
// afresh from where he stands. It asks nothing of the search, which is what had no answer.

import { TICK_RATE } from "../shared/coords.ts";
import { BTN_JUMP, BTN_SPRINT, JET_CAPACITY, MODE_WALK } from "../shared/sim/character.ts";
import { F_GROUNDED } from "../shared/sim/entities.ts";
import { capsuleFree } from "../shared/world/collide.ts";
import { openSky } from "./behavior.ts";
import type { LedKeys } from "./game.ts";
import type { KeySource, Lead } from "./led.ts";
import type { ServerWorld } from "./world.ts";

/** The directions he looks in, in eighths of a turn off the way he was going. */
const TURNS = [0, 1, -1, 2, -2, 3, -3, 4];
/** Directions tried in one go, and on one trip; and those on one trip he sees no way out in. */
const TRIES = 4, BLIND_A_TRIP = 3;
export const BURSTS_A_TRIP = 8;
/** Heights over his feet he looks for a way out at. A window between a sill and a ceiling leaves 0.3 m over a survivor, so they lie close, and he needs LIFT_SLACK over his head. */
const LIFTS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3], LIFT_SLACK = 0.1;
/** Metres he looks ahead, and between two looks. */
const SEEN = 8, LOOK = 0.3;
/** What open sky at the end of a way is worth to him, and a way over what stops a walk, in metres of clear way. */
const SKY_WORTH = 6, OVER_WORTH = 4;
/** He pushes off this far at the most, and stops this far short of what he saw at the end: a hover brakes in under 3 m. */
const PUSH_MOST = 5, PUSH_LEAST = 1, BRAKE = 3;
/** Ticks for the parts of one try. Pushing, he gives up after HELD_TICKS without getting HELD_METRES on. */
const RISE_TICKS = 1.5 * TICK_RATE, PUSH_TICKS = 2 * TICK_RATE, DOWN_TICKS = 40 * TICK_RATE, HELD_TICKS = 8, HELD_METRES = 0.1;
/** The share of his reserve he wants before he jumps: it has to last him down again. And the ticks he waits for it. */
const RESERVE = 0.6, WAIT_TICKS = 12 * TICK_RATE;
/** Metres a second he lets himself sink at: a jump lands faster. And the level speed he brakes to first. */
const SINK = 5, SLOW = 1.5;
/** This far from where he was held, or this much higher or lower, he is out of it. */
const OUT = 2.5, OUT_HIGH = 1.5;
/** Within this of a place and this much of a turn, a direction has been tried there. */
const SAME_PLACE = 2, SAME_TURN = Math.PI / 8;
/** How hard the hover stops a climb, in metres a second squared, at the least: it is begun that much early. */
const HOVER_STOPS = 20;

const WAITS = 0, RISES = 1, PUSHES = 2, SINKS = 3;

export interface BurstTry {
  x: number;
  y: number;
  z: number;
  /** The bearing, and whether he saw a way out along it: over what stops a walk, or to open sky. */
  a: number;
  seen: boolean;
}

export class LedBurst implements KeySource {
  private readonly world: ServerWorld;
  private readonly fromX: number;
  private readonly fromY: number;
  private readonly fromZ: number;
  private part = WAITS;
  private until: number;
  /** Pushes made. */
  made = 0;
  /** This try: its bearing, the height it rises to, and how far it pushes. */
  private a = 0;
  private top = 0;
  private push = 0;
  /** Where this part began, and the farthest it has come. */
  private x = 0;
  private z = 0;
  private far = 0;
  private farAt = 0;

  constructor(world: ServerWorld, l: Lead) {
    const { ents } = world, e = l.e;
    this.world = world;
    this.fromX = ents.x[e]!;
    this.fromY = ents.y[e]!;
    this.fromZ = ents.z[e]!;
    this.until = world.tick + WAIT_TICKS;
  }

  /** True once he stands clear of where he was held, false where nothing got him out, null while he is at it. */
  advance(l: Lead, tick: number): boolean | null {
    const { ents } = this.world, e = l.e, x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!;
    // In water he swims on from here.
    if (ents.mode[e] !== MODE_WALK) return true;
    const grounded = (ents.flags[e]! & F_GROUNDED) !== 0;
    if (this.part === WAITS) {
      if (tick >= this.until) return false;
      if (!grounded || ents.jetSpent[e]! > JET_CAPACITY * (1 - RESERVE)) return null;
      if (this.made >= TRIES || !this.choose(l, x, y, z)) return false;
      this.made++;
      this.part = RISES;
      this.until = tick + RISE_TICKS;
      return null;
    }
    const went = Math.hypot(x - this.x, z - this.z);
    if (this.part === RISES) {
      const climb = Math.max(0, l.c.body.vy);
      if (y + climb * climb / (2 * HOVER_STOPS) < this.top && tick < this.until) return null;
      this.part = PUSHES;
      this.until = tick + PUSH_TICKS;
      this.far = went;
      this.farAt = tick;
      return null;
    }
    if (this.part === PUSHES) {
      if (went > this.far + HELD_METRES) {
        this.far = went;
        this.farAt = tick;
      }
      if (went < this.push && tick < this.until && tick - this.farAt < HELD_TICKS) return null;
      this.part = SINKS;
      this.until = tick + DOWN_TICKS;
      return null;
    }
    if (!grounded && tick < this.until) return null;
    if (Math.hypot(x - this.fromX, z - this.fromZ) >= OUT || Math.abs(y - this.fromY) >= OUT_HIGH) return true;
    this.part = WAITS;
    this.until = tick + WAIT_TICKS;
    return null;
  }

  /**
   * The next direction to try from (x, y, z). What he sees is a guide, not a condition: with no way out anywhere he still
   * tries a few, the way he was going first, because a push can free a body the look calls held. In a shut room that is
   * all he does.
   */
  private choose(l: Lead, x: number, y: number, z: number): boolean {
    const { ents, reg } = this.world, p = reg.tamedMove[ents.kind[l.e]!]!, { radius: r, height } = p;
    const ahead = Math.atan2(l.gx - x, l.gz - z);
    let best = -Infinity, seen = false;
    for (const turn of TURNS) {
      const a = ahead + (turn * Math.PI) / 4, ux = Math.sin(a), uz = Math.cos(a);
      if (l.bursts.some((b) => Math.hypot(b.x - x, b.y - y, b.z - z) < SAME_PLACE && Math.cos(b.a - a) > Math.cos(SAME_TURN))) continue;
      const clear = (lift: number): number => {
        let d = 0;
        while (d < SEEN && capsuleFree(this.world, x + ux * (d + LOOK), y + lift, z + uz * (d + LOOK), r, height + LIFT_SLACK)) d += LOOK;
        return d;
      };
      const level = clear(p.stepUp);
      for (const lift of LIFTS) {
        // Under a ceiling he rises no further.
        if (lift > LIFTS[0]! && !capsuleFree(this.world, x, y + lift, z, r, height + LIFT_SLACK)) break;
        const d = clear(lift);
        const over = d > level + 1, sky = d > 1 && openSky(this.world, r, x + ux * d, y + lift, z + uz * d);
        const worth = d - Math.abs(turn) / 2 - lift / 4 + (over ? OVER_WORTH : 0) + (sky ? SKY_WORTH : 0);
        if (worth <= best) continue;
        best = worth;
        seen = over || sky;
        this.a = a;
        this.top = y + lift;
        this.push = Math.max(PUSH_LEAST, Math.min(PUSH_MOST, d - BRAKE));
      }
    }
    if (best === -Infinity || (!seen && l.bursts.filter((b) => !b.seen).length >= BLIND_A_TRIP)) return false;
    this.x = x;
    this.z = z;
    l.bursts.push({ x, y, z, a: this.a, seen });
    return true;
  }

  keys(l: Lead, _tick: number, keys: LedKeys): void {
    const { vx, vy, vz } = l.c.body, part = this.part;
    keys.moveX = keys.pitch = 0;
    keys.moveZ = part === PUSHES ? 127 : 0;
    keys.buttons = 0;
    if (part !== WAITS) keys.yaw = Math.round((this.a * 32768) / Math.PI) & 0xffff;
    else keys.yaw = this.world.ents.yaw[l.e]!;
    if (part === RISES) keys.buttons = BTN_JUMP;
    // Both keys together hold him level. Space alone, let go and pressed again, would be an up-burst.
    else if (part === PUSHES || (part === SINKS && (vy < -SINK || Math.hypot(vx, vz) > SLOW))) keys.buttons = BTN_JUMP | BTN_SPRINT;
  }

  stop(): void {}
}
