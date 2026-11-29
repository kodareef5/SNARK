// What the frond glider does with a player's keys, measured on flat ground with the game's own step: the numbers the
// glider's pilot (shared/flight/glider.ts) and its scenes rest on. `bun tools/flight/glider-envelope.ts` prints them;
// `--cost` adds what one step costs.

import { TICK_DT, TICK_RATE } from "../../shared/coords.ts";
import { BTN_CROUCH, BTN_SPRINT, Body, STAMINA_UNITS, stepBody, stepOut, type MoveParams } from "../../shared/sim/character.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { lab } from "../decide/world.ts";

export const SPECIES = "core:civilian";

type Keys = { mx?: number; mz?: number; yaw?: number; buttons?: number };

const r2 = (v: number): number => Math.round(v * 100) / 100;
const level = (b: Body): number => Math.hypot(b.vx, b.vz);

/** A body carrying a frond glider, `y` metres over flat ground, still, its glider folded. */
export function carrier(w: CollisionWorld, y: number): Body {
  const b = new Body();
  b.x = w.hf.sizeX / 2;
  b.z = 20;
  b.y = w.hf.heightAt(b.x, b.z) + y;
  b.grounded = y <= 0;
  b.glideGear = 1;
  return b;
}

function run(w: CollisionWorld, p: MoveParams, b: Body, ticks: number, keys: (t: number, b: Body) => Keys, each?: (t: number, b: Body) => boolean | void): number {
  for (let t = 0; t < ticks; t++) {
    const k = keys(t, b);
    stepBody(w, b, k.mx ?? 0, k.mz ?? 0, k.yaw ?? 0, 0, k.buttons ?? 0, p, TICK_DT);
    if (each?.(t, b) === true) return t + 1;
  }
  return ticks;
}

/** A press of crouch: down a tick, then up. */
function press(w: CollisionWorld, p: MoveParams, b: Body, mz = 0): void {
  run(w, p, b, 1, () => ({ buttons: BTN_CROUCH, mz }));
  run(w, p, b, 1, () => ({ mz }));
}

/** Open and flown at trim for `s` seconds, high up. */
function trimmed(w: CollisionWorld, p: MoveParams, s = 4, y = 600): Body {
  const b = carrier(w, y);
  press(w, p, b, 127);
  run(w, p, b, s * TICK_RATE, () => ({ mz: 127 }));
  return b;
}

/** The glider's envelope, every number measured by stepping a body. */
export function envelope(w: CollisionWorld, p: MoveParams): Record<string, number> {
  const out: Record<string, number> = {};
  // Opening: a press of crouch opens it on that tick; a fall is braked to the trim's sink.
  let b = carrier(w, 600);
  run(w, p, b, 1, () => ({ buttons: BTN_CROUCH }));
  out.opensOnPressTick = b.glide;
  b = carrier(w, 600);
  run(w, p, b, 1, () => ({ buttons: 0 }));
  for (const fall of [0, 10, 20, 37, 60]) {
    b = carrier(w, 600);
    b.vy = -fall;
    const y0 = b.y;
    run(w, p, b, 1, () => ({ buttons: BTN_CROUCH }));
    const t = run(w, p, b, 120, () => ({}), (_t, b) => b.vy >= -2.2 - 0.05) + 1;
    out[`open${fall}Ticks`] = t;
    out[`open${fall}Metres`] = r2(y0 - b.y);
  }
  // A press folds it on the tick it is pressed.
  b = trimmed(w, p, 1);
  run(w, p, b, 1, () => ({ buttons: BTN_CROUCH, mz: 127 }));
  out.foldsOnPressTick = b.glide === 0 ? 1 : 0;
  // Trim: stick forward.
  b = trimmed(w, p);
  out.trimSpeed = r2(level(b));
  out.trimSink = r2(-b.vy);
  out.glideRatio = r2(level(b) / -b.vy);
  // From still to trim: ticks to 9.9 m/s and the height it took.
  b = carrier(w, 600);
  press(w, p, b, 127);
  let y0 = b.y;
  out.trimFromStillTicks = run(w, p, b, 120, () => ({ mz: 127 }), (_t, b) => level(b) >= 9.9) + 2;
  out.trimFromStillMetres = r2(y0 - b.y);
  // Half stick: a slower glide sinks as fast, so it goes less far.
  b = carrier(w, 600);
  press(w, p, b, 64);
  run(w, p, b, 4 * TICK_RATE, () => ({ mz: 64 }));
  out.halfSpeed = r2(level(b));
  out.halfSink = r2(-b.vy);
  // No stick from trim: it slows to a stop and comes straight down.
  b = trimmed(w, p);
  let z0 = b.z;
  out.letGoStopTicks = run(w, p, b, 120, () => ({}), (_t, b) => level(b) < 0.05);
  out.letGoStopMetres = r2(b.z - z0);
  run(w, p, b, 30, () => ({}));
  out.letGoSink = r2(-b.vy);
  // Slip: stick sideways only, from still.
  b = carrier(w, 600);
  press(w, p, b);
  run(w, p, b, 4 * TICK_RATE, () => ({ mx: 127 }));
  out.slipSpeed = r2(level(b));
  out.slipSink = r2(-b.vy);
  // Flare from trim: the stick back stops it.
  b = trimmed(w, p);
  z0 = b.z;
  y0 = b.y;
  out.flareStopTicks = run(w, p, b, 120, () => ({ mz: -127 }), (_t, b) => level(b) < 0.05);
  out.flareStopMetres = r2(b.z - z0);
  out.flareStopDrop = r2(y0 - b.y);
  out.flareTo15Ticks = 0;
  b = trimmed(w, p);
  out.flareTo15Ticks = run(w, p, b, 120, () => ({ mz: -127 }), (_t, b) => level(b) <= 1.5);
  run(w, p, b, 30, () => ({ mz: -127 }));
  out.flareSink = r2(-b.vy);
  // Dive from trim: sprint held with the stick forward.
  b = trimmed(w, p);
  y0 = b.y;
  z0 = b.z;
  out.diveTo159Ticks = run(w, p, b, 120, () => ({ mz: 127, buttons: BTN_SPRINT }), (_t, b) => level(b) >= 15.9);
  out.diveTo159Metres = r2(b.z - z0);
  out.diveTo159Drop = r2(y0 - b.y);
  run(w, p, b, 60, () => ({ mz: 127, buttons: BTN_SPRINT }));
  out.diveSpeed = r2(level(b));
  out.diveSink = r2(-b.vy);
  // Float back: from a full dive, sprint let go with the stick forward.
  y0 = b.y;
  z0 = b.z;
  let floatLevel = 0, least = Infinity;
  out.floatTicks = run(w, p, b, 120, () => ({ mz: 127 }), (_t, b) => {
    if (b.vy > -0.3) floatLevel++;
    least = Math.min(least, -b.vy);
    return level(b) <= 10.05;
  });
  out.floatMetres = r2(b.z - z0);
  out.floatDrop = r2(y0 - b.y);
  out.floatLevelTicks = floatLevel;
  out.floatLeastSink = r2(least);
  // A dive of a second from trim and back to trim: what it cost against a trim over the same way.
  b = trimmed(w, p);
  y0 = b.y;
  z0 = b.z;
  run(w, p, b, 30, () => ({ mz: 127, buttons: BTN_SPRINT }));
  run(w, p, b, 90, () => ({ mz: 127 }), (_t, b) => level(b) <= 10.05);
  out.diveBackMetres = r2(b.z - z0);
  out.diveBackDrop = r2(y0 - b.y);
  out.diveBackRatio = r2((b.z - z0) / (y0 - b.y));
  // A turn at trim: the velocity swung a quarter turn by the view.
  b = trimmed(w, p);
  const x0 = b.x;
  z0 = b.z;
  let maxX = 0;
  out.quarterTurnTicks = run(w, p, b, 120, () => ({ mz: 127, yaw: 16384 }), (_t, b) => {
    maxX = Math.max(maxX, b.x - x0);
    return b.vx >= 9.9;
  });
  out.quarterTurnSpeed = r2(level(b));
  out.quarterTurnForward = r2(b.z - z0);
  out.turnRadius = r2(level(b) / ((Math.PI / 2) / (out.quarterTurnTicks! * TICK_DT)));
  // A full circle at trim, the view turned ahead of the velocity: how far round and the height it took.
  b = trimmed(w, p);
  y0 = b.y;
  let turned = 0, lastHeading = Math.atan2(b.vx, b.vz);
  const cx = b.x, cz = b.z;
  let far = 0;
  out.circleTicks = run(w, p, b, 300, (_t, b) => ({ mz: 127, yaw: Math.round(((Math.atan2(b.vx, b.vz) + 1.2) / (2 * Math.PI)) * 65536) & 0xffff }), (_t, b) => {
    const h = Math.atan2(b.vx, b.vz);
    let d = h - lastHeading;
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    turned += d;
    lastHeading = h;
    far = Math.max(far, Math.hypot(b.x - cx, b.z - cz));
    return Math.abs(turned) >= 2 * Math.PI;
  });
  out.circleDrop = r2(y0 - b.y);
  out.circleWidth = r2(far);
  // Folded and reopened: a drop of a fold for 12 ticks, then a press, braked to trim's sink.
  b = trimmed(w, p);
  y0 = b.y;
  z0 = b.z;
  run(w, p, b, 1, () => ({ buttons: BTN_CROUCH, mz: 127 }));
  run(w, p, b, 11, () => ({ mz: 127 }));
  out.drop12Vy = r2(-b.vy);
  out.drop12Level = r2(level(b));
  run(w, p, b, 1, () => ({ buttons: BTN_CROUCH, mz: 127 }));
  const back = run(w, p, b, 60, () => ({ mz: 127 }), (_t, b) => b.vy >= -2.25);
  out.drop12Ticks = 13 + back;
  out.drop12Metres = r2(y0 - b.y);
  out.drop12Forward = r2(b.z - z0);
  // Stamina: points a second at trim and in a dive, from 100.
  b = carrier(w, 600);
  press(w, p, b, 127);
  let s0 = b.stamina;
  run(w, p, b, 300, () => ({ mz: 127 }));
  out.staminaTrimPerSecond = r2((s0 - b.stamina) / STAMINA_UNITS / 10);
  s0 = b.stamina;
  run(w, p, b, 300, () => ({ mz: 127, buttons: BTN_SPRINT }));
  out.staminaDivePerSecond = r2((s0 - b.stamina) / STAMINA_UNITS / 10);
  // Flown at trim from full stamina until it folds: seconds and metres.
  b = carrier(w, 2000);
  press(w, p, b, 127);
  y0 = b.y;
  z0 = b.z;
  out.staminaSeconds = r2(run(w, p, b, 200 * TICK_RATE, () => ({ mz: 127 }), (_t, b) => b.glide === 0) / TICK_RATE);
  out.staminaMetres = Math.round(b.z - z0);
  out.staminaDrop = Math.round(y0 - b.y);
  // Touching down: its speed at trim, in a dive and in a flare, as the step says it landed.
  for (const [name, mz, buttons] of [["trim", 127, 0], ["dive", 127, BTN_SPRINT], ["flare", -127, 0]] as const) {
    b = carrier(w, 30);
    press(w, p, b, 127);
    run(w, p, b, 20 * TICK_RATE, () => ({ mz, buttons }), () => stepOut.landSpeed > 0);
    out[`${name}Touchdown`] = r2(stepOut.landSpeed);
  }
  // On the ground at trim's speed: how far it slides before 1.5 m/s with no stick.
  b = carrier(w, 3);
  press(w, p, b, 127);
  run(w, p, b, 10 * TICK_RATE, () => ({ mz: 127 }), (_t, b) => b.grounded);
  out.touchLevel = r2(level(b));
  z0 = b.z;
  out.slideTicks = run(w, p, b, 120, () => ({}), (_t, b) => level(b) <= 1.5);
  out.slideMetres = r2(b.z - z0);
  // A fall folded: the height a creature (safe to 16 m/s) and a survivor (12) may drop unhurt.
  out.safeDropCreature = r2((16 * 16) / (2 * p.gravity));
  out.safeDropSurvivor = r2((12 * 12) / (2 * p.gravity));
  return out;
}

/** Microseconds a gliding step costs, in the open, median and 99th percentile. */
function stepCost(): void {
  const l = lab(flatMap(4), 1), w = l.world, p = w.reg.move[w.reg.index.get(SPECIES)!]!;
  const times: number[] = [];
  for (let rep = 0; rep < 200; rep++) {
    const b = carrier(w, 400);
    press(w, p, b, 127);
    for (let t = 0; t < 30; t++) {
      const at = performance.now();
      stepBody(w, b, 0, 127, 16384, 0, 0, p, TICK_DT);
      times.push((performance.now() - at) * 1000);
    }
  }
  times.sort((a, b) => a - b);
  console.log(`a gliding step: ${r2(times[times.length >> 1]!)} µs, 99th percentile ${r2(times[Math.floor(times.length * 0.99)]!)}`);
  l.host.shutdown();
}

if (import.meta.main) {
  const l = lab(flatMap(12), 1), w = l.world, p = w.reg.move[w.reg.index.get(SPECIES)!]!;
  console.log(`${SPECIES}: radius ${p.radius}, height ${p.height}, walk ${p.walkSpeed}, air accel ${p.accelAir}, ground accel ${p.accelGround}, gravity ${p.gravity}, ticks ${TICK_RATE}/s`);
  console.log(JSON.stringify(envelope(w, p), null, 1));
  l.host.shutdown();
  if (process.argv.includes("--cost")) stepCost();
}
