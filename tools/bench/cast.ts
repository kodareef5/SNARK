// Cast where it is busiest, in two parts; `bun tools/bench/cast.ts beach` or `crowd` runs one alone.
//
// beach: 200 of its people about four survivors, against the same world with Cast off: the server's tick (median and
// 99th), the bytes a second each survivor is sent, and how many of Cast's bodies were in the world (a few minutes: the
// crowd walks in from out of sight first).
//
// crowd: what a crowd costs as it grows. Walkers on loops (50 to 400), standing crowds (200 to 800), a survivor carried
// into 200 people at 30 m/s, 20 of Cast's cars, three boats and two helicopters (`vessels` runs those by the cars), eight
// officers firing near a crowd, forty people felling, mining and hunting by a crowd, twenty animals among 150 people
// (`animals` runs it alone), six people riding raptors (`riders` runs them by the cars), and a beach day Cast fills itself at
// each level (`levels` runs those alone, `work` the people at work). Each row gives the tick and its creatures, cast and snapshot parts
// (median and 99th), the share of due updates left out for want of bytes, and the mean ticks between two updates of one
// moving body as survivor a is sent them. Record results with the machine and its load in planning/quality/performance.md.

import { cpus, loadavg } from "node:os";
import type { LoopbackEnd } from "../../shared/net/loopback.ts";
import type { Scene, Step } from "../../shared/cast/catalogue.ts";
import { DEFAULT_SETTINGS, type CastSettings, type Story } from "../../shared/cast/state.ts";
import { LEVELS } from "../../server/cast/density.ts";
import type { CastBodies } from "../../server/cast/stage.ts";
import { PART } from "../../server/admin/parts.ts";
import { deferred, quantX, type SentView } from "../../shared/net/view.ts";
import { F_ALIVE } from "../../shared/sim/entities.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { writeMap, type MapData, type NodeScatter } from "../../shared/world/mapfile.ts";
import { COAST, coastMap } from "../../tests/fixtures/coast.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { Harness } from "../../tests/fixtures/net.ts";

const WARM_S = 240, MEASURE_S = 60, CROWD = 200, STAMPEDE_S = 20;
const quantile = (v: number[], q: number) => v.slice().sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(v.length * q))]!;

function run(withCast: boolean): { median: number; p99: number; down: number; bodies: number; entered: number; emoting: number; moving: number; stampede: { median: number; p99: number; down: number } | null } {
  const h = new Harness({}, 3, 30, {
    cast: withCast ? { activity: 3, crowdMax: CROWD, maxBodies: CROWD + 60, hostility: 0, model: "" } : { enabled: false },
    map: writeMap(flatMap(16)),
  });
  const sessions = ["a", "b", "c", "d"].map((n) => h.join(n));
  h.run(2000);
  const cast = h.host.cast;
  if (withCast) {
    const c = h.client(sessions[0]!)!;
    const x = c.body.x + 30, z = c.body.z + 30;
    const region = cast.cast.spots.regionAt(x, z);
    cast.cast.regions.get(region, h.world.tick).heat = 4;
    const spot = cast.cast.spots.add({ x, z, tags: ["beach"], cap: CROWD });
    const s: Story = { id: "beach", scene: "cast:beach_crowd", spot, x, z, region, phase: "planned", parts: [], choices: { vibe: "lazy" }, slots: {}, for: [], engaged: [], importance: 0, made: 0, since: 0, planned: 0, history: [] };
    cast.cast.stories.set(s.id, s);
    cast.cast.wake(s, h.world.tick, cast.cast.world.players());
  }
  h.run(WARM_S * 1000);
  const times: number[] = [];
  const tick = h.server.tick.bind(h.server);
  h.server.tick = () => {
    const t = performance.now();
    tick();
    times.push(performance.now() - t);
  };
  const before = h.server.clients.map((c) => (c ? (c.conn as LoopbackEnd).bytesSent : 0));
  let bodies = 0, emoting = 0, moving = 0, samples = 0;
  h.run(MEASURE_S * 1000, () => {
    bodies = Math.max(bodies, cast.stage.count);
    // How many of Cast's bodies hold an emote, and how many move, on average: a crowd that lies about is the cheap one.
    if (h.world.tick % 30 !== 0) return;
    samples++;
    for (const b of cast.stage.list()) {
      const e = h.host.records.entOf.get(b.pid);
      if (e === undefined) continue;
      if (h.host.emotes.playingOf(e)) emoting++;
      if (Math.hypot(h.world.ents.vx[e]!, h.world.ents.vz[e]!) > 0.3) moving++;
    }
  });
  const down = h.server.clients.map((c, i) => (c ? ((c.conn as LoopbackEnd).bytesSent - before[i]!) / MEASURE_S : 0)).filter((v) => v > 0);
  const calm = { median: quantile(times, 0.5), p99: quantile(times, 0.99) };
  // Then the worst of it: a shot in the middle of the beach, and everyone runs. Measured over the stampede's first 20 s.
  const stampede: number[] = [];
  let runDown = 0;
  if (withCast) {
    const beach = cast.cast.stories.get("beach")!;
    const sent = h.server.clients.map((c) => (c ? (c.conn as LoopbackEnd).bytesSent : 0));
    times.length = 0;
    cast.stage.incident(beach.x, beach.z, "gunshot", null);
    h.run(STAMPEDE_S * 1000);
    stampede.push(...times);
    const d = h.server.clients.map((c, i) => (c ? ((c.conn as LoopbackEnd).bytesSent - sent[i]!) / STAMPEDE_S : 0)).filter((v) => v > 0);
    runDown = d.reduce((a, b) => a + b, 0) / Math.max(1, d.length);
  }
  const out = { median: calm.median, p99: calm.p99, down: down.reduce((a, b) => a + b, 0) / Math.max(1, down.length), bodies, entered: cast.stage.counts.entered, emoting: emoting / Math.max(1, samples), moving: moving / Math.max(1, samples),
    stampede: stampede.length ? { median: quantile(stampede, 0.5), p99: quantile(stampede, 0.99), down: runDown } : null };
  h.host.shutdown();
  return out;
}

function beach(): void {
  console.log(`beach: ${MEASURE_S} s measured after ${WARM_S} s`);
  const off = run(false), on = run(true);
  const row = (name: string, a: number, b: number, unit: string) => console.log(`${name.padEnd(36)} ${a.toFixed(2).padStart(9)} ${b.toFixed(2).padStart(9)} ${unit}`);
  console.log(`${"".padEnd(36)} ${"Cast off".padStart(9)} ${"Cast on".padStart(9)}`);
  row("Tick, median", off.median, on.median, "ms");
  row("Tick, 99th", off.p99, on.p99, "ms");
  row("Sent to each survivor", off.down / 1024, on.down / 1024, "KB/s");
  row("Cast's bodies in the world, most", off.bodies, on.bodies, "");
  row("Cast's bodies brought in", off.entered, on.entered, "");
  row("Of them emoting, on average", off.emoting, on.emoting, "");
  row("Of them moving, on average", off.moving, on.moving, "");
  if (on.stampede) {
    row("Stampede after a shot: tick, median", 0, on.stampede.median, "ms");
    row("Stampede after a shot: tick, 99th", 0, on.stampede.p99, "ms");
    row("Stampede after a shot: sent to each", 0, on.stampede.down / 1024, "KB/s");
  }
}

// --- crowd ---------------------------------------------------------------------------------------------------------

const CROWD_WARM_S = 15, CROWD_MEASURE_S = 30, ENTRY_FROM_M = 420, ENTRY_MPS = 30, ENTRY_S = 25, CARS_WARM_S = 150, BEACH_WARM_S = 300, HOLD_S = 600;
/** Metres about survivor a within which a row counts Cast's people, as the `cast` command does. */
const NEAR_M = 150;

interface CrowdRow { name: string; tick: number[]; creatures: number[]; cast: number[]; snapshot: number[]; late: number; gap: number; heads: number; movers: number; kbs: number; extra?: string }

/** A scene of the bench's own, played only when asked: one role of up to 1,000 people with this script. */
function benchScene(h: Harness, id: string, script: Step[], vehicles?: string[]): void {
  const cast = h.host.cast.cast, base = cast.scenes.get("cast:beach_crowd")!, role = base.roles[0]!;
  const needs = script.some((st) => st.do === "drive") ? [...base.needs, "drive" as const] : base.needs;
  cast.scenes.set(id, { ...base, id, name: id, roles: [{ ...role, count: [1, 1000] }], script: { [role.role]: script }, choices: undefined, each: undefined, hours: undefined, weight: 0, cooldown: 0, most: 3600, needs, ...(vehicles ? { vehicles } : {}) });
}

/** Spots on a grid about (x, z), in its region, for the walkers' and drivers' loops. */
function loopSpots(h: Harness, x: number, z: number, half: number, step: number): void {
  const spots = h.host.cast.cast.spots, region = spots.regionAt(x, z);
  for (let dx = -half; dx <= half; dx += step) {
    for (let dz = -half; dz <= half; dz += step) if (spots.regionAt(x + dx, z + dz) === region) spots.add({ x: x + dx, z: z + dz, tags: [LOOP], cap: 50 });
  }
}
const LOOP = "plaza" as const;

function world(survivors: number, hostility = 0, cast: Partial<CastSettings> = {}, more: Partial<MapData> = {}): { h: Harness; at: { x: number; z: number } } {
  const most = 1000;
  const h = new Harness({}, 3, 30, { cast: { activity: 0, crowdMax: most, maxBodies: most, walkersMost: most, hostility, model: "", ...cast }, map: writeMap(flatMap(16, more)) });
  for (const n of ["a", "b", "c", "d"].slice(0, survivors)) h.join(n);
  h.run(2000);
  const a = h.server.clients.find((k) => k?.name === "a")!;
  return { h, at: { x: h.world.ents.x[a.ent]!, z: h.world.ents.z[a.ent]! } };
}

/** Times `seconds` of the world: the tick and its parts each tick, the late share over every snapshot, and for
 * survivor a the ticks between two changes of a moving body of Cast's in what it is sent. */
function measure(h: Harness, name: string, seconds: number, each?: () => void): CrowdRow {
  const all = h.server.parts.all, at = [PART.creatures, PART.cast, PART.snapshot];
  let prev = at.map((k) => all[k]!);
  const row: CrowdRow = { name, tick: [], creatures: [], cast: [], snapshot: [], late: 0, gap: 0, heads: 0, movers: 0, kbs: 0 };
  const tick = h.server.tick.bind(h.server);
  h.server.tick = () => {
    const t = performance.now();
    tick();
    row.tick.push(performance.now() - t);
    const now = at.map((k) => all[k]!);
    row.creatures.push(now[0]! - prev[0]!);
    row.cast.push(now[1]! - prev[1]!);
    row.snapshot.push(now[2]! - prev[2]!);
    prev = now;
  };
  const rep = h.server.replication, told = rep.onSnapshot;
  const a = h.server.clients.find((k) => k?.name === "a")!;
  const ents = h.world.ents, moving = new Set<number>(), last = new Map<number, number>();
  let due = 0, late = 0, gaps = 0, gapTicks = 0;
  // A moving body is told of when what a is sent of it is where it is now; a deferred one is sent as it was.
  rep.onSnapshot = (c, view: SentView) => {
    told?.(c, view);
    due += deferred.due;
    late += deferred.late;
    if (c !== a) return;
    const T = h.world.tick;
    for (let i = 0; i < view.count; i++) {
      const e = view.id[i]!;
      if (!moving.has(e)) {
        last.delete(e);
        continue;
      }
      if (view.qx[i] !== quantX(ents.x[e]!) || view.qz[i] !== quantX(ents.z[e]!)) continue;
      const was = last.get(e);
      if (was !== undefined) {
        gaps++;
        gapTicks += T - was;
      }
      last.set(e, T);
    }
  };
  const sent = (a.conn as LoopbackEnd).bytesSent;
  const stage = h.host.cast.stage;
  const own = new Set(h.server.clients.map((k) => k?.ent ?? -1));
  let samples = 0;
  h.run(seconds * 1000, () => {
    moving.clear();
    for (let e = 0; e < ents.cap; e++) if ((ents.flags[e]! & F_ALIVE) !== 0 && !own.has(e) && Math.hypot(ents.vx[e]!, ents.vz[e]!) > 0.3) moving.add(e);
    each?.();
    if (h.world.tick % 30 !== 0) return;
    const census = stage.census(ents.x[a.ent]!, ents.z[a.ent]!, NEAR_M);
    row.heads += census.heads;
    row.movers += census.movers;
    samples++;
  });
  h.server.tick = tick;
  rep.onSnapshot = told;
  row.late = due > 0 ? late / due : 0;
  row.gap = gaps > 0 ? gapTicks / gaps : NaN;
  row.heads /= Math.max(1, samples);
  row.movers /= Math.max(1, samples);
  row.kbs = ((a.conn as LoopbackEnd).bytesSent - sent) / seconds / 1024;
  return row;
}

const STANDING: Step[] = [{ do: "goto", to: "slot", pace: "walk" }, { do: "emote", emote: "groove", s: [900, 900] }, { do: "leave" }];

function walkers(n: number): CrowdRow {
  const { h, at } = world(4);
  benchScene(h, "bench:walkers", [{ do: "goto", to: { spot: LOOP }, pace: "walk" }, { do: "again", from: 0, times: [999, 999] }, { do: "leave" }]);
  const x = at.x + 10, z = at.z + 10;
  loopSpots(h, x, z, 60, 12);
  h.host.cast.cast.play("bench:walkers", { x, z }, { count: n, now: true });
  h.run(CROWD_WARM_S * 1000);
  const row = measure(h, `${n} walking loops`, CROWD_MEASURE_S);
  h.host.shutdown();
  return row;
}

function standing(n: number): CrowdRow {
  const { h, at } = world(4);
  benchScene(h, "bench:standing", STANDING);
  h.host.cast.cast.play("bench:standing", { x: at.x + 10, z: at.z + 10 }, { count: n, now: true });
  h.run(CROWD_WARM_S * 1000);
  const row = measure(h, `${n} standing, emoting`, CROWD_MEASURE_S);
  h.host.shutdown();
  return row;
}

/** Survivor a starts ENTRY_FROM_M off a standing crowd of 200 and is carried into its middle at ENTRY_MPS. */
function entry(): CrowdRow {
  const { h, at } = world(1);
  benchScene(h, "bench:standing", STANDING);
  const a = h.server.clients.find((k) => k?.name === "a")!, ents = h.world.ents;
  const story = h.host.cast.cast.play("bench:standing", { x: Math.min(h.world.hf.sizeX - 60, at.x + ENTRY_FROM_M), z: at.z }, { count: 200, now: true })!;
  h.run(CROWD_WARM_S * 1000);
  const crowd = new Set(h.host.cast.stage.list().map((b) => h.host.records.entOf.get(b.pid)!));
  let first = -1, done = -1, firstM = 0;
  const rep = h.server.replication, told = rep.onSnapshot;
  rep.onSnapshot = (c, view) => {
    told?.(c, view);
    if (c !== a || done >= 0) return;
    let n = 0;
    for (let i = 0; i < view.count; i++) if (crowd.has(view.id[i]!)) n++;
    if (n > 0 && first < 0) {
      first = h.world.tick;
      firstM = Math.hypot(ents.x[a.ent]! - story.x, ents.z[a.ent]! - story.z);
    }
    if (n >= crowd.size) done = h.world.tick;
  };
  // Carried as a car would carry it: so many metres a tick toward the crowd's middle.
  const row = measure(h, "Into 200 at 30 m/s", ENTRY_S, () => {
    const e = a.ent, x = ents.x[e]!, z = ents.z[e]!, d = Math.hypot(story.x - x, story.z - z);
    if (d < 2) return;
    const k = Math.min(1, ENTRY_MPS / TICK_RATE / d), nx = x + (story.x - x) * k, nz = z + (story.z - z) * k;
    ents.setPosition(e, nx, h.world.hf.heightAt(nx, nz), nz);
    h.world.history.discontinuity(e);
  });
  rep.onSnapshot = told;
  row.extra = first < 0 ? "never drawn" : done < 0 ? `first drawn ${firstM.toFixed(0)} m off, not all of ${crowd.size} drawn` : `first drawn ${firstM.toFixed(0)} m off, all ${crowd.size} ${((done - first) / TICK_RATE).toFixed(1)} s later`;
  h.host.shutdown();
  return row;
}

function cars(): CrowdRow | null {
  const { h, at } = world(1);
  if (!h.host.cast.cast.can.has("drive")) {
    h.host.shutdown();
    return null;
  }
  benchScene(h, "bench:cars", [{ do: "drive", to: { spot: LOOP } }, { do: "again", from: 0, times: [999, 999] }, { do: "leave", pace: "drive" }], ["core:compact"]);
  const x = at.x + 10, z = at.z + 10;
  loopSpots(h, x, z, 90, 45);
  h.host.cast.cast.play("bench:cars", { x, z }, { count: 20 });
  h.run(CARS_WARM_S * 1000);
  const row = measure(h, "20 cars driving", CROWD_MEASURE_S);
  row.extra = `${h.host.cast.stage.counts.cars} cars brought in, ${h.host.cast.stage.count} people out`;
  h.host.shutdown();
  return row;
}

/**
 * Three boats sailing between points of the sea by the quay and two helicopters flying between points of the land, all
 * in survivor a's view on the coast (tests/fixtures/coast.ts), each over and over.
 */
function vessels(): CrowdRow | null {
  // A one-chunk ring, so the vehicles have the sea and land out of sight to come in from on a map of 512 m.
  const h = new Harness({ entityRadius: 1 }, 3, 30, { cast: { activity: 0, model: "", hostility: 0, vehiclesMost: 20 }, wakeRadius: 1, map: writeMap(coastMap()) });
  h.join("a");
  h.run(2000);
  const cast = h.host.cast.cast;
  if (!cast.can.has("sail") || !cast.can.has("fly")) {
    h.host.shutdown();
    return null;
  }
  const spots = cast.spots, at = COAST.spawn;
  for (const [x, z] of [[212, 290], [235, 310], [212, 340], [235, 365]]) spots.add({ x, z, tags: ["quiet"], cap: 4 });
  for (const [x, z] of [[60, 270], [150, 290], [90, 350], [150, 360]]) spots.add({ x, z, tags: ["busy"], cap: 4 });
  const base = cast.scenes.get("cast:beach_crowd")!;
  const own = (id: string, archetype: string, steps: Step[], needs: Scene["needs"], vehicles: string[]) => cast.scenes.set(id, {
    ...base, id, name: id, roles: [{ role: "c", archetypes: [archetype], count: [1, 10] }], choices: undefined, each: undefined, hours: undefined, tags: ["calm", "vehicle"],
    script: { c: [...steps, { do: "again", from: 0, times: [999, 999] }, { do: "leave", pace: "drive" }] }, needs, weight: 0, cooldown: 0, most: 3600, vehicles,
  });
  own("bench:boats", "cast:fisherman", [{ do: "sail", to: { spot: "quiet" }, stay: true }], ["sail"], ["core:boat"]);
  own("bench:air", "cast:pilot", [{ do: "fly", to: { spot: "busy" } }], ["fly"], ["core:helicopter"]);
  cast.play("bench:boats", { x: 230, z: 330 }, { count: 3 });
  cast.play("bench:air", { x: 110, z: 340 }, { count: 2 });
  h.run(CARS_WARM_S * 1000);
  const row = measure(h, "3 boats, 2 helicopters", CROWD_MEASURE_S);
  const counts = h.host.cast.stage.counts;
  row.extra = `${counts.boats} boats and ${counts.flights} helicopters brought in, ${h.host.cast.stage.vehiclesNear(at.x, at.z, NEAR_M)} near a`;
  h.host.shutdown();
  return row;
}

/** Eight officers firing at a mark 40 m off a standing crowd of 200, with rounds for the whole measure. */
function gunfight(): CrowdRow {
  const { h, at } = world(4, 1);
  const cast = h.host.cast.cast, base = cast.scenes.get("cast:beach_crowd")!;
  benchScene(h, "bench:standing", STANDING);
  cast.scenes.set("bench:fire", {
    ...base, id: "bench:fire", name: "bench:fire", roles: [{ role: "cops", archetypes: ["cast:cop"], count: [1, 100] }], choices: undefined, each: undefined, hours: undefined,
    script: { cops: [{ do: "hold", item: "core:pistol" }, { do: "shoot", target: "place" }, { do: "leave" }] }, needs: ["walk", "weapon", "shoot"], weight: 0, cooldown: 0, most: 3600,
  });
  cast.play("bench:standing", { x: at.x + 10, z: at.z + 10 }, { count: 200, now: true });
  const fire = cast.play("bench:fire", { x: at.x + 40, z: at.z + 40 }, { count: 8, now: true })!;
  h.run(1000);
  const round = h.reg.index.get("core:round_pistol")!;
  for (const p of fire.parts) {
    const rec = p.pid === undefined ? undefined : h.host.records.byPid.get(p.pid);
    if (rec) h.host.items.mint(rec, round, 400);
  }
  const fired = h.host.projectiles.fired;
  h.run(CROWD_WARM_S * 1000);
  const row = measure(h, "8 firing by 200", CROWD_MEASURE_S);
  row.extra = `${h.host.projectiles.fired - fired} rounds fired, ${h.host.cast.stage.counts.fled} fled`;
  h.host.shutdown();
  return row;
}

/**
 * Forty people at work by a standing crowd of 200, on ground with trees and rocks: 24 felling trees, 8 mining and 8
 * hunting dodos about them and butchering what they bring down, each over and over.
 */
function workers(): CrowdRow {
  const scatter: NodeScatter = { seed: 9, perChunk: 30, kinds: [["core:tree", 3], ["core:rock", 1], ["core:metal_rock", 1]], allowCell: 0, allow: null };
  const { h, at } = world(4, 0, {}, { nodes: [scatter] });
  const cast = h.host.cast.cast, base = cast.scenes.get("cast:beach_crowd")!;
  benchScene(h, "bench:standing", STANDING);
  const work = (id: string, archetype: string, steps: Step[], needs: Scene["needs"]) => cast.scenes.set(id, {
    ...base, id, name: id, roles: [{ role: "w", archetypes: [archetype], count: [1, 100] }], choices: undefined, each: undefined, hours: undefined,
    script: { w: [...steps, { do: "again", from: 0, times: [999, 999] }, { do: "leave" }] }, needs: ["walk", ...needs], weight: 0, cooldown: 0, most: 3600,
  });
  work("bench:fell", "cast:lumberjack", [{ do: "harvest", material: "wood" }, { do: "goto", to: "slot" }], ["harvest"]);
  work("bench:mine", "cast:miner", [{ do: "mine", material: "stone" }, { do: "goto", to: "slot" }], ["harvest"]);
  work("bench:hunt", "cast:hunter", [{ do: "hold", item: "core:rifle" }, { do: "hunt", kinds: ["core:dodo"] }, { do: "hold", item: "core:hatchet" }, { do: "butcher" }], ["weapon", "hunt"]);
  // The shots are heard 60 m off: the crowd and the other workers stand further from the hunters than that.
  cast.play("bench:standing", { x: at.x + 60, z: at.z + 60 }, { count: 200, now: true });
  cast.play("bench:fell", { x: at.x + 40, z: at.z - 50 }, { count: 24, now: true });
  cast.play("bench:mine", { x: at.x + 70, z: at.z - 10 }, { count: 8, now: true });
  const hunt = cast.play("bench:hunt", { x: at.x - 60, z: at.z - 60 }, { count: 8, now: true })!;
  for (let k = 0; k < 30; k++) h.host.spawnCreature("core:dodo", at.x - 60 + Math.sin(k * 2.4) * (15 + k), at.z - 60 + Math.cos(k * 2.4) * (15 + k), 1);
  h.run(1000);
  const round = h.reg.index.get("core:round_rifle")!;
  for (const p of hunt.parts) {
    const rec = p.pid === undefined ? undefined : h.host.records.byPid.get(p.pid);
    if (rec) h.host.items.mint(rec, round, 100);
  }
  const hits = h.host.harvest!.hits, fired = h.host.projectiles.fired;
  h.run(CROWD_WARM_S * 1000);
  const row = measure(h, "40 at work by 200", CROWD_MEASURE_S);
  row.extra = `${h.host.harvest!.hits - hits} swings landed, ${h.host.projectiles.fired - fired} rounds fired`;
  h.host.shutdown();
  return row;
}

/** Twenty animals of a creature role among 150 people: 130 standing, 20 walking loops, a raptor or a dodo at the heels
 * of the walkers. */
function animals(): CrowdRow {
  const { h, at } = world(4);
  const cast = h.host.cast.cast, base = cast.scenes.get("cast:beach_crowd")!;
  benchScene(h, "bench:standing", STANDING);
  cast.scenes.set("bench:pets", {
    ...base, id: "bench:pets", name: "bench:pets", choices: undefined, each: undefined, hours: undefined, weight: 0, cooldown: 0, most: 3600, needs: ["walk", "follow", "creature"],
    roles: [{ role: "walkers", archetypes: ["cast:pedestrian"], count: [20, 20] }, { role: "pets", archetypes: [], creature: { species: ["core:raptor", "core:dodo"], owner: "walkers" }, count: [20, 20] }],
    script: {
      walkers: [{ do: "goto", to: { spot: LOOP }, pace: "walk" }, { do: "again", from: 0, times: [999, 999] }, { do: "leave" }],
      pets: [{ do: "follow", whom: { role: "walkers" }, until: [3000, 3000] }, { do: "goto", to: { role: "walkers" } }, { do: "again", from: 0, times: [999, 999] }, { do: "leave" }],
    },
  });
  const x = at.x + 10, z = at.z + 10;
  loopSpots(h, x, z, 30, 10);
  cast.play("bench:standing", { x: at.x + 50, z: at.z + 50 }, { count: 130, now: true });
  cast.play("bench:pets", { x, z }, { now: true });
  h.run(CROWD_WARM_S * 1000);
  const row = measure(h, "20 animals among 150", CROWD_MEASURE_S);
  const stage = h.host.cast.stage;
  row.extra = `${[...stage.pids()].filter((p) => stage.isBeast(p)).length} animals, ${stage.count} bodies in all`;
  h.host.shutdown();
  return row;
}

/** Six of Cast's people riding raptors between points about survivor a, over and over. */
function riders(): CrowdRow | null {
  const { h, at } = world(1);
  const cast = h.host.cast.cast, base = cast.scenes.get("cast:beach_crowd")!;
  if (!cast.can.has("mount")) {
    h.host.shutdown();
    return null;
  }
  cast.scenes.set("bench:riders", {
    ...base, id: "bench:riders", name: "bench:riders", choices: undefined, each: undefined, hours: undefined, weight: 0, cooldown: 0, most: 3600, needs: ["walk", "follow", "creature", "mount"],
    roles: [{ role: "riders", archetypes: ["cast:pedestrian"], count: [6, 6] }, { role: "mounts", archetypes: [], creature: { species: ["core:raptor"], owner: "riders" }, count: [6, 6] }],
    props: { riders: { "core:saddle_raptor": 1 } },
    script: {
      riders: [{ do: "mount", on: "mounts" }, { do: "goto", to: { spot: LOOP }, pace: "run" }, { do: "again", from: 1, times: [999, 999] }, { do: "leave" }],
      mounts: [{ do: "follow", whom: { role: "riders" }, until: [3000, 3000] }, { do: "leave" }],
    },
  });
  const x = at.x + 10, z = at.z + 10;
  loopSpots(h, x, z, 60, 30);
  cast.play("bench:riders", { x, z }, { now: true });
  h.run(CROWD_WARM_S * 1000);
  const row = measure(h, "6 riders on raptors", CROWD_MEASURE_S);
  const stage = h.host.cast.stage, mount = (stage as unknown as { bodies: CastBodies }).bodies.mount!;
  row.extra = `${[...stage.pids()].filter((p) => mount.on(p) >= 0).length} riding, ${stage.count} bodies in all`;
  h.host.shutdown();
  return row;
}

/**
 * A beach day filled by Cast itself at one level: every region about survivor a set to the level, all their places a
 * beach at noon (or a street's sidewalk), the filler bringing people in from out of sight with the walker gate and
 * governor at their defaults. After the warm-up it is held HOLD_S, and its extra says how many came into and went from
 * the world a minute over the hold and the measure.
 */
function beachDay(level: number, tag: "beach" | "sidewalk" = "beach"): CrowdRow {
  const { h, at } = world(1, 0, { activity: 1, walkersMost: DEFAULT_SETTINGS.walkersMost, crowdMax: DEFAULT_SETTINGS.crowdMax });
  const cast = h.host.cast.cast, spots = cast.spots;
  (cast.world as { hour: () => number }).hour = () => 12;
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    const r = spots.regionAt(at.x + dx * 256, at.z + dz * 256);
    cast.density.set.set(r, level);
    for (const i of spots.in(r)) spots.all[i]!.tags = [tag];
  }
  const counts = h.host.cast.stage.counts;
  h.run(BEACH_WARM_S * 1000);
  const entered = counts.entered, left = counts.left;
  h.run(HOLD_S * 1000);
  const row = measure(h, `${tag === "beach" ? "Beach" : "Street"} day, ${LEVELS[level]}`, CROWD_MEASURE_S);
  const v = cast.views.get("a"), perMin = 60 / (HOLD_S + CROWD_MEASURE_S);
  row.extra = `${Math.round(v?.asked ?? 0)} asked, ${v?.coming ?? 0} on their way; governor ${Math.round(cast.governor.factor * 100)}%; ${((counts.entered - entered) * perMin).toFixed(0)} in, ${((counts.left - left) * perMin).toFixed(0)} out a minute`;
  h.host.shutdown();
  return row;
}

/** `levels` alone runs the beach day rows, `work` the people at work, `vessels` the boats and helicopters by the cars,
 * `animals` the animals among people, `riders` the riders by the cars. */
function crowds(levels = false, work = false, sea = false, pets = false, ride = false): void {
  console.log(`crowd: ${CROWD_MEASURE_S} s measured after ${CROWD_WARM_S} s (a beach day after ${BEACH_WARM_S} s). Parts median / 99th ms; late: due updates left out; gap: ticks between two fresh updates of a moving body sent to a; near and walk: Cast's people within ${NEAR_M} m of a`);
  const ms = (v: number[]) => `${quantile(v, 0.5).toFixed(2)} / ${quantile(v, 0.99).toFixed(2)}`;
  console.log(`${"Row".padEnd(24)} ${"tick".padStart(13)} ${"creatures".padStart(13)} ${"cast".padStart(13)} ${"snapshot".padStart(13)} ${"late".padStart(6)} ${"gap".padStart(5)} ${"near".padStart(5)} ${"walk".padStart(5)} ${"KB/s".padStart(6)}`);
  const print = (r: CrowdRow) => console.log(`${r.name.padEnd(24)} ${ms(r.tick).padStart(13)} ${ms(r.creatures).padStart(13)} ${ms(r.cast).padStart(13)} ${ms(r.snapshot).padStart(13)} ${`${(r.late * 100).toFixed(1)}%`.padStart(6)} ${(Number.isNaN(r.gap) ? "-" : r.gap.toFixed(2)).padStart(5)} ${r.heads.toFixed(0).padStart(5)} ${r.movers.toFixed(0).padStart(5)} ${r.kbs.toFixed(1).padStart(6)}${r.extra ? `  ${r.extra}` : ""}`);
  if (levels) {
    for (const level of [1, 2, 3, 4]) print(beachDay(level));
    for (const level of [3, 4]) print(beachDay(level, "sidewalk"));
    return;
  }
  if (work) return print(workers());
  if (pets) return print(animals());
  const sail = () => {
    const v = vessels();
    if (v) print(v);
    else console.log(`${"3 boats, 2 helicopters".padEnd(24)} skipped: Cast cannot sail or fly in this world`);
  };
  const drive = () => {
    const c = cars();
    if (c) print(c);
    else console.log(`${"20 cars driving".padEnd(24)} skipped: Cast cannot drive in this world`);
  };
  const mounted = () => {
    const r = riders();
    if (r) print(r);
    else console.log(`${"6 riders on raptors".padEnd(24)} skipped: Cast cannot ride in this world`);
  };
  if (sea) {
    drive();
    return sail();
  }
  if (ride) {
    drive();
    return mounted();
  }
  for (const n of [50, 100, 200, 400]) print(walkers(n));
  for (const n of [200, 400, 800]) print(standing(n));
  print(entry());
  drive();
  sail();
  print(gunfight());
  print(workers());
  print(animals());
  mounted();
  for (const level of [1, 2, 3, 4]) print(beachDay(level));
}

const only = process.argv[2];
console.log(`Cast bench on ${cpus()[0]?.model ?? "?"} x${cpus().length}, ${TICK_RATE} Hz; load ${loadavg().map((n) => n.toFixed(2)).join(" ")}`);
if (only !== "crowd" && only !== "levels" && only !== "work" && only !== "vessels" && only !== "animals" && only !== "riders") beach();
if (only !== "beach") crowds(only === "levels", only === "work", only === "vessels", only === "animals", only === "riders");
console.log(`load after: ${loadavg().map((n) => n.toFixed(2)).join(" ")}`);
