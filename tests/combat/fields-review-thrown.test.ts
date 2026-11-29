// Adversarial review of fields: a thing thrown from the hand (server/loose.ts) flies as a loose body and strikes the
// first body it meets, and nothing on its way asks the shells.

import { expect, test } from "bun:test";
import { CMD_THROW } from "../../shared/net/protocol.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { camp, id, pilot, pos, put, record, send, survivor } from "../kit/kit.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";

test("a pistol thrown from outside a stranger's shell does not strike a survivor inside it", () => {
  const mod = fieldsModule();
  const { h, ada, at } = camp({ host: { modules: [mod.def] }, items: { pistol: 1 } });
  const bo = survivor(h, "bo", { at: { x: at.x, z: at.z + 4 } });
  const b = pos(h, bo);
  // A dome of 2.5 m round bo; ada 4 m behind, outside it.
  mod.heard.m!.fields.raise(strangerShell(b.x, b.y, b.z, 2.5));
  put(h, ada, { x: b.x, z: b.z - 4 });
  takeInHand(h, ada, id("pistol"));
  const p = pilot(h, ada);
  [p.yaw, p.pitch] = [0, -0.05];
  h.run(1000);
  expect(record(h, ada).team).not.toBe(7);
  const health = (): number => h.host.survival.value(record(h, bo), V_HEALTH);
  const before = health();
  send(h, ada, CMD_THROW);
  h.run(3000);
  expect([h.host.loose.stats.struck, health()]).toEqual([0, before]);
});
