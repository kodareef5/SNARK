// Review: bodies a turret should fire on and does not, and rockets it should leave alone and does not.
import { expect, test } from "bun:test";
import { F_ALIVE } from "../../shared/sim/entities.ts";
import { id, look, pilot, pond, pos, put, record, survivor, until, walk } from "../kit/kit.ts";
import { MODE_SWIM } from "../../shared/sim/character.ts";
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

test("a turret on the shore strikes a stranger swimming at the surface", () => {
  const water = pond();
  const { h, ada, at } = turretCamp({ tribe: "Reds", place: water });
  const bob = survivor(h, "bob", { at: { x: at.x + 3, z: at.z }, tribe: "Blues", god: true });
  expect(walk(h, bob, { x: at.x + 3, z: at.z + 22 }, 40)).toBe(true);
  pilot(h, bob).moveZ = 0;
  h.run(1500);
  expect(h.world.ents.mode[h.ent(bob)]).toBe(MODE_SWIM);
  console.log(`swimmer feet ${pos(h, bob).y.toFixed(2)}, sea ${h.world.hf.seaLevel}, aimed at ${(pos(h, bob).y + h.reg.bodyHeight[h.world.ents.kind[h.ent(bob)]!]! * 0.6).toFixed(2)}`);
  // He floats with his head out.
  expect(pos(h, bob).y + h.reg.bodyHeight[h.world.ents.kind[h.ent(bob)]!]!).toBeGreaterThan(h.world.hf.seaLevel + 0.3);
  turret(h, ada, 0, 3);
  const m = h.host.mounts;
  expect(until(h, () => m.shots >= 10, 15)).toBe(true);
  expect(m.hits).toBeGreaterThan(0);
});

test("a stranger's auto turret does not shoot down a tek turret's bolts", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds", items: { piece_turret_tek: 1 } });
  const bob = survivor(h, "bob", { at: { x: at.x, z: at.z + 30 }, tribe: "Blues", god: true, items: { piece_turret_auto: 1 } });
  const guard = turret(h, bob, 2, 0);
  put(h, ada, { x: at.x - 120, z: at.z - 120 });
  put(h, ada, { x: at.x, z: at.z });
  const tek = turret(h, ada, 0, 3, 40, "piece_turret_tek");
  put(h, ada, { x: at.x - 120, z: at.z - 120 });
  h.run(500);
  const m = h.host.mounts;
  expect(until(h, () => m.api().get(tek.id)!.state === "firing", 10)).toBe(true);
  h.run(4000);
  expect(m.api().get(guard.id)!.team).not.toBe(m.api().get(tek.id)!.team);
  expect(m.intercepted).toBe(0);
});
