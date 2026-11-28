// Adversarial review of fields, round two: the use key stops at a shell that bars the hand (server/containers.ts), but
// CMD_STRUCT's STRUCT_USE, which a client sends naming a piece, is judged by reach and sight alone (server/build.ts act).

import { expect, test } from "bun:test";
import { BOX_OPEN, BOX_SELF, CMD_MOVE, CMD_STRUCT } from "../../shared/net/protocol.ts";
import { NO_PIN, STRUCT_USE } from "../../shared/world/upkeep.ts";
import { setDown } from "../fixtures/device-kinds.ts";
import { camp, count, id, put, record, send, survivor } from "../kit/kit.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";

const R = 12;

test("a box just inside a tribe's shell is not opened from outside by naming it", () => {
  const mod = fieldsModule();
  const { h, ada, at } = camp({ host: { modules: [mod.def] }, items: { piece_storage_box: 1 } });
  const ref = setDown(h, ada, "core:piece_storage_box", 0, 4);
  h.host.items.mint(h.host.fixtures.ensure(ref), id("stone"), 10);
  const t = h.world.structs.chunks[Math.floor(ref / 65536)]!, slot = ref & 0xffff;
  const box = { x: t.x[slot]!, y: t.y[slot]!, z: t.z[slot]! };
  // Her tribe's shell, its edge a metre past the box.
  const centre = { x: box.x, y: at.y, z: box.z + R - 1 };
  mod.heard.m!.fields.raise(strangerShell(centre.x, centre.y, centre.z, R, { owner: record(h, ada).team }));
  put(h, ada, { x: at.x + 30, z: at.z });
  h.run(1000);
  // Bob, a stranger, stands outside the shell 2.5 m from the box.
  const bob = survivor(h, "bob", { at: { x: box.x, z: box.z - 2.5 } });
  expect(record(h, bob).team).not.toBe(record(h, ada).team);
  h.run(500);
  const b = h.world.ents, e = h.ent(bob);
  expect(Math.hypot(b.x[e]! - centre.x, b.z[e]! - centre.z)).toBeGreaterThan(R);
  send(h, bob, CMD_STRUCT, (w) => (w.u32(ref), w.u8(STRUCT_USE), w.u16(NO_PIN)));
  const c = h.client(bob)!;
  if (c.open !== 0) send(h, bob, CMD_MOVE, (w) => (w.bits(BOX_OPEN, 1), w.varint(0), w.bits(BOX_SELF, 1), w.varint(10), w.u16(0), w.u16(id("stone"))));
  expect([c.open !== 0, count(h, bob, "stone")]).toEqual([false, 0]);
});
