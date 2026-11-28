// Rows for turrets (server/mounts.ts) on a 2 km world of their own with 100 players: what the mounts' row costs a tick
// with 2,000 idle turrets among 3,000 awake creatures, with 300 of their own tribe's tames in cover, with 100 firing on 20
// survivors, with 400 on 100 under the cast cap, and with rockets flying in their cover; what a listener and a victim are
// sent; and what 20 Tek turrets add. Pin it: `taskset -c 4 bun tools/bench/turrets.ts`.

import { CORE_CONTENT } from "../../content/core.ts";
import { turretsModule } from "../../modules/turrets.ts";
import type { Client } from "../../server/game.ts";
import { contentFor, createHost, type Host } from "../../server/host.ts";
import { Rules } from "../../server/settings/rules.ts";
import { createWorld } from "../../server/world.ts";
import type { StructureDef } from "../../shared/content/defs.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { hashBytes } from "../../shared/hash.ts";
import { LoopbackNet } from "../../shared/net/loopback.ts";
import { EVENT_BLAST, EVENT_ROCKET, S_EVENT, S_MOUNTS } from "../../shared/net/protocol.ts";
import { Rng } from "../../shared/rng.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { GONE_TAKEN } from "../../shared/world/structures.ts";
import { Heightfield, TERRAIN_CELL } from "../../shared/world/heightfield.ts";
import { Bot } from "./bot.ts";

type Row = (name: string, value: number, unit: string, budget?: number | null) => void;

const PLAYERS = 100;
const CREATURES = 3000;
/** The turrets' tribe: no survivor's. */
const OWNERS = 999_001;
const TICKS = 300;
const median = (a: number[]): number => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)] ?? 0;
const high = (a: number[]): number => a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * 0.99))] ?? 0;

/** The world, its host and its players, and how to step it with the mounts' row timed. */
export function turretWorld() {
  const dims = { chunksX: 32, chunksZ: 32 };
  const rules = new Rules();
  const reg = contentFor(compileContent(CORE_CONTENT).registry!, rules);
  const hf = new Heightfield(dims, TERRAIN_CELL, -32, 1 / 64);
  for (let j = 0; j < hf.nz; j++) for (let i = 0; i < hf.nx; i++) hf.heights[j * hf.nx + i] = Math.round((40 + 3 * Math.sin((i * hf.cell) / 90) * Math.cos((j * hf.cell) / 70) + 32) * 64);
  hf.tint.fill(12);
  const world = createWorld(reg, dims, hf, "bench:turrets", hashBytes(new Uint8Array(hf.heights.buffer, 0, 4096)), { x: 1024, z: 1024, yaw: 0 }, 32768);
  const mod = turretsModule();
  const host = createHost(reg, { world, config: rules, game: { maxClients: 128 }, modules: [mod.def] });
  host.setSetting("TurretsRequirePower", "False");
  const net = new LoopbackNet(7);
  host.game.sessions.listen(net);
  const rng = new Rng(31);
  // Ten groups of ten players over the map, each with its creatures about it.
  const places = new Map<string, { x: number; y: number; z: number; yaw: number }>();
  const groups: [number, number][] = [];
  for (let g = 0; g < 10; g++) groups.push([300 + (g % 5) * 360, 400 + Math.floor(g / 5) * 1100]);
  for (let i = 0; i < PLAYERS; i++) {
    const [gx, gz] = groups[i % 10]!;
    const x = gx + rng.range(-30, 30), z = gz + rng.range(-30, 30);
    places.set(`bot${i}`, { x, y: hf.heightAt(x, z), z, yaw: 0 });
  }
  host.game.sessions.savedPosition = (name) => places.get(name) ?? null;
  const bots: Bot[] = [];
  for (let i = 0; i < PLAYERS; i++) bots.push(new Bot(net, `bot${i}`, reg.baseHash, 100 + i));
  for (let n = 0; n < CREATURES; n++) {
    const [gx, gz] = groups[n % 10]!;
    host.spawnCreature("core:grazer", gx + rng.range(-150, 150), gz + rng.range(-150, 150), 1 + rng.int(30));
  }
  let now = 0;
  const m = host.mounts;
  const step = m.step.bind(m), sync = m.sync.bind(m), round = host.projectiles.mountRound.bind(host.projectiles);
  let spent = 0, rounds = 0;
  m.step = (tick: number) => {
    const t = performance.now();
    step(tick);
    spent += performance.now() - t;
  };
  m.sync = (c: Client) => {
    const t = performance.now();
    sync(c);
    const took = performance.now() - t;
    spent += took;
    parts.sync! += took;
  };
  // What a round costs in projectiles and combat, apart from the mounts' own work.
  host.projectiles.mountRound = (...a: Parameters<typeof round>) => {
    const t = performance.now();
    const went = round(...a);
    rounds += performance.now() - t;
    return went;
  };
  // The mounts' parts, for where a tick's time goes.
  const parts: Record<string, number> = { offer: 0, work: 0, publish: 0, sync: 0, acquire: 0 };
  const inner = m as unknown as Record<string, (...a: unknown[]) => unknown>;
  for (const name of ["offer", "work", "publish", "acquire"]) {
    const real = inner[name]!.bind(m);
    inner[name] = (...a: unknown[]) => {
      const t = performance.now();
      const out = real(...a);
      parts[name]! += performance.now() - t;
      return out;
    };
  }
  // The timer's own cost, a session's call each tick, taken off what is told.
  let empty = 0;
  const nothing = (_c: Client): void => {};
  for (let k = 0; k < 20000; k++) {
    const t = performance.now();
    nothing(null as unknown as Client);
    empty += performance.now() - t;
  }
  const overhead = empty / 20000;
  /** Steps `ticks`, each tick's mounts time into `times`; `each` runs before every tick. */
  const run = (ticks: number, times: number[] | null, each?: () => void): void => {
    for (let i = 0; i < ticks; i++) {
      each?.();
      now += 1000 / TICK_RATE;
      net.advance(now);
      spent = 0;
      const calls = host.game.playerCount + 1;
      host.game.tick();
      times?.push(Math.max(0, spent - calls * overhead));
      for (const b of bots) b.update(world.tick);
    }
  };
  run(300, null);
  return { host, world, reg, run, rng, groups, rounds: () => rounds, parts };
}

/** Stands a turret for OWNERS with `rounds` of its ammunition. */
function plant(host: Host, kind: string, x: number, z: number, rounds: number, item = "core:round_advanced_rifle"): number {
  const { world } = host, reg = world.reg, k = reg.index.get(kind)!;
  const ref = world.structs.add(k, x, world.hf.heightAt(x, z) + reg.halfY[k]!, z, 0, OWNERS, (reg.defs[k] as StructureDef).hp);
  const rec = host.fixtures.ensure(ref);
  host.devices.placed(0, ref);
  if (rounds > 0) host.items.mint(rec, reg.index.get(item)!, rounds);
  return ref;
}

/**
 * A base of `n` turrets on a ring 20 to 32 m round `centre`, loaded and needing no power, of a tribe of their own: the
 * fight-target bench's. Returns how many were armed.
 */
export function turretBase(host: Host, centre: readonly [number, number], n: number): number {
  host.setSetting("TurretsRequirePower", "False");
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, d = 20 + (i % 3) * 6;
    plant(host, "core:turret_auto", centre[0] + Math.sin(a) * d, centre[1] + Math.cos(a) * d, 100000);
  }
  for (let i = 0; i < 3; i++) host.game.tick();
  return host.mounts.count;
}

function clear(host: Host, refs: number[]): void {
  for (const ref of refs) host.world.structs.remove(ref, GONE_TAKEN);
  refs.length = 0;
}

export function benchTurrets(record: Row, section: (t: string) => void): void {
  const { host, world, run, groups, rounds, parts } = turretWorld();
  const ents = world.ents, m = host.mounts;
  const clients = host.game.clients.filter((c): c is Client => !!c?.active && c.ent >= 0);
  record("players connected", clients.length, "");
  record("creatures awake", host.creatures.awakeCount, "");
  // Bytes by kind to each client, as a socket frames them.
  const bytes = new Map<Client, { mounts: number; rockets: number; events: number }>();
  const game = host.game as unknown as { endOwn(c: Client): void; w: { bytes(): Uint8Array } };
  const endOwn = game.endOwn;
  game.endOwn = function (this: unknown, c: Client): void {
    const b = game.w.bytes();
    let n = bytes.get(c);
    if (!n) bytes.set(c, (n = { mounts: 0, rockets: 0, events: 0 }));
    if (b[0] === S_MOUNTS) n.mounts += b.length + 1;
    else if (b[0] === S_EVENT && (b[1] === EVENT_ROCKET || b[1] === EVENT_BLAST)) n.rockets += b.length + 1;
    else if (b[0] === S_EVENT) n.events += b.length + 1;
    endOwn.call(this, c);
  };
  const refs: number[] = [];

  section("2,000 idle turrets among 100 players and 3,000 awake creatures");
  // A block of turrets in the empty middle of the map, 80 m from the nearest group's creatures.
  for (let i = 0; i < 2000; i++) refs.push(plant(host, "core:turret_auto", 760 + (i % 50) * 4, 820 + Math.floor(i / 50) * 4, 0));
  run(30, null);
  record("turrets", m.count, "");
  let times: number[] = [];
  let [casts, offers] = [m.casts, m.offers];
  run(TICKS, times);
  record("idle: mounts' row, median", median(times), "ms", 0.01);
  record("idle: mounts' row, 99th percentile", high(times), "ms", 0.03);
  record("idle: casts", m.casts - casts, "", 0);
  record("idle: offers", m.offers - offers, "");
  clear(host, refs);
  run(30, null);

  section("100 turrets with 300 of their tribe's tames in cover");
  const [cx, cz] = [1024, 1024];
  for (let i = 0; i < 100; i++) refs.push(plant(host, "core:turret_auto", cx + (i % 10) * 6 - 27, cz + Math.floor(i / 10) * 6 - 27, 0));
  const pets: number[] = [];
  for (let i = 0; i < 300; i++) {
    const e = host.spawnCreature("core:grazer", cx + (i % 20) * 3 - 30, cz + Math.floor(i / 20) * 3 - 22, 5);
    if (e < 0) continue;
    ents.setTeam(e, OWNERS);
    const rec = host.records.byPid.get(ents.pid[e]!);
    if (rec) rec.team = OWNERS;
    pets.push(e);
  }
  // A player of theirs stands among them to keep the creatures awake.
  const keeper = clients[0]!;
  const keeperRec = host.records.byPid.get(keeper.pid)!;
  const keeperTeam = keeperRec.team;
  keeperRec.team = OWNERS;
  ents.setTeam(keeper.ent, OWNERS);
  ents.setPosition(keeper.ent, cx, world.hf.heightAt(cx, cz), cz);
  run(60, null);
  times = [];
  [casts, offers] = [m.casts, m.offers];
  run(TICKS, times);
  record("own tames: awake about them", pets.filter((e) => (ents.flags[e]! & 4) !== 0).length, "");
  record("own tames: mounts' row, median", median(times), "ms", 0.01);
  record("own tames: casts", m.casts - casts, "", 0);
  record("own tames: offers", m.offers - offers, "");
  for (const e of pets) host.world.ents.setTeam(e, 0);
  clear(host, refs);

  // ---- Firing: 20 survivors among 100 turrets, harmed a fiftieth and mended each tick, and one of the turrets' own watching.
  const fight = (turrets: number, targets: number, kind: string, item: string, label: string, budgets: { median?: number; p99?: number; listener?: number; victim?: number; perShot?: number }): void => {
    section(`${turrets} ${label} on ${targets} survivors`);
    const victims = clients.slice(1, 1 + targets);
    const pids = new Set(victims.map((c) => c.pid));
    // One who cannot be harmed is told nothing of a hit.
    for (const c of victims) host.survival.gods.delete(c.pid);
    const home = victims.map((c) => [ents.x[c.ent]!, ents.y[c.ent]!, ents.z[c.ent]!] as const);
    const resist = host.combat.resistanceModifier;
    host.combat.resistanceModifier = (rec) => (resist?.(rec) ?? 1) * (pids.has(rec.pid) ? 0.02 : 1);
    // One ring, so no turret stands in another's line.
    const d = Math.max(22, turrets * 0.25);
    for (let i = 0; i < turrets; i++) {
      const a = (i / turrets) * Math.PI * 2;
      refs.push(plant(host, kind, cx + Math.sin(a) * d, cz + Math.cos(a) * d, 100000, item));
    }
    const spot = new Rng(7);
    const spots = victims.map(() => [cx + spot.range(-8, 8), cz + spot.range(-8, 8)] as const);
    const gather = (): void => victims.forEach((c, i) => c.ent >= 0 && ents.setPosition(c.ent, spots[i]![0], world.hf.heightAt(spots[i]![0], spots[i]![1]), spots[i]![1]));
    const mend = (): void => {
      for (const c of victims) {
        const rec = host.records.byPid.get(c.pid);
        if (rec) host.survival.add(rec, V_HEALTH, 1000);
      }
    };
    ents.setPosition(keeper.ent, cx + 40, world.hf.heightAt(cx + 40, cz), cz);
    gather();
    run(60, null, mend);
    const listener = bytes.get(keeper) ?? { mounts: 0, rockets: 0, events: 0 };
    const was = { ...listener };
    const hit = victims.map((c) => ({ ...(bytes.get(c) ?? { mounts: 0, rockets: 0, events: 0 }) }));
    const hits = m.hits, shots = m.shots, slipped = m.slipped, inRounds = rounds(), was0 = { ...parts };
    times = [];
    const cpu0 = process.cpuUsage();
    run(TICKS, times, () => {
      mend();
      if (world.tick % 30 === 0) gather();
    });
    const cpu = process.cpuUsage(cpu0);
    const fired = m.shots - shots, seconds = TICKS / TICK_RATE;
    const now = bytes.get(keeper)!;
    record(`${label}: shots fired`, fired, "");
    record(`${label}: shots that struck a body`, m.hits - hits, "");
    record(`${label}: shots that waited a tick`, m.slipped - slipped, "");
    record(`${label}: mounts' row, median`, median(times), "ms", budgets.median ?? null);
    record(`${label}: mounts' row, 99th percentile`, high(times), "ms", budgets.p99 ?? null);
    const all = times.reduce((a, b) => a + b, 0), roundMs = rounds() - inRounds;
    record(`${label}: a shot, mean`, (all / Math.max(1, fired)) * 1000, "us", budgets.perShot ?? null);
    record(`${label}: of that, the mounts' own work`, ((all - roundMs) / Math.max(1, fired)) * 1000, "us");
    record(`${label}: of that, the round in projectiles and combat`, (roundMs / Math.max(1, fired)) * 1000, "us");
    for (const name of Object.keys(parts)) record(`${label}: ${name} a tick, mean`, (parts[name]! - was0[name]!) / TICKS, "ms");
    record(`${label}: processor time a tick, whole server`, (cpu.user + cpu.system) / 1000 / TICKS, "ms");
    record(`${label}: a listener's turret rows`, (now.mounts - was.mounts) / seconds / 1024, "KB/s", budgets.listener ?? null);
    record(`${label}: a listener's rockets and blasts`, (now.rockets - was.rockets) / seconds / 1024, "KB/s");
    const victimKb = victims.map((c, i) => {
      const b = bytes.get(c)!;
      return (b.mounts + b.rockets + b.events - hit[i]!.mounts - hit[i]!.rockets - hit[i]!.events) / seconds / 1024;
    });
    record(`${label}: a victim's turret rows and hurt events, median`, median(victimKb), "KB/s", budgets.victim ?? null);
    host.combat.resistanceModifier = resist;
    victims.forEach((c, i) => c.ent >= 0 && ents.setPosition(c.ent, home[i]![0], home[i]![1], home[i]![2]));
    clear(host, refs);
    run(30, null);
  };
  // A turret round may cost what a player's rifle round does (42.6 µs, tools/bench/firefight.ts): the ray against bodies.
  fight(100, 20, "core:turret_auto", "core:round_advanced_rifle", "auto turrets firing", { median: 0.25, p99: 0.5, listener: 1, victim: 0.2, perShot: 40 });
  fight(400, 99, "core:turret_auto", "core:round_advanced_rifle", "auto turrets over the cap", { p99: 0.6 });
  fight(20, 20, "core:turret_tek", "core:element_shard", "tek turrets firing", {});

  section("12 rockets of the turrets' tribe flying in the cover of 100");
  for (let i = 0; i < 100; i++) refs.push(plant(host, "core:turret_auto", cx + (i % 10) * 6 - 27, cz + Math.floor(i / 10) * 6 - 27, 1000));
  run(2, null);
  // Survivors only, so a grazer that wanders in is not what is measured.
  for (const ref of refs) m.api().set(host.fixtures.find(ref)!.pid, { mode: "survivors" });
  const keeperClient = keeper;
  const rocket = world.reg.index.get("core:rocket")!, launcher = world.reg.index.get("core:rocket_launcher")!;
  ents.setPosition(keeperClient.ent, cx - 60, world.hf.heightAt(cx - 60, cz), cz);
  run(30, null);
  times = [];
  const flying: number[] = [], hot: number[] = [], before = { ...parts };
  run(TICKS, times, () => {
    for (let k = 0; k < 12 && host.projectiles.flyingCount < 12; k++) {
      host.projectiles.fireFrom(keeperClient.ent, keeperRec, launcher, 0, rocket, 16384 + (world.tick % 7) * 300, 400);
    }
    flying.push(host.projectiles.flyingCount);
    hot.push(m.hotCount);
  });
  for (const name of Object.keys(parts)) record(`rockets: ${name} a tick, mean`, (parts[name]! - before[name]!) / TICKS, "ms");
  record("rockets: hot turrets, median", median(hot), "");
  record("rockets: in the air, median", median(flying), "");
  record("rockets: mounts' row, median", median(times), "ms", 0.03);
  record("rockets: shot down", m.intercepted, "", 0);
  clear(host, refs);
  keeperRec.team = keeperTeam;
  ents.setTeam(keeper.ent, keeperTeam);
  void groups;
  host.shutdown();
}

if (import.meta.main) {
  const rows: { name: string; value: number; unit: string; budget: number | null }[] = [];
  const record: Row = (name, value, unit, budget = null) => {
    rows.push({ name, value, unit, budget });
    const verdict = budget === null ? "" : value <= budget ? `  ok (budget ${budget})` : `  MISS (budget ${budget})`;
    console.log(`  ${name.padEnd(58)} ${value.toFixed(value < 10 ? 4 : 1).padStart(12)} ${unit}${verdict}`);
  };
  benchTurrets(record, (title) => console.log(`\n${title}`));
  process.exit(rows.some((r) => r.budget !== null && r.value > r.budget) ? 1 : 0);
}
