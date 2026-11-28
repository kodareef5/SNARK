// When a body last fought another team: marked as a hit lands, read by modules as ticks ago. Friends and wild creatures
// do not count.

import { expect, test } from "bun:test";
import { Fought } from "../../server/fought.ts";
import { camp, survivor, record } from "../kit/kit.ts";
import { listener } from "../fixtures/module.ts";

test("a hit between two teams marks both, and friends and the wild mark nobody", () => {
  let now = 100;
  const f = new Fought(() => now);
  expect(f.ago(1)).toBe(Infinity);
  f.mark(1, 10, 2, 20, 90);
  expect([f.ago(1), f.ago(2)]).toEqual([10, 10]);
  f.mark(3, 10, 4, 10, 95);
  f.mark(5, 10, 6, 0, 95);
  f.mark(7, 0, 8, 20, 95);
  expect([f.ago(3), f.ago(4), f.ago(5), f.ago(6), f.ago(7), f.ago(8)]).toEqual(Array(6).fill(Infinity));
  f.mark(0, 30, 2, 20, 99);
  expect([f.ago(0), f.ago(2)]).toEqual([Infinity, 1]);
  now = 200;
  expect(f.ago(1)).toBe(110);
});

test("a module reads ticks since a survivor fought from the host's clock", () => {
  const ears = listener("ears", []);
  const { h, me } = camp({ host: { modules: [ears.def] } });
  const bo = record(h, survivor(h, "bo"));
  const m = ears.heard.context!;
  expect(m.world.foughtAgo(me.pid)).toBe(Infinity);
  const at = h.world.tick;
  h.host.fought.mark(me.pid, me.team, bo.pid, bo.team, at);
  h.run(120);
  expect(h.world.tick).toBeGreaterThan(at);
  expect([m.world.foughtAgo(me.pid), m.world.foughtAgo(bo.pid)]).toEqual([h.world.tick - at, h.world.tick - at]);
  // Combat tells the clock through its onFought, as a blow between two teams lands.
  h.host.combat.onFought!(bo.pid, bo.team, me.pid, me.team);
  expect(m.world.foughtAgo(bo.pid)).toBe(0);
  h.host.shutdown();
});
