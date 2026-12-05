// Rows for devices (server/devices.ts): what 500 idle devices add to a firefight's tick, the devices' own row, and what
// the index's reads cost a module. `bun tools/bench/devices.ts` runs these alone, on the firefight's small world. Pin it
// to one core with taskset, and run it again on another. Pass --tv for 500 tuned wall TVs.

import tv from "../../modules/tv.ts";
import { extendModules } from "../../server/settings/catalog.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import { contentFor, createHost } from "../../server/host.ts";
import { Rules } from "../../server/settings/rules.ts";
import { createWorld } from "../../server/world.ts";
import { HumanAnim } from "../../shared/anim/pose.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { hashBytes } from "../../shared/hash.ts";
import { LoopbackNet } from "../../shared/net/loopback.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { Rng } from "../../shared/rng.ts";
import { Heightfield, TERRAIN_CELL } from "../../shared/world/heightfield.ts";
import { DEVICE_DEFS, deviceModule } from "../../tests/fixtures/device-kinds.ts";
import { buildCorePack } from "../pack/build.ts";
import { Bot } from "./bot.ts";
import { ASSAULT_RIFLE, benchFirefight } from "./firefight.ts";

type Row = (name: string, value: number, unit: string, budget?: number | null) => void;
const FIGHTERS = 50;
const DEVICES = 500;
const TEAMS = 10;
const median = (a: number[]): number => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)] ?? 0;
const high = (a: number[]): number => a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * 0.99))] ?? 0;

const dims = { chunksX: 16, chunksZ: 16 };
const tvs = process.argv.includes("--tv");
if (tvs) extendModules([tv]);
const rules = new Rules();
const reg = contentFor(compileContent([...CORE_CONTENT, ...DEVICE_DEFS]).registry!, rules);
const hf = new Heightfield(dims, TERRAIN_CELL, -32, 1 / 64);
for (let j = 0; j < hf.nz; j++) for (let i = 0; i < hf.nx; i++) hf.heights[j * hf.nx + i] = Math.round((40 + 6 * Math.sin((i * hf.cell) / 90) * Math.cos((j * hf.cell) / 70) + 32) * 64);
hf.tint.fill(12);
const world = createWorld(reg, dims, hf, "bench:fight", hashBytes(new Uint8Array(hf.heights.buffer, 0, 4096)), { x: 512, z: 512, yaw: 0 }, 16384);
const centre = [480, 512] as const;
const mod = deviceModule();
const host = createHost(reg, { world, config: rules, game: { maxClients: 64 }, modules: tvs ? [tv] : [mod.def] });
const pack = parsePack(buildCorePack());
const net = new LoopbackNet(7);
host.game.sessions.listen(net);
const stood = new Rng(12);
const places = new Map<string, { x: number; y: number; z: number; yaw: number }>();
for (let i = 0; i < FIGHTERS; i++) {
  const x = centre[0] + 26 + stood.range(0, 40);
  const z = centre[1] + stood.range(-20, 20);
  places.set(`bot${i}`, { x, y: hf.heightAt(x, z), z, yaw: 0 });
}
host.game.sessions.savedPosition = (name) => places.get(name) ?? null;
const bots: Bot[] = [];
for (let i = 0; i < FIGHTERS; i++) bots.push(new Bot(net, `bot${i}`, reg.baseHash, 100 + i));
let now = 0;
const run = (ticks: number, times: number[] | null): void => {
  for (let i = 0; i < ticks; i++) {
    now += 1000 / TICK_RATE;
    net.advance(now);
    const t = performance.now();
    host.game.tick();
    times?.push(performance.now() - t);
    for (const b of bots) b.update(world.tick);
  }
};
let misses = 0;
const record: Row = (name, value, unit, budget = null) => {
  const verdict = budget === null ? "" : value <= budget ? `  ok (budget ${budget})` : `  MISS (budget ${budget})`;
  if (budget !== null && value > budget) misses++;
  console.log(`  ${name.padEnd(62)} ${value.toFixed(value < 10 ? 4 : 1).padStart(12)} ${unit}${verdict}`);
};
const section = (title: string): void => console.log(`\n${title}`);
run(300, null);
world.anim = new HumanAnim(pack.clips);

function fight(label: string): Map<string, number> {
  const kept = new Map<string, number>();
  benchFirefight((t) => section(`${t}: ${label}`), (name, value, unit, budget) => (kept.set(name, value), record(name, value, unit, budget)), host, centre, run, [ASSAULT_RIFLE]);
  return kept;
}

/** The devices' row alone, timed over `ticks`. */
function row(ticks: number): number[] {
  const times: number[] = [];
  const step = host.devices.step.bind(host.devices);
  host.devices.step = () => {
    const t = performance.now();
    step();
    times.push(performance.now() - t);
  };
  run(ticks, null);
  host.devices.step = step;
  return times;
}

const quiet = fight("no devices");
const idle = row(600);

// 500 devices of ten tribes, in the far corner of the map, as many beacons as switch boxes.
const kinds = tvs ? [reg.index.get("core:tv_wall")!] : [reg.index.get("test:beacon")!, reg.index.get("test:switch_box")!];
const teams = Array.from({ length: TEAMS }, () => host.records.newTeam());
const spot = new Rng(99);
for (let i = 0; i < DEVICES; i++) {
  const x = 40 + spot.range(0, 260), z = 40 + spot.range(0, 260), k = kinds[Math.floor(i / TEAMS) % kinds.length]!;
  const ref = world.structs.add(k, x, hf.heightAt(x, z) + reg.halfY[k]!, z, 0, teams[i % TEAMS]!, reg.maxHp[k]!);
  if (ref < 0) throw new Error("no room for a device");
  host.devices.placed(0, ref);
}
run(5, null);
if (tvs) {
  if (host.devices.byId.size !== DEVICES) throw new Error("the TVs were not all indexed");
  const api = host.screenSources.api("tv");
  let n = 0;
  for (const d of host.devices.byId.values()) api.show(d.id, { channel: `TV ${n++ % 3}` });
  const ran = host.devices.ran;
  const busy = row(600);
  section(`Devices: ${DEVICES} TVs on three channels`);
  record("device handlers run in 600 idle ticks", host.devices.ran - ran, "calls", 0);
  record("TV device row, median", median(busy), "ms", 0.002);
  record("TV device row, 99th percentile", high(busy), "ms", 0.01);
  host.shutdown();
  process.exit(misses ? 1 : 0);
}
const beacons = mod.heard.beacons!, boxes = mod.heard.boxes!;
if (beacons.count(teams[0]!) + boxes.count(teams[0]!) !== DEVICES / TEAMS) throw new Error("the devices were not all indexed");
const busy = fight(`${DEVICES} idle devices`);
const held = row(600);

section(`Devices: ${DEVICES} idle, ${TEAMS} tribes (the fight's tick swings with the machine; the row is held)`);
const tick = "assault rifle: tick and its shots, median";
record("fight tick median with 500 devices, more than with none", (busy.get(tick) ?? NaN) - (quiet.get(tick) ?? NaN), "ms");
record("the devices' row, none, median", median(idle), "ms", 0.002);
record("the devices' row, 500 idle, median", median(held), "ms", 0.002);
record("the devices' row, 500 idle, 99th percentile", high(held), "ms", 0.01);

/** Microseconds a read takes, over `n` calls. */
const micro = (n: number, read: (i: number) => number): number => {
  let sink = 0;
  for (let i = 0; i < 1000; i++) sink += read(i);
  const t = performance.now();
  for (let i = 0; i < n; i++) sink += read(i);
  const us = ((performance.now() - t) / n) * 1000;
  if (sink === -1) console.log(sink);
  return us;
};
section("Devices: the index's reads");
record("of(team, kind): a tribe's 25 beacons", micro(200000, (i) => beacons.of(teams[i % TEAMS]!, "test:beacon").length), "µs", 0.5);
record("of(team): a tribe's beacons of both kinds", micro(200000, (i) => beacons.of(teams[i % TEAMS]!).length), "µs", 0.5);
record("count(team, kind)", micro(200000, (i) => beacons.count(teams[i % TEAMS]!, "test:beacon_on")), "µs", 0.5);
record("get(id)", micro(200000, () => (beacons.get(beacons.of(teams[0]!)[0]!.id) ? 1 : 0)), "µs", 0.5);
record("near(x, z, 60 m) over 250 beacons", micro(20000, (i) => beacons.near(40 + (i % 260), 40 + ((i * 7) % 260), 60).length), "µs", 20);
record("a device's view read: x, z, kind, team", micro(200000, (i) => { const d = beacons.of(teams[i % TEAMS]!)[i % 25]!; return d.x + d.z + d.kind.length + d.team; }), "µs", 0.5);
host.shutdown();
console.log(misses === 0 ? "\nevery row within its budget" : `\n${misses} rows over budget`);
process.exit(misses === 0 ? 0 : 1);
