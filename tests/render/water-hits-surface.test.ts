// The water's answer to a hit (water-rings.ts): the ring packet's twin, the foam patch and the drop rain, and the slots
// the frame block gives them.
import { expect, test } from "bun:test";
import { FRAME_FLOATS, MAX_WATER_HITS, WATER_HIT_COUNT, WATER_HITS_AT, WATER_HIT_LANES } from "../../client/core/render/packet.ts";
import { BOOT, GRAVITY, KMAX, WaterRings, cavitySlope, foamLeft, foamLife, foamLobes, foamPatch, foamRadius, rainLife, rainSlope, rainSpan, ringLife, ringSlope, ringWave, waterHitsAt } from "../../client/core/render/water-rings.ts";
import { WaterHitRing } from "../../client/core/water-hits.ts";

/** The radius where the packet's share is most at age `t`, over water `depth` deep, seen finely. */
function peak(t: number, size: number, depth: number): number {
  let best = 0, at = 0;
  for (let r = 0.01; r < 60; r += 0.005) {
    const w = ringWave(r, t, size, depth, 1e6).weight;
    if (w > best) [best, at] = [w, r];
  }
  return at;
}

test("in deep water a ring's strongest waves are those of kL near 2 at their group speed, so a larger hit's runs ahead", () => {
  for (const size of [0.4, 1.7]) {
    const t = 3, ideal = t * Math.sqrt((GRAVITY * size) / 8);
    // The spread L / (L + r) pulls the peak in a little.
    expect(peak(t, size, 200) / ideal).toBeGreaterThan(0.7);
    expect(peak(t, size, 200) / ideal).toBeLessThan(1.05);
  }
  expect(peak(3, 1.7, 200) / peak(3, 0.4, 200)).toBeCloseTo(Math.sqrt(1.7 / 0.4), 0);
  // Long waves lead: the wavenumber grows inward behind the front.
  expect(ringWave(4, 3, 0.4, 200, 1e6).k).toBeLessThan(ringWave(2, 3, 0.4, 200, 1e6).k);
});

test("in shallow water no wave outruns the root of g times the depth, and the waves crowd behind that front", () => {
  const t = 2, depth = 0.2, front = t * Math.sqrt(GRAVITY * depth);
  expect(ringWave(front * 1.01, t, 1.7, depth, 1e6).weight).toBe(0);
  expect(ringWave(front * 0.98, t, 1.7, depth, 1e6).weight).toBeGreaterThan(0.05);
  // In deep water the same hit's long waves are past that radius.
  expect(ringWave(front * 1.2, t, 1.7, 200, 1e6).weight).toBeGreaterThan(0.05);
  // At the same radius, shallow waves are shorter than deep ones: the packet crowds.
  expect(ringWave(front * 0.6, t, 0.4, depth, 1e6).k).toBeGreaterThan(ringWave(front * 0.6, t, 0.4, 200, 1e6).k);
});

test("waves shorter than a pixel can show are cut, so a coarse pixel sees none of a boot's ring", () => {
  const near = ringWave(0.5, 1, BOOT, 50, KMAX / 0.01).weight, far = ringWave(0.5, 1, BOOT, 50, KMAX / 0.8).weight;
  expect(near).toBeGreaterThan(0.05);
  expect(far / near).toBeLessThan(1e-3);
});

test("a rex's plunge shows a few crests spreading over several seconds", () => {
  const crests = (t: number): number => {
    let n = 0, last = 0;
    for (let r = 0.05; r < 40; r += 0.01) {
      const w = ringWave(r, t, 1.7, 200, KMAX / 0.02), v = w.weight * Math.sin(w.phase);
      if (w.weight > 0.03 && last !== 0 && Math.sign(v) !== Math.sign(last)) n++;
      last = v;
    }
    return n / 2;
  };
  expect([crests(3) >= 2, crests(6) >= 3, crests(6) > crests(3)]).toEqual([true, true, true]);
});

test("a ring is as strong as the body is large and fast: a rex plunge far stronger than a boot step", () => {
  const rex = ringSlope("plunge", 1.7, 8), boot = ringSlope("step", BOOT, 0.7), man = ringSlope("plunge", 0.4, 5);
  expect(rex).toBeGreaterThan(4 * boot);
  expect(man).toBeGreaterThan(boot);
  expect(rex).toBeGreaterThan(man);
  expect([ringLife(BOOT), ringLife(1.7) > 8]).toEqual([2.6, true]);
});

test("foam lasts about 4 s for a boot and 9 s for a rex, starts 1.5 sizes wide and drifts out", () => {
  expect(foamLife(BOOT)).toBeCloseTo(4, 1);
  expect(foamLife(1.7)).toBeCloseTo(9, 1);
  const life = foamLife(1.7);
  expect(foamRadius(0, 1.7, life)).toBeCloseTo(0.75 * 1.7, 5);
  expect(foamRadius(life / 2, 1.7, life)).toBeGreaterThan(2 * foamRadius(0, 1.7, life));
  expect([foamRadius(life, 1.7, life), foamLeft(life, life)]).toEqual([0, 0]);
});

test("a foam patch is an uneven blotch: its outline wanders, its core is off the middle, and it ages into a ring of lace", () => {
  const radius = foamRadius(0.05, 1.7, foamLife(1.7)), lobes = foamLobes(77);
  // Round a circle at 90% of its radius: foam on some ways out, none on others.
  const round = Array.from({ length: 72 }, (_, i) => foamPatch(0.9 * radius * Math.cos(i / 11.46), 0.9 * radius * Math.sin(i / 11.46), radius, 0.01, lobes));
  expect(Math.max(...round)).toBeGreaterThan(0.1);
  expect(Math.min(...round)).toBeLessThan(0.02);
  // The solid core: strongest where the outline's three lobes push it, not at the middle.
  const at = (x: number, z: number) => foamPatch(x, z, radius, 0.01, lobes);
  expect(at(2 * radius * lobes[2]!, 2 * radius * lobes[3]!)).toBeGreaterThan(at(-2 * radius * lobes[2]!, -2 * radius * lobes[3]!));
  // Late in its life the middle is clear and lace lies further out.
  const late = foamRadius(0.8 * foamLife(1.7), 1.7, foamLife(1.7));
  expect(foamPatch(0.01, 0, late, 0.8, lobes)).toBeLessThan(0.05);
  expect(Math.max(...Array.from({ length: 200 }, (_, i) => foamPatch(0.85 * late * Math.cos(i / 31.8), 0.85 * late * Math.sin(i / 31.8), late, 0.8, lobes)))).toBeGreaterThan(0.05);
  // Another seed, another outline.
  expect(foamLobes(78)).not.toEqual(lobes);
});

test("the impact depression closes and lifts the returning sheet", () => {
  for (const size of [0.4, 1.7]) {
    const t = Math.sqrt(size / GRAVITY), r = 0.45 * size;
    expect(cavitySlope(r, 0, size, 1)).toBe(0);
    expect(cavitySlope(r, 0.6 * t, size, 1)).toBeGreaterThan(0.2);
    expect(cavitySlope(r, 2.1 * t, size, 1)).toBeLessThan(-0.1);
    expect(cavitySlope(r, 3.1 * t, size, 1)).toBe(0);
    expect(cavitySlope(2 * size, t, size, 1)).toBe(0);
  }
});

test("drops land round a plunge for a second or so, inside 3 sizes, and stop after their time", () => {
  const size = 1.7, out = [0, 0];
  const count = (t: number, from = 0, to = 3.2): number => {
    let n = 0;
    for (let x = -6; x <= 6; x += 0.02) for (let z = -6; z <= 6; z += 0.05) {
      const r = Math.hypot(x, z);
      if (r < from * size || r > to * size) continue;
      rainSlope(x, z, t, size, 12345, rainSpan(size), 0.005, out);
      if (out[0] !== 0 || out[1] !== 0) n++;
    }
    return n;
  };
  expect(count(0.5)).toBeGreaterThan(200);
  expect(count(0.5, 3.01, 9)).toBe(0);
  expect(count(0.5, 0, 0.59)).toBe(0);
  expect(count(rainLife(size) + 0.01)).toBe(0);
  // Another seed, other drops.
  let differ = 0;
  for (let x = -5; x <= 5; x += 0.05) {
    rainSlope(x, 2, 0.5, size, 12345, rainSpan(size), 0.005, out);
    const a = out[0];
    rainSlope(x, 2, 0.5, size, 999, rainSpan(size), 0.005, out);
    if (a !== out[0]) differ++;
  }
  expect(differ).toBeGreaterThan(20);
});

test("a reused splash slot draws the outline of its new hit", () => {
  const rings = new WaterRings(), f = new Float32Array(FRAME_FLOATS);
  const eye = { x: 0, y: 2, z: 0 };
  for (const seed of [51, 97]) {
    rings.keep("plunge", 0, 0, 0, 0, 1, 6, seed);
    for (const age of [100, 200]) {
      expect(rings.write(f, eye, age, 4)).toBe(1);
      expect(f.slice(WATER_HITS_AT + 12, WATER_HITS_AT + 16)).toEqual(Float32Array.from(foamLobes(seed)));
    }
    rings.take(null, 100000, 4);
  }
});

test("the hits written are the nearest that matter, each in its own lanes, and the twin reads them where they are", () => {
  const ring = new WaterHitRing(), rings = new WaterRings(), f = new Float32Array(FRAME_FLOATS);
  rings.take(ring, 0, 8);
  const eye = { x: 100, y: 5, z: 100 };
  for (let i = 0; i < 12; i++) ring.push("step", 100 + i * 3, 100, 2, 0, 0, BOOT, 0.7, 0, 0, i, 1);
  ring.push("plunge", 160, 100, 2, 0, 0, 1.7, 8, 0, 0, 40, 1);
  rings.take(ring, 500, 8);
  expect(rings.write(f, eye, 500, 4)).toBe(4);
  expect(f[WATER_HIT_COUNT]).toBe(4);
  // The rex 60 m off counts as nearer than a boot 9 m off, for its size.
  const xs = Array.from({ length: 4 }, (_, s) => f[WATER_HITS_AT + s * WATER_HIT_LANES * 4]!);
  expect(xs).toContain(60);
  expect(xs.filter((x) => x < 12).length).toBe(3);
  const at = WATER_HITS_AT + xs.indexOf(60) * WATER_HIT_LANES * 4;
  expect([f[at + 2], f[at + 3], f[at + 4]]).toEqual([-3, 0.5, Math.fround(1.7)]);
  // Its ring, foam and rain where the twin reads them.
  const out = { slopeX: 0, slopeZ: 0, foam: 0, churn: 0 };
  waterHitsAt(f, 60, -3, 0.3, 50, 0.01, out);
  expect(out.foam).toBeGreaterThan(0.5);
  const other = { slopeX: 0, slopeZ: 0, foam: 0, churn: 0 };
  waterHitsAt(f, 60, 0, 0.3, 50, 0.01, other);
  expect(other).toEqual({ slopeX: 0, slopeZ: 0, foam: 0, churn: 0 });
  // At most MAX_WATER_HITS, and none past their life.
  expect(rings.write(f, eye, 500, 99)).toBe(MAX_WATER_HITS);
  rings.take(ring, 60000, 8);
  expect([rings.kept, rings.write(f, eye, 60000, 8)]).toEqual([0, 0]);
});

test("the water shader's bounds cover all active hits as they drift and fade", () => {
  const ring = new WaterHitRing(), rings = new WaterRings(), f = new Float32Array(FRAME_FLOATS);
  const eye = { x: 8041.25, y: 4, z: -6913.75 };
  rings.take(ring, 0, 8);
  for (const [x, z] of [[-7, 21], [34, -5], [-3, -16], [4, 6]] as const) {
    const hit = ring.push("plunge", eye.x + x, eye.z + z, 2, 0, 0, 1.3, 8, 0, 0, 7, 1);
    hit.contactAspect = 2;
    hit.contactLead = 1;
  }
  for (const now of [100, 600, 3500, 60000]) {
    rings.take(ring, now, 8);
    const n = rings.write(f, eye, now, 8);
    expect(n).toBe(now === 60000 ? 0 : 4);
    for (let axis = 0; axis < 2; axis++) {
      let far = 0;
      for (let k = 0; k < n; k++) {
        const a = WATER_HITS_AT + k * WATER_HIT_LANES * 4;
        far = Math.max(far, Math.abs(f[a + axis]! - f[WATER_HITS_AT + axis]!) + f[a + 11]!);
      }
      const bound = f[WATER_HIT_COUNT + 2 + axis]!;
      expect(bound).toBeGreaterThanOrEqual(far);
      expect(bound).toBeLessThan(far + 0.02);
    }
  }
});

test("with no slots no hit is kept, and a hit read while none drew still shows when the water draws again", () => {
  const ring = new WaterHitRing(), rings = new WaterRings(), f = new Float32Array(FRAME_FLOATS);
  rings.take(ring, 0, 0);
  ring.push("plunge", 0, 0, 0, 0, 0, 0.4, 5, 0, 0, 1, 1);
  rings.take(ring, 100, 0);
  expect(rings.kept).toBe(0);
  rings.take(ring, 200, 4);
  ring.push("plunge", 0, 0, 0, 200, 0, 0.4, 5, 0, 0, 1, 1);
  for (let now = 216; now < 3000; now += 16) rings.take(ring, now, 4);
  expect(rings.write(f, { x: 0, y: 2, z: 0 }, 3000, 4)).toBe(1);
});


test("foam moves from the first end of a car to the centre as it settles", () => {
  const ring = new WaterHitRing(), rings = new WaterRings();
  const f = new Float32Array(FRAME_FLOATS), eye = {x: 0, y: 2, z: 0};
  rings.take(ring, 1000, 4);
  const hit = ring.push("plunge", 0, 12, 0, 1000, 30, 1, 10, 0, 0, 7, 1);
  hit.contactAspect = 2;
  hit.contactLead = 1;
  rings.take(ring, 1000, 4);
  for (const [ms, z] of [[1000, 12], [1180, 11], [1400, 10]] as const) {
    expect(rings.write(f, eye, ms, 4)).toBe(1);
    expect(f[WATER_HITS_AT + 1]).toBeCloseTo(z);
  }
});
