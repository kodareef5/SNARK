// The water a hit throws into the air (client/core/render/splashes.ts): a plunge's parts and their moments, how they
// scale with the size of what went in, the caps on particles and fill, each kind of hit's recipe, and the two looks of
// water worked out with no picture (render/detailtext.ts), with their twins.
import { expect, test } from "bun:test";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { Details } from "../../client/core/details/details.ts";
import { SPLASH_PARTS } from "../../client/core/details/water.ts";
import { effectsOff, tierWithout } from "../../client/core/passes.ts";
import { meshWeight } from "../../client/core/render/splash-weight.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { DETAIL_FLAT_FRAGMENT, DETAIL_LIT_FRAGMENT, WATER_GLSL, waterScatter, waterSheet, waterSpray } from "../../client/core/render/detailtext.ts";
import { DETAIL, DETAIL_FLOATS, DETAIL_SHEET, DETAIL_SPRAY, FramePacket } from "../../client/core/render/packet.ts";
import * as packet from "../../client/core/render/packet.ts";
import { COLUMN_AFTER, CURTAIN_AFTER, Splashes } from "../../client/core/render/splashes.ts";
import { WaterHitRing, type WaterHitKind } from "../../client/core/water-hits.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { hashBytes } from "../../shared/hash.ts";
import { buildProvingHeightfield } from "../../shared/world/proving.ts";
import { corePack } from "../fixtures/pack.ts";
import "../../client/core/render/splash-late.ts";

const reg = compileContent(CORE_CONTENT).registry!;
const pack = corePack();
const hf = buildProvingHeightfield();
const G = 9.81;
/** A point out on the proving ground's water, a few metres from its edge. */
const [X, Z] = ((): [number, number] => {
  for (let z = 256; z < 300; z++) for (let x = 140; x < 200; x++) if (hf.heightAt(x, z) < hf.waterAt(x, z) - 1.5 && hf.heightAt(x + 6, z) > hf.waterAt(x + 6, z)) return [x - 4, z];
  return [172, 250];
})();
const SEA = hf.waterAt(X, Z);

interface Run {
  /** Per part: the milliseconds after the hit its first particle was seen, and the highest any rose over the water. */
  first: Map<string, number>;
  high: Map<string, number>;
  /** Particles made in all, and the most alive at once by part. */
  made: number;
  most: Map<string, number>;
  thinned: number;
  details: Details;
}

/**
 * One hit of `kind`, `size` across, going in at `speed`, seen on `tier` from `metres` off at eye height, run for
 * `seconds` at `fps` frames a second.
 */
function splash(kind: WaterHitKind, size: number, speed: number, opts: { tier?: string; particlesOnly?: boolean; metres?: number; seconds?: number; fps?: number; across?: number; seed?: number; strength?: number; breachEntry?: boolean } = {}): Run {
  const { tier: name = "medium", metres = 8, seconds = 3, fps = 60, across = 0, seed = 7 } = opts;
  const tier = opts.particlesOnly ? tierWithout(tierOf(name), effectsOff("splashmesh")) : tierOf(name);
  const details = new Details(reg, pack.header.details, pack.palette, () => null);
  const splashes = new Splashes(details);
  splashes.strength = opts.strength ?? 1;
  splashes.meshShare = h => meshWeight(tier, h.size);
  const ring = new WaterHitRing();
  splashes.hits = ring;
  const cam = new Camera();
  [cam.x, cam.y, cam.z, cam.yaw, cam.pitch] = [X, SEA + 1.7, Z - metres, 0, -0.05];
  cam.aspect = 16 / 9;
  cam.update();
  const p = new FramePacket();
  p.tier = tier;
  const parts = new Map(SPLASH_PARTS.map((part) => [details.effectOf(`splash/${part}`), part] as const));
  const run: Run = { first: new Map(), high: new Map(), made: 0, most: new Map(), thinned: 0, details };
  let now = 10000;
  const step = (): void => {
    splashes.frame(now, tier);
    run.made += splashes.made;
    p.beginFrame();
    details.frame(p, cam, null, [], [], null, hf, tier, now);
  };
  step();
  const hitAt = (now += 1000 / fps);
  const hit = ring.push(kind, X, Z, SEA, hitAt, hitAt * (TICK_RATE / 1000), size, speed, across, 0, seed, -1);
  hit.breachEntry = opts.breachEntry ?? false;
  for (let f = 0; f < seconds * fps; f++) {
    step();
    const alive = new Map<string, number>();
    for (let i = 0; i < details.pool.count; i++) {
      const part = parts.get(details.pool.effect[i]!);
      if (!part) continue;
      alive.set(part, (alive.get(part) ?? 0) + 1);
      if (!run.first.has(part)) run.first.set(part, now - hitAt);
      run.high.set(part, Math.max(run.high.get(part) ?? 0, details.pool.y[i]! - SEA));
    }
    for (const [part, n] of alive) run.most.set(part, Math.max(run.most.get(part) ?? 0, n));
    now += 1000 / fps;
  }
  run.thinned = details.thinned;
  return run;
}

test("a plunge throws a sheet and a crown at once, then its column as the hole closes, then the curtain", () => {
  const rex = splash("plunge", 1.7, 9, { fps: 240, particlesOnly: true });
  const T = 1000 * Math.sqrt(1.7 / G);
  expect(rex.first.get("entry")).toBeLessThan(10);
  expect(rex.first.get("crown")).toBeLessThan(10);
  expect(rex.first.get("column")! / T).toBeCloseTo(COLUMN_AFTER, 1);
  expect(rex.first.get("curtain")! / T).toBeCloseTo(CURTAIN_AFTER, 1);
  expect(rex.first.get("mist")).toBeGreaterThan(rex.first.get("crown")!);
  // The entry film stays low while the initial rim and later rebound rise above it.
  expect(rex.high.get("entry")!).toBeLessThan(rex.high.get("crown")!);
  expect(rex.high.get("column")!).toBeGreaterThan(rex.high.get("entry")!);
});

test("a rex's column rises higher and later than a dodo's, its moments as the root of their sizes", () => {
  const rex = splash("plunge", 1.7, 9, { fps: 240, particlesOnly: true }), dodo = splash("plunge", 0.22, 9, { fps: 240 });
  expect(rex.high.get("column")!).toBeGreaterThan(2 * dodo.high.get("column")!);
  expect(rex.first.get("column")! / dodo.first.get("column")!).toBeCloseTo(Math.sqrt(1.7 / 0.22), 0);
  expect(Math.abs(rex.first.get("column")! / dodo.first.get("column")! / Math.sqrt(1.7 / 0.22) - 1)).toBeLessThan(0.06);
  // Its drops are no larger, and there are more of them.
  expect(rex.most.get("drops")!).toBeGreaterThan(dodo.most.get("drops")!);
});

test("no part of a plunge rises higher than v² / 2g of the speed it went in at", () => {
  for (const speed of [2, 3.5, 6]) {
    const slow = splash("plunge", 1.7, speed);
    const cap = (speed * speed) / (2 * G);
    for (const [part, high] of slow.high) if (part !== "mist") expect(high).toBeLessThanOrEqual(cap + 0.05 + (part === "rim" || part === "curtain" ? 0.4 : 0.1));
  }
});

test("a hit never asks for more particles than its tier gives a burst, whatever its size or speed", () => {
  for (const name of ["lowpoly", "medium", "high", "ultra"]) {
    const most = tierOf(name).bursts.particles;
    for (const kind of ["plunge", "slap", "skim", "step", "shot"] as const) {
      for (const size of [0.04, 0.22, 0.9, 1.7, 3]) for (const speed of [1.6, 6, 20]) {
        const run = splash(kind, size, speed, { tier: name, metres: 3, seconds: 2, across: kind === "skim" ? 9 : 0 });
        expect(run.made).toBeLessThanOrEqual(most);
      }
    }
  }
});

test("the fine spray and fallback sheets fit the fill budget six metres away", () => {
  const near = splash("plunge", 1.7, 9, { metres: 6, particlesOnly: true });
  const far = splash("plunge", 1.7, 9, { metres: 25, particlesOnly: true });
  expect(near.thinned).toBe(0);
  for (const part of ["crown", "column", "rim", "drops"]) {
    expect(near.most.get(part)).toBeGreaterThan(2);
    expect(near.most.get(part)).toBe(far.most.get(part));
  }
});

test("drops leave at different angles and some return while others still climb", () => {
  const { details } = splash("plunge", 1.7, 9, { seconds: 0.44 });
  const drops = details.effectOf("splash/drops"), pool = details.pool;
  const slopes: number[] = [];
  for (let i = 0; i < pool.count; i++) {
    if (pool.effect[i] !== drops || pool.landed[i]! >= 0) continue;
    expect(pool.size[i]!).toBeLessThan(0.20);
    slopes.push(pool.vy[i]! / Math.hypot(pool.vx[i]!, pool.vz[i]!));
  }
  expect(Math.max(...slopes)).toBeGreaterThan(0.3);
  expect(Math.min(...slopes)).toBeLessThan(-0.3);
});

test("each kind of hit has its own recipe: a step's few drops, a round's small jet, a hull's wide sheet, a skim's fan", () => {
  const step = splash("step", 0.12, 1.2);
  expect([...step.first.keys()].sort()).toEqual(["drops", "entry"]);
  expect(step.made).toBeLessThanOrEqual(8);
  expect(step.most.get("drops")!).toBeGreaterThanOrEqual(2);
  const shot = splash("shot", 0.04, 400);
  // The water draws the round's ring where the tier has slots for hits; a card draws it where not.
  expect([...shot.first.keys()].sort()).toEqual(["drops", "jet"]);
  expect([...splash("shot", 0.04, 400, { tier: "lowpoly" }).first.keys()].sort()).toEqual(["drops", "ring"]);
  // Players aim through a round's splash: it stays below half a metre or so.
  expect(shot.high.get("jet")!).toBeLessThan(0.7);
  const slap = splash("slap", 1.3, 3, { particlesOnly: true });
  expect(slap.first.has("column")).toBe(false);
  expect(slap.high.get("entry")!).toBeLessThan(1);
  const skim = splash("skim", 0.75, 2, { across: 12 });
  expect(skim.first.has("fan")).toBe(true);
  // The fan goes on along the way the skim went (+x here).
  const d = skim.details, fan = d.effectOf("splash/fan");
  const fresh = splash("skim", 0.75, 2, { across: 12, seconds: 0.1 }).details;
  let along = 0;
  for (let i = 0; i < fresh.pool.count; i++) if (fresh.pool.effect[i] === fan) along += fresh.pool.vx[i]!;
  expect(along).toBeGreaterThan(0);
  void d;
});

test("a diving shark throws a crown and a flop throws a fan along the body", () => {
  const dive = splash("plunge", .56, 12, { breachEntry: true, seconds: .1 });
  const flop = splash("slap", .56, 12, { breachEntry: true, seconds: .1 });
  expect(dive.first.has("crown")).toBe(true);
  expect(flop.first.has("fan")).toBe(true);
  expect(dive.first.has("ring") && flop.first.has("ring")).toBe(true);
  expect(Math.max(dive.made, flop.made)).toBeLessThanOrEqual(16);
});

test("a breach throws a crown and sheds drops later within the burst limit", () => {
  const first = splash("breach", .56, 12, { seconds: .1 });
  const flight = splash("breach", .56, 12, { seconds: .35 });
  expect(first.first.has("crown")).toBe(true);
  expect(flight.made).toBeGreaterThan(first.made);
  expect(flight.made).toBeLessThanOrEqual(tierOf("high").bursts.particles);
});

test("a running step throws more drops and kicks them higher than a walking step", () => {
  const walk = splash("step", 0.12, 0.825, {across: 1.65});
  const run = splash("step", 0.12, 2.425, {across: 4.85});
  expect(run.most.get("drops")!).toBeGreaterThan(walk.most.get("drops")!);
  expect(run.high.get("drops")!).toBeGreaterThan(walk.high.get("drops")!);
});

test("a splash is the same from the same hit, and another from another", () => {
  const word = (seed: number): number => {
    const run = splash("plunge", 0.9, 7, { seconds: 1, seed });
    return hashBytes(new Uint8Array(run.details.pool.x.buffer, 0, run.details.pool.count * 8));
  };
  expect(word(7)).toBe(word(7));
  expect(word(8)).not.toBe(word(7));
});

test("low poly throws up its flat drops and rings alone, at half the count", () => {
  const low = splash("plunge", 1.7, 9, { tier: "lowpoly", metres: 3 }), medium = splash("plunge", 1.7, 9, { metres: 12, particlesOnly: true });
  expect([...low.first.keys()].sort()).toEqual(["drops", "ring"]);
  expect(low.most.get("drops")!).toBeLessThanOrEqual(Math.ceil(0.6 * tierOf("lowpoly").bursts.particles * 0.5));
  expect(medium.first.has("column")).toBe(true);
});

test("a fallback crown and rebound shed separate drops at both impact scales", () => {
  for (const [size, speed] of [[0.42, 5.8], [1.3, 9]] as const) {
    const seconds = COLUMN_AFTER * Math.sqrt(size / G) + 0.24;
    const { details } = splash("plunge", size, speed, { seconds, particlesOnly: true });
    const pool = details.pool, column = details.effectOf("splash/column");
    expect(details.effectAt(details.effectOf("splash/crown"))?.water).toBe("spray");
    let count = 0;
    for (let i = 0; i < pool.count; i++) {
      if (pool.effect[i] !== column || pool.landed[i]! >= 0) continue;
      count++;
      expect(pool.flags[i]).toBe(DETAIL_SPRAY);
      expect(pool.grey[i]).toBeGreaterThan(2);
      expect(pool.size[i]!).toBeLessThan(0.56);
    }
    expect(count).toBeGreaterThan(1);
  }
});

test("the water's sheets and sprays are written with their seed and age, and none is drawn once it is back in the water", () => {
  const run = splash("plunge", 1.7, 9, { seconds: 0.12, metres: 6, particlesOnly: true });
  const p = new FramePacket();
  p.tier = tierOf("medium");
  const cam = new Camera();
  [cam.x, cam.y, cam.z, cam.yaw, cam.pitch] = [X, SEA + 1.7, Z - 6, 0, -0.05];
  cam.aspect = 16 / 9;
  cam.update();
  run.details.frame(p, cam, null, [], [], null, hf, p.tier, 10120);
  const flags = new Set<number>(), ages: number[] = [], cells = new Set<number>();
  for (let n = 0; n < p.detailCount; n++) {
    const misc = p.detailWords[n * DETAIL_FLOATS + DETAIL.misc]!, flag = (misc >>> 8) & 255;
    flags.add(flag);
    if (flag === DETAIL_SHEET || flag === DETAIL_SPRAY) ages.push((p.detailWords[n * DETAIL_FLOATS + DETAIL.colourB]! >>> 8) & 255);
    if (flag === DETAIL_SPRAY) cells.add(misc >>> 24);
  }
  expect(flags.has(DETAIL_SHEET) && flags.has(DETAIL_SPRAY)).toBe(true);
  expect(cells.has(1)).toBe(true);
  expect(Math.max(...cells)).toBeGreaterThan(1);
  expect(Math.max(...ages)).toBeGreaterThan(Math.min(...ages));
  // Seconds later every sheet has fallen back: nothing of them is drawn while they lie.
  const later = splash("slap", 1.3, 3, { seconds: 1.2 });
  const q = new FramePacket();
  q.tier = p.tier;
  later.details.frame(q, cam, null, [], [], null, hf, q.tier, 11200);
  for (let i = 0; i < later.details.pool.count; i++) if (later.details.pool.landed[i]! >= 0 && later.details.effectAt(later.details.pool.effect[i]!)?.water) {
    let drawn = false;
    for (let n = 0; n < q.detailCount; n++) if (Math.abs(q.details[n * DETAIL_FLOATS]! - (later.details.pool.x[i]! - cam.x)) < 1e-4 && Math.abs(q.details[n * DETAIL_FLOATS + 2]! - (later.details.pool.z[i]! - cam.z)) < 1e-4) drawn = true;
    expect(drawn).toBe(false);
  }
});

test("a torn sheet is a thin film white at its rim, never square, holed more as it ages, and gone by its end", () => {
  const out = [0, 0, 0];
  waterSheet(0, 0, 0.3, 0, out);
  const middle = [...out];
  expect(middle[0]).toBeGreaterThan(0.35);
  waterSheet(0.72, 0, 0.3, 0, out);
  // Near its rim it is whiter with air, and shows more.
  expect(out[2]).toBeGreaterThan(middle[2]!);
  expect(out[0]).toBeGreaterThan(middle[0]!);
  // A few pixels across, its film and rim are one white.
  waterSheet(0, 0, 0.3, 0, out, 0.2);
  expect([out[0]! > 0.9, out[2]]).toEqual([true, 1]);
  for (const [x, y] of [[0.95, 0.95], [-0.95, 0.95], [0.95, -0.95], [-0.95, -0.95], [0, 1], [1, 0]]) {
    waterSheet(x!, y!, 0.3, 0, out);
    expect(out[0]).toBeLessThan(0.05);
  }
  const mean = (age: number, white = 0, pixel = 0): number => {
    let sum = 0;
    for (let i = 0; i < 40; i++) for (let j = 0; j < 40; j++) {
      waterSheet(-1 + (i + 0.5) / 20, -1 + (j + 0.5) / 20, 0.6, age, out, pixel, white);
      sum += out[0]!;
    }
    return sum / 1600;
  };
  // Whole for its first third, then torn more as it ages.
  expect(Math.abs(mean(0.3) - mean(0))).toBeLessThan(0.01);
  const ages = [0.3, 0.5, 0.7, 0.9, 1].map((age) => mean(age));
  for (let k = 1; k < ages.length; k++) expect(ages[k]!).toBeLessThan(ages[k - 1]!);
  expect(ages[4]!).toBeLessThan(0.05);
  // A large splash's sheet is white water: it hides more while young, tears a little later, and is gone by its end too.
  // Up close the eye sees more through it.
  expect(mean(0, 1, 0.045)).toBeGreaterThan(1.4 * mean(0, 0, 0.045));
  expect(mean(0, 1, 0.045)).toBeGreaterThan(1.1 * mean(0, 1, 0.002));
  waterSheet(0, -0.3, 0.3, 0.1, out, 0.09, 1);
  expect(out[0]!).toBeGreaterThan(0.9);
  expect(out[2]!).toBeGreaterThan(0.95);
  expect(mean(1, 1)).toBeLessThan(0.05);
  // Two seeds tear two ways.
  const a = [0, 0, 0], b = [0, 0, 0];
  waterSheet(0.2, 0.3, 0.1, 0.5, a);
  waterSheet(0.2, 0.3, 0.7, 0.5, b);
  expect(Math.abs(a[0]! - b[0]!)).toBeGreaterThan(0.01);
});

test("a spray is hard specks near, its mean far off, and thins to nothing at its rim", () => {
  const out = [0, 0, 0];
  let soft = 0, some = 0;
  // Near: a speck's edge is a pixel wide, so few samples are neither in nor out.
  for (let i = 0; i < 64; i++) for (let j = 0; j < 64; j++) {
    waterSpray(-1 + (i + 0.5) / 32, -1 + (j + 0.5) / 32, 0.4, 0.2, 8, 0.002, out);
    if (out[0]! > 0.05 && out[0]! < 0.95) soft++;
    if (out[0]! > 0.5) some++;
  }
  expect(some).toBeGreaterThan(80);
  expect(soft / (64 * 64)).toBeLessThan(0.08);
  waterSpray(0.99, 0.99, 0.4, 0.2, 8, 0.002, out);
  expect(out[0]).toBe(0);
  // Far, where a speck is under a pixel: a smooth mist, the same at neighbouring points.
  const m = [0, 0, 0], n = [0, 0, 0];
  waterSpray(0.1, 0.05, 0.4, 0.2, 40, 0.2, m);
  waterSpray(0.12, 0.05, 0.4, 0.2, 40, 0.2, n);
  expect(Math.abs(m[0]! - n[0]!)).toBeLessThan(0.02);
  expect(m[0]).toBeGreaterThan(0.1);
  // At arm’s length clear space remains between drops even in aerated spray.
  const w = [0, 0, 0];
  waterSpray(0.1, 0.05, 0.4, 0.2, 40, 0.2, w, 1);
  expect(w[0]).toBeGreaterThan(1.8 * m[0]!);
  let hazed = 0;
  for (let i = 0; i < 64; i++) for (let j = 0; j < 64; j++) {
    waterSpray(-0.5 + (i + 0.5) / 64, -0.5 + (j + 0.5) / 64, 0.4, 0.2, 8, 0.002, w, 1);
    if (w[0]! > 0.2) hazed++;
  }
  expect(hazed / (64 * 64)).toBeGreaterThan(0.03);
  expect(hazed / (64 * 64)).toBeLessThan(0.2);
  waterSpray(0.99, 0.99, 0.4, 0.2, 8, 0.002, w, 1);
  expect(w[0]).toBe(0);
});

test("water sends more of the sun's light toward an eye looking at the sun through it", () => {
  const toward = waterScatter(0, 0.6, 0.8, 0, 0.6, 0.8), away = waterScatter(0, -0.6, -0.8, 0, 0.6, 0.8);
  expect(toward).toBeGreaterThan(3 * away);
  expect(away).toBeGreaterThan(0);
  // White water, full of air, sends back more of it all round than a clear film.
  expect(waterScatter(0, -0.6, -0.8, 0, 0.6, 0.8, 1)).toBeGreaterThan(1.5 * away);
});

test("the water's looks have codes of their own, and both detail shaders draw them", () => {
  const codes = Object.entries(packet).filter(([k, v]) => k.startsWith("DETAIL_") && typeof v === "number" && k !== "DETAIL_FLOATS" && k !== "DETAIL_LIT" && k !== "DETAIL_PUFF" && k !== "DETAIL_ROTOR" && k !== "DETAIL_LAMP" && k !== "DETAIL_POOL").map(([, v]) => v as number);
  expect(codes.filter((c) => c === DETAIL_SHEET)).toHaveLength(1);
  expect(codes.filter((c) => c === DETAIL_SPRAY)).toHaveLength(1);
  for (const text of [DETAIL_FLAT_FRAGMENT, DETAIL_LIT_FRAGMENT]) {
    expect(text).toContain(`vFlags == ${DETAIL_SHEET}u`);
    expect(text).toContain(`vFlags == ${DETAIL_SPRAY}u`);
    expect(text).toContain("sheetOf(");
    expect(text).toContain("sprayOf(");
  }
});

test("the sheet's text for the card and its twin agree", () => {
  // The GLSL sheetOf as JavaScript: written with numbers alone, so each line is the same arithmetic in either language.
  const text = WATER_GLSL.slice(WATER_GLSL.indexOf("vec3 sheetOf("), WATER_GLSL.indexOf("vec3 sprayOf("));
  const js = text
    .replace(/^vec3 sheetOf\(vec2 c, float seed, float age, float pixel, float white\) \{$/m, "function sheetOf(c, seed, age, pixel, white) {")
    .replace(/\bc\.x\b/g, "c[0]").replace(/\bc\.y\b/g, "c[1]")
    .replace(/for \(int k/g, "for (let k").replace(/\bfloat\(k\)/g, "k")
    .replace(/^(\s*)float (\w+) =/gm, "$1let $2 =")
    .replace(/\b(sin|sqrt|min|max|abs|pow)\(/g, "Math.$1(");
  const helpers = `
    const vec2 = (...v) => v, vec3 = (...v) => v, length = (v) => Math.hypot(...v), mix = (a, b, t) => a + (b - a) * t;
    const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), fract = (v) => v - Math.floor(v);
    const smoothstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };`;
  const sheetOf = new Function(`${helpers}\n${js}\nreturn sheetOf;`)() as (c: number[], seed: number, age: number, pixel: number, white: number) => number[];
  const spread = (k: number, by: number): number => (k * by + 0.137) % 1;
  const twin = [0, 0, 0];
  for (let k = 0; k < 2000; k++) {
    const [x, y, seed, age, pixel, white] = [2 * spread(k, 0.618) - 1, 2 * spread(k, 0.377) - 1, spread(k, 0.91), spread(k, 0.233), 0.15 * spread(k, 0.53), spread(k, 0.43)];
    waterSheet(x, y, seed, age, twin, pixel, white);
    const glsl = sheetOf([x, y], seed, age, pixel, white);
    expect(glsl[0]!).toBeCloseTo(twin[0]!, 9);
    expect(glsl[2]!).toBeCloseTo(twin[2]!, 9);
  }
});

test("the server's SplashStrength makes a slow hull slap throw up more, and a weak one less", () => {
  const made = (strength: number): number => splash("slap", 1.2, 1.6, { strength, particlesOnly: true }).made;
  expect(made(4)).toBeGreaterThan(made(1));
  expect(made(1)).toBeGreaterThan(made(0.1));
});
