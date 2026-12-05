// The tek workstation's chair used over and over: sitting down and getting up from either end of the desk and from
// behind it, a turned desk, and a long spell at the keys and the mouse.

import { expect } from "bun:test";
import { STRUCT_USE } from "../../shared/world/upkeep.ts";
import { EXIT, IDLE, MOUSE, TYPE, beside, deskAt, offSeat, seated, until, use } from "../fixtures/desk-seat.ts";
import { artTest } from "../fixtures/needs-art.ts";

artTest("six times down and up, from either end of the desk and from behind it, she sits on the seat and stands beside it", () => {
  const made = seated(["ada"]);
  const { h, sessions: [ada], at } = made, e = h.ent(ada!), c = h.client(ada!)!;
  const ref = deskAt(made, ada!, at.x, at.z + 6);
  for (const [dx, dz] of [[2, 0], [-2, 0], [0, -1.6], [2, 1.5], [-2, 1.5], [0, 2.5]] as const) {
    // From wherever she stood up, the box shut, she goes round to it and opens it.
    if (c.open !== 0) expect(use(h, ada!, ref, STRUCT_USE, dx, dz)).toBe(0);
    expect(use(h, ada!, ref, STRUCT_USE, dx, dz)).toBe(0);
    expect(until(h, e, IDLE, 12000)).toBe(true);
    h.run(300);
    expect(offSeat(h, ref, e)).toBeLessThan(0.01);
    h.pilots[0]!.moveX = 127;
    h.run(200);
    h.pilots[0]!.moveX = 0;
    expect(until(h, e, EXIT, 1000)).toBe(true);
    h.run(4000);
    expect([h.host.rest.deskOf(c), h.host.emotes.playingOf(e), beside(h, ref, e)]).toEqual([-1, 0, true]);
  }
  h.host.shutdown();
});

artTest("a minute of typing and the mouse turns her hands a second at a time at least, and never moves her", () => {
  const made = seated(["ada"]);
  const { h, sessions: [ada], at } = made, e = h.ent(ada!), c = h.client(ada!)!, ents = h.world.ents;
  const ref = deskAt(made, ada!, at.x, at.z + 6);
  expect(use(h, ada!, ref)).toBe(0);
  expect(until(h, e, IDLE)).toBe(true);
  h.run(1000);
  const still = [ents.x[e]!, ents.y[e]!, ents.z[e]!];
  let held = h.host.emotes.playingOf(e), since = -1, shortest = Infinity;
  const seen = new Set<number>();
  for (let k = 0; k < 1800; k++) {
    // Commands come in bursts: a run of typing, a run on the mouse, now and then a pause.
    const phase = Math.floor(k / 140) % 3;
    if (k % 11 === 0 && phase < 2) h.host.rest.deskActivity(c, phase === 0 ? "type" : "mouse");
    const tick = h.world.tick;
    h.run(1000 / 30);
    if (h.world.tick === tick) continue;
    const n = h.host.emotes.playingOf(e);
    seen.add(n);
    if (n !== held) {
      // How long each hold lasted, from the first that began here.
      if (since >= 0) shortest = Math.min(shortest, h.world.tick - since);
      held = n;
      since = h.world.tick;
    }
    expect([ents.x[e]!, ents.y[e]!, ents.z[e]!]).toEqual(still);
  }
  expect([...seen].sort()).toEqual([IDLE, TYPE, MOUSE].sort());
  expect(shortest).toBeGreaterThanOrEqual(30);
  expect(offSeat(h, ref, e)).toBeLessThan(0.01);
  h.host.shutdown();
});
