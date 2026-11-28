// A carried creature and its carrier against a shell: the carrier takes with it what it holds, so it may not carry a
// body across a shell that body does not pass, nor set one down across it.

import { expect, test } from "bun:test";
import { CARRY_DROP, CARRY_PICK_UP, CMD_CARRY, RESULT_OK } from "../../shared/net/protocol.ts";
import { camp, creature, look, pos, record, send, walk } from "../kit/kit.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";

test("a dodo carried at its tribe's shell neither goes in held nor is set down inside", () => {
  const mod = fieldsModule();
  const { h, ada, at } = camp({ host: { modules: [mod.def] }, tribe: "Reds" });
  const R = 8;
  const centre = { x: at.x + R + 3, y: at.y, z: at.z };
  // Her own tribe's shell, which she passes and a wild dodo does not.
  mod.heard.m!.fields.raise(strangerShell(centre.x, centre.y, centre.z, R, { owner: record(h, ada).team }));
  const dodo = creature(h, "dodo", { x: at.x - 1.5, z: at.z });
  h.run(1000);
  look(h, ada, dodo.e);
  expect(send(h, ada, CMD_CARRY, (w) => (w.u8(CARRY_PICK_UP), w.u32(dodo.e)))).toBe(RESULT_OK);
  h.run(300);
  expect(h.host.carry.held(dodo.e)).toBe(true);
  walk(h, ada, { x: centre.x, z: centre.z }, 6);
  const out = (p: { x: number; z: number }): number => Math.hypot(p.x - centre.x, p.z - centre.z);
  expect(out(pos(h, ada))).toBeGreaterThan(R);
  expect(send(h, ada, CMD_CARRY, (w) => (w.u8(CARRY_DROP), w.u32(dodo.e)))).toBe(RESULT_OK);
  h.run(500);
  expect(out(pos(h, dodo.e))).toBeGreaterThan(R);
});
