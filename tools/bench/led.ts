// The led body's cost (server/led.ts): 32 survivors the server walks round walls, back and forth, against the same walks
// played by keys: each survivor's input for every tick is what the server pressed for it in the first run. A watcher
// stands among them. `bun tools/bench/led.ts` runs it alone, on a server of its own.
//
// Each row gives the server's tick (median and 99th), the time of the led system alone (its turn before the step and
// what it hears after each body's), and the bytes a second sent to one walker and to the watcher.

import { cpus, loadavg } from "node:os";
import type { LoopbackEnd } from "../../shared/net/loopback.ts";
import { writeMap, type MapStatic } from "../../shared/world/mapfile.ts";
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

if (import.meta.main) {
  console.log(`${cpus()[0]?.model ?? "unknown CPU"}, ${cpus().length} cores, load ${loadavg()[0]!.toFixed(1)}, Bun ${Bun.version}`);
  benchLed(
    (title) => console.log(`\n${title}`),
    (name, value, unit, budget = null) => console.log(`  ${name.padEnd(48)} ${value.toFixed(Math.abs(value) < 10 ? 3 : 1).padStart(12)} ${unit}${budget === null ? "" : value <= budget ? `  ok (budget ${budget})` : `  OVER (budget ${budget})`}`),
  );
}
