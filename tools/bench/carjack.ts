// bun tools/bench/carjack.ts [--quiet|--active] [--proof]
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { Harness } from "../../tests/fixtures/net.ts";

const CARS = 16;
const TICKS = 90;

interface Pair { car: number; driver: number; thief: number }
interface Meter { ms: number; calls: number }

function profile(h: Harness) {
  const meter = (): Meter => ({ ms: 0, calls: 0 });
  const rows = { beforeStep: meter(), finishMoves: meter(), pins: meter(), falls: meter() };
  let parent: Meter | undefined;
  // A fall can start inside finishMoves, which itself runs inside beforeStep.
  function watch(target: object, key: string, row: Meter) {
    const method = Reflect.get(target, key);
    if (typeof method !== "function") throw new Error(`Missing timing hook ${key}`);
    Reflect.set(target, key, function (this: object, ...args: unknown[]) {
      const outer = parent, start = performance.now();
      parent = row;
      try { return Reflect.apply(method, this, args); }
      finally {
        const ms = performance.now() - start;
        row.ms += ms;
        row.calls++;
        if (outer) outer.ms -= ms;
        parent = outer;
      }
    });
  }
  const { urban, falls } = h.host;
  watch(urban, "beforeStep", rows.beforeStep);
  if ("finishMoves" in urban) watch(urban, "finishMoves", rows.finishMoves);
  watch(urban, "pin", rows.pins);
  watch(falls, "knock", rows.falls);
  watch(falls, "step", rows.falls);
  return rows;
}

function park(h: Harness, proof: boolean): Pair[] {
  const { urban } = h.host, { ents } = h.world;
  const pairs: Pair[] = [], stand = [0, 0, 0];
  let seatedAt = h.world.tick;
  for (let i = 0; i < CARS; i++) {
    const x = 24 + (i % 4) * 16, z = 24 + Math.floor(i / 4) * 16;
    const car = h.host.spawnVehicle("core:compact", x, z);
    if (car < 0) throw new Error(`Cannot park compact ${i}`);
    const seat = h.reg.vehicle[ents.kind[car]!]!.seats.find(s => s.driver)!;
    urban.door(car, seat, .4, stand);
    const driver = h.host.spawnCreature("core:survivor", stand[0]!, stand[2]!, 1);
    if (driver < 0 || urban.seatNpc(driver, car) !== RESULT_OK) throw new Error(`Driver ${i} cannot enter`);
    seatedAt = urban.occupancy.pending(ents.pid[driver]!)!.dueAt;
    pairs.push({ car, driver, thief: -1 });
  }
  // The proof only needs the entry commit. A measured run warms the parked world at normal ticks.
  if (proof) h.world.tick = seatedAt - 1;
  while (h.world.tick < seatedAt + (proof ? 0 : 45)) h.server.tick();
  for (const pair of pairs) {
    const { car, driver } = pair, seat = h.reg.vehicle[ents.kind[car]!]!.seats.find(s => s.driver)!;
    if (urban.occupancy.control(ents.pid[car]!)?.actor !== ents.pid[driver]) throw new Error("Driver missed the wheel");
    urban.door(car, seat, .4, stand);
    pair.thief = h.host.spawnCreature("core:civilian", stand[0]! + Math.sign(seat.entry[0]) * .55, stand[2]! + .35, 1);
    if (pair.thief < 0) throw new Error("Cannot place the thief at the door");
    h.host.creatures.mind.stay(pair.thief, 0xffffffff);
  }
  return pairs;
}

function trial(active: boolean, proof: boolean) {
  const h = new Harness({}, 1, 30, { dev: true, clips: NO_CLIPS, rigs: [], wild: false, map: writeMap(flatMap(2)) });
  try {
    const pairs = park(h, proof), { urban, falls } = h.host, { ents } = h.world;
    const rows = profile(h), ticks = proof ? 3 : TICKS, times: number[] = [];
    let peakDown = 0, due = 0;
    if (active) {
      const before = h.server.onBeforeStep;
      h.server.onBeforeStep = () => {
        h.server.onBeforeStep = before;
        for (const { car, thief } of pairs) {
          const result = urban.jackNpc(thief, car);
          if (result !== RESULT_OK) throw new Error(`Thief ${thief} cannot pull (result ${result})`);
        }
        before?.();
      };
    }
    for (let i = 0; i < ticks; i++) {
      const start = performance.now();
      h.server.tick();
      times.push(performance.now() - start);
      peakDown = Math.max(peakDown, falls.count);
      if (active && i === 0) {
        due = urban.occupancy.pending(ents.pid[pairs[0]!.thief]!)!.dueAt;
        for (const { thief, driver } of pairs) {
          const action = urban.occupancy.pending(ents.pid[thief]!);
          if (action?.kind !== "carjack" || action.dueAt !== due || action.victim !== ents.pid[driver]) throw new Error("Missing wind-up");
        }
      }
      if (active && h.world.tick === due) {
        for (const { car, thief } of pairs) {
          const pid = ents.pid[car]!;
          if (urban.occupancy.occupant(pid, "driver") !== ents.pid[thief] || urban.occupancy.control(pid)?.actor !== 0) throw new Error("Missing haul");
        }
      }
    }
    const completed = active && !proof;
    for (const { car, driver, thief } of pairs) {
      const wheel = urban.occupancy.control(ents.pid[car]!);
      if (wheel?.actor !== ents.pid[completed ? thief : driver]) throw new Error("Wrong driver at the end of the trial");
    }
    if (peakDown !== (completed ? CARS : 0) || falls.stats.fell !== peakDown || falls.stats.rose !== peakDown || falls.stats.refused !== 0 ||
        rows.beforeStep.calls !== ticks || rows.falls.calls !== ticks + peakDown || rows.pins.calls < CARS * ticks ||
        (rows.finishMoves.calls > 0) !== completed) throw new Error(`Incomplete sample: ${JSON.stringify({ rows, peakDown, stats: falls.stats })}`);
    const total = times.reduce((a, b) => a + b, 0);
    const shares = Object.fromEntries(Object.entries(rows).map(([key, row]) => [key, {
      calls: row.calls, msPerTick: row.ms / ticks, percent: row.ms / total * 100,
    }]));
    times.sort((a, b) => a - b);
    return { scene: active ? "16 jacks" : "quiet", proof, ticks, p50Ms: times[Math.floor(ticks * .5)]!,
      p99Ms: times[Math.floor(ticks * .99)]!, shares, falls: falls.stats.fell, rose: falls.stats.rose };
  } finally { h.host.shutdown(); }
}

export function carjackBench(args: string[]): void {
  if (args.some(a => !["--quiet", "--active", "--proof"].includes(a)) || (args.includes("--quiet") && args.includes("--active"))) {
    throw new Error("Usage: bun tools/bench/carjack.ts [--quiet|--active] [--proof]");
  }
  const modes = args.includes("--quiet") ? [false] : args.includes("--active") ? [true] : [false, true];
  for (const active of modes) console.log(JSON.stringify(trial(active, args.includes("--proof"))));
}

export function benchCarjacks(section: (name: string) => void, record: (name: string, value: number, unit: string, budget?: number) => void): void {
  section("Sixteen compacts with a driver at each wheel and a thief at each door");
  const quiet = trial(false, false), active = trial(true, false);
  for (const row of [quiet, active]) {
    record(`carjack ${row.scene}: tick median`, row.p50Ms, "ms");
    record(`carjack ${row.scene}: tick 99th percentile`, row.p99Ms, "ms");
    for (const [name, share] of Object.entries(row.shares)) record(`carjack ${row.scene}: ${name} share of tick time`, share.percent, "%");
  }
  record("sixteen jacks added to the tick median", active.p50Ms - quiet.p50Ms, "ms", .05);
}

if (import.meta.main) carjackBench(process.argv.slice(2));
