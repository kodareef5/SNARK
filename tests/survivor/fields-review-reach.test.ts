// Adversarial review of fields: the use key (server/containers.ts target) finds what a survivor looks at within reach
// and never asks the shells, so a stranger outside a dome opens what lies just inside it.

import { expect, test } from "bun:test";
import { BOX_OPEN, BOX_SELF, CMD_DROP, CMD_MOVE } from "../../shared/net/protocol.ts";
import { BTN_USE } from "../../shared/sim/character.ts";
import { camp, count, id, look, pos, press, put, record, send, survivor, tame, until, use, walk } from "../kit/kit.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";

const R = 12;

test("a bag lying inside a stranger's shell is not opened from outside it", () => {
  const mod = fieldsModule();
  const { h, ada, at } = camp({ host: { modules: [mod.def] }, items: { stone: 5 } });
  const centre = { x: at.x + R + 1.5, y: at.y, z: at.z };
  // Ada stands half a metre inside where the shell will be, facing its middle, and drops her stones there.
  put(h, ada, { x: centre.x - R + 0.5, z: centre.z });
  look(h, ada, { x: centre.x, z: centre.z });
  const slot = ada.inventory!.item.indexOf(id("stone"));
  expect(send(h, ada, CMD_DROP, (w) => (w.varint(slot), w.u16(0), w.u16(id("stone"))))).toBe(0);
  h.run(500);
  const bag = [...h.host.records.byPid.values()].find((r) => r.kind === h.reg.index.get("core:bag"))!;
  expect(bag).toBeDefined();
  const e = h.host.records.entOf.get(bag.pid)!;
  const b = pos(h, e);
  expect(Math.hypot(b.x - centre.x, b.z - centre.z)).toBeLessThan(R - 1);
  put(h, ada, { x: at.x - 20, z: at.z });
  mod.heard.m!.fields.raise(strangerShell(centre.x, centre.y, centre.z, R));
  h.run(1000);
  // Bob, of no tribe the shell passes, walks up to it from outside and presses use on the bag.
  const bob = survivor(h, "bob", { at: { x: centre.x - R - 0.6, z: centre.z } });
  expect(record(h, bob).team).not.toBe(7);
  expect(Math.hypot(pos(h, bob).x - centre.x, pos(h, bob).z - centre.z)).toBeGreaterThan(R);
  look(h, bob, { x: b.x, y: b.y + 0.1, z: b.z });
  const c = h.client(bob)!;
  expect(count(h, bob, "stone")).toBe(0);
  press(h, bob, BTN_USE);
  // And takes the stones into his own pockets, if it opened.
  if (c.open === bag.pid) send(h, bob, CMD_MOVE, (w) => (w.bits(BOX_OPEN, 1), w.varint(0), w.bits(BOX_SELF, 1), w.varint(10), w.u16(0), w.u16(id("stone"))));
  expect([c.open === bag.pid, count(h, bob, "stone")]).toEqual([false, 0]);
});

test("a tame standing inside a stranger's shell is not mounted from outside it", () => {
  const mod = fieldsModule();
  const { h, ada, at } = camp({ host: { modules: [mod.def] }, god: true });
  // Her own raptor, 3 m ahead of her, was inside the shell as it rose.
  const mine = tame(h, ada, "raptor", { at: { x: at.x + 3, z: at.z }, saddled: true });
  const r0 = pos(h, mine.e);
  const centre = { x: r0.x + R - 1.2, y: at.y + 1, z: r0.z };
  mod.heard.m!.fields.raise(strangerShell(centre.x, centre.y, centre.z, R));
  h.run(1000);
  const out = (s: { x: number; z: number }): number => Math.hypot(s.x - centre.x, s.z - centre.z);
  expect(out(pos(h, ada))).toBeGreaterThan(R);
  expect(out(pos(h, mine.e))).toBeLessThan(R);
  // She presses use on it from outside, and if she is up, gets down again.
  use(h, ada, mine.e);
  if (until(h, () => ada.driving === mine.e, 3)) {
    press(h, ada, BTN_USE);
    until(h, () => ada.driving === -1, 3);
    h.run(500);
  }
  expect(ada.driving).toBe(-1);
  // Then she walks for the middle.
  walk(h, ada, { x: centre.x, z: centre.z }, 4);
  expect(out(pos(h, ada))).toBeGreaterThan(R);
});
