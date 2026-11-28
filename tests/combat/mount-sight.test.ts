// What a turret sees: a wall hides a target, its own tribe's body does not shield one, and a target that ducks behind a
// wall costs it at most two rounds before it lets go.
import { expect, test } from "bun:test";
import { F_ALIVE } from "../../shared/sim/entities.ts";
import { creature, put, survivor, tame, until, yard } from "../kit/kit.ts";
import { turret, turretCamp } from "../fixtures/turrets.ts";

test("a turret does not fire at a survivor behind a wall", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds", place: yard() });
  survivor(h, "bob", { at: { x: at.x, z: at.z + 11 }, tribe: "Blues", god: true });
  turret(h, ada, 0, 2);
  h.run(5000);
  expect(h.host.mounts.shots).toBe(0);
  // It looked: a dry cast at each pick, no more.
  expect(h.host.mounts.casts).toBeGreaterThan(0);
  expect(h.host.mounts.casts).toBeLessThan(40);
});

test("a turret's round passes its own tribe's tame to the creature behind it", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds" });
  const pet = tame(h, ada, "trike", { at: { x: at.x, z: at.z + 6 } });
  const petGen = h.world.ents.gen[pet.e]!;
  turret(h, ada, 0, 2);
  const dodo = creature(h, "dodo", { x: at.x, z: at.z + 14 });
  const gen = h.world.ents.gen[dodo.e]!;
  const ents = h.world.ents;
  expect(until(h, () => ents.gen[dodo.e] !== gen || (ents.flags[dodo.e]! & F_ALIVE) === 0, 20)).toBe(true);
  expect(ents.gen[pet.e]).toBe(petGen);
  expect(h.host.combat.last.victim).not.toBe(ents.pid[pet.e]);
});

test("a target that ducks behind a wall costs a turret at most two rounds", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds", place: yard() });
  const bob = survivor(h, "bob", { at: { x: at.x + 10, z: at.z + 2 }, tribe: "Blues", god: true });
  const t = turret(h, ada, 0, 2);
  const mounts = h.host.mounts;
  expect(until(h, () => mounts.shots >= 3, 10)).toBe(true);
  expect(mounts.api().get(t.id)!.state).toBe("firing");
  const before = mounts.shots;
  put(h, bob, { x: at.x, z: at.z + 11 });
  expect(until(h, () => mounts.api().get(t.id)!.state !== "firing", 5)).toBe(true);
  h.run(3000);
  expect(mounts.shots - before).toBeLessThanOrEqual(2);
});
