// Rows for eyes away from their bodies (server/remote-eye.ts, server/may-see.ts): what eight sessions looking at a
// fortress from the sky add to the tick, beside the same sessions with their eyes at home. Twelve strangers walk the
// fortress's yard and stand in its keep. Then the desk's sky eye (server/sky-eye.ts) as players work it: 1, 8 and 16
// eyes panning over downtown Miami and over a 20,000-piece base, a session's bytes a second, a far jump onto the base,
// and ten minutes of retasking as fast as the commands go. `bun tools/bench/eyes.ts` runs both; `--fort` or `--sky`
// one. Pin it with taskset to two cores, and run it again on two others.

import { CORE_CONTENT } from "../../content/core.ts";
import { FORTRESS_TRIBE, layFortress } from "../../server/commands/fortress.ts";
import { contentFor, createHost } from "../../server/host.ts";
import type { EyeSource } from "../../server/remote-eye.ts";
import { Rules } from "../../server/settings/rules.ts";
import { createWorld } from "../../server/world.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { TICK_RATE, chunkAt, chunkCx, chunkCz } from "../../shared/coords.ts";
import { hashBytes } from "../../shared/hash.ts";
import { LoopbackNet } from "../../shared/net/loopback.ts";
import { Rng } from "../../shared/rng.ts";
import { Heightfield, TERRAIN_CELL } from "../../shared/world/heightfield.ts";
import { Bot } from "./bot.ts";

import { eyeAt, eyeOf } from "../../client/core/uplink.ts";
import type { ClientSession } from "../../client/core/session.ts";
import type { Client } from "../../server/game.ts";
import { EYE_LIVE } from "../../shared/net/eye.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { miamiSlice } from "../../tests/fixtures/cityslice.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { eyeCamp, litDish, stand, type EyeCamp } from "../../tests/fixtures/sky-eye.ts";
import { survivor, until } from "../../tests/kit/kit.ts";

const sorted = (a: number[]): number[] => a.slice().sort((x, y) => x - y);
const at = (a: number[], q: number): number => sorted(a)[Math.min(a.length - 1, Math.floor(a.length * q))] ?? 0;
const record = (name: string, value: number, unit: string): void => console.log(`  ${name.padEnd(62)} ${value.toFixed(value < 10 ? 4 : 1).padStart(12)} ${unit}`);

function fortressRows(): void {
  const STRANGERS = 12;
  const EYES = 8;
  const TICKS = 600;
  const ROUNDS = 3;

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
}

/** A scene for the sky eyes: viewers of one tribe seated at desks at home, each with a dish of its own, and strangers where the eyes look. */
interface SkyScene {
  c: EyeCamp;
  viewers: { s: ClientSession; c: Client }[];
  /** Bytes written to each viewer's connection so far. */
  bytes: number[];
  /** Where an eye pans: a loop round (x, z) of radius r. */
  loop: { x: number; z: number; r: number };
  ticks: number[] | null;
}

const VIEWERS = 16;
const ANIMALS = 240;
const SKY_TICKS = 900;

/** The camp: `map` with home at `home`, sixteen viewers at desks with a dish each, and twelve strangers where `strangers` puts them. */
function skyScene(map: Uint8Array<ArrayBuffer>, home: { x: number; z: number }, loop: SkyScene["loop"], strangers: (i: number, c: EyeCamp) => { x: number; z: number; y?: number }, lay?: (c: EyeCamp) => void): SkyScene {
  const c = eyeCamp({ place: { map, at: () => home }, bob: { x: home.x + 20, z: home.z - 40 }, items: { piece_uplink: VIEWERS + 2 }, god: true, rules: { MaxNumberOfPlayersInTribe: 0 } });
  const { h } = c;
  c.setting("UplinkEyesMost", 64);
  c.setting("UplinkMaxPerTribe", 100);
  lay?.(c);
  // A dish for each eye past the first, one far eye a lit dish: on the first clear spots of a grid round home.
  const e = h.ent(c.ada);
  for (let lit = 1, k = 0; lit < VIEWERS; k++) {
    if (k > 200) throw new Error(`room for ${lit} dishes only`);
    const x = home.x + ((k % 7) - 3) * 8, z = home.z + 8 + Math.floor(k / 7) * 8;
    stand(h, e, x, z);
    h.run(100);
    try {
      litDish(h, c.ada, 0, 3);
      lit++;
    } catch {
      // Not here: a wall, the water or another dish's sky.
    }
  }
  stand(h, e, home.x, home.z);
  const viewers: SkyScene["viewers"] = [{ s: c.ada, c: c.me }];
  for (let i = 1; i < VIEWERS; i++) {
    const s = survivor(h, `viewer${i}`, { at: { x: home.x + 1, z: home.z + 1 } });
    const asked = h.say(c.ada, `tribe invite viewer${i}`), took = h.say(s, "tribe accept");
    if (!took[0]?.startsWith("You joined")) throw new Error(`viewer${i} did not join: ${asked.join(" / ")} / ${took.join(" / ")}`);
    stand(h, h.ent(s), home.x - 4 + (i % 4) * 2, home.z - 4 - Math.floor(i / 4) * 2);
    const cl = h.client(s)!;
    cl.admin = false;
    c.sit(cl, c.desk);
    viewers.push({ s, c: cl });
  }
  for (let i = 0; i < 12; i++) {
    const p = strangers(i, c);
    const b = h.ent(c.bob);
    const s = survivor(h, `stranger${i}`, { at: { x: h.world.ents.x[b]! + 1, z: h.world.ents.z[b]! + 1 } });
    h.say(c.bob, `tribe invite stranger${i}`);
    if (!h.say(s, "tribe accept")[0]?.startsWith("You joined")) throw new Error(`stranger${i} did not join the Blues`);
    h.client(s)!.admin = false;
    stand(h, h.ent(s), p.x, p.z, p.y);
  }
  // Animals round the loop, enough that an eye's snapshot is full.
  const rng = new Rng(3);
  for (let n = 0, tries = 0; n < ANIMALS && tries < 4000; tries++) {
    const a = rng.range(0, Math.PI * 2), d = loop.r + rng.range(-60, 60);
    if (h.host.spawnCreature("core:grazer", loop.x + Math.cos(a) * d, loop.z + Math.sin(a) * d, 1 + rng.int(100)) >= 0) n++;
  }
  const bytes = viewers.map(() => 0);
  viewers.forEach((v, i) => {
    const conn = v.c.conn, sent = conn.send.bind(conn);
    conn.send = (channel, data) => {
      bytes[i] += data.length;
      sent(channel, data);
    };
  });
  const scene: SkyScene = { c, viewers, bytes, loop, ticks: null };
  const tick = h.server.tick.bind(h.server);
  h.server.tick = () => {
    const t = performance.now();
    tick();
    scene.ticks?.push(performance.now() - t);
  };
  h.run(2000);
  return scene;
}

/** Runs `ms` with the first `n` viewers' eyes panning round the loop at 32 m/s, each a twelfth of the way on from the last; none pans with `n` 0. */
function pan(scene: SkyScene, n: number, ms: number, from: number): void {
  const { h } = scene.c, { x, z, r } = scene.loop;
  const step = 200, speed = 32;
  for (let t = 0; t < ms; t += step) {
    const along = ((from + t) / 1000) * speed / r;
    for (let i = 0; i < n; i++) {
      const a = along + (i / 12) * Math.PI * 2;
      eyeAt(scene.viewers[i]!.s, x + Math.cos(a) * r, z + Math.sin(a) * r, 200);
    }
    h.run(step);
  }
}

/** The tick and each eye session's bytes a second, with `n` eyes panning, beside the same viewers with their eyes at home. */
function skyRows(label: string, scene: SkyScene): void {
  const { h } = scene.c;
  const ms = (SKY_TICKS / TICK_RATE) * 1000;
  let clock = 0;
  // The last row is sixteen again with the eyes waking nothing: what the animals woken under them cost, apart.
  for (const [n, wakes] of [[0, true], [1, true], [8, true], [16, true], [16, false]] as const) {
    scene.c.setting("UplinkEyeWakes", wakes);
    if (n > 0) {
      pan(scene, n, 3000, clock);
      clock += 3000;
      for (let i = 0; i < n; i++) if (eyeOf(scene.viewers[i]!.s).state !== EYE_LIVE) throw new Error(`eye ${i} is not live: ${JSON.stringify(eyeOf(scene.viewers[i]!.s))}`);
    } else h.run(2000);
    const before = scene.bytes.slice(), chunk = h.server.stats.chunkBytes;
    scene.ticks = [];
    pan(scene, n, ms, clock);
    clock += ms;
    const ticks = scene.ticks;
    scene.ticks = null;
    const lookers = Math.max(1, n);
    const perSecond = scene.bytes.slice(0, lookers).reduce((sum, b, i) => sum + b - before[i]!, 0) / lookers / (ms / 1000);
    console.log(`\n${label}: ${n === 0 ? "16 viewers seated, eyes at home" : `${n} sky eye${n > 1 ? "s" : ""} panning at 32 m/s${wakes ? "" : ", waking nothing"}`}, ${ticks.length} ticks`);
    record("tick, middle", at(ticks, 0.5), "ms");
    record("tick, 95th", at(ticks, 0.95), "ms");
    record("tick, worst", at(ticks, 1), "ms");
    record(n === 0 ? "a viewer's bytes a second" : "an eye session's bytes a second", perSecond / 1024, "KB/s");
    record("chunk rows to all, a second", (h.server.stats.chunkBytes - chunk) / 1024 / (ms / 1000), "KB/s");
    for (let i = 0; i < n; i++) eyeAt(scene.viewers[i]!.s, 0, 0, 0);
    h.run(3000);
  }
}

/** A far jump from home onto the base's middle: the rows' bytes and how long until its square is whole on the viewer. */
function jumpRow(scene: SkyScene, x: number, z: number, pieces: number): void {
  const { h, me } = scene.c;
  const before = scene.bytes[0]!, chunk = h.server.stats.chunkBytes, t0 = h.now;
  scene.ticks = [];
  eyeAt(scene.c.ada, x, z, 200);
  const dims = h.world.dims, centre = chunkAt(dims, x, z), r = h.server.opts.structRadius;
  const square: number[] = [];
  for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
    const cx = chunkCx(dims, centre) + dx, cz = chunkCz(dims, centre) + dz;
    if (cx >= 0 && cz >= 0 && cx < dims.chunksX && cz < dims.chunksZ) square.push(cz * dims.chunksX + cx);
  }
  const whole = (): boolean => eyeOf(scene.c.ada).state === EYE_LIVE && square.every((k) => (h.world.structs.chunks[k]?.version ?? 0) === me.known[k]);
  if (!until(h, whole, 30)) throw new Error("the base never came whole");
  const ticks = scene.ticks;
  scene.ticks = null;
  console.log(`\nA far jump from home onto the middle of ${pieces.toLocaleString("en")} pieces`);
  record("chunk rows sent", (h.server.stats.chunkBytes - chunk) / 1024, "KB");
  record("all bytes to the session until whole", (scene.bytes[0]! - before) / 1024, "KB");
  record("time until whole, from the command", (h.now - t0) / 1000, "s");
  record("tick, worst meanwhile", at(ticks, 1), "ms");
  eyeAt(scene.c.ada, 0, 0, 0);
  h.run(3000);
}

/** Ten minutes of one eye asked somewhere new every tick, wide and close: most answered RATE and panned. */
function retaskRow(scene: SkyScene): void {
  const { h } = scene.c, hf = h.world.hf, rng = new Rng(9), sky = h.host.skyEye;
  const [jumps, rated] = [sky.stats.jumps, sky.stats.rated];
  scene.ticks = [];
  const minutes = 10, step = 1000 / TICK_RATE;
  for (let t = 0; t < minutes * 60_000; t += step) {
    eyeAt(scene.c.ada, rng.range(1, hf.sizeX - 1), rng.range(1, hf.sizeZ - 1), rng.int(2) === 0 ? 200 : 40 + rng.int(800));
    h.run(step);
  }
  const ticks = scene.ticks;
  scene.ticks = null;
  console.log(`\nOne eye retasked every tick for ${minutes} minutes`);
  record("tick, middle", at(ticks, 0.5), "ms");
  record("tick, 95th", at(ticks, 0.95), "ms");
  record("tick, worst", at(ticks, 1), "ms");
  record("jumps", sky.stats.jumps - jumps, "");
  record("asks answered RATE", sky.stats.rated - rated, "");
  eyeAt(scene.c.ada, 0, 0, 0);
  h.run(1000);
}

function skyEyeRows(): void {
  // Downtown Miami, 9 by 9 chunks of the real city's statics; home on the open lot at its north-east, the eyes over the towers.
  const slice = miamiSlice();
  const city = skyScene(writeMap(slice.map), { x: 410, z: 118 }, { x: 160, z: 400, r: 110 }, (i) => ({ x: 70 + (i % 4) * 60, z: 300 + Math.floor(i / 4) * 80 }));
  let pieces = 0;
  for (const t of city.c.h.world.structs.chunks) if (t) pieces += t.live;
  console.log(`\nDowntown Miami: ${pieces.toLocaleString("en")} pieces of the map in ${slice.map.dims.chunksX} by ${slice.map.dims.chunksZ} chunks, 12 strangers and ${ANIMALS} animals in its streets`);
  skyRows("Downtown Miami", city);
  city.c.h.host.shutdown();
  // A 1 km flat map with a 20,000-piece fortress of another tribe; strangers in its yard and its keep.
  let fort = { pieces: 0, x: 700, z: 700, top: 0 };
  const floor = (c: EyeCamp): number => c.h.world.hf.heightAt(700, 700) + 2 * c.h.reg.halfY[c.h.reg.index.get("core:foundation_stone")!]!;
  const base = skyScene(writeMap(flatMap(16)), { x: 120, z: 120 }, { x: 700, z: 700, r: 110 }, (i, c) => (i % 2 === 0 ? { x: 700 + (i - 6) * 10, z: 700 - 100 } : { x: 700 + (i - 6) * 3, z: 700 + (i % 3) * 3, y: floor(c) }),
    (c) => void (fort = layFortress(c.h.host, 700, 700, 80, 8, 0)));
  console.log(`\nA fortress of ${fort.pieces.toLocaleString("en")} pieces (${FORTRESS_TRIBE}), 12 strangers in its yard and keep, ${ANIMALS} animals round it`);
  skyRows("The 20,000-piece base", base);
  jumpRow(base, 700, 700, fort.pieces);
  retaskRow(base);
  base.c.h.host.shutdown();
}

const only = process.argv.find((a) => a === "--fort" || a === "--sky");
if (only !== "--sky") fortressRows();
if (only !== "--fort") skyEyeRows();
