// Bullet turrets shoot down rockets and grenades that come at them, and not when TurretInterceptsRockets is off.
import { expect, test } from "bun:test";
import { id, look, record, survivor } from "../kit/kit.ts";
import { turret, turretCamp } from "../fixtures/turrets.ts";

function range(intercepts: boolean) {
  const { h, ada, at } = turretCamp({ tribe: "Reds", rules: { TurretInterceptsRockets: intercepts } });
  // Out of the turret's reach, so it never fires at him; his rocket comes into it.
  const bob = survivor(h, "bob", { at: { x: at.x, z: at.z + 66 }, tribe: "Blues", god: true });
  const t = turret(h, ada, 0, 4);
  const v = h.host.mounts.api().get(t.id)!;
  look(h, bob, { x: v.x, y: v.y, z: v.z });
  h.run(300);
  const c = h.client(bob)!, rec = record(h, bob);
  const p = h.host.projectiles;
  const fire = (): void => {
    p.launch(c, rec, id("rocket_launcher"), 0, id("rocket"), 1);
    for (let k = 0; k < 200 && p.flyingCount > 0; k++) h.run(1000 / 30);
    h.run(200);
  };
  return { h, t, v, fire, p };
}

test("a turret shoots down a rocket fired at it, far enough off to be spared", () => {
  const r = range(true);
  const hp = r.h.host.devices.byId.get(r.t.id)!.hp;
  r.fire();
  expect(r.h.host.mounts.intercepted).toBe(1);
  const end = r.p.lastEnd;
  expect(Math.hypot(end.x - r.v.x, end.z - r.v.z)).toBeGreaterThan(20);
  expect(r.h.host.devices.byId.get(r.t.id)!.hp).toBe(hp);
});

test("with TurretInterceptsRockets off the rocket comes through", () => {
  const r = range(false);
  r.fire();
  expect(r.h.host.mounts.intercepted).toBe(0);
  const end = r.p.lastEnd;
  expect(Math.hypot(end.x - r.v.x, end.z - r.v.z)).toBeLessThan(3);
});
