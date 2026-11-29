// The soul ball's light stream (client/core/render/soul-stream.ts): glow cards on paths from a body's front into the
// lens, the same from the same ends, seed and tick, only while the ball is open, held to the tier's pool.

import { expect, test } from "bun:test";
import { TIERS } from "../../client/core/assets/tiers.ts";
import { DETAIL, DETAIL_FLOATS, DETAIL_GLOW } from "../../client/core/render/packet.ts";
import { LENS_NEAR, POOL_SHARE, SHOWS_MOST, STREAM_REACH, SoulStream, TRAIL_CARDS, streamCards, streamPoint, streamStrength } from "../../client/core/render/soul-stream.ts";
import { BALL_OPENED, BALL_SHUT } from "../../shared/sim/balls.ts";

/** A body 1 m across and 1.6 m tall standing 4 m ahead of the eye, and the lens 0.6 m short of it at 60% of its height. */
const BODY = [0, -1.7, 4] as const, RADIUS = 0.5, HEIGHT = 1.6;
const LENS = [0, -1.7 + 0.6 * HEIGHT, 4 - RADIUS - 0.6] as const;
const MID = (BALL_OPENED + BALL_SHUT) / 2;

const show = (s: SoulStream, tick: number, seed = 7, forming = false, at = 0): number =>
  s.add(BODY[0] + at, BODY[1], BODY[2] + at, RADIUS, HEIGHT, LENS[0] + at, LENS[1], LENS[2] + at, tick, seed, forming);

/** Whether (x, y, z) lies on the body: within its radius of its axis and between its feet and its top. */
const onBody = (p: ArrayLike<number>): boolean =>
  Math.hypot(p[0]! - BODY[0], p[2]! - BODY[2]) <= RADIUS + 1e-9 && p[1]! >= BODY[1] && p[1]! <= BODY[1] + HEIGHT;
const atLens = (p: ArrayLike<number>): boolean => Math.hypot(p[0]! - LENS[0], p[1]! - LENS[1], p[2]! - LENS[2]) < 1e-9;

/** The cards a stream holds, as words. */
function cardsOf(s: SoulStream): number[] {
  const p = { detailCount: 0, detailWords: new Uint32Array(s.count * DETAIL_FLOATS) };
  s.write(p as never);
  return Array.from(p.detailWords);
}

test("every path starts on the body's front and ends in the lens, reversed when forming", () => {
  const p = [0, 0, 0];
  for (let k = -1; k < 200; k++) {
    streamPoint(p, ...BODY, RADIUS, HEIGHT, ...LENS, 11, k, 0, false);
    expect(onBody(p)).toBe(true);
    // On the side toward the lens.
    expect(p[2]!).toBeLessThan(BODY[2]);
    streamPoint(p, ...BODY, RADIUS, HEIGHT, ...LENS, 11, k, 1, false);
    expect(atLens(p)).toBe(true);
    streamPoint(p, ...BODY, RADIUS, HEIGHT, ...LENS, 11, k, 0, true);
    expect(atLens(p)).toBe(true);
    streamPoint(p, ...BODY, RADIUS, HEIGHT, ...LENS, 11, k, 1, true);
    expect(onBody(p)).toBe(true);
  }
  // A path swirls: midway it is off the straight line between its ends.
  const a = [0, 0, 0], m = [0, 0, 0];
  streamPoint(a, ...BODY, RADIUS, HEIGHT, ...LENS, 11, 3, 0, false);
  streamPoint(m, ...BODY, RADIUS, HEIGHT, ...LENS, 11, 3, 0.5, false);
  const line = [0, 1, 2].map((i) => (a[i]! + LENS[i]!) / 2);
  expect(Math.hypot(m[0]! - line[0]!, m[1]! - line[1]!, m[2]! - line[2]!)).toBeGreaterThan(0.01);
});

test("the same ends, seed and tick give the same cards, and another seed others", () => {
  const one = new SoulStream(), two = new SoulStream();
  one.begin(3072);
  two.begin(3072);
  show(one, MID + 0.4, 21);
  show(two, MID + 0.4, 21);
  expect(one.count).toBeGreaterThan(0);
  expect(cardsOf(one)).toEqual(cardsOf(two));
  two.begin(3072);
  show(two, MID + 0.4, 22);
  expect(cardsOf(two)).not.toEqual(cardsOf(one));
  // Every card is a glow, and one tick on they have moved.
  const words = cardsOf(one);
  for (let n = 0; n < one.count; n++) expect((words[n * DETAIL_FLOATS + DETAIL.misc]! >>> 8) & 255).toBe(DETAIL_GLOW);
  two.begin(3072);
  show(two, MID + 1.4, 21);
  expect(cardsOf(two)).not.toEqual(words);
});

test("nothing is drawn before the ball has opened or after it shuts, and it rises and falls", () => {
  const s = new SoulStream();
  for (const tick of [0, BALL_OPENED - 1, BALL_OPENED, BALL_SHUT, BALL_SHUT + 0.5, 47]) {
    s.begin(3072);
    expect([tick, show(s, tick)]).toEqual([tick, 0]);
  }
  expect(streamStrength(BALL_OPENED + 0.5)).toBeLessThan(streamStrength(MID));
  expect(streamStrength(BALL_SHUT - 0.5)).toBeLessThan(streamStrength(MID));
  expect(streamStrength(MID)).toBe(1);
  s.begin(3072);
  expect(show(s, BALL_OPENED + 0.5)).toBeGreaterThan(0);
});

test("a show keeps to a sixteenth of each tier's pool, four to a quarter, and far shows take fewer", () => {
  for (const tier of TIERS) {
    const pool = tier.details.pool, s = new SoulStream();
    s.begin(pool);
    const each: number[] = [];
    for (let i = 0; i < SHOWS_MOST + 2; i++) each.push(show(s, MID, 5 + i, i % 2 === 1, i * 0.01));
    for (const n of each) expect(n).toBeLessThanOrEqual(Math.floor(pool / POOL_SHARE));
    expect([tier.name, s.count <= pool / 4]).toEqual([tier.name, true]);
    expect(each[0]).toBeGreaterThan(0);
    // A trail finds no room once the shows have the quarter.
    if (s.count + TRAIL_CARDS > pool / 4) expect(s.trail(0, 0, 3, 0, 0, 1, 12, 1)).toBe(0);
    expect(streamCards(pool, 60)).toBeLessThan(streamCards(pool, 5));
    expect(streamCards(pool, STREAM_REACH + 1)).toBe(0);
  }
  // Low poly: four shows take at most 96 of its 384.
  expect(streamCards(384, 1)).toBe(24);
});

test("a flying ball's trail lies behind it", () => {
  const s = new SoulStream();
  s.begin(3072);
  const ball = [0.4, -0.2, 3], way = [0.3, 0.2, 1], wl = Math.hypot(...way);
  expect(s.trail(ball[0]!, ball[1]!, ball[2]!, way[0]!, way[1]!, way[2]!, 14, 3)).toBe(TRAIL_CARDS);
  const words = cardsOf(s), floats = new Float32Array(new Uint32Array(words).buffer);
  for (let n = 0; n < s.count; n++) {
    const o = n * DETAIL_FLOATS;
    const ahead = ((floats[o]! - ball[0]!) * way[0]! + (floats[o + 1]! - ball[1]!) * way[1]! + (floats[o + 2]! - ball[2]!) * way[2]!) / wl;
    expect(ahead).toBeLessThan(0);
  }
  // Standing still, it leaves none.
  s.begin(3072);
  expect(s.trail(0, 0, 3, 0, 0, 1, 0, 3)).toBe(0);
});

/** The cards' middles and their widths across, from a stream's words. */
function middles(s: SoulStream): { x: number; y: number; z: number; across: number; along: number }[] {
  const floats = new Float32Array(new Uint32Array(cardsOf(s)).buffer);
  return Array.from({ length: s.count }, (_, n) => {
    const o = n * DETAIL_FLOATS, len = (k: number) => Math.hypot(floats[o + k]!, floats[o + k + 1]!, floats[o + k + 2]!);
    return { x: floats[o]!, y: floats[o + 1]!, z: floats[o + 2]!, across: len(DETAIL.across), along: len(DETAIL.along) };
  });
}

test("fragments fly from the points on the body's edge into the lens, and to them as it forms", () => {
  // A point on the edge high over the body, where no other path of the stream goes.
  const edge = Float64Array.of(BODY[0], BODY[1] + HEIGHT + 1, BODY[2]);
  const high = (s: SoulStream) => middles(s).filter((m) => m.y > BODY[1] + HEIGHT + 0.2).length;
  for (const forming of [false, true]) {
    const s = new SoulStream();
    s.begin(3072);
    s.add(...BODY, RADIUS, HEIGHT, ...LENS, MID, 7, forming);
    expect(high(s)).toBe(0);
    s.begin(3072);
    s.add(...BODY, RADIUS, HEIGHT, ...LENS, MID, 7, forming, edge, 1);
    expect(high(s)).toBeGreaterThan(0);
    // Every one lies about the way from that point to the lens, bowed by a share of it at the most.
    const length = Math.hypot(LENS[0] - edge[0]!, LENS[1] - edge[1]!, LENS[2] - edge[2]!);
    for (const m of middles(s).filter((m) => m.y > BODY[1] + HEIGHT + 0.2)) {
      const t = ((m.x - edge[0]!) * (LENS[0] - edge[0]!) + (m.y - edge[1]!) * (LENS[1] - edge[1]!) + (m.z - edge[2]!) * (LENS[2] - edge[2]!)) / (length * length);
      const off = Math.hypot(m.x - edge[0]! - t * (LENS[0] - edge[0]!), m.y - edge[1]! - t * (LENS[1] - edge[1]!), m.z - edge[2]! - t * (LENS[2] - edge[2]!));
      expect(off).toBeLessThan(0.2 * length);
    }
  }
});

test("the stream is thin streaks: only the halo at the lens is wider than a few centimetres", () => {
  const s = new SoulStream();
  s.begin(3072);
  s.add(...BODY, RADIUS, HEIGHT, ...LENS, MID, 7, false, Float64Array.of(0, -1, 4.2), 1);
  const cards = middles(s);
  const round = cards.filter((m) => Math.min(m.across, m.along) > 0.03);
  // The halo at the lens and its heart alone are round, and small, on the eye's ray to the lens, nearer than the ball.
  expect(round.length).toBe(2);
  const lens = Math.hypot(...LENS);
  for (const r of round) {
    const k = (lens - LENS_NEAR) / lens;
    expect(Math.hypot(r.x - k * LENS[0], r.y - k * LENS[1], r.z - k * LENS[2])).toBeLessThan(1e-3);
    expect(r.across).toBeLessThan(0.2);
  }
  // The rest are long and thin.
  expect(cards.filter((m) => Math.max(m.across, m.along) > 4 * Math.min(m.across, m.along)).length).toBeGreaterThan(cards.length * 0.8);
});

test("a flying ball's glint is brighter full than empty", () => {
  const shows = (full: boolean): number => {
    const s = new SoulStream();
    s.begin(3072);
    expect(s.glint(0, 0, 3, full)).toBe(2);
    const words = cardsOf(s);
    return Array.from({ length: s.count }, (_, n) => (words[n * DETAIL_FLOATS + DETAIL.misc]! >>> 24) * ((words[n * DETAIL_FLOATS + DETAIL.misc]! >>> 16) & 255)).reduce((a, b) => a + b, 0);
  };
  expect(shows(true)).toBeGreaterThan(shows(false));
});
