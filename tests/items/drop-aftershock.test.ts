import { expect, test } from "bun:test";
import { aftershock } from "../../client/core/render/drop-aftershock.ts";
import { dropBone, type DropMotion } from "../../client/core/render/drop-motion.ts";
import { aftershockMeshes } from "../../tools/pack/drop-aftershock.ts";

const parts = new Map(aftershockMeshes().map(mesh => [mesh.id, mesh.lods[0]!.positions]));

function shot(landAge: number, changes: Partial<DropMotion> = {}) {
  const pose = { time: landAge + Math.max(0, changes.leave ?? 0), landAge, leave: -1, legs: 1,
    thrust: 0, open: 0, far: 4, seed: 11, ...changes };
  const boots: number[][] = [], jets: number[][] = [];
  const bounds = new Map<string, { bottom: number; top: number; front: number; yaw: number }>();
  const bone = new Float32Array(12);
  let radius = 0, lowest = Infinity;
  const beacon = aftershock(pose, {
    part(name, x, y, z, yaw = 0, ...rest) {
      if (name === "aftershock_boot") boots.push([x, z]);
      dropBone(bone, 0, x, y, z, yaw, ...rest);
      const points = parts.get("core:supply_capsule/" + name)!;
      let bottom = Infinity, top = -Infinity, front = 0;
      for (let i = 0; i < points.length; i += 3) {
        const u = points[i]!, v = points[i + 1]!, w = points[i + 2]!;
        const px = x + bone[0]! * u + bone[1]! * v + bone[2]! * w;
        const py = y + bone[4]! * u + bone[5]! * v + bone[6]! * w;
        const pz = z + bone[8]! * u + bone[9]! * v + bone[10]! * w;
        radius = Math.max(radius, Math.hypot(px, pz));
        top = Math.max(top, py);
        bottom = Math.min(bottom, py);
        front = Math.max(front, Math.abs(pz));
      }
      lowest = Math.min(lowest, bottom);
      bounds.set(name, { bottom, top, front, yaw });
    },
    halo(_x, _y, _z, radius, power) { expect(radius * power).toBeGreaterThanOrEqual(0); },
    jet(x, _y, z) { jets.push([x, z]); },
  });
  expect(lowest).toBeGreaterThanOrEqual(-0.0001);
  return { beacon, radius, boots, jets, part: (name: string) => bounds.get("aftershock_" + name)! };
}

test("Aftershock lands on four dampers with a jet below each foot", () => {
  const flight = shot(-6, { legs: 0, thrust: 1 });
  const contact = shot(0), compressed = shot(0.076);
  expect(flight.radius).toBeLessThan(contact.radius);
  expect(flight.part("boot").bottom).toBeLessThan(flight.part("base").bottom);
  expect(contact.radius).toBeLessThan(1.65);
  expect(contact.boots).toHaveLength(4);
  expect(contact.jets).toEqual(contact.boots);
  expect(flight.jets).toEqual(flight.boots);
  expect(compressed.part("base").top).toBeLessThan(contact.part("base").top);
  expect(compressed.part("boot").bottom).toEqual(contact.part("boot").bottom);
});

test("Aftershock raises its crown before the cargo and lifts the lids on use", () => {
  const lifting = shot(0.5), ready = shot(3), looted = shot(4, { open: 1 });
  expect(lifting.part("crown").bottom).toBeGreaterThan(lifting.part("rack").top);
  expect(lifting.part("drawer").front).toBeLessThan(lifting.part("gate").front);
  expect(ready.part("drawer").front).toBeGreaterThan(ready.part("gate").front);
  expect(ready.part("drawer").bottom).toBeGreaterThan(ready.part("gate").top);
  expect(looted.part("lid").top).toBeGreaterThan(ready.part("lid").top);
  expect(looted.part("lid").top).toBeLessThan(looted.part("crown").bottom);
  expect(looted.part("crown").yaw).not.toBe(ready.part("crown").yaw);
  expect(looted.beacon).toBeCloseTo(looted.part("crown").top);
});

test("Aftershock retracts its drawers before the gate and seals before takeoff", () => {
  const retracted = shot(4, { leave: 0.68 }), sealed = shot(4, { leave: 1.5 });
  expect(retracted.part("drawer").front).toBeLessThan(retracted.part("gate").front);
  expect(retracted.part("crown").bottom).toBeGreaterThan(retracted.part("lid").top);
  expect(sealed.part("gate").top).toBeGreaterThan(sealed.part("lid").top);
  expect(sealed.part("crown").bottom).toBeLessThan(retracted.part("crown").bottom);
  expect(shot(0.3, { leave: 0.4 }).beacon).toBeLessThan(shot(0.7).beacon);
});
