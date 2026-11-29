// The field feed's bytes: nothing while nothing changes, a change in under 40, and a join with 64 fields under 2 KB.

import { expect, test } from "bun:test";
import type { ClientSession } from "../../client/core/session.ts";
import type { ClientFields } from "../../client/core/fields-late.ts";
import { FIELD_MOST } from "../../shared/sim/fields.ts";
import { camp, survivor } from "../kit/kit.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";

/** Counts the feed bytes a session reads from now: each message's payload and its kind and length bytes. */
function listen(s: ClientSession): { bytes: number; messages: number } {
  const heard = { bytes: 0, messages: 0 };
  const f = s.fields!;
  const read = f.read.bind(f);
  f.read = (bytes) => {
    heard.bytes += bytes.length + 3;
    heard.messages++;
    read(bytes);
  };
  return heard;
}

test("the field feed is silent idle and a change is under 40 bytes", () => {
  const mod = fieldsModule();
  const { h, ada, at } = camp({ host: { modules: [mod.def] } });
  const m = mod.heard.m!;
  const id = m.fields.raise(strangerShell(at.x + 30, at.y, at.z, 12)) as number;
  h.run(500);
  const heard = listen(ada);
  h.run(3000);
  expect(heard.bytes).toBe(0);
  m.fields.resize(id, 20, 1);
  h.run(500);
  expect(heard.messages).toBe(1);
  expect(heard.bytes).toBeLessThan(40);
  const table = (ada.fields as ClientFields).table!;
  expect(table.r1[id]).toBe(20);
});

test("a survivor joining a map of 64 fields is told them in under 2 KB", () => {
  const mod = fieldsModule();
  const { h, at } = camp({ host: { modules: [mod.def] } });
  const m = mod.heard.m!;
  for (let k = 0; k < 64; k++) m.fields.raise(strangerShell(at.x + (k % 8) * 90 - 300, at.y, at.z + Math.floor(k / 8) * 90 - 300, 6 + (k % 22) * 1.5));
  h.run(1000);
  const bea = survivor(h, "bea");
  let bytes = 0;
  const was = bea.fields;
  expect(was).toBeTruthy();
  const table = (bea.fields as ClientFields).table!;
  let rows = 0;
  for (let i = 0; i < FIELD_MOST; i++) rows += table.used[i]!;
  expect(rows).toBe(64);
  // What she was told, written again as the server wrote it for her.
  bytes = h.host.fieldEngine.toldBytes(h.client(bea)!);
  expect(bytes).toBeLessThan(2048);
});
