// Rows for the field table (shared/sim/fields.ts) on an 8 km map: what a shot's field test costs with no field, and with
// 8 and 64 fields none near it; a shot that meets a shell; and what a blast adds by gathering the fields near it once and
// asking each body whether a shell stands between; and a walker's step with 0, 1 and 8 shells near it, pressing them.
// A swimmer's step and a step in a dry shell under the sea time the water test as bodies ask it.
// `bun tools/bench/fields.ts` runs these alone; pin it with taskset.

import { FIELD_BAR_IN, FIELD_DRY, FIELD_STOP_IN } from "../../shared/sim/field-flags.ts";
import { Fields, RULE_TEAM, bodyFields, shields } from "../../shared/sim/fields.ts";
import { Rng } from "../../shared/rng.ts";
import { TICK_DT } from "../../shared/coords.ts";
import { Body, MODE_SWIM, MODE_WALK, stepBody } from "../../shared/sim/character.ts";
import { flatWorld } from "../../tests/fixtures/world.ts";
import { Harness } from "../../tests/fixtures/net.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { fieldsModule, strangerShell } from "../../tests/fixtures/fields.ts";
import { writeMap } from "../../shared/world/mapfile.ts";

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

/** `table`'s fields again, each holding the water out as well. */
function dried(f: Fields): Fields {
  const out = new Fields(CELLS, CELLS);
  for (let i = 0; i < f.rows; i++) out.add(f.x[i]!, f.y[i]!, f.z[i]!, f.r1[i]!, 9, RULE_TEAM, FIELD_BAR_IN | FIELD_STOP_IN | FIELD_DRY, 0);
  return out;
}

/** Nanoseconds a water test takes at `points` (x, y, z packed), the quickest of REPS passes. */
function perTop(f: Fields, points: Float64Array): number {
  const n = points.length / 3, times: number[] = [];
  let sum = 0;
  for (let rep = 0; rep < REPS; rep++) {
    const t = performance.now();
    for (let k = 0; k < n; k++) sum += f.waterTop(points[k * 3]!, points[k * 3 + 1]!, points[k * 3 + 2]!, 50, 100);
    times.push(((performance.now() - t) * 1e6) / n);
  }
  if (sum === 0.5) console.log(sum);
  return least(times);
}

/** Points as bodies stand: round the fight, or inside the fields of `f` near their middles. */
function points(seed: number, inside: Fields | null): Float64Array {
  const rng = new Rng(seed), out = new Float64Array(SHOTS * 3);
  for (let k = 0; k < SHOTS; k++) {
    if (inside) {
      const i = rng.int(inside.rows), r = inside.r1[i]! * 0.5;
      out.set([inside.x[i]! + rng.range(-r, r), inside.y[i]! + rng.range(-r, r), inside.z[i]! + rng.range(-r, r)], k * 3);
    } else out.set([FIGHT[0] + rng.range(-40, 40), 40 + rng.range(-2, 2), FIGHT[1] + rng.range(-40, 40)], k * 3);
  }
  return out;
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
 * WALKERS survivors stepping STEPS ticks each from the middles of rings of `shells` small shells, one ring a 64 m cell.
 * Pressing, each walks at a shell. Not pressing, the ring hangs over their heads, within reach but out of the way; the
 * shells are asked about from where each set out, and it walks on as with none: what is timed is the asking alone.
 * `run` gives one pass's microseconds a step.
 */
function walkers(shells: number, press: boolean): { run(): number } {
  const w = flatWorld(16);
  const kind = w.kind("core:survivor");
  const p = w.reg.move[kind]!;
  const f = new Fields(16, 16);
  const ax = (n: number): number => 96 + (n % 4) * 256;
  const az = (n: number): number => 96 + Math.floor(n / 4) * 256;
  for (let n = 0; n < 16 && shells > 0; n++) {
    for (let k = 0; k < shells && f.rows < 128; k++) f.add(ax(n) + Math.sin((k * Math.PI * 2) / shells) * 2.6, press ? 0.9 : 4.5, az(n) + Math.cos((k * Math.PI * 2) / shells) * 2.6, 1.6, 7, RULE_TEAM, FIELD_BAR_IN | FIELD_STOP_IN, -8);
  }
  const bodies = Array.from({ length: WALKERS }, () => new Body());
  return {
    run(): number {
      bodies.forEach((b, i) => {
        b.kind = kind;
        b.x = ax(i % 16);
        b.z = az(i % 16);
        b.y = b.vx = b.vy = b.vz = 0;
        b.grounded = true;
      });
      const t = performance.now();
      for (let tick = 1; tick <= STEPS; tick++) {
        for (let i = 0; i < WALKERS; i++) {
          const b = bodies[i]!;
          const gx = press ? b.x : ax(i % 16), gz = press ? b.z : az(i % 16);
          w.fields = f.rows > 0 ? bodyFields(f, gx, b.y, gz, 1.8, p.radius, b.vx, b.vy, b.vz, tick, 1, null) : null;
          stepBody(w, b, 0, 127, press ? (i * 4099) & 0xffff : 0, 0, 0, p, TICK_DT);
          w.fields = null;
        }
      }
      return ((performance.now() - t) * 1000) / (WALKERS * STEPS);
    },
  };
}

/**
 * WALKERS survivors stepping STEPS ticks each, forward from 16 spots on the seabed of a sea 8 m deep. "dry land" is the
 * same with no sea; "swim" swims 2 m up with no dry field; "under" swims there under a dry shell whose foot is 4 m over
 * them; "in" walks on the seabed inside a dry shell 12 m across.
 */
function seaBodies(where: "dry land" | "swim" | "under" | "in"): { run(): number } {
  const w = flatWorld(16);
  const kind = w.kind("core:survivor");
  const p = w.reg.move[kind]!;
  const ax = (n: number): number => 96 + (n % 4) * 256;
  const az = (n: number): number => 96 + Math.floor(n / 4) * 256;
  if (where !== "dry land") w.hf.seaLevel = 8;
  const f = new Fields(16, 16);
  for (let n = 0; n < 16 && (where === "under" || where === "in"); n++) f.add(ax(n), where === "under" ? 18 : 0, az(n), 12, 7, RULE_TEAM, FIELD_DRY, -8);
  w.hf.dry = f.rows > 0 ? f : null;
  const swim = where === "swim" || where === "under";
  const bodies = Array.from({ length: WALKERS }, () => new Body());
  return {
    run(): number {
      bodies.forEach((b, i) => {
        b.kind = kind;
        b.x = ax(i % 16);
        b.z = az(i % 16);
        b.y = swim ? 2 : 0;
        b.vx = b.vy = b.vz = 0;
        b.mode = swim ? MODE_SWIM : MODE_WALK;
        b.grounded = !swim;
      });
      const t = performance.now();
      for (let tick = 1; tick <= STEPS; tick++) {
        w.hf.dryTick = tick;
        for (let i = 0; i < WALKERS; i++) stepBody(w, bodies[i]!, 0, 127, (i * 4099) & 0xffff, 0, 0, p, TICK_DT);
      }
      return ((performance.now() - t) * 1000) / (WALKERS * STEPS);
    },
  };
}

/** The quickest pass of each, the passes taken in turn so that a busy moment falls on all alike. */
function inTurn(runs: { run(): number }[], passes: number): number[] {
  const best = runs.map(() => Infinity);
  for (let k = 0; k < passes; k++) runs.forEach((r, i) => void (best[i] = Math.min(best[i]!, r.run())));
  return best;
}

export function benchFields(record: Row): void {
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
  const [bare, near1, near8, pressBare, press1, press8] = inTurn([walkers(0, false), walkers(1, false), walkers(8, false), walkers(0, true), walkers(1, true), walkers(8, true)], 25);
  record("a walker's step, no field (the table's one compare)", bare!, "us");
  record("a walker's step added by 1 shell near", Math.max(0, near1! - bare!), "us", 0.1);
  record("a walker's step added by 8 shells near", Math.max(0, near8! - bare!), "us", 0.6);
  record("a walker's step added by 1 shell it presses", Math.max(0, press1! - pressBare!), "us");
  record("a walker's step added by 8 shells it presses", Math.max(0, press8! - pressBare!), "us");
  const [land, swim, under, inside] = inTurn([seaBodies("dry land"), seaBodies("swim"), seaBodies("under"), seaBodies("in")], 25);
  record("a swimmer's step, no dry field", swim!, "us");
  record("a swimmer's step added by a dry shell over it", Math.max(0, under! - swim!), "us");
  record("a walker's step added by a dry shell under the sea", Math.max(0, inside! - land!), "us");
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
  // The water test every body asks a tick or more: no dry field, 64 none near, and inside one of 64.
  const dry = dried(many), round = points(8, null), within = points(9, dry);
  for (let k = 0; k < 3; k++) [perTop(none, round), perTop(dry, round), perTop(dry, within)];
  record("a water test, no dry field (the table's one compare)", perTop(none, round), "ns", 5);
  record("a water test, 64 dry fields, none near", perTop(dry, round), "ns", 20);
  record("a water test inside one of 64 dry fields", perTop(dry, within), "ns", 60);
}

/**
 * The engine on a server: its row of the tick and one feed compare for each of `players` sessions with 64 fields up and
 * nothing changing; the feed's bytes for a join and for a change; and a fight of `players` shooting at a shell, its
 * tick against the same fight with no shell.
 */
export function benchFieldEngine(record: Row, players = 30): void {
  const make = (shell: boolean) => {
    const mod = fieldsModule();
    const h = new Harness({}, 1, 30, { dev: true, map: writeMap(flatMap(16)), modules: [mod.def], log: () => {} });
    const m = mod.heard.m!;
    if (shell) for (let k = 0; k < 64; k++) m.fields.raise(strangerShell(64 + (k % 8) * 120, 1, 64 + Math.floor(k / 8) * 120, 6 + (k % 22) * 1.5));
    const s = Array.from({ length: players }, (_, i) => h.join(`p${i}`));
    h.run(1000);
    for (const c of s) h.say(c, "enablecheats");
    return { h, m, s };
  };
  const on = make(true);
  const e = on.h.host.fieldEngine;
  const clients = on.s.map((c) => on.h.client(c)!);
  const times: number[] = [];
  for (let rep = 0; rep < REPS; rep++) {
    const t = performance.now();
    for (let k = 0; k < 1000; k++) {
      e.step();
      for (const c of clients) e.sync(c);
    }
    times.push((performance.now() - t) / 1000);
  }
  record(`the engine's row and ${players} feed compares, 64 fields, idle`, least(times) * 1000, "us", 10);
  record("the feed told one joining session, 64 fields", e.toldBytes(clients[0]!), "B", 2048);
  const before = e.toldBytes(clients[0]!);
  on.m.fields.resize(0, 20, 1);
  on.h.run(200);
  record("the feed for one change, a session", e.toldBytes(clients[0]!) - before, "B", 40);
  // A change makes every session look at every row again, as the range look does each second.
  const changes: number[] = [];
  for (let rep = 0; rep < REPS; rep++) {
    const t = performance.now();
    for (let k = 0; k < 200; k++) {
      on.m.fields.resize(1, 7 + (k & 1), 1000);
      for (const c of clients) e.sync(c);
    }
    changes.push((performance.now() - t) / 200);
  }
  record(`a change told to ${players} sessions, 64 fields`, least(changes) * 1000, "us");
  on.h.host.shutdown();
  // One session walks 3 km off the 64 fields: what it is told as it leaves, and of a change there after.
  {
    const mod = fieldsModule();
    const h = new Harness({}, 1, 30, { dev: true, map: writeMap(flatMap(64)), modules: [mod.def], log: () => {} });
    for (let k = 0; k < 64; k++) mod.heard.m!.fields.raise(strangerShell(64 + (k % 8) * 120, 1, 64 + Math.floor(k / 8) * 120, 6 + (k % 22) * 1.5));
    const walker = h.join("walker");
    h.run(1000);
    h.say(walker, "enablecheats");
    h.say(walker, "tp 480 480");
    h.run(2000);
    const engine = h.host.fieldEngine, c = h.client(walker)!;
    const told = engine.toldBytes(c);
    h.say(walker, "tp 3800 3800");
    h.run(2000);
    record("the feed as one leaves 64 fields 3 km behind", engine.toldBytes(c) - told, "B");
    const away = engine.toldBytes(c);
    mod.heard.m!.fields.resize(0, 30, 1000);
    h.run(500);
    record("the feed for one change 3 km behind it, a session", engine.toldBytes(c) - away, "B");
    h.host.shutdown();
  }
  // The fight: every player 20 m from a shell in the middle, firing at it.
  const fight = (shell: boolean): number => {
    const { h, m, s } = make(false);
    if (shell) m.fields.raise(strangerShell(512, 1, 512, 15));
    s.forEach((c, i) => h.say(c, `tp ${(512 + Math.sin((i / players) * Math.PI * 2) * 36).toFixed(2)} ${(512 + Math.cos((i / players) * Math.PI * 2) * 36).toFixed(2)}`));
    s.forEach((_, i) => {
      const a = (i / players) * Math.PI * 2;
      h.pilots[i]!.yaw = Math.atan2(-Math.sin(a), -Math.cos(a));
    });
    h.run(1000);
    const item = (n: string): number => h.reg.index.get(`core:${n}`)!;
    const ticks: number[] = [];
    const server = h.server;
    const tick = server.tick.bind(server);
    server.tick = () => {
      const at = performance.now();
      tick();
      ticks.push(performance.now() - at);
    };
    for (let t = 0; t < 300; t++) {
      if (t % 3 === 0) s.forEach((c) => {
        const cl = h.client(c)!;
        h.host.projectiles.launch(cl, h.host.records.byPid.get(cl.pid)!, item("rifle_assault"), 0, item("round_advanced_rifle"), 1);
      });
      h.run(1000 / 30);
    }
    ticks.sort((a, b) => a - b);
    h.host.shutdown();
    return ticks[ticks.length >> 1]!;
  };
  const without = Math.min(fight(false), fight(false));
  const withShell = Math.min(fight(true), fight(true));
  record(`a ${players}-player fight's tick, no shell`, without, "ms");
  record(`a ${players}-player fight's tick, firing at a shell`, withShell, "ms");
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
  if (!process.argv.includes("--table")) {
    console.log("\nThe field engine on a server");
    benchFieldEngine(record);
  }
  console.log(misses === 0 ? "\nevery row within its budget" : `\n${misses} rows over budget`);
  process.exit(misses === 0 ? 0 : 1);
}
