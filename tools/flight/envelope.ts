// What the tek suit does with a player's keys, measured on flat ground with the game's own step: the numbers the pilot's
// scenes and scoring rest on. `bun tools/flight/envelope.ts` prints them; `--cost` adds what one step costs.

import { TICK_DT, TICK_RATE } from "../../shared/coords.ts";
import { BTN_JUMP, BTN_MELEE, BTN_SPRINT, Body, JET_CAPACITY, JET_FULL_SUIT, stepBody, type MoveParams } from "../../shared/sim/character.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { lab } from "../decide/world.ts";

export const SPECIES = "core:civilian";

/** A suited body standing at (x, z) on `w`, at full reserve and stamina. */
export function suited(w: CollisionWorld, p: MoveParams, x: number, z: number, y = w.hf.heightAt(x, z)): Body {
  const b = new Body();
  b.x = x; b.z = z; b.y = y;
  b.grounded = y <= w.hf.heightAt(x, z) + 1e-6;
  b.jetGear = JET_FULL_SUIT;
  return b;
}

type Keys = { mx?: number; mz?: number; yaw?: number; pitch?: number; buttons?: number };

function run(w: CollisionWorld, p: MoveParams, b: Body, ticks: number, keys: (t: number, b: Body) => Keys, each?: (t: number, b: Body) => void): void {
  for (let t = 0; t < ticks; t++) {
    const k = keys(t, b);
    stepBody(w, b, k.mx ?? 0, k.mz ?? 0, k.yaw ?? 0, k.pitch ?? 0, k.buttons ?? 0, p, TICK_DT);
    each?.(t, b);
  }
}

const r2 = (v: number): number => Math.round(v * 100) / 100;

/** The suit's envelope, every number measured by stepping a body. */
export function envelope(w: CollisionWorld, p: MoveParams): Record<string, number> {
  const x0 = w.hf.sizeX / 2, z0 = 20, out: Record<string, number> = {};
  const aloft = (y = 40): Body => { const b = suited(w, p, x0, z0, w.hf.heightAt(x0, z0) + y); b.grounded = false; return b; };
  // Take off with jump held and climb.
  let b = suited(w, p, x0, z0);
  let first = -1;
  run(w, p, b, 90, () => ({ buttons: BTN_JUMP }), (t, b) => { if (first < 0 && !b.grounded) first = t; });
  out.liftClimb = r2(b.vy);
  out.liftHeight3s = r2(b.y - w.hf.heightAt(x0, z0));
  // Lift with the stick forward: its level speed.
  b = aloft();
  run(w, p, b, 90, () => ({ mz: 127, buttons: BTN_JUMP }));
  out.liftSpeed = r2(Math.hypot(b.vx, b.vz));
  // Hover with the stick forward: level speed, and how long to reach it.
  b = aloft();
  let reach = -1;
  run(w, p, b, 90, () => ({ mz: 127, buttons: BTN_JUMP | BTN_SPRINT }), (t, b) => { if (reach < 0 && Math.hypot(b.vx, b.vz) > 9.9) reach = t + 1; });
  out.hoverSpeed = r2(Math.hypot(b.vx, b.vz));
  out.hoverVy = r2(b.vy);
  out.hoverTicksTo10 = reach;
  // Strafe and back at hover.
  b = aloft();
  run(w, p, b, 60, () => ({ mx: 127, buttons: BTN_JUMP | BTN_SPRINT }));
  out.hoverStrafe = r2(Math.hypot(b.vx, b.vz));
  // Stopping from hover speed with the stick let go, still hovering.
  const zStop = b.z;
  b = aloft();
  run(w, p, b, 60, () => ({ mz: 127, buttons: BTN_JUMP | BTN_SPRINT }));
  const zs = b.z; let stopT = -1;
  run(w, p, b, 60, () => ({ buttons: BTN_JUMP | BTN_SPRINT }), (t, b) => { if (stopT < 0 && Math.hypot(b.vx, b.vz) < 0.05) stopT = t + 1; });
  out.stopTicks = stopT;
  out.stopMetres = r2(b.z - zs);
  void zStop;
  // Falling from a hover: the drop in a second, and arresting it.
  b = aloft(60);
  const yf = b.y;
  run(w, p, b, 30, () => ({}));
  out.fall1s = r2(yf - b.y);
  out.fallSpeed1s = r2(-b.vy);
  const ya = b.y; let arrestT = -1;
  run(w, p, b, 60, () => ({ buttons: BTN_JUMP | BTN_SPRINT }), (t, b) => { if (arrestT < 0 && b.vy >= -0.01) arrestT = t + 1; });
  out.arrestTicks = arrestT;
  out.arrestMetres = r2(ya - b.y);
  // Falling with sprint held: the level speed without the jet.
  b = aloft(80);
  run(w, p, b, 40, () => ({ mz: 127, buttons: BTN_SPRINT }));
  out.fallSprintSpeed = r2(Math.hypot(b.vx, b.vz));
  // A burst up from a hover: jump held, let go a tick, pressed again.
  b = aloft();
  run(w, p, b, 30, () => ({ buttons: BTN_JUMP | BTN_SPRINT }));
  let spent = b.jetSpent, y0 = b.y, peak = b.y;
  // Jump let go, pressed, let go and pressed again: the second press within the tap window is the burst.
  run(w, p, b, 4, (t) => ({ buttons: t % 2 === 0 ? BTN_SPRINT : BTN_JUMP | BTN_SPRINT }));
  out.burstUpVy = r2(b.vy);
  out.burstUpCost = b.jetSpent - spent - 1;
  run(w, p, b, 40, () => ({ buttons: BTN_JUMP | BTN_SPRINT }), (_t, b) => { peak = Math.max(peak, b.y); });
  out.burstUpRise = r2(peak - y0);
  // The same burst with the jet let go after it: how high it carries.
  b = aloft();
  run(w, p, b, 30, () => ({ buttons: BTN_JUMP | BTN_SPRINT }));
  y0 = b.y; peak = b.y;
  run(w, p, b, 40, (t) => ({ buttons: t === 1 || t === 3 ? BTN_JUMP : 0 }), (_t, b) => { peak = Math.max(peak, b.y); });
  out.burstUpRiseFree = r2(peak - y0);
  // Two bursts as fast as the recovery allows.
  b = aloft();
  run(w, p, b, 30, () => ({ buttons: BTN_JUMP | BTN_SPRINT }));
  let fired: number[] = [], last = 0;
  run(w, p, b, 80, (t) => ({ buttons: t % 2 === 0 ? BTN_JUMP | BTN_SPRINT : BTN_SPRINT }), (t, b) => { if (b.jetRecovery === 33 && last !== 33) fired.push(t); last = b.jetRecovery; });
  out.burstEvery = fired.length > 1 ? fired[1]! - fired[0]! : -1;
  // A dash forward from a hover at cruise: sprint let go a tick and pressed again.
  b = aloft();
  run(w, p, b, 60, () => ({ mz: 127, buttons: BTN_JUMP | BTN_SPRINT }));
  spent = b.jetSpent;
  const zd = b.z;
  run(w, p, b, 4, (t) => ({ mz: 127, buttons: t % 2 === 0 ? BTN_JUMP : BTN_JUMP | BTN_SPRINT }));
  out.dashSpeed = r2(Math.hypot(b.vx, b.vz));
  out.dashCost = b.jetSpent - spent - 3;
  let back = -1;
  run(w, p, b, 60, () => ({ mz: 127, buttons: BTN_JUMP | BTN_SPRINT }), (t, b) => { if (back < 0 && Math.hypot(b.vx, b.vz) < 10.05) back = t + 4; });
  out.dashTicksBackTo10 = back;
  out.dashGain = r2(b.z - zd - 64 * TICK_DT * 10);
  out.dashDrop = 0;
  // A sideways dash from a hover at rest.
  b = aloft();
  run(w, p, b, 20, () => ({ buttons: BTN_JUMP | BTN_SPRINT }));
  run(w, p, b, 4, (t) => ({ mx: 127, buttons: t % 2 === 0 ? BTN_JUMP : BTN_JUMP | BTN_SPRINT }));
  out.dashSideSpeed = r2(Math.hypot(b.vx, b.vz));
  // The fist from a hover, aimed level, and 30 degrees up.
  b = aloft();
  run(w, p, b, 20, () => ({ buttons: BTN_JUMP | BTN_SPRINT }));
  spent = b.jetSpent;
  run(w, p, b, 2, (t) => ({ buttons: (t === 1 ? BTN_MELEE : 0) | BTN_JUMP | BTN_SPRINT }));
  out.fistSpeed = r2(Math.hypot(b.vx, b.vy, b.vz));
  out.fistCost = b.jetSpent - spent - 2;
  b = aloft();
  run(w, p, b, 20, () => ({ buttons: BTN_JUMP | BTN_SPRINT }));
  run(w, p, b, 2, (t) => ({ pitch: Math.round(65536 / 12), buttons: (t === 1 ? BTN_MELEE : 0) | BTN_JUMP | BTN_SPRINT }));
  out.fistUpVy = r2(b.vy);
  // A full reserve in thrust, and on the ground again.
  b = aloft(200);
  let gone = -1;
  run(w, p, b, 400, () => ({ buttons: BTN_JUMP | BTN_SPRINT }), (t, b) => { if (gone < 0 && b.jetSpent >= JET_CAPACITY) gone = t + 1; });
  out.reserveTicks = gone;
  b = suited(w, p, x0, z0);
  b.jetSpent = JET_CAPACITY;
  let full = -1;
  run(w, p, b, 400, () => ({}), (t, b) => { if (full < 0 && b.jetSpent === 0) full = t + 1; });
  out.refillTicks = full;
  // Stamina after ten seconds of cruise.
  b = aloft();
  b.stamina = 50000;
  run(w, p, b, 300, () => ({ mz: 127, buttons: BTN_JUMP | BTN_SPRINT }));
  out.staminaAfterCruise = b.stamina - 50000;
  return out;
}

/** Microseconds a step costs, in the open and beside a wall, median and 99th percentile. */
function stepCost(): void {
  const l = lab(flatMap(4), 1), w = l.world, p = w.reg.move[w.reg.index.get(SPECIES)!]!;
  const wall = w.reg.index.get("core:wall_stone")!;
  for (let i = 0; i < 20; i++) w.structs.add(wall, 100 + 3 * i, 1.5, 128, 0, 0, 10000);
  for (const [name, z] of [["open", 40], ["beside a wall", 127]] as const) {
    const times: number[] = [];
    for (let rep = 0; rep < 200; rep++) {
      const b = suited(w, p, 100, z, 1.2);
      b.grounded = false;
      for (let t = 0; t < 30; t++) {
        const at = performance.now();
        stepBody(w, b, 0, 127, 16384, 0, BTN_JUMP | BTN_SPRINT, p, TICK_DT);
        times.push((performance.now() - at) * 1000);
      }
    }
    times.sort((a, b) => a - b);
    console.log(`a step ${name}: ${r2(times[times.length >> 1]!)} µs, 99th percentile ${r2(times[Math.floor(times.length * 0.99)]!)}`);
  }
  l.host.shutdown();
}

if (import.meta.main) {
  const l = lab(flatMap(4), 1), w = l.world, p = w.reg.move[w.reg.index.get(SPECIES)!]!;
  console.log(`${SPECIES}: radius ${p.radius}, height ${p.height}, walk ${p.walkSpeed}, air accel ${p.accelAir}, gravity ${p.gravity}, jump ${p.jumpSpeed}, ticks ${TICK_RATE}/s`);
  console.log(JSON.stringify(envelope(w, p), null, 1));
  l.host.shutdown();
  if (process.argv.includes("--cost")) stepCost();
}
