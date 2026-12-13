// The led body and the threats it knows of (server/led.ts, `Led.threats`): its way on foot keeps out of their ranges, a
// trip with no way but through one is refused in words of its own, and no flight comes down in one.

import { expect, test } from "bun:test";
import { LED_UNSAFE } from "../../server/led.ts";
import type { LedThreat } from "../../server/led-route.ts";
import { suitedCamp } from "../fixtures/led-suit.ts";
import { across, house, pen, walk } from "../fixtures/led-ways.ts";
import { camp } from "../kit/kit.ts";

/** The least metres between a body and a threat's middle over a walk: `each` is run every tick of it. */
function nearest(ents: { x: Float32Array | number[]; z: Float32Array | number[] }, e: number, t: LedThreat): { least: number; each: () => void } {
  const out = { least: Infinity, each: () => void (out.least = Math.min(out.least, Math.hypot(ents.x[e]! - t.x, ents.z[e]! - t.z))) };
  return out;
}

test("A threat's range on his straight line is gone round over the open ground beside it", () => {
  const { h, ada, at } = camp({ host: { wild: false } });
  try {
    const e = h.ent(ada), ents = h.world.ents, threat = { x: at.x + 1, z: at.z + 20, radius: 8 }, to = { x: at.x, z: at.z + 40 };
    h.host.led.threats = () => [threat];
    const far = nearest(ents, e, threat);
    const went = walk(h, ada, to, { fly: false, run: true, reach: 1, each: far.each });
    expect([went.refused, went.arrived, went.why, went.stopped]).toEqual(["", true, "", -1]);
    // The search's cells are a metre wide: he keeps the range but for half of one.
    expect(far.least).toBeGreaterThan(threat.radius - 0.75);
    // 46 m round it at a run of 7.2 m a second, where the straight line is 40 m.
    expect(went.seconds).toBeLessThan(8.5);
    // With no threat he walks the line through where it stood.
    h.host.led.threats = () => [];
    const back = nearest(ents, e, threat);
    expect(walk(h, ada, { x: at.x, z: at.z }, { fly: false, run: true, reach: 1, each: back.each }).arrived).toBe(true);
    expect(back.least).toBeLessThan(3);
  } finally {
    h.host.shutdown();
  }
});

test("A range that fills the only gap refuses the trip in the same call, in words of its own", () => {
  const { h, ada, at } = camp({ host: { wild: false } });
  try {
    // He is in a walled room whose one way out is a gap 6 m wide in its north wall.
    pen(h, at.x, at.z);
    const c = h.client(ada)!, to = { x: at.x, z: at.z + 30 }, threat = { x: at.x, z: at.z + 15, radius: 6 };
    h.host.led.threats = () => [threat];
    const tick = h.world.tick, held = walk(h, ada, to, { fly: false, reach: 1 });
    expect([held.refused, held.fault, h.world.tick - tick]).toEqual([LED_UNSAFE, { code: "unsafe", x: threat.x, z: threat.z }, 0]);
    expect(h.host.led.reachable(c, to.x, NaN, to.z, 1)).toBe(false);
    // A place inside a range is refused so too, however near he is to it.
    const inside = walk(h, ada, { x: at.x + 2, z: at.z + 12 }, { fly: false, reach: 1 });
    expect([inside.refused, inside.fault?.code]).toEqual([LED_UNSAFE, "unsafe"]);
    // With the threat gone the same trip goes through the gap; with the gap walled it has no way, and says that.
    h.host.led.threats = null;
    expect(h.host.led.reachable(c, to.x, NaN, to.z, 1)).toBe(true);
    across(h, at.x, at.z + 15, 6);
    h.run(100);
    h.host.led.threats = () => [{ ...threat, z: at.z - 40 }];
    const walled = walk(h, ada, to, { fly: false, reach: 1 });
    expect([walled.refused, walled.fault?.code]).toEqual(["he found no way there", "unreachable"]);
  } finally {
    h.host.shutdown();
  }
});

test("An escape may reach shelter inside a range only when it leads outward", () => {
  const { h, ada, at } = camp({ host: { wild: false } });
  try {
    const behind = { x: at.x, z: at.z - 4, radius: 24 }, shelter = { x: at.x, z: at.z + 9 };
    const escape = { fly: false, reach: 1, urgent: true };
    h.host.led.threats = () => [behind];
    expect(walk(h, ada, shelter, { ...escape, urgent: false }).refused).toBe(LED_UNSAFE);
    expect(walk(h, ada, { x: at.x, z: at.z - 2 }, escape).refused).toBe(LED_UNSAFE);
    h.host.led.threats = () => [behind, { ...shelter, radius: 4 }];
    expect(walk(h, ada, shelter, escape).refused).toBe(LED_UNSAFE);
    h.host.led.threats = () => [behind];
    expect(walk(h, ada, shelter, escape).arrived).toBe(true);
  } finally {
    h.host.shutdown();
  }
});

test("Inside a range he leaves it by the side away from its middle, and goes round it", () => {
  const { h, ada, at } = camp({ host: { wild: false } });
  try {
    // The threat is 4 m north of him and the place 30 m north: the straight line is through its middle.
    const e = h.ent(ada), ents = h.world.ents, threat = { x: at.x, z: at.z + 4, radius: 12 }, to = { x: at.x, z: at.z + 30 };
    h.host.led.threats = () => [threat];
    const far = nearest(ents, e, threat);
    const went = walk(h, ada, to, { fly: false, run: true, reach: 1, each: far.each });
    expect([went.refused, went.arrived, went.why]).toEqual(["", true, ""]);
    // He began 4 m from it and was never nearer by more than the metre left open behind him.
    expect(far.least).toBeGreaterThan(3);
    expect(went.seconds).toBeLessThan(11);
  } finally {
    h.host.shutdown();
  }
});

test("A range that comes onto his way sends him by another; with none left the trip ends in those words", () => {
  const { h, ada, at } = camp({ host: { wild: false } });
  try {
    const e = h.ent(ada), ents = h.world.ents, c = h.client(ada)!, to = { x: at.x, z: at.z + 40 };
    const threat = { x: at.x, z: at.z + 24, radius: 8 };
    let list: LedThreat[] = [];
    h.host.led.threats = () => list;
    const far = nearest(ents, e, threat);
    // A second after he sets off the threat is on the line ahead of him.
    const went = walk(h, ada, to, { fly: false, reach: 1, each: far.each, after: [30, () => void (list = [threat])] });
    expect([went.refused, went.arrived, went.why]).toEqual(["", true, ""]);
    expect(far.least).toBeGreaterThan(threat.radius - 0.75);
    // Back south, from a walled room whose one way out is a gap: the threat comes to stand in the gap.
    list = [];
    pen(h, at.x, at.z);
    expect(h.host.led.take(c)).toBe("");
    const gap = { x: at.x, z: at.z + 15, radius: 6 };
    const ended = walk(h, ada, { x: at.x, z: at.z }, { fly: false, reach: 1, limit: 20, after: [30, () => void (list = [gap])] });
    expect([ended.refused, ended.arrived, ended.why, ended.fault]).toEqual(["", false, LED_UNSAFE, { code: "unsafe", x: gap.x, z: gap.z }]);
    // He is told within a second of its coming, and stands outside it.
    expect(ended.seconds).toBeLessThan(2.2);
    expect(Math.hypot(ents.x[e]! - gap.x, ents.z[e]! - gap.z)).toBeGreaterThan(gap.radius - 0.75);
  } finally {
    h.host.shutdown();
  }
});

test("A flight comes down outside a range that covers the open ground beside his house", () => {
  const { h, ada, me, at } = suitedCamp();
  try {
    const e = h.ent(ada), ents = h.world.ents, mid = { x: at.x, z: at.z + 70 }, built = house(h, me.team, mid.x, mid.z);
    // He comes from the south, where the house's gap is and where he would land. The range covers that side, not the house.
    const threat = { x: mid.x - 14, z: mid.z - 8, radius: 11 };
    h.host.led.threats = () => [threat];
    let landed = Infinity, was = false;
    const went = walk(h, ada, mid, { fly: true, run: true, reach: 5, limit: 60, each: () => {
      const flying = h.host.led.flying(h.client(ada)!);
      if (was && !flying) landed = Math.hypot(ents.x[e]! - threat.x, ents.z[e]! - threat.z);
      was = flying;
    } });
    expect([went.refused, went.arrived, went.flew]).toEqual(["", true, true]);
    expect(landed).toBeGreaterThan(threat.radius);
    expect(ents.y[e]!).toBeLessThan(built.floor + 0.1);
  } finally {
    h.host.shutdown();
  }
});
