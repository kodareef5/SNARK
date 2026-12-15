import { expect, test } from "bun:test";
import { keystone } from "../../client/core/render/drop-keystone.ts";
import { dropBone, type DropMotion } from "../../client/core/render/drop-motion.ts";
import { keystoneMeshes } from "../../tools/pack/drop-keystone.ts";

function pose(time: number, changes: Partial<DropMotion> = {}) {
  const pieces = new Map<string, Float32Array[]>(),
    jets: number[] = [];
  const motion = { time, leave: -1, landAge: time, open: 0, legs: 1, thrust: 0, seed: 17, far: 4, ...changes };
  const beacon = keystone(motion, {
    part(key, ...args) {
      const row = new Float32Array(12);
      dropBone(row, 0, ...args);
      const group = pieces.get(key) ?? [];
      group.push(row);
      pieces.set(key, group);
    },
    halo(_x, _y, _z, radius, power) { expect(radius * power).toBeGreaterThanOrEqual(0); },
    jet(x) {
      jets.push(x);
    },
  });
  const part = (key: string, index = 0) => pieces.get("keystone_" + key)![index]!;
  return { beacon, part, pieces, jets };
}

test("Keystone's boots extend under the outer engines and catch the recoil", () => {
  const flight = pose(-6, { legs: 0 }),
    impact = pose(0.11),
    rest = pose(4);
  expect(impact.part("boot")[3]).toBeGreaterThan(flight.part("boot")[3]!);
  expect(impact.jets).toEqual([0, impact.part("boot")[3]!, impact.part("boot", 1)[3]!]);
  expect(impact.part("boot")).toEqual(rest.part("boot"));
  expect(impact.beacon).toBeLessThan(rest.beacon);
  expect(impact.beacon - rest.beacon).toBeCloseTo(impact.part("frame")[7]! - rest.part("frame")[7]!, 6);
});

test("The belt rolls up in two halves and leaves the case floating", () => {
  const closed = pose(-2),
    opening = pose(0.9),
    rest = pose(4);
  expect(closed.part("belt")[5]).toBeCloseTo(0);
  expect(opening.part("belt")[5]).toBeGreaterThan(0);
  expect(opening.part("belt")[9]).toBe(-opening.part("belt", 1)[9]!);
  expect(rest.pieces.has("keystone_belt")).toBe(false);
  expect(rest.part("case")[7]).toBeLessThan(opening.part("case")[7]!);
  expect(rest.part("field")[5]! + rest.part("field")[7]!).toBeCloseTo(rest.part("case")[7]! - 0.26);
  expect(rest.part("case")[7]).not.toBeCloseTo(pose(4.8).part("case")[7]!);
});

test("Looting pivots the lid on its rear hinge before the shutter returns", () => {
  const rest = pose(4),
    looted = pose(4, { open: 1 });
  expect(looted.part("lid")[6]).toBeGreaterThan(0.8);
  for (const k of [3, 7, 11]) expect(looted.part("lid")[k]).toBe(rest.part("lid")[k]!);
  const early = pose(0.79, { landAge: 0.27, leave: 0.52 });
  expect(early.part("belt")[5]).toBeLessThan(pose(0.27).part("belt")[5]!);
  const launch = pose(5.5, { landAge: 4, leave: 1.5 });
  expect(launch.part("belt")[5]).toBeCloseTo(0);
  expect(launch.part("lid")[6]).toBe(0);
  expect(launch.pieces.has("keystone_field")).toBe(false);
});

test("The emitter meets the beam and the treads sit on the ground", () => {
  const meshes = keystoneMeshes();
  const testPose = pose(4);
  const heights = (name: string) => {
    const lod = meshes.find((mesh) => mesh.id === "core:supply_capsule/keystone_" + name)!.lods[0]!;
    const base = testPose.part(name)[7]!;
    return lod.positions.filter((_, i) => i % 3 === 1).map((y) => base + y);
  };
  expect(Math.min(...heights("boot"))).toBeCloseTo(0, 5);
  expect(Math.max(...heights("frame"))).toBeCloseTo(testPose.beacon, 5);
  expect(Math.max(...heights("case"))).toBeLessThan(Math.min(...heights("lid")) + 0.05);
});
