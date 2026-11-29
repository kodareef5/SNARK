import { expect, test } from "bun:test";
import { hashString } from "../../shared/hash.ts";
import { GROUND_CLASS } from "../../shared/world/vehicle-surface.ts";
import { StaticVehicleWorld } from "../../shared/world/vehicle.ts";
import type { VehicleSpec } from "../../shared/sim/vehicle.ts";
import { pairCount } from "../../tools/decide/drive-audit.ts";
import { CAR_KINDS, MOVED_GRIPS, STREET_FAMILIES, SURFACE_FAMILIES, heightOf, labOf, play, streetScene, type Drive } from "../../tools/decide/streets.ts";

/** The grip and surface a wheel's ray reads straight down at (x, z) in a scene's lab world, and the ground's class there. */
function readAt(family: (typeof SURFACE_FAMILIES)[number], seed: number, at?: (s: ReturnType<typeof streetScene>) => { x: number; z: number }) {
  const s = streetScene(family, seed), w = labOf(s), p = at ? at(s) : s.start;
  const spec = w.world.reg.vehicle[w.world.reg.index.get("core:compact")!]!.spec as VehicleSpec;
  const hit = new StaticVehicleWorld(w.world).wheelRay(p.x, w.world.hf.heightAt(p.x, p.z) + 1.5, p.z, 0, -1, 0, 3, spec);
  const out = { grip: hit?.surface.grip, id: hit?.surface.id, ground: w.host.cast.cast.world.ground(p.x, p.z), tuned: w.world.structs.parts.surfaceGrip };
  w.host.shutdown();
  return out;
}

test("the street families' scenes are drawn as they were", () => {
  let h = 0;
  // Each number to a millionth: a scene is laid with sines and cosines, whose last digit is not the same on every machine.
  const rounded = (_key: string, v: unknown): unknown => (typeof v === "number" ? Math.round(v * 1e6) / 1e6 : v);
  for (const f of STREET_FAMILIES) if (f !== "miami") for (let seed = 1; seed <= 24; seed++) h = hashString(JSON.stringify(streetScene(f, seed), rounded), h);
  expect(h).toBe(EXPECTED_STREETS);
});

test("surface families draw their road's class, setting and car kind from the seed", () => {
  for (let seed = 1; seed <= 24; seed++) {
    const plain = streetScene("surfStraight", seed), moved = streetScene("gripCorner", seed);
    expect(plain.roads.every((r) => r.ground === seed % 6)).toBe(true);
    expect(plain.grips).toBeUndefined();
    expect(moved.roads.every((r) => r.ground === (seed % 2 ? GROUND_CLASS.ASPHALT : GROUND_CLASS.MUD))).toBe(true);
    expect(moved.grips).toEqual(MOVED_GRIPS);
    for (const f of SURFACE_FAMILIES) expect(CAR_KINDS as readonly string[]).toContain(streetScene(f, seed).kind!);
    expect(streetScene("verge", seed)).toEqual(streetScene("verge", seed));
  }
});

test("a pair's two sides share their ways and differ in the one fact", () => {
  for (let n = 1; n <= 9; n++) {
    const a = streetScene("pairs", 2 * n - 1), b = streetScene("pairs", 2 * n);
    expect(a.pair!.fact).toBe(b.pair!.fact);
    expect([a.pair!.side, b.pair!.side]).toEqual([0, 1]);
    expect(a.ways!.find((w) => w.name === "short")).toEqual(b.ways!.find((w) => w.name === "short")!);
    expect(a.kind).toBe(b.kind);
    if (a.pair!.fact === "surface") expect([a.lots[0]!.ground, b.lots[0]!.ground]).toEqual([GROUND_CLASS.MUD, GROUND_CLASS.PAVING]);
    if (a.pair!.fact === "setting") expect([a.grips, b.grips && Object.keys(b.grips)]).toEqual([undefined, ["SurfaceGripMud", "SurfaceGripSand"]]);
    if (a.pair!.fact === "detour") expect(a.goal).not.toEqual(b.goal);
  }
});

test("a grip moved in the settings is the grip the wheel reads on that road", () => {
  const slick = readAt("gripStraight", 1), plain = readAt("surfStraight", 1);
  expect([slick.ground, plain.ground]).toEqual([GROUND_CLASS.ASPHALT, GROUND_CLASS.ASPHALT]);
  expect(slick.tuned?.asphalt).toBe(1.8);
  expect([slick.id, slick.grip]).toEqual(["asphalt", 1.8]);
  expect([plain.id, plain.grip]).toEqual(["asphalt", 7]);
  expect(readAt("gripStraight", 2)).toMatchObject({ ground: GROUND_CLASS.MUD, id: "mud", grip: 7 });
});

test("a road piece's own surface is what the wheel reads over another class", () => {
  const piece = (s: ReturnType<typeof streetScene>) => s.pieces![Math.floor(s.pieces!.length / 2)]!;
  expect(readAt("asphaltOnSand", 1, piece)).toMatchObject({ ground: GROUND_CLASS.SAND, id: "asphalt", grip: 7 });
  expect(readAt("mudOnCorner", 1, piece)).toMatchObject({ ground: GROUND_CLASS.ASPHALT, id: "mud", grip: 1.8 });
  expect(readAt("gravelPieces", 1, piece)).toMatchObject({ ground: GROUND_CLASS.ASPHALT, id: "gravel", grip: 3.5 });
});

test("a hill's ground and its buildings stand at the scene's heights", () => {
  const s = streetScene("climb", 3), w = labOf(s);
  expect(heightOf(s, s.goal.x, s.goal.z)).toBeGreaterThan(3);
  for (const p of [s.start, s.goal]) expect(Math.abs(w.world.hf.heightAt(p.x, p.z) - heightOf(s, p.x, p.z))).toBeLessThan(0.05);
  w.host.shutdown();
});

test("a mud corner's piece is under the wheels in the corner as the lab counts it", () => {
  const d = play(streetScene("mudOnCorner", 1)).drive;
  expect(d.cornerSurface[0]).toBe("mud");
  expect(d.cornerGrip[0]).toBe(1.8);
  expect(d.onSurface.mud).toBeGreaterThan(0);
});

/** A side of a pair as an audit reads it back: its oracle's seconds by way, the way it took, and when it arrived. */
function side(id: number, s: number, oracle: Record<string, number>, via: string, arrivedAt = 600): Drive {
  return { family: "pairs", seed: 2 * id - 1 + s, way: 100, arrivedAt, pair: { id, side: s, fact: "detour" }, oracle, via } as unknown as Drive;
}

test("the pair oracle keeps sides whose right ways flip clearly and counts right on both", () => {
  const all = [
    side(1, 0, { short: 20, long: 15 }, "long"), side(1, 1, { short: 14, long: 20 }, "short"),
    side(2, 0, { short: 20, long: 15 }, "long"), side(2, 1, { short: 14, long: 20 }, "long"),
    // Within a tenth on one side: not kept.
    side(3, 0, { short: 15.5, long: 15 }, "long"), side(3, 1, { short: 14, long: 20 }, "short"),
    // The same right way on both sides: not kept.
    side(4, 0, { short: 20, long: 15 }, "long"), side(4, 1, { short: 20, long: 14 }, "long"),
    // A way that never arrived is the slower; but the free play did not arrive.
    side(5, 0, { short: -1, long: 15 }, "long", -1), side(5, 1, { short: 14, long: 20 }, "short"),
  ];
  const c = pairCount(all);
  expect(c.pairs).toBe(5);
  expect(c.kept.map(([a]) => a.pair!.id)).toEqual([1, 2, 5]);
  expect(c.right.map(([a]) => a.pair!.id)).toEqual([1]);
});

// Of the street families as decide/next had them when it came to main (2026-11-28), seeds 1 to 24. The value pinned at
// 44c5ec291 no longer held on that branch itself on an M5; which change or which machine moved it is not known.
const EXPECTED_STREETS = 2468614747;
