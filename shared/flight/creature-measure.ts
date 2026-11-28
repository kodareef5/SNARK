// A flying creature's numbers as the game's own step gives them (shared/sim/character.ts, its own flight), measured by
// playing that step on a flat world of its own once for each kind's moves. The pilot copies none of them: a content pack
// that changes a species' `fly`, or a build that changes the flight's step, is flown as it is. What the step keeps to
// itself (the climb from a take-off, the descent let go, the brake, what a roll gives and costs, the wait before stamina
// comes back and the share at which a spent one may fly again) is only found so.

import { TICK_DT, TICK_RATE } from "../coords.ts";
import {
  BTN_BRAKE, BTN_JUMP, BTN_ROLL, BTN_SPRINT, Body, MF_WINDED, MODE_FLYER, MODE_WALK, STAMINA_UNITS, stepBody, type MoveParams,
} from "../sim/character.ts";
import type { CollisionWorld } from "../world/collide.ts";
import { Heightfield, TERRAIN_CELL } from "../world/heightfield.ts";
import { StructureStore } from "../world/structures.ts";

export interface CreatureEnvelope {
  /** Level metres a second flying with the stick full and with sprint held too, at the species' own speed (speedQ 1000). */
  speed: number;
  sprint: number;
  /** Metres a second squared its velocity moves toward the one it wishes, and toward none when it brakes. */
  accel: number;
  brake: number;
  /** Radians a second its facing follows the look in the air, and on the ground. */
  turn: number;
  groundTurn: number;
  /** Metres a second it climbs and dives at the steepest look, sprinting. */
  climb: number;
  dive: number;
  /** The steepest look up or down it may take, radians (a player's view stops there too). */
  pitch: number;
  /** Metres a second down once its jump is let go, settled; ticks from a hover to set down 10 m below. */
  descent: number;
  setDown: number;
  /** A take-off from standing: metres risen to the hover, and the ticks it takes to settle there. */
  rise: number;
  riseTicks: number;
  /** Metres a second it walks on the ground. */
  walk: number;
  /** Stamina units a tick flying (or hovering), and sprinting; units a roll costs, metres a second it adds, ticks between rolls. */
  fly: number;
  flySprint: number;
  roll: number;
  rollBurst: number;
  rollTicks: number;
  /** On the ground after flying: ticks before any stamina comes back, then units a tick. */
  wait: number;
  regen: number;
  /** Of its most, the share of stamina at which one spent (winded) may take off again. */
  rested: number;
}

const made = new WeakMap<MoveParams, CreatureEnvelope>();

/** The envelope of a creature's flight for a body moving by `p`, measured once and kept. */
export function creatureEnvelope(p: MoveParams): CreatureEnvelope {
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

/** 65536ths of a turn in a radian. */
const YAW = 65536 / (2 * Math.PI);
/** The steepest look a player's view takes (client/core/controls.ts), radians. */
const VIEW_PITCH = 1.5;

function measure(p: MoveParams): CreatureEnvelope {
  if (!p.flies) throw new Error("a body whose moves do not fly has no flight to measure");
  const w = flat();
  const most = 1000;
  const body = (aloft: boolean, y = 200): Body => {
    const b = new Body();
    b.x = b.z = w.hf.sizeX / 2;
    b.staminaMax = most;
    b.stamina = most * STAMINA_UNITS;
    if (aloft) {
      b.y = y;
      b.mode = MODE_FLYER;
      b.grounded = false;
    } else {
      b.y = 0;
      b.mode = MODE_WALK;
      b.grounded = true;
    }
    return b;
  };
  const step = (b: Body, buttons: number, mz = 0, yaw = 0, pitch = 0): void => stepBody(w, b, 0, mz, yaw, pitch, buttons, p, TICK_DT);
  const level = (b: Body): number => Math.sqrt(b.vx * b.vx + b.vz * b.vz);
  const run = (b: Body, ticks: number, buttons: number, mz = 0, yaw = 0, pitch = 0): void => {
    for (let t = 0; t < ticks; t++) step(b, buttons, mz, yaw, pitch);
  };
  // Level speeds, and the acceleration from a hover at rest.
  let b = body(true);
  step(b, BTN_JUMP, 127);
  const accel = level(b) / TICK_DT;
  run(b, 150, BTN_JUMP, 127);
  const speed = level(b);
  b = body(true);
  run(b, 240, BTN_JUMP | BTN_SPRINT, 127);
  const sprint = level(b);
  // The brake, from a sprint: one tick of it.
  const before = level(b);
  step(b, BTN_JUMP | BTN_BRAKE);
  const brake = (before - level(b)) / TICK_DT;
  // Climb and dive at the steepest look a view takes.
  const steep = Math.round(VIEW_PITCH * YAW);
  b = body(true);
  run(b, 240, BTN_JUMP | BTN_SPRINT, 127, 0, steep);
  const climb = b.vy;
  b = body(true, 2000);
  run(b, 240, BTN_JUMP | BTN_SPRINT, 127, 0, -steep);
  const dive = -b.vy;
  // The facing's turn in the air: one tick asked a quarter turn.
  b = body(true);
  step(b, BTN_JUMP, 0, 16384);
  const turn = (((b.yaw + 32768) & 0xffff) - 32768) / YAW * TICK_RATE;
  // Let go: the descent settled, and the ticks from 10 m up to set down.
  b = body(true);
  run(b, 60, 0);
  const descent = -b.vy;
  b = body(true, 10);
  let setDown = 0;
  for (; setDown < 600 && b.mode === MODE_FLYER; setDown++) step(b, 0);
  // A take-off from standing, jump held and no stick: the height of the hover it settles to.
  b = body(false);
  let riseTicks = 0;
  for (; riseTicks < 300; riseTicks++) {
    step(b, BTN_JUMP);
    if (riseTicks > 2 && b.mode === MODE_FLYER && Math.abs(b.vy) < 0.05) break;
  }
  const rise = b.y;
  // On the ground: walking, and its turn.
  b = body(false);
  run(b, 90, 0, 127);
  const walk = level(b);
  b = body(false);
  step(b, 0, 0, 16384);
  const groundTurn = (((b.yaw + 32768) & 0xffff) - 32768) / YAW * TICK_RATE;
  // Stamina: a tick hovering, a tick sprinting, and a roll from a hover with what it gives and how soon another comes.
  b = body(true);
  let had = b.stamina;
  step(b, BTN_JUMP);
  const fly = had - b.stamina;
  had = b.stamina;
  step(b, BTN_JUMP | BTN_SPRINT, 127);
  const flySprint = had - b.stamina;
  b = body(true);
  run(b, 150, BTN_JUMP, 127);
  had = b.stamina;
  const was = level(b);
  step(b, BTN_JUMP | BTN_ROLL, 127);
  const roll = had - b.stamina - fly, rollBurst = level(b) - was;
  let rollTicks = 1;
  for (let left = b.stamina; rollTicks < 2000; rollTicks++) {
    step(b, BTN_JUMP | BTN_ROLL, 127);
    if (left - b.stamina > fly + 0.5) break;
    left = b.stamina;
  }
  // Spent in the air: it comes down; on the ground, the wait, the regeneration and the share at which it may fly again.
  b = body(true, 1);
  b.stamina = fly;
  step(b, BTN_JUMP);
  for (let t = 0; t < 200 && b.mode === MODE_FLYER; t++) step(b, 0);
  let wait = 0;
  for (let left = b.stamina; wait < 2000; wait++) {
    step(b, 0);
    if (b.stamina > left) break;
    left = b.stamina;
  }
  const at = b.stamina;
  step(b, 0);
  const regen = b.stamina - at;
  let rested = 1;
  for (let t = 0; t < 200000 && (b.mflags & MF_WINDED) !== 0; t++) step(b, 0);
  if ((b.mflags & MF_WINDED) === 0) rested = b.stamina / (most * STAMINA_UNITS);
  const env: CreatureEnvelope = {
    speed, sprint, accel, brake, turn, groundTurn, climb, dive, pitch: VIEW_PITCH, descent, setDown, rise, riseTicks, walk,
    fly, flySprint, roll, rollBurst, rollTicks, wait, regen, rested,
  };
  if (!(speed > 0 && accel > 0 && turn > 0 && descent > 0)) throw new Error("the step gave no creature's flight to measure");
  return env;
}
