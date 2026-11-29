// The teleporter's pad is walked as it is drawn: a low disc with a bevel all round, stepped onto and off from every side
// by a survivor and by a rex, and its terminal post stops a body as a wall does.

import { expect, test } from "bun:test";
import { PAD, PAD_FLOOR } from "../../content/items/teleporter.ts";
import { TICK_DT } from "../../shared/coords.ts";
import { Body, stepBody, type MoveParams } from "../../shared/sim/character.ts";
import { capsuleFree, groundUnder } from "../../shared/world/collide.ts";
import { Heightfield, TERRAIN_CELL } from "../../shared/world/heightfield.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { hullRegistry } from "../fixtures/hulls.ts";
import type { TestWorld } from "../fixtures/world.ts";

const reg = hullRegistry();
const kind = (id: string): number => reg.index.get(id)!;
const survivor = reg.move[kind("core:survivor")]!;
const rex = reg.move[kind("core:rex")]!;
const [X, Z] = [128, 128];

/** Flat ground at 0 with a pad in the middle, turned `yaw` (65536ths). */
function world(yaw = 0): TestWorld {
  const dims = { chunksX: 4, chunksZ: 4 };
  const hf = new Heightfield(dims, TERRAIN_CELL, -32, 1 / 256);
  hf.heights.fill(32 * 256);
  const structs = new StructureStore(dims, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts);
  structs.add(kind("core:teleporter_large"), X, PAD.half, Z, yaw, 7, 15000);
  return { dims, hf, structs, reg, kind };
}

/** The lowest a body may stand over (x, z). */
function rest(w: TestWorld, p: MoveParams, x: number, z: number): number {
  let lo = groundUnder(w.hf, x, z, p.radius);
  if (capsuleFree(w, x, lo, z, p.radius, p.height)) return lo;
  let hi = lo + 5;
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2;
    if (capsuleFree(w, x, mid, z, p.radius, p.height)) hi = mid;
    else lo = mid;
  }
  return hi;
}

/**
 * Walks a body of `p` from (x, z) heading `deg` degrees from +Z until `done` or for `ticks`. It is never in solid. The body
 * where it ended and the highest it stood.
 */
function walk(w: TestWorld, p: MoveParams, x: number, z: number, deg: number, ticks: number, done: (b: Body) => boolean): { b: Body; high: number } {
  const yaw = Math.round((deg / 360) * 65536) & 0xffff;
  const b = new Body();
  [b.x, b.z] = [x, z];
  b.y = rest(w, p, x, z);
  b.grounded = true;
  b.yaw = yaw;
  let high = -Infinity;
  for (let t = 0; t < ticks && !done(b); t++) {
    stepBody(w, b, 0, 127, yaw, 0, 0, p, TICK_DT);
    if (!capsuleFree(w, b.x, b.y, b.z, p.radius, p.height)) throw new Error(`in solid at ${b.x}, ${b.y}, ${b.z} heading ${deg}`);
    if (b.grounded) high = Math.max(high, b.y);
  }
  return { b, high };
}

const from = (r: number, deg: number): [number, number] => [X + Math.sin((deg * Math.PI) / 180) * r, Z + Math.cos((deg * Math.PI) / 180) * r];
const out = (b: Body): number => Math.hypot(b.x - X, b.z - Z);
const floor = PAD.half + PAD_FLOOR;

test("a survivor steps onto the pad from twelve sides, stands on its deck and walks off again", () => {
  const w = world();
  const wrong: string[] = [];
  for (let side = 0; side < 12; side++) {
    // The post stands at +Z: the side through it is walked beside it.
    const deg = side * 30 + (side === 0 ? 8 : 0);
    const [x, z] = from(17, deg);
    const on = walk(w, survivor, x, z, deg + 180, 300, (b) => out(b) < 6);
    if (out(on.b) > 8 || Math.abs(on.b.y - floor) > 0.01) wrong.push(`onto from ${deg}: ${out(on.b).toFixed(2)} m out, ${on.b.y.toFixed(3)} up`);
    // Off the foot a body may keep the last 2 cm of its step down until it next stops, as it does off any piece.
    const off = walk(w, survivor, on.b.x, on.b.z, deg, 300, (b) => out(b) > PAD.foot + 3);
    if (out(off.b) < PAD.foot + 1 || Math.abs(off.b.y) > 0.02) wrong.push(`off toward ${deg}: ${out(off.b).toFixed(2)} m out, ${off.b.y.toFixed(3)} up`);
  }
  expect(wrong).toEqual([]);
});

test("a rex walks up the bevel from eight sides and stands on the deck at the ring's edge", () => {
  const w = world(9000);
  const wrong: string[] = [];
  for (let side = 0; side < 8; side++) {
    const deg = side * 45 + 22.5;
    const [x, z] = from(19, deg);
    // Until its middle is 9 m from the pad's: its flank and head a few metres inside the ring.
    const { b, high } = walk(w, rex, x, z, deg + 180, 600, (q) => out(q) < 9);
    if (Math.abs(high - floor) > 0.01 || Math.abs(b.y - floor) > 0.01 || out(b) > PAD.radius) wrong.push(`from ${deg}: ${out(b).toFixed(2)} m out, ${b.y.toFixed(3)} up`);
  }
  expect(wrong).toEqual([]);
});

test("the deck is level to the ring and past it, and the bevel falls to the ground at its foot", () => {
  const w = world(12345);
  for (const deg of [0, 17, 45, 100, 200, 300]) {
    for (const r of [0, 6, 11.9, 12.1, PAD.rim - 0.05]) {
      const [x, z] = from(r, deg);
      // The post's side is left out: a body there stands beside it.
      if (deg === 0 && r > 12.5) continue;
      expect(rest(w, survivor, x, z)).toBeCloseTo(floor, 2);
    }
    const [x, z] = from(PAD.foot + 0.5, deg + 180);
    expect(rest(w, survivor, x, z)).toBeCloseTo(0, 2);
  }
});

test("the terminal post at +Z stops a survivor walking into it", () => {
  const w = world();
  const { b } = walk(w, survivor, X, Z + 9, 0, 150, () => false);
  expect(b.z).toBeLessThan(Z + PAD.post.at - PAD.post.depth);
  expect(b.z).toBeGreaterThan(Z + PAD.post.at - PAD.post.depth - survivor.radius - 0.05);
});
