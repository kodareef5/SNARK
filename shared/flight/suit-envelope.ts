// The suit's numbers as the game's own step gives them, measured by playing it on a flat world of its own when a craft
// is first made for a kind's moves. The pilot copies none of them: a server that tunes the kind, or a build that changes
// the suit's step, is flown as it is. What the step keeps to itself (the tap window, the recovery between bursts, what
// each burst costs and gives, the jet's speeds and rates) is only found so.

import { TICK_DT } from "../coords.ts";
import {
  BTN_CROUCH, BTN_JUMP, BTN_MELEE, BTN_SPRINT, Body, JET_FULL_SUIT, JET_GREAVES, JET_UP, STAMINA_UNITS, stepBody, type MoveParams,
} from "../sim/character.ts";
import type { CollisionWorld } from "../world/collide.ts";
import { Heightfield, TERRAIN_CELL } from "../world/heightfield.ts";
import { StructureStore } from "../world/structures.ts";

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
  /** The most ticks between two presses that still make a burst; ticks a burst holds; the ticks of recovery after one. */
  tap: number;
  burstTicks: number;
  recovery: number;
  /** Reserve ticks each burst costs, and the speed it gives. */
  costUp: number;
  costDash: number;
  costFist: number;
  upSpeed: number;
  dashSpeed: number;
  fistSpeed: number;
  /** The body's gravity, metres a second squared, as its moves give it. */
  gravity: number;
  /** A kite carried with the suit on, opened from a hover at cruise; null where the step opens none. */
  kite: KiteEnvelope | null;
}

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

/** Flat ground of 2 by 2 chunks with nothing built. */
function flat(): CollisionWorld {
  const dims = { chunksX: 2, chunksZ: 2 };
  const hf = new Heightfield(dims, TERRAIN_CELL, -32, 1 / 256);
  for (let j = 0; j < hf.nz; j++) for (let i = 0; i < hf.nx; i++) hf.setSample(i, j, 0);
  const none = new Float32Array(1);
  return { hf, structs: new StructureStore(dims, none, none, none) };
}

function measure(p: MoveParams): SuitEnvelope {
  const w = flat();
  const aloft = (gear = JET_FULL_SUIT): Body => {
    const b = new Body();
    b.x = b.z = w.hf.sizeX / 2;
    b.y = 60;
    b.jetGear = gear;
    return b;
  };
  const step = (b: Body, buttons: number, mz = 0, mx = 0, pitch = 0): void => stepBody(w, b, mx, mz, 0, pitch, buttons, p, TICK_DT);
  const level = (b: Body): number => Math.sqrt(b.vx * b.vx + b.vz * b.vz);
  const settle = (b: Body, buttons: number, mz = 0): void => {
    for (let t = 0; t < 90; t++) step(b, buttons, mz);
  };
  // Level speeds, and the jet's level acceleration from a hover at rest.
  let b = aloft();
  settle(b, BTN_JUMP | BTN_SPRINT);
  step(b, BTN_JUMP | BTN_SPRINT, 127);
  const accel = level(b) / TICK_DT;
  settle(b, BTN_JUMP | BTN_SPRINT, 127);
  const hover = level(b);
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
  // The tap window: the widest gap between two jump presses that is still a burst.
  let tap = 0;
  for (let gap = 1; gap <= 40; gap++) {
    b = aloft();
    settle(b, BTN_JUMP | BTN_SPRINT);
    step(b, BTN_SPRINT);
    step(b, BTN_JUMP | BTN_SPRINT);
    for (let t = 1; t < gap; t++) step(b, BTN_SPRINT);
    step(b, BTN_JUMP | BTN_SPRINT);
    if (b.jetThrust >= JET_UP) tap = gap;
    else if (tap > 0) break;
  }
  // A burst up: what it costs and gives, how long it holds, and the recovery it leaves.
  b = aloft();
  settle(b, BTN_JUMP | BTN_SPRINT);
  step(b, BTN_SPRINT);
  step(b, BTN_JUMP | BTN_SPRINT);
  step(b, BTN_SPRINT);
  let spent = b.jetSpent;
  step(b, BTN_JUMP | BTN_SPRINT);
  const costUp = b.jetSpent - spent, upSpeed = b.vy, recovery = b.jetRecovery;
  let burstTicks = 1;
  while (burstTicks < 60) {
    step(b, BTN_JUMP | BTN_SPRINT);
    if (b.jetThrust < JET_UP) break;
    burstTicks++;
  }
  // A dash from a hover at cruise: sprint let go and pressed twice.
  b = aloft();
  settle(b, BTN_JUMP | BTN_SPRINT, 127);
  step(b, BTN_JUMP, 127);
  step(b, BTN_JUMP | BTN_SPRINT, 127);
  step(b, BTN_JUMP, 127);
  spent = b.jetSpent;
  step(b, BTN_JUMP | BTN_SPRINT, 127);
  const costDash = b.jetSpent - spent, dashSpeed = level(b);
  // The fist from a hover at rest, aimed level.
  b = aloft();
  settle(b, BTN_JUMP | BTN_SPRINT);
  spent = b.jetSpent;
  step(b, BTN_JUMP | BTN_SPRINT | BTN_MELEE);
  const costFist = b.jetSpent - spent, fistSpeed = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
  const env: SuitEnvelope = { hover, hoverBare, lift, climb, vertical, accel, tap, burstTicks, recovery, costUp, costDash, costFist, upSpeed, dashSpeed, fistSpeed, gravity: p.gravity, kite: kiteOf(w, p) };
  // A suit that measured as no jet at all is a body whose moves the step will not fly.
  if (!(hover > 0 && climb > 0 && tap > 0)) throw new Error("the suit's step gave no flight to measure");
  return env;
}

/** The kite with the suit on: opened by a press of crouch from a hover, flown at trim, dived, flared, turned and folded. */
function kiteOf(w: CollisionWorld, p: MoveParams): KiteEnvelope | null {
  const kited = (): Body => {
    const b = new Body();
    b.x = b.z = w.hf.sizeX / 2;
    b.y = 60;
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
