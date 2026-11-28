// Review: bodies a turret should fire on and does not, and rockets it should leave alone and does not.
import { expect, test } from "bun:test";
import { F_ALIVE } from "../../shared/sim/entities.ts";
import { id, look, record, survivor } from "../kit/kit.ts";
import { turret, turretCamp } from "../fixtures/turrets.ts";

test("a turret fires on a stranger's body that lingers after its connection closed", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds" });
  const bob = survivor(h, "bob", { at: { x: at.x + 10, z: at.z + 3 }, tribe: "Blues", god: true });
  const e = h.ent(bob), gen = h.world.ents.gen[e]!;
  bob.close();
  turret(h, ada, 0, 3);
  h.run(2500);
  // The body is still in the world, so logging out does not dodge a fight.
  expect([h.world.ents.gen[e], (h.world.ents.flags[e]! & F_ALIVE) !== 0]).toEqual([gen, true]);
  expect(h.host.mounts.shots).toBeGreaterThan(0);
});

test("on PvE a turret does not shoot down another tribe's rocket", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds", rules: { serverPVE: true } });
  const bob = survivor(h, "bob", { at: { x: at.x, z: at.z + 66 }, tribe: "Blues", god: true });
  const t = turret(h, ada, 0, 4);
  const v = h.host.mounts.api().get(t.id)!;
  look(h, bob, { x: v.x, y: v.y, z: v.z });
  h.run(300);
  const p = h.host.projectiles;
  p.launch(h.client(bob)!, record(h, bob), id("rocket_launcher"), 0, id("rocket"), 1);
  for (let k = 0; k < 200 && p.flyingCount > 0; k++) h.run(1000 / 30);
  h.run(200);
  expect(h.host.mounts.intercepted).toBe(0);
});
