import { expect, test } from "bun:test";
import { play, streetScene } from "../../tools/decide/streets.ts";

test("drive.arc off drives as a server with no such point, and is never asked", () => {
  const s = streetScene("oncoming", 9), off = play(s, { arc: "off" }).drive, none = play(s, { arc: "off", unhook: true }).drive;
  expect(off.arcs).toBe(0);
  expect(off.hash).toBe(none.hash);
  expect(off.arrivedAt).toBe(none.arrivedAt);
});

test("drive.arc by its rule passes a car coming the other way untouched", () => {
  const d = play(streetScene("oncoming", 9), { arc: "rule" }).drive;
  expect(d.arcs).toBeGreaterThan(0);
  expect(d.cars).toBe(0);
  expect(d.arrivedAt).toBeGreaterThan(0);
});

test("drive.arc by its rule waits behind a creature standing in the lane, then goes", () => {
  const plain = play(streetScene("standing", 4)).drive, rule = play(streetScene("standing", 4), { arc: "rule" }).drive;
  expect(plain.bodies).toBeGreaterThan(0);
  expect(rule.bodies).toBe(0);
  expect(rule.arrivedAt).toBeGreaterThan(0);
});

test("drive.arc by its rule gets past a slower car untouched and sooner", () => {
  const s = streetScene("slower", 19), plain = play(s).drive, rule = play(s, { arc: "rule" }).drive;
  expect(plain.cars).toBeGreaterThan(0);
  expect(rule.cars).toBe(0);
  expect(rule.arrivedAt).toBeGreaterThan(0);
  expect(rule.arrivedAt).toBeLessThan(plain.arrivedAt);
});
