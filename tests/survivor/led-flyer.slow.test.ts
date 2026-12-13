import { expect, test } from "bun:test";
import { EE_DEFAULTS } from "../../shared/net/ee.ts";
import { MODE_FLYER, MODE_WALK, STAMINA_UNITS } from "../../shared/sim/character.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { writeMap, type MapStatic } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { camp, pos, tame, until } from "../kit/kit.ts";

function trip(goal: number, roof = 0, species = "griffin") {
  const statics: MapStatic[] = [];
  if (roof) for (let i = -6; i <= 6; i += 3) for (let j = -6; j <= 6; j += 3) {
    statics.push({ kind: "core:ceiling", x: 128 + i, z: roof + j, y: 7.9, yaw: 0 });
  }
  const map = writeMap(flatMap(Math.ceil((goal + 30) / 64), { statics }));
  const { h, ada } = camp({ place: { map, at: () => ({ x: 128, z: 40 }) }, host: { wild: false } });
  const { ee, flight, led } = h.host, c = h.client(ada)!, { ents } = h.world;
  const { e, rec } = tame(h, ada, species, { saddled: species === "pteranodon" });
  ents.stamina[e] = ents.staminaMax[e]! * STAMINA_UNITS;
  ee.call(c);
  ee.state(c)!.policy = { ...EE_DEFAULTS, fly: true };
  h.say(ada, "ee go 128 " + goal);
  expect(led.transport(c)).toBe("flying");
  const grounded = () => ents.mode[e] === MODE_WALK && !!(ents.flags[e]! & F_GROUNDED);
  return { h, ada, e, rec, ents, flight, led, c, grounded };
}

test("A griffin lands on the high roof before its rider steps off", () => {
  const { h, ada, e, ents, c, led, flight, grounded } = trip(224, 224);
  try {
    expect(until(h, () => c.drive === e && ents.mode[e] === MODE_FLYER, 6)).toBe(true);
    expect(until(h, () => c.drive !== e, 25)).toBe(true);
    expect(grounded()).toBe(true);
    expect(ents.y[e]!).toBeCloseTo(8, 1);
    expect(flight.get(e)).toBeUndefined();
    expect(until(h, () => !led.has(c), 5)).toBe(true);
    expect(pos(h, ada).y).toBeCloseTo(8, 1);
  } finally {
    h.host.shutdown();
  }
});

test("A long flight rests on a broad roof, recovers stamina and sets out again", () => {
  const { h, ada, e, ents, c, led, grounded } = trip(650, 380);
  try {
    expect(until(h, () => grounded() && ents.z[e]! > 300, 45)).toBe(true);
    const spent = ents.stamina[e]!;
    expect([c.drive, led.flying(c)]).toEqual([e, true]);
    expect(ents.y[e]!).toBeCloseTo(8, 1);
    expect(until(h, () => ents.mode[e] === MODE_FLYER, 45)).toBe(true);
    expect(ents.stamina[e]!).toBeGreaterThan(spent);
    expect(until(h, () => !led.has(c), 40)).toBe(true);
    expect([c.drive, grounded()]).toEqual([-1, true]);
    expect(pos(h, ada).z).toBeGreaterThan(647);
  } finally {
    h.host.shutdown();
  }
});

test("An injured griffin puts its rider down safely before the walk continues", () => {
  const { h, ada, e, ents, c, rec, led, grounded } = trip(224);
  try {
    expect(until(h, () => c.drive === e && ents.y[e]! > 15, 10)).toBe(true);
    h.host.survival.add(rec, V_HEALTH, -0.8 * h.host.survival.value(rec, V_HEALTH));
    expect(until(h, () => c.drive !== e, 25)).toBe(true);
    expect(grounded()).toBe(true);
    expect(ents.z[e]!).toBeLessThan(145);
    expect(until(h, () => !led.has(c), 50)).toBe(true);
    expect(pos(h, ada).z).toBeGreaterThan(221);
    expect(ents.z[e]!).toBeLessThan(145);
  } finally {
    h.host.shutdown();
  }
});

test("A saddled pteranodon changes course in flight on an urgent retreat", () => {
  const { h, ada, e, ents, c, led, grounded } = trip(224, 0, "pteranodon");
  try {
    expect(until(h, () => c.drive === e && ents.y[e]! > 6, 10)).toBe(true);
    expect(led.go(c, 210, 0, 90, { urgent: true })).toBe("");
    expect(until(h, () => c.drive !== e, 32)).toBe(true);
    expect(grounded()).toBe(true);
    expect(pos(h, ada).x).toBeGreaterThan(205);
  } finally {
    h.host.shutdown();
  }
});
