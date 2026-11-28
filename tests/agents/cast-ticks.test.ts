// Cast's work spread over server ticks: route searches run in slices, a failed search is not repeated every turn, a
// saved city loads without reading regions, a tick reads one region at most, and the think runs one job per tick.

import { expect, test } from "bun:test";
import { CAST_CATALOGUE } from "../../content/cast/index.ts";
import { castState } from "../../server/admin/cast.ts";
import { Governor } from "../../server/cast/density.ts";
import { route, routeSearch, seaRoute, seaSearch } from "../../server/cast/drive.ts";
import { Cast } from "../../server/cast/engine.ts";
import { Spots } from "../../server/cast/spots.ts";
import { CastStage, type CastBodies } from "../../server/cast/stage.ts";
import type { Capability } from "../../shared/cast/catalogue.ts";
import { DEFAULT_SETTINGS, type CastSettings } from "../../shared/cast/state.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { FakeBodies } from "../fixtures/castbodies.ts";
import { CastCity, SEA } from "../fixtures/castworld.ts";
import { COAST, coastMap } from "../fixtures/coast.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";

const ON_FOOT: Capability[] = ["walk", "emote", "speech", "queue"];

/** Cast's engine on the test city, with no model and no hostile scenes. */
function engine(seed = 3, settings: Partial<CastSettings> = {}) {
  const city = new CastCity();
  const c = new Cast(city, CAST_CATALOGUE, seed, ON_FOOT, { ...DEFAULT_SETTINGS, model: "", hostility: 0, ...settings });
  return { city, c };
}

test("a road route search run in slices of 50 new cells finds the same route as one run in one go", () => {
  const city = new CastCity();
  const whole = route(city, 70, 70, 900, 644)!;
  expect(whole).not.toBeNull();
  const s = routeSearch(city, 70, 70, 900, 644)!;
  let slices = 0;
  while (!s.run(50)) slices++;
  expect(slices).toBeGreaterThan(2);
  expect(s.route()).toEqual(whole);
  // The same search gives the same route every time.
  expect(route(city, 70, 70, 900, 644)).toEqual(whole);
});

test("a route search to a place no car can reach ends with no route within its cell limit", () => {
  const city = new CastCity();
  const s = routeSearch(city, 1700, 900, SEA + 40, 900)!;
  expect(s.route()).toBeNull();
  // One slice stops soon after it has looked at 200 new cells: at most one more cell's eight neighbours.
  expect(s.run(200)).toBe(false);
  expect(s.looks).toBeGreaterThanOrEqual(200);
  expect(s.looks).toBeLessThan(208);
  while (!s.run(1000));
  expect(s.cells).toBeLessThanOrEqual(40_000);
  expect(s.route()).toBeNull();
  expect(route(city, 1700, 900, SEA + 40, 900)).toBeNull();
});

test("a boat route search run in slices finds the same route as one run in one go", () => {
  const h = new Harness({ entityRadius: 1 }, 5, 30, { cast: { model: "", activity: 0 }, wakeRadius: 1, map: writeMap(coastMap()) });
  const w = h.host.cast.cast.world;
  const whole = seaRoute(w, 300, 120, COAST.quay.x, COAST.quay.z)!;
  expect(whole).not.toBeNull();
  const s = seaSearch(w, 300, 120, COAST.quay.x, COAST.quay.z)!;
  let slices = 0;
  while (!s.run(40)) slices++;
  expect(slices).toBeGreaterThan(1);
  expect(s.route()).toEqual(whole);
  h.host.shutdown();
});

test("a car with no route to its target searches again only every ten seconds", () => {
  const h = new Harness({ entityRadius: 1 }, 5, 30, { cast: { model: "", activity: 0, hostility: 0 }, wakeRadius: 1, map: writeMap(coastMap()) });
  h.join("Ana");
  h.run(1500);
  const ch = h.host.cast, cast = ch.cast, base = cast.scenes.get("cast:beach_crowd")!, role = base.roles[0]!;
  cast.scenes.set("test:drive", {
    ...base, id: "test:drive", name: "test:drive", roles: [{ ...role, count: [1, 1] }], choices: undefined, each: undefined, hours: undefined, weight: 0, cooldown: 0, most: 3600,
    script: { [role.role]: [{ do: "drive", to: "place", stay: true }, { do: "leave", pace: "drive" }] }, needs: [...base.needs, "drive"], vehicles: ["core:compact"],
  });
  // The story's place is out at sea, so no road route reaches it.
  expect(cast.play("test:drive", { x: 330, z: 420 })).not.toBeNull();
  const counts = ch.stage.counts;
  for (let s = 0; s < 120 && counts.noRoute === 0; s++) h.run(1000);
  expect(counts.cars).toBe(1);
  expect(counts.noRoute).toBe(1);
  const searches = counts.routes;
  h.run(25_000);
  // Without the wait it would search every third tick: about 250 times in 25 s.
  expect(counts.routes - searches).toBeGreaterThanOrEqual(1);
  expect(counts.routes - searches).toBeLessThanOrEqual(3);
  h.host.shutdown();
});

test("loading a saved city keeps every story's spot and reads no region", () => {
  const a = engine(3, { size: 60 });
  a.city.people = [{ name: "Ana", x: 900, z: 900 }];
  a.city.run(60, () => a.c.step());
  const planned = [...a.c.stories.values()].filter((s) => s.phase === "planned");
  expect(planned.length).toBeGreaterThan(20);
  const b = engine(3, { size: 60 });
  b.c.load(a.c.save());
  expect(b.c.spots.reads).toBe(0);
  for (const s of planned) expect(b.c.spots.all[b.c.stories.get(s.id)!.spot]).toMatchObject({ x: s.x, z: s.z });
  // When a region is read later, its own spots come first and in the same order as in a city with no save.
  const fresh = engine(3).c.spots, region = planned[0]!.region;
  const own = fresh.in(region).map((i) => fresh.all[i]!);
  const got = b.c.spots.in(region).map((i) => b.c.spots.all[i]!);
  expect(b.c.spots.reads).toBe(1);
  expect(got.slice(0, own.length)).toEqual(own);
  expect(got.length).toBe(own.length + planned.filter((s) => s.region === region).length);
});

test("a region read early has the same spots in the same order as one read later", () => {
  const city = new CastCity();
  const a = new Spots(city), b = new Spots(city);
  const r1 = a.regionAt(900, 900), r2 = a.regionAt(1930, 600);
  a.in(r1);
  a.in(r2);
  b.in(r2);
  b.in(r1);
  for (const r of [r1, r2]) expect(b.in(r).map((i) => b.all[i]!)).toEqual(a.in(r).map((i) => a.all[i]!));
  expect(a.ready(r1) && !a.ready(a.regionAt(100, 1900))).toBe(true);
});

test("no server tick reads more than one region, and the player's view is still filled", () => {
  const { city, c } = engine();
  city.people = [{ name: "Ana", x: 900, z: 900 }];
  let most = 0;
  city.run(30, () => {
    const was = c.spots.reads;
    c.step();
    most = Math.max(most, c.spots.reads - was);
  });
  expect(most).toBe(1);
  // The nine regions about her, and those the think planned in.
  expect(c.spots.reads).toBeGreaterThan(9);
  expect(c.counts.woken).toBeGreaterThan(0);
});

test("when regions are read between ticks, no tick reads one", () => {
  const { city, c } = engine();
  c.readsBetweenTicks = true;
  city.people = [{ name: "Ana", x: 900, z: 900 }];
  let inTick = 0;
  city.run(30, () => {
    const was = c.spots.reads;
    c.step();
    inTick += c.spots.reads - was;
    // What the server does in idle time: read every region wanted soon.
    while (c.readOne());
  });
  expect(inTick).toBe(0);
  expect(c.spots.reads).toBeGreaterThan(9);
  expect(c.counts.woken).toBeGreaterThan(0);
});

test("each player's view is filled on a tick of its own", () => {
  const { city, c } = engine();
  // Further apart than a story counts for two of them.
  city.people = [{ name: "Ana", x: 300, z: 300 }, { name: "Ben", x: 1700, z: 400 }, { name: "Cy", x: 900, z: 1750 }];
  const filled = new Set<string>();
  let together = 0;
  city.run(20, () => {
    c.step();
    const now = new Set([...c.stories.values()].filter((s) => s.began === city.t).flatMap((s) => s.for));
    together = Math.max(together, now.size);
    for (const name of now) filled.add(name);
  });
  expect(together).toBe(1);
  expect([...filled].sort()).toEqual(["Ana", "Ben", "Cy"]);
});

test("a think queues one job per story to plan and per player, and never the same job twice", () => {
  const { city, c } = engine();
  city.people = [{ name: "Ana", x: 900, z: 900 }];
  city.t = 1;
  c.think(city.t, 5);
  // Twelve stories to plan and Ana's view to fill.
  expect(c.backlog.jobs).toBe(13);
  c.think(city.t, 5);
  expect(c.backlog.jobs).toBe(13);
  let planned = 0;
  city.run(3, () => {
    const was = c.counts.planned - c.counts.filled;
    c.step();
    planned = Math.max(planned, c.counts.planned - c.counts.filled - was);
  });
  // One story planned in a tick at most; the jobs are all done well inside the five seconds to the next think.
  expect(planned).toBe(1);
  expect(c.backlog.jobs).toBe(0);
});

test("the governor keeps the worst tick it is shown, and its factor follows the median as before", () => {
  const g = new Governor();
  g.step(0.2, 0, 10, 1.5, 0.05, 40);
  expect(g.worst).toBe(40);
  expect(g.factor).toBe(1);
  g.step(2, 0, 10, 1.5, 0.05, 3);
  expect(g.worst).toBe(3);
  expect(g.factor).toBeCloseTo(0.9);
});

test("the host reads regions in idle time only when given time to spare, and the admin state shows Cast's cost", () => {
  const h = new Harness({}, 3, 30, { cast: { model: "", hostility: 0 }, map: writeMap(flatMap(16)) });
  const ch = h.host.cast;
  // Before any tick no region is read. A think queues stories to plan, each in a region that must be read first.
  ch.cast.think(h.world.tick, 5);
  expect(ch.cast.spots.reads).toBe(0);
  expect(ch.cast.backlog.jobs).toBeGreaterThan(0);
  h.host.idle();
  expect(ch.cost.idleReads).toBe(0);
  h.host.idle(30);
  expect(ch.cost.idleReads).toBeGreaterThan(0);
  expect(ch.cast.spots.reads).toBe(ch.cost.idleReads);
  h.join("Ana");
  h.run(11_000);
  const state = JSON.parse(castState(h.host, 0)) as { cost: Record<string, number>; density: { governor: { worst: number } } };
  expect(state.cost.regions).toBe(ch.cast.spots.reads);
  expect(state.cost.idleReads).toBe(ch.cost.idleReads);
  expect(state.cost.think).toBeGreaterThan(0);
  expect(state.cost.thinkTick).toBeGreaterThan(0);
  expect(state.cost.thinkTick).toBeLessThanOrEqual(state.cost.think);
  expect(state.cost.worst).toBeGreaterThan(0);
  expect(state.density.governor.worst).toBe(state.cost.worst);
  expect(state.cost.jobs + state.cost.wanted).toBeGreaterThanOrEqual(0);
  h.host.shutdown();
});

test("a car whose driver cannot be placed at its door is tried again once a second, not on every tick", () => {
  const city = new CastCity();
  const cast = new Cast(city, CAST_CATALOGUE, 3, [...ON_FOOT, "drive"], { ...DEFAULT_SETTINGS, model: "", hostility: 0, activity: 0 });
  const fake = new FakeBodies(city), bodies = fake as unknown as CastBodies;
  // Every car can be placed, out of Ana's sight, but nothing fits at its door.
  const door = { x: 1500, z: 1500 };
  let cars = 0, removed = 0;
  bodies.spawnCar = () => 1000 + cars++;
  bodies.removeCar = () => void removed++;
  bodies.door = () => door;
  const spawn = bodies.spawn.bind(bodies);
  bodies.spawn = (c, a, x, z, yaw) => (x === door.x && z === door.z ? -1 : spawn(c, a, x, z, yaw));
  const stage = new CastStage(cast, bodies, 5);
  cast.stage = stage;
  const players = [{ name: "Ana", x: 900, z: 900 }];
  city.people = players;
  expect(cast.play("cast:drive_to_meet", { x: 960, z: 900 })).not.toBeNull();
  city.run(10, () => {
    cast.step();
    stage.step(players);
    fake.move();
  });
  // Ten seconds: about ten tries, where every tick would be three hundred.
  expect(cars).toBeGreaterThanOrEqual(8);
  expect(cars).toBeLessThanOrEqual(11);
  expect(removed).toBe(cars);
});
