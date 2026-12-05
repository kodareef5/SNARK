// Rows for eyes away from their bodies (server/remote-eye.ts, server/may-see.ts): what eight sessions looking at a
// fortress from the sky add to the tick, beside the same sessions with their eyes at home. Twelve strangers walk the
// fortress's yard and stand in its keep. `bun tools/bench/eyes.ts` runs these alone; pin it with taskset to two cores,
// and run it again on two others.

import { CORE_CONTENT } from "../../content/core.ts";
import { FORTRESS_TRIBE, layFortress } from "../../server/commands/fortress.ts";
import { contentFor, createHost } from "../../server/host.ts";
import type { EyeSource } from "../../server/remote-eye.ts";
import { Rules } from "../../server/settings/rules.ts";
import { createWorld } from "../../server/world.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { TICK_RATE, chunkAt } from "../../shared/coords.ts";
import { hashBytes } from "../../shared/hash.ts";
import { LoopbackNet } from "../../shared/net/loopback.ts";
import { Rng } from "../../shared/rng.ts";
import { Heightfield, TERRAIN_CELL } from "../../shared/world/heightfield.ts";
import { Bot } from "./bot.ts";

const STRANGERS = 12;
const EYES = 8;
const TICKS = 600;
const ROUNDS = 3;
const sorted = (a: number[]): number[] => a.slice().sort((x, y) => x - y);
const at = (a: number[], q: number): number => sorted(a)[Math.min(a.length - 1, Math.floor(a.length * q))] ?? 0;

const dims = { chunksX: 16, chunksZ: 16 };
const rules = new Rules();
const reg = contentFor(compileContent(CORE_CONTENT).registry!, rules);
const hf = new Heightfield(dims, TERRAIN_CELL, -32, 1 / 64);
hf.heights.fill(Math.round((4 + 32) * 64));
hf.tint.fill(12);
const world = createWorld(reg, dims, hf, "bench:eyes", hashBytes(new Uint8Array(hf.heights.buffer, 0, 4096)), { x: 512, z: 512, yaw: 0 }, 16384);
const host = createHost(reg, { world, config: rules, game: { maxClients: 64 } });
const fort = layFortress(host, 512, 512, 30, 8, 0);
const floor = 4 + 2 * reg.halfY[reg.index.get("core:foundation_stone")!]!;
const net = new LoopbackNet(7);
host.game.sessions.listen(net);
const rng = new Rng(5);
const places = new Map<string, { x: number; y: number; z: number; yaw: number }>();
// Half the strangers in the yard inside the walls, half in the keep's rooms; the viewers stand 150 m off.
for (let i = 0; i < STRANGERS; i++) {
  const yard = i % 2 === 0;
  const x = yard ? 512 + rng.range(-40, 40) : 512 + rng.range(-12, 12);
  const z = yard ? 512 - 40 + rng.range(-2, 2) : 512 + rng.range(-12, 12);
  places.set(`stranger${i}`, { x, y: floor, z, yaw: 0 });
}
for (let i = 0; i < EYES; i++) places.set(`viewer${i}`, { x: 512 - 150 + i * 4, y: 4, z: 512 - 150, yaw: 0 });
host.game.sessions.savedPosition = (name) => places.get(name) ?? null;
const bots: Bot[] = [];
for (const name of places.keys()) bots.push(new Bot(net, name, reg.baseHash, 100 + bots.length));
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
run(60, null);
// The loopback's sessions start as admins, who are sent everything: here each is a stranger to the others.
for (const c of host.game.clients) if (c) c.admin = false;
run(600, null);

const viewers = host.game.clients.filter((c) => c?.active && c.name.startsWith("viewer"));
const sky = (rooms: boolean): EyeSource => ({
  name: "bench", keepBody: true, sky: !rooms, feeds: !rooms,
  chunk: () => chunkAt(dims, 512, 512),
  eye: () => ({ x: 512, y: 200, z: 512, yaw: 0, pitch: -Math.PI / 2 }),
  input: () => false,
});

const record = (name: string, value: number, unit: string): void => console.log(`  ${name.padEnd(62)} ${value.toFixed(value < 10 ? 4 : 1).padStart(12)} ${unit}`);
const strangers = host.game.clients.filter((c) => c?.active && c.name.startsWith("stranger")).length;
console.log(`\nA fortress of ${fort.pieces.toLocaleString("en")} pieces (${FORTRESS_TRIBE}), ${strangers} strangers in it, ${viewers.length} viewers 150 m off`);
// Before the registry there is no eye to move: only the first row is measured.
const eyes = (host.game as { eyes?: typeof host.game.eyes }).eyes;
const modes: [string, EyeSource | null][] = [["eyes at home", null]];
if (eyes) modes.push(["eyes away, rooms only (a drone's)", sky(true)], ["eyes away looking down", sky(false)]);
const times = modes.map((): number[] => []);
const looks = modes.map(() => ({ asked: 0, cast: 0, ticks: 0 }));
for (let round = 0; round < ROUNDS; round++) {
  modes.forEach(([, source], m) => {
    for (const c of viewers) if (source) eyes!.claim(c!, source);
    run(60, null);
    const stats = (host as { skySight?: { stats: { asked: number; cast: number } } }).skySight?.stats ?? { asked: 0, cast: 0 };
    const [asked, cast] = [stats.asked, stats.cast];
    run(TICKS, times[m]!);
    looks[m]!.asked += stats.asked - asked;
    looks[m]!.cast += stats.cast - cast;
    looks[m]!.ticks += TICKS;
    for (const c of viewers) if (source) eyes!.release(c!, source);
    run(60, null);
  });
}
modes.forEach(([label], m) => {
  console.log(`\n${label}, ${ROUNDS} rounds of ${TICKS} ticks`);
  record("tick, middle", at(times[m]!, 0.5), "ms");
  record("tick, 95th", at(times[m]!, 0.95), "ms");
  record("tick, worst", at(times[m]!, 1), "ms");
  record("sky lookups a tick", looks[m]!.asked / looks[m]!.ticks, "");
  record("sky casts a tick", looks[m]!.cast / looks[m]!.ticks, "");
});
host.shutdown();
