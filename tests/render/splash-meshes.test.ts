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
import { AGE_STEPS, CROWN_CAP, JET_AFTER, JET_CAP, MAX_LIVE, MESH_FAR, MESH_LEAST, MESH_NEAR, MESH_STEP, SPLASH_COLUMN, SPLASH_CROWN, SPLASH_GLSL, SPLASH_MESHES, SPLASH_RIBBON, SPLASH_TURN, SPLASH_VERTEX_FLOATS, SplashMeshes, columnCover, crownCover, crownHigh, jetFrom, jetHigh, meshParticles, meshWeight, meshesDraw, putRibbon, putSplash, ribbonCover, risesIn, splashFlat, splashLife, splashScatter, splashVertex } from "../../client/core/render/splash-meshes.ts";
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
    crownCover(u, v, life, seed, size, facing, pixel, twin);
    glsl.crownCover!(u, v, life, seed, size, facing, pixel).forEach((x, c) => expect(x).toBeCloseTo(twin[c]!, 9));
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
  expect(rising).toBeGreaterThan(0.3);
  expect(rising).toBeLessThan(0.6);
  expect(face(1.25, 0.9, 1)).toBeLessThan(0.35 * face(1.25, 0.1, 0.3));
  expect(face(1.5)).toBeLessThan(0.1 * face(0.8));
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

test("the meshes are a tube, a closed tube and a strip of a few hundred triangles at most, each with coarser levels", () => {
  expect(splashMeshes().map((m) => m.id)).toEqual([...SPLASH_MESHES]);
  expect(splashMeshes().map((m) => m.lods.map((l) => l.indices.length / 3))).toEqual([[336, 128, 48], [252, 88, 30], [78, 28, 8]]);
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
function pass(): { meshes: SplashMeshes; draws: { mesh: number; first: number; count: number; flags: number; kind: number }[]; ring: WaterHitRing } {
  const draws: { mesh: number; first: number; count: number; flags: number; kind: number }[] = [];
  const effect = new Float32Array(4);
  const assets = { table: { find: (id: string) => SPLASH_MESHES.indexOf(id as (typeof SPLASH_MESHES)[number]), error: [[0, 0.03, 0.08], [0, 0.03, 0.08], [0, 0.03, 0.08]] }, choose: () => 0, want: () => {} };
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

test("the pass draws the nearest hits the tier allows, each kind in one draw, the farthest first, and nothing on medium", () => {
  const { meshes, draws, ring } = pass();
  // Twenty rex plunges ahead, 22 to 60 m off, and a dodo and a step that throw up no crown.
  for (let k = 0; k < 20; k++) ring.push("plunge", 0, 22 + 2 * k, 0, 1000, 30, 1.7, 9, 0, 0, 100 + k, 1);
  ring.push("plunge", 0, 8, 0, 1000, 30, MESH_LEAST - 0.1, 9, 0, 0, 200, 1);
  ring.push("step", 0, 8, 0, 1000, 30, 0.5, 2, 0, 0, 201, 1);
  // Its column has begun, its crown not yet ended.
  const now = 1000 + 1000 * (jetFrom(1.7) + 0.2);
  const high = frame("high", now);
  meshes.draw(high.f);
  expect(meshes.count).toBe(20);
  expect(draws.map((d) => [d.mesh, d.kind, d.count, (d.flags & DRAW_SPLASH) === DRAW_SPLASH])).toEqual([[0, SPLASH_CROWN, 6, true], [1, SPLASH_COLUMN, 6, true]]);
  expect([meshes.drawn, meshes.draws]).toEqual([12, 2]);
  // The farthest first, and none past the nearest six.
  const zs = Array.from({ length: 6 }, (_, k) => new DataView(high.p.transient.buffer, high.p.transient.byteOffset + (draws[0]!.first + k) * INSTANCE_BYTES, 12).getFloat32(8, true));
  expect(zs).toEqual([32, 30, 28, 26, 24, 22]);
  // Ultra draws twelve; medium, low poly and a phone none, and the particles stand in.
  draws.length = 0;
  meshes.draw(frame("ultra", now).f);
  expect(draws.map((d) => d.count)).toEqual([12, 12]);
  for (const tier of ["medium", "lowpoly"]) {
    draws.length = 0;
    meshes.draw(frame(tier, now).f);
    expect(draws).toEqual([]);
  }
  // Off, it draws nothing and keeps its hits.
  meshes.on = false;
  meshes.draw(frame("high", now).f);
  expect([draws.length, meshes.count]).toEqual([0, 20]);
  // Once its life is over a hit is let go; more hits than it keeps let go of the oldest.
  meshes.draw(frame("high", 1000 + 1000 * splashLife(1.7, 9) + 1).f);
  expect(meshes.count).toBe(0);
  for (let k = 0; k < MAX_LIVE + 5; k++) ring.push("slap", 0, 10, 0, 5000 + k, 30, 1, 5, 0, 0, 300 + k, 1);
  meshes.draw(frame("high", 5000).f);
  expect(meshes.count).toBe(MAX_LIVE);
});

test("the tiers that draw meshes are high and ultra, not on a phone, and a draw of them takes the splash program", () => {
  for (const tier of TIERS) {
    for (const touch of [false, true]) {
      const t = forTouch(tier, touch), draws = meshesDraw(t);
      expect(draws, `${tier.name} ${touch}`).toBe(!touch && (tier.name === "high" || tier.name === "ultra"));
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
  for (const name of ["high", "ultra"]) {
    for (const light of [false, true]) {
      const text = PROGRAMS.splash!(tierOf(name), "rgba", false, light);
      const [vertex, fragment] = [withDefines(text.vertex, text.defines), withDefines(text.fragment, text.defines)];
      expect([...compileErrors(vertex), ...compileErrors(fragment), ...linkErrors(vertex, fragment)]).toEqual([]);
      expect(Object.keys(text.samplers).sort()).toEqual(["uShadow", "uSkyTable"]);
      expect(text.defines.includes("LIGHT_TARGET")).toBe(light);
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
  const asked = (tier: Tier, size: number): number => {
    const details = new Details(reg, pack.header.details, pack.palette, () => null);
    const splashes = new Splashes(details);
    const crown = details.effectOf("splash/crown"), burst = details.burst.bind(details);
    let n = 0;
    details.burst = ((effect: number, ...rest: number[]) => {
      if (effect === crown) n += rest[8]!;
      return (burst as (...a: number[]) => number)(effect, ...rest);
    }) as typeof details.burst;
    const ring = new WaterHitRing();
    splashes.hits = ring;
    ring.push("plunge", 0, 10, 0, 1000, 30, size, 9, 0, 0, 7, 1);
    splashes.frame(1000, tier);
    return n;
  };
  const high = tierOf("high"), off = tierWithout(high, effectsOff("splashmesh"));
  const [big, bigOff, small, smallOff] = [asked(high, 1.7), asked(off, 1.7), asked(high, 0.3), asked(off, 0.3)];
  expect([bigOff > 4, big]).toEqual([true, Math.max(1, Math.round(bigOff * MESH_STEP))]);
  expect([small > 0, small]).toEqual([true, smallOff]);
});

test("near the eye a plunge is particles alone, far off its meshes are whole, and from above they come in nearer", () => {
  const high = tierOf("high"), medium = tierOf("medium");
  // Level with the eye: none within MESH_NEAR of its sizes, whole past MESH_FAR, and more of it the further off between.
  expect([meshWeight(high, 1.7, 5, -1.7, 0), meshWeight(high, 1.7, 1.7 * MESH_NEAR - 0.2, -1.7, 0), meshWeight(high, 1.7, 1.7 * MESH_FAR + 0.5, -1.7, 0)]).toEqual([0, 0, 1]);
  let last = 0;
  for (let d = 1.7 * MESH_NEAR; d <= 1.7 * MESH_FAR; d += 1) {
    const w = meshWeight(high, 1.7, 0, -1.7, d);
    expect(w).toBeGreaterThanOrEqual(last);
    last = w;
  }
  // Looked down on from 9 m up, 7 m back: whole, where level with it at the same distance it is not.
  const steep = meshWeight(high, 1.7, 7, -9, 0), level = meshWeight(high, 1.7, Math.hypot(7, 9), -1.7, 0);
  expect([steep, level < 1]).toEqual([1, true]);
  // A smaller hit is whole nearer: it is smaller on the screen.
  expect(meshWeight(high, 0.9, 8, -1.7, 0)).toBeGreaterThan(meshWeight(high, 1.7, 8, -1.7, 0));
  // A tier with no meshes, a small hit, and no eye at all.
  expect([meshWeight(medium, 1.7, 40, -1.7, 0), meshWeight(high, MESH_LEAST - 0.01, 40, -1.7, 0), meshWeight(high, 1.7, Infinity, 0, 0)]).toEqual([0, 0, 1]);
  // The particles keep all where the meshes draw none, and step back to MESH_STEP where they are whole.
  expect([meshParticles(0), meshParticles(1), meshParticles(0.5)]).toEqual([1, MESH_STEP, 1 - (1 - MESH_STEP) * 0.5]);
});

test("the pass fades a hit's meshes by its weight, and draws none near the eye", () => {
  const { meshes, draws, ring } = pass();
  // A rex 6 m off and one 12 m off, both ahead of the eye.
  ring.push("plunge", 0, 6, 0, 1000, 30, 1.7, 9, 0, 0, 7, 1);
  ring.push("plunge", 0, 12, 0, 1000, 30, 1.7, 9, 0, 0, 8, 1);
  const high = frame("high", 1000 + 300);
  meshes.draw(high.f);
  expect(draws.map((d) => [d.kind, d.count])).toEqual([[SPLASH_CROWN, 1]]);
  const at = draws[0]!.first * INSTANCE_BYTES, view = new DataView(high.p.transient.buffer, high.p.transient.byteOffset + at, INSTANCE_BYTES);
  const shows = (high.p.transient[at + 19]! & 127) / 127, weight = meshWeight(tierOf("high"), 1.7, 0, -1.7, 12);
  expect([view.getFloat32(8, true), weight > 0.05 && weight < 0.95]).toEqual([12, true]);
  expect(shows).toBeCloseTo(weight, 1);
});

test("a plunge's particle crown steps back by the weight its meshes draw from where the eye is", () => {
  const reg = compileContent(CORE_CONTENT).registry!, pack = corePack();
  const asked = (tier: Tier, eye: number): number => {
    const details = new Details(reg, pack.header.details, pack.palette, () => null);
    const splashes = new Splashes(details);
    const crown = details.effectOf("splash/crown"), burst = details.burst.bind(details);
    let n = 0;
    details.burst = ((effect: number, ...rest: number[]) => {
      if (effect === crown) n += rest[8]!;
      return (burst as (...a: number[]) => number)(effect, ...rest);
    }) as typeof details.burst;
    const ring = new WaterHitRing();
    splashes.hits = ring;
    ring.push("plunge", 0, 10, 0, 1000, 30, 1.7, 9, 0, 0, 7, 1);
    splashes.frame(1000, tier, 0, 1.7, 10 - eye);
    return n;
  };
  const high = tierOf("high"), whole = asked(tierWithout(high, effectsOff("splashmesh")), 5);
  // Near, all of it; far, MESH_STEP of it; between, as much as the meshes leave.
  expect([asked(high, 5), asked(high, 40)]).toEqual([whole, Math.max(1, Math.round(whole * MESH_STEP))]);
  const between = asked(high, 12);
  expect(between).toBe(Math.max(1, Math.round(whole * meshParticles(meshWeight(high, 1.7, 0, -1.7, 12)))));
  expect([between > asked(high, 40), between < whole]).toEqual([true, true]);
});
