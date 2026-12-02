// The suit's numbers as the game's own step gives them, measured by playing it on a flat world of its own when a craft
// is first made for a kind's moves. The pilot copies none of them: a server that tunes the kind or the suit's settings
// (a new MoveParams, so a new envelope), or a build that changes the suit's step, is flown as it is. What the step keeps
// to itself (the tap window, the recovery between bursts, what each mode costs and gives, the boost, the coast and the
// punch) is only found so.

import { TICK_DT } from "../coords.ts";
import {
  BTN_CROUCH, BTN_JUMP, BTN_MELEE, BTN_SPRINT, Body, JET_COAST_EARNED, JET_FIST, JET_FULL_SUIT, JET_GREAVES, JET_UP, STAMINA_UNITS, stepBody,
  type MoveParams,
} from "../sim/character.ts";
import type { CollisionWorld } from "../world/collide.ts";
import { Heightfield, TERRAIN_CELL } from "../world/heightfield.ts";
import { StructureStore } from "../world/structures.ts";

/** Pitches, in radians up, a boost is measured at; the step holds an aim to the outermost. */
export const BOOST_PITCHES = [-0.85, -0.6, -0.3, 0, 0.3, 0.6, 0.85] as const;
/** Ticks the coast tables run. */
export const COAST_TICKS = 60;
/** Level speeds the coast's answer to the stick is measured at, and the sticks: let go, ahead, back, across. */
export const COAST_SPEEDS = 6;
export const STICK_NONE = 0, STICK_AHEAD = 1, STICK_BACK = 2, STICK_ACROSS = 3;
const STICKS = [[0, 0], [0, 127], [0, -127], [127, 0]] as const;
/** Ticks a stick is held for the coast's table. */
const COAST_HOLD = 12;

export interface SuitEnvelope {
  /** Level metres a second hovering with the greaves on and off, and under lift (climbing). */
  hover: number;
  hoverBare: number;
  lift: number;
  /** Metres a second a lift climbs at, and how fast a jet mode moves the vertical speed toward its target (m/s²). */
  climb: number;
  vertical: number;
  /** How fast the jet changes the level velocity, metres a second squared. */
  accel: number;
  /** The most ticks between two presses of jump that still make a burst; ticks a burst holds; the ticks of recovery after one. */
  tap: number;
  burstTicks: number;
  recovery: number;
  /** Reserve units a tick hovering or climbing, and boosting; units an up-burst and a punch take; units a tick standing fills. */
  hoverCost: number;
  boostCost: number;
  costUp: number;
  costFist: number;
  refill: number;
  /** Metres a second up an up-burst gives. */
  upSpeed: number;
  /** A punch's lunge, metres a second, by the ticks melee was held before it was let go (index 1 on); the ticks of a full wind. */
  punch: Float64Array;
  charge: number;
  /** A level boost's speed, and how fast it gets there from still, m/s². */
  boost: number;
  boostAccel: number;
  /** At each of BOOST_PITCHES aimed, the speed a boost settles at and its share upward. */
  boostSpeed: Float64Array;
  boostVy: Float64Array;
  /** Of the angle between a boost's path and its aim, the share closed in a tick. */
  boostGrip: number;
  /**
   * The coast: the level metres a second above which a body let go keeps its line. At each of `coastAt` (level speeds,
   * rising), by stick held in the frame of its way (STICK_ order, 4 a speed): a tick's change of level speed, the radians
   * its way turns toward the stick (across pushes to the left of the way), and the vertical speed it settles at.
   */
  coastFrom: number;
  coastAt: Float64Array;
  coastDv: Float64Array;
  coastTurn: Float64Array;
  coastVy: Float64Array;
  /** Let go from a level boost, and from a hover at its best: by tick, metres along and metres down, and the level speed. */
  coastFar: Float64Array;
  coastDrop: Float64Array;
  coastSpeed: Float64Array;
  /**
   * A long coast let go level, by tick for GLIDE_TICKS: from above a boost's speed (`fast`) and from just over where a coast
   * begins (`slow`), both settling into the steady glide; metres along, metres down, and the level speed.
   */
  glideFast: Glide;
  glideSlow: Glide;
  /**
   * A climb on a coast: jump held while it coasts keeps its level speed but for the coast's drag and climbs at a lift's
   * rate, and a boost tops the speed up again (between CYCLE_LOW and CYCLE_HIGH of the boost's). Its mean level speed and
   * climb, metres a second, and the reserve units it takes a second.
   */
  cycle: { level: number; vy: number; cost: number };
  /** The same held level: the coast let go between the boosts, and jump held only once it has sunk. */
  pump: { level: number; vy: number; cost: number };
  hoverCoastFar: Float64Array;
  hoverCoastDrop: Float64Array;
  /** The body's gravity, metres a second squared, as its moves give it. */
  gravity: number;
  /** A kite carried with the suit on, opened from a hover at cruise; null where the step opens none. */
  kite: KiteEnvelope | null;
}

/** A coast by tick from its letting go: metres along, metres down, level metres a second. */
export interface Glide {
  far: Float64Array;
  drop: Float64Array;
  speed: Float64Array;
}

/** Ticks the long coast tables run. */
export const GLIDE_TICKS = 150;
/** Of a level boost's speed, where a climb on a coast boosts again, and where that boost lets go to climb on. */
export const CYCLE_LOW = 0.75, CYCLE_HIGH = 0.93;
/** Ticks a climb on a coast is measured over. */
const CYCLE_TICKS = 150;

/** What a kite does for a body in the suit, as the step gives it. */
export interface KiteEnvelope {
  /** Level and down metres a second at trim, and level metres a second slipping sideways with the stick full across. */
  speed: number;
  sink: number;
  side: number;
  /** A dive's level and down metres a second. */
  dive: number;
  diveSink: number;
  /** Stamina points a second at trim. */
  stamina: number;
  /** Metres a second squared a full flare slows it from trim, and the metres it goes before it is still. */
  flare: number;
  flareStop: number;
  /** Radians a second its velocity swings toward a view turned square to it. */
  turn: number;
  /** From still to trim: the metres it goes and the height it loses. */
  stillMetres: number;
  stillDrop: number;
  /** Ticks from a press of jump at trim till the jet holds it level in a hover. */
  fold: number;
}

const made = new WeakMap<MoveParams, SuitEnvelope>();

/** The envelope of the suit for a body moving by `p`, measured once and kept. */
export function suitEnvelope(p: MoveParams): SuitEnvelope {
  let env = made.get(p);
  if (!env) made.set(p, (env = measure(p)));
  return env;
}

/** Flat ground of 8 by 8 chunks with nothing built: room for seconds of boost from its middle. */
function flat(): CollisionWorld {
  const dims = { chunksX: 8, chunksZ: 8 };
  const hf = new Heightfield(dims, TERRAIN_CELL, -32, 1 / 256);
  for (let j = 0; j < hf.nz; j++) for (let i = 0; i < hf.nx; i++) hf.setSample(i, j, 0);
  const none = new Float32Array(1);
  return { hf, structs: new StructureStore(dims, none, none, none) };
}

/** Metres up a body is measured at: a dive of seconds stays clear of the ground. */
const UP = 200;
const TO_UNITS = 65536 / (2 * Math.PI);
/** Ticks of boost after which it has settled, well inside a full reserve. */
const BOOST_TICKS = 75;

function measure(p: MoveParams): SuitEnvelope {
  const w = flat();
  const aloft = (gear = JET_FULL_SUIT): Body => {
    const b = new Body();
    b.x = w.hf.sizeX / 2;
    b.z = w.hf.sizeZ / 4;
    b.y = UP;
    b.jetGear = gear;
    return b;
  };
  const step = (b: Body, buttons: number, mz = 0, mx = 0, pitch = 0, yaw = 0): void => stepBody(w, b, mx, mz, yaw, pitch, buttons, p, TICK_DT);
  const level = (b: Body): number => Math.sqrt(b.vx * b.vx + b.vz * b.vz);
  const speed = (b: Body): number => Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
  const settle = (b: Body, buttons: number, mz = 0): void => {
    for (let t = 0; t < 90; t++) step(b, buttons, mz);
  };
  // Level speeds, and the jet's level acceleration from a hover at rest. Shift pressed in the air arms the boost.
  let b = aloft();
  settle(b, BTN_JUMP | BTN_SPRINT);
  let spent = b.jetSpent;
  step(b, BTN_JUMP | BTN_SPRINT, 127);
  const hoverCost = b.jetSpent - spent;
  const accel = level(b) / TICK_DT;
  settle(b, BTN_JUMP | BTN_SPRINT, 127);
  const hover = level(b);
  // Let go at the hover's best, it coasts or falls.
  const hoverCoastFar = new Float64Array(COAST_TICKS), hoverCoastDrop = new Float64Array(COAST_TICKS);
  const hz = b.z, hy = b.y;
  for (let t = 0; t < COAST_TICKS; t++) {
    step(b, 0);
    hoverCoastFar[t] = b.z - hz;
    hoverCoastDrop[t] = hy - b.y;
  }
  b = aloft(JET_FULL_SUIT & ~JET_GREAVES);
  settle(b, BTN_JUMP | BTN_SPRINT, 127);
  const hoverBare = level(b);
  b = aloft();
  settle(b, BTN_JUMP, 127);
  const lift = level(b), climb = b.vy;
  // The vertical rate: from a hover at rest, one tick of lift.
  b = aloft();
  settle(b, BTN_JUMP | BTN_SPRINT);
  step(b, BTN_JUMP);
  const vertical = b.vy / TICK_DT;
  // The tap window: the widest gap between two presses of jump, Shift up, that is still a burst.
  let tap = 0;
  for (let gap = 1; gap <= 40; gap++) {
    b = aloft();
    settle(b, BTN_JUMP | BTN_SPRINT);
    step(b, 0);
    step(b, BTN_JUMP);
    for (let t = 1; t < gap; t++) step(b, 0);
    step(b, BTN_JUMP);
    if (b.jetThrust >= JET_UP) tap = gap;
    else if (tap > 0) break;
  }
  // A burst up: what it costs and gives, how long it holds, and the recovery it leaves.
  b = aloft();
  settle(b, BTN_JUMP | BTN_SPRINT);
  step(b, 0);
  step(b, BTN_JUMP);
  step(b, 0);
  spent = b.jetSpent;
  step(b, BTN_JUMP);
  const costUp = b.jetSpent - spent, upSpeed = b.vy, recovery = b.jetRecovery;
  let burstTicks = 1;
  while (burstTicks < 60) {
    step(b, BTN_JUMP);
    if (b.jetThrust < JET_UP) break;
    burstTicks++;
  }
  // The punch from a hover at rest, aimed level: melee held for `held` ticks, then let go.
  const punchOf = (held: number): { speed: number; cost: number } => {
    const f = aloft();
    settle(f, BTN_JUMP | BTN_SPRINT);
    for (let t = 0; t < held; t++) step(f, BTN_JUMP | BTN_SPRINT | BTN_MELEE);
    const before = f.jetSpent;
    step(f, BTN_JUMP | BTN_SPRINT);
    return f.jetThrust === JET_FIST ? { speed: speed(f), cost: f.jetSpent - before } : { speed: 0, cost: 0 };
  };
  const speeds: number[] = [0];
  const first = punchOf(1);
  for (let held = 1; held <= 120; held++) {
    const got = held === 1 ? first : punchOf(held);
    speeds.push(got.speed);
    if (held > 1 && got.speed <= speeds[held - 1]! + 1e-6) break;
  }
  // The last held tick added nothing: the wind was full a tick before.
  const charge = Math.max(1, speeds.length - 2);
  const punch = Float64Array.from(speeds.slice(0, charge + 1));
  const costFist = first.cost;
  // A boost from a hover at rest: its speed, cost and pickup, then let go along its line.
  const boosted = (pitch: number, ticks: number): Body => {
    const f = aloft();
    for (let t = 0; t < 30; t++) step(f, BTN_JUMP | BTN_SPRINT);
    for (let t = 0; t < ticks; t++) step(f, BTN_SPRINT, 127, 0, Math.round(pitch * TO_UNITS));
    return f;
  };
  b = boosted(0, 1);
  const boostAccel = speed(b) / TICK_DT;
  spent = b.jetSpent;
  step(b, BTN_SPRINT, 127);
  const boostCost = b.jetSpent - spent;
  const boostSpeed = new Float64Array(BOOST_PITCHES.length), boostVy = new Float64Array(BOOST_PITCHES.length);
  BOOST_PITCHES.forEach((pitch, i) => {
    const f = boosted(pitch, BOOST_TICKS);
    boostSpeed[i] = speed(f);
    boostVy[i] = f.vy;
  });
  b = boosted(0, BOOST_TICKS);
  const boost = level(b);
  // How hard its path follows an aim a little off it.
  const off = 0.2;
  const g = boosted(0, BOOST_TICKS);
  step(g, BTN_SPRINT, 127, 0, 0, Math.round(off * TO_UNITS));
  const boostGrip = Math.atan2(g.vx, g.vz) / off;
  // Let go at a level boost's speed: the coast's line by tick, its drag and its sink.
  const coastFar = new Float64Array(COAST_TICKS), coastDrop = new Float64Array(COAST_TICKS), coastSpeed = new Float64Array(COAST_TICKS);
  const cz = b.z, cy = b.y;
  for (let t = 0; t < COAST_TICKS; t++) {
    step(b, 0);
    coastFar[t] = b.z - cz;
    coastDrop[t] = cy - b.y;
    coastSpeed[t] = level(b);
  }
  // Where a body let go no longer falls as it would: from a fast fall at a level speed, a tick's fall unlike free fall's.
  let coastFrom = Infinity;
  for (let v = 0; v <= boost + 1e-6; v += 0.1) {
    const f = aloft();
    f.vz = v;
    f.vy = -40;
    // Its speed as the suit's own thrust gave it, which a coast needs.
    f.jetCoast = JET_COAST_EARNED;
    step(f, 0);
    if (Math.abs(f.vy - (-40 - p.gravity * TICK_DT)) > 0.01 * p.gravity * TICK_DT) {
      coastFrom = v;
      break;
    }
  }
  // A long coast let go level at `v`, its speed the suit's own thrust gave.
  const glide = (v: number): Glide => {
    const f = aloft();
    f.y = UP * 2;
    f.vz = v;
    f.jetCoast = JET_COAST_EARNED;
    const far = new Float64Array(GLIDE_TICKS), drop = new Float64Array(GLIDE_TICKS), speed = new Float64Array(GLIDE_TICKS);
    const z0 = f.z, y0 = f.y;
    for (let t = 0; t < GLIDE_TICKS; t++) {
      step(f, 0);
      far[t] = f.z - z0;
      drop[t] = y0 - f.y;
      speed[t] = level(f);
    }
    return { far, drop, speed };
  };
  // Boosts and climbs on a coast in turn, from a level boost.
  const cycled = (lift: boolean): { level: number; vy: number; cost: number } => {
    const f = boosted(0, BOOST_TICKS);
    // Measured on a full reserve.
    f.jetSpent = 0;
    const z0 = f.z, y0 = f.y;
    let boosting = false;
    for (let t = 0; t < CYCLE_TICKS; t++) {
      const v = level(f);
      if (boosting && v >= CYCLE_HIGH * boost) boosting = false;
      else if (!boosting && v < CYCLE_LOW * boost) boosting = true;
      if (boosting) step(f, BTN_SPRINT, 127);
      // Held level, it climbs on the jet only once under where it began.
      else step(f, lift || f.y < y0 ? BTN_JUMP : 0);
    }
    const s = CYCLE_TICKS * TICK_DT;
    return { level: (f.z - z0) / s, vy: (f.y - y0) / s, cost: f.jetSpent / s };
  };
  // The coast's answer to the stick, from a coast of a third of a second at each speed.
  const coastAt = new Float64Array(COAST_SPEEDS), coastDv = new Float64Array(COAST_SPEEDS * 4), coastTurn = new Float64Array(COAST_SPEEDS * 4), coastVy = new Float64Array(COAST_SPEEDS * 4);
  const top = boost * 1.2, low = Math.min(coastFrom * 1.1, top);
  const settled = new Body(), f = new Body();
  for (let i = 0; i < COAST_SPEEDS; i++) {
    settled.copy(aloft());
    settled.vz = low + ((top - low) * i) / (COAST_SPEEDS - 1) + 1;
    settled.jetCoast = JET_COAST_EARNED;
    for (let t = 0; t < 10; t++) step(settled, 0);
    const v0 = level(settled);
    coastAt[i] = v0;
    STICKS.forEach(([mx, mz], k) => {
      // Held for COAST_HOLD ticks: the mean a tick of its change of speed and of heading, and the climb it ends at.
      f.copy(settled);
      for (let t = 0; t < COAST_HOLD; t++) step(f, 0, mz, mx);
      const ux = settled.vx / v0, uz = settled.vz / v0;
      coastDv[i * 4 + k] = (level(f) - v0) / COAST_HOLD;
      // Toward the left of the way, where the across stick pushes with the view along it.
      coastTurn[i * 4 + k] = Math.atan2(f.vx * -uz + f.vz * ux, f.vx * ux + f.vz * uz) / COAST_HOLD;
      coastVy[i * 4 + k] = f.vy;
    });
  }
  // Standing on the ground in the whole suit, what a tick fills.
  b = aloft();
  b.y = 0;
  b.jetSpent = 30000;
  step(b, 0);
  step(b, 0);
  spent = b.jetSpent;
  step(b, 0);
  const refill = spent - b.jetSpent;
  const env: SuitEnvelope = {
    hover, hoverBare, lift, climb, vertical, accel, tap, burstTicks, recovery, hoverCost, boostCost, costUp, costFist, refill, upSpeed, punch, charge,
    boost, boostAccel, boostSpeed, boostVy, boostGrip, coastFrom, coastAt, coastDv, coastTurn, coastVy,
    coastFar, coastDrop, coastSpeed, glideFast: glide(boost * 1.2), glideSlow: glide(coastAt[0]!), cycle: cycled(true), pump: cycled(false), hoverCoastFar, hoverCoastDrop, gravity: p.gravity, kite: kiteOf(w, p),
  };
  // A suit that measured as no jet at all is a body whose moves the step will not fly.
  if (!(hover > 0 && climb > 0 && tap > 0 && hoverCost > 0 && refill > 0)) throw new Error("the suit's step gave no flight to measure");
  return env;
}

/** The boost's settled speed and climb at `pitch` radians up, between the pitches measured. */
export function boostAt(env: SuitEnvelope, pitch: number, out: { speed: number; vy: number }): void {
  const n = BOOST_PITCHES.length;
  if (pitch <= BOOST_PITCHES[0]) {
    out.speed = env.boostSpeed[0]!;
    out.vy = env.boostVy[0]!;
    return;
  }
  for (let i = 1; i < n; i++) {
    if (pitch <= BOOST_PITCHES[i]! || i === n - 1) {
      const lo = BOOST_PITCHES[i - 1]!, hi = BOOST_PITCHES[i]!, k = Math.min(1, (pitch - lo) / (hi - lo));
      out.speed = env.boostSpeed[i - 1]! + (env.boostSpeed[i]! - env.boostSpeed[i - 1]!) * k;
      out.vy = env.boostVy[i - 1]! + (env.boostVy[i]! - env.boostVy[i - 1]!) * k;
      return;
    }
  }
}

/** The kite with the suit on: opened by a press of crouch from a hover, flown at trim, dived, flared, turned and folded. */
function kiteOf(w: CollisionWorld, p: MoveParams): KiteEnvelope | null {
  const kited = (): Body => {
    const b = new Body();
    b.x = w.hf.sizeX / 2;
    b.z = w.hf.sizeZ / 4;
    b.y = UP;
    b.jetGear = JET_FULL_SUIT;
    b.glideGear = 1;
    b.stamina = b.staminaMax * STAMINA_UNITS;
    return b;
  };
  const step = (b: Body, buttons: number, mz = 0, mx = 0, yaw = 0): void => stepBody(w, b, mx, mz, yaw, 0, buttons, p, TICK_DT);
  const level = (b: Body): number => Math.sqrt(b.vx * b.vx + b.vz * b.vz);
  /** At trim from a hover at cruise, `ticks` after the press. */
  const trimmed = (ticks: number, mz = 127): Body => {
    const b = kited();
    for (let t = 0; t < 90; t++) step(b, BTN_JUMP | BTN_SPRINT, 127);
    step(b, BTN_CROUCH, mz);
    for (let t = 0; t < ticks; t++) step(b, 0, mz);
    return b;
  };
  let b = trimmed(45);
  if (b.glide === 0) return null;
  const speed = level(b), sink = -b.vy;
  let s0 = b.stamina;
  for (let t = 0; t < 30; t++) step(b, 0, 127);
  const stamina = (s0 - b.stamina) / STAMINA_UNITS;
  b = trimmed(45, 0);
  for (let t = 0; t < 60; t++) step(b, 0, 0, 127);
  const side = level(b);
  b = trimmed(45);
  for (let t = 0; t < 60; t++) step(b, BTN_SPRINT, 127);
  const dive = level(b), diveSink = -b.vy;
  b = trimmed(45);
  let z0 = b.z, n = 0;
  while (level(b) > 0.05 && n < 300) {
    step(b, 0, -127);
    n++;
  }
  const flare = speed / Math.max(TICK_DT, n * TICK_DT), flareStop = b.z - z0;
  b = trimmed(45);
  step(b, 0, 127, 0, 16384);
  const turn = Math.atan2(b.vx, b.vz) / TICK_DT;
  // From still: a hover at rest, then open with the stick forward.
  b = kited();
  for (let t = 0; t < 90; t++) step(b, BTN_JUMP | BTN_SPRINT);
  step(b, BTN_CROUCH, 127);
  z0 = b.z;
  const y0 = b.y;
  for (n = 0; level(b) < speed - 1e-3 && n < 300; n++) step(b, 0, 127);
  const stillMetres = b.z - z0, stillDrop = y0 - b.y;
  b = trimmed(45);
  for (n = 1, step(b, BTN_JUMP | BTN_SPRINT, 127); b.vy < 0 && n < 60; n++) step(b, BTN_JUMP | BTN_SPRINT, 127);
  return { speed, sink, side, dive, diveSink, stamina, flare, flareStop, turn, stillMetres, stillDrop, fold: n };
}

