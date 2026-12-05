import { expect } from "bun:test";
import { test } from "../fixtures/needs-art.ts";
import { BTN_PRIMARY, MODE_WALK } from "../../shared/sim/character.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { riddenShark } from "../fixtures/shark-breach.ts";

test("the thrown rider carries the shark's speed away from the bridge", () => {
  const { h, c, e, a, rider, session, air } = riddenShark([{ kind: "core:ceiling", x: 96, y: 14, z: 98, yaw: 0 }]);
  try {
    const falls = h.host.falls, knock = falls.knock.bind(falls);
    let launch: number[] = [], served: number[] = [];
    const health = h.host.survival.value(rider, V_HEALTH);
    falls.knock = (body, vx, vy, vz, wx, wy, wz, by, pose, breach) => {
      if (body === c.ent) { launch = [vx, vy, vz]; expect(pose).toBeDefined(); }
      if (body === e) served = [vx, vy, vz];
      return knock(body, vx, vy, vz, wx, wy, wz, by, pose, breach);
    };
    const corrections = session.stats.corrections;
    air(11.7, 98, 14, 1.5);
    h.run(200);
    expect(launch.length).toBe(3);
    expect(Math.hypot(...launch.map((v, i) => v - served[i]!))).toBeCloseTo(1.5, 4);
    expect(launch[1]).toBeLessThan(served[1]!);
    expect([c.drive, a.seat[c.ent], falls.isDown(c.ent)]).toEqual([-1, 0, true]);
    expect(h.host.survival.value(rider, V_HEALTH)).toBe(health);
    expect(session.driving).toBe(-1);
    expect(session.stats.corrections - corrections).toBeLessThanOrEqual(1);
    expect(session.own.kind).toBe(a.kind[c.ent]!);
  } finally { h.host.shutdown(); }
});

test("an airborne bite reaches a survivor standing on a deck", () => {
  const { h, a, e, air } = riddenShark([{ kind: "core:ceiling", x: 96, y: 19.5, z: 102, yaw: 0 }]);
  try {
    const prey = h.join("deckhand");
    h.run(600);
    const target = h.ent(prey), victim = h.host.records.byPid.get(a.pid[target]!)!;
    a.setPosition(target, 96, 19.8, 101.1);
    h.world.history.discontinuity(target);
    h.run(250);
    const hp = h.host.survival.value(victim, V_HEALTH);
    air(19.4, 96.4, 4.3, 4.5);
    h.pilots[0]!.buttons = BTN_PRIMARY;
    h.run(690);
    expect(h.host.survival.value(victim, V_HEALTH)).toBeLessThan(hp);
    expect(a.mode[e]).toBe(MODE_WALK);
    expect(a.flags[e]! & F_GROUNDED).toBe(0);
  } finally { h.host.shutdown(); }
});
