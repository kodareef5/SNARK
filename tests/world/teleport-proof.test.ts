// The teleport's proof: the far pad is proved clear before anyone moves, units move whole, those that cannot go stay and
// are named, and nothing is lost on a raised pad nobody is near or across a restart.

import { expect, test } from "bun:test";
import { takeTeleports } from "../../client/core/teleport/told.ts";
import { CARRY_PICK_UP, CMD_CARRY, RESULT_OK } from "../../shared/net/protocol.ts";
import { TP_BEGIN, TP_CANCEL } from "../../shared/net/teleport.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { clearing, creature, look, put, record, pos, restart, ride, send, survivor, tame, until } from "../kit/kit.ts";
import { flatMap } from "../fixtures/map.ts";
import { setDown } from "../fixtures/device-kinds.ts";
import { device, goTo, onPad, pad, padCamp, stand } from "../fixtures/teleport.ts";

test("a survivor on a pad arrives on the far pad at the tick the begin named", () => {
  const { h, ada, at } = padCamp();
  const a = pad(h, ada, at);
  const b = pad(h, ada, { x: at.x + 60, z: at.z });
  stand(h, ada, a, 2, 1);
  takeTeleports(ada);
  expect(goTo(h, ada, a)).toBe(RESULT_OK);
  const begin = takeTeleports(ada).find((m) => m.op === TP_BEGIN)!;
  expect(begin.charge).toBe(120);
  expect(until(h, () => h.world.tick >= begin.at - 1, 10)).toBe(true);
  expect(pos(h, ada).x).toBeLessThan(at.x + 5);
  expect(until(h, () => h.world.tick >= begin.at, 1)).toBe(true);
  const far = onPad(h, b, 2, 1);
  expect(Math.hypot(pos(h, ada).x - far.x, pos(h, ada).z - far.z)).toBeLessThan(0.01);
  expect(pos(h, ada).y).toBeCloseTo(far.y, 2);
  h.run(1000);
  expect(Math.hypot(ada.own.x - far.x, ada.own.z - far.z)).toBeLessThan(0.5);
});

test("a wall in the far pad's cylinder refuses the teleport before anyone moves", () => {
  const { h, ada, at } = padCamp();
  const a = pad(h, ada, at);
  const b = pad(h, ada, { x: at.x + 60, z: at.z });
  // An admin's hand sets what no build may: a wall on the far pad.
  stand(h, ada, b, 0, 0);
  expect(h.say(ada, "place wall")[0]).toContain("placed");
  stand(h, ada, a);
  expect(goTo(h, ada, a)).toBe(RESULT_OK);
  h.run(5000);
  expect(h.host.teleports.begun).toBe(0);
  expect(ada.log.map((l) => l.text)).toContain("Something is built on the far pad.");
  expect(pos(h, ada).x).toBeLessThan(at.x + 5);
});

test("nothing may be built in a pad's cylinder, by its owner either", () => {
  const { h, ada, at } = padCamp({ items: { piece_mortar: 1, piece_foundation_wood: 1 } });
  const a = pad(h, ada, at);
  // On the deck a piece meets the pad itself; a foundation raised a metre over its south rim clears the deck and is in the cylinder.
  put(h, ada, { x: at.x + 6.2, z: at.z + 9.6 + 3 });
  expect(() => setDown(h, ada, "core:piece_mortar", 0, -3)).toThrow("code 16");
  put(h, ada, { x: at.x, z: at.z - 16 });
  expect(() => setDown(h, ada, "core:piece_foundation_wood", 0, 3, -1, 8)).toThrow("code 3");
  expect(ada.log.map((l) => l.text)).toContain("Nothing may be built on a teleporter's pad.");
  expect(device(h, a).hp).toBe(15000);
});

test("a rex wholly on the pad goes, and one with its head past the rim stays", () => {
  const { h, ada, at } = padCamp();
  const a = pad(h, ada, at);
  const b = pad(h, ada, { x: at.x + 60, z: at.z });
  stand(h, ada, a, 0, -6);
  const inside = tame(h, ada, "rex", { at: onPad(h, a, 4, 3) });
  const over = tame(h, ada, "rex", { at: onPad(h, a, -10.5, 0) });
  expect(goTo(h, ada, a)).toBe(RESULT_OK);
  h.run(4500);
  expect(h.host.teleports.moved).toBe(1);
  const far = onPad(h, b);
  expect(Math.hypot(pos(h, inside.e).x - far.x - 4, pos(h, inside.e).z - far.z - 3)).toBeLessThan(0.01);
  expect(pos(h, over.e).x).toBeLessThan(at.x);
});

test("the ring is the gather's edge: a survivor just inside it goes, one whose feet cross it stays", () => {
  const { h, ada, at } = padCamp({ tribe: "Ring" });
  const a = pad(h, ada, at);
  const b = pad(h, ada, { x: at.x + 60, z: at.z });
  put(h, ada, { x: at.x, z: at.z - 15 });
  const eve = survivor(h, "eve", { tribe: "Ring", at: { x: at.x + 1, z: at.z - 15 } });
  const joe = survivor(h, "joe", { tribe: "Ring", at: { x: at.x - 1, z: at.z - 15 } });
  // A survivor's footprint is 0.4 m about its middle: eve's reaches 11.95 m out, joe's 12.15.
  stand(h, ada, a, 0, 0);
  stand(h, eve, a, -11.55, 0);
  stand(h, joe, a, 0, 11.75);
  expect(goTo(h, ada, a)).toBe(RESULT_OK);
  h.run(4500);
  const far = onPad(h, b);
  expect(Math.hypot(pos(h, eve).x - far.x + 11.55, pos(h, eve).z - far.z)).toBeLessThan(0.01);
  expect(Math.hypot(pos(h, joe).x - at.x, pos(h, joe).z - at.z - 11.75)).toBeLessThan(0.5);
});

test("a mount goes with its rider and a carried dodo with its carrier", () => {
  const { h, ada, at } = padCamp({ tribe: "Pads" });
  const a = pad(h, ada, at);
  const b = pad(h, ada, { x: at.x + 60, z: at.z });
  const bob = survivor(h, "bob", { at: { x: at.x + 61, z: at.z - 14 }, tribe: "Pads" });
  stand(h, ada, a, 0, -6);
  const raptor = tame(h, ada, "raptor", { at: onPad(h, a, 0, -3), saddled: true });
  ride(h, ada, raptor.e);
  stand(h, bob, a, 5, 0);
  const dodo = creature(h, "dodo", onPad(h, a, 5, 2));
  look(h, bob, dodo.e);
  expect(send(h, bob, CMD_CARRY, (w) => (w.u8(CARRY_PICK_UP), w.u32(dodo.e)))).toBe(RESULT_OK);
  h.run(300);
  expect(h.host.carry.held(dodo.e)).toBe(true);
  expect(goTo(h, ada, a)).toBe(RESULT_OK);
  h.run(4500);
  const far = onPad(h, b);
  expect(h.host.teleports.last.went).toBe(4);
  expect(ada.driving).toBe(raptor.e);
  expect(Math.hypot(pos(h, raptor.e).x - far.x, pos(h, raptor.e).z - far.z + 3)).toBeLessThan(0.01);
  expect(h.host.carry.held(dodo.e)).toBe(true);
  expect(Math.hypot(pos(h, dodo.e).x - pos(h, bob).x, pos(h, dodo.e).z - pos(h, bob).z)).toBeLessThan(2);
  expect(pos(h, bob).x).toBeGreaterThan(at.x + 55);
});

test("a unit with no room at the far pad stays and is named", () => {
  const { h, ada, at } = padCamp();
  const a = pad(h, ada, at);
  const b = pad(h, ada, { x: at.x + 60, z: at.z });
  stand(h, ada, a);
  const rex = tame(h, ada, "rex", { at: onPad(h, a, 5, 0) });
  // Wild dodos crowd the far pad round its middle, where ada still fits.
  for (let k = 0; k < 28; k++) {
    const ring = k < 12 ? 3.5 : k < 22 ? 6 : 8.5, n = k < 12 ? 12 : k < 22 ? 10 : 6, i = k < 12 ? k : k < 22 ? k - 12 : k - 22;
    const ang = (i / n) * Math.PI * 2;
    creature(h, "dodo", onPad(h, b, Math.sin(ang) * ring, Math.cos(ang) * ring));
  }
  expect(goTo(h, ada, a)).toBe(RESULT_OK);
  h.run(4500);
  expect(h.host.teleports.last.went).toBe(1);
  expect(h.host.teleports.last.stayed).toEqual(["rex (no room there)"]);
  expect(pos(h, rex.e).x).toBeLessThan(at.x + 10);
  expect(pos(h, ada).x).toBeGreaterThan(at.x + 55);
});

test("a raised pad far from anyone keeps the bodies set on it for a minute", () => {
  const { h, ada, at } = padCamp({ place: { map: writeMap(flatMap(16)), at: () => ({ x: 128, z: 128 }) } });
  const a = pad(h, ada, at);
  // The far pad stands 6 m up on an admin's pillars, far from every player.
  const kind = h.reg.index.get("core:teleporter_large")!;
  const far = { x: at.x + 600, z: at.z };
  const ref = h.world.structs.add(kind, far.x, 6, far.z, 0, record(h, ada).team, 15000);
  h.host.fixtures.ensure(ref);
  h.host.devices.placed(record(h, ada).pid, ref);
  h.run(200);
  stand(h, ada, a, 0, -6);
  const raptor = tame(h, ada, "raptor", { at: onPad(h, a, 3, 3) });
  expect(goTo(h, ada, a)).toBe(RESULT_OK);
  h.run(4500);
  const top = onPad(h, ref).y;
  expect(pos(h, ada).y).toBeCloseTo(top, 1);
  expect(pos(h, raptor.e).y).toBeCloseTo(top, 1);
  ada.close();
  h.run(60_000);
  expect(pos(h, raptor.e).y).toBeCloseTo(top, 1);
  const back = survivor(h, "carl", { at: { x: far.x, z: far.z - 20 } });
  h.run(2000);
  expect(pos(h, raptor.e).y).toBeCloseTo(top, 1);
  void back;
});

test("a restart in the middle of a charge leaves everyone where they stood", () => {
  const { h, ada, at } = padCamp({ save: true });
  const a = pad(h, ada, at);
  pad(h, ada, { x: at.x + 60, z: at.z });
  stand(h, ada, a);
  expect(goTo(h, ada, a)).toBe(RESULT_OK);
  h.run(1500);
  expect(h.host.teleports.size).toBe(1);
  ada.close();
  h.run(200);
  const next = restart(h);
  expect(next.host.teleports.size).toBe(0);
  const again = survivor(next, "ada");
  next.run(6000);
  expect(next.host.teleports.moved).toBe(0);
  expect(pos(next, again).x).toBeLessThan(at.x + 5);
});

test("a node grown in the far pad's cylinder refuses the teleport", () => {
  const { h, ada, at } = padCamp({ place: clearing(60, 60, 30) });
  const a = pad(h, ada, at);
  // The far pad set by hand over where a tree stands, as a map may put one before it grows.
  const nodes = h.world.nodes!;
  let tree: { x: number; z: number } | null = null;
  for (let c = 0; c < nodes.chunks.length && !tree; c++) {
    const t = nodes.chunks[c];
    if (t && t.high > 0) for (let s = 0; s < t.high && !tree; s++) if (t.kind[s] !== 0) tree = { x: t.x[s]!, z: t.z[s]! };
  }
  if (!tree) throw new Error("the place has no node");
  const kind = h.reg.index.get("core:teleporter_large")!;
  const ref = h.world.structs.add(kind, tree.x + 3, h.world.hf.heightAt(tree.x + 3, tree.z) + h.world.structs.halfYOf(kind), tree.z, 0, record(h, ada).team, 15000);
  h.host.fixtures.ensure(ref);
  h.host.devices.placed(record(h, ada).pid, ref);
  h.run(200);
  stand(h, ada, a);
  expect(goTo(h, ada, a)).toBe(RESULT_OK);
  h.run(2000);
  expect(h.host.teleports.begun).toBe(0);
  expect(ada.log.map((l) => l.text)).toContain("Something grows on the far pad.");
});

test("walking off the pad calls the teleport off for everyone told", () => {
  const { h, ada, at } = padCamp();
  const a = pad(h, ada, at);
  pad(h, ada, { x: at.x + 60, z: at.z });
  stand(h, ada, a);
  takeTeleports(ada);
  expect(goTo(h, ada, a)).toBe(RESULT_OK);
  h.run(500);
  h.say(ada, `tp ${at.x} ${at.z - 20}`);
  h.run(500);
  expect(takeTeleports(ada).some((m) => m.op === TP_CANCEL)).toBe(true);
  expect(h.host.teleports.cancelled).toBe(1);
  h.run(4000);
  expect(h.host.teleports.moved).toBe(0);
});
