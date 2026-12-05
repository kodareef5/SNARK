// The field table (shared/sim/fields.ts): its grid answers as a walk over every row would, its radius eases, and a
// change takes effect FIELD_LEAD ticks on with the look before it kept.

import { expect, test } from "bun:test";
import { FIELD_DRY, FIELD_SAFE, FIELD_STOP_IN, FIELD_STOP_OUT, OWNER_WORLD } from "../../shared/sim/field-flags.ts";
import { FIELD_CHARGING, FIELD_DOWN, FIELD_LEAD, FIELD_MOST, FIELD_UP, FieldSet, Fields, PASS_EXEMPT, RULE_ALL, RULE_NONE, RULE_PERMISSION, RULE_TEAM, shields } from "../../shared/sim/fields.ts";
import { Rng } from "../../shared/rng.ts";

const CELLS = 16;
const SIZE = CELLS * 64;

/** The ray against every row, by the table's own reads of a row's look. */
function brute(f: Fields, pass: number, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number, tick: number): { t: number; id: number } {
  let best = Infinity;
  let id = -1;
  for (let i = 0; i < FIELD_MOST; i++) {
    if (f.used[i] === 0 || f.stateAt(i, tick) !== FIELD_UP || f.passes(i, pass, tick)) continue;
    const r = f.radiusAt(i, tick);
    if (!(r > 0)) continue;
    const mx = ox - f.x[i]!, my = oy - f.y[i]!, mz = oz - f.z[i]!;
    const b = mx * dx + my * dy + mz * dz;
    const c = mx * mx + my * my + mz * mz - r * r;
    const disc = b * b - c;
    if (!(disc > 0)) continue;
    const flags = f.flagsAt(i, tick);
    let t: number;
    if (c < 0) {
      if ((flags & FIELD_STOP_OUT) === 0) continue;
      t = -b + Math.sqrt(disc);
    } else {
      if ((flags & FIELD_STOP_IN) === 0) continue;
      t = -b - Math.sqrt(disc);
      if (t < 0) continue;
    }
    if (t <= maxT && t < best) {
      best = t;
      id = i;
    }
  }
  return { t: best, id };
}

/** A table of `n` seeded rows over a 1 km map, some mid-resize, some changed within the lead, of four teams. */
function seeded(seed: number, n: number): Fields {
  const rng = new Rng(seed);
  const f = new Fields(CELLS, CELLS);
  for (let k = 0; k < n; k++) {
    const flags = [FIELD_STOP_IN, FIELD_STOP_IN | FIELD_STOP_OUT, FIELD_STOP_OUT, 0][rng.int(4)]!;
    const rule = [RULE_TEAM, RULE_TEAM, RULE_NONE, RULE_ALL, RULE_PERMISSION][rng.int(5)]!;
    const id = f.add(rng.range(-20, SIZE + 20), rng.range(0, 80), rng.range(-20, SIZE + 20), rng.range(2, 60), 1 + rng.int(4), rule, flags, rng.int(100));
    if (rng.float() < 0.5) f.resize(id, rng.range(1, 60), rng.range(0.5, 4), 100 + rng.int(200));
    if (rng.float() < 0.3) f.setState(id, [FIELD_UP, FIELD_DOWN, FIELD_CHARGING][rng.int(3)]!, 200 + rng.int(200));
  }
  return f;
}

test("a ray through the grid meets the shell a walk over every row meets, seeded", () => {
  for (const seed of [1, 2, 3]) {
    const f = seeded(seed, 40 + seed * 20);
    const rng = new Rng(seed * 77);
    let met = 0;
    for (let q = 0; q < 4000; q++) {
      const ox = rng.range(-40, SIZE + 40), oy = rng.range(-10, 90), oz = rng.range(-40, SIZE + 40);
      let dx = rng.range(-1, 1), dy = rng.range(-0.4, 0.4), dz = rng.range(-1, 1);
      if (q % 50 === 0) dx = dz = 0;
      if (q % 37 === 0) dx = 0;
      const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      dx /= l; dy /= l; dz /= l;
      const maxT = [5, 60, 600][q % 3]!;
      const tick = rng.range(0, 1200);
      const pass = rng.int(5) + (rng.float() < 0.2 ? PASS_EXEMPT : 0);
      const want = brute(f, pass, ox, oy, oz, dx, dy, dz, maxT, tick);
      const got = f.ray(pass, ox, oy, oz, dx, dy, dz, maxT, tick);
      expect([got, f.hit]).toEqual([want.t, want.id]);
      if (want.id >= 0) met++;
    }
    expect(met).toBeGreaterThan(100);
  }
});

test("a gather finds the nearest shells within reach that a walk over every row finds, seeded", () => {
  const f = seeded(9, 120);
  const rng = new Rng(19);
  for (let q = 0; q < 3000; q++) {
    const x = rng.range(-30, SIZE + 30), y = rng.range(0, 80), z = rng.range(-30, SIZE + 30);
    const reach = [1, 8, 16, 40][q % 4]!;
    const tick = rng.range(0, 1200);
    const pass = rng.int(5);
    const want: { id: number; away: number }[] = [];
    for (let i = 0; i < FIELD_MOST; i++) {
      if (f.used[i] === 0 || f.stateAt(i, tick) !== FIELD_UP || f.passes(i, pass, tick)) continue;
      const r = f.radiusAt(i, tick);
      if (!(r > 0)) continue;
      const away = Math.abs(Math.sqrt((x - f.x[i]!) ** 2 + (y - f.y[i]!) ** 2 + (z - f.z[i]!) ** 2) - r);
      if (away < reach) want.push({ id: i, away });
    }
    want.sort((a, b) => a.away - b.away);
    const set = f.gather(x, y, z, reach, tick, pass);
    const got = set ? [...set.id.subarray(0, set.n)] : [];
    expect(got.length).toBe(Math.min(FieldSet.MOST, want.length));
    // Ties aside, the same nearest rows.
    expect(new Set(got.map((i) => Math.round(want.find((w) => w.id === i)!.away * 1e6)))).toEqual(new Set(want.slice(0, got.length).map((w) => Math.round(w.away * 1e6))));
  }
});

test("a radius eases at its pace, and a resize mid-way starts from where it had got to", () => {
  const f = new Fields(4, 4);
  const id = f.add(100, 10, 100, 10, 7, RULE_TEAM, FIELD_STOP_IN, 0);
  expect(f.radiusAt(id, FIELD_LEAD)).toBe(10);
  // At 1 m a second, 10 m more takes 300 ticks from the tick it takes effect.
  f.resize(id, 20, 1, 100);
  expect(f.radiusAt(id, 107)).toBe(10);
  expect(f.radiusAt(id, 108)).toBe(10);
  expect(f.radiusAt(id, 108 + 150)).toBe(15);
  expect(f.radiusAt(id, 108 + 150.5)).toBeCloseTo(15.0166667, 6);
  expect(f.radiusAt(id, 108 + 300)).toBe(20);
  expect(f.radiusAt(id, 5000)).toBe(20);
  // Turned back halfway: it shrinks from 15 to 5 at 2 m a second, and before that change takes effect it was still growing.
  f.resize(id, 5, 2, 250);
  expect(f.radiusAt(id, 257)).toBeCloseTo(10 + (257 - 108) / 30, 9);
  expect(f.radiusAt(id, 258)).toBe(15);
  expect(f.radiusAt(id, 258 + 75)).toBe(10);
  expect(f.radiusAt(id, 258 + 150)).toBe(5);
  // A pace of 0 is at once.
  f.resize(id, 30, 0, 1000);
  expect([f.radiusAt(id, 1007), f.radiusAt(id, 1008)]).toEqual([5, 30]);
});

test("a change takes effect at the lead's end, and before it a shot meets the look kept", () => {
  const f = new Fields(4, 4);
  const id = f.add(100, 0, 100, 10, 7, RULE_TEAM, FIELD_STOP_IN, 50);
  const at = (tick: number): number => f.ray(3, 100, 0, 70, 0, 0, 1, 60, tick);
  // Raised at 50: solid from 58, not before.
  expect(at(57.9)).toBe(Infinity);
  expect(at(58)).toBe(20);
  expect(f.hit).toBe(id);
  // Given to the shooter's team at 100: still a wall to it until 108.
  f.setRule(id, RULE_TEAM, 3, 100);
  expect(at(107)).toBe(20);
  expect(at(108)).toBe(Infinity);
  // Two changes within one lead: the look kept is the one before both, and the last takes effect 8 after it.
  f.setRule(id, RULE_TEAM, 7, 200);
  f.setFlags(id, 0, 203);
  expect(at(207)).toBe(Infinity);
  expect(at(210)).toBe(Infinity);
  expect(at(211)).toBe(Infinity);
  f.setFlags(id, FIELD_STOP_IN, 300);
  expect(at(307)).toBe(Infinity);
  expect(at(308)).toBe(20);
  // Lowered: its shell stops nothing once that takes effect.
  f.setState(id, FIELD_DOWN, 400);
  expect([at(407), at(408)]).toEqual([20, Infinity]);
  expect(f.solid(id, 407)).toBe(true);
  expect(f.solid(id, 408)).toBe(false);
});

test("who passes: the owner's team, everyone, nobody, or a holder of the permission", () => {
  const f = new Fields(4, 4);
  const team = f.add(50, 0, 50, 5, 7, RULE_TEAM, 0, 0);
  const all = f.add(50, 0, 50, 5, 7, RULE_ALL, 0, 0);
  const none = f.add(50, 0, 50, 5, 7, RULE_NONE, 0, 0);
  const perm = f.add(50, 0, 50, 5, 7, RULE_PERMISSION, 0, 0);
  const world = f.add(50, 0, 50, 5, OWNER_WORLD, RULE_TEAM, 0, 0);
  const t = 100;
  expect([f.passes(team, 7, t), f.passes(team, 8, t), f.passes(team, 0, t), f.passes(team, 7 + PASS_EXEMPT, t)]).toEqual([true, false, false, true]);
  expect([f.passes(all, 0, t), f.passes(none, 7, t), f.passes(none, 7 + PASS_EXEMPT, t)]).toEqual([true, false, false]);
  expect([f.passes(perm, 7, t), f.passes(perm, 7 + PASS_EXEMPT, t), f.passes(perm, PASS_EXEMPT, t)]).toEqual([false, true, true]);
  // The world's field is nobody's team, not even team 0's.
  expect([f.passes(world, 0, t), f.passes(world, OWNER_WORLD, t), f.passes(world, 1, t)]).toEqual([false, false, false]);
});

test("a shell shields across it the way its flags say, and a line through a dome from outside", () => {
  const f = new Fields(4, 4);
  f.add(100, 0, 100, 10, 7, RULE_TEAM, FIELD_STOP_IN, 0);
  const tick = 100;
  const set = f.gather(100, 0, 85, 10, tick, 3)!;
  expect(set.n).toBe(1);
  // Outside to inside, and inside to inside.
  expect(shields(set, 100, 0, 85, 100, 0, 95)).toBe(0);
  expect(shields(set, 100, 0, 95, 100, 0, 105)).toBe(-1);
  // Inside to outside passes without STOP_OUT.
  expect(shields(set, 100, 0, 95, 100, 0, 85)).toBe(-1);
  // Both outside, the line through the dome: stopped. Beside it: not.
  expect(shields(set, 85, 0, 100, 115, 0, 100)).toBe(0);
  expect(shields(set, 85, 0, 85, 85, 0, 70)).toBe(-1);
  const g = new Fields(4, 4);
  g.add(100, 0, 100, 10, 7, RULE_TEAM, FIELD_STOP_OUT, 0);
  const out = g.gather(100, 0, 95, 10, tick, 3)!;
  expect([shields(out, 100, 0, 95, 100, 0, 85), shields(out, 100, 0, 85, 100, 0, 95)]).toEqual([0, -1]);
  // Its own team gathers nothing.
  expect(f.gather(100, 0, 85, 10, tick, 7)).toBeNull();
});

test("a safe field holds harm off what is inside it, standing only", () => {
  const f = new Fields(4, 4);
  expect(f.safeAt(100, 0, 100, 0)).toBe(false);
  const id = f.add(100, 0, 100, 10, OWNER_WORLD, RULE_ALL, FIELD_SAFE, 0);
  expect(f.safe).toBe(1);
  expect([f.safeAt(100, 0, 100, 7), f.safeAt(100, 0, 100, 8), f.safeAt(100, 0, 111, 8)]).toEqual([false, true, false]);
  f.free(id);
  expect([f.safe, f.rows, f.safeAt(100, 0, 100, 8)]).toEqual([0, 0, false]);
});

/** The water's top at a point by a walk over every row, as waterTop answers it. */
function bruteTop(f: Fields, x: number, y: number, z: number, top: number, tick: number): number {
  let out = top;
  for (let i = 0; i < FIELD_MOST; i++) {
    if (f.used[i] === 0 || (f.flagsAt(i, tick) & FIELD_DRY) === 0 || f.stateAt(i, tick) !== FIELD_UP) continue;
    const r = f.radiusAt(i, tick), h2 = r * r - (x - f.x[i]!) ** 2 - (z - f.z[i]!) ** 2;
    if (!(h2 > 0) || y >= f.y[i]! + Math.sqrt(h2)) continue;
    out = Math.min(out, f.y[i]! - Math.sqrt(h2));
  }
  return out;
}

test("a dry shell ends the water at its foot below its top, and nowhere else", () => {
  const f = new Fields(4, 4);
  expect(f.waterTop(100, 5, 100, 10, 0)).toBe(10);
  // One that breaks the sea's surface at 10, and one wholly under it.
  f.add(100, 0, 100, 20, OWNER_WORLD, RULE_ALL, FIELD_DRY, 0);
  f.add(200, -20, 200, 5, OWNER_WORLD, RULE_ALL, FIELD_DRY, 0);
  expect(f.dry).toBe(2);
  // Before the lead is out the sea is whole.
  expect(f.waterTop(100, 5, 100, 10, FIELD_LEAD - 1)).toBe(10);
  const t = FIELD_LEAD;
  expect([f.waterTop(100, 5, 100, 10, t), f.waterTop(100, -30, 100, 10, t), f.waterTop(125, 5, 100, 10, t)]).toEqual([-20, -20, 10]);
  expect([f.waterTop(200, -10, 200, 10, t), f.waterTop(200, -20, 200, 10, t), f.waterTop(200, -30, 200, 10, t)]).toEqual([10, -25, -25]);
  expect([f.dryAt(100, 5, 100, t), f.dryAt(200, -10, 200, t), f.dryAt(200, -21, 200, t)]).toEqual([true, false, true]);
});

test("between two dry shells in one column the water ends at the upper one's foot", () => {
  const f = new Fields(4, 4);
  f.add(100, -30, 100, 5, OWNER_WORLD, RULE_ALL, FIELD_DRY, 0);
  f.add(100, -10, 100, 5, OWNER_WORLD, RULE_ALL, FIELD_DRY, 0);
  const t = FIELD_LEAD;
  expect([f.waterTop(100, -20, 100, 10, t), f.waterTop(100, -30, 100, 10, t), f.waterTop(100, -10, 100, 10, t), f.waterTop(100, 0, 100, 10, t)]).toEqual([-15, -35, -15, 10]);
});

test("a dry shell floods as it is set down or its flag taken off, at the lead's end", () => {
  const f = new Fields(4, 4);
  const id = f.add(100, 0, 100, 20, OWNER_WORLD, RULE_ALL, FIELD_DRY, 0);
  f.setState(id, FIELD_DOWN, 100);
  expect([f.waterTop(100, 5, 100, 10, 100 + FIELD_LEAD - 1), f.waterTop(100, 5, 100, 10, 100 + FIELD_LEAD)]).toEqual([-20, 10]);
  const other = f.add(300, 0, 300, 20, OWNER_WORLD, RULE_ALL, FIELD_DRY, 0);
  f.setFlags(other, FIELD_STOP_IN, 200);
  expect([f.waterTop(300, 5, 300, 10, 200 + FIELD_LEAD - 1), f.waterTop(300, 5, 300, 10, 200 + FIELD_LEAD)]).toEqual([-20, 10]);
  f.free(id);
  f.free(other);
  expect(f.dry).toBe(0);
});

test("the water's top through the grid is a walk over every row's, seeded and easing", () => {
  const f = new Fields(CELLS, CELLS);
  const rng = new Rng(11);
  for (let k = 0; k < 40; k++) {
    const id = f.add(rng.float() * SIZE, rng.float() * 60 - 40, rng.float() * SIZE, 4 + rng.float() * 60, OWNER_WORLD, RULE_ALL, k % 3 === 0 ? FIELD_SAFE : FIELD_DRY, 0);
    if (k % 4 === 1) f.resize(id, 4 + rng.float() * 60, 2, 20);
  }
  for (let n = 0; n < 4000; n++) {
    const x = rng.float() * SIZE, y = rng.float() * 120 - 80, z = rng.float() * SIZE, tick = Math.floor(rng.float() * 900);
    expect(f.waterTop(x, y, z, 10, tick)).toBe(bruteTop(f, x, y, z, 10, tick));
  }
});

test("the table holds FIELD_MOST rows on a 1/16 m grid, and a freed row is used again", () => {
  const f = new Fields(4, 4);
  for (let k = 0; k < FIELD_MOST; k++) expect(f.add(10 + k, 0, 10, 1, 1, RULE_TEAM, 0, 0)).toBe(k);
  expect(f.add(0, 0, 0, 1, 1, RULE_TEAM, 0, 0)).toBe(-1);
  f.free(40);
  expect(f.add(1.03, 2.97, 3.5, 1.1, 1, RULE_TEAM, 0, 0)).toBe(40);
  expect([f.x[40], f.y[40], f.z[40], f.r0[40]]).toEqual([1, 3, 3.5, Math.fround(1.1)]);
  // With no rows, every read is nothing.
  const none = new Fields(4, 4);
  expect([none.ray(0, 0, 0, 0, 1, 0, 0, 100, 0), none.gather(10, 0, 10, 50, 0, 0)]).toEqual([Infinity, null]);
});
