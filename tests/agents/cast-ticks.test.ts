// Cast's work spread over server ticks: route searches run in slices and a failed search is not repeated every turn.

import { expect, test } from "bun:test";
import { route, routeSearch, seaRoute, seaSearch } from "../../server/cast/drive.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { CastCity, SEA } from "../fixtures/castworld.ts";
import { COAST, coastMap } from "../fixtures/coast.ts";
import { Harness } from "../fixtures/net.ts";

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
