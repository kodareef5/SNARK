// What the street skateboard does with a player's keys, measured with the game's own step (shared/sim/skateboard.ts) on
// flat ground and on pieces set down on it: the numbers its craft (shared/flight/skate.ts) and its scenes rest on.
// `bun tools/flight/skate-envelope.ts` prints them; `--cost` adds what one step costs.

import { BOARD } from "../../content/vehicles/skateboard.ts";
import { skatePiece } from "../../content/skate-park.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { BTN_CROUCH, BTN_JUMP, BTN_RELOAD, BTN_SPRINT, Body } from "../../shared/sim/character.ts";
import { BAIL, GRIND, SLIDE } from "../../shared/sim/skate-state.ts";
import { GRADE_NAMES, SKATE_TRICKS } from "../../shared/sim/skate-tricks.ts";
import { stepVehicleBody, vehicleStep } from "../../shared/sim/vehicle-body.ts";
import { hitKind } from "../../shared/world/bends.ts";
import { castWorld, HIT_NONE, rayHit } from "../../shared/world/ray.ts";
import { flatWorld, type TestWorld } from "../../tests/fixtures/world.ts";

const r2 = (v: number): number => Math.round(v * 100) / 100;
const speedOf = (b: Body): number => Math.hypot(b.vx, b.vz);

/** A board standing at (x, z) on whatever is under it, heading +z, rolling at `speed`. */
export function board(w: TestWorld, x: number, z: number, speed = 0, yaw = 0): Body {
  const b = new Body();
  b.x = x; b.z = z; b.vehicleYaw = yaw;
  const above = w.hf.heightAt(x, z) + 3;
  b.y = castWorld(w, x, above, z, 0, -1, 0, 6, true) !== HIT_NONE ? above - rayHit.t + .002 : w.hf.heightAt(x, z);
  b.grounded = true;
  b.vx = Math.sin(yaw) * speed; b.vz = Math.cos(yaw) * speed;
  return b;
}

type Keys = { x?: number; z?: number; buttons?: number };
/** What a run met: the bail ticks, the worst impact and landing, and the ticks on an edge. */
interface Met { bail: number; impact: number; landing: number; edge: number; airTicks: number; top: number }

function run(w: TestWorld, b: Body, ticks: number, keys: (t: number, b: Body) => Keys, each?: (t: number, b: Body) => boolean | void): Met {
  const met: Met = { bail: -1, impact: 0, landing: 0, edge: 0, airTicks: 0, top: -Infinity };
  for (let t = 0; t < ticks; t++) {
    const k = keys(t, b), was = b.skate?.move;
    stepVehicleBody(w, b, k.x ?? 0, k.z ?? 0, k.buttons ?? 0, BOARD);
    met.impact = Math.max(met.impact, vehicleStep.impactSpeed);
    met.landing = Math.max(met.landing, vehicleStep.landSpeed);
    if (b.skate!.move === BAIL && was !== BAIL && met.bail < 0) met.bail = t;
    if (b.skate!.move === GRIND || b.skate!.move === SLIDE) met.edge++;
    if (!b.grounded) met.airTicks++;
    met.top = Math.max(met.top, b.y);
    if (each?.(t, b)) break;
  }
  return met;
}

/** Pushed with W held from rest: ticks to `v`, or -1. */
function pushTo(w: TestWorld, v: number): number {
  const b = board(w, 64, 10);
  let at = -1;
  run(w, b, 400, () => ({ z: 127 }), (t, b) => { if (speedOf(b) >= v) { at = t + 1; return true; } });
  return at;
}

/** Rolls up at `speed` and holds `keys` for `ticks`: the board and what it met. */
function from(w: TestWorld, speed: number, ticks: number, keys: (t: number, b: Body) => Keys, z = 10, x = 64): { b: Body; met: Met } {
  const b = board(w, x, z, speed);
  return { b, met: run(w, b, ticks, keys) };
}

/** An ollie popped after `hold` ticks of Space at `speed`: height, ticks in the air, metres along. */
function ollie(speed: number, hold: number, keys = 0): { height: number; air: number; length: number; bail: boolean } {
  const w = flatWorld();
  const b = board(w, 64, 10, speed);
  const y0 = b.y;
  let z0 = 0, air = 0, top = y0, popped = false;
  const met = run(w, b, 120, (t) => ({ buttons: t < hold ? BTN_JUMP : t === hold + 1 ? keys : 0 }), (t, b) => {
    if (!b.grounded && !popped) { popped = true; z0 = b.z; }
    if (!b.grounded) { air++; top = Math.max(top, b.y); }
    return popped && b.grounded && t > hold + 2;
  });
  return { height: r2(top - y0), air, length: r2(b.z - z0), bail: met.bail >= 0 };
}

/** A box piece of `kind` across the way at z, its top as measured. */
/** A piece of `id` set down on the ground with its middle at (x, z), its long side along x: its top and near face (-z). */
function setDown(w: TestWorld, id: string, x: number, z: number, yaw = 0): { top: number; face: number } {
  const k = w.kind(id);
  w.structs.add(k, x, w.reg.halfY[k]!, z, yaw, 0, 10000);
  castWorld(w, x, 5, z, 0, -1, 0, 10, true);
  const top = r2(5 - rayHit.t);
  castWorld(w, x, .05, z - 20, 0, 0, 1, 20, true);
  return { top, face: r2(z - 20 + rayHit.t) };
}

export function envelope(): Record<string, number | string> {
  const out: Record<string, number | string> = {};
  const w = flatWorld();
  // Push: a stroke of 11 ticks at 1.8 times the acceleration, then 11 at a fifth; held, it repeats.
  for (const v of [3, 5, 7, 8.5]) out[`push to ${v} m/s, s`] = r2(pushTo(w, v) / TICK_RATE);
  {
    const b = board(w, 64, 2);
    let top = 0;
    run(w, b, 360, () => ({ z: 127 }), (_t, b) => { top = Math.max(top, speedOf(b)); });
    out["top speed pushed (12 s), m/s"] = r2(top);
  }
  // Coasting with nothing pressed.
  {
    const { b } = from(w, 8, TICK_RATE * 5, () => ({}));
    out["coast from 8 m/s for 5 s, m/s"] = r2(speedOf(b));
  }
  // Carving at full lock: the yaw rate and so the radius, at speed, holding the speed with W.
  for (const v of [3, 5, 7, 9]) {
    const b = board(w, 64, 64, v);
    let yaw0 = 0, ticks = 0;
    run(w, b, 60, () => ({ x: 127 }), (t, b) => { if (t === 19) yaw0 = b.vehicleYaw; if (t >= 20) ticks++; return t >= 49; });
    const rate = Math.abs(b.vehicleYaw - yaw0) / (ticks / TICK_RATE);
    out[`carve radius at ${v} m/s, m`] = r2(speedOf(b) / rate);
    out[`carve speed after 50 ticks from ${v}, m/s`] = r2(speedOf(b));
  }
  // Ticks from no steer to full lock.
  out["ticks to full lock"] = Math.ceil(BOARD.spec.maxSteer / (BOARD.spec.steerRate / TICK_RATE));
  // Braking with S held.
  for (const v of [5, 9]) {
    const b = board(w, 64, 10, v);
    let ticks = 0;
    run(w, b, 200, () => ({ z: -127 }), (t, b) => { ticks = t + 1; return speedOf(b) < 0.05; });
    out[`brake from ${v} m/s: s`] = r2(ticks / TICK_RATE);
    out[`brake from ${v} m/s: m`] = r2(b.z - 10);
  }
  // Ollies: a tap and a full hold, at two speeds.
  for (const v of [4, 8]) for (const hold of [1, 6, 12]) {
    const o = ollie(v, hold);
    out[`ollie hold ${hold} at ${v} m/s: height m / air ticks / length m`] = `${o.height} / ${o.air} / ${o.length}`;
  }
  {
    const o = ollie(6, 1, BTN_RELOAD);
    out["kickflip off a tap at 6 m/s: bail"] = o.bail ? "yes" : "no";
    const o2 = ollie(6, 4, BTN_RELOAD);
    out["kickflip off a hold of 4 at 6 m/s: bail"] = o2.bail ? "yes" : "no";
  }
  // A kerb (0.15 m), a step (0.3 m), each across the way 6 m on: rolled into, and popped over.
  for (const [name, id] of [["kerb", hitKind(false, 2, 8)], ["step", "core:step"], ["ledge", skatePiece("ledge")]] as const) {
    for (const v of [4, 6, 7, 9.5]) {
      const ww = flatWorld();
      const { top } = setDown(ww, id, 64, 18);
      const { b, met } = from(ww, v, 60, () => ({}));
      out[`${name} (top ${top} m) rolled into at ${v} m/s: impact / bail / past`] = `${r2(met.impact)} / ${met.bail >= 0 ? "yes" : "no"} / ${b.z > 20 ? "yes" : "no"}`;
    }
    for (const [v, before, hold] of [[6, 1.2, 1], [6, .4, 1], [6, 2, 1], [8, 1.6, 1], [6, 1.2, 6], [8, 2.4, 12], [4, .8, 1]] as const) {
      const ww = flatWorld();
      const { face } = setDown(ww, id, 64, 18);
      // Pop so the board leaves `before` metres before the face.
      const b = board(ww, 64, 10, v);
      let popAt = -1;
      const met = run(ww, b, 90, (t, b) => {
        if (popAt < 0 && b.z + v * (hold + 1) / TICK_RATE >= face - before) popAt = t;
        return { buttons: popAt >= 0 && t < popAt + hold ? BTN_JUMP : 0 };
      });
      out[`${name} popped ${before} m before at ${v} m/s, hold ${hold}: impact / bail / past`] = `${r2(met.impact)} / ${met.bail >= 0 ? "yes" : "no"} / ${b.z > 20 ? "yes" : "no"}`;
    }
  }
  // Off a drop: a deck of blocks (2 m high) and of steps (0.3 m), rolled off at speed.
  for (const [name, id, y] of [["block 2 m", "core:block", 1], ["foundation", "core:foundation", -1]] as const) {
    const ww = flatWorld();
    for (let z = 2; z <= 14; z += 2) ww.structs.add(ww.kind(id), 64, y, z, 0, 0, 10000);
    const b = board(ww, 64, 4, 6);
    const met = run(ww, b, 90, () => ({}));
    out[`off a ${name} deck (top ${r2(b.y < 0 ? 0 : met.top)}) at 6 m/s: landing / bail`] = `${r2(met.landing)} / ${met.bail >= 0 ? "yes" : "no"}`;
  }
  for (const h of [1, 2, 2.5, 3]) {
    // A drop of h: landing speed sqrt(2 g h) with the board's gravity of 16; a landing over 9 is a bail.
    out[`landing off a ${h} m drop, m/s`] = r2(Math.sqrt(2 * 16 * h));
  }
  // A flight of wooden stairs, rolled down from its top.
  {
    const ww = flatWorld();
    const k = ww.kind("core:stairs_wood");
    ww.structs.add(k, 64, 0, 30, 32768, 0, 10000);
    castWorld(ww, 64, 10, 28.6, 0, -1, 0, 20, true);
    const top = r2(10 - rayHit.t);
    for (let z = 20; z <= 28; z += 2) ww.structs.add(ww.kind("core:block"), 64, top - 1, z, 0, 0, 10000);
    for (const v of [3, 6]) {
      const b = board(ww, 64, 22, v);
      const y0 = b.y;
      const met = run(ww, b, 120, () => ({}));
      out[`stairs down (deck ${r2(y0)} m) at ${v} m/s: landing / bail / end z`] = `${r2(met.landing)} / ${met.bail >= 0 ? "yes" : "no"} / ${r2(b.z)}`;
    }
  }
  // The grind rail and the ledge: ollie onto them with Shift held, along and at an angle.
  for (const [name, id] of [["rail", skatePiece("rail")], ["ledge", skatePiece("ledge")], ["step", "core:step"]] as const) {
    for (const angle of [0, 15, 40, 70]) {
      const ww = flatWorld();
      setDown(ww, id, 64, 30);
      const a = (angle * Math.PI) / 180;
      // Its edge runs along x; the board comes at it from -x at `angle` off the edge, to cross it at x 64.
      const b = board(ww, 64 - 6 * Math.cos(a), 30 - 6 * Math.sin(a) - .3, 6, Math.PI / 2 - a);
      let popAt = -1;
      const met = run(ww, b, 90, (t, b) => {
        const d = Math.hypot(b.x - 64, b.z - 30);
        if (popAt < 0 && d < 3.2) popAt = t;
        return { buttons: (popAt >= 0 && t < popAt + 8 ? BTN_JUMP : 0) | (popAt >= 0 ? BTN_SPRINT : 0) };
      });
      out[`${name} at ${angle} deg, 6 m/s, Shift held: edge ticks / bail`] = `${met.edge} / ${met.bail >= 0 ? "yes" : "no"}`;
    }
  }
  // Bails: a wall at speed, a landing turned 90, a grab still held.
  for (const v of [5, 6.5, 8]) {
    const ww = flatWorld();
    ww.structs.add(ww.kind("core:wall"), 64, 1.5, 16, 16384, 0, 10000);
    const { met } = from(ww, v, 40, () => ({}));
    out[`wall at ${v} m/s: impact / bail`] = `${r2(met.impact)} / ${met.bail >= 0 ? "yes" : "no"}`;
  }
  {
    const b = board(w, 64, 10, 6);
    const met = run(w, b, 60, (t) => ({ buttons: t < 12 ? BTN_JUMP : 0, x: t > 13 && t < 20 ? 127 : 0 }));
    out["full ollie, D held 6 ticks in the air: bail / lands switched"] = `${met.bail >= 0 ? "yes" : "no"} / ${b.skate!.switched ? "yes" : "no"}`;
    const b3 = board(w, 64, 10, 6);
    const met3 = run(w, b3, 60, (t) => ({ buttons: t < 1 ? BTN_JUMP : 0, x: t > 1 && t < 14 ? 127 : 0 }));
    out["tap ollie, D held 12 ticks in the air: bail"] = met3.bail >= 0 ? "yes" : "no";
    const b2 = board(w, 64, 10, 6);
    let fell = -1, back = -1, speed = 0;
    run(w, b2, 90, (t) => ({ buttons: t < 4 ? BTN_JUMP : t > 5 && fell < 0 ? BTN_CROUCH : 0 }), (t, b) => {
      if (fell < 0 && b.skate!.move === BAIL) { fell = t; speed = speedOf(b); }
      if (fell >= 0 && back < 0 && b.skate!.move !== BAIL) back = t;
      return back >= 0;
    });
    out["grab held to the ground: bail / board's bail ticks / speed after, m/s"] = `${fell >= 0 ? "yes" : "no"} / ${back - fell} / ${r2(speed)}`;
  }
  out["grades"] = GRADE_NAMES.slice(1).join(", ") + ": within 10 deg with Space pressed 3 ticks before, 25, 45 (half points)";
  out["points"] = SKATE_TRICKS.filter((t) => t.points > 0).map((t) => `${t.name} ${t.points}`).join(", ");
  return out;
}

if (import.meta.main) {
  for (const [k, v] of Object.entries(envelope())) console.log(`${k}: ${v}`);
  if (process.argv.includes("--cost")) {
    const w = flatWorld(), b = board(w, 64, 10, 6);
    const n = 20000, from = performance.now();
    for (let i = 0; i < n; i++) {
      if (b.z > 110) { b.z = 10; }
      stepVehicleBody(w, b, (i % 40) < 20 ? 40 : -40, 60, 0, BOARD);
    }
    console.log(`one step on flat ground: ${r2(((performance.now() - from) * 1000) / n)} µs`);
  }
}
