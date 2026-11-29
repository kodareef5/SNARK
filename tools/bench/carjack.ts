// bun tools/bench/carjack.ts [--quiet|--active|--knockdown-quiet|--knockdowns] [--proof]
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import { DOOR_STRIKE_SPEED } from "../../server/urban.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { Harness } from "../../tests/fixtures/net.ts";

const CARS = 16;
const TICKS = 90;

const SCENES = ["quiet", "active", "knockdown-quiet", "knockdowns"] as const;
type Scene = typeof SCENES[number];

interface Pair { car: number; driver: number; outside: number }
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

function park(h: Harness, proof: boolean, survivorOutside: boolean): Pair[] {
  const { urban } = h.host, { ents } = h.world;
  const pairs: Pair[] = [], stand = [0, 0, 0];
  let seatedAt = h.world.tick;
  for (let i = 0; i < CARS; i++) {
    const x = 24 + (i % 4) * 16, z = 24 + Math.floor(i / 4) * 16;
    const car = h.host.spawnVehicle("core:compact", x, z);
    if (car < 0) throw new Error(`Cannot park compact ${i}`);
    const seat = h.reg.vehicle[ents.kind[car]!]!.seats.find(s => s.driver)!;
    urban.door(car, seat, .4, stand);
    const driver = h.host.spawnCreature(survivorOutside ? "core:civilian" : "core:survivor", stand[0]!, stand[2]!, 1);
    if (driver < 0 || urban.seatNpc(driver, car) !== RESULT_OK) throw new Error(`Driver ${i} cannot enter`);
    seatedAt = urban.occupancy.pending(ents.pid[driver]!)!.dueAt;
    pairs.push({ car, driver, outside: -1 });
  }
  // The proof only needs the entry commit. A measured run warms the parked world at normal ticks.
  if (proof) h.world.tick = seatedAt - 1;
  while (h.world.tick < seatedAt + (proof ? 0 : 45)) h.server.tick();
  for (const pair of pairs) {
    const { car, driver } = pair, seat = h.reg.vehicle[ents.kind[car]!]!.seats.find(s => s.driver)!;
    if (urban.occupancy.control(ents.pid[car]!)?.actor !== ents.pid[driver]) throw new Error("Driver missed the wheel");
    urban.door(car, seat, .4, stand);
    pair.outside = h.host.spawnCreature(survivorOutside ? "core:survivor" : "core:civilian", stand[0]! + Math.sign(seat.entry[0]) * .55, stand[2]! + .35, 1);
    if (pair.outside < 0) throw new Error("Cannot place the body at the door");
    h.host.creatures.mind.stay(pair.outside, 0xffffffff);
  }
  return pairs;
}

function trial(scene: Scene, proof: boolean) {
  const active = scene === "active", knockdowns = scene === "knockdowns";
  const h = new Harness({}, 1, 30, { dev: true, clips: NO_CLIPS, rigs: [], wild: false, map: writeMap(flatMap(2)) });
  try {
    const pairs = park(h, proof, knockdowns || scene === "knockdown-quiet"), { urban, falls } = h.host, { ents } = h.world;
    const rows = profile(h), ticks = proof ? 3 : TICKS, times: number[] = [];
    const withoutFalls: number[] = [], fallTicks: number[] = [];
    let peakDown = 0, due = 0;
    if (active) {
      const before = h.server.onBeforeStep;
      h.server.onBeforeStep = () => {
        h.server.onBeforeStep = before;
        for (const { car, outside: thief } of pairs) {
          const result = urban.jackNpc(thief, car);
          if (result !== RESULT_OK) throw new Error(`Thief ${thief} cannot pull (result ${result})`);
        }
        before?.();
      };
    }
    for (let i = 0; i < ticks; i++) {
      // The normal impact starts on the ejection tick so the same part of the 90 ticks includes falls.
      if (knockdowns && i === (proof ? 0 : TICK_RATE + 9)) {
        const before = h.server.onBeforeStep;
        h.server.onBeforeStep = () => {
          h.server.onBeforeStep = before;
          if (!urban.onDoorStrike) throw new Error("Missing car impact handler");
          for (const { car, outside } of pairs) {
            const side = Math.sign(ents.x[outside]! - ents.x[car]!);
            ents.vx[outside] = side * 2.8;
            urban.onDoorStrike(car, outside, DOOR_STRIKE_SPEED, side, 0);
          }
          before?.();
        };
      }
      const previousFalls = rows.falls.ms, down = falls.count;
      const start = performance.now();
      h.server.tick();
      const elapsed = performance.now() - start, fallMs = rows.falls.ms - previousFalls;
      times.push(elapsed);
      withoutFalls.push(elapsed - fallMs);
      if (down || falls.count) fallTicks.push(fallMs);
      peakDown = Math.max(peakDown, falls.count);
      if (active && i === 0) {
        due = urban.occupancy.pending(ents.pid[pairs[0]!.outside]!)!.dueAt;
        for (const { outside: thief, driver } of pairs) {
          const action = urban.occupancy.pending(ents.pid[thief]!);
          if (action?.kind !== "carjack" || action.dueAt !== due || action.victim !== ents.pid[driver]) throw new Error("Missing wind-up");
        }
      }
      if (active && h.world.tick === due) {
        for (const { car, outside: thief } of pairs) {
          const pid = ents.pid[car]!;
          if (urban.occupancy.occupant(pid, "driver") !== ents.pid[thief] || urban.occupancy.control(pid)?.actor !== 0) throw new Error("Missing haul");
        }
      }
    }
    const completed = active && !proof;
    for (const { car, driver, outside } of pairs) {
      const wheel = urban.occupancy.control(ents.pid[car]!);
      if (wheel?.actor !== ents.pid[completed ? outside : driver]) throw new Error("Wrong driver at the end of the trial");
    }
    if (peakDown !== (completed || knockdowns ? CARS : 0) || falls.stats.fell !== peakDown || falls.stats.refused !== 0 ||
        rows.beforeStep.calls !== ticks || rows.falls.calls !== ticks + peakDown || rows.pins.calls < CARS * ticks ||
        (rows.finishMoves.calls > 0) !== completed) throw new Error(`Incomplete sample: ${JSON.stringify({ rows, peakDown, stats: falls.stats })}`);
    const total = times.reduce((a, b) => a + b, 0);
    const shares = Object.fromEntries(Object.entries(rows).map(([key, row]) => [key, {
      calls: row.calls, msPerTick: row.ms / ticks, percent: row.ms / total * 100,
    }]));
    const roseAt90 = proof ? undefined : falls.stats.rose, measuredFallsMs = rows.falls.ms;
    let extraTicks = 0;
    // Falls gives the bodies four seconds from impact, with one tick for a launch checkpoint.
    while (!proof && falls.count && fallTicks.length + extraTicks < 4 * TICK_RATE + 1) {
      h.server.tick();
      extraTicks++;
    }
    if (falls.stats.rose !== (proof ? 0 : peakDown) || falls.stats.fell !== peakDown) throw new Error("Fall recovery missed its deadline");
    const extraFallsMs = rows.falls.ms - measuredFallsMs;
    const fallEpisodeMs = fallTicks.reduce((ms, step) => ms + step, extraFallsMs);
    times.sort((a, b) => a - b);
    // Compare the same ticks in the quiet world, from the first grab through the default haul's last tick.
    const throughHaul = withoutFalls.slice(0, TICK_RATE + 22 + 1).sort((a, b) => a - b);
    withoutFalls.sort((a, b) => a - b);
    fallTicks.sort((a, b) => a - b);
    return { scene: active ? "16 jacks" : scene, proof, ticks, p50Ms: times[Math.floor(ticks * .5)]!,
      p99Ms: times[Math.floor(ticks * .99)]!, p50WithoutFallsMs: withoutFalls[Math.floor(ticks * .5)]!,
      p99WithoutFallsMs: withoutFalls[Math.floor(ticks * .99)]!, throughHaulP50WithoutFallsMs: throughHaul[Math.floor(throughHaul.length * .5)]!, ticksWithFalls: fallTicks.length,
      fallingP50Ms: fallTicks[Math.floor(fallTicks.length * .5)] ?? 0, shares, falls: falls.stats.fell, roseAt90, rose: falls.stats.rose,
      extraTicks, extraFallsMs, fallEpisodeMs };
  } finally { h.host.shutdown(); }
}

export function carjackBench(args: string[]): void {
  const scenes = SCENES.filter(scene => args.includes(`--${scene}`));
  if (args.some(a => a !== "--proof" && !SCENES.some(scene => a === `--${scene}`)) || scenes.length > 1) {
    throw new Error("Usage: bun tools/bench/carjack.ts [--quiet|--active|--knockdown-quiet|--knockdowns] [--proof]");
  }
  for (const scene of scenes.length ? scenes : SCENES) console.log(JSON.stringify(trial(scene, args.includes("--proof"))));
}

export function benchCarjacks(section: (name: string) => void, record: (name: string, value: number, unit: string, budget?: number) => void): void {
  section("Sixteen compacts with a driver at each wheel and a thief at each door");
  const quiet = trial("quiet", false), active = trial("active", false);
  const standing = trial("knockdown-quiet", false), knocked = trial("knockdowns", false);
  for (const row of [quiet, active, standing, knocked]) {
    record(`carjack ${row.scene}: tick median`, row.p50Ms, "ms");
    record(`carjack ${row.scene}: tick 99th percentile`, row.p99Ms, "ms");
    record(`carjack ${row.scene}: tick median without falls`, row.p50WithoutFallsMs, "ms");
    for (const [name, share] of Object.entries(row.shares)) record(`carjack ${row.scene}: ${name} share of tick time`, share.percent, "%");
  }
  record("sixteen ordinary knockdowns added to the tick median", knocked.p50Ms - standing.p50Ms, "ms");
  record("sixteen ordinary knockdowns: falling time through recovery", knocked.fallEpisodeMs, "ms");
  record("sixteen ejected drivers: falling time through recovery", active.fallEpisodeMs, "ms");
  record("sixteen jacks added to the tick median without falls", active.p50WithoutFallsMs - quiet.p50WithoutFallsMs, "ms", .05);
}

if (import.meta.main) carjackBench(process.argv.slice(2));
