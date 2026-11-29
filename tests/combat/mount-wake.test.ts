// Targets wake turrets: two thousand turrets with their own tribe's survivor and tames among them make no offer and no
// cast, and none of them is hot. A stranger walking in wakes only the turrets that cover it.
import { expect, test } from "bun:test";
import { put, survivor, tame } from "../kit/kit.ts";
import { plant, turretCamp } from "../fixtures/turrets.ts";

test("two thousand idle turrets make no offer and no cast among their own tribe", () => {
  const { h, ada, me, at } = turretCamp({ tribe: "Reds" });
  const pets = [0, 1, 2, 3, 4].map((k) => tame(h, ada, "dodo", { at: { x: at.x - 4 + k * 2, z: at.z + 3 } }));
  for (let i = 0; i < 2000; i++) plant(h, "core:turret_auto", 20 + (i % 45) * 5, 20 + Math.floor(i / 45) * 5, me.team, 0);
  h.run(500);
  expect(h.host.mounts.count).toBe(2000);
  const m = h.host.mounts;
  const [offers, casts] = [m.offers, m.casts];
  h.run(10_000);
  expect([m.offers - offers, m.casts - casts, m.hotCount, m.shots]).toEqual([0, 0, 0, 0]);
  expect(pets.length).toBe(5);
  // A stranger at one edge is offered to the turrets near it alone.
  const bob = survivor(h, "bob", { at: { x: at.x, z: at.z }, tribe: "Blues", god: true });
  put(h, bob, { x: 18, z: 18 });
  h.run(2000);
  expect(m.hotCount).toBeGreaterThan(0);
  expect(m.hotCount).toBeLessThan(200);
});
