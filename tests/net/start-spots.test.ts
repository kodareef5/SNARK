import { expect, test } from "bun:test";
import { defaultEntrySpawn } from "../../client/core/player-flow.ts";
import { firstStart, startSpots } from "../../server/start-spots.ts";
import { defaultLook } from "../../shared/anim/look.ts";
import { startLabel } from "../../shared/start-spots.ts";
import { parseMap, writeMap } from "../../shared/world/mapfile.ts";
import { wood } from "../fixtures/gather.ts";
import { Harness, testKey } from "../fixtures/net.ts";

test("a fresh default starts by native trees while an explicit choice stays on its original marker", () => {
  const spawns = [
    { name: "Harbor", x: 15, z: 15, yaw: 0 },
    { name: "Hill", x: 205, z: 205, yaw: 0 },
    { name: "Wood", x: 140, z: 140, yaw: 0 },
  ];
  const map = writeMap({ ...parseMap(wood([{ kind: "core:palm", x: 166, z: 155 }])), spawns });
  const h = new Harness({}, 1, 60, { map, startingCreatures: 0 });
  const { points, preferred } = startSpots(h.world);
  expect(points.map(p => p.woodNearby)).toEqual([false, true, true]);
  expect(startLabel(points[0]!)).toContain("Trees farther away");
  expect(preferred).toBe(2);
  // The page is told this place to ask ground for before it is welcomed (map.json), and the body lands there.
  expect(firstStart(h.world)).toBe(h.world.spawns[2]!);
  expect(defaultEntrySpawn(points, null)).toBe(2);
  expect(defaultEntrySpawn(points, "Harbor")).toBe(0);
  const plain = h.join("ada");
  h.run(500);
  expect(h.client(plain)!.body.x).toBeCloseTo(spawns[2]!.x);
  const chosen = h.join("bob", {}, { intent: "create", look: null, createRequest: testKey("request") });
  h.run(500);
  chosen.create(defaultLook(), 0);
  h.run(500);
  expect(h.client(chosen)!.body.x).toBeCloseTo(spawns[0]!.x);
  h.host.shutdown();
});
