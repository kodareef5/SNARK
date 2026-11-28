// The frond glider's envelope for a kind's moves, measured by flying a body through the game's own step on a world of
// nothing but air, once for each MoveParams. The glider's pilot (shared/flight/glider.ts) plans by these numbers, so a
// server that changes how a kind moves (its gravity, its pace) is flown as it now flies, not as it flew when the pilot
// was written. tools/flight/glider-envelope.ts prints the fuller set for a person to read.

import { TICK_DT, TICK_RATE } from "../coords.ts";
import { BTN_CROUCH, BTN_SPRINT, Body, STAMINA_UNITS, stepBody, type MoveParams } from "../sim/character.ts";
import { Heightfield, TERRAIN_CELL } from "../world/heightfield.ts";
import { StructureStore } from "../world/structures.ts";
import type { CollisionWorld } from "../world/collide.ts";

/** In trim's sink: the fall speed a drop folds down to before it opens, and the one it brakes back to before it folds again. */
export const DROP_TOP = 4.4, DROP_BOTTOM = 1.5;

/** Whether a drop has the glider folded this tick: folded until it falls at `top`, open until it is braked to `bottom`. */
export function dropFolds(b: Body, top: number, bottom: number): boolean {
  return b.glide === 0 ? -b.vy < top : -b.vy <= bottom;
}

export interface GliderEnvelope {
  /** Metres a second level and down at trim, and metres forward for each metre lost. */
  trimSpeed: number;
  trimSink: number;
  ratio: number;
  /** From still to trim: the metres it goes and the height it loses. */
  stillMetres: number;
  stillDrop: number;
  /** Metres a second squared a full flare slows it from trim, and the metres it goes before it is still. */
  flareDecel: number;
  flareStop: number;
  /** A dive's steady speed and sink, and from trim to it: the metres it goes and the height it loses. */
  diveSpeed: number;
  diveSink: number;
  diveInMetres: number;
  diveInDrop: number;
  /** Speed as height: metres saved for each m²/s² over trim (the float), and lost for each under it (reaching trim again). */
  overK: number;
  underK: number;
  /** Stamina points a second at trim. */
  trimStamina: number;
  /** Over and over in drops: metres lost a second, stamina points a metre, and metres one fold and reopening loses. */
  dropRate: number;
  dropStamina: number;
  dropMetres: number;
}

const DIMS = { chunksX: 8, chunksZ: 8 };
/** Metres up the measuring body flies, far over the measuring world's ground. */
const HIGH = 3000;

let air: CollisionWorld | null = null;
const measured = new WeakMap<MoveParams, GliderEnvelope>();

function airWorld(): CollisionWorld {
  if (!air) air = { hf: new Heightfield(DIMS, TERRAIN_CELL, -32, 1 / 256), structs: new StructureStore(DIMS, new Float32Array(0), new Float32Array(0), new Float32Array(0)) };
  return air;
}

/** The envelope of a glider flown with moves `p`, measured once. */
export function gliderEnvelope(p: MoveParams): GliderEnvelope {
  let e = measured.get(p);
  if (!e) measured.set(p, (e = measure(p)));
  return e;
}

function measure(p: MoveParams): GliderEnvelope {
  const w = airWorld();
  const fresh = (): Body => {
    const b = new Body();
    b.x = w.hf.sizeX / 2;
    b.z = 20;
    b.y = HIGH;
    b.grounded = false;
    b.glideGear = 1;
    b.staminaMax = 1000;
    b.stamina = 1000 * STAMINA_UNITS;
    return b;
  };
  const run = (b: Body, ticks: number, mz: number, buttons = 0, until?: (b: Body) => boolean): number => {
    for (let t = 0; t < ticks; t++) {
      stepBody(w, b, 0, mz, 0, 0, buttons, p, TICK_DT);
      if (until?.(b)) return t + 1;
    }
    return ticks;
  };
  const level = (b: Body): number => Math.hypot(b.vx, b.vz);
  const open = (b: Body, mz: number): void => {
    run(b, 1, mz, BTN_CROUCH);
    run(b, 1, mz);
  };
  // Trim, and what reaching it from still costs against a trim over the same way.
  let b = fresh();
  open(b, 127);
  run(b, 3 * TICK_RATE, 127);
  const trimSpeed = level(b), trimSink = -b.vy, ratio = trimSpeed / trimSink;
  b = fresh();
  open(b, 127);
  let y0 = b.y, z0 = b.z;
  run(b, 6 * TICK_RATE, 127, 0, (b) => level(b) >= trimSpeed - 1e-3);
  const stillMetres = b.z - z0, stillDrop = y0 - b.y;
  const underK = (trimSpeed * trimSpeed) / Math.max(1e-3, y0 - b.y - (b.z - z0) / ratio);
  // A flare from trim.
  b = fresh();
  open(b, 127);
  run(b, 3 * TICK_RATE, 127);
  z0 = b.z;
  const stopTicks = run(b, 6 * TICK_RATE, -127, 0, (b) => level(b) < 0.05);
  const flareDecel = trimSpeed / (stopTicks * TICK_DT), flareStop = b.z - z0;
  // A dive held, then let go to float back to trim: what the float saves against a trim over the same way.
  b = fresh();
  open(b, 127);
  run(b, 3 * TICK_RATE, 127);
  run(b, 4 * TICK_RATE, 127, BTN_SPRINT);
  const diveSpeed = level(b), diveSink = -b.vy;
  y0 = b.y;
  z0 = b.z;
  run(b, 6 * TICK_RATE, 127, 0, (b) => level(b) <= trimSpeed * 1.005);
  const overK0 = (b.z - z0) / ratio - (y0 - b.y);
  // From trim into a dive, till it is all but at the dive's speed.
  const c = fresh();
  open(c, 127);
  run(c, 3 * TICK_RATE, 127);
  const cy = c.y, cz = c.z;
  run(c, 6 * TICK_RATE, 127, BTN_SPRINT, (c) => level(c) >= diveSpeed - 0.1);
  const diveInMetres = c.z - cz, diveInDrop = cy - c.y;
  const overK = (diveSpeed * diveSpeed - trimSpeed * trimSpeed) / Math.max(1e-3, overK0);
  // Stamina at trim.
  b = fresh();
  open(b, 127);
  run(b, TICK_RATE, 127);
  const s0 = b.stamina;
  run(b, 2 * TICK_RATE, 127);
  const trimStamina = (s0 - b.stamina) / STAMINA_UNITS / 2;
  const d = dropsAt(p, DROP_TOP * trimSink, DROP_BOTTOM * trimSink);
  return {
    trimSpeed, trimSink, ratio, stillMetres, stillDrop, flareDecel, flareStop, diveSpeed, diveSink, diveInMetres, diveInDrop, overK, underK, trimStamina,
    dropRate: d.rate, dropStamina: d.stamina, dropMetres: d.metres,
  };
}

/** Metres a dive from trim loses over `d` level metres. */
export function diveDrop(env: GliderEnvelope, d: number): number {
  return d <= env.diveInMetres ? (d * env.diveInDrop) / env.diveInMetres : env.diveInDrop + ((d - env.diveInMetres) * env.diveSink) / env.diveSpeed;
}

/** Level metres a glide from still reaches from `h` metres up. */
export function reachOf(env: GliderEnvelope, h: number): number {
  return h <= env.stillDrop ? (h * env.stillMetres) / env.stillDrop : env.stillMetres + (h - env.stillDrop) * env.ratio;
}

/** Metres up a glide from still needs to reach `d` level metres off: the inverse of `reachOf`. */
export function heightFor(env: GliderEnvelope, d: number): number {
  return d <= env.stillMetres ? (d * env.stillDrop) / env.stillMetres : env.stillDrop + (d - env.stillMetres) / env.ratio;
}

export interface Drops {
  /** Metres lost a second, stamina points a metre, and metres one fold and reopening loses. */
  rate: number;
  stamina: number;
  metres: number;
}

const drops = new WeakMap<MoveParams, Map<number, Drops>>();

/** Drops over and over from trim with moves `p`, folding to `top` and braking to `bottom` metres a second, measured once. */
export function dropsAt(p: MoveParams, top: number, bottom: number): Drops {
  let byTop = drops.get(p);
  if (!byTop) drops.set(p, (byTop = new Map()));
  const key = Math.round(top * 100) * 10000 + Math.round(bottom * 100);
  let d = byTop.get(key);
  if (!d) byTop.set(key, (d = measureDrops(p, top, bottom)));
  return d;
}

function measureDrops(p: MoveParams, top: number, bottom: number): Drops {
  const w = airWorld(), b = new Body();
  b.x = w.hf.sizeX / 2;
  b.z = 20;
  b.y = HIGH;
  b.grounded = false;
  b.glideGear = 1;
  b.staminaMax = 1000;
  b.stamina = 1000 * STAMINA_UNITS;
  stepBody(w, b, 0, 127, 0, 0, BTN_CROUCH, p, TICK_DT);
  for (let t = 0; t < 3 * TICK_RATE; t++) stepBody(w, b, 0, 127, 0, 0, 0, p, TICK_DT);
  const y0 = b.y, s0 = b.stamina;
  // As the drop manoeuvre presses them: a press of crouch each time the rule changes its mind, let go the tick after.
  let held = true, cycles = 0, ticks = 0;
  for (; ticks < 20 * TICK_RATE && cycles < 6; ticks++) {
    const press: boolean = !held && dropFolds(b, top, bottom) === (b.glide !== 0);
    if (press && b.glide === 0) cycles++;
    stepBody(w, b, 0, 127, 0, 0, press ? BTN_CROUCH : 0, p, TICK_DT);
    held = press;
  }
  const dropped = y0 - b.y;
  return { rate: dropped / (ticks / TICK_RATE), stamina: (s0 - b.stamina) / STAMINA_UNITS / Math.max(1e-3, dropped), metres: dropped / Math.max(1, cycles) };
}
