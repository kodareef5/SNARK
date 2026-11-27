import { expect, test } from "bun:test";
import { Driver, type CarState, type Turn } from "../../server/cast/drive.ts";
import type { CastWorld } from "../../server/cast/world.ts";
import { INTENT_FAMILIES, KINDS, inSight, intentMap, intentScene, playIntent, quadGap, type IntentScene } from "../../tools/decide/intents.ts";
import { lab } from "../../tools/decide/world.ts";
import { guard, hurryVsCruise } from "../../tools/decide/intent-audit.ts";

const SEEDS = Array.from({ length: 48 }, (_, i) => i + 1);
const dist = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

test("every family's tuning scenes lie on the map, each with one of Cast's cars", () => {
  for (const f of INTENT_FAMILIES) for (const seed of SEEDS) {
    const s = intentScene(f, seed);
    expect(s.family).toBe(f);
    expect(KINDS as readonly string[]).toContain(s.cars[0]!.kind);
    expect(s.cars[0]!.intent).toBe(f === "getaway" ? "getaway" : f);
  }
});

test("held-out seeds are refused unless asked for", () => {
  expect(() => intentScene("chase", 101)).toThrow(/held out/);
  expect(() => intentScene("chase", 101, true)).not.toThrow();
  expect(() => guard([99, 100, 101], false)).toThrow(/held out/);
  expect(() => guard([99, 100, 101], true)).not.toThrow();
  expect(() => guard(SEEDS, false)).not.toThrow();
});

test("hurry is laid out as cruise on the same seed", () => {
  for (const seed of SEEDS.slice(0, 12)) {
    const calm = intentScene("cruise", seed), hurry = intentScene("hurry", seed);
    const plain = (s: IntentScene) => ({ ...s, family: "", cars: s.cars.map((c) => ({ ...c, intent: "" })) });
    expect(plain(hurry)).toEqual(plain(calm));
    expect(calm.roads.every((r) => r.two)).toBe(true);
  }
});

test("each family draws what it says", () => {
  for (const seed of SEEDS) {
    const h = intentScene("highway", seed);
    expect(h.finish!.length).toBeGreaterThanOrEqual(600);
    expect(h.finish!.length).toBeLessThanOrEqual(1500);
    expect(h.others.filter((o) => o.kind === "car" && o.waits).length).toBeGreaterThanOrEqual(3);
    for (const o of h.others) if (o.kind === "car" && o.path && o.yaw === h.start.yaw) expect([o.speed! >= 10, o.speed! <= 24]).toEqual([true, true]);

    const c = intentScene("chase", seed), q = c.others.find((o) => o.quarry)!;
    expect(dist(c.cars[0]!, q)).toBeGreaterThanOrEqual(30);
    expect(dist(c.cars[0]!, q)).toBeLessThanOrEqual(80);
    expect(q.kind === "car" ? q.path!.x.length : q.points!.x.length).toBeGreaterThan(4);

    const g = intentScene("getaway", seed);
    expect(g.cars.map((x) => [x.role, x.intent])).toEqual([["car", "getaway"], ["pursuer", "chase"]]);
    expect(dist(g.cars[0]!, g.cars[1]!)).toBeGreaterThanOrEqual(30);
    expect(dist(g.cars[0]!, g.cars[1]!)).toBeLessThanOrEqual(60);

    const p = intentScene("park", seed);
    expect(p.spot).toBeDefined();
    expect(p.goal).toEqual({ x: p.spot!.x, z: p.spot!.z });
    expect(p.others.filter((o) => o.kind === "parked").length).toBeGreaterThanOrEqual(3);

    const k = intentScene("creep", seed);
    expect(k.others.filter((o) => o.kind === "person").length + k.props.length + k.blocks.length).toBeGreaterThan(0);
  }
});

test("a getaway counts both sides, the car and its pursuer", () => {
  const d = playIntent(intentScene("getaway", 1)).drive;
  expect(d.played).toBe(true);
  expect(d.sides.map((s) => s.role)).toEqual(["car", "pursuer"]);
  expect(d.sides[1]!.turns).toBeGreaterThan(0);
  expect(d.sides[1]!.metres).toBeGreaterThan(10);
  expect(d.own.pursuerContacts).toBe(d.sides[1]!.contacts);
  expect(d.own.carContacts).toBe(d.sides[0]!.contacts);
  expect(d.ok || d.own.caught === 1 || d.ticks === d.horizon).toBe(true);
}, 60_000);

/** A driver that holds its car where it stands. */
class Still extends Driver {
  override turn(_w: CastWorld, _tick: number, _car: CarState, _tx: number, _tz: number): Turn {
    this.moveX = 0;
    this.moveZ = 0;
    this.handbrake = true;
    return "drive";
  }
}

test("a park's error is measured from where the car stops", () => {
  const s = intentScene("park", 3), d = playIntent(s, { driver: () => new Still() }).drive, sp = s.spot!;
  const head = (Math.abs(Math.atan2(Math.sin(s.start.yaw - sp.yaw), Math.cos(s.start.yaw - sp.yaw))) * 180) / Math.PI;
  expect(d.played).toBe(true);
  expect(d.ok).toBe(false);
  expect(Math.abs(d.own.placeErr! - dist(s.start, sp))).toBeLessThan(0.3);
  expect(Math.abs(d.own.headErr! - head)).toBeLessThan(2);
}, 60_000);

test("a hurried driver with more contacts than the calm one is counted", () => {
  const drive = (family: "cruise" | "hurry", seed: number, contacts: number) => ({ family, seed, played: true, ok: true, at: 300, sides: [{ contacts }] }) as never;
  const [l] = hurryVsCruise([drive("cruise", 1, 0), drive("hurry", 1, 2), drive("cruise", 2, 1), drive("hurry", 2, 1)]);
  expect(l).toContain("more contacts in 1 (1)");
});

test("the gap between two boxes is their nearest edges, and none where they meet", () => {
  const sq = (x: number, z: number, h: number) => [x - h, z - h, x + h, z - h, x + h, z + h, x - h, z + h];
  expect(quadGap(sq(0, 0, 1), sq(3, 0, 1))).toBeCloseTo(1, 6);
  expect(quadGap(sq(0, 0, 1), sq(1.5, 0.5, 1))).toBe(0);
});

test("sight between two cars is cut by a block of buildings and open along a street", () => {
  const s = intentScene("getaway", 2), w = lab(intentMap(s).map, 1), cw = w.host.cast.cast.world, [a, b] = s.cars;
  expect(inSight(cw, a!.x, a!.z, b!.x, b!.z)).toBe(true);
  // From mid-block on the street to a point 30 m to its side, among the buildings.
  const mx = a!.x + Math.sin(a!.yaw) * 20, mz = a!.z + Math.cos(a!.yaw) * 20, rx = -Math.cos(a!.yaw) * 30, rz = Math.sin(a!.yaw) * 30;
  expect(inSight(cw, mx, mz, mx + rx, mz + rz)).toBe(false);
  w.host.shutdown();
}, 60_000);
