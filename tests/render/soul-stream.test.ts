// The soul ball's light stream (client/core/render/soul-stream.ts): glow cards on paths from a body's front into the
// lens, the same from the same ends, seed and tick, only while the ball is open, held to the tier's pool.

import { expect, test } from "bun:test";
import { TIERS } from "../../client/core/assets/tiers.ts";
import { DETAIL, DETAIL_FLOATS, DETAIL_GLOW } from "../../client/core/render/packet.ts";
import { POOL_SHARE, SHOWS_MOST, STREAM_REACH, SoulStream, TRAIL_CARDS, streamCards, streamPoint, streamStrength } from "../../client/core/render/soul-stream.ts";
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
