// The baked splashes (client/core/render/splash-flipbook.ts): which hits a book draws, how it is scaled and played, the
// frame it shows, the card's bytes and pixels, the pass, and the particles and meshes stepping aside for it.

import { expect, test } from "bun:test";
import { TIERS, forTouch, tierOf } from "../../client/core/assets/tiers.ts";
import { Details } from "../../client/core/details/details.ts";
import { effectsOff, packetWithout, tierWithout } from "../../client/core/passes.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { DRAW_BLEND, DRAW_FLIPBOOK, DRAW_PLAIN, DRAW_SPLASH, DRAW_WATER, FramePacket } from "../../client/core/render/packet.ts";
import { PROGRAM, PROGRAMS, UNIT, drawProgram, tierPrograms, withDefines } from "../../client/core/render/programs.ts";
import { ACROSS, BOOKS, CAP, CARD_MESH, FRAMES, FRAME_STEPS, METRE_STEPS, MOTION, STEEP_TAKE, SplashFlipbook, TAKE_REACH, bandOf, bookOf, cardNormal, cardPixel, cardShows, cardWhite, cardsOf, cellPoint, frameAt, played, putCard, takes, type Book } from "../../client/core/render/splash-flipbook.ts";
import { meshWeight } from "../../client/core/render/splash-meshes.ts";
import { Splashes } from "../../client/core/render/splashes.ts";
import { WaterHit, WaterHitRing } from "../../client/core/water-hits.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { INSTANCE_BYTES } from "../../shared/pack/pack.ts";
import { cardMeshes } from "../../tools/pack/splash.ts";
import { compileErrors, linkErrors } from "../fixtures/glsl.ts";
import { corePack } from "../fixtures/pack.ts";
import "../../client/core/render/splash-late.ts";

const G = 9.81;
const BOOK: Book = { name: "test", kind: "plunge", band: "big", size: 1, speed: 10.8, view: 8, under: 0.15, fps: 24, top: 4 };

function hit(kind: WaterHit["kind"], size: number, speed: number, seed: number, x = 0, z = 20, level = 0): WaterHit {
  const h = new WaterHit();
  Object.assign(h, { kind, size, speed, seed, x, z, y: level, level, at: 1000 });
  return h;
}

test("a book is chosen by the hit's kind and size, and within its band by its seed", () => {
  expect([bandOf("plunge", 1.7), bandOf("plunge", 0.9), bandOf("plunge", 0.4), bandOf("plunge", 0.2)]).toEqual(["big", "big", "medium", null]);
  expect([bandOf("slap", 1), bandOf("slap", 0.3), bandOf("step", 2), bandOf("shot", 2), bandOf("skim", 2)]).toEqual(["slap", null, null, null, null]);
  const books: Book[] = [{ ...BOOK, name: "a" }, { ...BOOK, name: "b", band: "medium" }, { ...BOOK, name: "c" }, { ...BOOK, name: "d", band: "slap", kind: "slap" }];
  const seen = new Set<number>();
  for (let seed = 0; seed < 200; seed++) {
    const k = bookOf("plunge", 1.5, seed * 7919, books);
    expect([0, 2]).toContain(k);
    seen.add(k);
    // The same hit always picks the same book.
    expect(bookOf("plunge", 1.5, seed * 7919, books)).toBe(k);
  }
  expect([...seen].sort()).toEqual([0, 2]);
  expect([bookOf("plunge", 0.5, 3, books), bookOf("slap", 1, 3, books), bookOf("plunge", 0.1, 3, books)]).toEqual([1, 3, -1]);
  // A band with no book draws none.
  expect(bookOf("slap", 1, 3, [BOOK])).toBe(-1);
});

test("a card is as wide as L says, no higher than v² / 2g allows, and plays as long as the root of its height", () => {
  const at = (L: number, v: number, seed = 0) => played(BOOK, L, v, seed);
  // Seed 0's jitter: the same for every size, so ratios are clean.
  const one = at(1, 10.8)!, two = at(2, 30)!, four = at(4, 60)!;
  expect(two.wide / one.wide).toBeCloseTo(2, 6);
  expect(four.wide / one.wide).toBeCloseTo(4, 6);
  expect(two.high / one.high).toBeCloseTo(2, 6);
  // Four times as high plays twice as long.
  expect(four.seconds / one.seconds).toBeCloseTo(2, 6);
  // The height is capped, the width is not: a slower hit is lower, not narrower.
  const slow = at(1.7, 9)!;
  expect(slow.wide).toBeCloseTo((one.wide * 1.7), 6);
  expect(slow.high * (BOOK.top / BOOK.view)).toBeLessThanOrEqual((CAP * 81) / (2 * G) + 1e-9);
  expect(slow.high).toBeLessThan(slow.wide);
  // Squashed past use, it is the particles'.
  expect(at(1.7, 4)).toBeNull();
  // Variety: within a few hundredths, and mirrored on half the seeds.
  let mirrored = 0;
  for (let seed = 1; seed < 400; seed++) {
    const p = at(1, 10.8, seed * 2654435761)!;
    expect(Math.abs(p.wide / BOOK.view - 1)).toBeLessThan(0.0501);
    expect(p.seconds / one.seconds).toBeGreaterThan(0.85);
    expect(p.seconds / one.seconds).toBeLessThan(1.15);
    mirrored += p.mirror ? 1 : 0;
  }
  expect(mirrored).toBeGreaterThan(150);
  expect(mirrored).toBeLessThan(250);
});

test("the frame goes from the first to the last over the card's time, and none after", () => {
  expect(frameAt(0, 2)).toBe(0);
  expect(frameAt(1, 2)).toBeCloseTo((FRAMES - 1) / 2, 9);
  expect(frameAt(1.999, 2)).toBeLessThan(FRAMES - 1);
  expect(frameAt(1.999, 2)).toBeGreaterThan(FRAMES - 1.1);
  expect(Number.isNaN(frameAt(2, 2))).toBe(true);
  expect(Number.isNaN(frameAt(-0.01, 2))).toBe(true);
  // Cells: eight across, row 0 at the top, t up within a cell.
  const uv = [0, 0];
  cellPoint(0, 0.5, 0.5, uv);
  expect(uv).toEqual([0.0625, 0.0625]);
  cellPoint(9, 0.5, 1, uv);
  expect(uv[0]).toBeCloseTo(1.5 / ACROSS, 9);
  expect(uv[1]).toBeCloseTo((1 + 0.002) / ACROSS, 9);
  cellPoint(63, 0, 0, uv);
  expect(uv[0]).toBeCloseTo((7 + 0.002) / ACROSS, 9);
  expect(uv[1]).toBeCloseTo((8 - 0.002) / ACROSS, 9);
});

test("a card goes as the eye rises over it, comes into it, or goes far off, and is whole from the side", () => {
  expect(cardShows(0, -2, 20, 10)).toBeCloseTo(1, 6);
  expect(cardShows(0, -30, 20, 10)).toBe(0);
  expect(cardShows(0, -2, 2, 10)).toBe(0);
  expect(cardShows(0, -2, 120, 10)).toBe(0);
  const rising = [2, 8, 12, 16, 20, 24].map((up) => cardShows(0, -up, 20, 10));
  for (let k = 1; k < rising.length; k++) expect(rising[k]!).toBeLessThanOrEqual(rising[k - 1]!);
  // A hit is taken only near, from the side, on a tier with cards, by a band with a book.
  const high = tierOf("high");
  const h = hit("plunge", 1.7, 10.8, 5, 0, 7);
  expect(takes(h, 0, 2, 0, high)).toBe(true);
  // An eye 3 m from a rex is inside its splash.
  expect(takes(h, 0, 2, 4, high)).toBe(false);
  expect(takes(h, 0, 2, 0, tierOf("lowpoly"))).toBe(false);
  expect(takes(h, 0, 2, 0, forTouch(high, true))).toBe(false);
  expect(takes(h, 0, 2, 0, tierWithout(high, effectsOff("flipbook")))).toBe(false);
  expect(takes(h, 0, 2, 0, high, () => false)).toBe(false);
  expect(takes(h, 0, 2, -TAKE_REACH, high)).toBe(false);
  expect(takes(h, 0, STEEP_TAKE * 7 + 1, 0, high)).toBe(false);
  expect(takes(h, 0, -1, 0, high)).toBe(false);
  expect(takes(hit("plunge", 0.2, 10.8, 5), 0, 2, 0, high)).toBe(false);
  expect(takes(hit("step", 1.7, 3, 5), 0, 2, 0, high)).toBe(false);
});

test("a card's bytes say its place, frame, size, mirror and share under water", () => {
  const bytes = new Uint8Array(INSTANCE_BYTES * 2);
  putCard(bytes, 1, 1.5, -2, 30, 41.25, 13.6, 9.2, true, 0.5, 0.15 / 8);
  const v = new DataView(bytes.buffer, INSTANCE_BYTES, INSTANCE_BYTES);
  expect([v.getFloat32(0, true), v.getFloat32(4, true), v.getFloat32(8, true)]).toEqual([1.5, -2, 30]);
  expect(v.getUint16(12, true) / FRAME_STEPS).toBeCloseTo(41.25, 3);
  expect([bytes[INSTANCE_BYTES + 14]! / METRE_STEPS, bytes[INSTANCE_BYTES + 15]! / METRE_STEPS]).toEqual([13.625, 9.25]);
  expect([bytes[INSTANCE_BYTES + 16], bytes[INSTANCE_BYTES + 17], bytes[INSTANCE_BYTES + 18]]).toEqual([1, 128, 5]);
  // The last frame fits the bytes.
  putCard(bytes, 0, 0, 0, 0, FRAMES - 1, 1, 1, false, 1, 0);
  expect(new DataView(bytes.buffer).getUint16(12, true)).toBeLessThan(65536);
});

/** A fake book's maps: cover is the cell's frame over 63 at its left half, white 0.5, the normal (0.6, 0) and a motion of `move` cells right. */
function fakeRead(move: number): (role: number, u: number, v: number, out: Float64Array) => void {
  return (role, u, v, out) => {
    const c = Math.floor(u * ACROSS), r = Math.floor(v * ACROSS), s = u * ACROSS - c;
    const k = r * ACROSS + c;
    if (role === 0) out.set([0.5, 0.5, 0.5, s < 0.5 ? k / (FRAMES - 1) : 0]);
    else if (role === 1) out.set([0.8, 0.5, 0.25, 1]);
    else out.set([0.5 + move * MOTION, 0.5, 0, 1]);
  };
}

test("a pixel blends its frame and the next along the water's motion, and a mirrored card flips its normal", () => {
  const out = new Float64Array(5);
  cardPixel(10, 0.25, 0.5, false, fakeRead(0), out);
  expect(out[0]).toBeCloseTo(10 / 63, 6);
  cardPixel(10.5, 0.25, 0.5, false, fakeRead(0), out);
  expect(out[0]).toBeCloseTo(10.5 / 63, 6);
  expect([out[1], out[2], out[3], out[4]].map((x) => Math.round(x! * 1e6) / 1e6)).toEqual([0.5, 0.6, 0, 0.5]);
  // Moving right a third of a cell a frame: halfway between frames, frame A is read a sixth to the left and B a sixth to the right.
  cardPixel(10.5, 0.6, 0.5, false, fakeRead(1 / 3), out);
  expect(out[0]).toBeCloseTo((0.5 * 10 + 0) / 63, 6);
  cardPixel(10.5, 0.4, 0.5, false, fakeRead(1 / 3), out);
  expect(out[0]).toBeCloseTo((0.5 * 10) / 63, 6);
  cardPixel(10, 0.75, 0.5, true, fakeRead(0), out);
  expect([out[0], out[2]].map((x) => Math.round(x! * 1e6) / 1e6)).toEqual([Math.round((10 / 63) * 1e6) / 1e6, -0.6]);
  // Thick water is whiter; the normal faces the eye where the book's is flat, and right is the card's right.
  expect(cardWhite(0.2, 0)).toBeCloseTo(0.52, 6);
  expect(cardWhite(0.2, 2)).toBeCloseTo(0.82, 6);
  expect(cardWhite(1, 2)).toBe(1);
  const n = [0, 0, 0];
  cardNormal(0, 0, 0, 10, n);
  expect(n.map((x) => Math.round(x * 1e6) / 1e6 + 0)).toEqual([0, 0, -1]);
  cardNormal(1, 0, 0, 10, n);
  expect(n.map((x) => Math.round(x * 1e6) / 1e6 + 0)).toEqual([-1, 0, 0]);
});

/** A frame of `tier` at `now`, the camera 1.7 m up at the origin looking along +z, over the sea. */
function frame(tier: string, now: number, p = new FramePacket()): { f: never; p: FramePacket } {
  const cam = new Camera();
  [cam.x, cam.y, cam.z, cam.yaw, cam.pitch] = [0, 1.7, 0, 0, -0.05];
  cam.aspect = 16 / 9;
  cam.update();
  p.tier = tierOf(tier);
  const hf = { waterAt: () => 0, heightAt: () => -5 };
  return { f: { packet: p, cam, tier: p.tier, now, viewHeight: 720, remote: null, world: { hf } } as never, p };
}

function pass(books = 2): { book: SplashFlipbook; draws: { mesh: number; first: number; count: number; flags: number; material: number }[]; asked: number[]; ring: WaterHitRing; p: FramePacket } {
  const draws: { mesh: number; first: number; count: number; flags: number; material: number }[] = [];
  const asked: number[] = [];
  const p = new FramePacket();
  const materials = BOOKS.map((b, k) => ({ id: k < books ? `core:splash/${b.name}` : "other" }));
  const assets = { table: { find: (id: string) => (id === CARD_MESH ? 7 : -1), materials }, residency: { mapsSide: () => 2048, material: (m: number) => asked.push(m) } };
  const put = { draw: (mesh: number, _level: number, _buffer: number, first: number, count: number, _ox: number, _oy: number, _oz: number, flags: number) => {
    draws.push({ mesh, first, count, flags, material: -1 });
    p.drawCount++;
  } };
  const book = new SplashFlipbook(assets as never, put as never);
  const ring = new WaterHitRing();
  book.hits = ring;
  return { book, draws, asked, ring, p };
}

test("the pass draws the nearest cards the tier allows, one draw a book with its material, and asks for its books near water", () => {
  const { book, draws, asked, ring, p } = pass();
  // Read once so the eye is known, then twelve rex plunges ahead, 6 to 8.2 m off, inside the meshes' near band, a dodo and a step.
  book.draw(frame("high", 900, p).f);
  for (let k = 0; k < 12; k++) ring.push("plunge", 0, 6 + 0.2 * k, 0, 1000, 30, 1.7, 10.8, 0, 0, 100 + k, 1);
  ring.push("plunge", 0, 8, 0, 1000, 30, 0.2, 9, 0, 0, 200, 1);
  ring.push("step", 0, 8, 0, 1000, 30, 0.5, 2, 0, 0, 201, 1);
  const high = frame("high", 1500, p);
  book.draw(high.f);
  // No more are taken than the tier draws at once: the rest keep their particles.
  expect(book.count).toBe(tierOf("high").splashCards);
  expect(draws.reduce((n, d) => n + d.count, 0)).toBe(tierOf("high").splashCards);
  for (const d of draws) expect([d.mesh, (d.flags & DRAW_FLIPBOOK) === DRAW_FLIPBOOK, (d.flags & DRAW_BLEND) !== 0]).toEqual([7, true, true]);
  // Each draw names its book's material.
  expect(Array.from(p.drawMaterial.subarray(0, draws.length)).every((m) => m === 0 || m === 1)).toBe(true);
  expect(asked.length).toBeGreaterThan(0);
  // Medium draws two, ultra the four taken, low poly none.
  for (const [tier, n] of [["medium", 2], ["ultra", 4], ["lowpoly", 0]] as const) {
    draws.length = 0;
    p.drawCount = 0;
    p.transientCount = 0;
    book.draw(frame(tier, 1500, p).f);
    expect(draws.reduce((s, d) => s + d.count, 0), tier).toBe(n);
  }
  // Played out, a card is let go.
  book.draw(frame("high", 1000 + 10000, p).f);
  expect(book.count).toBe(0);
});

test("the books are not asked for until water is first near, then for a while after", () => {
  const { book, asked, p } = pass();
  const dry = (now: number): never => {
    const { f } = frame("high", now, p);
    (f as { world: unknown }).world = { hf: { waterAt: () => NaN, heightAt: () => 0 } };
    return f;
  };
  for (let k = 0; k < 700; k++) book.draw(dry(1000 + 16 * k));
  expect(asked.length).toBe(0);
  book.draw(frame("high", 20000, p).f);
  expect(asked.length).toBeGreaterThan(0);
  asked.length = 0;
  book.draw(dry(20016));
  expect(asked.length).toBeGreaterThan(0);
});

test("hits at once past the tier's cards keep their particles, and each hit is answered once", () => {
  const { book, draws, ring, p } = pass();
  book.draw(frame("medium", 900, p).f);
  const hits = [0, 1, 2].map((k) => ring.push("plunge", 0.5 * k, 7, 0, 1000, 30, 1.7, 10.8, 0, 0, 300 + k, 1));
  // The particles ask first, as splashes.ts does, then the pass reads the same hits.
  const first = hits.map((h) => book.claim(h));
  expect(first).toEqual([true, true, false]);
  p.drawCount = 0;
  p.transientCount = 0;
  book.draw(frame("medium", 1100, p).f);
  expect(draws.reduce((n, d) => n + d.count, 0)).toBe(2);
  expect(hits.map((h) => book.claim(h))).toEqual(first);
  // Once the cards have played out, a new hit is taken again.
  const later = ring.push("plunge", 0, 7, 0, 9000, 300, 1.7, 10.8, 0, 0, 400, 1);
  book.draw(frame("medium", 9000, p).f);
  expect(book.claim(later)).toBe(true);
});

test("the tiers that draw cards are medium and up, not a phone, and a card's draw takes the flipbook program on the sea's units", () => {
  for (const tier of TIERS) {
    for (const touch of [false, true]) {
      const t = forTouch(tier, touch), n = cardsOf(t);
      expect(n > 0, `${tier.name} ${touch}`).toBe(!touch && tier.lit);
      expect(tierPrograms(t).includes(PROGRAM.flipbook)).toBe(n > 0);
      expect(cardsOf(tierWithout(t, effectsOff("flipbook")))).toBe(0);
    }
  }
  const p = new FramePacket();
  p.drawFlags[0] = DRAW_BLEND | DRAW_PLAIN | DRAW_FLIPBOOK;
  p.drawFlags[1] = DRAW_BLEND | DRAW_PLAIN | DRAW_SPLASH;
  p.drawFlags[2] = DRAW_BLEND | DRAW_WATER;
  p.split = 384;
  expect([0, 1, 2].map((d) => drawProgram(p, d, undefined))).toEqual([PROGRAM.flipbook, PROGRAM.splash, PROGRAM.water]);
  for (const name of ["medium", "high", "ultra"]) {
    for (const light of [false, true]) {
      const text = PROGRAMS.flipbook!(tierOf(name), "rgba", false, light);
      const [vertex, fragment] = [withDefines(text.vertex, text.defines), withDefines(text.fragment, text.defines)];
      expect([...compileErrors(vertex), ...compileErrors(fragment), ...linkErrors(vertex, fragment)]).toEqual([]);
      expect(text.samplers).toEqual({ uSkyTable: UNIT.sky, uShadow: UNIT.shadow, uBase: UNIT.maps, uMask: UNIT.maps + 3, uMotion: UNIT.maps + 4 });
    }
  }
  // "water" off keeps a card's bit of the sea, and "splash" off draws none.
  p.drawCount = 3;
  p.drawInstances.fill(2, 0, 3);
  packetWithout(p, effectsOff("water"));
  expect(p.drawFlags[0]! & DRAW_FLIPBOOK).toBe(DRAW_FLIPBOOK);
  packetWithout(p, effectsOff("splash"));
  expect(p.drawInstances[0]).toBe(0);
  // Its mesh is the unit square, two triangles.
  const card = cardMeshes().find((m) => m.id === CARD_MESH)!;
  expect([Array.from(card.lods[0]!.positions), card.lods[0]!.indices.length]).toEqual([[0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0], 6]);
});

test("where a book draws a hit, the particles' crown, entry, column and curtain step aside and the meshes leave it", () => {
  const reg = compileContent(CORE_CONTENT).registry!, pack = corePack();
  /** Particles asked for by one plunge of `size`, by part, with the books taking it or not. */
  const asked = (size: number, taken: boolean): Record<string, number> => {
    const details = new Details(reg, pack.header.details, pack.palette, () => null);
    const splashes = new Splashes(details);
    splashes.flipbook = () => taken;
    const parts = ["crown", "entry", "column", "curtain", "drops", "mist"];
    const ids = parts.map((part) => details.effectOf(`splash/${part}`));
    const n: Record<string, number> = Object.fromEntries(parts.map((part) => [part, 0]));
    const burst = details.burst.bind(details);
    details.burst = ((effect: number, ...rest: number[]) => {
      const k = ids.indexOf(effect);
      if (k >= 0) n[parts[k]!] += rest[8]!;
      return (burst as (...a: number[]) => number)(effect, ...rest);
    }) as typeof details.burst;
    const ring = new WaterHitRing();
    splashes.hits = ring;
    ring.push("plunge", 0, 10, 0, 1000, 30, size, 10.8, 0, 0, 7, 1);
    for (let t = 1000; t < 4000; t += 16) splashes.frame(t, tierOf("high"));
    return n;
  };
  const [whole, taken] = [asked(1.7, false), asked(1.7, true)];
  expect([whole.crown! > 0, whole.column! > 0, whole.curtain! > 0, whole.entry! > 0]).toEqual([true, true, true, true]);
  expect([taken.crown, taken.entry, taken.column, taken.curtain]).toEqual([0, 0, 0, 0]);
  expect([taken.drops, taken.mist]).toEqual([whole.drops, whole.mist]);
  // A book is the meshes' near band: on high it is taken while they are out, and not past where they are whole.
  const high = tierOf("high"), h = hit("plunge", 1.7, 10.8, 5);
  const shown = (z: number): number => (takes(h, 0, 2, 20 - z, high) ? cardShows(0, -2, z, 13.6) * (1 - meshWeight(high, 1.7, 0, -2, z)) : 0);
  expect(meshWeight(high, 1.7, 0, -2, 7)).toBe(0);
  expect(shown(7)).toBeGreaterThan(0.5);
  expect(meshWeight(high, 1.7, 0, -2, 16)).toBe(1);
  expect(shown(16)).toBe(0);
  // Medium has no meshes, so the book is taken to TAKE_REACH.
  expect(takes(h, 0, 2, 20 - 40, tierOf("medium"))).toBe(true);
});
