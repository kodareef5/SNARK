import { expect } from "bun:test";
import { ZONE_HEAD } from "../../shared/anim/human.ts";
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

test("the hit tick shows the contact pose before either ragdoll advances", () => {
  const { h, a, c, e, air } = riddenShark([{ kind: "core:ceiling", x: 96, y: 14, z: 98, yaw: 0 }]);
  try {
    const bodies = [e, c.ent];
    const position = (body: number) => [a.x[body]!, a.y[body]!, a.z[body]!];
    let contact: number[][] = [], tick = -1;
    h.server.players.onMountBreachHit.on(() => { tick = h.world.tick; contact = bodies.map(position); });
    air(11.7, 98, 14, 2);
    for (let i = 0; i < 3 && tick < 0; i++) h.server.tick();
    expect(tick).toBe(h.world.tick);
    for (const body of bodies) expect(h.host.falls.motion(body)?.tick).toBe(tick);
    expect(bodies.map(position)).toEqual(contact);
    h.server.tick();
    for (let i = 0; i < bodies.length; i++) expect(position(bodies[i]!)).not.toEqual(contact[i]!);
  } finally { h.host.shutdown(); }
});

test("a shot can still locate the rider's historical head after ejection", () => {
  const { h, c, air } = riddenShark([{ kind: "core:ceiling", x: 96, y: 14, z: 98, yaw: 0 }]);
  try {
    const tick = h.world.tick - .5, before = new Float64Array(3), after = new Float64Array(3);
    expect(h.host.combat.seatedTargetEye(c.ent, tick, before)).toBe(true);
    air(11.7, 98, 14, 2);
    for (let i = 0; i < 3 && c.drive >= 0; i++) h.server.tick();
    expect(c.drive).toBe(-1);
    expect(h.host.combat.seatedTargetEye(c.ent, h.world.tick, after)).toBe(false);
    expect(h.host.combat.seatedTargetEye(c.ent, tick, after)).toBe(true);
    expect(after).toEqual(before);
    expect(h.host.combat.castBodies(-1, after[0]! + 4, after[1]!, after[2]!, -1, 0, 0, 6, 0, tick)).toBe(c.ent);
    expect(h.host.combat.zone).toBe(ZONE_HEAD);
  } finally { h.host.shutdown(); }
});
