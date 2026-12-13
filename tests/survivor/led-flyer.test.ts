import { expect, test } from "bun:test";
import { Lead } from "../../server/led.ts";
import { LedFlyer } from "../../server/led-flyer.ts";
import { EE_DEFAULTS } from "../../shared/net/ee.ts";
import { MODE_FLYER, STAMINA_UNITS } from "../../shared/sim/character.ts";
import { ground } from "../fixtures/led-suit.ts";
import { ScreenHarness, camp, pilot, ride, screen, tame, tap, until } from "../kit/kit.ts";

test("A tab that wakes in flight leaves Sir. EE in control until the player moves", () => {
  const { h, ada } = camp({ place: ground([]), screen: true });
  const { ee, led } = h.host, c = h.client(ada)!, { ents } = h.world;
  try {
    const { e } = tame(h, ada, "griffin");
    const view = screen(h, ada);
    tap(h, view, "Escape");
    if (!(h instanceof ScreenHarness)) throw new Error("A screen is required");
    h.screens.delete(ada);
    ee.call(c);
    ee.state(c)!.policy = { ...EE_DEFAULTS, fly: true };
    ents.stamina[e] = ents.staminaMax[e]! * STAMINA_UNITS;
    expect(led.take(c)).toBe("");
    expect(led.go(c, 128, NaN, 224)).toBe("");
    expect(until(h, () => ada.driving === e && ada.own.mode === MODE_FLYER, 6)).toBe(true);
    h.screens.set(ada, view);
    h.run(400);
    expect([led.has(c), view.app.controls.wing]).toEqual([true, false]);
    expect(view.app.key("KeyW", true)).toBe(true);
    h.run(400);
    expect([led.has(c), c.drive, view.app.controls.wing]).toEqual([false, e, true]);
  } finally {
    h.host.shutdown();
  }
});

test("A player can take over the griffin in flight without losing the seat", () => {
  const { h, ada } = camp({ place: ground([]) });
  const { ee, flight, led } = h.host, c = h.client(ada)!, { ents } = h.world;
  try {
    const { e, rec } = tame(h, ada, "griffin");
    ee.call(c);
    expect(led.take(c)).toBe("");
    const route = () => {
      expect(led.go(c, 128, NaN, 224)).toBe("");
      return led.transport(c);
    };
    ents.stamina[e] = ents.staminaMax[e]! * STAMINA_UNITS;
    expect(route()).toBe("walking");
    ee.state(c)!.policy = { ...EE_DEFAULTS, fly: true };
    const team = rec.team;
    rec.team = 0;
    expect(route()).toBe("walking");
    rec.team = team;
    ents.stamina[e] = 0;
    expect(route()).toBe("walking");
    ents.stamina[e] = ents.staminaMax[e]! * STAMINA_UNITS;
    expect(route()).toBe("flying");
    expect(until(h, () => ents.mode[e] === MODE_FLYER && ents.y[e]! > 2, 6)).toBe(true);
    expect([c.drive, flight.get(e)?.led, flight.keysFor(e)]).toEqual([e, true, null]);
    expect(ents.stamina[e]!).toBeLessThan(ents.staminaMax[e]! * STAMINA_UNITS);
    pilot(h, ada).moveZ = 1;
    h.run(200);
    expect([led.has(c), flight.get(e), c.drive, ents.mode[e]]).toEqual([false, undefined, e, MODE_FLYER]);
  } finally {
    h.host.shutdown();
  }
});

test("A known danger diverts the landing, and a weak flyer stays down", () => {
  const { h, ada } = camp({ place: ground([]) });
  const { flight } = h.host, c = h.client(ada)!, { ents } = h.world;
  try {
    const { e } = tame(h, ada, "griffin");
    expect(flight.fly(e, "creature", true)).toBeNull();
    ride(h, ada, e);
    const l = new Lead(c, c.ent, ents.gen[c.ent]!);
    l.gx = 128;
    l.gy = 0;
    l.gz = 224;
    let unsafe = false;
    const flyer = new LedFlyer(h.world, flight, e, (_, __, x, z) => unsafe && Math.hypot(x - 128, z - 224) < 16);
    ents.stamina[e] = 40 * STAMINA_UNITS;
    expect(flyer.turn(l, l.keys, false)).toBe("blocked");
    ents.stamina[e] = ents.staminaMax[e]! * STAMINA_UNITS;
    expect(flyer.turn(l, l.keys, false)).toBe("flying");
    const route = flight.get(e)!.course;
    flight.retable();
    expect(flight.get(e)!.course).toBe(route);
    const gap = () => Math.hypot(route.gx[route.n - 1]! - 128, route.gz[route.n - 1]! - 224);
    expect(gap()).toBeLessThan(1);
    unsafe = true;
    h.run(600);
    expect(flyer.turn(l, l.keys, false)).toBe("flying");
    expect(gap()).toBeGreaterThanOrEqual(16);
    flyer.stop();
    expect(flight.get(e)).toBeUndefined();
    expect(c.drive).toBe(e);
  } finally {
    h.host.shutdown();
  }
});
