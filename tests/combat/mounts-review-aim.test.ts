// Review: what a turret fails to hit, or hits that it should not.
import { expect, test } from "bun:test";
import { BTN_CROUCH, BTN_PRONE, STANCE_CROUCH, STANCE_PRONE } from "../../shared/sim/character.ts";
import { pilot, survivor, until } from "../kit/kit.ts";
import { turret, turretCamp } from "../fixtures/turrets.ts";

test("control: a turret's rounds strike a standing survivor in reach", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds" });
  survivor(h, "bob", { at: { x: at.x + 10, z: at.z + 3 }, tribe: "Blues", god: true });
  h.run(1500);
  turret(h, ada, 0, 3);
  const mounts = h.host.mounts;
  expect(until(h, () => mounts.shots >= 10, 15)).toBe(true);
  expect(mounts.hits).toBeGreaterThan(5);
});

test("a turret's rounds strike a prone survivor in reach", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds" });
  const bob = survivor(h, "bob", { at: { x: at.x + 10, z: at.z + 3 }, tribe: "Blues", god: true });
  pilot(h, bob).buttons = BTN_PRONE;
  h.run(1500);
  expect(h.world.ents.stance[h.ent(bob)]).toBe(STANCE_PRONE);
  turret(h, ada, 0, 3);
  const mounts = h.host.mounts;
  expect(until(h, () => mounts.shots >= 10, 15)).toBe(true);
  expect(mounts.hits).toBeGreaterThan(0);
});

test("a turret's rounds strike a crouched survivor in reach", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds" });
  const bob = survivor(h, "bob", { at: { x: at.x + 10, z: at.z + 3 }, tribe: "Blues", god: true });
  pilot(h, bob).buttons = BTN_CROUCH;
  h.run(1500);
  expect(h.world.ents.stance[h.ent(bob)]).toBe(STANCE_CROUCH);
  turret(h, ada, 0, 3);
  const mounts = h.host.mounts;
  expect(until(h, () => mounts.shots >= 10, 15)).toBe(true);
  expect(mounts.hits).toBeGreaterThan(0);
});
