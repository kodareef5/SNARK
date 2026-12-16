// The floor search and the actual movement keys must agree. A survivor on the third floor of a ruin stood twenty minutes
// against a window's sill, because the open ground his way led to was under it.

import { expect, test } from "bun:test";
import { BURSTS_A_TRIP } from "../../server/led-burst.ts";
import { EE } from "../../server/ee/ee.ts";
import { EE_DEFAULTS } from "../../shared/net/ee.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { suitUp } from "../fixtures/led-suit.ts";
import { floor, walk } from "../fixtures/led-ways.ts";
import type { Harness } from "../fixtures/net.ts";
import { camp, id, record, type Spot } from "../kit/kit.ts";

const QUARTER = 16384, STOREY = 6;

/** A room 12 m square on a floor STOREY metres up round `mid`, under a ceiling, walled but for the south: a sill `sill` metres high, or a wall. */
function ruin(h: Harness, team: number, mid: Spot, sill: number): number {
  const top = h.world.hf.heightAt(mid.x, mid.z) + STOREY, put = (kind: string, x: number, y: number, z: number, yaw = 0) => {
    if (h.world.structs.add(id(kind), x, y, z, yaw, team, 1000) < 0) throw new Error(`no room for a ${kind}`);
  };
  floor(h, team, mid.x, mid.z, 4, STOREY);
  for (const o of [-4.5, -1.5, 1.5, 4.5]) {
    put("wall", mid.x + o, top + 1.5, mid.z + 6);
    put("wall", mid.x - 6, top + 1.5, mid.z + o, QUARTER);
    put("wall", mid.x + 6, top + 1.5, mid.z + o, QUARTER);
    put("wall", mid.x + o, top + sill - 1.5, mid.z - 6);
    for (const q of [-4.5, -1.5, 1.5, 4.5]) put("ceiling_wood", mid.x + o, top + 3 + h.reg.halfY[id("ceiling_wood")]!, mid.z + q);
  }
  return top;
}

/** The survivor in the middle of such a room, sent to the open ground 24 m south of it. */
function held(sill: number, o: { suit?: boolean; leave?: boolean } = {}) {
  const { h, ada, me, at } = camp({ host: { wild: false }, god: false });
  if (o.suit !== false) suitUp(h, ada);
  h.say(ada, "ee call");
  if (o.leave === false) record(h, ada).own(EE).policy = { ...EE_DEFAULTS, suit: false };
  const mid = { x: at.x, z: at.z + 20 }, e = h.ent(ada), ents = h.world.ents, top = ruin(h, me.team, mid, sill);
  ents.setPosition(e, mid.x, top, mid.z);
  h.run(400);
  expect(Math.abs(ents.y[e]! - top)).toBeLessThan(0.05);
  const pushes: boolean[] = [], health = h.host.survival.value(record(h, ada), V_HEALTH);
  h.host.led.onBurst.on((_c, out) => void pushes.push(out));
  const went = walk(h, ada, { x: mid.x, z: mid.z - 24 }, { reach: 1.5, run: true, limit: 120 });
  h.run(500);
  const out = { went, pushes, up: ents.y[e]! > top - 1, hurt: health - h.host.survival.value(record(h, ada), V_HEALTH) };
  h.host.shutdown();
  return out;
}

test("Held behind a window's sill over a drop, he goes out over it in the suit, comes down unhurt and arrives", () => {
  const { went, pushes, up, hurt } = held(0.9);
  expect([went.refused, went.arrived, went.why, up]).toEqual(["", true, "", false]);
  expect(pushes).toEqual([true]);
  expect(hurt).toBeLessThan(1);
  // Includes the search, the climb, a controlled descent and the walk.
  expect(went.seconds).toBeLessThan(25);
});

test("A 60 cm parapet needs a hop, even on foot", () => {
  const { went, up } = held(0.6, { suit: false });
  expect([went.arrived, up]).toEqual([true, false]);
});

test("With no way out of the room the pushes end, and the trip is given up where he stands", () => {
  const { went, pushes, up } = held(3);
  expect([went.arrived, went.fault !== null, up]).toEqual([false, true, true]);
  expect(went.why).not.toBe("the trip did not end");
  expect(pushes.length).toBeLessThanOrEqual(BURSTS_A_TRIP);
  expect(went.seconds).toBeLessThan(90);
});

test("Without the suit, or without leave to use it, he can jump an ordinary sill on foot", () => {
  for (const o of [{ suit: false }, { leave: false }]) {
    const { went, pushes, up } = held(0.9, o);
    expect([went.arrived, up, pushes]).toEqual([true, false, []]);
  }
});
