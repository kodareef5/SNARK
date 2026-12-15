import { expect, test } from "bun:test";
import { dropBone, type DropMotion } from "../../client/core/render/drop-motion.ts";
import { starbloom } from "../../client/core/render/drop-starbloom.ts";
import { starbloomMeshes } from "../../tools/pack/drop-starbloom.ts";

const meshes = new Map(starbloomMeshes().map(m => [m.id, m.lods[0]!.positions]));

function pose(time: number, changes: Partial<DropMotion> = {}, angle = 0) {
  const parts = new Map<string, Float32Array[]>();
  const motion = { time, leave: -1, landAge: time, open: 0, legs: 1, thrust: 0, seed: 34, far: 4, ...changes };
  const beam = starbloom(motion, {
    halo(_x, _y, _z, radius, power) { expect(radius * power).toBeGreaterThanOrEqual(0); },
    jet() { throw new Error("Starbloom lifts on magnetic filaments"); },
    part(name, ...args) {
      const bone = new Float32Array(12);
      dropBone(bone, angle, ...args);
      const group = parts.get(name) ?? [];
      group.push(bone);
      parts.set(name, group);
    },
  });
  const bone = (name: string, i = 0) => parts.get("starbloom_" + name)?.[i];
  function bounds(name: string) {
    const key = "starbloom_" + name;
    const xyz = meshes.get("core:supply_capsule/" + key)!;
    let low = Infinity, high = -Infinity, radius = 0, clearance = Infinity;
    for (const b of parts.get(key)!) {
      for (let i = 0; i < xyz.length; i += 3) {
        const x = xyz[i]!, y = xyz[i + 1]!, z = xyz[i + 2]!;
        const height = x * b[4]! + y * b[5]! + z * b[6]! + b[7]!;
        low = Math.min(low, height);
        high = Math.max(high, height);
        const right = x * b[0]! + y * b[1]! + z * b[2]! + b[3]!;
        const forward = x * b[8]! + y * b[9]! + z * b[10]! + b[11]!;
        radius = Math.max(radius, Math.hypot(right, forward));
        if (height > .59 && forward > 0) clearance = Math.min(clearance, Math.abs(right));
      }
    }
    return { low, high, radius, clearance };
  }
  return { beam, bone, bounds };
}

test("The folded seed touches down on its point and spreads over the ground", () => {
  const hit = pose(0), halfway = pose(.6), ready = pose(2);
  for (const drop of [hit, halfway, ready]) expect(drop.bounds("foot").low).toBeCloseTo(0, 4);
  expect(hit.bounds("foot").radius).toBeLessThan(.8);
  expect(ready.bounds("foot").radius).toBeGreaterThan(1.5);
  expect(hit.bounds("petal").radius).toBeLessThan(1);
  expect(ready.bounds("petal").radius).toBeGreaterThan(1.4);
  expect(ready.bounds("ramp").low).toBeCloseTo(0, 1);
  expect(ready.bounds("ramp").high).toBeLessThan(ready.bounds("hub").high);
  expect(ready.bounds("cap").high).toBeLessThan(ready.bounds("ramp").high);
});

test("The hovering crystal carries the beacon and rises when the lid opens", () => {
  const idle = pose(4), spent = pose(4, { open: 1 });
  expect(idle.bone("shards")).not.toEqual(pose(4.45).bone("shards"));
  expect(idle.bone("prism")).not.toEqual(pose(4.45).bone("prism"));
  expect(spent.bounds("lid").low).toBeGreaterThan(idle.bounds("lid").low + .1);
  expect(spent.bounds("prism").low).toBeGreaterThan(spent.bounds("lid").high);
  expect(spent.beam).toBeGreaterThan(idle.beam + .1);
  expect(spent.beam).toBeCloseTo(spent.bounds("prism").high, 1);
  expect(pose(4, { far: 120 }).beam).toBe(idle.beam);
  expect(pose(4, { far: 120 }).bone("shards")).toBeUndefined();
});

test("A quick exit closes the seed from its partial bloom before liftoff", () => {
  const early = pose(.95), closing = pose(1.53, { leave: .58, landAge: .95 });
  expect(closing.bounds("petal").radius).toBeLessThan(early.bounds("petal").radius);
  expect(closing.bounds("ramp").radius).toBeLessThan(early.bounds("ramp").radius);
  const launch = pose(2.45, { leave: 1.5, landAge: .95, thrust: 1 });
  expect(launch.bounds("ramp").high).toBeCloseTo(pose(0).bounds("ramp").high);
  expect(launch.bone("shards")).toBeUndefined();
  expect(launch.bounds("lift").low).toBeLessThan(-2);
  expect(launch.bounds("lift").high).toBeCloseTo(0, 1);
});

test("The petal slides clear of the lock on a diagonal approach", () => {
  const { clearance } = pose(4, {}, -.4).bounds("petal");
  expect(clearance).toBeGreaterThan(.35);
  expect(clearance).toBeLessThan(1);
});
