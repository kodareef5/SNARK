// What a turret sees: a wall hides a target, its own tribe's body does not shield one, and a target that ducks behind a
// wall costs it at most two rounds before it lets go.
import { expect, test } from "bun:test";
import { F_ALIVE } from "../../shared/sim/entities.ts";
import { creature, put, record, ride, survivor, tame, until, vehicle, yard } from "../kit/kit.ts";
import { plant, turret, turretCamp } from "../fixtures/turrets.ts";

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

test("Cast checks both ends and the exposed stretch between them", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds", place: yard() });
  const w = h.host.cast.cast.world, m = h.host.mounts, risk = w.exposure!;
  expect(w.defended!()).toBe(false);
  const t = turret(h, ada, 0, 2, 0);
  const view = m.view(t.id)!;
  const point = (x: number, z: number) => ({ x: at.x + x, z: at.z + z });
  const before = [m.offers, m.casts, m.shots, m.hotCount, view.target];
  expect(w.defended!()).toBe(true);
  expect(risk(point(0, 11))).toBe(0);
  expect(risk(point(-60, -3))).toBe(0);
  expect(risk(point(60, -3))).toBe(0);
  expect(risk(point(-60, -3), point(60, -3))).toBeGreaterThan(40);
  expect(risk(point(8, -3), point(60, -3))).toBeCloseTo(risk(point(8, -3)), 5);
  expect(risk({ ...point(0, -3), y: 100 }, { ...point(0, 3), y: 100 })).toBe(0);
  expect(risk(point(10, 0), undefined, [ada.name])).toBe(0);
  expect(risk(point(10, 0))).toBeGreaterThan(0);
  expect([m.offers, m.casts, m.shots, m.hotCount, m.view(t.id)!.target]).toEqual(before);
  m.set(t.id, { range: 0 });
  expect(risk(point(38, 0))).toBe(0);
  m.tune({ range: 3 });
  expect(risk(point(38, 0))).toBeGreaterThan(0);
  m.enable(t.id, false);
  expect(w.defended!()).toBe(false);
  expect(risk(point(10, 0))).toBe(0);
  m.enable(t.id, true);
  m.tune({ requirePower: true });
  expect(risk(point(10, 0))).toBe(0);
  m.power(t.id, true);
  expect(risk(point(10, 0))).toBeGreaterThan(0);
  expect(h.say(ada, `field add ${at.x + 10} 1 ${at.z} 3 safe`)[0]).toContain("raised");
  h.run(700);
  expect(risk(point(10, 0))).toBe(0);
  expect(risk(point(-10, 0))).toBeGreaterThan(0);
  m.disarm(t.id);
  expect(w.defended!()).toBe(false);
});

test("Cast judges a planned animal and a mounted traveler by the turret's rules", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds", items: { piece_turret_tek: 1 } });
  const t = turret(h, ada, 0, 2, 0, "piece_turret_tek");
  const m = h.host.mounts, risk = h.host.cast.cast.world.exposure!, spot = { x: at.x + 6, z: at.z - 2 };
  m.set(t.id, { mode: "all", include: ["core:trike"], levels: [10, 30] });
  expect(risk(spot)).toBe(0);
  expect(risk(spot, undefined, [{ species: "core:trike", levels: [5, 12] }])).toBeGreaterThan(0);
  expect(risk(spot, undefined, [{ species: "core:trike", levels: [35, 50] }])).toBe(0);
  m.tune({ pve: true });
  expect(risk(spot, undefined, [{ species: "core:trike", level: 16 }])).toBeGreaterThan(0);
  const bob = survivor(h, "bob", { at: { x: at.x + 15, z: at.z - 6 }, tribe: "Blues", god: true });
  const pet = tame(h, bob, "trike", { level: 16, saddled: true });
  ride(h, bob, pet.e);
  expect(risk(spot, undefined, ["bob"])).toBe(0);
  m.set(t.id, { levels: [0, 0], mode: "survivors_mounted" });
  m.tune({ pve: false });
  expect(risk(spot, undefined, ["bob"])).toBeGreaterThan(0);
  h.world.trust.alliances.add(1, record(h, ada).team);
  h.world.trust.alliances.add(1, record(h, bob).team);
  expect(risk(spot, undefined, ["bob"])).toBe(0);
  h.world.trust.alliances.remove(1, record(h, bob).team);
  m.set(t.id, { exclude: ["core:trike"] });
  expect(risk(spot, undefined, ["bob"])).toBe(0);
});

test("a ground trip climbs a defended ridge when its start has a height", () => {
  const { h, me, at } = turretCamp({ tribe: "Reds" });
  const hf = h.world.hf;
  for (let j = 0; j < hf.nz; j++) {
    for (let i = 0; i < hf.nx; i++) {
      const ridge = Math.max(0, 30 - Math.abs(i * hf.cell - at.x));
      hf.heights[j * hf.nx + i] = Math.round((ridge - hf.minY) / hf.stepY);
    }
  }
  const t = plant(h, "core:turret_auto", at.x, at.z + 4, me.team, 0);
  h.run(100);
  h.host.mounts.set(t.id, { range: 0 });
  const risk = h.host.cast.cast.world.exposure!;
  const from = { x: at.x - 60, y: 0, z: at.z }, to = { x: at.x + 60, z: at.z };
  expect(risk(from, to)).toBeGreaterThan(10);
  expect(risk(from, { ...to, y: 0 })).toBe(0);
});

test("the gun owner's car avoids a battery when a stranger rides along", () => {
  const { h, ada, me, at } = turretCamp({ tribe: "Reds" });
  const t = turret(h, ada, 0, 2, 0);
  const risk = h.host.cast.cast.world.exposure!, spot = { x: at.x + 10, z: at.z };
  const car = vehicle(h, ada, "compact", { at: { x: at.x + 16, z: at.z + 5 }, drive: true });
  expect(risk(spot, undefined, [car.rec.pid])).toBe(0);
  const ents = h.world.ents;
  const npc = h.host.spawnCreature("core:civilian", ents.x[car.e]! - 1.25, ents.z[car.e]! + 0.12, 1);
  expect(h.host.urban.seatNpc(npc, car.e, "passenger")).toBe(0);
  h.run(900);
  expect(risk(spot, undefined, [ada.name])).toBeGreaterThan(0);
  const m = h.host.mounts;
  m.set(t.id, { mode: "wild" });
  const newer = plant(h, "core:turret_auto", at.x + 1, at.z + 4, me.team, 0);
  h.run(100);
  m.tune({ hardLimit: true, limitRange: 50, limit: 1 });
  expect(m.view(newer.id)!.limited).toBe(true);
  expect(risk(spot, undefined, [ada.name])).toBe(0);
  m.tune({ hardLimit: false });
  expect(risk(spot, undefined, [ada.name])).toBeGreaterThan(0);
});
