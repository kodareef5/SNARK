// A led body's way on foot (server/led-route.ts LedWays): through doors that open for it and over floors built above the
// ground, and a trip with no way refused before it sets out, with the fault that says why (server/led.ts).

import { expect, test } from "bun:test";
import { LED_HEIGHT } from "../../server/led.ts";
import { LedWays, WAY_FOUND } from "../../server/led-route.ts";
import { ground, walls } from "../fixtures/led-suit.ts";
import type { Harness } from "../fixtures/net.ts";
import { hut } from "../fixtures/wood-run.ts";
import { camp, id, pos, put, record, survivor } from "../kit/kit.ts";

const NO_WAY = "he found no way there";

/** A floor of foundations `n` by `n` with its middle at (x, z) and its top `top` metres over the ground. */
function floor(h: Harness, team: number, x: number, z: number, n: number, top: number): void {
  const kind = id("foundation_wood"), half = h.reg.halfY[kind]!;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) h.world.structs.add(kind, x + 3 * (i - (n - 1) / 2), top - half, z + 3 * (j - (n - 1) / 2), 0, team, 1000);
}

test("A place walled in with no door is refused at once, and he does not walk", () => {
  const { h, ada, at } = camp({ place: ground(walls(80, 6, 1)), host: { wild: false } });
  try {
    const c = h.client(ada)!, lead = h.host.led;
    expect(lead.take(c)).toBe("");
    expect(lead.reachable(c, 128, NaN, 80, 1.5)).toBe(false);
    expect(lead.go(c, 128, NaN, 80, { fly: false })).toBe(NO_WAY);
    expect(lead.fault(c)).toEqual({ code: "unreachable", x: 128, z: 80 });
    h.run(1000);
    expect(Math.hypot(pos(h, ada).x - at.x, pos(h, ada).z - at.z)).toBeLessThan(0.1);
    // A place beside the walls has a way, and setting off for it clears the fault.
    expect(lead.reachable(c, 136, NaN, 80, 1.5)).toBe(true);
    expect(lead.go(c, 136, NaN, 80, { fly: false })).toBe("");
    expect(lead.fault(c)).toBeNull();
  } finally {
    h.host.shutdown();
  }
});

test("Another tribe's door bars the way and the fault names it; his own door does not", () => {
  const { h, ada, me, at } = camp({ host: { wild: false } });
  try {
    const bob = survivor(h, "bob", { at: { x: at.x + 40, z: at.z + 40 } });
    const theirs = hut(h, record(h, bob).team, { x: at.x, z: at.z + 12 });
    const own = hut(h, me.team, { x: at.x + 20, z: at.z + 12 });
    const c = h.client(ada)!, lead = h.host.led;
    expect(lead.take(c)).toBe("");
    expect(lead.reachable(c, at.x, NaN, at.z + 12, 1.5)).toBe(false);
    expect(lead.go(c, at.x, NaN, at.z + 12, { fly: false })).toBe(`${NO_WAY}: a door on the way is not yours to open`);
    expect(lead.fault(c)).toEqual({ code: "barred", x: at.x - 1.5, z: at.z + 9, door: theirs.door });
    expect(lead.reachable(c, at.x + 20, NaN, at.z + 12, 1.5)).toBe(true);
    // The way into his own hut names its door, once, part of the way along.
    const ways = new LedWays(h.world, h.host.build, LED_HEIGHT);
    expect(ways.plan(c, c.ent, at.x + 20, NaN, at.z + 12, 1.5)).toBe(WAY_FOUND);
    expect(ways.doors).toEqual([own.door]);
    expect(ways.doorAt[0]).toBeGreaterThan(18);
  } finally {
    h.host.shutdown();
  }
});

test("A floor a metre up is part of the way; one two metres up needs a slope", () => {
  const { h, ada, me, at } = camp({ host: { wild: false } });
  try {
    const c = h.client(ada)!, lead = h.host.led;
    floor(h, me.team, at.x, at.z + 12, 2, 1);
    floor(h, me.team, at.x + 20, at.z + 12, 2, 2);
    h.run(100);
    expect(lead.take(c)).toBe("");
    expect(lead.reachable(c, at.x, 1, at.z + 12, 1)).toBe(true);
    expect(lead.reachable(c, at.x + 20, 2, at.z + 12, 1)).toBe(false);
    // A height given as the ground's under the floor is taken as the floor's.
    expect(lead.go(c, at.x, 0, at.z + 12, { fly: false })).toBe("");
    // A roof piece laid as a slope from the ground to the high floor's edge.
    const roof = id("roof_wood");
    h.world.structs.add(roof, at.x + 20, h.reg.halfY[roof]!, at.z + 7.5, 0, me.team, 1000);
    h.run(100);
    put(h, ada, { x: at.x + 20, z: at.z });
    expect(lead.take(c)).toBe("");
    expect(lead.reachable(c, at.x + 20, 2, at.z + 12, 1)).toBe(true);
  } finally {
    h.host.shutdown();
  }
});

test("A search for a way is bounded: a far place, a wood of walls, a sealed place", () => {
  const maze = [...walls(80, 6, 1), ...walls(70, 30, 1).filter((_, i) => i % 3 !== 0)];
  const { h, ada } = camp({ place: ground(maze), host: { wild: false } });
  try {
    const c = h.client(ada)!, ways = new LedWays(h.world, h.host.build, LED_HEIGHT);
    const cost = (x: number, z: number): number => {
      const was = ways.cells;
      ways.plan(c, c.ent, x, NaN, z, 1.5);
      return ways.cells - was;
    };
    // Sealed: the place's own pocket, then a short look from outside, with every door open and with his own.
    expect(cost(128, 80)).toBeLessThan(2500);
    // Open ground 90 m off, and a place past broken walls.
    expect(cost(128, 130)).toBeLessThan(1500);
    expect(cost(140, 70)).toBeLessThan(6500);
  } finally {
    h.host.shutdown();
  }
});
