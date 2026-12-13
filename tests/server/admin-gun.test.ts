import { expect, test } from "bun:test";
import { useAdminGun } from "../../server/admin-gun.ts";
import { idText } from "../../server/survivor-ids.ts";
import { GUN_BLINK, GUN_DESTROY, GUN_INSPECT } from "../../shared/admin-gun.ts";
import { RESULT_DENIED, RESULT_FAR, RESULT_OBSTRUCTED, RESULT_OK } from "../../shared/net/protocol.ts";
import { MODE_FLY } from "../../shared/sim/character.ts";
import { camp, creature, id, look, pond, pos, record, survivor, yard } from "../kit/kit.ts";

test("Inspect reads the creature and Destroy clears only the first body", () => {
  const { h, ada, at } = camp();
  const c = h.client(ada)!;
  const near = creature(h, "parasaur", { x: at.x, z: at.z + 12 }, 32);
  const far = creature(h, "parasaur", { x: at.x, z: at.z + 20 });
  const seen = useAdminGun(h.host, c, GUN_INSPECT, 0, 0);
  expect(seen.code).toBe(RESULT_OK);
  expect(seen.text).toContain(`core:parasaur #${near.rec.pid}`);
  expect(seen.text).toContain("Lv 32");
  expect(seen.text).toContain("HP ");
  expect(seen.text).toContain("Wild");
  expect(seen.text).toContain("Z 140.0");
  expect(seen.log).toBeUndefined();
  const dead = useAdminGun(h.host, c, GUN_DESTROY, 0, 0);
  expect(dead.log).toContain(`destroy core:parasaur #${near.rec.pid}`);
  expect(h.host.records.byPid.has(near.rec.pid)).toBe(false);
  expect(h.host.records.byPid.has(far.rec.pid)).toBe(true);
});

test("a survivor blocks Destroy and Inspect reports the survivor's ID", () => {
  const { h, ada, at } = camp();
  const c = h.client(ada)!;
  const bob = survivor(h, "bob", { at: { x: at.x, z: at.z + 6 } });
  const wall = h.world.structs.add(id("wall_wood"), at.x, 1.5, at.z + 8, 0, 9, 100);
  const seen = useAdminGun(h.host, c, GUN_INSPECT, 0, 0);
  expect(seen.text).toContain(`bob #${idText(record(h, bob))}`);
  expect(useAdminGun(h.host, c, GUN_DESTROY, 0, 0).code).toBe(RESULT_DENIED);
  expect(record(h, bob).dead).toBe(false);
  expect(h.world.structs.chunks[wall >>> 16]!.hp[wall & 65535]).toBe(100);
});

test("Destroy removes a fixture and leaves the creature behind it alone", () => {
  const { h, ada, at } = camp();
  const c = h.client(ada)!;
  const animal = creature(h, "parasaur", { x: at.x, z: at.z + 34 });
  const vault = h.world.structs.add(id("vault"), at.x, h.reg.halfY[id("vault")]!, at.z + 18, 0, 9, 40000);
  const fixture = h.host.fixtures.ensure(vault);
  const seen = useAdminGun(h.host, c, GUN_INSPECT, 0, 0);
  expect(seen.text).toContain(`core:vault #${vault}`);
  expect(seen.text).toContain("HP 40000/");
  expect(seen.text).toContain("Team 9");
  expect(h.host.fixtures.find(vault)).toBe(fixture);
  expect(useAdminGun(h.host, c, GUN_DESTROY, 0, 0).log).toContain(`destroy core:vault #${vault}`);
  expect(h.host.records.byPid.has(fixture.pid)).toBe(false);
  expect(h.host.records.byPid.has(animal.rec.pid)).toBe(true);
  expect(useAdminGun(h.host, c, GUN_INSPECT, 0, 0).text).toContain("parasaur");
});

test("Blink stops clear of a wall and cancels motion", () => {
  const { h, ada, at } = camp({ place: yard() });
  const c = h.client(ada)!, a = h.world.ents;
  a.vx[c.ent] = a.vy[c.ent] = a.vz[c.ent] = 2;
  expect(useAdminGun(h.host, c, GUN_BLINK, 0, 0).log).toContain("admin-gun blink");
  const p = pos(h, ada);
  expect(p.z - at.z).toBeGreaterThan(4);
  expect(p.z - at.z).toBeLessThan(5.7);
  expect([p.x, p.y, a.vx[c.ent], a.vy[c.ent], a.vz[c.ent]]).toEqual([at.x, 0, 0, 0, 0]);
  expect(useAdminGun(h.host, c, GUN_BLINK, 0, 0).code).toBe(RESULT_OBSTRUCTED);
  expect(pos(h, ada)).toEqual(p);
  expect(useAdminGun(h.host, c, GUN_DESTROY, 0, 0).code).toBe(RESULT_OK);
  expect(h.host.combat.city.breaks).toBe(1);
});

test("Blink lands on the aimed floor and respects the map edge", () => {
  const { h, ada, at } = camp();
  const c = h.client(ada)!;
  const k = id("ceiling_wood");
  h.world.structs.add(k, at.x, 1 - h.reg.halfY[k]!, at.z + 12, 0, 8, 100);
  look(h, ada, { x: at.x, y: 1, z: at.z + 12 });
  expect(useAdminGun(h.host, c, GUN_BLINK, c.heldYaw, c.heldPitch).code).toBe(RESULT_OK);
  expect(pos(h, ada).y).toBeCloseTo(1);
  expect(pos(h, ada).z).toBeCloseTo(at.z + 12, 1);
  expect(useAdminGun(h.host, c, GUN_BLINK, 0, 0).code).toBe(RESULT_OK);
  expect(pos(h, ada).z).toBeLessThan(h.world.hf.sizeZ);
  expect(pos(h, ada).z).toBeGreaterThan(h.world.hf.sizeZ - 1);
  expect(pos(h, ada).y).toBe(0);
});

test("Blink follows a flying admin's look and a distant target stays safe", () => {
  const { h, ada, at } = camp();
  const c = h.client(ada)!;
  const wall = h.world.structs.add(id("wall_wood"), at.x + 70, 1.5, at.z, 16384, 9, 100);
  expect(useAdminGun(h.host, c, GUN_DESTROY, 16384, 0).code).toBe(RESULT_FAR);
  expect(h.world.structs.chunks[wall >>> 16]!.hp[wall & 65535]).toBe(100);
  h.world.ents.mode[c.ent] = MODE_FLY;
  expect(useAdminGun(h.host, c, GUN_BLINK, 16384, 8192).code).toBe(RESULT_OK);
  const p = pos(h, ada);
  expect(p.y).toBeGreaterThan(50);
  expect(p.x - at.x).toBeCloseTo(p.y, 1);
});

test("a wall field stops Blink and hides the target from both other modes", () => {
  const { h, ada, at } = camp();
  const c = h.client(ada)!;
  const z = at.z + 20;
  const wall = h.world.structs.add(id("wall_wood"), at.x, 1.5, z, 0, 9, 100);
  expect(h.say(ada, `field add ${at.x} 1 ${z} 6 wall`)[0]).toContain("raised");
  h.run(200);
  expect(useAdminGun(h.host, c, GUN_INSPECT, 0, 0).text).not.toContain("wall_wood");
  expect(useAdminGun(h.host, c, GUN_DESTROY, 0, 0).code).toBe(RESULT_FAR);
  expect(h.world.structs.chunks[wall >>> 16]!.hp[wall & 65535]).toBe(100);
  expect(useAdminGun(h.host, c, GUN_BLINK, 0, 0).code).toBe(RESULT_OK);
  expect(pos(h, ada).z).toBeLessThan(z - 6);
});

test("Blink sets a walker on the surface of deep water", () => {
  const { h, ada, at } = camp({ place: pond() });
  const c = h.client(ada)!;
  expect(useAdminGun(h.host, c, GUN_BLINK, 0, 0).code).toBe(RESULT_OK);
  expect(pos(h, ada).z).toBeGreaterThan(at.z + 10);
  expect(pos(h, ada).y).toBe(0);
});
