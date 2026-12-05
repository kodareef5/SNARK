// What the utility helicopter does with a player's controls, measured on flat ground with the game's own step
// (shared/sim/helicopter.ts): the numbers its craft (shared/flight/heli.ts), scenes and scoring rest on.
// `bun tools/flight/heli-envelope.ts` prints them; `--cost` adds what one step costs.

import { HELICOPTER as spec, HELICOPTER_VEHICLE as def } from "../../content/vehicles/helicopter.ts";
import { TICK_DT, TICK_RATE } from "../../shared/coords.ts";
import { createHelicopter, stepHelicopter, type HelicopterInput, type HelicopterState, type HelicopterWorld } from "../../shared/sim/helicopter.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";
import { helicopterWorld } from "../../shared/world/helicopter.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { lab } from "../decide/world.ts";

const r2 = (v: number): number => Math.round(v * 100) / 100;

export function input(change: Partial<HelicopterInput> = {}): HelicopterInput {
  return { right: 0, forward: 0, yaw: 0, climb: 0, brake: false, cruise: false, direct: false, pilot: true, ...change };
}

/** A helicopter in the air at `y` above flat ground, rotor at speed, holding its height. */
export function aloft(w: CollisionWorld, x: number, z: number, y = 60, yaw = 0): HelicopterState {
  const s = createHelicopter(spec, x, w.hf.heightAt(x, z) + y, z, yaw);
  s.grounded = false; s.engineOn = true; s.rotorRpm = spec.rotorRpm; s.collective = spec.mass / spec.liftMass;
  return s;
}

interface Met { impact: number; land: number; rotor: boolean; blocked: string | null; fuel: number }

/** Open air with nothing in it, for what level flight does far from anything (the map's edge would stop a long run). */
const SKY: HelicopterWorld = { support: () => null, blocked: () => null, waterTop: () => -Infinity };

function run(w: CollisionWorld | null, s: HelicopterState, ticks: number, keys: (t: number, s: HelicopterState) => HelicopterInput, each?: (t: number, s: HelicopterState) => boolean | void): Met {
  const hw = w ? helicopterWorld(w) : SKY, met: Met = { impact: 0, land: 0, rotor: false, blocked: null, fuel: 0 };
  for (let t = 0; t < ticks; t++) {
    const r = stepHelicopter(s, keys(t, s), def, hw);
    met.impact = Math.max(met.impact, r.impactSpeed);
    met.land = Math.max(met.land, r.landSpeed);
    met.rotor ||= r.rotorHit;
    met.blocked ??= r.blocked;
    met.fuel += r.fuelUsed;
    if (each?.(t, s) === true) break;
  }
  return met;
}

const level = (s: HelicopterState): number => Math.hypot(s.vx, s.vz);

/** Health the server takes for a contact (server/urban.ts applyImpact), and the helicopter's whole health. */
export function damageOf(impact: number, landing: number, rotor: boolean): number {
  const speed = Math.max(0, impact - 5, landing - 6);
  return speed * speed * 7 + (rotor ? 45 + speed * 8 : 0);
}
export const HEALTH = 1400;

/** The helicopter's envelope, every number measured by stepping it. */
export function envelope(w: CollisionWorld): Record<string, number | string | boolean> {
  const x0 = w.hf.sizeX / 2, z0 = 40, out: Record<string, number | string | boolean> = {};
  // From cold on the ground, collective up: when the skids leave, and when the rotor is at speed.
  let s = createHelicopter(spec, x0, w.hf.heightAt(x0, z0), z0);
  let off = -1, full = -1;
  run(w, s, 300, () => input({ climb: 1 }), (t, s) => { if (off < 0 && !s.grounded) off = t + 1; if (full < 0 && s.rotorRpm >= spec.rotorRpm) full = t + 1; });
  out.liftOffTicks = off;
  out.rotorFullTicks = full;
  out.climbFromColdAt10s = r2(s.y - w.hf.heightAt(x0, z0));
  // A hover with nothing pressed: drift in five seconds, and fuel a second.
  s = aloft(w, x0, z0);
  const y0 = s.y;
  let met = run(w, s, 150, () => input());
  out.hoverDrift5s = r2(s.y - y0);
  out.hoverFuelPerSecond = r2((met.fuel / 5) * 1000) / 1000;
  // Climb and descent, steady.
  s = aloft(w, x0, z0);
  met = run(null, s, 150, () => input({ climb: 1 }));
  out.climb = r2(s.vy);
  out.climbFuelPerSecond = r2((met.fuel / 5) * 1000) / 1000;
  s = aloft(w, x0, z0, 120);
  run(null, s, 150, () => input({ climb: -1 }));
  out.descent = r2(-s.vy);
  // Level speed with the stick forward, and with cruise held: the steady speed, ticks to 20 m/s, and fuel.
  for (const cruise of [false, true]) {
    s = aloft(w, x0, z0, 80);
    let to20 = -1, to90 = -1, minVy = 0;
    const tag = cruise ? "cruise" : "normal";
    met = run(null, s, 600, () => input({ forward: 1, cruise }), (t, s) => { if (to20 < 0 && level(s) >= 20) to20 = t + 1; minVy = Math.min(minVy, s.vy); });
    const top = level(s);
    s = aloft(w, x0, z0, 80);
    run(null, s, 600, () => input({ forward: 1, cruise }), (t, s) => { if (to90 < 0 && level(s) >= top * 0.9) to90 = t + 1; });
    out[`top_${tag}`] = r2(top);
    out[`ticksTo20_${tag}`] = to20;
    out[`ticksTo90pc_${tag}`] = to90;
    out[`accel0to20_${tag}`] = to20 > 0 ? r2(20 / (to20 * TICK_DT)) : -1;
    out[`sinkWhileAccel_${tag}`] = r2(minVy);
    out[`fuelPerSecond_${tag}`] = r2((met.fuel / 20) * 1000) / 1000;
  }
  // Sideways, steady.
  s = aloft(w, x0, z0, 80);
  run(null, s, 300, () => input({ right: 1 }));
  out.side = r2(level(s));
  // Backwards, steady.
  s = aloft(w, x0, z0, 80);
  run(null, s, 300, () => input({ forward: -1 }));
  out.reverse = r2(level(s));
  // Braking from cruise top speed three ways: the brake key, the stick back, and the stick back with cruise held.
  const brakes: [string, (s: HelicopterState) => HelicopterInput][] = [
    ["brakeKey", () => input({ brake: true })],
    ["stickBack", () => input({ forward: -1 })],
    ["stickBackCruise", () => input({ forward: -1, cruise: true })],
  ];
  for (const [name, keys] of brakes) {
    s = aloft(w, x0, 20, 80);
    run(null, s, 600, () => input({ forward: 1, cruise: true }));
    const v0 = s.vz, zA = s.z, yA = s.y;
    let ticks = -1;
    run(null, s, 600, (_t, s) => keys(s), (t, s) => { if (s.vz <= 0.5) { ticks = t + 1; return true; } });
    out[`${name}From`] = r2(v0);
    out[`${name}Ticks`] = ticks;
    out[`${name}Metres`] = r2(s.z - zA);
    out[`${name}HeightChange`] = r2(s.y - yA);
  }
  // Turning: the yaw rate at a hover, and a banked turn at normal top speed (heading of the velocity, radius).
  s = aloft(w, x0, z0, 80);
  run(null, s, 90, () => input({ yaw: 1 }));
  out.yawRateHover = r2(s.yawRate);
  s = aloft(w, x0, z0, 80);
  run(null, s, 600, () => input({ forward: 1 }));
  let h0 = Math.atan2(s.vx, s.vz);
  run(null, s, 30, () => input({ forward: 1, right: 1, yaw: -1 }));
  h0 = Math.atan2(s.vx, s.vz);
  run(null, s, 60, () => input({ forward: 1, right: 1, yaw: -1 }));
  const h1 = Math.atan2(s.vx, s.vz);
  let turned = h1 - h0;
  turned = Math.atan2(Math.sin(turned), Math.cos(turned));
  out.bankedTurnRate = r2(Math.abs(turned) / 2);
  out.bankedTurnSpeed = r2(level(s));
  out.bankedTurnRadius = r2(level(s) / Math.max(1e-6, Math.abs(turned) / 2));
  // Fuel: how long a full tank hovers.
  out.fuelCapacity = spec.fuelCapacity;
  out.hoverEndurance = r2(spec.fuelCapacity / (out.hoverFuelPerSecond as number));
  // Landings straight down at the descent rate, and dropped with the collective low from heights.
  s = aloft(w, x0, z0, 10);
  met = run(w, s, 300, () => input({ climb: -1 }), (_t, s) => s.grounded);
  out.landAtDescentSpeed = r2(met.land);
  out.landAtDescentDamage = r2(damageOf(met.impact, met.land, met.rotor));
  for (const h of [3, 6]) {
    s = aloft(w, x0, z0, h);
    s.collective = 0.2;
    met = run(w, s, 300, () => input({ climb: -1, direct: true }), (_t, s) => s.grounded);
    out[`landDirectLowFrom${h}m`] = r2(met.land);
    out[`landDirectLowFrom${h}mDamage`] = r2(damageOf(met.impact, met.land, met.rotor));
  }
  // Touching down while moving: at 5 and 10 m/s level, coming down at the descent rate.
  for (const v of [5, 10]) {
    s = aloft(w, x0, z0, 2);
    s.vz = v;
    met = run(w, s, 300, () => input({ climb: -1 }), (_t, s) => s.grounded);
    out[`touchdownAt${v}Impact`] = r2(met.impact);
    out[`touchdownAt${v}Damage`] = r2(damageOf(met.impact, met.land, met.rotor));
  }
  return out;
}

/** Contacts: the helicopter coasting at a wall 9 m high, low (its rotor meets it first) and with only its cabin's top below the wall's, at 10 and 25 m/s. */
export function contacts(w: CollisionWorld & { structs: { add: (...a: number[]) => number } }, wallKind: number): Record<string, number | string | boolean> {
  const out: Record<string, number | string | boolean> = {};
  const x0 = w.hf.sizeX / 2, zw = 120, g = w.hf.heightAt(x0, zw);
  // A wall 3 storeys high and 30 m wide across +z at zw.
  for (let i = -5; i <= 5; i++) for (let r = 0; r < 3; r++) w.structs.add(wallKind, x0 + 3 * i, g + 1.5 + 3 * r, zw, 0, 0, 10000);
  for (const [name, above] of [["low", 1], ["over", 6.6]] as const) {
    for (const v of [10, 25]) {
      const s = aloft(w, x0, zw - 30, above);
      s.vz = v;
      const met = run(w, s, 120, () => input(), (_t, s) => s.z > zw + 5);
      out[`${name}At${v}`] = `${met.blocked ?? "none"} rotor ${met.rotor} impact ${r2(met.impact)} damage ${r2(damageOf(met.impact, met.land, met.rotor))}`;
    }
  }
  return out;
}

/** Microseconds a step costs, in the open and beside a wall, median and 99th percentile. */
function stepCost(w: CollisionWorld, wallKind: number, add: (...a: number[]) => number): void {
  const x0 = w.hf.sizeX / 2;
  for (let i = 0; i < 20; i++) add(wallKind, x0 - 30 + 3 * i, w.hf.heightAt(x0, 200) + 1.5, 200, 0, 0, 10000);
  for (const [name, z] of [["open", 60], ["beside a wall", 195]] as const) {
    const times: number[] = [];
    for (let rep = 0; rep < 100; rep++) {
      const s = aloft(w, x0 - 20, z, 2, Math.PI / 2);
      s.vx = 10;
      for (let t = 0; t < 30; t++) {
        const at = performance.now();
        stepHelicopter(s, input({ forward: 1 }), def, helicopterWorld(w));
        times.push((performance.now() - at) * 1000);
      }
    }
    times.sort((a, b) => a - b);
    console.log(`a step ${name}: ${r2(times[times.length >> 1]!)} µs, 99th percentile ${r2(times[Math.floor(times.length * 0.99)]!)}`);
  }
}

if (import.meta.main) {
  const l = lab(flatMap(8), 1), w = l.world;
  console.log(`helicopter: mass ${spec.mass}, lift ${spec.liftMass}, maxForward ${spec.maxForward} x cruise ${spec.cruiseMultiplier}, climb ${spec.climbSpeed}, descend ${spec.descendSpeed}, rotor radius ${def.rotors[0]!.radius}, ticks ${TICK_RATE}/s`);
  console.log(JSON.stringify(envelope(w), null, 1));
  const wall = w.reg.index.get("core:wall")!;
  console.log(JSON.stringify(contacts(w as never, wall), null, 1));
  if (process.argv.includes("--cost")) stepCost(w, wall, (...a) => w.structs.add(a[0]!, a[1]!, a[2]!, a[3]!, a[4]!, a[5]!, a[6]!));
  l.host.shutdown();
}
