// Rows for the field table (shared/sim/fields.ts) on an 8 km map: what a shot's field test costs with no field, and with
// 8 and 64 fields none near it; a shot that meets a shell; and what a blast adds by gathering the fields near it once and
// asking each body whether a shell stands between; and a walker's step with 0, 1 and 8 shells near it, pressing them.
// `bun tools/bench/fields.ts` runs these alone; pin it with taskset.

import { FIELD_BAR_IN, FIELD_STOP_IN } from "../../shared/sim/field-flags.ts";
import { Fields, RULE_TEAM, bodyFields, shields } from "../../shared/sim/fields.ts";
import { Rng } from "../../shared/rng.ts";
import { TICK_DT } from "../../shared/coords.ts";
import { Body, stepBody } from "../../shared/sim/character.ts";
import { flatWorld } from "../../tests/fixtures/world.ts";

type Row = (name: string, value: number, unit: string, budget?: number | null) => void;

const CELLS = 128;
const SIZE = CELLS * 64;
/** The fight: shots leave from within 40 m of here, and no field stands within FAR of it. */
const FIGHT = [2000, 2000] as const;
const FAR = 700;
const SHOTS = 4096;
const REPS = 9;
/** The quickest of the passes: on a shared machine the others measure its neighbours. */
const least = (a: number[]): number => Math.min(...a);

/** A table of `n` fields of 6 to 37.5 m over the map, none within FAR of the fight, owned by team 9. */
function table(n: number, seed: number): Fields {
  const rng = new Rng(seed);
  const f = new Fields(CELLS, CELLS);
  while (f.rows < n) {
    const x = rng.range(50, SIZE - 50), z = rng.range(50, SIZE - 50);
    if (Math.hypot(x - FIGHT[0], z - FIGHT[1]) < FAR) continue;
    f.add(x, 40, z, rng.range(6, 37.5), 9, RULE_TEAM, FIELD_BAR_IN | FIELD_STOP_IN, 0);
  }
  return f;
}

/** Shots as the fight's: an origin within 40 m of it and a unit way, packed six to a shot. */
function shots(seed: number, aimAt: Fields | null): Float64Array {
  const rng = new Rng(seed);
  const out = new Float64Array(SHOTS * 6);
  for (let k = 0; k < SHOTS; k++) {
    let ox = FIGHT[0] + rng.range(-40, 40), oy = 40 + rng.range(-2, 2), oz = FIGHT[1] + rng.range(-40, 40);
    let dx = rng.range(-1, 1), dy = rng.range(-0.1, 0.1), dz = rng.range(-1, 1);
    if (aimAt) {
      // From 30 m outside a field, at its middle.
      const i = rng.int(aimAt.rows);
      const a = rng.range(0, Math.PI * 2);
      const r = aimAt.r1[i]! + 30;
      ox = aimAt.x[i]! + Math.sin(a) * r;
      oy = aimAt.y[i]!;
      oz = aimAt.z[i]! + Math.cos(a) * r;
      dx = aimAt.x[i]! - ox;
      dy = 0;
      dz = aimAt.z[i]! - oz;
    }
    const l = Math.hypot(dx, dy, dz);
    out.set([ox, oy, oz, dx / l, dy / l, dz / l], k * 6);
  }
  return out;
}

/** Microseconds a shot's field test takes, as projectiles.ts asks it, the quickest of REPS passes over the shots. */
function perShot(f: Fields, s: Float64Array, reach: number): { us: number; met: number } {
  let met = 0;
  const times: number[] = [];
  for (let rep = 0; rep < REPS; rep++) {
    const t = performance.now();
    for (let k = 0; k < SHOTS; k++) {
      const o = k * 6;
      const shell = f.rows > 0 ? f.ray(3, s[o]!, s[o + 1]!, s[o + 2]!, s[o + 3]!, s[o + 4]!, s[o + 5]!, reach, 100) : Infinity;
      if (shell < reach) met++;
    }
    times.push(((performance.now() - t) * 1000) / SHOTS);
  }
  return { us: least(times), met: met / REPS };
}

/** Microseconds a blast at the points adds: one gather within 8 m, then `bodies` shield tests. */
function perBlast(f: Fields, s: Float64Array, bodies: number): number {
  const times: number[] = [];
  let sum = 0;
  for (let rep = 0; rep < REPS; rep++) {
    const t = performance.now();
    for (let k = 0; k < SHOTS; k++) {
      const o = k * 6;
      const x = s[o]!, y = s[o + 1]!, z = s[o + 2]!;
      const set = f.rows > 0 ? f.gather(x, y, z, 8, 100, 3) : null;
      if (!set) continue;
      for (let b = 0; b < bodies; b++) sum += shields(set, x, y, z, x + s[o + 3]! * b, y, z + s[o + 5]! * b);
    }
    times.push(((performance.now() - t) * 1000) / SHOTS);
  }
  if (sum === 0.5) console.log(sum);
  return least(times);
}

const WALKERS = 256;
const STEPS = 60;

/**
 * Microseconds a walker's step costs, the quickest of REPS passes: WALKERS survivors stepping STEPS ticks each, every one
 * aimed at the middle of `shells` small shells round it (0 for none: the step's one compare).
 */
function perStep(shells: number): number {
  const w = flatWorld(4);
  const kind = w.kind("core:survivor");
  const p = w.reg.move[kind]!;
  const f = new Fields(4, 4);
  // A ring of shells 2.4 m round each point a walker starts at, close enough that each is in its reach.
  const at = (n: number): [number, number] => [40 + (n % 16) * 11, 40 + Math.floor(n / 16) * 11];
  for (let n = 0; n < 16 && shells > 0; n++) {
    const [x, z] = at(n);
    for (let k = 0; k < shells && f.rows < 128; k++) f.add(x + Math.sin((k * Math.PI * 2) / shells) * 2.6, 0.9, z + Math.cos((k * Math.PI * 2) / shells) * 2.6, 1.6, 7, RULE_TEAM, FIELD_BAR_IN | FIELD_STOP_IN, -8);
  }
  const bodies = Array.from({ length: WALKERS }, (_, i) => {
    const b = new Body();
    b.kind = kind;
    [b.x, b.z] = at(i % 16);
    b.grounded = true;
    return b;
  });
  const start = bodies.map((b) => [b.x, b.z]);
  const times: number[] = [];
  for (let rep = 0; rep < REPS; rep++) {
    bodies.forEach((b, i) => {
      [b.x, b.z] = start[i]!;
      b.y = b.vx = b.vy = b.vz = 0;
      b.grounded = true;
    });
    const t = performance.now();
    for (let tick = 1; tick <= STEPS; tick++) {
      for (let i = 0; i < WALKERS; i++) {
        const b = bodies[i]!;
        w.fields = f.rows > 0 ? bodyFields(f, b.x, b.y, b.z, 1.8, p.radius, b.vx, b.vy, b.vz, tick, 1, null) : null;
        stepBody(w, b, 0, 127, ((i * 4099) & 0xffff), 0, 0, p, TICK_DT);
        w.fields = null;
      }
    }
    times.push(((performance.now() - t) * 1000) / (WALKERS * STEPS));
  }
  return least(times);
}

export function benchFields(record: Row): void {
  const bare = perStep(0);
  perStep(1);
  perStep(8);
  const stepBare = perStep(0);
  record("a walker's step, no field (the table's one compare)", Math.min(bare, stepBare), "us");
  record("a walker's step added by 1 shell near, pressing it", Math.max(0, perStep(1) - Math.min(bare, stepBare)), "us", 0.1);
  record("a walker's step added by 8 shells near, pressing them", Math.max(0, perStep(8) - Math.min(bare, stepBare)), "us", 0.6);
  const none = new Fields(CELLS, CELLS);
  const eight = table(8, 81);
  const many = table(64, 641);
  const fight = shots(5, null);
  // Warm every path first, so no row pays the first compile.
  for (let k = 0; k < 3; k++) {
    perShot(none, fight, 600);
    perShot(many, fight, 600);
    perShot(many, shots(6, many), 600);
    perBlast(many, fight, 10);
  }
  record("a shot's field test, no field", perShot(none, fight, 600).us, "us", 0.02);
  const e = perShot(eight, fight, 600);
  record("a shot's field test, 8 fields, none near", e.us, "us", 0.15);
  const m = perShot(many, fight, 600);
  record("a shot's field test, 64 fields, none near", m.us, "us", 0.15);
  record("shells those 600 m shots met (none should)", e.met + m.met, "");
  const aimed = shots(7, many);
  const hit = perShot(many, aimed, 600);
  record("a shot's field test that meets a shell, 64 fields", hit.us, "us", 0.4);
  record("of those, the share that met one", hit.met / SHOTS, "");
  // A blast in the fight, no field near; then a blast 30 m off a shell, with a field in its gather.
  record("a blast's added cost, 64 fields, none near", perBlast(many, fight, 10), "us", 0.5);
  const close = new Float64Array(aimed);
  for (let k = 0; k < SHOTS; k++) {
    // 2 m outside the shell it was aimed at, so the gather keeps it.
    close[k * 6] = aimed[k * 6]! + aimed[k * 6 + 3]! * 28;
    close[k * 6 + 2] = aimed[k * 6 + 2]! + aimed[k * 6 + 5]! * 28;
  }
  perBlast(many, close, 10);
  record("a blast's added cost, a shell 2 m off, 10 bodies", perBlast(many, close, 10), "us", 0.5);
}

if (import.meta.main) {
  let misses = 0;
  const record: Row = (name, value, unit, budget = null) => {
    if (budget !== null && value > budget) misses++;
    const verdict = budget === null ? "" : value <= budget ? `  ok (budget ${budget})` : `  MISS (budget ${budget})`;
    console.log(`  ${name.padEnd(58)} ${value.toFixed(value < 10 ? 4 : 1).padStart(12)} ${unit}${verdict}`);
  };
  console.log("\nThe field table, 8 km map");
  benchFields(record);
  console.log(misses === 0 ? "\nevery row within its budget" : `\n${misses} rows over budget`);
  process.exit(misses === 0 ? 0 : 1);
}
