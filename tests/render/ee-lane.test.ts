import { test, expect } from "bun:test";
import { EeLane } from "../../client/core/render/ee-lane.ts";
import type { Camera } from "../../client/core/render/camera.ts";
test("The lane never spends beyond its card budget or draws a guessed path", () => {
  const lane = new EeLane(), cam = { x: 1, y: 3, z: 1 } as Camera;
  const end = { x: 140, y: 0, z: 0 };
  lane.guide = { view: "all", route: { mode: "flying", path: [end], uncertain: false, destination: end },
    project: "", progress: "", next: "", reason: "", seconds: 0, projects: [], history: [] };
  lane.feet = { x: 0, y: 0, z: 0 };
  lane.build(cam);
  expect(lane.count).toBe(64);
  lane.small = true;
  lane.build(cam);
  expect(lane.count).toBe(24);
  lane.guide.route!.path = [];
  lane.guide.route!.uncertain = true;
  lane.build(cam);
  expect(lane.count).toBe(3);
  lane.guide.view = "map";
  lane.build(cam);
  expect(lane.count).toBe(0);
});
