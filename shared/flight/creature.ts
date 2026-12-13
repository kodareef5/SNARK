// A flying creature (a pteranodon) as a craft for the pilot (shared/flight/craft.ts), flown with the buttons its body has
// through the game's own step (shared/sim/character.ts, its own flight): jump held to fly and let go to come down, the
// stick forward along the look, sprint, the brake on prone and the barrel roll on crouch. Its numbers are measured from
// that step when the craft is made (creature-measure.ts), none copied here.
//
// It flies the way it faces, and its facing follows the look at its own turn rate: the view is the steering. The reflex
// turns the view to the way it is asked to go, pitches it to the climb or the dive asked, and pushes the stick as far as
// the speed asked along where it will face after this tick's turn; past its flying speed it sprints. It brakes when it is
// asked to slow by more than its flight sheds, and lets its jump go to come straight down where it is asked to land. Its
// reserve is stamina: flying and sprinting spend it in the air and none comes back until it has rested on the ground.

import type { CreatureGroundActions } from "../content/defs.ts";
import { stepCreature } from "../sim/creature-actions.ts";
import { TICK_DT, TICK_RATE } from "../coords.ts";
import {
  BTN_BRAKE, BTN_JUMP, BTN_ROLL, BTN_SPRINT, MF_NO_SPRINT, MF_ROOTED, MF_WINDED, MODE_FLYER, STAMINA_UNITS, stepBody, stepOut, type Body, type MoveParams,
} from "../sim/character.ts";
import { groundUnder, type CollisionWorld } from "../world/collide.ts";
import { castWorld, HIT_TERRAIN, rayHit } from "../world/ray.ts";
import { BodyKeys, BodyState, type BodyCraft } from "./body.ts";
import type { Fair, Manoeuvre, Ref } from "./craft.ts";
import { GATE_CATCH, GATE_FLEE, GATE_LAND, GATE_STOP, type Aim } from "./course.ts";
import { creatureEnvelope, type CreatureEnvelope } from "./creature-measure.ts";
import { scaled, type Traits } from "./traits.ts";

/** What a reference may ask of the creature besides a velocity (Ref.burst). */
export const BURST_ROLL = 1, BURST_BRAKE = 2;

/** Manoeuvre ids, in the order of CREATURE_MANOEUVRES. */
export const SEEK = 0, CENTRE = 1, WIDE_L = 2, WIDE_R = 3, CLIMB = 4, DIVE = 5, SLOW = 6, BRAKE = 7, HOLD = 8, ROLL = 9, LEVEL = 10, OVER = 11, LET_GO = 12;

export const CREATURE_MANOEUVRES: readonly Manoeuvre[] = [
  { id: SEEK, name: "seek", horizon: 30 },
  { id: CENTRE, name: "centre", horizon: 30 },
  { id: WIDE_L, name: "wide left", horizon: 30 },
  { id: WIDE_R, name: "wide right", horizon: 30 },
  { id: CLIMB, name: "climb", horizon: 30 },
  { id: DIVE, name: "dive", horizon: 30 },
  { id: SLOW, name: "slow", horizon: 30 },
  { id: BRAKE, name: "brake", horizon: 30 },
  { id: HOLD, name: "hold", horizon: 30 },
  { id: ROLL, name: "roll", horizon: 30 },
  { id: LEVEL, name: "level", horizon: 30 },
  { id: OVER, name: "over", horizon: 30 },
  { id: LET_GO, name: "let go", horizon: 30 },
];

/** Ticks a manoeuvre's own part lasts before it seeks as the plain seek does. */
const WIDE_TICKS = 15, CLIMB_TICKS = 15, DIVE_TICKS = 12, SLOW_TICKS = 20, BRAKE_TICKS = 6, LEVEL_TICKS = 15, OVER_TICKS = 30;
/** Radians a wide line swings off the way; the pitch of a climb, a dive and going over. */
const WIDE_ANGLE = 0.6, CLIMB_ANGLE = 0.5, DIVE_ANGLE = -0.5, OVER_ANGLE = 1.1;
/** Of the acceleration its flight changes speed by, the share a stop's braking counts on. */
const STOP_SHARE = 0.6;
/** Metres over a landing it comes in at, and more for each metre still to go; in its radii, how near over the spot it lets go. */
const LAND_OVER = 2, LAND_SLOPE = 0.2, LET_GO_NEAR = 0.6;
/** Metres from a landing within which, down on its level, it walks the rest. */
const WALK_NEAR = 6;
/** Metres a second of level speed under which it lets go over a landing. */
const LET_GO_SPEED = 1.2;
/** Of the facing's turn left, the share the look leads it by a tick; and of its turn rate, the most the turn changes in a tick. */
const TURN_EASE = 0.35, TURN_RAMP = 0.25;
/** Of the time turning to face where it steers takes, the share a look's end is priced; metres within which none is. */
const FACE_SHARE = 0.5, FACE_NEAR = 1;
/** Seconds each 65536th of a turn a tick of change in the facing's turn is worth. */
const SWING_PRICE = 0.0003;
/** Seconds of slowing past what its flight sheds at which the reflex brakes. */
const BRAKE_LEAD = 0.25;
/** Metres a second into something below which a touch is a graze, not a contact. */
const GRAZE = 0.25;
/** Of the brake, the share the look along the way counts on to stop for a wall. */
const AHEAD_SHARE = 0.8;
/** Of the time resting takes to get a roll's stamina back, the share a roll is priced at. */
const ROLL_SHARE = 0.25;
/** Seconds of flight kept beyond what a descent takes before it comes down to rest. */
const DESCENT_SPARE = 1.5;

const YAW = 65536 / (2 * Math.PI);
const TO_RAD = (2 * Math.PI) / 65536;
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const wrap = (u: number): number => ((u + 32768) & 0xffff) - 32768;

/** A creature's state: the body, the view it sent last, and where the body was before its step, for what the step met. */
export class CreatureState extends BodyState {
  /** The view's yaw sent last tick, 65536ths of a turn, or -1 before the first. */
  view = -1;
  x0 = 0;
  y0 = 0;
  z0 = 0;
  vx0 = 0;
  vy0 = 0;
  vz0 = 0;
  mode0 = 0;
  yaw0 = 0;
  /** The point it last steered for. */
  ax = 0;
  az = 0;
  /** How far the facing turned in the last step, 65536ths of a turn, and the sum of its changes from step to step. */
  turned = 0;
  swing = 0;
}

export class CreatureCraft implements BodyCraft {
  readonly name = "creature";
  /** Measured best in the lab: a change of level acceleration priced, and a look that only checks the plan while it holds. */
  readonly looks = { jerk: 0.005, probe: 3, probeSlack: 0.4 };
  /** It lets go over its landing (LET_GO) and drops onto it. */
  readonly touchesDown = false;
  readonly manoeuvres = CREATURE_MANOEUVRES;
  readonly cruise: number;
  readonly accel: number;
  readonly climb: number;
  readonly descent: number;
  readonly p: MoveParams;
  /** What the step gives a body of these moves, measured (creature-measure.ts). */
  readonly env: CreatureEnvelope;
  /** Stamina units a tick it spends at its best pace in the air: 0 where flight is free. */
  readonly rate: number;

  /** A rider pays for the species' own actions. A roll would consume the reserve for landing. */
  private readonly actions: CreatureGroundActions | null | undefined;

  constructor(p: MoveParams, actions?: CreatureGroundActions | null) {
    this.actions = actions;
    this.p = p;
    this.env = creatureEnvelope(p);
    this.cruise = this.env.sprint;
    this.accel = this.env.accel;
    this.climb = this.env.climb;
    this.descent = this.env.dive;
    this.rate = Math.max(this.env.fly, this.env.flySprint);
  }

  state(): CreatureState {
    return new CreatureState();
  }

  keys(): BodyKeys {
    return new BodyKeys();
  }

  copy(into: BodyState, from: BodyState): void {
    into.body.copy(from.body);
    into.buttons = from.buttons;
    into.fired = from.fired;
    into.landing = from.landing;
    into.pitch = from.pitch;
    into.safeLanding = from.safeLanding;
    const a = into as CreatureState, f = from as CreatureState;
    a.view = f.view;
    a.x0 = f.x0;
    a.y0 = f.y0;
    a.z0 = f.z0;
    a.vx0 = f.vx0;
    a.vy0 = f.vy0;
    a.vz0 = f.vz0;
    a.mode0 = f.mode0;
    a.yaw0 = f.yaw0;
    a.turned = f.turned;
    a.swing = f.swing;
    a.ax = f.ax;
    a.az = f.az;
  }

  open(m: Manoeuvre, s: BodyState): boolean {
    const b = s.body, id = m.id;
    if (id === ROLL) return this.actions === undefined && b.mode === MODE_FLYER && b.rollWait <= 2 && (b.mflags & MF_NO_SPRINT) === 0 && b.stamina >= this.env.roll + this.env.fly * 30;
    if (id === LET_GO) return b.mode === MODE_FLYER;
    return true;
  }

  alike(m: Manoeuvre, t: number, s: BodyState, passing: boolean): number {
    const id = m.id;
    // Past its own part, or its roll gone off, a manoeuvre seeks as the plain seek does; with no pass gate ahead the
    // line through a gate is its middle.
    if (id === CENTRE) return passing ? -1 : SEEK;
    if (id === SEEK || id === HOLD || id === LET_GO) return -1;
    if (id === ROLL) return t > 0 && s.fired ? SEEK : -1;
    const part = id === WIDE_L || id === WIDE_R ? WIDE_TICKS : id === CLIMB ? CLIMB_TICKS : id === DIVE ? DIVE_TICKS : id === SLOW ? SLOW_TICKS : id === BRAKE ? BRAKE_TICKS : id === LEVEL ? LEVEL_TICKS : OVER_TICKS;
    return t >= part ? SEEK : -1;
  }

  begin(_m: Manoeuvre, s: BodyState): void {
    s.fired = false;
  }

  program(m: Manoeuvre, t: number, s: BodyState, aim: Aim, ref: Ref): void {
    ref.clear();
    (s as CreatureState).ax = aim.kind === GATE_LAND || aim.kind === GATE_STOP ? aim.gx : aim.tx;
    (s as CreatureState).az = aim.kind === GATE_LAND || aim.kind === GATE_STOP ? aim.gz : aim.tz;
    const b = s.body, id = m.id, env = this.env, tr = s.traits, q = b.speedQ / 1000;
    if (id === HOLD) {
      hold(b, aim, this.p, ref);
      s.landing = false;
      return;
    }
    if (id === LET_GO && b.mode === MODE_FLYER) {
      ref.land = true;
      // Over the landing's room, coming down there is what it is for (Aim.hw is the room's half width).
      s.landing = aim.kind === GATE_LAND && aim.dist < aim.hw;
      return;
    }
    // The pace it wishes, never past what it holds; after a body or away from one, all it has.
    const top = env.sprint * q, chasing = aim.kind === GATE_CATCH || aim.kind === GATE_FLEE;
    const cruise = chasing ? top : Math.min(top, scaled(top, tr.pace, 0.85, 1.1));
    const cap = id === SLOW && t < SLOW_TICKS ? env.speed * q : cruise;
    seek(b, aim, this.p, env, tr, cap, id !== CENTRE, ref);
    s.landing = ref.land;
    if ((id === WIDE_L || id === WIDE_R) && t < WIDE_TICKS) turnRef(ref, id === WIDE_L ? WIDE_ANGLE : -WIDE_ANGLE);
    else if (id === CLIMB && t < CLIMB_TICKS) tilt(ref, CLIMB_ANGLE);
    else if (id === DIVE && t < DIVE_TICKS) tilt(ref, DIVE_ANGLE);
    else if (id === LEVEL && t < LEVEL_TICKS) tilt(ref, 0);
    else if (id === OVER && t < OVER_TICKS) tilt(ref, OVER_ANGLE);
    else if (id === BRAKE && t < BRAKE_TICKS) {
      ref.vx = ref.vy = ref.vz = 0;
      ref.burst = BURST_BRAKE;
      ref.land = false;
    } else if (id === ROLL && !s.fired) {
      ref.burst = BURST_ROLL;
      ref.land = false;
    }
  }

  reflex(s: BodyState, ref: Ref, fair: Fair, keys: BodyKeys): void {
    creatureReflex(s as CreatureState, ref, fair, this.env, keys);
  }

  step(w: CollisionWorld, s: BodyState, keys: BodyKeys): number {
    const b = s.body;
    const vy0 = b.vy, grounded0 = b.grounded;
    if (this.actions) stepCreature(w, b, 0, keys.moveZ, keys.yaw, keys.pitch, keys.buttons, keys.buttons & ~s.buttons, this.p, this.actions, TICK_DT);
    else stepBody(w, b, 0, keys.moveZ, keys.yaw, keys.pitch, keys.buttons, this.p, TICK_DT);
    return this.after(s, keys.buttons, vy0, grounded0);
  }

  after(s: BodyState, buttons: number, _vy0: number, _grounded0: boolean): number {
    return creatureAfter(s as CreatureState, this.env, buttons);
  }

  /** What the creature would still have on striking something going on as it goes, braking at once; -1 for nothing in its way. */
  ahead(w: CollisionWorld, s: BodyState): number {
    const b = s.body;
    if (b.mode !== MODE_FLYER) return -1;
    const speed = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
    if (speed < 1) return -1;
    const a = this.env.brake * AHEAD_SHARE, r = this.p.radius, reach = (speed * speed) / (2 * a) + r + 0.3;
    const dx = b.vx / speed, dy = b.vy / speed, dz = b.vz / speed;
    let near = Infinity;
    for (let k = 0; k < 2; k++) {
      const hit = castWorld(w, b.x, b.y + (k === 0 ? 0.15 : this.p.height - 0.15), b.z, dx, dy, dz, reach, true);
      if (hit !== 0 && !(s.landing && hit === HIT_TERRAIN) && rayHit.t < near) near = rayHit.t;
    }
    if (near === Infinity) return -1;
    const left = speed * speed - 2 * a * Math.max(0, near - r);
    return left > 0 ? Math.sqrt(left) : 0;
  }

  /** Stamina units coming down from where it is takes, with some flight to spare. */
  private downCost(w: CollisionWorld, b: Body): number {
    const h = Math.max(0, b.y - groundUnder(w.hf, b.x, b.z, this.p.radius));
    return (h / this.env.descent + DESCENT_SPARE) * TICK_RATE * this.env.fly + DESCENT_SPARE * TICK_RATE * this.rate;
  }

  short(w: CollisionWorld, s: BodyState, need: number): boolean {
    const b = s.body;
    if (b.mode !== MODE_FLYER || this.rate <= 0) return false;
    if (b.stamina >= need * TICK_RATE * this.rate) return false;
    return b.stamina <= this.downCost(w, b);
  }

  needs(w: CollisionWorld, s: BodyState, need: number): number {
    const b = s.body;
    if (b.mode !== MODE_FLYER || this.rate <= 0) return need;
    return Math.max(need, this.downCost(w, b) / (TICK_RATE * this.rate));
  }

  rested(s: BodyState, need: number): boolean {
    const b = s.body;
    if (b.mode === MODE_FLYER || (b.mflags & MF_WINDED) !== 0) return false;
    const most = b.staminaMax * STAMINA_UNITS;
    return b.stamina >= most - this.env.regen || b.stamina >= need * TICK_RATE * this.rate + 2 * DESCENT_SPARE * TICK_RATE * this.rate;
  }

  price(from: BodyState, to: BodyState, need: number): number {
    const spent = from.body.stamina - to.body.stamina, env = this.env;
    const unit = staminaPrice(from.body, need, this.rate, env);
    // A roll gone off is a share of the time resting takes to get what it cost back: less to an eager pilot.
    const roll = to.fired && !from.fired ? (env.roll / Math.max(1, env.regen * TICK_RATE)) * scaled(ROLL_SHARE, from.traits.eagerness, 2, 0.3) : 0;
    // Let go, it comes down unhurt at any speed: none of the braking a course counts for a touchdown is owed.
    const down = to.landing && to.body.mode === MODE_FLYER && to.body.vy < 0 ? to.body.vy / this.accel : 0;
    // A facing swung one way and back is worth some time to a smooth pilot.
    const swing = ((to as CreatureState).swing - (from as CreatureState).swing) * SWING_PRICE;
    // It goes the way it faces: turning to face where it steers for is time still owed.
    const c = to as CreatureState, b = to.body, dx = c.ax - b.x, dz = c.az - b.z;
    let face = 0;
    if (b.mode === MODE_FLYER && dx * dx + dz * dz > FACE_NEAR * FACE_NEAR) face = (FACE_SHARE * Math.abs(wrap(Math.round(Math.atan2(dx, dz) * YAW) - b.yaw)) * TO_RAD) / env.turn;
    return (spent > 0 ? spent * unit : 0) + roll + down + swing + face;
  }
}

/**
 * Seconds a stamina unit spent is worth with `need` seconds of the course left at `rate` units a tick: a share of the time
 * resting takes to get it back while what is left is plenty, and all of it as the two meet.
 */
export function staminaPrice(b: Body, need: number, rate: number, env: CreatureEnvelope): number {
  const unit = 1 / Math.max(1, env.regen * TICK_RATE);
  const share = (need * TICK_RATE * rate) / Math.max(1, b.stamina);
  const tight = clamp((share - 0.4) / 0.6, 0, 1);
  return unit * (0.05 + 0.95 * tight * tight);
}

/** After a step with `buttons`: what is held, whether the roll asked for went off, and the speed of anything struck. */
export function creatureAfter(s: CreatureState, env: CreatureEnvelope, buttons: number): number {
  const b = s.body;
  s.buttons = buttons;
  const turned = wrap(b.yaw - s.yaw0);
  s.swing += Math.abs(turned - s.turned);
  s.turned = turned;
  if (stepOut.rolled) s.fired = true;
  if (s.mode0 !== MODE_FLYER) return stepOut.wallInto > GRAZE ? stepOut.wallInto : 0;
  // Set down from its flight it is unhurt: no contact.
  if (b.mode !== MODE_FLYER) return 0;
  const v0 = Math.sqrt(s.vx0 * s.vx0 + s.vy0 * s.vy0 + s.vz0 * s.vz0);
  const most = ((buttons & (BTN_BRAKE | BTN_JUMP)) === (BTN_BRAKE | BTN_JUMP) ? env.brake : env.accel) * TICK_DT;
  // Stopped dead where its flight could not have stopped it: it met something.
  if (b.vx === 0 && b.vy === 0 && b.vz === 0) return v0 > most + GRAZE ? v0 : 0;
  let hit = 0;
  // Where it went against where its velocity took it: a push out of what it met. A fall stopped by the ground or a top
  // is the speed it came down at.
  const ex = b.x - s.x0 - b.vx * TICK_DT, ez = b.z - s.z0 - b.vz * TICK_DT;
  let ey = b.y - s.y0 - b.vy * TICK_DT;
  if (s.vy0 < 0 && b.vy === 0) {
    if (-s.vy0 > most + GRAZE && !s.landing) hit = -s.vy0;
    ey = 0;
  }
  const push = Math.sqrt(ex * ex + ey * ey + ez * ez) / TICK_DT;
  return push > GRAZE && push > hit ? push : hit;
}

/** Turns the level velocity wanted by `a` radians toward +x of the way (left as the yaw circle runs). */
function turnRef(ref: Ref, a: number): void {
  const c = Math.cos(a), s = Math.sin(a);
  const x = ref.vx * c + ref.vz * s, z = -ref.vx * s + ref.vz * c;
  ref.vx = x;
  ref.vz = z;
}

/** Tilts the velocity wanted to `pitch` radians up, keeping its speed and its level way. */
function tilt(ref: Ref, pitch: number): void {
  const level = Math.sqrt(ref.vx * ref.vx + ref.vz * ref.vz), speed = Math.sqrt(level * level + ref.vy * ref.vy);
  if (level < 1e-6 || speed < 1e-6) return;
  const k = (speed * Math.cos(pitch)) / level;
  ref.vx *= k;
  ref.vz *= k;
  ref.vy = speed * Math.sin(pitch);
}

/** Steers for the aim's point (`line`) or its gate's middle at up to `cap`, braking in time for a stop or a landing. */
function seek(b: Body, aim: Aim, p: MoveParams, env: CreatureEnvelope, tr: Traits, cap: number, line: boolean, ref: Ref): void {
  const mid = b.y + p.height * 0.5, kind = aim.kind;
  if (kind === GATE_FLEE) line = true;
  let tx = line ? aim.tx : aim.gx, ty = line ? aim.ty : aim.gy, tz = line ? aim.tz : aim.gz;
  if (!line && aim.back) {
    tx = aim.tx;
    ty = aim.ty;
    tz = aim.tz;
  }
  // A bold pilot brakes later for a stop.
  const share = Math.min(0.9, scaled(STOP_SHARE, tr.boldness, 0.7, 1.4));
  if (kind === GATE_LAND) {
    // In over the spot a little above it, coming lower as it nears, then let go to come straight down.
    const dx = aim.gx - b.x, dz = aim.gz - b.z, dist = Math.sqrt(dx * dx + dz * dz);
    // Down near it on its level, it walks the rest.
    if (b.mode !== MODE_FLYER && dist < WALK_NEAR && Math.abs(b.y - aim.gy) < 0.5) {
      const k = dist > 1e-6 ? Math.min(cap, dist) / dist : 0;
      ref.vx = dx * k;
      ref.vz = dz * k;
      ref.land = true;
      return;
    }
    const pace = Math.min(cap, Math.sqrt(2 * env.accel * share * Math.max(0, dist - 0.2)));
    const ux = dist > 1e-6 ? dx / dist : 0, uz = dist > 1e-6 ? dz / dist : 0;
    ref.vx = ux * pace;
    ref.vz = uz * pace;
    const over = aim.gy + LAND_OVER + dist * LAND_SLOPE;
    ref.vy = clamp((over - b.y) * 1.5, -env.dive, env.climb);
    const level = Math.sqrt(b.vx * b.vx + b.vz * b.vz);
    ref.land = dist < LET_GO_NEAR * p.radius + 0.2 && level < LET_GO_SPEED;
    return;
  }
  const dx = tx - b.x, dy = ty - mid, dz = tz - b.z, dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
  let pace = cap;
  if (kind === GATE_STOP) pace = Math.min(cap, Math.sqrt(2 * env.accel * share * Math.max(0, dist - 0.2)));
  const k = dist > 1e-6 ? pace / dist : 0;
  ref.vx = dx * k;
  ref.vy = dy * k;
  ref.vz = dz * k;
  if (kind === GATE_CATCH) ref.face = Math.atan2(dx, dz);
}

/** Hovers where it is, at the aim's height where the aim is a stop. */
function hold(b: Body, aim: Aim, p: MoveParams, ref: Ref): void {
  ref.vx = ref.vz = 0;
  ref.vy = aim.kind === GATE_STOP ? clamp((aim.ty - b.y - p.height * 0.5) * 1.5, -4, 4) : 0;
  ref.face = Math.atan2(aim.tx - b.x, aim.tz - b.z);
}

/** The keys toward `ref` this tick; the body as it is before its step is noted for what the step meets. */
export function creatureReflex(s: CreatureState, ref: Ref, fair: Fair, env: CreatureEnvelope, keys: BodyKeys): void {
  const b = s.body;
  s.x0 = b.x;
  s.y0 = b.y;
  s.z0 = b.z;
  s.vx0 = b.vx;
  s.vy0 = b.vy;
  s.vz0 = b.vz;
  s.mode0 = b.mode;
  s.yaw0 = b.yaw;
  const flying = b.mode === MODE_FLYER;
  const level = Math.sqrt(ref.vx * ref.vx + ref.vz * ref.vz);
  if (s.view < 0) s.view = b.yaw;
  // The view: toward where it is asked to face, or the way it is asked to go, no faster than fairness allows.
  const face = ref.face === ref.face ? ref.face : level > 0.3 ? Math.atan2(ref.vx, ref.vz) : s.view * TO_RAD;
  let want = Math.round(face * YAW);
  if (flying) {
    // In the air the look leads the facing by what the facing should turn this tick: the turn eases in and out, a part
    // of what is left and no more than a step past the last tick's, as a hand on a mouse does.
    const rate = Math.max(1, Math.round(env.turn * TICK_DT * YAW)), ramp = Math.max(1, Math.round(rate * TURN_RAMP));
    const left = wrap(want - b.yaw), last = s.turned;
    const ease = clamp(Math.round(left * TURN_EASE), -rate, rate);
    want = b.yaw + clamp(ease, last - ramp, last + ramp);
  }
  let turn = wrap(want - s.view);
  if (fair.turn > 0) turn = clamp(turn, -fair.turn, fair.turn);
  const view = (s.view + turn) & 0xffff;
  keys.yaw = s.view = view;
  keys.moveX = 0;
  let pitch = 0, buttons = 0, mz = 0;
  const q = b.speedQ / 1000, base = env.speed * q, top = env.sprint * q;
  if (!flying) {
    // On the ground or afloat: up into the air for anything but coming down here, where it walks the rest.
    if (ref.land) mz = level > 0.3 ? Math.min(1, level / Math.max(0.1, env.walk * q)) : 0;
    else if (level > 0.3 || ref.vy > 0.3) buttons = BTN_JUMP;
  } else if (!ref.land) {
    buttons = BTN_JUMP;
    // Where it will face after this tick's turn, which its flight goes along.
    const rate = Math.max(1, Math.round(env.turn * TICK_DT * YAW));
    const facing = (b.yaw + clamp(wrap(view - b.yaw), -rate, rate)) * TO_RAD;
    const fx = Math.sin(facing), fz = Math.cos(facing);
    const along = Math.max(0, ref.vx * fx + ref.vz * fz), up = ref.vy;
    const wish = Math.sqrt(along * along + up * up);
    pitch = wish > 0.05 ? clamp(Math.atan2(up, along), -env.pitch, env.pitch) : 0;
    const speed = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz), asked = Math.sqrt(level * level + up * up);
    const brake = ref.burst === BURST_BRAKE || (speed - asked > env.accel * BRAKE_LEAD && asked < speed * 0.5);
    if (brake) buttons |= BTN_BRAKE;
    else if (wish > 0.05) {
      const sprint = wish > base * 1.01 && (b.mflags & (MF_NO_SPRINT | MF_ROOTED | MF_WINDED)) === 0 && b.stamina > 0;
      if (sprint) buttons |= BTN_SPRINT;
      mz = Math.min(1, wish / Math.max(0.1, sprint ? top : base));
    }
    // The roll goes along the look: only once the look is near the way wanted.
    if (ref.burst === BURST_ROLL && b.rollWait === 0 && Math.abs(wrap(view - b.yaw)) < 2000) buttons |= BTN_ROLL;
  }
  keys.moveZ = Math.round(mz * 127);
  let dp = Math.round(pitch * YAW) - s.pitch;
  if (fair.turn > 0) dp = clamp(dp, -fair.turn, fair.turn);
  keys.pitch = s.pitch = s.pitch + dp;
  keys.buttons = buttons;
}
