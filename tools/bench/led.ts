// The led body's cost (server/led.ts): 32 survivors the server walks round walls, back and forth, against the same walks
// played by keys: each survivor's input for every tick is what the server pressed for it in the first run. A watcher
// stands among them. `bun tools/bench/led.ts` runs it alone, on a server of its own.
//
// Each row gives the server's tick (median and 99th), the time of the led system alone (its turn before the step and
// what it hears after each body's), and the bytes a second sent to one walker and to the watcher.
//
// Then 8 led survivors in the flight suit, flown back and forth over a wall (server/led-suit.ts), against the same
// trips flown as Cast flies its people (server/cast/host.ts suitFly): 8 suited survivors nobody plays, each given one
// landing gate, while 8 players stand by, so both worlds send as many snapshots. The flight's row is timed in both.
//
// Then 16 of Sir. EE's wood runs at once (server/ee/jobs.ts) in one wood, each with a box of its own 40 m from where
// it was asked, for two minutes of the game's time, against the same 16 standing idle: the tick, the jobs' own time
// in it, the trips made, and the bytes a second to one of them.

import { cpus, loadavg } from "node:os";
import { suitedFlyer } from "../../server/commands/flight.ts";
import { GATE_LAND } from "../../shared/flight/course.ts";
import type { LoopbackEnd } from "../../shared/net/loopback.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { writeMap, type MapStatic } from "../../shared/world/mapfile.ts";
import { WOOD_CORNER, wood, type WoodNode } from "../../tests/fixtures/gather.ts";
import { suitUp, wall } from "../../tests/fixtures/led-suit.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { Harness } from "../../tests/fixtures/net.ts";

type Section = (title: string) => void;
type Row = (name: string, value: number, unit: string, budget?: number | null) => void;

const WALKERS = 32;
/** Seconds walked before the measured ones, and the seconds measured. */
const SETTLE = 3, SECONDS = 30;
/** Metres from a walker's start to its wall, and to the far end of its walk. */
const WALL = 6, FAR = 14;

/** Where walker `i` starts: eight to a row, 24 m apart, the rows 40 m apart. */
const startOf = (i: number): { x: number; z: number } => ({ x: 44 + (i % 8) * 24, z: 50 + Math.floor(i / 8) * 40 });

/** Flat ground with a wall 6 m wide across each walker's way. */
function walled(): Uint8Array<ArrayBuffer> {
  const statics: MapStatic[] = [];
  for (let i = 0; i < WALKERS; i++) for (const o of [-1.5, 1.5]) statics.push({ kind: "core:wall", x: startOf(i).x + o, y: 1.5, z: startOf(i).z + WALL, yaw: 0 });
  return writeMap(flatMap(4, { id: "bench:led", statics }));
}

type Keys = [x: number, z: number, yaw: number, pitch: number, buttons: number];

export interface LedRun {
  /** The tick in ms. */
  median: number;
  p99: number;
  /** Microseconds a tick in the led system, for all its walkers. */
  led: number;
  /** Bytes a second sent to the first walker, and to the watcher. */
  walker: number;
  watcher: number;
  /** Trips that ended there, and trips given up. */
  arrived: number;
  blocked: number;
  /** The keys each tick stepped each walker with, by tick. */
  keys: Map<number, Keys[]>;
}

/** The walks, led by the server, or played: each walker given `keys` as its own input. */
export function runLed(keys: ReadonlyMap<number, Keys[]> | null): LedRun {
  const h = new Harness({}, 7, 30, { dev: true, wild: false, map: walled() });
  try {
    const walkers = Array.from({ length: WALKERS }, (_, i) => h.join(`w${i}`));
    const watcher = h.join("watcher");
    h.run(1000);
    for (const s of [...walkers, watcher]) s.text("enablecheats");
    h.run(500);
    walkers.forEach((s, i) => s.text(`tp ${startOf(i).x} ${startOf(i).z}`));
    watcher.text(`tp ${startOf(11).x + 12} ${startOf(11).z + 7}`);
    h.run(1000);
    const led = h.host.led, clients = walkers.map((s) => h.client(s)!);
    const out: LedRun = { median: 0, p99: 0, led: 0, walker: 0, watcher: 0, arrived: 0, blocked: 0, keys: new Map() };
    // Each walker goes to the far end of its walk and back, for as long as the run lasts.
    const far = new Uint8Array(WALKERS);
    const send = (i: number): void => {
      const c = clients[i]!, at = startOf(i);
      far[i] = far[i] ? 0 : 1;
      if (led.take(c) !== "" || led.go(c, at.x, NaN, at.z + (far[i] ? FAR : 0), { run: true }) !== "") throw new Error(`walker ${i} could not be led`);
    };
    let measuring = false, spent = 0;
    if (!keys) {
      // After the host's own listener, which hands the body back when a trip ends.
      led.onTrip.on((c, arrived) => {
        if (measuring) arrived ? out.arrived++ : out.blocked++;
        send(clients.indexOf(c));
      });
      const before = led.beforeStep.bind(led), stepped = led.stepped.bind(led);
      led.beforeStep = () => {
        const t = performance.now();
        before();
        spent += performance.now() - t;
      };
      led.stepped = (c, dx, dz, p) => {
        // The keys this tick stepped it with, read here: a lead that ends in the tick lets go of them.
        (out.keys.get(h.world.tick) ?? out.keys.set(h.world.tick, []).get(h.world.tick)!)[clients.indexOf(c)] = [c.heldX, c.heldZ, c.heldYaw, c.heldPitch, c.heldButtons];
        const t = performance.now();
        stepped(c, dx, dz, p);
        spent += performance.now() - t;
      };
      for (let i = 0; i < WALKERS; i++) send(i);
    }
    const times: number[] = [];
    const tick = h.server.tick.bind(h.server);
    h.server.tick = () => {
      const T = h.world.tick + 1, given = keys?.get(T);
      if (given) for (let i = 0; i < WALKERS; i++) clients[i]!.inputs.set(T, ...given[i]!);
      const t = performance.now();
      tick();
      if (measuring) times.push(performance.now() - t);
      if (!keys) {
        const row = out.keys.get(T) ?? out.keys.set(T, []).get(T)!;
        for (let i = 0; i < WALKERS; i++) row[i] ??= [clients[i]!.heldX, clients[i]!.heldZ, clients[i]!.heldYaw, clients[i]!.heldPitch, clients[i]!.heldButtons];
      }
    };
    h.run(SETTLE * 1000);
    measuring = true;
    spent = 0;
    const sent = (s: typeof watcher): number => (h.client(s)!.conn as LoopbackEnd).bytesSent;
    const from = [sent(walkers[0]!), sent(watcher)];
    h.run(SECONDS * 1000);
    measuring = false;
    times.sort((a, b) => a - b);
    out.median = times[times.length >> 1]!;
    out.p99 = times[Math.floor(times.length * 0.99)]!;
    out.led = (spent * 1000) / times.length;
    out.walker = (sent(walkers[0]!) - from[0]!) / SECONDS;
    out.watcher = (sent(watcher) - from[1]!) / SECONDS;
    return out;
  } finally {
    h.host.shutdown();
  }
}

const SUITS = 8;
/** Where suit `i`'s trips begin and end, 176 m apart, and the wall 9 m high between. */
const laneOf = (i: number): number => 30 + i * 28;
const NEAR_Z = 40, FAR_Z = 216, WALL_Z = 128;

export interface SuitRun {
  /** The tick in ms. */
  median: number;
  p99: number;
  /** Microseconds a tick in the flight's row, for all its flyers: the median and the 99th. */
  flight: number;
  flight99: number;
  /** Microseconds a tick in the led system, for all its flyers. */
  led: number;
  /** Bytes a second sent to the first of the eight players, and to the watcher. */
  player: number;
  watcher: number;
  /** Trips that ended there, and trips given up. */
  arrived: number;
  blocked: number;
}

/** The flights: of led players, or of suited survivors nobody plays, flown as Cast flies its own. */
export function runSuits(led: boolean): SuitRun {
  const statics: MapStatic[] = [];
  for (let i = 0; i < SUITS; i++) statics.push(...wall(laneOf(i), WALL_Z, 12, 3));
  const h = new Harness({}, 7, 30, { dev: true, wild: false, map: writeMap(flatMap(4, { id: "bench:led-suits", statics })) });
  try {
    const players = Array.from({ length: SUITS }, (_, i) => h.join(`p${i}`));
    const watcher = h.join("watcher");
    h.run(1000);
    for (const s of [...players, watcher]) s.text("enablecheats");
    h.run(500);
    players.forEach((s, i) => s.text(`tp ${laneOf(i) + (led ? 0 : 6)} ${NEAR_Z}`));
    watcher.text(`tp 128 ${WALL_Z - 20}`);
    h.run(1000);
    const host = h.host, world = h.world, ents = world.ents, flight = host.flight, lead = host.led, clients = players.map((s) => h.client(s)!);
    const out: SuitRun = { median: 0, p99: 0, flight: 0, flight99: 0, led: 0, player: 0, watcher: 0, arrived: 0, blocked: 0 };
    const far = new Uint8Array(SUITS);
    let measuring = false, spent = 0, row = 0;
    const rows: number[] = [], times: number[] = [];
    // The flight's row: its turn, and what it hears after each of its bodies' steps.
    const step = flight.step.bind(flight), heard = flight.stepped.bind(flight);
    flight.step = (tick) => {
      const t = performance.now();
      step(tick);
      row += performance.now() - t;
    };
    flight.stepped = (f, b) => {
      const t = performance.now();
      heard(f, b);
      row += performance.now() - t;
    };
    const bodies: number[] = [];
    if (led) {
      players.forEach((s) => suitUp(h, s));
      const send = (i: number): void => {
        const c = clients[i]!;
        far[i] = far[i] ? 0 : 1;
        if (lead.take(c) !== "" || lead.go(c, laneOf(i), NaN, far[i] ? FAR_Z : NEAR_Z, { run: true, fly: true }) !== "" || !lead.flying(c)) throw new Error(`suit ${i} could not be flown`);
      };
      // After the host's own listener, which hands the body back when a trip ends.
      lead.onTrip.on((c, arrived) => {
        if (measuring) arrived ? out.arrived++ : out.blocked++;
        send(clients.indexOf(c));
      });
      const before = lead.beforeStep.bind(lead), stepped = lead.stepped.bind(lead);
      lead.beforeStep = () => {
        const t = performance.now(), had = row;
        before();
        spent += performance.now() - t - (row - had);
      };
      lead.stepped = (c, dx, dz, p) => {
        const t = performance.now(), had = row;
        stepped(c, dx, dz, p);
        spent += performance.now() - t - (row - had);
      };
      for (let i = 0; i < SUITS; i++) send(i);
    } else {
      for (let i = 0; i < SUITS; i++) {
        const e = suitedFlyer(host, laneOf(i), 0.05, NEAR_Z, 0, false, "core:survivor");
        if (e < 0) throw new Error(`no room for suit ${i}`);
        ents.flags[e] = ents.flags[e]! | F_GROUNDED;
        bodies.push(e);
        far[i] = 1;
      }
    }
    /** One of Cast's suitFly calls for body `i`: one landing gate at its trip's end, and its flight let go once it is down there. */
    const castFly = (i: number): void => {
      const e = bodies[i]!, x = laneOf(i), z = far[i] ? FAR_Z : NEAR_Z, f = flight.fly(e);
      if (!f) throw new Error(`suit ${i} is not flown`);
      const c = f.course;
      if (f.target >= 0 || c.n !== 1 || c.kind[0] !== GATE_LAND || c.gx[0] !== x || c.gz[0] !== z) {
        f.target = -1;
        f.loop = false;
        c.clear().add(GATE_LAND, x, Math.max(world.hf.heightAt(x, z), world.structs.topIn(x, z, x, z)), z, 0, 1, 2, 2, 2.5);
      }
      if (!f.pilot.done || (ents.flags[e]! & F_GROUNDED) === 0) return;
      flight.stop(e);
      if (measuring) out.arrived++;
      far[i] = far[i] ? 0 : 1;
    };
    const tick = h.server.tick.bind(h.server);
    h.server.tick = () => {
      for (let i = 0; i < bodies.length; i++) castFly(i);
      row = 0;
      const t = performance.now();
      tick();
      if (!measuring) return;
      times.push(performance.now() - t);
      rows.push(row * 1000);
    };
    h.run(SETTLE * 1000);
    measuring = true;
    spent = 0;
    const sent = (s: typeof watcher): number => (h.client(s)!.conn as LoopbackEnd).bytesSent;
    const from = [sent(players[0]!), sent(watcher)];
    h.run(SECONDS * 1000);
    measuring = false;
    times.sort((a, b) => a - b);
    rows.sort((a, b) => a - b);
    out.median = times[times.length >> 1]!;
    out.p99 = times[Math.floor(times.length * 0.99)]!;
    out.flight = rows[rows.length >> 1]!;
    out.flight99 = rows[Math.floor(rows.length * 0.99)]!;
    out.led = (spent * 1000) / times.length;
    out.player = (sent(players[0]!) - from[0]!) / SECONDS;
    out.watcher = (sent(watcher) - from[1]!) / SECONDS;
    return out;
  } finally {
    h.host.shutdown();
  }
}

export function benchLedSuits(section: Section, record: Row): void {
  section(`Led suits: ${SUITS} led survivors flown ${FAR_Z - NEAR_Z} m over a wall and back for ${SECONDS} s, and the same trips flown as Cast flies its people`);
  const led = runSuits(true), cast = runSuits(false);
  record("led: trips given up", led.blocked, "", 0);
  for (const [name, r] of [["led", led], ["cast", cast]] as const) {
    record(`${name}: trips flown and landed`, r.arrived, "");
    record(`${name}: tick time, median`, r.median, "ms");
    record(`${name}: tick time, 99th`, r.p99, "ms");
    record(`${name}: the flight's row, a tick, median`, r.flight, "µs");
    record(`${name}: the flight's row, a tick, 99th`, r.flight99, "µs");
    record(`${name}: the flight's row, a flyer a tick, median`, r.flight / SUITS, "µs", 15);
    record(`${name}: downstream to a player`, r.player, "B/s");
    record(`${name}: downstream to the watcher`, r.watcher, "B/s");
  }
  record("led: the led system besides, a flyer a tick", led.led / SUITS, "µs", 2);
}

export function benchLed(section: Section, record: Row): void {
  section(`Led bodies: ${WALKERS} survivors walked round walls by the server for ${SECONDS} s, and the same walks played by keys`);
  const led = runLed(null), played = runLed(led.keys);
  record("led: trips that arrived", led.arrived, "");
  record("led: trips given up", led.blocked, "", 0);
  for (const [name, r] of [["led", led], ["played", played]] as const) {
    record(`${name}: tick time, median`, r.median, "ms");
    record(`${name}: tick time, 99th`, r.p99, "ms");
    record(`${name}: downstream to a walker`, r.walker, "B/s");
    record(`${name}: downstream to the watcher`, r.watcher, "B/s");
  }
  record("led: the led system, a tick", led.led, "µs");
  record("led: the led system, a walker a tick", led.led / WALKERS, "µs", 2);
  record("led over played: tick time, median, a walker", ((led.median - played.median) * 1000) / WALKERS, "µs");
}

const WORKERS = 16;
/** Seconds of the game's time measured, and metres from where a worker is asked to its box. */
const WOOD_SECONDS = 120, BOX_OFF = 40;
/** Trees a side of the wood, and the metres between them: 144 trees in 55 m, inside one chunk. */
const TREES = 12, TREE_GAP = 5;

/** Where worker `i` is asked from: eight along each of two edges of the wood, 7 m apart; and which way its box lies. */
const askedAt = (i: number): { x: number; z: number; out: number } => ({ x: WOOD_CORNER + 7.5 + (i % 8) * 7, z: i < 8 ? WOOD_CORNER - 2 : WOOD_CORNER + 62, out: i < 8 ? -1 : 1 });

export interface WoodRun {
  /** The tick in ms. */
  median: number;
  p99: number;
  /** Microseconds a tick in the jobs' own code, for all of them: its turn, and what it does as a trip of it ends. */
  jobs: number;
  /** Trips made, items stored, and jobs still running at the end. */
  trips: number;
  stored: number;
  running: number;
  /** Bytes a second sent to the first worker. */
  worker: number;
}

/** Sixteen survivors in the wood with hatchets and a home box each: at work for Sir. EE, or standing idle. */
export function runWood(work: boolean): WoodRun {
  const nodes: WoodNode[] = [];
  for (let k = 0; k < TREES * TREES; k++) nodes.push({ kind: "core:tree", x: WOOD_CORNER + 4.5 + (k % TREES) * TREE_GAP, z: WOOD_CORNER + 4.5 + Math.floor(k / TREES) * TREE_GAP });
  const h = new Harness({}, 7, 30, { dev: true, wild: false, map: wood(nodes) });
  try {
    const workers = Array.from({ length: WORKERS }, (_, i) => h.join(`w${i}`));
    h.run(1000);
    for (const s of workers) s.text("enablecheats");
    h.run(500);
    for (const s of workers) s.text("give core:hatchet 3");
    h.run(300);
    // Each sets its box down 3 m ahead, makes it its home box, and goes to where it is asked from.
    workers.forEach((s, i) => s.text(`tp ${askedAt(i).x} ${askedAt(i).z + askedAt(i).out * (BOX_OFF - 3)}`));
    workers.forEach((_, i) => Object.assign(h.pilots[i]!, { yaw: askedAt(i).out > 0 ? 0 : Math.PI, pitch: -0.4 }));
    h.run(500);
    for (const line of ["place storage_box", "ee box"]) {
      for (const s of workers) s.text(line);
      h.run(300);
    }
    workers.forEach((s, i) => s.text(`tp ${askedAt(i).x} ${askedAt(i).z}`));
    h.run(1000);
    const jobs = h.host.jobs, clients = workers.map((s) => h.client(s)!);
    const lacking = workers.find((_, i) => (h.host.ee.state(clients[i]!)?.home ?? 0) === 0);
    if (lacking) throw new Error(`${lacking.name} has no home box: ${lacking.log.slice(-3).map((l) => l.text).join(" / ")}`);
    let measuring = false, spent = 0;
    const step = jobs.step.bind(jobs), tripped = jobs.tripped.bind(jobs);
    jobs.step = (tick) => {
      const t = performance.now();
      step(tick);
      spent += performance.now() - t;
    };
    jobs.tripped = (c, arrived, why) => {
      const t = performance.now(), mine = tripped(c, arrived, why);
      spent += performance.now() - t;
      return mine;
    };
    if (work) for (const s of workers) s.text("ee wood");
    const times: number[] = [];
    const tick = h.server.tick.bind(h.server);
    h.server.tick = () => {
      const t = performance.now();
      tick();
      if (measuring) times.push(performance.now() - t);
    };
    h.run(1000);
    if (work && jobs.count !== WORKERS) throw new Error(`${jobs.count} of ${WORKERS} jobs began`);
    measuring = true;
    spent = 0;
    const sent = (): number => (clients[0]!.conn as LoopbackEnd).bytesSent, from = sent();
    h.run(WOOD_SECONDS * 1000);
    measuring = false;
    times.sort((a, b) => a - b);
    const states = clients.map((c) => h.host.ee.state(c)!);
    return {
      median: times[times.length >> 1]!, p99: times[Math.floor(times.length * 0.99)]!, jobs: (spent * 1000) / times.length,
      trips: states.reduce((n, st) => n + st.trips, 0), stored: states.reduce((n, st) => n + st.stored, 0), running: jobs.count,
      worker: (sent() - from) / WOOD_SECONDS,
    };
  } finally {
    h.host.shutdown();
  }
}

export function benchWood(section: Section, record: Row): void {
  section(`Wood runs: ${WORKERS} of Sir. EE's at once in a wood of ${TREES * TREES} trees, boxes ${BOX_OFF} m off, for ${WOOD_SECONDS} s; and the same ${WORKERS} standing idle`);
  const work = runWood(true), idle = runWood(false);
  record("at work: trips made", work.trips, "");
  record("at work: items stored", work.stored, "");
  record("at work: jobs still running at the end", work.running, "");
  for (const [name, r] of [["at work", work], ["idle", idle]] as const) {
    record(`${name}: tick time, median`, r.median, "ms");
    record(`${name}: tick time, 99th`, r.p99, "ms");
    record(`${name}: downstream to one of them`, r.worker, "B/s");
  }
  record("at work: the jobs' own code, a tick", work.jobs, "µs");
  record("at work: the jobs' own code, a worker a tick", work.jobs / WORKERS, "µs", 2);
  record("idle: the jobs' own code, a tick", idle.jobs, "µs");
}

if (import.meta.main) {
  console.log(`${cpus()[0]?.model ?? "unknown CPU"}, ${cpus().length} cores, load ${loadavg()[0]!.toFixed(1)}, Bun ${Bun.version}`);
  const section: Section = (title) => console.log(`\n${title}`);
  const row: Row = (name, value, unit, budget = null) => console.log(`  ${name.padEnd(48)} ${value.toFixed(Math.abs(value) < 10 ? 3 : 1).padStart(12)} ${unit}${budget === null ? "" : value <= budget ? `  ok (budget ${budget})` : `  OVER (budget ${budget})`}`);
  // `suits` runs the flights alone, `walk` the walks alone, `wood` the wood runs alone.
  const only = process.argv[2];
  if (!only || only === "walk") benchLed(section, row);
  if (!only || only === "suits") benchLedSuits(section, row);
  if (!only || only === "wood") benchWood(section, row);
}
