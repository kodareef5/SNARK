// Spawn regions kept stocked: a new world fills, what dies or is tamed is replaced at the pace of ARK's checks and never near a
// survivor, a tribe's creature or its base, a save keeps its creatures and is not filled on top of them, and the settings.
import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CORE_CONTENT, CORE_PACK } from "../../content/core.ts";
import type { ModuleDef } from "../../server/api/module.ts";
import { createHost, type Host, type HostOptions } from "../../server/host.ts";
import { loadConfig } from "../../server/settings/config.ts";
import { CHECK_SECONDS, CORE_MOST, CORE_RANGE, PLAYER_RANGE, TAME_RANGE, TICK_MADE, isWild } from "../../server/spawner.ts";
import type { Def } from "../../shared/content/defs.ts";
import { compilePacks } from "../../shared/content/packs.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { BitWriter } from "../../shared/net/codec.ts";
import { MODE_SWIM, MODE_WALK } from "../../shared/sim/character.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { V_HEALTH, V_OXYGEN } from "../../shared/sim/vitals.ts";
import { capsuleFree } from "../../shared/world/collide.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { PROVING_POOL, PROVING_SEA_LEVEL } from "../../shared/world/proving.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry();
const dir = mkdtempSync(join(tmpdir(), "snark-spawner-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const rulesOf = (server: string[] = [], mode: string[] = [], argv: string[] = []) => {
  const made = loadConfig({ gus: ["[ServerSettings]", ...server].join("\n"), game: ["[/script/shootergame.shootergamemode]", ...mode].join("\n") }, argv);
  expect([made.report.refused, made.report.unknown]).toEqual([[], []]);
  return made.rules;
};
const ticks = (host: Host, n: number): void => {
  for (let i = 0; i < n; i++) host.game.tick();
};
const wild = (host: Host) => [...host.records.byPid.values()].filter((r) => isWild(host.world.reg, r));
const of = (host: Host, id: string) => wild(host).filter((r) => host.world.reg.ids[r.kind] === id);
const near = (r: { x: number; z: number }, x: number, z: number): number => Math.hypot(r.x - x, r.z - z);
const kill = (host: Host, pid: number): void => host.survival.add(host.records.byPid.get(pid)!, V_HEALTH, -1e9);

test("a new proving ground fills the herd, hunters and dry ground around the pool", () => {
  const host = createHost(reg, { wild: true, seed: 1 });
  ticks(host, 60);
  const sp = host.spawner!;
  const [herd, beach, hunters] = sp.regions;
  expect([herd!.desired, beach!.desired, hunters!.desired]).toEqual([24, 12, 4]);
  expect(herd!.count).toBeGreaterThanOrEqual(24);
  expect(hunters!.count).toBeGreaterThanOrEqual(4);
  // Parasaurs can also belong to the northern herd. Count beach members in their own region.
  expect(beach!.count).toBeGreaterThanOrEqual(beach!.desired);
  expect([...beach!.of.values()].reduce((a, b) => a + b, 0)).toBe(beach!.count);
  for (const species of ["core:dodo", "core:trike", "core:carbonemys"]) {
    expect(beach!.of.get(reg.index.get(species)!) ?? 0, species).toBeGreaterThan(0);
  }
  const flyers = of(host, "core:pteranodon");
  expect(flyers.length).toBeGreaterThan(0);
  for (const r of flyers) {
    const e = host.records.entOf.get(r.pid)!;
    expect([host.world.ents.mode[e], (host.world.ents.flags[e]! & F_GROUNDED) !== 0, r.y >= PROVING_SEA_LEVEL]).toEqual([MODE_WALK, true, true]);
  }
  for (const r of [...of(host, "core:dodo"), ...of(host, "core:trike")]) {
    expect(near(r, PROVING_POOL.x, PROVING_POOL.z)).toBeLessThanOrEqual(50 + 6.8);
    expect(r.y).toBeGreaterThanOrEqual(PROVING_SEA_LEVEL);
  }
  expect([sp.count, wild(host).length, host.world.ents.count]).toEqual([wild(host).length, herd!.count + beach!.count + hunters!.count, wild(host).length]);
  // Nobody is near, so all of them sleep, and every level is one of ARK's thirty steps at difficulty 5.
  expect(host.creatures.awakeCount).toBe(0);
  expect(wild(host).every((r) => r.genome!.level % 5 === 0 && r.genome!.level >= 5 && r.genome!.level <= 150)).toBe(true);
  // The same seed makes the same world.
  const look = (h: Host) => wild(h).map((r) => [h.world.reg.ids[r.kind], Math.round(r.x * 100), Math.round(r.z * 100), r.genome!.level]);
  const again = createHost(reg, { wild: true, seed: 1 });
  ticks(again, 60);
  expect(look(again)).toEqual(look(host));
  const other = createHost(reg, { wild: true, seed: 154 });
  ticks(other, 60);
  const turtles = of(other, "core:carbonemys"), beavers = of(other, "core:castoroides");
  const dimetrodons = of(other, "core:dimetrodon");
  for (const group of [turtles, beavers, dimetrodons]) expect(group.length).toBeGreaterThan(0);
  for (const animal of [...turtles, ...beavers, ...dimetrodons]) expect(near(animal, PROVING_POOL.x, PROVING_POOL.z)).toBeLessThanOrEqual(50 + 6.8);
  expect(look(other)).not.toEqual(look(host));
});

test("a refused jellyfish leaves no partial school behind", () => {
  let seen = 0;
  const mod: ModuleDef = {
    name: "school", api: 1,
    setup: m => m.on("creature.spawn", ev => {
      if (ev.data.kind === "core:cnidaria" && ++seen % 3 === 0) ev.refuse("no room");
    }),
  };
  const map = writeMap(flatMap(4, { seaLevel: 26, regions: [
    { kind: "spawn", spawns: "core:spawns_ocean", count: 3, at: [128, 128], radius: 3 },
  ] }));
  const host = createHost(reg, { wild: true, map, modules: [mod] });
  try {
    const ocean = reg.index.get("core:spawns_ocean")!, spawner = host.spawner!;
    const trio = { kinds: Array(3).fill(reg.index.get("core:cnidaria")!), chances: [1, 1, 1],
      offsets: [[0, 0], [1.8, -1], [-1.8, 1]] as const, together: true, weight: 1 };
    spawner.retable(new Map([[ocean, { entries: [trio], limits: new Map() }]]));
    ticks(host, 6);
    expect(seen).toBeGreaterThanOrEqual(3);
    expect(of(host, "core:cnidaria")).toHaveLength(0);
    expect(spawner.count).toBe(0);
    expect(host.world.ents.count).toBe(0);
  } finally { host.shutdown(); }
});

test("an ocean entry places a whole eel school at one depth", () => {
  const map = writeMap(flatMap(4, { seaLevel: 26, regions: [
    { kind: "spawn", spawns: "core:spawns_ocean", count: 3, at: [128, 128], radius: 6 },
  ] }));
  const host = createHost(reg, { wild: true, map });
  try {
    const ocean = reg.index.get("core:spawns_ocean")!, spawner = host.spawner!;
    const eel = reg.index.get("core:electrophorus")!;
    const trio = spawner.regions[0]!.table.entries.find(entry => entry.kinds[0] === eel)!;
    spawner.retable(new Map([[ocean, { entries: [trio], limits: new Map() }]]));
    ticks(host, 10);
    const school = of(host, "core:electrophorus");
    expect(school).toHaveLength(3);
    for (const member of school) {
      expect(member.follow).toBe(school[0]!.pid);
      expect(Math.abs(member.y - school[0]!.y)).toBeLessThan(.4);
      expect(host.world.ents.mode[host.records.entOf.get(member.pid)!]).toBe(MODE_SWIM);
    }
  } finally { host.shutdown(); }
});

test("city oceans stock fish, jellyfish and great whites in deep water", () => {
  const map = flatMap(4, { id: "core:miami", seaLevel: 0 });
  const side = Math.sqrt(map.heights.length);
  for (let i = 0; i < map.heights.length; i++) map.heights[i] = (i % side > 54 ? 34 : 18) * 256;
  const host = createHost(reg, { wild: true, seed: 4, map: writeMap(map), config: rulesOf(["DinoCountMultiplier=6"]) });
  try {
    ticks(host, 10);
    for (const id of ["core:coelacanth", "core:cnidaria"]) {
      const group = of(host, id);
      expect(group.length, id).toBeGreaterThan(0);
      for (const animal of group) {
        expect(host.world.ents.mode[host.records.entOf.get(animal.pid)!]).toBe(MODE_SWIM);
        expect(animal.y).toBeLessThan(0);
        expect(animal.y).toBeGreaterThan(-14);
      }
    }
    const schools = new Map<number, number>();
    for (const r of of(host, "core:cnidaria")) {
      expect(r.follow).toBeGreaterThan(0);
      const leader = host.records.byPid.get(r.follow)!;
      expect(Math.abs(leader.y - r.y)).toBeLessThan(.4);
      schools.set(r.follow, (schools.get(r.follow) ?? 0) + 1);
    }
    for (const size of schools.values()) expect([3, 5]).toContain(size);
    const [angler] = of(host, "core:anglerfish");
    expect(angler?.y).toBeLessThan(-2);
    const [record] = of(host, "core:great_white_shark");
    expect(record).toBeDefined();
    const { ents } = host.world, shark = host.records.entOf.get(record!.pid)!;
    expect(ents.mode[shark]).toBe(MODE_SWIM);
    expect(record!.y).toBeGreaterThan(-14);
    expect(record!.y).toBeLessThan(-2);
    expect(host.spawnCreature("core:great_white_shark", 160, 80, 1)).toBe(-1);
    const start = [ents.x[shark]!, ents.y[shark]!, ents.z[shark]!];
    host.creatures.keepMoving(shark, true);
    ticks(host, 75);
    expect(Math.hypot(ents.x[shark]! - start[0]!, ents.z[shark]! - start[2]!)).toBeGreaterThan(1);
    expect(Math.abs(ents.y[shark]! - start[1]!)).toBeGreaterThan(.15);
    expect(host.survival.value(record!, V_OXYGEN)).toBe(record!.vitals!.max[V_OXYGEN]! / 1e6);
  } finally {
    host.shutdown();
  }
});

// The replacement tests need a flock with a limit and a second species that can fill the beach.
const flocks = 'ConfigOverrideNPCSpawnEntriesContainer=(NPCSpawnEntriesContainerClassString="core:spawns_beach",NPCSpawnEntries=((AnEntryName="Dodos",EntryWeight=4,NPCsToSpawnStrings=("dodo","dodo","dodo"),NPCsSpawnOffsets=((X=0,Y=0),(X=0,Y=680),(X=0,Y=-680))),(AnEntryName="Turtles",EntryWeight=1,NPCsToSpawnStrings=("carbonemys"))),NPCSpawnLimits=((NPCClassString="dodo",MaxPercentageOfDesiredNumToAllow=0.6)))';

test("a later check replaces kills and tames away from survivors", () => {
  // How far from Ada each wild creature is put down, as it is put down.
  const away: number[] = [];
  let her = -1;
  const watch: ModuleDef = {
    name: "watch",
    api: 1,
    setup: (m) => m.on("creature.spawn", (e) => void (her >= 0 && away.push(Math.hypot(Number(e.data.x) - h.world.ents.x[her]!, Number(e.data.z) - h.world.ents.z[her]!)))),
  };
  const h = new Harness({}, 1, 30, { wild: true, dev: true, modules: [watch], seed: 3, config: rulesOf([], [flocks]) });
  h.run(2000);
  const ada = h.join("ada");
  h.run(1000);
  h.say(ada, "enablecheats");
  const host = h.host;
  const sp = host.spawner!;
  const beach = sp.regions[1]!;
  const dodos = of(host, "core:dodo");
  expect([dodos.length, sp.regions.every((r) => r.count >= r.desired || r === beach)]).toEqual([8, true]);
  // Ada stands at the north shore of the pool, and every dodo is killed or tamed.
  expect(PLAYER_RANGE).toBe(60);
  h.say(ada, `tp ${PROVING_POOL.x + 10} ${PROVING_POOL.z + 40}`);
  const me = host.records.byPid.get(h.client(ada)!.pid)!;
  // Nothing harms her, so she is there throughout. Dead, she would keep nothing away.
  host.survival.gods.add(me.pid);
  her = h.ent(ada);
  expect(host.taming.give(dodos[0]!, me, 1)).toBe(true);
  for (const d of dodos.slice(1)) kill(host, d.pid);
  expect([beach.count, of(host, "core:dodo").length]).toEqual([4, 0]);
  // A check adds one group at most, at its leader's place 60 m from her or more.
  const old = new Set(wild(host).map((r) => r.pid));
  let most = 0;
  for (let n = 0; n < 4; n++) {
    const was = beach.count;
    h.run(CHECK_SECONDS * 1000);
    most = Math.max(most, beach.count - was);
  }
  const fresh = wild(host).filter((r) => !old.has(r.pid));
  expect(fresh.length).toBeGreaterThan(0);
  expect(most).toBeLessThanOrEqual(3);
  expect(away.length).toBe(fresh.length);
  expect(Math.min(...away)).toBeGreaterThanOrEqual(PLAYER_RANGE - 6.8);
  // She goes east, and in a few more checks the beach is full again, its dodos within their limit.
  h.say(ada, "tp 460 256");
  h.run(8 * CHECK_SECONDS * 1000);
  // Dodos stay within their share even if they win every draw.
  const dodosNow = of(host, "core:dodo").length;
  expect([dodosNow <= 8, beach.count >= beach.desired]).toEqual([true, true]);
});

test("wild groups stay clear of a tribe's creatures and established bases", () => {
  expect([TAME_RANGE, CORE_MOST, CORE_RANGE]).toEqual([40, 15, 60]);
  const base = (pieces: number, kind: string, owner: number): Host => {
    const host = createHost(reg, { wild: true, seed: 6 });
    const k = host.world.reg.index.get(kind)!;
    for (let i = 0; i < pieces; i++) host.world.structs.add(k, PROVING_POOL.x + (i % 5) * 3, 0.15, PROVING_POOL.z + Math.floor(i / 5) * 3, 0, owner, 1000);
    ticks(host, 120);
    return host;
  };
  // Only fifteen owned foundations block the whole beach.
  expect(base(15, "core:foundation_wood", 99).spawner!.regions[1]!.count).toBe(0);
  expect(base(14, "core:foundation_wood", 99).spawner!.regions[1]!.count).toBeGreaterThanOrEqual(12);
  expect(base(15, "core:pillar_wood", 99).spawner!.regions[1]!.count).toBeGreaterThanOrEqual(12);
  expect(base(15, "core:foundation_wood", 0).spawner!.regions[1]!.count).toBeGreaterThanOrEqual(12);
  // A tribe's raptor at the pool: what comes stands 40 m from it, less a group's spread.
  const host = createHost(reg, { wild: true });
  const e = host.spawnCreature("core:raptor", PROVING_POOL.x, PROVING_POOL.z + 30, 1, "admin");
  const rec = host.records.byPid.get(host.world.ents.pid[e]!)!;
  rec.team = 99;
  host.world.ents.setTeam(e, 99);
  ticks(host, 120);
  const beach = wild(host).filter((r) => near(r, PROVING_POOL.x, PROVING_POOL.z) < 60);
  expect(beach.length).toBeGreaterThan(0);
  for (const r of beach) expect(near(r, rec.x, rec.z)).toBeGreaterThanOrEqual(TAME_RANGE - 6.8);
});

test("nothing is put down inside a node nobody has loaded, nor in what is left of one used up, but where one used up left nothing", () => {
  // Rocks, trees and banyans thick on the ground, and nobody near, so no chunk's nodes are loaded.
  const thick = writeMap(flatMap(4, { nodes: [{ seed: 5, perChunk: 96, kinds: [["core:rock", 1], ["core:tree", 1], ["core:banyan", 1]], allowCell: 0, allow: null }], regions: [{ kind: "spawn", spawns: "core:spawns_proving_herd", count: 30, at: [128, 128], radius: 100 }] }));
  const host = createHost(reg, { wild: true, map: thick });
  ticks(host, 120);
  const field = host.world.nodeField!;
  expect(field.isLoaded(0)).toBe(false);
  expect(wild(host).length).toBeGreaterThan(10);
  // Loaded, every one of them stands clear.
  host.harvest!.retain(10, 2, 1);
  const stuck = wild(host).filter((r) => {
    const p = host.world.reg.move[r.kind]!;
    return !capsuleFree(host.world, r.x, r.y, r.z, p.radius, p.height);
  });
  expect(stuck.length).toBe(0);

  // One rock at (100, 100), in chunk 5, and a region half a metre round it.
  const one = writeMap(flatMap(4, { nodes: [{ kinds: ["core:rock"], first: Uint32Array.from({ length: 17 }, (_, c) => (c > 5 ? 1 : 0)), kind: Uint8Array.of(0), x: Uint16Array.of(36 * 1024), z: Uint16Array.of(36 * 1024), yaw: Uint16Array.of(0) }], regions: [{ kind: "spawn", spawns: "core:spawns_proving_herd", count: 3, at: [100, 100], radius: 0.5 }] }));
  const usedUp = (h: Host): void => {
    const w = new BitWriter(16);
    w.varint(1);
    w.u8(0);
    w.varint(0);
    w.uint53(h.world.tick + 1e6);
    h.harvest!.decode(5, w.bytes().slice());
  };
  const made = (r: typeof reg, gone: boolean): number => {
    const h = createHost(r, { wild: true, map: one });
    if (gone) usedUp(h);
    ticks(h, 60);
    return h.spawner!.regions[0]!.count;
  };
  // A used-up rock leaves its broken base, and here, as a kind may, nothing.
  const bare = compileContent(CORE_CONTENT.map((d): Def => (d.id === "core:rock" && d.type === "node" ? { ...d, variants: d.variants!.map(({ mesh, weight, boxes }) => ({ mesh, weight, boxes })) } : d))).registry!;
  expect([made(reg, false), made(reg, true), made(bare, true) >= 3]).toEqual([0, 0, true]);
});

test("a saved world comes back with its creatures where they were, counted, and is not filled on top of them", () => {
  const db = join(dir, "kept.db");
  // Seed 6 fills every region at once, so a later check has nothing to add.
  const first = createHost(reg, { wild: true, dbPath: db, seed: 6 });
  ticks(first, 60);
  const before = wild(first).map((r) => [r.pid, r.x, r.z]).sort();
  first.shutdown();
  const second = createHost(reg, { wild: true, dbPath: db, seed: 6 });
  expect(second.spawner!.count).toBe(before.length);
  expect(second.spawner!.regions.map((r) => r.count)).toEqual(first.spawner!.regions.map((r) => r.count));
  ticks(second, 2 * CHECK_SECONDS * TICK_RATE);
  expect(wild(second).map((r) => [r.pid, r.x, r.z]).sort()).toEqual(before);
  expect(second.spawner!.made).toBe(0);
  second.shutdown();
});

test("a save made with the spawner off keeps its herd, counted for the region it stands in, and the empty regions top up at the pace of their checks", () => {
  const db = join(dir, "old.db");
  const old = createHost(reg, { dbPath: db, startingCreatures: 30, startingSpecies: "core:parasaur" });
  old.shutdown();
  const host = createHost(reg, { wild: true, dbPath: db });
  const [herd, beach, hunters] = host.spawner!.regions;
  expect([herd!.count, beach!.count, hunters!.count]).toEqual([30, 0, 0]);
  ticks(host, 30);
  expect(host.spawner!.made).toBe(0);
  // Two checks each, as one may find every place its group would stand taken.
  ticks(host, 2 * CHECK_SECONDS * TICK_RATE);
  expect([herd!.count, beach!.count > 0, hunters!.count > 0]).toEqual([30, true, true]);
  host.shutdown();
});

test("-ForceRespawnDinos, or ServerAutoForceRespawnWildDinosInterval come round, replaces every wild creature at a start, and only the wild", () => {
  const since = Date.now() / 1000;
  const db = join(dir, "forced.db");
  const open = (argv: string[] = [], server: string[] = []): Host => createHost(reg, { wild: true, dbPath: db, config: rulesOf(server, [], argv) });
  let host = open();
  ticks(host, 60);
  // A tribe's dodo, far from every region.
  const tame = host.records.byPid.get(host.world.ents.pid[host.spawnCreature("core:dodo", 460, 460, 5, "admin")]!)!;
  tame.team = 7;
  host.records.dirty.add(tame.pid);
  const was = new Set(wild(host).map((r) => r.pid));
  host.shutdown();
  host = open(["-ForceRespawnDinos"]);
  expect(wild(host).some((r) => was.has(r.pid))).toBe(false);
  expect(host.records.byPid.get(tame.pid)?.team).toBe(7);
  ticks(host, 60);
  expect(wild(host).length).toBe(was.size);
  const now = new Set(wild(host).map((r) => r.pid));
  host.shutdown();
  // Every hour: the start that follows at once keeps them; one an hour and more after the last replaces them.
  host = open([], ["ServerAutoForceRespawnWildDinosInterval=3600"]);
  expect(wild(host).every((r) => now.has(r.pid))).toBe(true);
  host.shutdown();
  const save = new Database(db);
  const last = JSON.parse(String((save.query("SELECT value FROM meta WHERE key = 'spawner'").get() as { value: string }).value)) as { forced: number };
  expect([last.forced >= since, last.forced <= Date.now() / 1000]).toEqual([true, true]);
  save.query("UPDATE meta SET value = ? WHERE key = 'spawner'").run(JSON.stringify({ forced: last.forced - 3601 }));
  save.close();
  host = open([], ["ServerAutoForceRespawnWildDinosInterval=3600"]);
  expect(wild(host).some((r) => now.has(r.pid))).toBe(false);
  host.shutdown();
});

test("spawn settings scale regions, remove species and suppress wild creatures", () => {
  const counted = (server: string[], mode: string[] = [], argv: string[] = []) => {
    const host = createHost(reg, { wild: true, config: rulesOf(server, [flocks, ...mode], argv) });
    ticks(host, 120);
    return host;
  };
  const double = counted(["DinoCountMultiplier=2"]);
  expect(double.spawner!.regions.map((r) => r.desired)).toEqual([48, 24, 8]);
  expect(of(double, "core:dodo").length).toBe(15);
  const none = counted([], ['NPCReplacements=(FromClassName="core:dodo",ToClassName="")']);
  expect([of(none, "core:dodo").length, of(none, "core:carbonemys").length]).toEqual([0, 12]);
  for (const flag of ["-NoDinos", "-NoDinosExceptForcedSpawn", "-NoDinosExceptStreamingSpawn", "-NoDinosExceptManualSpawn", "-NoDinosExceptWaterSpawn"]) {
    const quiet = counted([], [], [flag]);
    expect([quiet.spawner!.quiet, quiet.world.ents.count]).toEqual([true, 0]);
    // An admin's spawn still works.
    expect(quiet.spawnCreature("core:dodo", PROVING_POOL.x - 40, PROVING_POOL.z, 5, "admin")).toBeGreaterThanOrEqual(0);
  }
});

test("a module may refuse a wild spawn or change it, and an admin may destroy the wild, which come back a group at each check", () => {
  const seen: Record<string, unknown>[] = [];
  const mod: ModuleDef = {
    name: "keeper",
    api: 1,
    setup: (m) =>
      m.on("creature.spawn", (e) => {
        seen.push({ ...e.data });
        if (e.data.kind === "core:raptor") e.refuse("no raptors here");
        else e.data.level = 1;
      }),
  };
  const h = new Harness({}, 1, 30, { wild: true, dev: true, modules: [mod], seed: 6 });
  h.run(3000);
  const host = h.host;
  expect([of(host, "core:raptor").length, host.spawner!.regions[2]!.count]).toEqual([0, 0]);
  expect(wild(host).every((r) => r.genome!.level === 1)).toBe(true);
  expect(seen[0]).toMatchObject({ why: "wild" });
  expect(typeof seen[0]!.x).toBe("number");
  const ada = h.join("ada");
  h.run(1000);
  h.say(ada, "enablecheats");
  const all = wild(host).length;
  expect(h.say(ada, "destroywilddinos")).toEqual([`destroyed ${all} wild creatures`]);
  expect(wild(host).length).toBe(0);
  h.run(CHECK_SECONDS * 1000 + 2000);
  const back = wild(host).length;
  expect(back).toBeGreaterThan(0);
  expect(back).toBeLessThan(15);
});

test("a world filling makes at most 64 creatures a tick, over all its regions", () => {
  const regions = Array.from({ length: 100 }, (_, i) => ({ kind: "spawn" as const, spawns: "core:spawns_proving_herd", count: 20, at: [24 + (i % 10) * 46, 24 + Math.floor(i / 10) * 46] as const, radius: 20 }));
  const host = createHost(reg, { wild: true, map: writeMap(flatMap(8, { regions })) });
  expect(TICK_MADE).toBe(64);
  let most = 0;
  for (let i = 0; i < 200; i++) {
    const was = host.spawner!.made;
    host.game.tick();
    most = Math.max(most, host.spawner!.made - was);
  }
  // A group that starts within the budget is made whole, so a tick may pass it by a group.
  expect(most).toBeGreaterThan(40);
  expect(most).toBeLessThanOrEqual(TICK_MADE + 2);
  expect(host.spawner!.regions.every((r) => r.count >= 20)).toBe(true);
});

test("a map file's spawn regions are added to its definition's", () => {
  const made = compilePacks([CORE_PACK, { name: "test", defs: [{ id: "test:flat", type: "map", zones: [{ kind: "spawn", at: [60, 190], radius: 12, spawns: "core:spawns_proving_hunters", count: 3 }] }] }]);
  expect(made.errors).toEqual([]);
  const opts: HostOptions = { wild: true, map: writeMap(flatMap(4, { regions: [{ kind: "spawn", spawns: "core:spawns_beach", count: 6, at: [180, 60], half: [20, 30] }] })) };
  const host = createHost(made.registry!, opts);
  ticks(host, 30);
  expect(host.spawner!.regions.map((r) => [r.x, r.z, r.desired])).toEqual([[60, 190], [180, 60]].map(([x, z], i) => [x, z, [3, 6][i]]));
  for (const r of wild(host)) {
    const inBox = Math.abs(r.x - 180) <= 20 + 6.8 && Math.abs(r.z - 60) <= 30 + 6.8;
    expect(inBox || near(r, 60, 190) <= 12 + 2.5).toBe(true);
  }
});

test("natural Tek Parasaurs use the higher level step and count in the herd", () => {
  const map = writeMap(flatMap(4, { regions: [{ kind: "spawn", spawns: "core:spawns_proving_herd", count: 80, at: [125, 125], radius: 95 }] }));
  const host = createHost(reg, { wild: true, map, seed: 1 });
  try {
    ticks(host, 60);
    const mechanical = of(host, "core:tek_parasaur"), regular = of(host, "core:parasaur");
    expect(mechanical.length).toBeGreaterThan(0);
    expect(regular.length).toBeGreaterThan(mechanical.length);
    expect(mechanical.every(r => r.genome!.level % 6 === 0 && r.genome!.level <= 180)).toBe(true);
    expect(regular.every(r => r.genome!.level % 5 === 0 && r.genome!.level <= 150)).toBe(true);
    expect(host.spawner!.regions[0]!.count).toBe(mechanical.length + regular.length);
  } finally {
    host.shutdown();
  }
});
