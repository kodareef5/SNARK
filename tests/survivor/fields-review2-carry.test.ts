// Adversarial review of fields, round two: the use key's reach stops at a shell, but CMD_CARRY's pick up (server/carry.ts
// pickUp) is judged by reach and sight alone.

import { expect, test } from "bun:test";
import { CARRY_PICK_UP, CMD_CARRY } from "../../shared/net/protocol.ts";
import { camp, creature, look, pos, put, send } from "../kit/kit.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";

test("a dodo inside a stranger's shell is not picked up from outside it", () => {
  const mod = fieldsModule();
  const { h, ada, at } = camp({ host: { modules: [mod.def] } });
  const R = 8;
  const dodo = creature(h, "dodo", { x: at.x + 1.6, z: at.z });
  const d = pos(h, dodo.e);
  // The dodo was inside as the shell rose, half a metre in from its edge.
  const centre = { x: d.x + R - 0.5, y: at.y, z: d.z };
  put(h, ada, { x: at.x - 20, z: at.z });
  mod.heard.m!.fields.raise(strangerShell(centre.x, centre.y, centre.z, R));
  h.run(1000);
  put(h, ada, { x: d.x - 1.2, z: d.z });
  h.run(300);
  const me = pos(h, ada);
  expect(Math.hypot(me.x - centre.x, me.z - centre.z)).toBeGreaterThan(R);
  look(h, ada, dodo.e);
  const q = pos(h, dodo.e);
  expect(Math.hypot(q.x - centre.x, q.z - centre.z)).toBeLessThan(R);
  send(h, ada, CMD_CARRY, (w) => (w.u8(CARRY_PICK_UP), w.u32(dodo.e)));
  h.run(300);
  expect(h.host.carry.held(dodo.e)).toBe(false);
});
