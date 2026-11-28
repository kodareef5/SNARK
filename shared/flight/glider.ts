// The frond glider as a craft for the pilot (shared/flight/craft.ts), flown with a player's keys through the game's own
// step (shared/sim/character.ts stepBody). It plans by the envelope of the kind it flies, measured from the step itself
// (shared/flight/glider-measure.ts), its stick by the step's own GLIDE_ constants, and its landings by what the server's
// rules say is safe (BodyState.safeLanding); the numbers left here are shares and prices. It has no thrust: its reserve is height, and its price is what height the course
// still needs, so a manoeuvre that spends height it cannot spare costs seconds, and height it must shed costs the time
// shedding takes.
//
// The reflex opens the glider with a press of crouch in the air (it never presses jump, which folds it too), faces the
// way it is asked to go and pushes the stick in the frame of that view, flares when it is asked to slow by more than a
// glide sheds, holds sprint for a dive, and folds with a second press when a drop asks for it.

import { TICK_DT } from "../coords.ts";
import { BTN_CROUCH, BTN_SPRINT, GLIDE_ACCEL, GLIDE_DIVE, GLIDE_SIDE, GLIDE_SPEED, GLIDE_STEER, GLIDE_TURN, STAMINA_UNITS, stepBody, stepOut, type Body, type MoveParams } from "../sim/character.ts";
import { groundUnder, type CollisionWorld } from "../world/collide.ts";
import { castWorld } from "../world/ray.ts";
import { BodyKeys, BodyState, type BodyCraft } from "./body.ts";
import type { Fair, Manoeuvre, Ref } from "./craft.ts";
import { GATE_LAND, GATE_PASS, GATE_STOP, type Aim } from "./course.ts";
import { scaled } from "./traits.ts";
import { DROP_BOTTOM, DROP_TOP, diveDrop, dropFolds, dropsAt, gliderEnvelope, type GliderEnvelope } from "./glider-measure.ts";

/** Of the measured glide ratio, the share a plan counts on, for turns and the time to reach trim. */
const PLAN_SHARE = 0.9;
/** Of a full flare's deceleration, the share a landing's braking counts on; and in flare stops, how near a landing its pace is its own. */
const BRAKE_SHARE = 0.8, APPROACH = 3;

/** What a reference asks of the glider (Ref.burst): glide, dive, flare, let the stick go, or be folded. */
export const MODE_GLIDE = 0, MODE_DIVE = 1, MODE_FLARE = 2, MODE_LET_GO = 3, MODE_FOLD = 4;

/** Manoeuvre ids, in the order of GLIDER_MANOEUVRES. */
export const SEEK = 0, WIDE_L = 1, WIDE_R = 2, CIRCLE_L = 3, CIRCLE_R = 4, DIVE = 5, DIVE_LINE = 6, FLARE = 7, LET_GO = 8, DROP = 9, DIVE_LATE = 10;

export const GLIDER_MANOEUVRES: readonly Manoeuvre[] = [
  { id: SEEK, name: "glide", horizon: 45 },
  { id: WIDE_L, name: "wide left", horizon: 45 },
  { id: WIDE_R, name: "wide right", horizon: 45 },
  { id: CIRCLE_L, name: "circle left", horizon: 45 },
  { id: CIRCLE_R, name: "circle right", horizon: 45 },
  { id: DIVE, name: "dive", horizon: 45 },
  { id: DIVE_LINE, name: "dive to the line", horizon: 45 },
  { id: FLARE, name: "flare", horizon: 45 },
  { id: LET_GO, name: "let go", horizon: 45 },
  { id: DROP, name: "drops", horizon: 45 },
  { id: DIVE_LATE, name: "dive in late", horizon: 45 },
];

/** Ticks a manoeuvre's own part lasts before it glides on as the plain glide does. */
const WIDE_TICKS = 15, DIVE_TICKS = 20, FLARE_TICKS = 10, LET_GO_TICKS = 20;
/** Metres over the trim's line to its aim, counting its speed, above which a dive to the line goes on diving. */
const LINE_SPARE = 0.5;
/** Radians a wide line swings off the way, and a circle ahead of the way it goes. */
const WIDE_ANGLE = 0.6, CIRCLE_ANGLE = 1.4;
/** Of the measured height reaching trim from slower costs, the share a stall is priced at (the lab's pick, glider notes). */
const UNDER_SHARE = 1.07;
/** Of trim's speed, how far over a speed wanted under trim the reflex flares, and over how much it flares fully; over trim it floats. */
const FLARE_GAP = 0.1, FLARE_SPAN = 0.2;
/** Metres a second into a wall below which a touch is a graze; a landing asked for is soft to this many times trim's sink, and never past this share of the safe landing. */
const GRAZE = 0.25;
const SOFT_SINK = 1.8, SOFT_SAFE = 0.8;
/** In flares' stopping distances: from a landing, within which coming down is asked for, within which down it walks the
 * rest, and within which its speed is worth nothing. */
const LAND_NEAR = 1.5, WALK_NEAR = 2, STOP_NEAR = 2;
/** Of the safe landing, the fastest a drop lets itself fall folded; and in trim's sink, the least room between that and the speed it brakes to. */
const DROP_SAFE_SHARE = 0.6, DROP_ROOM = 0.5;
/** In drops' height lost: over its aim below which a drop is not begun. */
const DROP_HEIGHT = 2;
/** Metres kept from a pass gate's bar and sill, beyond the body's own height. */
const PASS_MARGIN = 0.35;
/** Seconds each metre short of the height a goal needs, and seconds down short of the goal, are worth. */
const SHORT_PRICE = 1.5, STUCK_PRICE = 30;
/** Of what a dive sheds beyond trim for each metre of the way, the share counted on; and of trim's sink, the pace the rest is shed at. */
const SHED_SHARE = 0.92, BURN_SHARE = 1.36;
/** Of the stamina a metre of drops costs, what a descent is counted at; and points kept over that before it comes down. */
const DESCENT_MARGIN = 1.6, DESCENT_SPARE = 8;
/** Stamina points over the cheapest way down below which each point less is worth RISK_PRICE seconds: spent in the air, it falls. */
const RISK_POINTS = 10, RISK_PRICE = 2;

const YAW = 65536 / (2 * Math.PI);
const TO_RAD = (2 * Math.PI) / 65536;
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const wrap = (u: number): number => ((u + 32768) & 0xffff) - 32768;
const wrapAngle = (a: number): number => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

/** A glider's state: the body, and the aim it last steered by, which its price measures height against. */
export class GliderState extends BodyState {
  kind = GATE_PASS;
  tx = 0;
  ty = 0;
  tz = 0;
  /** Metres above or below the line through a pass gate its middle may be and still clear the opening. */
  tol = 0;
  /** Through a pass gate with another after it: the next gate's middle, which it must have the height left to reach. */
  chain = false;
  ax = 0;
  ay = 0;
  az = 0;
  /** In the air: level speed and its rate a tick ago, the view's yaw and its turn, and the sums of their changes. */
  level = 0;
  rate = 0;
  view = 0;
  turned = 0;
  paceJerk = 0;
  viewJerk = 0;
  /** Where room for a spiral down was last looked at, and whether there was. */
  roomX = NaN;
  roomY = NaN;
  roomZ = NaN;
  roomTx = NaN;
  roomTz = NaN;
  room = false;
  /** Spiralling down to its landing. */
  spiral = false;
}

export class GliderCraft implements BodyCraft {
  /** It was measured looking every 6 ticks, each manoeuvre its own 45 ahead. */
  readonly looks = { every: 6, horizon: 0 };
  readonly name = "glider";
  readonly manoeuvres = GLIDER_MANOEUVRES;
  readonly cruise: number;
  readonly accel = GLIDE_ACCEL;
  /** It never climbs; a little keeps a gate above it a long way off rather than out of reach. */
  readonly climb = 0.5;
  readonly floorsAhead = true;
  readonly p: MoveParams;
  /** How the kind it flies glides, measured from the step. */
  readonly env: GliderEnvelope;
  /** The world it last stepped in, which what may begin looks at. */
  world: CollisionWorld | null = null;

  constructor(p: MoveParams) {
    this.p = p;
    this.env = gliderEnvelope(p);
    this.cruise = this.env.trimSpeed;
  }

  state(): GliderState {
    return new GliderState();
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
    const a = into as GliderState, f = from as GliderState;
    a.kind = f.kind;
    a.tx = f.tx;
    a.ty = f.ty;
    a.tz = f.tz;
    a.tol = f.tol;
    a.chain = f.chain;
    a.ax = f.ax;
    a.ay = f.ay;
    a.az = f.az;
    a.spiral = f.spiral;
    a.level = f.level;
    a.rate = f.rate;
    a.view = f.view;
    a.turned = f.turned;
    a.paceJerk = f.paceJerk;
    a.viewJerk = f.viewJerk;
  }

  open(m: Manoeuvre, s: BodyState): boolean {
    const b = s.body;
    if (b.grounded || b.glideGear === 0) return m.id === SEEK;
    const g = s as GliderState;
    // Spiralling down, every manoeuvre flies the spiral: there is nothing to choose.
    if (m.id === SEEK || g.spiral) return m.id === SEEK;
    if (m.id === DROP) return b.glide !== 0 && dropsSafe(s, this) && b.stamina > 3 * STAMINA_UNITS && b.y - g.ty > DROP_HEIGHT * this.env.dropMetres;
    return true;
  }

  alike(m: Manoeuvre, t: number, s: BodyState, _passing: boolean): number {
    // Past its own part a manoeuvre glides on as the plain glide does.
    const id = m.id;
    const part = id === WIDE_L || id === WIDE_R ? WIDE_TICKS : id === DIVE ? scaled(DIVE_TICKS, s.traits.eagerness, 0.75, 1.25) : id === FLARE ? FLARE_TICKS : id === LET_GO ? LET_GO_TICKS : Infinity;
    return t >= part ? SEEK : -1;
  }

  begin(_m: Manoeuvre, s: BodyState): void {
    s.fired = false;
  }

  program(m: Manoeuvre, t: number, s: BodyState, aim: Aim, ref: Ref): void {
    ref.clear();
    const g = s as GliderState, b = s.body;
    g.kind = aim.kind;
    g.tx = aim.tx;
    g.ty = aim.ty;
    g.tz = aim.tz;
    g.tol = aim.kind === GATE_PASS ? Math.max(0, aim.hh - this.p.height * 0.5 - PASS_MARGIN) : 0;
    g.chain = aim.kind === GATE_PASS && !aim.last;
    g.ax = aim.ax;
    g.ay = aim.ay;
    g.az = aim.az;
    const dist = Math.hypot(aim.tx - b.x, aim.tz - b.z);
    const landing = aim.kind === GATE_LAND || aim.kind === GATE_STOP;
    const env = this.env;
    s.landing = (landing && dist < LAND_NEAR * env.flareStop) || shortOf(g, this) > 1;
    // Far over a landing near by, with the room round it and the stamina, it spirals down at trim and then glides in, as a
    // pilot does, rather than stopping and dropping; once begun it keeps to it till it is down.
    const k = GLIDER_KNOBS;
    if (!landing || b.grounded || k.orbit === 0) g.spiral = false;
    else if (!g.spiral && b.glide !== 0 && steep(g, this) && !dropsNeeded(this, s, b.y - g.ty) && orbitRoom(this, g)) g.spiral = true;
    if (b.grounded) {
      // Down: it walks the last metres to a landing, and otherwise stays where it came down.
      if (aim.kind === GATE_LAND && dist < WALK_NEAR * env.flareStop && Math.abs(b.y - aim.ty) < 0.5) toward(b, aim.tx, aim.tz, Math.min(this.p.walkSpeed, 1.5 * dist), ref);
      return;
    }
    // The glide on the line: at trim through a gate, braking in time to stop over a landing.
    // A bold pilot brakes late and a hard flare; one of little pace comes in slow.
    const tr = s.traits, brake = scaled(BRAKE_SHARE, tr.boldness, 0.85, 1.1), approach = env.trimSpeed * scaled(1, tr.pace, 0.7, 1);
    const near = dist < APPROACH * env.flareStop ? approach : env.trimSpeed;
    const pace = landing ? Math.min(near, Math.sqrt(2 * env.flareDecel * brake * Math.max(0, dist - 0.3))) : env.trimSpeed;
    toward(b, aim.tx, aim.tz, pace, ref);
    if (g.spiral) {
      if (shortOf(g, this) < -k.orbitSpare) orbit(b, aim.tx, aim.tz, (k.orbitTurns * env.trimSpeed) / GLIDE_TURN, env.trimSpeed, ref);
      return;
    }
    const id = m.id;
    if ((id === WIDE_L || id === WIDE_R) && t < WIDE_TICKS) turnRef(ref, id === WIDE_L ? WIDE_ANGLE : -WIDE_ANGLE);
    else if (id === CIRCLE_L || id === CIRCLE_R) {
      const heading = Math.hypot(b.vx, b.vz) > 0.5 ? Math.atan2(b.vx, b.vz) : b.yaw * TO_RAD;
      const a = heading + (id === CIRCLE_L ? CIRCLE_ANGLE : -CIRCLE_ANGLE);
      ref.vx = Math.sin(a) * env.trimSpeed;
      ref.vz = Math.cos(a) * env.trimSpeed;
    } else if ((id === DIVE && t < scaled(DIVE_TICKS, tr.eagerness, 0.75, 1.25)) || (id === DIVE_LINE && over(g, this.p) + speedHeight(g, this, dist) - dist / env.ratio > LINE_SPARE)) {
      ref.burst = MODE_DIVE;
      const l = Math.hypot(ref.vx, ref.vz);
      if (l > 1e-6) {
        ref.vx *= GLIDE_DIVE / l;
        ref.vz *= GLIDE_DIVE / l;
      }
    } else if (id === DIVE_LATE && aim.kind === GATE_PASS && GLIDER_KNOBS.late !== 0 && lateDive(s, aim, this)) {
      ref.burst = MODE_DIVE;
      const l = Math.hypot(ref.vx, ref.vz);
      if (l > 1e-6) {
        ref.vx *= GLIDE_DIVE / l;
        ref.vz *= GLIDE_DIVE / l;
      }
    } else if (id === FLARE && t < FLARE_TICKS) ref.burst = MODE_FLARE;
    else if (id === LET_GO && t < LET_GO_TICKS) ref.burst = MODE_LET_GO;
    else if (id === DROP) {
      ref.burst = dropFolds(b, dropTop(s, this), DROP_BOTTOM * env.trimSink) ? MODE_FOLD : GLIDER_KNOBS.dropLet !== 0 ? MODE_LET_GO : MODE_GLIDE;
      if (GLIDER_KNOBS.dropLet === 2 && ref.burst === MODE_FOLD) ref.vx = ref.vz = 0;
    }
  }

  reflex(s: BodyState, ref: Ref, fair: Fair, keys: BodyKeys): void {
    gliderReflex(s, ref, fair, this, keys);
  }

  step(w: CollisionWorld, s: BodyState, keys: BodyKeys): number {
    this.world = w;
    const b = s.body;
    const vy0 = b.vy, grounded0 = b.grounded;
    stepBody(w, b, keys.moveX, keys.moveZ, keys.yaw, keys.pitch, keys.buttons, this.p, TICK_DT);
    return gliderAfter(s, this, keys.buttons, vy0, grounded0);
  }

  after(s: BodyState, buttons: number, vy0: number, grounded0: boolean): number {
    return gliderAfter(s, this, buttons, vy0, grounded0);
  }

  /** Short of stamina for what is left, with no more than the cheapest way down from here costs: down now. */
  short(w: CollisionWorld, s: BodyState, need: number): boolean {
    const b = s.body;
    if (b.grounded || b.glideGear === 0) return false;
    const left = b.stamina / STAMINA_UNITS;
    if (left >= need * this.env.trimStamina * 1.15 + DESCENT_SPARE) return false;
    return left <= descentStamina(this, s, b.y - groundUnder(w.hf, b.x, b.z, this.p.radius));
  }

  /** Height does not come back on the ground: once down, it stays down. */
  rested(_s: BodyState, _need: number): boolean {
    return false;
  }

  price(from: BodyState, to: BodyState, need: number): number {
    const spent = (from.body.stamina - to.body.stamina) / STAMINA_UNITS;
    const f = from as GliderState, t = to as GliderState, k = GLIDER_KNOBS;
    // A smooth pilot minds changes of pace and of turn more.
    const smooth = scaled(1, to.traits.smoothness, 0.5, 1.5);
    const jerk = (k.pace * (t.paceJerk - f.paceJerk) + k.view * (t.viewJerk - f.viewJerk)) * smooth;
    return heightPrice(t, this) - heightPrice(f, this) + Math.max(0, spent) * staminaPrice(this, from.body, need) + jerk;
  }
}

/** Stamina points the cheapest safe way down from `h` metres costs, with what is kept over it. */
export function descentStamina(c: GliderCraft, s: BodyState, h: number): number {
  const perMetre = dropsSafe(s, c) ? dropsAt(c.p, dropTop(s, c), DROP_BOTTOM * c.env.trimSink).stamina : c.env.trimStamina / c.env.trimSink;
  return Math.max(0, h) * perMetre * DESCENT_MARGIN + DESCENT_SPARE;
}

/** The fastest a drop falls folded: a share of trim's sink, and of the safe landing. */
function dropTop(s: BodyState, c: GliderCraft): number {
  return Math.min(DROP_TOP * c.env.trimSink, s.safeLanding * scaled(DROP_SAFE_SHARE, s.traits.boldness, 0.9, 1.1));
}

/** Whether a fold lets it fall fast enough over the speed it brakes back to for drops to be worth it, and safe. */
function dropsSafe(s: BodyState, c: GliderCraft): boolean {
  return dropTop(s, c) > (DROP_BOTTOM + DROP_ROOM) * c.env.trimSink;
}

/** Metres a second down at which a touchdown it asked for is still a soft one. */
function softLanding(s: BodyState, c: GliderCraft): number {
  return Math.min(SOFT_SINK * c.env.trimSink, SOFT_SAFE * s.safeLanding);
}

/** Seconds a stamina point is worth with `need` seconds of the course left: little while it is plenty, more as it runs short. */
export function staminaPrice(c: GliderCraft, b: Body, need: number): number {
  const left = Math.max(1, b.stamina / STAMINA_UNITS);
  const share = (need * c.env.trimStamina) / left;
  const tight = clamp((share - 0.4) / 0.6, 0, 1);
  return 0.01 + 0.6 * tight * tight;
}

/** Metres between the heights a spiral's room is looked at. */
const ORBIT_STEP = 2;

/** The level velocity wanted to fly round (x, z) at `r` metres and `pace`, the way it is already going round, drawn back onto the circle. */
function orbit(b: Body, x: number, z: number, r: number, pace: number, ref: Ref): void {
  const dx = b.x - x, dz = b.z - z, d = Math.hypot(dx, dz);
  if (d < 1e-6) return;
  const ux = dx / d, uz = dz / d;
  // Round the side its velocity already goes, left or right of the spot.
  const side = ux * b.vz - uz * b.vx >= 0 ? 1 : -1;
  const tx = -uz * side, tz = ux * side;
  // Off the circle, it leans in or out, at most most of a right angle.
  const lean = clamp((d - r) / r, -1, 1) * 1.2;
  const c = Math.cos(lean), s = Math.sin(lean);
  ref.vx = (tx * c - ux * s) * pace;
  ref.vz = (tz * c - uz * s) * pace;
}

/** Whether its landing is far below for how near it is: more over it than steepShare times a glide there needs, and some. */
function steep(g: GliderState, c: GliderCraft): boolean {
  // Never less than a glide in from round the spiral needs, so it has the height to fly one.
  const b = g.body, k = GLIDER_KNOBS, need = Math.max(Math.hypot(g.tx - b.x, g.tz - b.z), (k.orbitTurns * c.env.trimSpeed) / GLIDE_TURN) / planRatio(g, c);
  return -shortOf(g, c) > (k.steepShare - 1) * need + k.steepSpare;
}

/** Whether a spiral down round its landing has room at its height: nothing built within its radius and a body more. */
function orbitRoom(c: GliderCraft, g: GliderState): boolean {
  const w = c.world;
  if (!w) return true;
  const b = g.body;
  if (g.roomX === b.x && g.roomY === b.y && g.roomZ === b.z && g.roomTx === g.tx && g.roomTz === g.tz) return g.room;
  g.roomX = b.x;
  g.roomY = b.y;
  g.roomZ = b.z;
  g.roomTx = g.tx;
  g.roomTz = g.tz;
  g.room = roomRound(w, c, g);
  return g.room;
}

function roomRound(w: CollisionWorld, c: GliderCraft, g: GliderState): boolean {
  const r = (GLIDER_KNOBS.orbitTurns * c.env.trimSpeed) / GLIDE_TURN + c.p.radius + 1, top = g.body.y + c.p.height * 0.5;
  // At its height and down to a body over the landing, every few metres.
  for (let y = g.ty + c.p.height; y <= top + 1e-6; y += Math.max(ORBIT_STEP, (top - g.ty - c.p.height) / 4 + 1e-3)) {
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      if (castWorld(w, g.tx, y, g.tz, Math.sin(a), 0, Math.cos(a), r, true) !== 0) return false;
    }
  }
  return true;
}

/** Whether coming down from `h` metres at trim would cost more stamina than it has to spare: then drops, which cost less a metre. */
function dropsNeeded(c: GliderCraft, s: BodyState, h: number): boolean {
  const env = c.env;
  return s.body.stamina / STAMINA_UNITS < (Math.max(0, h) / env.trimSink) * env.trimStamina * DESCENT_MARGIN + DESCENT_SPARE + RISK_POINTS;
}

/** Metres of hold a dive in late keeps diving by once begun, and metres before a gate it means to be down to the opening's top, to float through level. */
const LATE_SPARE = 0.3;

/** Whether a dive begun now from trim reaches a pass gate no lower than the top of its opening: glide till then, then dive. */
function lateDive(s: BodyState, aim: Aim, c: GliderCraft): boolean {
  const b = s.body, p = c.p;
  const top = aim.gy + Math.max(0, aim.hh - p.height * 0.5 - PASS_MARGIN), d = Math.hypot(aim.gx - b.x, aim.gz - b.z);
  const spare = (s.buttons & BTN_SPRINT) !== 0 ? LATE_SPARE : 0, over = b.y + p.height * 0.5 - top;
  return over > GLIDER_KNOBS.lateTop && over + spare >= diveDrop(c.env, Math.max(0, d - GLIDER_KNOBS.lateLead * c.env.diveInMetres));
}

/** Metres the body is over the height its aim wants it at: feet over a landing, its middle over a gate's line. */
function over(g: GliderState, p: MoveParams): number {
  const b = g.body;
  return g.kind === GATE_LAND ? b.y - g.ty : b.y + p.height * 0.5 - g.ty;
}

/**
 * Metres of height its speed is worth: over trim, what the float from it saves; under, what reaching trim again costs,
 * both as measured (GliderEnvelope.overK, underK). Near a landing, where it is to stop, speed is worth nothing.
 */
export function speedHeight(g: GliderState, c: GliderCraft, d: number): number {
  const b = g.body, env = c.env, v2 = b.vx * b.vx + b.vz * b.vz, trim = env.trimSpeed * env.trimSpeed;
  const e = v2 > trim ? ((v2 - trim) / env.overK) : ((v2 - trim) / env.underK) * UNDER_SHARE;
  const near = STOP_NEAR * env.flareStop;
  return g.kind === GATE_LAND || g.kind === GATE_STOP ? e * clamp((d - near) / near, 0, 1) : e;
}

/** The glide ratio a plan counts on: a share of the measured one, nearer it for a bold pilot, so it keeps less to spare. */
function planRatio(s: BodyState, c: GliderCraft): number {
  return c.env.ratio * scaled(PLAN_SHARE, s.traits.boldness, 0.97, 1.03);
}

/** Metres short of the height its aim needs from where it is, at the ratio a plan counts on (negative: to spare). */
export function shortOf(g: GliderState, c: GliderCraft): number {
  const b = g.body, p = c.p;
  const d = Math.hypot(g.tx - b.x, g.tz - b.z);
  const plan = planRatio(g, c);
  const short = d / plan - over(g, p) - speedHeight(g, c, d) - g.tol;
  if (!g.chain) return short;
  // On through the gate to the next: what the opening lets it keep, and its speed, must carry it there.
  const on = Math.hypot(g.ax - g.tx, g.az - g.tz);
  return Math.max(short, (d + on) / plan - (b.y + p.height * 0.5 + speedHeight(g, c, d) - g.ay));
}

/**
 * Seconds the body's height is worth against its aim, beyond the way at cruise the course counts: each metre short of
 * the height it needs, the time to shed what it has too much of, stamina too little to come down on, and down short of a
 * landing, nearly the whole of it.
 */
export function heightPrice(g: GliderState, c: GliderCraft): number {
  const b = g.body, p = c.p, env = c.env;
  const d = Math.hypot(g.tx - b.x, g.tz - b.z);
  if (b.grounded) {
    if (g.kind === GATE_LAND && Math.abs(b.y - g.ty) < 0.5 && d < WALK_NEAR * env.flareStop) return d / p.walkSpeed;
    return STUCK_PRICE + d / env.trimSpeed;
  }
  const margin = b.stamina / STAMINA_UNITS - descentStamina(c, g, over(g, p));
  let price = margin < RISK_POINTS ? RISK_PRICE * (RISK_POINTS - margin) : 0;
  // The course counts the height to its aim as way at cruise; a glider's sink costs it nothing.
  price -= (Math.hypot(d, g.ty - b.y - p.height * 0.5) - d) / c.cruise;
  const short = shortOf(g, c);
  if (short > 0) return price + SHORT_PRICE * short;
  const extra = -short - 2 * g.tol;
  const shed = (env.diveSink / env.diveSpeed - 1 / env.ratio) * SHED_SHARE;
  const burn = Math.max(0, extra - shed * d) / (env.trimSink * BURN_SHARE);
  if (GLIDER_KNOBS.overlap === 0 || (g.kind !== GATE_LAND && g.kind !== GATE_STOP) || (GLIDER_KNOBS.overlap === 2 && !steep(g, c))) return price + burn;
  // Over a landing with height to shed, the way there and the swing onto it are flown while shedding it, not after.
  return price + burn - Math.min(burn, d / c.cruise + swing(g, c, d));
}

/** Seconds the course counts for swinging the velocity onto the way to a landing (Course.toGo), `d` level metres off. */
function swing(g: GliderState, c: GliderCraft, d: number): number {
  if (d < 1e-6) return 0;
  const b = g.body, ux = (g.tx - b.x) / d, uz = (g.tz - b.z) / d, pace = Math.min(c.cruise, Math.sqrt(c.accel * d));
  return Math.hypot(b.vx - ux * pace, b.vz - uz * pace) / c.accel;
}

/** After a step with `buttons`: what is held, and the speed of anything struck. */
export function gliderAfter(s: BodyState, c: GliderCraft, buttons: number, vy0: number, grounded0: boolean): number {
  const b = s.body, g = s as GliderState;
  s.buttons = buttons;
  // Changes of the level speed's rate and of the view's turn, in the air, for what a look prices smoothness at.
  const level = Math.sqrt(b.vx * b.vx + b.vz * b.vz), rate = (level - g.level) / TICK_DT, turned = wrap(b.yaw - g.view) * TO_RAD / TICK_DT;
  if (!b.grounded) {
    g.paceJerk += Math.abs(rate - g.rate);
    g.viewJerk += Math.abs(turned - g.turned);
  }
  g.level = level;
  g.rate = rate;
  g.view = b.yaw;
  g.turned = turned;
  let hit = stepOut.wallInto > GRAZE ? stepOut.wallInto : 0;
  if (vy0 > 1 && b.vy === 0 && !b.grounded && vy0 > hit) hit = vy0;
  // Touching down is a contact where it is not asked for, and where it is, one harder than a soft landing.
  if (b.grounded && !grounded0 && (!s.landing || stepOut.landSpeed > softLanding(s, c))) {
    const land = stepOut.landSpeed > 0.5 ? stepOut.landSpeed : 0.5;
    if (land > hit) hit = land;
  }
  return hit;
}

/** The level velocity wanted: toward (x, z) at `pace`. */
function toward(b: Body, x: number, z: number, pace: number, ref: Ref): void {
  const dx = x - b.x, dz = z - b.z, d = Math.hypot(dx, dz);
  if (d < 1e-6) return;
  ref.vx = (dx / d) * pace;
  ref.vz = (dz / d) * pace;
}

/** Turns the level velocity wanted by `a` radians toward +x of the way (left as the yaw circle runs). */
function turnRef(ref: Ref, a: number): void {
  const c = Math.cos(a), s = Math.sin(a);
  const x = ref.vx * c + ref.vz * s, z = -ref.vx * s + ref.vz * c;
  ref.vx = x;
  ref.vz = z;
}

/** Radians off the heading past which a way wished counts as behind. */
const BEHIND = 2.5;
/**
 * Knobs the lab turns (GLIDER_KNOBS in tools/flight/glider-lab.ts): how far ahead of the heading the view looks, in
 * ticks of the step's turn (lead), and how fast it turns under way and otherwise, in turns of the step's own (under,
 * slow), on 0 for the view snapped to the way wished; the seconds a look prices each metre a second squared of change in
 * the level speed's rate (pace) and each radian a second of change in the view's turn (view); drops with the stick let
 * go (dropLet 2, 1 open only); the dive in late (late), down to the gate's top lateLead dive-ins before it; and the
 * spiral down (orbit), flown by every manoeuvre once begun, over a landing it has more than steepShare times the height a glide there needs
 * and steepSpare metres over, round it at orbitTurns times the tightest circle at trim till orbitSpare metres are left,
 * the way there counted as flown while shedding (overlap 2: only then, 1: over every landing).
 */
export const GLIDER_KNOBS = { lead: 1.15, under: 1.5, slow: 1.5, on: 1, fast: 0, pace: 0.05, view: 0.15, dropLet: 2, late: 1, lateLead: 0.6, lateTop: 0.15, orbit: 1, orbitSpare: 1, steepSpare: 3, steepShare: 3, orbitTurns: 2.5, overlap: 2 };

/** The keys toward `ref` this tick. */
export function gliderReflex(s: BodyState, ref: Ref, fair: Fair, c: GliderCraft, keys: BodyKeys): void {
  const b = s.body, mode = ref.burst, p = c.p, trim = c.env.trimSpeed;
  const want = Math.hypot(ref.vx, ref.vz), have = Math.hypot(b.vx, b.vz);
  const heading = have > 0.5 ? Math.atan2(b.vx, b.vz) : b.yaw * TO_RAD;
  let face = ref.face === ref.face ? ref.face : want > 0.3 ? Math.atan2(ref.vx, ref.vz) : heading;
  let buttons = 0;
  // Forward and sideways metres a second wished at a full stick, and whether the stick is set by the reference.
  let full = 0, side = GLIDE_SIDE, stick = -2, open = false;
  if (b.grounded) full = p.walkSpeed * (b.speedQ / 1000);
  else {
    open = b.glide !== 0;
    const wantOpen = mode !== MODE_FOLD;
    // A press toggles it; a key held from the tick before is let go first. Whether it opens is the step's to say.
    if (open !== wantOpen && b.glideGear !== 0 && (s.buttons & BTN_CROUCH) === 0) {
      buttons |= BTN_CROUCH;
      open = wantOpen;
    }
    if (!open) full = side = p.walkSpeed * (b.speedQ / 1000);
    else if (mode === MODE_FLARE || (mode === MODE_GLIDE && want < trim * (1 - FLARE_GAP) && have - want > trim * FLARE_GAP)) {
      face = heading;
      stick = mode === MODE_FLARE ? -1 : -clamp((have - want) / (trim * FLARE_SPAN), 0.25, 1);
    } else if (mode === MODE_LET_GO) {
      face = heading;
      stick = 0;
    } else if (mode === MODE_DIVE) {
      full = GLIDE_DIVE;
      buttons |= BTN_SPRINT;
    } else full = GLIDE_SPEED; // the step's stick: full forward wishes GLIDE_SPEED, whatever trim it then flies at
  }
  const v = GLIDER_KNOBS, step = GLIDE_TURN * TICK_DT, aloft = v.on !== 0 && !b.grounded;
  // Under way the velocity swings toward the view at the step's own rate, so a view a little ahead of the heading turns it
  // as fast as one snapped round to the way wished, and the view turns with the flight, not ahead of it.
  const steer = aloft && open && stick === -2 && have > Math.max(GLIDE_STEER, v.fast * trim) && want > GLIDE_STEER;
  const view = b.yaw * TO_RAD, lead = wrapAngle(view - heading), most = v.lead * step;
  if (steer) {
    let off = wrapAngle(face - heading);
    // A way wished nearly behind is turned to on the side the view already leads, not on whichever a wobble picks.
    if (Math.abs(off) > BEHIND && Math.abs(lead) > 0.25 * step && lead * off < 0) off = -off;
    face = heading + clamp(off, -most, most);
  } else if (aloft && (!open || stick > -2)) {
    // Folded the stick pushes alike every way, and set (a flare, let go) it does not steer: the view does nothing to the
    // flight, so it holds, dragged along by the heading under way.
    face = have > GLIDE_STEER ? heading + clamp(lead, -most, most) : view;
  }
  let turn = wrap(Math.round(face * YAW) - b.yaw);
  let rate = fair.turn > 0 ? fair.turn : 32768;
  if (aloft) rate = Math.min(rate, Math.max(1, Math.round((steer ? v.under : v.slow) * step * YAW)));
  turn = clamp(turn, -rate, rate);
  const yaw = (b.yaw + turn) & 0xffff;
  keys.yaw = yaw;
  keys.pitch = Math.round(clamp(ref.pitch, -1.5, 1.5) * YAW);
  let rx = ref.vx, rz = ref.vz;
  if (steer && Math.abs(wrapAngle(yaw * TO_RAD - heading)) <= most + 1e-3) {
    // The wish along the view, at the speed wished, where the view is no further from the heading than it leads.
    rx = Math.sin(yaw * TO_RAD) * want;
    rz = Math.cos(yaw * TO_RAD) * want;
  }
  if (stick > -2) {
    keys.moveX = 0;
    keys.moveZ = Math.round(stick * 127);
  } else {
    // The wish in the frame of the view: open, forward never below nothing, which would be a flare.
    const a = yaw * TO_RAD, sn = Math.sin(a), cs = Math.cos(a);
    let mz = (sn * rx + cs * rz) / Math.max(full, 1e-6), mx = (-cs * rx + sn * rz) / Math.max(side, 1e-6);
    if (mz < 0 && (open || !aloft)) mz = 0;
    const l = Math.hypot(mx, mz);
    if (l > 1) {
      mx /= l;
      mz /= l;
    }
    keys.moveX = clamp(Math.round(mx * 127), -127, 127);
    keys.moveZ = clamp(Math.round(mz * 127), -127, 127);
  }
  keys.buttons = buttons;
}

