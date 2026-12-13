// The field feed's bytes: nothing while nothing changes, a change in under 40, and a join with 64 fields under 2 KB. Which
// rows a session follows: those within 2 km of its body and in the square its sky eye looks at, and no others.

import { expect, test } from "bun:test";
import type { ClientSession } from "../../client/core/session.ts";
import type { ClientFields } from "../../client/core/fields-late.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { FIELD_DRY, FIELD_HIDDEN } from "../../shared/sim/field-flags.ts";
import { FIELD_CHARGING, FIELD_DOWN, FIELD_MOST, FIELD_UP } from "../../shared/sim/fields.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { camp, survivor } from "../kit/kit.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";
import { flatMap } from "../fixtures/map.ts";
import { HOME, eyeCamp, lookAt, type EyeCamp } from "../fixtures/sky-eye.ts";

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

test("a charge keeps its deadline across a resize, a setting edit and a late join", () => {
  const mod = fieldsModule();
  const { h, ada, at } = camp({ host: { modules: [mod.def] } });
  const fields = mod.heard.m!.fields;
  const id = fields.raise(strangerShell(at.x + 30, at.y, at.z, 12, { device: 3, charge: 5 })) as number;
  h.run(500);
  const t = (ada.fields as ClientFields).table!;
  const deadline = t.since[id]! + 5 * TICK_RATE;
  expect(t.state[id]).toBe(FIELD_CHARGING);
  expect(t.chargeUntil[id]).toBe(deadline);
  const heard = listen(ada);
  h.run(750);
  expect(heard.messages).toBe(0);
  fields.set(id, { charge: 60 });
  fields.resize(id, 20, 0);
  h.run(500);
  const late = (survivor(h, "bea").fields as ClientFields).table!;
  expect(late.chargeTicks[id]).toBe(5 * TICK_RATE);
  expect(late.chargeUntil[id]).toBe(deadline);
  expect(t.chargeUntil[id]).toBe(deadline);
  expect(late.solid(id, deadline)).toBe(false);
  h.run(4000);
  expect(t.state[id]).toBe(FIELD_UP);
  expect(t.chargeTicks[id]).toBe(0);
  expect(t.chargeUntil[id]).toBe(0);
});

test("the field feed omits hidden devices' timers and forgets a removed charge", () => {
  const mod = fieldsModule();
  const { h, ada, at } = camp({ host: { modules: [mod.def] } });
  const fields = mod.heard.m!.fields;
  const id = fields.raise(strangerShell(at.x, at.y, at.z, 12, { device: 3, charge: 300, flags: FIELD_HIDDEN })) as number;
  const other = fields.raise(strangerShell(at.x + 10, at.y, at.z, 12, { device: 4, charge: 300 })) as number;
  h.run(500);
  const t = (ada.fields as ClientFields).table!;
  expect(t.chargeTicks[id]).toBe(0);
  expect(t.chargeUntil[id]).toBe(0);
  expect(t.chargeTicks[other]).toBe(300 * TICK_RATE);
  fields.remove(other);
  h.run(500);
  expect(t.chargeUntil[other]).toBe(0);
});

test("a dry shell's flag reaches the session, whose water ends where the server's does", () => {
  const mod = fieldsModule();
  const { h, ada, at } = camp({ host: { modules: [mod.def] } });
  const m = mod.heard.m!;
  const id = m.fields.raise(strangerShell(at.x + 30, at.y, at.z, 12, { flags: FIELD_DRY })) as number;
  h.run(500);
  const table = (ada.fields as ClientFields).table!;
  expect(table.flags[id]! & FIELD_DRY).toBe(FIELD_DRY);
  const tick = h.world.tick, server = h.host.fieldEngine.table;
  for (const y of [at.y - 20, at.y - 5, at.y, at.y + 5, at.y + 20]) expect(table.waterTop(at.x + 32, y, at.z, 1000, tick)).toBe(server.waterTop(at.x + 32, y, at.z, 1000, tick));
  expect(ada.world!.hf.dry).toBe(table);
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

// A 4 km map: the founder's body in its corner, the Blues' shields 2.5 km and more from her.
let big: EyeCamp | null = null;
const wide = (): EyeCamp => (big ??= eyeCamp({ place: { map: writeMap(flatMap(64)), at: () => HOME }, bob: { x: 3000, z: 3000 } }));

/** The state of row `id` in `s`'s table, or -1 where it holds no such row. */
const rowOf = (s: ClientSession, id: number): number => {
  const t = (s.fields as ClientFields).table!;
  return t.used[id] === 0 ? -1 : t.state[id]!;
};

test("an eye that pans past a stranger's shield and away hears nothing of it after", () => {
  const c = wide();
  const { h, ada } = c;
  const m = c.fields.m!;
  const id = m.fields.raise(strangerShell(3000, 1, 3400, 12, { owner: c.blues })) as number;
  h.run(1500);
  expect(rowOf(ada, id)).toBe(-1);
  lookAt(c, 3000, 3400);
  expect(rowOf(ada, id)).toBe(FIELD_UP);
  lookAt(c, 3000, 2400);
  h.run(1500);
  expect(rowOf(ada, id)).toBe(-1);
  const told = h.host.fieldEngine.toldBytes(c.me);
  m.fields.lower(id, 1);
  h.run(1500);
  m.fields.respawn(id, 0);
  h.run(3000);
  expect(m.fields.view(id)!.state).toBe("up");
  expect([h.host.fieldEngine.toldBytes(c.me) - told, rowOf(ada, id)]).toEqual([0, -1]);
  c.eye(ada, 0, 0, 0);
  m.fields.remove(id);
  h.run(500);
});

test("a body within 2 km hears every change; one walked out and back gets it as it stands", () => {
  const c = wide();
  const { h, bob } = c;
  const m = c.fields.m!;
  const id = m.fields.raise(strangerShell(3000, 1, 1600, 12, { owner: 7 })) as number;
  h.say(bob, "tp 3000 3000");
  h.run(1500);
  const heard = listen(bob);
  for (const [act, want] of [[() => m.fields.lower(id, 1), FIELD_DOWN], [() => m.fields.respawn(id, 0), FIELD_UP]] as const) {
    act();
    h.run(3000);
    expect(rowOf(bob, id)).toBe(want);
  }
  expect(heard.messages).toBeGreaterThanOrEqual(2);
  // Out past 2 km and the slack: the row is forgotten, and a change there is not told.
  h.say(bob, "tp 3000 3990");
  h.run(1500);
  expect(rowOf(bob, id)).toBe(-1);
  const away = heard.bytes;
  m.fields.lower(id, 1);
  h.run(1500);
  expect(heard.bytes).toBe(away);
  h.say(bob, "tp 3000 3000");
  h.run(1500);
  expect(rowOf(bob, id)).toBe(FIELD_DOWN);
  m.fields.remove(id);
  h.run(500);
});
