// Adversarial review of fields: a grenade is let go half a metre ahead of the thrower's eye (server/projectiles.ts lob),
// and only the world is asked on that half metre, not the shells.

import { expect, test } from "bun:test";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { camp, look, pilot, pos, record, until } from "../kit/kit.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";

test("a grenade thrown by a survivor pressed against a stranger's shell goes off outside it", () => {
  const mod = fieldsModule();
  const { h, ada, at } = camp({ host: { modules: [mod.def] }, god: true });
  const dummy = h.host.spawnCreature("core:dummy", at.x, at.z + 5, 1);
  const d = pos(h, dummy);
  // A dome of 30 m whose near side is 1 m ahead of ada, the dummy 4 m inside it.
  const R = 30;
  const centre = { x: d.x, y: d.y, z: d.z + R - 4 };
  mod.heard.m!.fields.raise(strangerShell(centre.x, centre.y, centre.z, R));
  h.run(1000);
  expect(record(h, ada).team).not.toBe(7);
  // She walks into the shell and leans on it.
  const p = pilot(h, ada);
  p.yaw = 0;
  p.moveZ = 1;
  h.run(2000);
  p.moveZ = 0;
  h.run(200);
  expect(Math.hypot(pos(h, ada).x - centre.x, pos(h, ada).z - centre.z)).toBeGreaterThan(R);
  look(h, ada, { x: d.x, y: d.y + 0.3, z: d.z });
  const rec = h.host.records.byPid.get(h.world.ents.pid[dummy]!)!;
  const health = (): number => h.host.survival.value(rec, V_HEALTH);
  const was = health();
  const c = h.client(ada)!;
  h.host.projectiles.lob(c, record(h, ada), h.reg.index.get("core:grenade")!, 0);
  until(h, () => h.host.projectiles.thrownCount === 0, 10);
  h.run(300);
  const end = h.host.projectiles.lastEnd;
  expect(Math.hypot(end.x - centre.x, end.z - centre.z)).toBeGreaterThan(R);
  expect(health()).toBe(was);
});
