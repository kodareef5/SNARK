// A body drawn into a soul ball or out of it (client/core/render/digitize.ts, characters.ts `digits`, packet.ts
// drawDigit): the card's text against its twin, which programs draw it, its own draw, and a frame with none as it was.
import { expect, test } from "bun:test";
import { TIERS, tierOf } from "../../client/core/assets/tiers.ts";
import { DIGIT_EDGES } from "../../client/core/render/characters.ts";
import { DIGIT_CELL, DIGIT_CLOSE_IN, DIGIT_GLSL, DIGIT_HALF, DIGIT_TINT, digitAt, digitFront, digitShown } from "../../client/core/render/digitize.ts";
import { DRAW_TEXTURED, MAX_DRAWS, type FramePacket } from "../../client/core/render/packet.ts";
import { PROGRAM, PROGRAMS, drawProgram } from "../../client/core/render/programs.ts";
import { MESH_ROWS } from "../../client/core/render/uniforms.ts";
import { TUBE_SADDLE, sceneWorld } from "../fixtures/sceneworld.ts";
import { TUBE } from "../fixtures/textured.ts";

/**
 * DIGIT_GLSL as JavaScript, as a display shows it: its lines are scalar arithmetic, the same in either language, but
 * for the colours, which the helpers mix a channel at a time.
 */
function card(): { digitAt: (...a: number[]) => number[]; digitShown: (c: number[], look: number[]) => number[] } {
  const js = DIGIT_GLSL.replace(/^uniform[^\n]*\n/, "")
    .replace(/#ifdef LIGHT_TARGET[\s\S]*?#else\n([\s\S]*?)#endif\n/, "$1")
    .replace(/^(?:float|vec3) (\w+)\(([^)]*)\) \{$/gm, (_, fn: string, args: string) => `function ${fn}(${args.replace(/\b(?:float|vec3) /g, "")}) {`)
    .replace(/^(\s+)(?:float|vec3) /gm, "$1let ")
    .replace(/\blook\.([xyz])\b/g, (_, c: string) => `look[${"xyz".indexOf(c)}]`)
    .replace(/\b(floor|sqrt|min|max|exp)\(/g, "Math.$1(");
  const helpers = `
    const vec3 = (...v) => v, fract = (v) => v - Math.floor(v), clamp = (v, a, b) => Math.min(b, Math.max(a, v));
    const mix = (a, b, t) => Array.isArray(a) ? a.map((v, k) => v + ((Array.isArray(b) ? b[k] : b) - v) * t) : a + (b - a) * t;
    const smoothstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };`;
  return new Function(`${helpers}\n${js}\nreturn { digitAt, digitShown };`)();
}

const spread = (k: number, by: number): number => (k * by + 0.137) % 1;

test("the card's digitizing text and its twin agree", () => {
  const { digitAt: cardAt, digitShown: shown } = card();
  const twin = [0, 0, 0];
  for (let k = 0; k < 3000; k++) {
    const [x, y, z] = [3 * spread(k, 0.618) - 1.5, 3 * spread(k, 0.377) - 1.5, 3 * spread(k, 0.71) - 1.5];
    const [bx, by, bz] = [4 * spread(k, 0.29) - 2, spread(k, 0.83), 4 * spread(k, 0.47) - 2];
    const [front, amount, wide] = [4 * spread(k, 0.91), spread(k, 0.233) * 1.02, 0.03 * spread(k, 0.53)];
    digitAt(x, y, z, bx, by, bz, front, amount, wide, 0.7 * wide, 1.3 * wide, twin);
    const got = cardAt(x, y, z, bx, by, bz, front, amount, wide, 0.7 * wide, 1.3 * wide);
    for (let c = 0; c < 3; c++) expect(got[c]!).toBeCloseTo(twin[c]!, 9);
    const colour = [spread(k, 0.11), spread(k, 0.37), spread(k, 0.59)];
    const out = shown(colour, twin.map((v) => Math.max(v, 0)));
    for (let c = 0; c < 3; c++) expect(out[c]!).toBeCloseTo(digitShown(twin.map((v) => Math.max(v, 0)), colour[c]!, c), 9);
  }
});

test("nothing goes at amount 0 and all of it at 1, and cells go whole, held to the body", () => {
  const out = [0, 0, 0];
  // A body within a metre of its middle on each axis, the ball 1.5 m off it: its cells lie from 0 to `far` from the ball.
  const far = Math.hypot(2.5, 1.3, 1) + DIGIT_HALF, at = (x: number, y: number, z: number, amount: number): number => digitAt(x, y, z, 1.5, 0.3, 0, digitFront(amount, 0, far), amount, 0.004, 0.004, 0.004, out);
  for (let k = 0; k < 2000; k++) {
    const [x, y, z] = [2 * spread(k, 0.618) - 1, 2 * spread(k, 0.377) - 1, 2 * spread(k, 0.71) - 1];
    expect(at(x, y, z, 0)).toBeGreaterThanOrEqual(0);
    // Before the front moves nothing burns and the wash is all there is.
    expect(at(x, y, z, DIGIT_TINT)).toBe(0);
    expect(out[1]).toBeCloseTo(1, 9);
    expect(at(x, y, z, 1)).toBe(-1);
  }
  // Two points of one cell go together, whatever the amount.
  for (let a = 0.2; a < 1; a += 0.01) expect(at(DIGIT_CELL * 3.1, 0.2, 0.1, a) < 0).toBe(at(DIGIT_CELL * 3.9, 0.22, 0.13, a) < 0);
});

test("the front moves through the body toward the ball", () => {
  const out = [0, 0, 0];
  // Points over a ball of a metre round the body's middle, the soul ball 2 m off along +x: what is left lies toward it.
  const left = (amount: number): number => {
    let sum = 0, n = 0;
    for (let k = 0; k < 4000; k++) {
      const [x, y, z] = [2 * spread(k, 0.618) - 1, 2 * spread(k, 0.377) - 1, 2 * spread(k, 0.71) - 1];
      if (x * x + y * y + z * z > 1 || digitAt(x, y, z, 2, 0, 0, digitFront(amount, 1 - DIGIT_HALF, 3 + DIGIT_HALF), amount, 0.004, 0.004, 0.004, out) < 0) continue;
      sum += x;
      n++;
    }
    return n === 0 ? 1 : sum / n;
  };
  const along = [0.3, 0.5, 0.7, 0.9].map(left);
  expect(Math.abs(left(0))).toBeLessThan(0.02);
  expect(along[0]!).toBeGreaterThan(0);
  for (let k = 1; k < along.length; k++) expect(along[k]!).toBeGreaterThan(along[k - 1]!);
  expect(along.at(-1)!).toBeGreaterThan(0.5);
});

test("the flat program and the textured ones that may drop fragments draw it; the whole ones never drop", () => {
  expect(MESH_ROWS.filter((r) => r.name.startsWith("uDigit")).map((r) => r.name)).toEqual(["uDigit", "uDigitBall"]);
  for (const tier of TIERS) {
    expect(PROGRAMS.flat!(tier, "bc").fragment).toContain("if (digit.x < 0.0) discard;");
    if (!tier.lit) continue;
    for (const name of ["surface", "surfaceUndyed", "surfaceLayer"]) expect(PROGRAMS[name]!(tier, "bc").fragment).toContain("if (digit.x < 0.0) discard;");
    for (const name of ["surfaceWhole", "surfaceUndyedWhole", "surfacePrinted"]) {
      const text = PROGRAMS[name]!(tier, "bc").fragment;
      expect([name, text.includes("uDigit"), text.includes("discard")]).toEqual([name, false, false]);
    }
    // Hair and prints are survivors', which never digitize.
    for (const name of ["surfaceHair", "surfacePrintedCut", "surfacePrintedLayer", "seeThrough", "far"]) expect([name, PROGRAMS[name]!(tier, "bc").fragment.includes("uDigit")]).toEqual([name, false]);
  }
});

test("every column of the draws fits the room their order copies them through", () => {
  const w = sceneWorld();
  const widest = Math.max(...w.scene.put.columns.map((c) => c.length / MAX_DRAWS));
  expect(widest * MAX_DRAWS).toBeLessThanOrEqual(w.scene.put.copy.length);
});

/** A tube wearing its saddle at (32, 25) and one beside it, seen until their meshes have come, on `tier`. */
function stage(tier: string) {
  const w = sceneWorld({}, tierOf(tier));
  w.place(TUBE, 32, 25, { colors: [8, 7, 14, 6], yaw: Math.PI / 2, saddle: TUBE_SADDLE });
  w.place(TUBE, 34.5, 26, { colors: [8, 7, 14, 6], yaw: Math.PI / 2 });
  // The rasterizer takes what the card is sent as it draws, so it draws every frame.
  for (let f = 0; f < 12; f++) w.frame(100);
  return w;
}
const BALL = Float64Array.of(31.2, 0.6, 24.4);
const digits = (ids: number[], amount: number, ball = BALL) => ({ count: ids.length, ids: Int32Array.from(ids), amount: new Float32Array(ids.length).fill(amount), ball: Float64Array.from(ids.flatMap(() => [...ball])) });
/** The columns of a frame's draws that say what is drawn and how. */
const rows = (p: FramePacket): string[] => Array.from({ length: p.drawCount }, (_, d) => [p.drawMesh[d], p.drawLod[d], p.drawSlot[d], p.drawFirst[d], p.drawInstances[d], p.drawFlags[d], (p.drawFlags[d]! & DRAW_TEXTURED) !== 0 ? p.drawMaterial[d] : -1, p.drawPass[d], ...p.drawDigit.subarray(d * 4, d * 4 + 4), ...p.drawDigitBall.subarray(d * 4, d * 4 + 4)].join()).sort();

for (const tier of ["lowpoly", "medium", "high", "ultra"]) {
  test(`on ${tier} a digitizing body and its saddle are draws of their own that may drop fragments`, () => {
    const w = stage(tier), id = w.remote.id[0]!;
    const what = (q: FramePacket, k: number): string => [q.drawMesh[k], q.drawLod[k], q.drawSlot[k], q.drawFlags[k], (q.drawFlags[k]! & DRAW_TEXTURED) !== 0 ? q.drawMaterial[k] : -1, q.drawPass[k], ...q.drawDigit.subarray(k * 4, k * 4 + 4)].join();
    const tubes = (q: FramePacket): number[] => [...Array(q.drawCount).keys()].filter((k) => q.drawMesh[k] === w.mesh(TUBE));
    const first = w.frame(0), plain = rows(first), before = new Set(tubes(first).map((k) => what(first, k)));
    w.scene.characters.digits = digits([id], 0.5);
    const p = w.frame(0);
    const own = [...Array(p.drawCount).keys()].filter((d) => p.drawDigit[d * 4 + 3] !== 0);
    const meshes = new Set(own.map((d) => w.manifest.meshes[p.drawMesh[d]!]!.id));
    expect([...meshes].sort()).toEqual([TUBE, `${TUBE_SADDLE}/worn`].sort());
    // A lit tier draws the tube with its materials, low poly flat.
    expect(own.some((d) => (p.drawFlags[d]! & DRAW_TEXTURED) !== 0)).toBe(tierOf(tier).lit);
    const dropping = [PROGRAM.flat, PROGRAM.surface, PROGRAM.surfaceUndyed, PROGRAM.surfaceLayer];
    for (const d of own) {
      expect(p.drawInstances[d]).toBe(1);
      expect(p.drawDigit[d * 4 + 3]).toBeCloseTo(0.5, 6);
      expect(p.drawDigitBall[d * 4 + 3]).toBeGreaterThan(0.3);
      expect(dropping).toContain(drawProgram(p, d, (p.drawFlags[d]! & DRAW_TEXTURED) !== 0 ? w.manifest.materials![p.drawMaterial[d]!] : undefined));
    }
    // The ball is held to the body's middle: from it, the ball is where it was put.
    const d = own[0]!;
    expect(p.drawDigit[d * 4]! + p.drawDigitBall[d * 4]! + p.camX).toBeCloseTo(BALL[0]!, 3);
    expect(p.drawDigit[d * 4 + 2]! + p.drawDigitBall[d * 4 + 2]! + p.camZ).toBeCloseTo(BALL[2]!, 3);
    // The other tube is drawn as it was but alone in its draw, where the two shared one, and none of it digitizes.
    const other = tubes(p).filter((k) => p.drawDigit[k * 4 + 3] === 0);
    expect(other.length).toBeGreaterThan(0);
    expect(other.every((k) => before.has(what(p, k)) && p.drawInstances[k] === 1)).toBe(true);
    // Listed by no body, or at amount 0, the frame is the one it was.
    w.scene.characters.digits = digits([9999], 0.5);
    expect(rows(w.frame(0))).toEqual(plain);
    w.scene.characters.digits = digits([id], 0);
    expect(rows(w.frame(0))).toEqual(plain);
    w.scene.characters.digits = null;
    expect(rows(w.frame(0))).toEqual(plain);
  });
}

test("a body with no id digitizes by the queue slot it is named for, once", () => {
  const w = stage("medium");
  const ch = w.scene.characters;
  // Named for no queue, an entry with id 0 is no body's.
  ch.digits = digits([0], 0.4);
  const digitizing = (p: FramePacket): number[] => [...Array(p.drawCount).keys()].filter((d) => p.drawDigit[d * 4 + 3] !== 0);
  expect(digitizing(w.frame(0))).toEqual([]);
  // Named, it is the next creature queued, the nearer tube with its saddle, and that one alone.
  ch.digitNext = 1;
  const p = w.frame(0), own = digitizing(p);
  expect(new Set(own.map((d) => w.manifest.meshes[p.drawMesh[d]!]!.id))).toEqual(new Set([TUBE, `${TUBE_SADDLE}/worn`]));
  expect(own.every((d) => p.drawInstances[d] === 1)).toBe(true);
  expect(ch.digitNext).toBe(0);
  expect(digitizing(w.frame(0))).toEqual([]);
});

test("on the software picture, amount 0 draws the whole body, 1 none of it, and what is left lies toward the ball", () => {
  const w = stage("medium");
  const id = w.remote.id[0]!;
  const pixels = (): { n: number; x: number } => {
    let n = 0, x = 0;
    for (let at = 0; at < w.raster.pickId.length; at++) if (w.raster.pickId[at] === id) (n++, (x += at % w.raster.width));
    return { n, x: n ? x / n : 0 };
  };
  w.frame(0);
  const whole = pixels();
  expect(whole.n).toBeGreaterThan(100);
  w.scene.characters.digits = digits([id], 1e-6);
  w.frame(0);
  expect(pixels().n).toBe(whole.n);
  w.scene.characters.digits = digits([id], 1);
  w.frame(0);
  expect(pixels().n).toBe(0);
  // Half gone with the ball off either side: what is left lies on the ball's side of the whole body.
  const sides = [-1.6, 1.6].map((dx) => {
    w.scene.characters.digits = digits([id], 0.6, Float64Array.of(32 + dx, 0.6, 25));
    w.frame(0);
    return pixels();
  });
  expect(sides.every((s) => s.n > 0 && s.n < whole.n)).toBe(true);
  expect(Math.sign(sides[0]!.x - whole.x)).toBe(-Math.sign(sides[1]!.x - whole.x));
  expect(Math.abs(sides[0]!.x - sides[1]!.x)).toBeGreaterThan(2);
});

test("the front comes in from the box to the farthest joint at once, then eases out toward the ball", () => {
  const [near, far, outer] = [0.5, 2, 3];
  const edge = digitFront(0, near, far, outer) - outer;
  expect(digitFront(DIGIT_TINT, near, far, outer)).toBeCloseTo(outer + edge, 9);
  expect(digitFront(DIGIT_TINT + DIGIT_CLOSE_IN * (1 - DIGIT_TINT), near, far, outer)).toBeCloseTo(far + edge, 9);
  expect(digitFront(1, near, far, outer)).toBeCloseTo(near, 9);
  // Past halfway through the body's depth before half the time, so the silhouette breaks early.
  const sweep = (amount: number) => (far + edge - digitFront(amount, near, far)) / (far + edge - near);
  expect(sweep(0.3)).toBeGreaterThan((0.3 - DIGIT_TINT) / (1 - DIGIT_TINT) + 0.1);
  expect(sweep(0.6)).toBeGreaterThan(0.75);
  for (let a = DIGIT_TINT; a < 0.98; a += 0.02) expect(digitFront(a + 0.02, near, far, outer)).toBeLessThan(digitFront(a, near, far, outer));
});

test("a digitizing body's front is timed on its joints, and gives back points on it near the front", () => {
  const w = stage("medium");
  const id = w.remote.id[0]!, ch = w.scene.characters;
  const at = (amount: number) => {
    const d = { ...digits([id], amount), edges: new Int32Array(1), edge: new Float64Array(DIGIT_EDGES * 3) };
    ch.digits = d;
    const p = w.frame(0);
    const k = [...Array(p.drawCount).keys()].find((n) => p.drawMesh[n] === w.mesh(TUBE) && p.drawDigit[n * 4 + 3] !== 0)!;
    return { d, front: p.drawDigitBall[k * 4 + 3]! };
  };
  // Before the sweep, past the whole box; at half, within the body; no points before the sweep or once it is gone.
  const start = at(DIGIT_TINT / 2), mid = at(0.5);
  expect(start.d.edges[0]).toBe(0);
  expect(mid.front).toBeLessThan(start.front);
  expect(mid.d.edges[0]).toBeGreaterThan(0);
  for (let j = 0; j < mid.d.edges[0]!; j++) {
    const e = mid.d.edge.subarray(j * 3, j * 3 + 3);
    const away = Math.hypot(e[0]! - BALL[0]!, e[1]! - BALL[1]!, e[2]! - BALL[2]!);
    expect(Math.abs(away - mid.front)).toBeLessThan(0.6);
    // On the tube, which stands at (32, 25).
    expect(Math.hypot(e[0]! - 32, e[2]! - 25)).toBeLessThan(2);
  }
  expect(at(1).d.edges[0]).toBe(0);
});
