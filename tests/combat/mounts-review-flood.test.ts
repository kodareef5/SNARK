// Review: a pen of wild creatures that no turret can see, set beside a turret wall, and a raider who walks in elsewhere.
import { expect, test } from "bun:test";
import { creature, put, room, survivor, until } from "../kit/kit.ts";
import { plant, turretCamp } from "../fixtures/turrets.ts";

function raid(penned: number) {
  const place = room();
  const { h, ada, me, at } = turretCamp({ tribe: "Reds", place });
  put(h, ada, { x: at.x - 30, z: at.z - 30 });
  const api = h.host.mounts.api();
  // The tribe's turrets round the pen, set low: 20 m.
  for (let i = 0; i < 60; i++) {
    const a = (i / 30) * Math.PI * 2, r = i < 30 ? 8 : 11;
    const t = plant(h, "core:turret_auto", at.x + Math.cos(a) * r, at.z + Math.sin(a) * r, me.team);
    h.run(34);
    api.set(t.id, { range: 0 });
  }
  // One more, 40 m off, guards the way the raider comes.
  const guard = plant(h, "core:turret_auto", at.x + 40, at.z, me.team);
  h.run(100);
  api.set(guard.id, { range: 0 });
  for (let k = 0; k < penned; k++) creature(h, "dodo", { x: at.x - 2 + (k % 4) * 1.3, z: at.z - 2 + Math.floor(k / 4) * 1.3 });
  h.run(2000);
  const bob = survivor(h, "bob", { at: { x: at.x + 52, z: at.z }, tribe: "Blues", god: true });
  put(h, bob, { x: at.x + 50, z: at.z });
  const m = h.host.mounts, shots = m.shots, casts = m.casts, t0 = h.world.tick;
  until(h, () => api.get(guard.id)!.state === "firing", 5);
  h.run(5000);
  return { guardState: api.get(guard.id)!.state, hits: m.hits, shots: m.shots - shots, slipped: m.slipped, castsPerTick: (m.casts - casts) / (h.world.tick - t0) };
}

test("control: with nothing penned the guard turret fires on the raider", () => {
  const r = raid(0);
  expect(r.guardState).toBe("firing");
  expect(r.hits).toBeGreaterThan(5);
});

test("a pen of unseen creatures beside a turret wall does not starve the guard's shots", () => {
  const r = raid(12);
  console.log(JSON.stringify(r));
  expect(r.hits).toBeGreaterThan(5);
});
