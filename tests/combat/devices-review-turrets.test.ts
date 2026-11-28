// Cross review of the device features: turrets against fields. A turret does not spend rounds on a body no round can
// harm. Meant to fail on the code under review.

import { expect, test } from "bun:test";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { fired, turret, turretCamp } from "../fixtures/turrets.ts";
import { mountsTold } from "../../client/core/mounts-load.ts";
import { ROW_NUMBERS, takeRows } from "../../client/core/mounts-told.ts";
import tekshield from "../../modules/tekshield.ts";
import { setDown } from "../fixtures/device-kinds.ts";
import { id, put, record, survivor } from "../kit/kit.ts";

/** Ada's turret; bob stands 12 m east of it in a zone of `mode` round him; cara walks up 12 m west 3 s later. */
function decoy(mode: "safe" | "none") {
  const { h, ada, at } = turretCamp({ tribe: "Reds" });
  // Both join far out of reach before the turret stands.
  const bob = survivor(h, "bob", { at: { x: at.x + 100, z: at.z }, tribe: "Blues" });
  const cara = survivor(h, "cara", { at: { x: at.x - 100, z: at.z }, tribe: "Greens" });
  const t = turret(h, ada, 0, 3);
  const v = h.host.mounts.api().get(t.id)!;
  put(h, bob, { x: v.x + 12, z: v.z });
  const e = h.ent(bob), ents = h.world.ents;
  if (mode !== "none") expect(h.say(ada, `field add ${ents.x[e]!.toFixed(2)} ${(ents.y[e]! + 1).toFixed(2)} ${ents.z[e]!.toFixed(2)} 3 ${mode}`)[0]).toContain("raised");
  // Counted from the field standing: bob stood in the open for the console's ticks before it rose.
  h.run(100);
  const from = fired(h, t);
  h.run(3000);
  const atBob = fired(h, t) - from;
  const health = (): number => h.host.survival.value(record(h, cara), V_HEALTH);
  const was = health();
  put(h, cara, { x: v.x - 12, z: v.z });
  h.run(8000);
  return { h, atBob, caraHurt: was - health() };
}

test("control: with no zone the turret fires on bob", () => {
  const r = decoy("none");
  expect(r.atBob).toBeGreaterThan(0);
});

test("a turret does not empty its rounds into a safe zone", () => {
  const r = decoy("safe");
  expect(r.atBob).toBe(0);
});

test("a turret does not empty its rounds into a stranger's dome they cannot harm", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds", host: { modules: [tekshield] }, rules: { TekShieldRequiresPower: false, ShieldPowerUpTimeInSeconds: 0 } });
  const bob = survivor(h, "bob", { at: { x: at.x + 100, z: at.z }, tribe: "Blues", items: { piece_tek_shield: 1 } });
  const ref = setDown(h, bob, "core:piece_tek_shield", 0, 3);
  h.host.items.mint(h.host.fixtures.ensure(ref), id("core:element"), 5);
  // A dome raised with no element looks for it again after 10 s.
  h.run(11000);
  expect(h.host.fieldEngine.rows().map((i) => h.host.fieldEngine.view(i)!.state)).toEqual(["up"]);
  const g = h.host.devices.at(ref)!;
  // Bob stands inside his dome 3 m west of his generator; ada sets her turret 13 m west of him, outside it.
  put(h, ada, { x: g.x - 16, z: g.z });
  const t = turret(h, ada, 0, 2);
  h.run(500);
  put(h, bob, { x: g.x - 3, z: g.z + 2 });
  h.run(10000);
  // The dome takes nothing from bullets by default: every round is spent on its shell.
  expect(h.host.fieldEngine.rows().map((i) => h.host.fieldEngine.view(i)!.state)).toEqual(["up"]);
  expect(h.host.survival.value(record(h, bob), V_HEALTH)).toBe(100);
  expect(fired(h, t)).toBe(0);
});

test("a turret inside a safe zone does not harm a stranger outside it", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds" });
  const bob = survivor(h, "bob", { at: { x: at.x + 100, z: at.z }, tribe: "Blues" });
  const t = turret(h, ada, 0, 3);
  const v = h.host.mounts.api().get(t.id)!;
  // An admin's safe zone over the turret: nothing in it may be harmed, and the turret is in it.
  expect(h.say(ada, `field add ${v.x.toFixed(2)} ${v.y.toFixed(2)} ${v.z.toFixed(2)} 4 safe`)[0]).toContain("raised");
  put(h, ada, { x: at.x - 60, z: at.z });
  h.run(1000);
  put(h, bob, { x: v.x + 12, z: v.z });
  h.run(6000);
  expect(bob.log.map((l) => l.text)).not.toContain("You were killed.");
  expect(fired(h, t)).toBe(0);
});

/** Rounds, casts and rows told ada a second over 20 s of her turret on god bob, 12 m off, in a zone of `mode` or none. */
function rate(mode: "safe" | "none"): { rounds: number; casts: number; rows: number } {
  const { h, ada, at } = turretCamp({ tribe: "Reds" });
  const bob = survivor(h, "bob", { at: { x: at.x + 100, z: at.z }, tribe: "Blues", god: true });
  const t = turret(h, ada, 0, 3);
  const v = h.host.mounts.api().get(t.id)!;
  put(h, bob, { x: v.x + 12, z: v.z });
  const e = h.ent(bob), ents = h.world.ents;
  if (mode !== "none") expect(h.say(ada, `field add ${ents.x[e]!.toFixed(2)} ${(ents.y[e]! + 1).toFixed(2)} ${ents.z[e]!.toFixed(2)} 3 ${mode}`)[0]).toContain("raised");
  h.run(2000);
  const m = h.host.mounts, f0 = fired(h, t), c0 = m.casts;
  let rows = 0;
  for (let k = 0; k < 20; k++) {
    mountsTold(ada).told.length = 0;
    h.run(1000);
    rows += takeRows(ada, []).length / ROW_NUMBERS;
  }
  return { rounds: (fired(h, t) - f0) / 20, casts: (m.casts - c0) / 20, rows: rows / 20 };
}

test("control: a turret on a body in the open fires at its rate, a cast a round", () => {
  const r = rate("none");
  expect(r.rounds).toBeLessThan(2.95);
  expect(r.casts).toBeLessThan(r.rounds * 1.1);
  expect(r.rows).toBeLessThan(0.2);
});

test("a turret on a body behind a shell fires no faster than its rate, a cast a round", () => {
  const r = rate("safe");
  expect(r.rounds).toBeLessThan(2.95);
  // At most a cast a round: holding off entirely, no round and no cast, passes too.
  expect(r.casts).toBeLessThanOrEqual(r.rounds * 1.1);
  // Holding off, it tells nearby clients next to nothing.
  expect(r.rows).toBeLessThan(0.2);
});

test("a turret on a body behind a shell does not tell nearby clients a new start every few shots", () => {
  expect(rate("safe").rows).toBeLessThan(0.2);
});
