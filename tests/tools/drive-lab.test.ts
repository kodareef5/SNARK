import { expect, test } from "bun:test";
import { STREET_FAMILIES, play, streetScene } from "../../tools/decide/streets.ts";

test("a street scene plays the same twice from its seed", () => {
  const s = streetScene("corner", 2), a = play(s).drive, b = play(s).drive;
  expect(a.arrivedAt).toBeGreaterThan(0);
  expect({ ...a, micros: 0 }).toEqual({ ...b, micros: 0 });
});

test("every flat family's scenes lie on the map for fifty seeds", () => {
  for (const f of STREET_FAMILIES) if (f !== "miami") for (let seed = 1; seed <= 50; seed++) expect(() => streetScene(f, seed)).not.toThrow();
});

test("the lab counts the plain driver running into a car coming the other way", () => {
  const d = play(streetScene("oncoming", 9)).drive;
  expect(d.cars).toBeGreaterThan(0);
  expect(d.hits.some((h) => h.what === "car" && h.speed > 1)).toBe(true);
});
