import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TICK_RATE } from "../../shared/coords.ts";
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { F_AWAKE } from "../../shared/sim/entities.ts";
import { HOTBAR_SLOTS } from "../../shared/sim/items.ts";
import { RecordCodec } from "../../server/persist/codec.ts";
import { DOG_BOND } from "../../server/pitbull-bond.ts";
import { PitbullRescue, recoveringPitbull } from "../../server/pitbull-rescue.ts";
import { PitbullTrail } from "../../server/pitbull-trail.ts";
import type { EntityRecord } from "../../server/records.ts";
import { flatGround } from "../fixtures/arena.ts";
import { Harness } from "../fixtures/net.ts";

function yard() {
  const h = new Harness({}, 1, 30, { dev: true, wakeRadius: 0, clips: NO_CLIPS, rigs: [], map: writeMap(flatMap()) });
  const { world, records, items, creatures, fixtures, beds, survival, death } = h.host;
  const g = flatGround(h, 42, 12);
  const owner = records.create(h.reg.index.get("core:survivor")!, "Ada");
  owner.team = records.newTeam();
  owner.x = g.x + 5; owner.y = g.y; owner.z = g.z + 5;
  const e = h.host.spawnCreature("core:pitbull", owner.x + .8, owner.z, 1, "admin");
  const dog = records.byPid.get(world.ents.pid[e]!)!;
  dog.name = "Ruby"; dog.team = owner.team; dog.follow = owner.pid;
  world.ents.setTeam(e, dog.team);
  creatures.claimed(e);
  const bond = dog.own(DOG_BOND);
  bond.owner = owner.pid;
  const trail = new PitbullTrail(world, creatures.mind);
  const make = () => new PitbullRescue({ world, records, items, creatures, survival, death, beds, game: h.server, persistence: null,
    cooldown: () => 2, dogOf: pid => pid === owner.pid ? records.byPid.get(dog.pid) : undefined,
    walkTo: (entity, x, z) => trail.walkTo(entity, x, z), stop: entity => trail.stop(entity) });
  const rescue = make();
  death.onSurvivorCache = (rec, cache) => rescue.ownerDied(rec, cache);
  function bed() {
    const kind = h.reg.isBed.findIndex((yes, k) => !!yes && !(h.reg.defs[k] as { once?: boolean }).once);
    const ref = world.structs.add(kind, g.x + 13, g.y + .15, g.z + 5, 0, owner.team, 1000);
    const rec = fixtures.ensure(ref);
    bond.home = rec.pid;
    return rec;
  }
  function run(seconds: number, service = rescue) {
    for (let k = 0; k < seconds * TICK_RATE; k++) { h.server.tick(); service.step(); }
  }
  function reload(rec: EntityRecord) {
    const indices = Uint16Array.from(h.reg.defs, (_, i) => i);
    const codec = new RecordCodec(indices, { runtime: indices, lost: new Map(), split: new Map() }, false);
    const fresh = codec.decode({ ...rec, data: codec.encode(rec) })!;
    records.put(fresh);
    return fresh;
  }
  return { h, records, g, e, dog, owner, bed, run, rescue, make, reload };
}

test("an unwatched dog carries the real cache home and keeps the rest at the death", () => {
  const { h, records, dog, owner, bed, run, e, rescue } = yard(), { items, death } = h.host;
  const home = bed(), stone = h.reg.index.get("core:stone")!;
  const helmet = h.reg.defs.findIndex((_, k) => items.table.wearSlot[k] === 0 && h.reg.ids[k]!.includes("cloth"));
  const tool = h.reg.index.get("core:hatchet_metal")!;
  const inv = items.inv(owner);
  items.mint(owner, helmet, 1); items.move(owner, 0, owner, inv.bag + HOTBAR_SLOTS, 0);
  items.mint(owner, tool, 1); items.move(owner, 0, owner, inv.bag, 0);
  items.mint(owner, stone, 200);
  const rival = death.spill(owner.x, owner.y, owner.z, "Another survivor's cache");
  items.mint(rival, stone, 17);
  expect(h.world.ents.flags[e]! & F_AWAKE).toBe(0);
  death.die(owner, 5);
  const cache = [...records.byPid.values()].find(r => r.name === "Ada's cache")!;
  run(.4);
  expect(items.inv(dog).total(helmet)).toBe(1);
  expect(items.inv(dog).total(tool)).toBe(1);
  expect(items.inv(dog).total(stone)).toBeGreaterThan(0);
  expect(items.inv(dog).total(stone)).toBeLessThan(200);
  expect(items.inv(cache).total(stone) + items.inv(dog).total(stone)).toBe(200);
  expect(items.inv(rival).total(stone)).toBe(17);
  expect(h.world.ents.x[e]!).toBeLessThan(home.x - 4);
  run(6);
  expect(rescue.status(dog)).toContain("at home");
  expect(Math.hypot(h.world.ents.x[e]! - home.x, h.world.ents.z[e]! - home.z)).toBeLessThan(3);
  expect(h.world.ents.flags[e]! & F_AWAKE).toBe(0);
  expect(items.audit()).toEqual([]);
});

test("stay and puppyhood prevent kit retrieval and a missing bed leaves it guarded", () => {
  const { h, dog, owner, run, rescue } = yard(), { items, death } = h.host;
  const stone = h.reg.index.get("core:stone")!;
  const cache = death.spill(owner.x, owner.y, owner.z, "Ada's cache"); items.mint(cache, stone, 12);
  dog.follow = 0; rescue.ownerDied(owner, cache.pid);
  expect(rescue.busy(dog)).toBe(false);
  dog.follow = owner.pid; dog.grown = h.world.tick + 90; rescue.ownerDied(owner, cache.pid);
  expect(rescue.busy(dog)).toBe(false);
  dog.grown = 0; rescue.ownerDied(owner, cache.pid); run(.4);
  expect(rescue.status(dog)).toContain("Guarding the death cache");
  expect(items.inv(cache).total(stone)).toBe(12);
  expect(items.inv(dog).total(stone)).toBe(0);
});

test("a defeated dog drops its load once and returns under its saved identity", () => {
  const { h, dog, owner, records, run, rescue, make, reload } = yard(), { items } = h.host;
  const wood = h.reg.index.get("core:wood")!;
  items.mint(dog, wood, 7);
  expect(rescue.defeat(dog)).toBe(true);
  expect(rescue.defeat(dog)).toBe(true);
  expect(records.entOf.has(dog.pid)).toBe(false);
  const bag = [...records.byPid.values()].filter(r => r.kind === h.reg.index.get("core:bag") && r.inv?.total(wood) === 7);
  expect(bag).toHaveLength(1);
  const fresh = reload(dog), restored = make();
  restored.resume();
  expect(recoveringPitbull(fresh)).toBe(true);
  expect(restored.cancel(fresh)).toBe(false);
  run(1, restored);
  expect(records.entOf.has(fresh.pid)).toBe(false);
  run(2, restored);
  expect(recoveringPitbull(fresh)).toBe(false);
  expect(records.entOf.has(fresh.pid)).toBe(true);
  expect(fresh.part(DOG_BOND)?.owner).toBe(owner.pid);
  expect(items.inv(fresh).total(wood)).toBe(0);
  expect(items.inv(bag[0]!).total(wood)).toBe(7);
  expect(items.audit()).toEqual([]);
});

test("a puppy seeks a live tribemate and waits for their answer to lead them back", () => {
  const { h, dog, owner, records, g, run, rescue } = yard();
  const ally = h.join("Sam"), outsider = h.join("Moe"); h.run(500);
  const sam = records.byPid.get(h.client(ally)!.pid)!, moe = records.byPid.get(h.client(outsider)!.pid)!;
  const put = (c: NonNullable<ReturnType<Harness["client"]>>, x: number) => {
    c.body.x = x; c.body.y = g.y; c.body.z = owner.z;
    h.world.ents.setPosition(c.ent, x, g.y, owner.z);
  };
  sam.team = owner.team;
  h.world.ents.setTeam(h.ent(ally), sam.team);
  put(h.client(ally)!, owner.x + 9); put(h.client(outsider)!, owner.x + 2);
  dog.grown = h.world.tick + 900; owner.out = true; rescue.ownerDown(owner);
  run(4);
  expect(rescue.status(dog)).toContain("Barking");
  expect(rescue.answer(dog, moe)).toBe(false);
  expect(rescue.answer(dog, sam)).toBe(true);
  put(h.client(ally)!, owner.x + 4); run(4);
  expect(rescue.status(dog)).toContain("Guarding its owner");
});

test("a lost bed leaves the saved load with the dog without collecting twice", () => {
  const { h, records, dog, owner, bed, run, rescue, make, reload } = yard();
  const { items, death } = h.host, home = bed(), wood = h.reg.index.get("core:wood")!;
  items.mint(owner, wood, 13);
  death.die(owner, 5);
  const cache = [...records.byPid.values()].find(r => r.deathKit?.owner === owner.pid)!;
  expect(items.inv(cache).total(wood)).toBe(13);
  run(.4);
  expect(rescue.status(dog)).toContain("Carrying");
  const fresh = reload(dog), restored = make();
  restored.resume();
  h.world.structs.remove(home.at, 1, h.world.tick);
  run(.4, restored);
  expect(restored.status(fresh)).toContain("bed is gone");
  expect(items.inv(fresh).total(wood)).toBe(13);
  expect(records.byPid.has(cache.pid)).toBe(false);
  expect(owner.markers.some(m => m.kit)).toBe(false);
  expect(restored.cancel(fresh)).toBe(true);
  run(.4, restored);
  expect(items.audit()).toEqual([]);
});

test("a solo dog guards its fallen owner and can still recover a later death cache", () => {
  const { h, dog, owner, run, rescue, bed } = yard(), { items, death } = h.host;
  bed();
  owner.out = true;
  rescue.ownerDown(owner); run(.8);
  expect(rescue.status(dog)).toContain("Guarding its owner");
  const wood = h.reg.index.get("core:wood")!;
  items.mint(owner, wood, 3);
  death.die(owner, 5); run(.4);
  expect(rescue.status(dog)).toContain("Carrying");
  expect(items.inv(dog).total(wood)).toBe(3);
});

test("a server restart finishes the same kit run while its owner is offline", () => {
  const dir = mkdtempSync(join(tmpdir(), "snark-dog-kit-"));
  const opts = { dev: true, clips: NO_CLIPS, rigs: [], map: writeMap(flatMap()), dbPath: join(dir, "world.db") };
  let h = new Harness({}, 1, 30, opts);
  try {
    const ada = h.join("Ada"), sam = h.join("Sam"); h.run(350);
    const { world, items, records, fixtures, pitbull, survival } = h.host;
    const c = h.client(ada)!, owner = records.byPid.get(c.pid)!;
    const e = h.host.spawnCreature("core:pitbull", c.body.x + 1, c.body.z, 1, "admin");
    const dog = records.byPid.get(world.ents.pid[e]!)!;
    dog.team = owner.team;
    world.ents.setTeam(e, owner.team);
    h.host.creatures.claimed(e);
    pitbull.join(dog, owner);
    const kind = h.reg.isBed.findIndex((yes, k) => !!yes && !(h.reg.defs[k] as { once?: boolean }).once);
    const ref = world.structs.add(kind, c.body.x + 9, c.body.y + .15, c.body.z, 0, owner.team, 100);
    const home = fixtures.ensure(ref);
    dog.own(DOG_BOND).home = home.pid;
    const wood = h.reg.index.get("core:wood")!, flint = h.reg.index.get("core:flint")!;
    const neighbor = h.client(sam)!, other = records.byPid.get(neighbor.pid)!;
    neighbor.body.x = world.ents.x[e]!; neighbor.body.y = world.ents.y[e]!; neighbor.body.z = world.ents.z[e]!;
    world.ents.setPosition(neighbor.ent, neighbor.body.x, neighbor.body.y, neighbor.body.z);
    items.mint(other, flint, 4);
    survival.add(other, V_HEALTH, -100000);
    items.mint(owner, wood, 8);
    survival.add(owner, V_HEALTH, -100000);
    h.run(600);
    expect(pitbull.rescue.status(dog)).toContain("Carrying");
    expect(items.inv(dog).total(wood)).toBe(8);
    const caches = [...records.byPid.values()].filter(r => r.kind === h.reg.index.get("core:cache"));
    expect(items.inv(caches.find(r => r.name === "Sam's cache")!).total(flint)).toBe(4);
    expect(caches.some(r => r.deathKit?.owner === owner.pid)).toBe(false);
    expect(owner.markers.some(m => m.kit)).toBe(false);
    expect(other.markers.some(m => m.kit)).toBe(true);
    expect(items.inv(dog).total(flint)).toBe(0);
    h.host.shutdown();
    h = new Harness({}, 1, 30, opts);
    const again = h.host.records.byPid.get(dog.pid)!;
    expect(h.host.pitbull.dogOf(owner.pid)).toBe(again);
    expect(h.host.records.entOf.has(owner.pid)).toBe(false);
    for (let i = 0; i < 120; i++) h.server.tick();
    expect(h.host.pitbull.rescue.status(again)).toContain("at home");
    expect(h.host.items.inv(again).total(wood)).toBe(8);
    expect([...h.host.records.byPid.values()].some(r => r.deathKit?.owner === owner.pid)).toBe(false);
    expect(h.host.items.audit()).toEqual([]);
  } finally {
    h.host.shutdown();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a walled home leaves the kit and dog together on the reachable side", () => {
  const { h, dog, owner, bed, e, run, rescue } = yard(), { items, death } = h.host;
  const wood = h.reg.index.get("core:wood")!, wall = h.reg.index.get("core:wall_wood")!;
  const home = bed();
  for (const [dx, dz, yaw] of [[-1.5, 0, 16384], [1.5, 0, 16384], [0, -1.5, 0], [0, 1.5, 0]] as const) {
    h.world.structs.add(wall, home.x + dx, owner.y + 1.5, home.z + dz, yaw, owner.team, 1000);
  }
  items.mint(owner, wood, 7);
  death.die(owner, 5); run(3);
  expect(rescue.status(dog)).toContain("Carrying");
  h.world.tick += 90 * TICK_RATE;
  run(.4);
  expect(rescue.status(dog)).toContain("unreachable");
  expect(items.inv(dog).total(wood)).toBe(7);
  expect(Math.max(Math.abs(h.world.ents.x[e]! - home.x), Math.abs(h.world.ents.z[e]! - home.z))).toBeGreaterThan(1.5);
  expect(items.audit()).toEqual([]);
});

test("the death cooldown survives a server restart with one dog and one cargo bag", () => {
  const dir = mkdtempSync(join(tmpdir(), "snark-dog-cooldown-"));
  const opts = { dev: true, clips: NO_CLIPS, rigs: [], map: writeMap(flatMap()), dbPath: join(dir, "world.db") };
  let h = new Harness({}, 1, 30, opts);
  try {
    const ada = h.join("Ada"); h.run(350);
    const { records, pitbull, items, survival } = h.host, c = h.client(ada)!;
    const owner = records.byPid.get(c.pid)!;
    const e = h.host.spawnCreature("core:pitbull", c.body.x + 1.3, c.body.z, 1, "admin");
    const dog = records.byPid.get(h.world.ents.pid[e]!)!;
    dog.team = owner.team; h.world.ents.setTeam(e, dog.team); h.host.creatures.claimed(e);
    pitbull.join(dog, owner);
    expect(h.host.pageSetting("ArmadoggoDeathCooldown", "2").why).toBe("");
    const wood = h.reg.index.get("core:wood")!;
    items.mint(dog, wood, 5);
    survival.add(dog, V_HEALTH, -100000);
    expect(records.entOf.has(dog.pid)).toBe(false);
    h.host.shutdown();
    h = new Harness({}, 1, 30, opts);
    const again = h.host.pitbull.dogOf(owner.pid)!;
    expect(again.pid).toBe(dog.pid);
    expect(h.host.records.entOf.has(again.pid)).toBe(false);
    for (let i = 0; i < 24; i++) h.server.tick();
    expect(recoveringPitbull(again)).toBe(true);
    for (let i = 0; i < 66; i++) h.server.tick();
    expect(h.host.records.entOf.has(again.pid)).toBe(true);
    expect(h.host.items.inv(again).used()).toBe(0);
    const bags = [...h.host.records.byPid.values()].filter(r => r.kind === h.reg.index.get("core:bag"));
    expect(bags.map(b => h.host.items.inv(b).total(wood))).toEqual([5]);
    expect(h.host.items.audit()).toEqual([]);
  } finally {
    h.host.shutdown();
    rmSync(dir, { recursive: true, force: true });
  }
});
