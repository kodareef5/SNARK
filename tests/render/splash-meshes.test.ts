// Water thrown up as meshes (client/core/render/splash-meshes.ts): the shape's twin by size, speed and age, the cap of
// v² / 2g, the bow sheet, the card's covers run against their twins, the meshes, the pass's caps and order, and the
// tiers and programs that draw them.
import { expect, test } from "bun:test";
import { TIERS, forTouch, tierOf, type Tier } from "../../client/core/assets/tiers.ts";
import { Details } from "../../client/core/details/details.ts";
import { effectsOff, packetWithout, tierWithout } from "../../client/core/passes.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { waterScatter } from "../../client/core/render/detailtext.ts";
import { DRAW_BLEND, DRAW_FIRE, DRAW_PLAIN, DRAW_SPLASH, FramePacket } from "../../client/core/render/packet.ts";
import { PROGRAM, PROGRAMS, drawProgram, tierPrograms, withDefines } from "../../client/core/render/programs.ts";
import { AGE_STEPS, CROWN_CAP, JET_AFTER, JET_CAP, MESH_LEAST, SPLASH_COLUMN, SPLASH_CROWN, SPLASH_GLSL, SPLASH_MESHES, SPLASH_RIBBON, SPLASH_TURN, SPLASH_VERTEX_FLOATS, SplashMeshes, columnCover, crownCover, crownHigh, jetFrom, jetHigh, meshWeight, meshesDraw, putRibbon, putSplash, ribbonCover, risesIn, splashFlat, splashLife, splashScatter, splashVertex } from "../../client/core/render/splash-meshes.ts";
import { COLUMN_AFTER, Splashes } from "../../client/core/render/splashes.ts";
import { tiled } from "../../client/core/tiled-noise.ts";
import { WaterHitRing } from "../../client/core/water-hits.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import { INSTANCE_BYTES } from "../../shared/pack/pack.ts";
import { splashMeshes } from "../../tools/pack/splash.ts";
import { compileErrors, linkErrors } from "../fixtures/glsl.ts";
import { corePack } from "../fixtures/pack.ts";
import "../../client/core/render/splash-late.ts";

const G = 9.81;
const bytes = new Uint8Array(INSTANCE_BYTES);
const out = new Float64Array(SPLASH_VERTEX_FLOATS);
const [crownMesh, columnMesh, ribbonMesh] = splashMeshes();

/** Over every vertex of a mesh's finest level, as instance `bytes` places it as `kind`: its highest point and widest reach from the middle. */
function extent(kind: number, mesh = kind === SPLASH_CROWN ? crownMesh! : kind === SPLASH_COLUMN ? columnMesh! : ribbonMesh!): { top: number; wide: number; low: number } {
  const lod = mesh.lods[0]!, p = lod.positions;
  let [top, wide, low] = [-Infinity, 0, Infinity];
  for (let i = 0; i < p.length; i += 3) {
    splashVertex(out, kind, p[i]!, p[i + 1]!, p[i + 2]!, lod.colors[i / 3]! / SPLASH_TURN, bytes, 0);
    top = Math.max(top, out[1]!);
    low = Math.min(low, out[1]!);
    wide = Math.max(wide, Math.hypot(out[0]!, out[2]!));
  }
  return { top, wide, low };
}

/** The highest a hit's crown and its column reach over their lives, sampled every 10 ms, and when each is highest. */
function lives(size: number, speed: number, squat = false): { crown: number; column: number; crownAt: number; columnAt: number } {
  const r = { crown: 0, column: 0, crownAt: 0, columnAt: 0 };
  for (let t = 0; t < splashLife(size, speed, squat) + 0.1; t += 0.01) {
    putSplash(bytes, 0, 0, 0, 0, t, size, speed, 0.37, 0, 0, 1, squat);
    const c = extent(SPLASH_CROWN).top, j = extent(SPLASH_COLUMN).top;
    if (c > r.crown) [r.crown, r.crownAt] = [c, t];
    if (j > r.column) [r.column, r.columnAt] = [j, t];
  }
  return r;
}

test("a crown and its column grow with the hit's size and speed, and neither rises past v² / 2g", () => {
  for (const size of [0.35, 0.6, 0.9, 1.7, 3]) {
    for (const speed of [1.6, 3, 6, 10.8, 20]) {
      const most = (speed * speed) / (2 * G), r = lives(size, speed);
      expect([r.crown < most, r.column < most], `${size} m at ${speed} m/s`).toEqual([true, true]);
      expect(crownHigh(size, speed)).toBeLessThanOrEqual(CROWN_CAP * most + 1e-9);
      expect(jetHigh(size, speed)).toBeLessThanOrEqual(JET_CAP * most + 1e-9);
    }
  }
  // Larger is higher, and faster is higher, where the cap does not hold it.
  const [small, large, slow, fast] = [lives(0.5, 14), lives(1.5, 14), lives(1.5, 5), lives(1.5, 8)];
  expect([large.crown > 2 * small.crown, large.column > 2 * small.column, fast.crown > slow.crown, fast.column > slow.column]).toEqual([true, true, true, true]);
  // A rex dropped 6 m: a crown a few metres high, wider across than it is high.
  putSplash(bytes, 0, 0, 0, 0, 0.9, 1.7, 10.8, 0.37, 0, 0, 1, false);
  const rex = extent(SPLASH_CROWN);
  expect([rex.top > 2.5, rex.top < 4.5, 2 * rex.wide > 1.5 * rex.top]).toEqual([true, true, true]);
  // It starts on the water and goes no deeper.
  expect(rex.low).toBeCloseTo(0, 9);
});

test("times go with the root of the size: four times as large lasts twice as long, and the column comes as the hole closes", () => {
  // Below the cap the rim's rise is the root of its height, which goes with the size.
  const [a, b] = [lives(0.4, 14), lives(1.6, 14)];
  expect(b.crownAt / a.crownAt).toBeCloseTo(2, 0);
  expect(splashLife(1.6, 14) / splashLife(0.4, 14)).toBeCloseTo(2, 0);
  expect(risesIn(crownHigh(1.6, 14))).toBeCloseTo(Math.sqrt((2 * crownHigh(1.6, 14)) / G), 9);
  // The column starts as the particles' does (splashes.ts COLUMN_AFTER), and peaks after the crown has begun to.
  expect(JET_AFTER).toBe(COLUMN_AFTER);
  expect(jetFrom(1.7)).toBeCloseTo(COLUMN_AFTER * Math.sqrt(1.7 / G), 9);
  for (const t of [0, 0.5 * jetFrom(1.7), jetFrom(1.7) - 0.01]) {
    putSplash(bytes, 0, 0, 0, 0, t, 1.7, 10.8, 0.37, 0, 0, 1, false);
    expect(extent(SPLASH_COLUMN).top).toBe(0);
  }
  const rex = lives(1.7, 10.8);
  expect([rex.columnAt > jetFrom(1.7), rex.columnAt > rex.crownAt * 0.8]).toEqual([true, true]);
  // At its end nothing of either stands.
  putSplash(bytes, 0, 0, 0, 0, splashLife(1.6875, 10.75) + 1 / AGE_STEPS, 1.6875, 10.75, 0.37, 0, 0, 1, false);
  expect([extent(SPLASH_CROWN).top, extent(SPLASH_COLUMN).top].map((v) => Math.abs(v) < 1e-6)).toEqual([true, true]);
  // An instance's age is told to a quarter of a millisecond.
  expect(1 / AGE_STEPS).toBeLessThan(0.0003);
});

test("a crown's rim goes on out as it falls back, a slap's is low and wide, and a lean carries its top the body's way", () => {
  const at = (t: number, squat = false, leanX = 0): ReturnType<typeof extent> => {
    putSplash(bytes, 0, 0, 0, 0, t, 1.2, 9, 0.6, leanX, 0, 1, squat);
    return extent(SPLASH_CROWN);
  };
  const peak = risesIn(crownHigh(1.2, 9));
  const [rising, top, falling] = [at(0.5 * peak), at(peak), at(1.6 * peak)];
  expect([top.top > rising.top, falling.top < top.top, falling.wide > top.wide, top.wide > rising.wide]).toEqual([true, true, true, true]);
  const slap = at(risesIn(crownHigh(1.2, 9, true)), true);
  expect([slap.top < 0.6 * top.top, slap.wide > top.wide]).toEqual([true, true]);
  putSplash(bytes, 0, 0, 0, 0, peak, 1.2, 9, 0.6, 0, 0, 1, false);
  splashVertex(out, SPLASH_CROWN, 1, 0, 1, 0, bytes, 0);
  const still = out[0]!;
  putSplash(bytes, 0, 0, 0, 0, peak, 1.2, 9, 0.6, 1, 0, 1, false);
  splashVertex(out, SPLASH_CROWN, 1, 0, 1, 0, bytes, 0);
  expect(out[0]! - still).toBeCloseTo(out[1]! * 0.35, 5);
  // A point of its wall faces out from its middle, and over its rim it faces up and out.
  splashVertex(out, SPLASH_CROWN, 1, 0, 0.5, 0, bytes, 0);
  expect(out[3]!).toBeGreaterThan(0);
  expect(Math.hypot(out[3]!, out[4]!, out[5]!)).toBeCloseTo(1, 6);
});

test("sectors of the splash land separately and the rebound tapers to its tip", () => {
  const size = 1.5, speed = 10;
  putSplash(bytes, 0, 0, 0, 0, 1.4 * risesIn(crownHigh(size, speed)), size, speed, 0.37, 0, 0, 1, false);
  const heights: number[] = [];
  for (let k = 0; k < 24; k++) {
    const turn = k / 24, angle = turn * Math.PI * 2;
    splashVertex(out, SPLASH_CROWN, Math.cos(angle), Math.sin(angle), 1, turn, bytes, 0);
    heights.push(out[1]!);
    if (out[1]! === 0) expect(out[8]).toBe(0);
  }
  expect(Math.min(...heights)).toBe(0);
  expect(Math.max(...heights)).toBeGreaterThan(size);

  putSplash(bytes, 0, 0, 0, 0, jetFrom(size) + risesIn(jetHigh(size, speed)), size, speed, 0.37, 0, 0, 1, false);
  let previous = Infinity;
  for (let k = 0; k <= 20; k++) {
    const v = k / 20;
    splashVertex(out, SPLASH_COLUMN, 1, 0, v, 0, bytes, 0);
    const x = out[0]!;
    splashVertex(out, SPLASH_COLUMN, -1, 0, v, 0.5, bytes, 0);
    const width = x - out[0]!;
    expect(width).toBeLessThan(previous);
    previous = width;
  }
  expect(previous).toBe(0);
});

test("a broad cavity rebounds in three short streams around its edge", () => {
  const size = 1.25, speed = 9, high = jetHigh(size, speed);
  putSplash(bytes, 0, 0, 0, 0, jetFrom(size) + 0.8 * risesIn(high), size, speed, 0.34, 0, 0, 1, false);
  const tips: number[][] = [];
  for (let b = 0; b < 3; b++) {
    splashVertex(out, SPLASH_COLUMN, 1, 0, 1 + 2 * b, 0, bytes, 0);
    const x = out[0]!, y = out[1]!, z = out[2]!;
    expect(Math.hypot(x, z)).toBeGreaterThan(size);
    expect(y).toBeGreaterThan(0.15 * high);
    expect(y).toBeLessThan(0.8 * high);
    for (const tip of tips) expect(Math.hypot(x - tip[0]!, z - tip[1]!)).toBeGreaterThan(size);
    tips.push([x, z]);
  }
});

test("a bow sheet is thrown low, out on its side and back along the hull, and longer and higher the faster the hull", () => {
  const sheet = (speed: number, side: number, outside = 0): { top: number; back: number; out: number } => {
    // Ahead is +z; the hull's right is +x.
    putRibbon(bytes, 0, 0, 0, 0, 0.3, speed, 1, 0.5, 0, 1, side, outside);
    const lod = ribbonMesh!.lods[0]!, p = lod.positions;
    let [top, back, outward] = [0, 0, 0];
    for (let i = 0; i < p.length; i += 3) {
      splashVertex(out, SPLASH_RIBBON, p[i]!, p[i + 1]!, 0, 0, bytes, 0);
      top = Math.max(top, out[1]!);
      back = Math.min(back, out[2]!);
      outward = Math.max(outward, side * out[0]!);
    }
    return { top, back, out: outward };
  };
  const [slow, fast, left] = [sheet(8, 1), sheet(18, 1), sheet(18, -1)];
  expect([fast.top > slow.top, -fast.back > -slow.back, fast.out > slow.out, left.out]).toEqual([true, true, true, expect.closeTo(fast.out, 6) as unknown as number]);
  // Thrown further out on the outside of a turn than on the inside.
  expect(sheet(18, 1, 1).out).toBeGreaterThan(1.5 * sheet(18, 1, -1).out);
  // Low and long: far longer than it is high, and never a plume.
  expect([fast.top < 1.2, -fast.back > 5 * fast.top, fast.out > 2 * fast.top]).toEqual([true, true, true]);
  // Its water leaves the socket and comes down to the water at its end.
  putRibbon(bytes, 0, 0, 0, 0, 0.3, 18, 1, 0.5, 0, 1, 1, 0);
  splashVertex(out, SPLASH_RIBBON, 0, 0.5, 0, 0, bytes, 0);
  expect(Math.hypot(out[0]!, out[1]!, out[2]!)).toBeLessThan(1e-6);
  splashVertex(out, SPLASH_RIBBON, 1, 0.5, 0, 0, bytes, 0);
  expect([out[1]! > -0.2, out[1]! < 0.1, out[8]! > 0.2]).toEqual([true, true, true]);
  expect(splashFlat[2]!).toBe(1);
});

/** The covers' GLSL as JavaScript: written with numbers alone and one vector at the end, so each line is the same arithmetic. */
function compiled(): Record<string, (...v: number[]) => number[]> {
  const js = SPLASH_GLSL
    .replace(/^(?:float|vec2) (\w+)\(([^)]*)\) \{$/gm, (_, name: string, params: string) => `function ${name}(${params.replace(/\b(?:float|int) /g, "")}) {`)
    .replace(/^(\s*)(?:float|int) (\w+) =/gm, "$1let $2 =")
    .replace(/\bvec2\(/g, "vec(")
    .replace(/\b(sin|sqrt|floor|min|max|abs)\(/g, "Math.$1(")
    .replace(/\bint\(/g, "Math.trunc(");
  const helpers = `
    const vec = (...v) => v;
    const length = (v) => Math.hypot(...v);
    const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
    const fract = (v) => v - Math.floor(v);
    const smoothstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };`;
  return new Function("tiled", `${helpers}\n${js}\nreturn { crownCover, columnCover, ribbonCover };`)(tiled);
}

const spread = (k: number, by: number): number => (k * by + 0.137) % 1;

test("the card's covers and their twins agree: a crown, a column and a bow sheet", () => {
  const glsl = compiled(), twin = [0, 0];
  for (let k = 0; k < 600; k++) {
    const [u, v, life, seed, pixel, facing, size] = [spread(k, 0.618), spread(k, 0.377), 2.2 * spread(k, 0.233) - 0.1, spread(k, 0.91), 0.12 * spread(k, 0.53), spread(k, 0.43), 3 * spread(k, 0.17)];
    const rimTurn = u + (k % 2 === 0 ? 2 : 0);
    crownCover(rimTurn, v, life, seed, size, facing, pixel, twin);
    glsl.crownCover!(rimTurn, v, life, seed, size, facing, pixel).forEach((x, c) => expect(x).toBeCloseTo(twin[c]!, 9));
    columnCover(u, v, life, seed, facing, pixel, twin);
    glsl.columnCover!(u, v, life, seed, facing, pixel).forEach((x, c) => expect(x).toBeCloseTo(twin[c]!, 9));
    const [t, phase] = [0.7 * spread(k, 0.71), 4 * spread(k, 0.29)];
    ribbonCover(u, v, t, phase, seed, facing, pixel, twin);
    glsl.ribbonCover!(u, v, t, phase, seed, facing, pixel).forEach((x, c) => expect(x).toBeCloseTo(twin[c]!, 9));
  }
  // The sheets scatter the sun's light as the details' water does.
  for (let k = 0; k < 50; k++) {
    const d = [spread(k, 0.3) - 0.5, spread(k, 0.7) - 0.5, spread(k, 0.9) - 0.5], l = Math.hypot(d[0]!, d[1]!, d[2]!);
    expect(splashScatter(d[0]! / l, d[1]! / l, d[2]! / l, 0, 0.6, 0.8)).toBeCloseTo(waterScatter(d[0]! / l, d[1]! / l, d[2]! / l, 0, 0.6, 0.8), 9);
  }
});

test("a thin entry sheet tears from the rim and its foam drains away", () => {
  const face = (tau: number, from = 0, to = 1): number => {
    const c = [0, 0];
    let [sum, n] = [0, 0];
    for (let u = 0; u < 1; u += 0.007) for (let v = from; v <= to; v += 0.02) {
      crownCover(u, v, tau, 0.4, 1, 1, 0, c);
      sum += c[0]!;
      n++;
    }
    return sum / n;
  };
  const rising = face(0.2, 0.1, 1);
  expect(rising).toBeGreaterThan(0.15);
  expect(rising).toBeLessThan(0.4);
  const early = [0, 0];
  let gaps = 0, threads = 0;
  for (let i = 0; i < 192; i++) {
    crownCover(i / 192, 0.75, 0.32, 0.4, 1, 1, 0, early);
    if (early[0]! < 0.04) gaps++;
    if (early[0]! > 0.22) threads++;
  }
  expect(gaps).toBeGreaterThan(48);
  expect(threads).toBeGreaterThan(48);
  expect(face(1.25, 0.9, 1)).toBeLessThan(0.35 * face(1.25, 0.1, 0.3));
  expect(face(1.5)).toBeLessThan(0.4 * face(0.8));
  expect(face(2)).toBe(0);
  // It is white at its foot, and a small one a clear film over it while whole; one a few pixels across is white water.
  const c = [0, 0];
  crownCover(0.3, 0, 0.3, 0.4, 1, 1, 0, c);
  expect(c[1]!).toBeGreaterThan(0.7);
  let clear = 0;
  for (let u = 0; u < 1; u += 0.01) {
    crownCover(u, 0.55, 0.3, 0.4, 0.4, 1, 0, c);
    if (c[1]! < 0.3) clear++;
  }
  expect(clear).toBeGreaterThan(50);
  crownCover(0.3, 0.55, 0.3, 0.4, 1, 1, 0.1, c);
  expect(c[1]!).toBe(1);
  // A column's head breaks first; a bow sheet's water breaks as it flies and is gone at its end, its holes flowing with it.
  const [whole, broken] = [[0, 0], [0, 0]];
  let [head, stem] = [0, 0];
  for (let u = 0; u < 1; u += 0.01) {
    columnCover(u, 0.9, 1.3, 0.4, 1, 0, whole);
    columnCover(u, 0.3, 1.3, 0.4, 1, 0, broken);
    head += whole[0]!;
    stem += broken[0]!;
  }
  expect(head).toBeLessThan(0.7 * stem);
  let [near, far] = [0, 0];
  for (let q = 0; q < 1; q += 0.01) {
    ribbonCover(q, 0.15, 0.05, 1, 0.4, 1, 0, c);
    near += c[0]!;
    ribbonCover(q, 0.98, 0.5, 1, 0.4, 1, 0, c);
    far += c[0]!;
  }
  expect([near > 50, far < 0.3 * near]).toEqual([true, true]);
  // The same water a moment later is the same pattern a moment further out.
  ribbonCover(0.4, 0.3, 0.2, 1.1, 0.4, 1, 0, whole);
  ribbonCover(0.4, 0.3, 0.3, 1.2, 0.4, 1, 0, broken);
  expect(broken[0]!).toBeCloseTo(whole[0]!, 6);
});

test("the near rim has smooth folds and distant meshes shed triangles", () => {
  expect(splashMeshes().map((m) => m.id)).toEqual([...SPLASH_MESHES]);
  expect(splashMeshes().map((m) => m.lods.map((l) => l.indices.length / 3))).toEqual([[1536, 480, 96], [540, 216, 90], [78, 28, 8]]);
  for (const mesh of splashMeshes()) {
    for (const level of mesh.lods) {
      expect(level.error!).toBeLessThan(0.1);
      for (let i = 0; i < level.colors.length; i++) expect(level.colors[i]!).toBeLessThanOrEqual(SPLASH_TURN);
    }
  }
  for (const mesh of [crownMesh!, columnMesh!]) {
    for (const level of mesh.lods) {
      let seam = 0;
      for (let i = 0; i < level.colors.length; i++) {
        const [x, y] = [level.positions[i * 3]!, level.positions[i * 3 + 1]!];
        const around = level.colors[i]! / SPLASH_TURN;
        expect(Math.hypot(x, y)).toBeCloseTo(1, 5);
        expect(Math.cos(around * 2 * Math.PI)).toBeCloseTo(x, 1);
        if (level.colors[i] === SPLASH_TURN) seam++;
      }
      expect(seam).toBeGreaterThan(1);
    }
  }
});

/** A pass over a stub of the card's assets and the draws' writer, which keeps what it is asked to draw. */
const drawing = { p: new FramePacket() };
function pass(level = (_mesh: number) => 0, want = (_mesh: number) => {}): { meshes: SplashMeshes; draws: { mesh: number; first: number; count: number; flags: number; kind: number }[]; ring: WaterHitRing } {
  const draws: { mesh: number; first: number; count: number; flags: number; kind: number }[] = [];
  const effect = new Float32Array(4);
  const assets = { table: { find: (id: string) => SPLASH_MESHES.indexOf(id as (typeof SPLASH_MESHES)[number]), error: [[0, 0.03, 0.08], [0, 0.03, 0.08], [0, 0.03, 0.08]] }, choose: () => 0, level, want };
  const put = { effect, draw: (mesh: number, _level: number, _buffer: number, first: number, count: number, _ox: number, _oy: number, _oz: number, flags: number) => {
    draws.push({ mesh, first, count, flags, kind: effect[0]! });
    drawing.p.drawCount++;
  } };
  const meshes = new SplashMeshes(compileContent(CORE_CONTENT).registry!, assets as never, put as never, () => null);
  const ring = new WaterHitRing();
  meshes.hits = ring;
  return { meshes, draws, ring };
}

/** A frame of `tier` at `now`, its camera at the origin looking along +z. */
function frame(tier: string, now: number): { f: never; p: FramePacket } {
  const cam = new Camera();
  [cam.x, cam.y, cam.z, cam.yaw, cam.pitch] = [0, 1.7, 0, 0, -0.05];
  cam.aspect = 16 / 9;
  cam.update();
  const p = new FramePacket();
  p.tier = tierOf(tier);
  drawing.p = p;
  return { f: { packet: p, cam, tier: p.tier, now, viewHeight: 720, remote: null, world: { hf: null } } as never, p };
}

test("a pitched car lifts water at the low end before the far end", () => {
  const { meshes, draws, ring } = pass();
  const hit = ring.push("plunge", 0, 20, 0, 1000, 30, 1, 10.5, 0, 0, 12, 1);
  hit.contactYaw = Math.PI / 2;
  hit.contactAspect = 2.4;
  hit.contactLead = 1;
  const rim = (ms: number, turn: number, height: number): number[] => {
    draws.length = 0;
    const { f, p } = frame("high", 1000 + ms);
    meshes.draw(f);
    expect(draws).toHaveLength(1);
    const a = turn * 2 * Math.PI;
    splashVertex(out, SPLASH_CROWN, Math.cos(a), Math.sin(a), height, turn, p.transient, 0);
    return [out[0]!, out[1]! + 1.7, out[2]! - 20];
  };
  expect(rim(50, 0.25, 1)[1]).toBeGreaterThan(0.15);
  expect(rim(50, 0.75, 1)[1]).toBeCloseTo(0, 5);
  expect(rim(450, 0.75, 1)[1]).toBeGreaterThan(0.12);
  const nose = rim(450, 0.25, 0), tail = rim(450, 0.75, 0);
  const left = rim(450, 0, 0), right = rim(450, 0.5, 0);
  expect(nose[0]! - tail[0]!).toBeGreaterThan(1.7 * (right[2]! - left[2]!));
  expect((nose[0]! + tail[0]!) / 2).toBeCloseTo(-2.4, 0);
});

test("a hard car landing throws scattered crests higher than its main sheet", () => {
  putSplash(bytes, 0, 0, 0, 0, 0.37, 1, 10.5, 0.37, 0, 0, 1, false, 0, 2.4, 0);
  const heights: number[] = [];
  for (let j = 0; j < 96; j++) {
    const angle = j * 2 * Math.PI / 96;
    splashVertex(out, SPLASH_CROWN, Math.cos(angle), Math.sin(angle), 1, j / 96, bytes, 0);
    heights.push(out[1]!);
  }
  heights.sort((a, b) => a - b);
  expect(heights[95]!).toBeGreaterThan(2.0);
  expect(heights[48]!).toBeLessThan(0.65 * heights[95]!);
  expect(heights[95]!).toBeLessThan(10.5 ** 2 / (2 * G));
});

test("air separates the tall water strands above the car's connected rim", () => {
  putSplash(bytes, 0, 0, 0, 0, 0.33, 1, 10, 0.37, 0, 0, 1, false, 1.2, 2.3, 0.45);
  const covered = (v: number): number => {
    let seen = 0;
    const cover = [0, 0];
    for (let j = 0; j < 512; j++) {
      const u = j / 512, a = 2 * Math.PI * u;
      splashVertex(out, SPLASH_CROWN, Math.cos(a), Math.sin(a), v, u, bytes, 0);
      crownCover(out[6]!, v, splashFlat[0]!, splashFlat[1]!, splashFlat[3]!, 0.65, 0.02, cover);
      if (cover[0]! > 0.075) seen++;
    }
    return seen / 512;
  };
  expect(covered(0.06)).toBeGreaterThan(0.75);
  expect(covered(0.6)).toBeGreaterThan(0.03);
  expect(covered(0.6)).toBeLessThan(0.28);
});

test("each tier reserves its nearest new hits and keeps those slots until expiry", () => {
  for (const [tier, limit] of [["medium", 2], ["high", 6], ["ultra", 12], ["lowpoly", 0]] as const) {
    const { meshes, draws, ring } = pass();
    const hits = Array.from({length: 20}, (_, i) =>
      ring.push("plunge", 0, 60 - 2 * i, 0, 1000, 30, 1.7, 9, 0, 0, i, 1));
    meshes.draw(frame(tier, 1020).f);
    expect(meshes.count).toBe(limit);
    expect(hits.filter(h => meshes.claimed(h) > 0).map(h => h.z)).toEqual(hits.map(h => h.z).slice(20 - limit));
    if (limit) expect(draws.map(d => d.count)).toEqual([limit]);
    const late = ring.push("plunge", 0, 8, 0, 1040, 31, 1.7, 9, 0, 0, 99, 1);
    meshes.draw(frame(tier, 1040).f);
    expect(meshes.claimed(late)).toBe(0);
    meshes.draw(frame(tier, 4000).f);
    expect(meshes.count).toBe(0);
    const fresh = ring.push("plunge", 0, 8, 0, 4100, 124, 1.7, 9, 0, 0, 7, 1);
    meshes.draw(frame(tier, 4110).f);
    expect(meshes.claimed(fresh) > 0).toBe(limit > 0);
  }
});

test("an unseen hit, a distant hit and a hit around the eye retain their spray", () => {
  const { meshes, ring } = pass();
  const hits = [-14, 300, 2.4, 16].map((z,i) => ring.push("plunge", 0, z, 0, 1000, 30, 1.7, 9, 0, 0, i, 1));
  meshes.draw(frame("high", 1000).f);
  expect(hits.map(h => meshes.claimed(h))).toEqual([0, 0, 0, 1]);
  const turn = frame("high", 1180).f as import("../../client/core/render/pass.ts").Frame;
  turn.cam.yaw = Math.PI;
  turn.cam.update();
  meshes.draw(turn);
  expect(hits.map(h => meshes.claimed(h))).toEqual([0, 0, 0, 1]);
});

test("a plunge requests both missing meshes and keeps its own spray", () => {
  const wanted: number[] = [];
  let resident = false;
  const { meshes, ring } = pass(() => resident ? 0 : -1, mesh => { wanted.push(mesh); });
  const first = ring.push("plunge", 0, 20, 0, 1000, 30, 1, 9, 0, 0, 7, 1);
  meshes.draw(frame("medium", 1010).f);
  expect(wanted).toEqual([SPLASH_CROWN, SPLASH_COLUMN]);
  expect(meshes.claimed(first)).toBe(0);
  resident = true;
  const next = ring.push("plunge", 0, 20, 0, 1100, 33, 1, 9, 0, 0, 8, 1);
  meshes.draw(frame("medium", 1110).f);
  expect([meshes.claimed(first), meshes.claimed(next)]).toEqual([0, 1]);
});

test("desktop lit tiers use the splash shader and phones use spray", () => {
  for (const tier of TIERS) {
    for (const touch of [false, true]) {
      const t = forTouch(tier, touch), draws = meshesDraw(t);
      expect(draws, `${tier.name} ${touch}`).toBe(!touch && tier.lit);
      expect(tierPrograms(t).includes(PROGRAM.splash)).toBe(draws);
      expect(meshesDraw(tierWithout(t, effectsOff("splashmesh")))).toBe(false);
    }
  }
  const p = new FramePacket();
  p.drawFlags[0] = DRAW_BLEND | DRAW_PLAIN | DRAW_SPLASH;
  p.drawFlags[1] = DRAW_BLEND | DRAW_PLAIN | DRAW_FIRE;
  p.split = 384;
  expect([drawProgram(p, 0, undefined), drawProgram(p, 1, undefined)]).toEqual([PROGRAM.splash, PROGRAM.fire]);
  // Its texts compile and link as far as the fake compiler sees, read the sky and the shadows, and name what they hand on alike.
  for (const name of ["medium", "high", "ultra"]) {
    for (const light of [false, true]) {
      const text = PROGRAMS.splash!(tierOf(name), "rgba", false, light);
      const [vertex, fragment] = [withDefines(text.vertex, text.defines), withDefines(text.fragment, text.defines)];
      expect([...compileErrors(vertex), ...compileErrors(fragment), ...linkErrors(vertex, fragment)]).toEqual([]);
      expect(Object.keys(text.samplers).sort()).toEqual(["uShadow", "uSkyTable"]);
      expect(text.defines.includes("LIGHT_TARGET")).toBe(light && tierOf(name).post !== null);
    }
  }
  // "splash" off draws none of them, and "bursts" off leaves them to it.
  p.drawCount = 2;
  p.drawInstances.fill(3, 0, 2);
  packetWithout(p, effectsOff("bursts"));
  expect([p.drawInstances[0], p.drawInstances[1]]).toEqual([3, 0]);
  packetWithout(p, effectsOff("splash"));
  expect(p.drawInstances[0]).toBe(0);
});

test("where meshes draw a large plunge, its particles' crown steps back, and a small one keeps all of it", () => {
  const reg = compileContent(CORE_CONTENT).registry!, pack = corePack();
  /** The crown's particles asked for by one plunge `size` across on `tier`. */
  const asked = (tier: Tier, size: number, ready = true): number => {
    const details = new Details(reg, pack.header.details, pack.palette, () => null);
    const splashes = new Splashes(details);
    const { meshes, ring } = pass();
    if (ready) splashes.meshShare = h => meshes.claimed(h);
    const crown = details.effectOf("splash/crown"), burst = details.burst.bind(details);
    let n = 0;
    details.burst = ((effect: number, ...rest: number[]) => {
      if (effect === crown) n += rest[8]!;
      return (burst as (...a: number[]) => number)(effect, ...rest);
    }) as typeof details.burst;
    splashes.hits = ring;
    ring.push("plunge", 0, 10, 0, 1000, 30, size, 9, 0, 0, 7, 1);
    const f = frame(tier.name, 1000).f as import("../../client/core/render/pass.ts").Frame;
    f.tier = tier;
    meshes.draw(f);
    splashes.frame(1000, tier);
    return n;
  };
  const high = tierOf("high"), off = tierWithout(high, effectsOff("splashmesh"));
  const [big, bigOff, small, smallOff] = [asked(high, 1.7), asked(off, 1.7), asked(high, 0.3), asked(off, 0.3)];
  expect([bigOff > 4, big]).toEqual([true, 0]);
  expect(asked(high, 1.7, false)).toBe(bigOff);
  expect([small > 0, small]).toEqual([true, smallOff]);
});

test("small impacts blend from the spray to the moving sheet by size", () => {
  const high = tierOf("high");
  expect(meshWeight(high, MESH_LEAST)).toBe(0);
  expect(meshWeight(high, 0.425)).toBeCloseTo(0.5);
  expect(meshWeight(high, 0.5)).toBe(1);
  expect(meshWeight(tierOf("lowpoly"), 2)).toBe(0);
});

test("the sheet stays visible as the player approaches a large impact", () => {
  const { meshes, draws, ring } = pass();
  for (const z of [6, 12]) ring.push("plunge", 0, z, 0, 1000, 30, 1.7, 9, 0, 0, 7, 1);
  const high = frame("high", 1300);
  meshes.draw(high.f);
  expect(draws.map((d) => [d.kind, d.count])).toEqual([[SPLASH_CROWN, 2]]);
  const positions = [0, 1].map((k) => {
    const at = (draws[0]!.first + k) * INSTANCE_BYTES;
    expect(high.p.transient[at + 19]! & 127).toBe(127);
    return new DataView(high.p.transient.buffer, high.p.transient.byteOffset + at).getFloat32(8, true);
  });
  expect(positions).toEqual([12, 6]);
});

test("the server's SplashMeshSize moves where splash geometry starts and takes over", () => {
  const high = tierOf("high");
  expect([meshWeight(high, 0.6, 0.6), meshWeight(high, 0.75, 0.6)]).toEqual([0, 1]);
  expect(meshWeight(high, 0.425, MESH_LEAST)).toBeCloseTo(0.5);
});
