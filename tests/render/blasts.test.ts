// What burns (client/core/render/blasts.ts): a blast's fire, smoke, dust and debris from its seed, held to its tier's
// particles and lobes; a rocket's flame, glow and smoke along its path; the view's shake; and what a page leaves out to
// price it. The small details draw as they did, their colour now weighed by how much of it shows.

import { expect, test } from "bun:test";
import { heapStats } from "bun:jsc";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TIERS, tierOf, type Tier } from "../../client/core/assets/tiers.ts";
import { Details } from "../../client/core/details/details.ts";
import { effectsOff, packetWithout, sceneWithout } from "../../client/core/passes.ts";
import { BURST_REACH, Blasts, LOBES_MID, LOBES_NEAR, MAX_BURSTS, MAX_LEFT, MAX_TRAILS, MAX_TRAIL_CARDS, TRAIL_CARDS, TRAIL_SECONDS } from "../../client/core/render/blasts.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { DETAIL_FLAT_FRAGMENT, DETAIL_LIT_FRAGMENT } from "../../client/core/render/detailtext.ts";
import { FIRE_BLAZE, UNGRADED } from "../../client/core/render/fire-light.ts";
import type { FireLights } from "../../client/core/render/fire-lights.ts";
import type { Mirage } from "../../client/core/render/mirage.ts";
import { DETAIL, DETAIL_FLOATS, DETAIL_GLOW, DETAIL_SMOKE, DETAIL_TEK, DRAW_BLEND, DRAW_DETAILS, DRAW_FIRE, FIRES_AT, FramePacket } from "../../client/core/render/packet.ts";
import { SETTING_ROWS, Settings } from "../../client/core/settings.ts";
import { SHAKE_LAUNCH, SHAKE_MOST, SHAKE_MS, Shake, blastShake } from "../../client/core/view/shake.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { BURST_LOOKS } from "../../shared/content/kinds/weapons.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { SURFACE_AIR, SURFACE_BODY, SURFACE_BUILT, SURFACE_GROUND, SURFACE_VEHICLE, SURFACE_WATER, blastSeed } from "../../shared/net/rockets.ts";
import { INSTANCE_BYTES } from "../../shared/pack/pack.ts";
import { effectOf } from "../../shared/pack/details.ts";
import type { Heightfield } from "../../shared/world/heightfield.ts";
import { buildProvingHeightfield } from "../../shared/world/proving.ts";
import { provingView } from "../../tools/snap.ts";
import { corePack } from "../fixtures/pack.ts";

const reg = compileContent(CORE_CONTENT).registry!;
const pack = corePack();
const hf = buildProvingHeightfield();
/** Open grass beyond the plaza, and a place 12 m from it to stand. */
const [X, Z] = [236, 372];
const ROCKET = BURST_LOOKS.indexOf("rocket");
const PLAIN = BURST_LOOKS.indexOf("plain");
const ENERGY = BURST_LOOKS.indexOf("energy");
const SURFACES = [SURFACE_AIR, SURFACE_GROUND, SURFACE_BUILT, SURFACE_WATER, SURFACE_BODY, SURFACE_VEHICLE];

/** The details and the blasts alone, with no scene: an eye `far` metres from (X, Z) on a tier, a frame in so both know it. */
function alone(tier: Tier, far = 12): { details: Details; blasts: Blasts; p: FramePacket; cam: Camera; y: number } {
  const details = new Details(reg, pack.header.details, pack.palette, () => null);
  const blasts = new Blasts(reg, null, null, details);
  const p = new FramePacket();
  p.tier = tier;
  const cam = new Camera();
  [cam.x, cam.y, cam.z] = [X, hf.heightAt(X, Z - far) + 1.7, Z - far];
  cam.update();
  p.beginFrame();
  details.frame(p, cam, null, [], [], null, hf, tier, 0);
  blasts.draw(p, cam, 0);
  return { details, blasts, p, cam, y: hf.heightAt(X, Z) };
}

/** What the details hold after a blast, as numbers: each particle's effect, place, way, size and colour. */
function held(details: Details): number[] {
  const pool = details.pool, out: number[] = [];
  for (let i = 0; i < pool.count; i++) out.push(pool.effect[i]!, pool.x[i]!, pool.y[i]!, pool.z[i]!, pool.vx[i]!, pool.vy[i]!, pool.vz[i]!, pool.size[i]!, pool.end[i]!, pool.colourA[i]!, pool.colourB[i]!);
  return out;
}

test("airborne smoke uses the floor it sampled while moving", () => {
  const tier = tierOf("medium");
  const { details, p, cam, y } = alone(tier);
  const smoke = pack.header.details!.effects.findIndex((e) => e.id === "core:details/blast_smoke");
  expect(details.burst(smoke, X, y + 2, Z, 0, 1, 0, 19, 1, 1)).toBe(1);
  const pool = details.pool;
  const floor = pool.floor.bind(pool);
  let samples = 0;
  let rise = 0;
  pool.floor = (i, x, z, ground) => {
    samples++;
    return floor(i, x, z, ground) + rise;
  };

  for (const ms of [50, 100, 100]) {
    samples = 0;
    rise += 0.2;
    cam.y += 0.1;
    cam.update();
    p.beginFrame();
    details.frame(p, cam, null, [], [], null, hf, tier, ms);
    expect(p.detailCount).toBe(1);
    expect(samples).toBe(1);
    expect(p.details[DETAIL.floor]).toBe(Math.fround(floor(0, pool.x[0]!, pool.z[0]!, hf) + rise - cam.y));
  }

  // Dust due after the step reuses the expired puff's slot on a different floor.
  pool.end[0] = 0;
  details.groundDust(9, X, y + 3, Z, 0, 1, 1, 1);
  p.beginFrame();
  details.frame(p, cam, null, [], [], null, hf, tier, 150);
  expect(p.detailCount).toBe(1);
  expect(p.details[DETAIL.floor]).toBe(Math.fround(y + 3 + rise - cam.y));
});

test("the same seed gives the same blast on every client, and another seed another", () => {
  const medium = tierOf("medium");
  const particles = (seed: number, surface = SURFACE_GROUND): number[] => {
    const a = alone(medium);
    a.blasts.burst(ROCKET, X, a.y, Z, 0, 1, 0, 7.5, surface, 0, seed, 0);
    return held(a.details);
  };
  const seed = blastSeed(7, X, hf.heightAt(X, Z), Z);
  const first = particles(seed);
  expect(first.length).toBeGreaterThan(20 * 11);
  expect(particles(seed)).toEqual(first);
  expect(particles(blastSeed(8, X, hf.heightAt(X, Z), Z))).not.toEqual(first);
  // What was hit changes it: no dust off the ground in the air, and none on water.
  const dust = pack.header.details!.effects.findIndex((e) => e.id === "core:details/blast_dust");
  const count = (list: number[], effect: number): number => list.filter((v, k) => k % 11 === 0 && v === effect).length;
  expect([count(first, dust) > 2, count(particles(seed, SURFACE_AIR), dust), count(particles(seed, SURFACE_WATER), dust)]).toEqual([true, 0, 0]);

  // And the fire: two blasts of one seed are drawn as the same lobes, a third of another seed as others.
  const view = provingView(96, 64);
  const { scene, cam, remote } = view;
  remote.count = 0;
  scene.assets.tier = medium;
  [cam.x, cam.z] = [X, Z - 14];
  cam.y = hf.heightAt(cam.x, cam.z) + 1.7;
  cam.pitch = 0.1;
  scene.now = 1000;
  scene.build(cam, remote);
  for (const s of [seed, seed, seed + 1]) scene.blasts.burst(ROCKET, X, hf.heightAt(X, Z), Z, 0, 1, 0, 7.5, SURFACE_GROUND, 0, s, 1000);
  scene.now = 1200;
  const p = scene.build(cam, remote);
  const lobes: number[][] = [];
  for (let d = 0; d < p.drawCount; d++) if ((p.drawFlags[d]! & DRAW_FIRE) !== 0) lobes.push([...p.transient.subarray(p.drawFirst[d]! * INSTANCE_BYTES, (p.drawFirst[d]! + p.drawInstances[d]!) * INSTANCE_BYTES)]);
  expect(lobes.length).toBe(3);
  expect(lobes[1]).toEqual(lobes[0]!);
  expect(lobes[2]).not.toEqual(lobes[0]!);
});

test("a blast never makes more particles than its tier gives one, whatever it hit and whatever blew", () => {
  for (const tier of TIERS) {
    let most = 0;
    for (const surface of SURFACES) for (let look = 0; look < BURST_LOOKS.length; look++) for (let k = 0; k < 6; k++) {
      // Close by, so nothing is thinned for distance, on a screen with room.
      const a = alone({ ...tier, details: { ...tier.details, share: 1, fill: 1e9 } }, 6);
      a.blasts.burst(look, X, a.y, Z, 0, 1, 0, 7.5, surface, k % 5, blastSeed(k + 1, X + look, surface, Z), 0);
      most = Math.max(most, a.details.pool.count);
      expect(a.details.pool.count).toBeLessThanOrEqual(tier.bursts.particles);
    }
    // And a rocket on the ground comes near it: the budget is spent, not left.
    expect(most).toBeGreaterThan(tier.bursts.particles * 0.6);
  }
  // The tier's own share and the screen's fill thin it further: low poly's half, and a full screen leaves a few of each part.
  const low = alone(tierOf("lowpoly"), 6);
  low.blasts.burst(ROCKET, X, low.y, Z, 0, 1, 0, 7.5, SURFACE_GROUND, 0, 5, 0);
  expect(low.details.pool.count).toBeLessThanOrEqual(20);
  const full = alone({ ...tierOf("medium"), details: { ...tierOf("medium").details, fill: 0 } }, 6);
  full.blasts.burst(ROCKET, X, full.y, Z, 0, 1, 0, 7.5, SURFACE_GROUND, 0, 5, 0);
  expect([full.details.pool.count > 0, full.details.pool.count < 30, full.details.thinned > 10]).toEqual([true, true, true]);
  // Smoke is never whole: no part of a blast that hides what is behind it shows more than four fifths.
  const smokes = pack.header.details!.effects.filter((e) => /\/(blast_(soot|smoke|dust|spray|mist|wisps)|backblast)/.test(e.id));
  expect(smokes.length).toBeGreaterThan(7);
  for (const e of smokes) expect([e.id, e.opacity <= 0.8, e.thick]).toEqual([e.id, true, true]);
});

test("a blast's dust reaches its true radius, its scorch lies half a minute, and a far one is not made", () => {
  const a = alone(tierOf("medium"), 14);
  const { details, p, cam } = a;
  a.blasts.burst(ROCKET, X, a.y, Z, 0, 1, 0, 7.5, SURFACE_GROUND, 0, 11, 0);
  const effects = pack.header.details!.effects;
  const dust = effects.findIndex((e) => e.id === "core:details/blast_dust"), scorch = effects.findIndex((e) => e.id === "core:details/scorch");
  const pool = details.pool;
  const alive = (effect: number): number => {
    let n = 0;
    for (let i = 0; i < pool.count; i++) if (pool.effect[i] === effect) n++;
    return n;
  };
  expect([alive(dust) > 2, alive(scorch)]).toEqual([true, 1]);
  let far = 0;
  const step = (toSeconds: number, from: number): void => {
    for (let t = from; t < toSeconds; t += 1 / 20) {
      p.beginFrame();
      details.frame(p, cam, null, [], [], null, hf, p.tier, t * 1000);
      for (let i = 0; i < pool.count; i++) if (pool.effect[i] === dust) far = Math.max(far, Math.hypot(pool.x[i]! - X, pool.z[i]! - Z));
    }
  };
  step(1.2, 0);
  // The ring ends where the blast's reach does: its danger is seen.
  expect([far > 6.2, far < 8.8]).toEqual([true, true]);
  step(20, 1.2);
  expect([alive(scorch), alive(dust)]).toEqual([1, 0]);
  step(40, 20);
  expect(pool.count).toBe(0);
  // Past every part's reach nothing is made.
  const off = alone(tierOf("medium"), 450);
  off.blasts.burst(ROCKET, X, off.y, Z, 0, 1, 0, 7.5, SURFACE_GROUND, 0, 11, 0);
  expect(off.details.pool.count).toBe(0);
});

const view = provingView(96, 64);

/** A frame of the proving ground from `far` metres short of (X, Z) at `nowMs`, on a tier. */
function frame(tier: string, far: number, nowMs: number): FramePacket {
  const { scene, cam, remote } = view;
  remote.count = 0;
  remote.tick = (nowMs * TICK_RATE) / 1000;
  scene.assets.tier = tierOf(tier);
  [cam.x, cam.z] = [X, Z - far];
  cam.y = hf.heightAt(cam.x, cam.z) + 1.7;
  cam.yaw = 0;
  cam.pitch = 0.05;
  scene.now = nowMs;
  return scene.build(cam, remote);
}

/** The draws of a blast's own fire and of rockets' flames: not of the fires a blast leaves burning, which are a fire that stands' (FIRE_BLAZE). */
const fires = (p: FramePacket): number[] => [...Array(p.drawCount).keys()].filter((d) => (p.drawFlags[d]! & DRAW_FIRE) !== 0 && p.drawEffect[d * 4] !== FIRE_BLAZE);
/** The fires left burning that a frame draws: the instances of its blazes, as bytes. */
const leftBurning = (p: FramePacket): number[][] => [...Array(p.drawCount).keys()].filter((d) => (p.drawFlags[d]! & DRAW_FIRE) !== 0 && p.drawEffect[d * 4] === FIRE_BLAZE)
  .flatMap((d) => Array.from({ length: p.drawInstances[d]! }, (_, k) => [...p.transient.subarray((p.drawFirst[d]! + k) * INSTANCE_BYTES, (p.drawFirst[d]! + k + 1) * INSTANCE_BYTES)]));
let clock = 100000;

test("a blast on the ground leaves a few small fires burning for some seconds, by its seed; one on water or in the air leaves none", () => {
  const { scene } = view;
  const y = hf.heightAt(X, Z);
  const after = (surface: number, seed: number, ms: number): number[][] => {
    clock += 60000;
    frame("high", 14, clock);
    scene.blasts.burst(ROCKET, X, surface === SURFACE_AIR ? y + 9 : y, Z, 0, 1, 0, 7.5, surface, 0, seed, clock);
    return leftBurning(frame("high", 14, clock + ms));
  };
  // None while the fireball is new; then one to four, each lit within half a second, burning four seconds at the least and eight and a half at the most.
  expect(after(SURFACE_GROUND, 7, 100).length).toBe(0);
  const lit = after(SURFACE_GROUND, 7, 1500);
  expect([lit.length >= 1, lit.length <= 4]).toEqual([true, true]);
  expect(after(SURFACE_GROUND, 7, 3500).length).toBe(lit.length);
  expect(after(SURFACE_GROUND, 7, 9000).length).toBe(0);
  // Each is small, a metre high at the most, and burns down: lower later than sooner.
  const high = (b: number[]): number => b[14]! / 24;
  expect(lit.every((b) => high(b) > 0.1 && high(b) <= 1)).toBe(true);
  const late = after(SURFACE_GROUND, 7, 3900);
  expect(Math.max(...late.map(high))).toBeLessThanOrEqual(Math.max(...lit.map(high)));
  // The same seed leaves the same fires; another seed others.
  const again = after(SURFACE_GROUND, 7, 1500), other = after(SURFACE_GROUND, 8, 1500);
  const told = (list: number[][]): string[] => list.map((b) => b.slice(12).join()).sort();
  expect(told(again)).toEqual(told(lit));
  expect(told(other)).not.toEqual(told(lit));
  expect([after(SURFACE_WATER, 7, 1500).length, after(SURFACE_AIR, 7, 1500).length, after(SURFACE_BODY, 7, 1500).length]).toEqual([0, 0, 0]);
  // Never more than the most at once, however many blasts, and each gives light while it burns.
  clock += 60000;
  frame("high", 14, clock);
  for (let k = 0; k < 9; k++) scene.blasts.burst(ROCKET, X + k * 0.5, y, Z, 0, 1, 0, 7.5, SURFACE_GROUND, 0, 20 + k, clock);
  const p = frame("high", 14, clock + 1500);
  expect([leftBurning(p).length <= MAX_LEFT, leftBurning(p).length > 4, p.frame[FIRES_AT + 3]! > 0, scene.blasts.left]).toEqual([true, true, true, leftBurning(p).length]);
  // With what burns switched off there are none.
  scene.bursts = false;
  expect(leftBurning(frame("high", 14, clock + 1600)).length).toBe(0);
  scene.bursts = true;
  clock += 60000;
});

test("a fire a blast leaves stands on the ground under it: on a slope at the slope's height, and none over water or past a drop", () => {
  const left = (ground: (x: number, z: number) => number, water: number): number[][] => {
    const a = alone(tierOf("high"));
    a.blasts.hf = { heightAt: ground, waterAt: () => water, waterTop: () => water } as unknown as Heightfield;
    const out: number[][] = [];
    for (let seed = 1; seed <= 12; seed++) a.blasts.burst(ROCKET, X, ground(X, Z), Z, 0, 1, 0, 7.5, SURFACE_GROUND, 0, seed, 0);
    const kept = a.blasts as unknown as { lAt: Float64Array; lBorn: Float64Array };
    for (let k = 0; k < MAX_LEFT; k++) if (kept.lBorn[k]! > -Infinity) out.push([kept.lAt[k * 3]!, kept.lAt[k * 3 + 1]!, kept.lAt[k * 3 + 2]!]);
    return out;
  };
  // A slope of twenty degrees: each stands at the ground's height where it is, some of them well off the blast's own.
  const slope = (x: number): number => 30 + Math.tan((20 * Math.PI) / 180) * (x - X);
  const on = left(slope, -1e6);
  expect(on.length).toBe(MAX_LEFT);
  for (const [x, y] of on) expect(Math.abs(y! - slope(x!))).toBeLessThan(1e-6);
  expect(Math.max(...on.map(([, y]) => Math.abs(y! - 30)))).toBeGreaterThan(0.4);
  // Over water there is none, and none past a drop of more than a metre and a half: only the side that is level keeps its fires.
  expect(left(slope, 1e6).length).toBe(0);
  const edge = left((x) => (x > X ? 24 : 30), -1e6);
  expect([edge.length > 0, edge.every(([x, y]) => x! <= X && y === 30)]).toEqual([true, true]);
});

test("the smoke nearer than a blast's fire is drawn after the fire and the rest before it; with no fire it is one draw", () => {
  const { scene, cam } = view;
  clock += 60000;
  frame("high", 14, clock);
  const y = hf.heightAt(X, Z);
  scene.blasts.burst(ROCKET, X, y, Z, 0, 1, 0, 7.5, SURFACE_GROUND, 0, 7, clock);
  // The draws of the details' own see-through particles.
  const own = (p: FramePacket): number[] => [...Array(p.drawCount).keys()].filter((d) => (p.drawFlags[d]! & (DRAW_DETAILS | DRAW_BLEND)) === (DRAW_DETAILS | DRAW_BLEND) && p.drawFirst[d]! < p.detailOwn);
  // Its flash is seen bare: nothing is parted in its first tenth of a second.
  expect(own(frame("high", 14, clock + 100)).length).toBe(1);
  const p = frame("high", 14, clock + 400);
  const far = Math.hypot(X - cam.x, y - cam.y, Z - cam.z), lobes = fires(p), draws = own(p);
  expect([lobes.length > 0, draws.length]).toEqual([true, 2]);
  const [behind, before] = draws as [number, number];
  expect([behind < lobes[0]!, before > lobes[lobes.length - 1]!]).toEqual([true, true]);
  // Between them they are every particle once, parted at the fire's distance: a blast shakes the eye a little.
  expect([p.drawInstances[behind]! > 0, p.drawInstances[before]! > 0]).toEqual([true, true]);
  expect([p.drawFirst[behind]! + p.drawInstances[behind]!, p.drawFirst[before]! + p.drawInstances[before]!]).toEqual([p.drawFirst[before]!, p.detailOwn]);
  const away = (n: number): number => Math.hypot(p.details[n * DETAIL_FLOATS]!, p.details[n * DETAIL_FLOATS + 1]!, p.details[n * DETAIL_FLOATS + 2]!);
  for (let n = p.drawFirst[behind]!; n < p.drawFirst[before]!; n++) expect(away(n)).toBeGreaterThan(far - 0.5);
  for (let n = p.drawFirst[before]!; n < p.detailOwn; n++) expect(away(n)).toBeLessThan(far + 0.5);
  // Its fire over, the smoke that hangs is one draw again, and with what burns switched off it is never parted.
  expect(own(frame("high", 14, clock + 2600)).length).toBe(1);
  // A blast behind the eye decides nothing: the smoke is parted at the one in view, 50 m off, not at the one 15 m back.
  clock += 60000;
  frame("high", 50, clock);
  scene.blasts.burst(ROCKET, X, y, Z, 0, 1, 0, 7.5, SURFACE_GROUND, 0, 7, clock);
  scene.blasts.burst(ROCKET, X, hf.heightAt(X, Z - 65), Z - 65, 0, 1, 0, 7.5, SURFACE_GROUND, 0, 9, clock);
  const two = frame("high", 50, clock + 400), parts = own(two);
  expect([fires(two).length, parts.length]).toEqual([1, 2]);
  const ahead = Math.hypot(X - cam.x, y - cam.y, Z - cam.z), off = (n: number): number => Math.hypot(two.details[n * DETAIL_FLOATS]!, two.details[n * DETAIL_FLOATS + 1]!, two.details[n * DETAIL_FLOATS + 2]!);
  expect([ahead > 45, two.drawInstances[parts[0]!]! > 0, two.drawInstances[parts[1]!]! > 0]).toEqual([true, true, true]);
  for (let n = two.drawFirst[parts[0]!]!; n < two.drawFirst[parts[1]!]!; n++) expect(off(n)).toBeGreaterThan(ahead - 0.5);
  for (let n = two.drawFirst[parts[1]!]!; n < two.detailOwn; n++) expect(off(n)).toBeLessThan(ahead + 0.5);
  // Two in view, one behind the other: the smoke behind each goes before its fire, so the draws go smoke, the far fire, smoke, the near fire, smoke.
  clock += 60000;
  frame("high", 14, clock);
  scene.blasts.burst(ROCKET, X, y, Z, 0, 1, 0, 7.5, SURFACE_GROUND, 0, 7, clock);
  scene.blasts.burst(ROCKET, X, hf.heightAt(X, Z + 26), Z + 26, 0, 1, 0, 7.5, SURFACE_GROUND, 0, 9, clock);
  const both = frame("high", 14, clock + 400), runs = own(both), balls = fires(both);
  expect([balls.length, runs.length]).toEqual([2, 3]);
  expect([runs[0]! < balls[0]!, balls[0]! < runs[1]!, runs[1]! < balls[1]!, balls[1]! < runs[2]!]).toEqual([true, true, true, true]);
  expect(runs.map((d) => both.drawFirst[d]! + both.drawInstances[d]!)).toEqual([both.drawFirst[runs[1]!]!, both.drawFirst[runs[2]!]!, both.detailOwn]);
  clock += 60000;
  frame("high", 14, clock);
  scene.blasts.burst(ROCKET, X, y, Z, 0, 1, 0, 7.5, SURFACE_GROUND, 0, 7, clock);
  scene.bursts = false;
  expect(own(frame("high", 14, clock + 400)).length).toBeLessThanOrEqual(1);
  scene.bursts = true;
  clock += 60000;
});

test("a blast is three lobes near, two farther, one far off and one glow beyond, one lobe on low poly, in one draw", () => {
  const { scene } = view;
  const lobes = (tier: string, far: number): { draws: number; lobes: number; cards: number } => {
    clock += 60000;
    frame(tier, far, clock);
    // A seed whose blast has three lobes.
    let seed = 1;
    for (; seed < 50; seed++) {
      const a = alone(tierOf("medium"));
      a.blasts.burst(ROCKET, X, a.y, Z, 0, 1, 0, 7.5, SURFACE_GROUND, 0, seed, 0);
      if ((a.blasts as unknown as { bLobes: Uint8Array }).bLobes[0] === 3) break;
    }
    scene.blasts.burst(ROCKET, X, hf.heightAt(X, Z), Z, 0, 1, 0, 7.5, SURFACE_GROUND, 0, seed, clock);
    const p = frame(tier, far, clock + 250);
    const f = fires(p);
    expect(f.every((d) => (p.drawFlags[d]! & DRAW_BLEND) !== 0)).toBe(true);
    return { draws: f.length, lobes: f.reduce((n, d) => n + p.drawInstances[d]!, 0), cards: scene.blasts.count };
  };
  expect(lobes("medium", 20)).toEqual({ draws: 1, lobes: 3, cards: 0 });
  expect(lobes("medium", (LOBES_NEAR + LOBES_MID) / 2)).toEqual({ draws: 1, lobes: 2, cards: 0 });
  expect(lobes("medium", LOBES_MID + 30)).toEqual({ draws: 1, lobes: 1, cards: 0 });
  // Past its reach its fire is one card of light among the details, and no draw of its own.
  expect(lobes("medium", BURST_REACH + 30)).toEqual({ draws: 0, lobes: 0, cards: 1 });
  expect(lobes("lowpoly", 20)).toEqual({ draws: 1, lobes: 1, cards: 0 });
  expect(lobes("ultra", 20)).toEqual({ draws: 1, lobes: 3, cards: 0 });
});

test("nothing of a blast's fire is drawn past its life, and the eye inside a lobe is not shown a screen of it", () => {
  const { scene } = view;
  clock += 60000;
  frame("medium", 20, clock);
  scene.blasts.burst(ROCKET, X, hf.heightAt(X, Z), Z, 0, 1, 0, 7.5, SURFACE_GROUND, 0, 3, clock);
  expect(fires(frame("medium", 20, clock + 100)).length).toBe(1);
  expect(scene.blasts.alight).toBe(1);
  // In the middle of it the lobe the eye is in is not drawn, and what is left covers less of the screen than its share of it would.
  frame("medium", 20, clock + 200);
  const whole = scene.blasts.lobes;
  frame("medium", 0.5, clock + 200);
  expect([scene.blasts.lobes < whole, scene.blasts.fill < 1]).toEqual([true, true]);
  expect(fires(frame("medium", 20, clock + 1900)).length).toBe(0);
  expect(scene.blasts.alight).toBe(0);
  // The fire's fill is in the ledger the details thin by, while it burns.
  clock += 60000;
  frame("medium", 12, clock);
  frame("medium", 12, clock + 16);
  scene.blasts.burst(ROCKET, X, hf.heightAt(X, Z), Z, 0, 1, 0, 7.5, SURFACE_AIR, 0, 3, clock + 16);
  const p = frame("medium", 12, clock + 300);
  // Particles from earlier tests still fade here, so the fire is weighed against the details' own fill of this frame.
  const own = (scene.details as unknown as { own: number }).own;
  expect([scene.blasts.fill > 0.05, p.detailFill > own + scene.blasts.fill * 0.99, scene.details.fill >= scene.blasts.fill]).toEqual([true, true, true]);
  // More blasts than there are rows take the oldest's.
  for (let k = 0; k < MAX_BURSTS + 5; k++) scene.blasts.burst(ROCKET, X, hf.heightAt(X, Z), Z, 0, 1, 0, 7.5, SURFACE_AIR, 0, k, clock + 300);
  expect(scene.blasts.alight).toBe(MAX_BURSTS);
});

test("only a first-person shooter's end-on rocket smoke thins at the sight", () => {
  const read = (own: boolean, firstPerson: boolean, across = false) => {
    const { p, cam, blasts } = alone(tierOf("medium"));
    const dx = across ? 1 : 0, dz = across ? 0 : 1;
    const z = cam.z + (across ? 20 : 2);
    blasts.fly(7, cam.x, cam.y, z, dx * 60, 0, dz * 60, 0, 0.9, 0, own);
    blasts.at(7, cam.x + dx * 18, cam.y, z + dz * 18, dx, 0, dz);
    blasts.cards(cam, 300, firstPerson);
    p.beginFrame();
    blasts.write(p);
    const smoke: number[] = [], glow: number[] = [];
    for (let i = 0; i < p.detailCount; i++) {
      const word = p.detailWords[i * DETAIL_FLOATS + DETAIL.misc]!;
      ((word >>> 8 & 255) === DETAIL_SMOKE ? smoke : glow).push(word >>> 16 & 255);
    }
    return { smoke, glow };
  };
  const full = read(false, true), eye = read(true, true);
  expect(Math.max(...full.smoke)).toBeGreaterThan(150);
  expect(Math.max(...eye.smoke)).toBeLessThan(Math.max(...full.smoke) / 8);
  expect(eye.glow).toEqual(full.glow);
  expect(read(true, false)).toEqual(full);
  expect(read(true, true, true)).toEqual(read(false, true, true));
});

test("a rocket is a flame, a glow and smoke along its path: no more than its cards, fewer seen down the path, thinning away after it ends", () => {
  const { scene, cam } = view;
  clock += 60000;
  const y = hf.heightAt(X, Z) + 2;
  // Fired across the view, 20 m ahead; the eye is told where its tail is each frame, as the shots tell it.
  const fly = (key: number, dx: number, dz: number, from: number): void => scene.blasts.fly(key, X - 20 * dx, y, Z - 20 * dz, 60 * dx, 0, 60 * dz, 2, 0.9, from);
  const tail = (key: number, dx: number, dz: number, from: number, now: number): void => {
    const t = (now - from) / 1000;
    scene.blasts.at(key, X - 20 * dx + 60 * dx * t, y - t * t, Z - 20 * dz + 60 * dz * t, dx, 0, dz);
  };
  frame("medium", 30, clock);
  fly(1, 1, 0, clock);
  let most = 0;
  for (let ms = 16; ms <= 600; ms += 16) {
    tail(1, 1, 0, clock, clock + ms);
    const p = frame("medium", 30, clock + ms);
    most = Math.max(most, scene.blasts.count);
    // One flame, in one draw.
    if (ms < 400) expect([scene.blasts.flames, fires(p).length]).toEqual([1, 1]);
    expect(scene.blasts.count).toBeLessThanOrEqual(TRAIL_CARDS + 2);
  }
  expect(most).toBeGreaterThan(8);
  // Its cards are among the details: smoke lit as a puff, and light with no surface.
  const p = view.scene.packet;
  const flags = new Set<number>();
  for (let n = p.burstFirst; n < p.burstFirst + p.burstCount; n++) flags.add((p.detailWords[n * DETAIL_FLOATS + DETAIL.misc]! >>> 8) & 255);
  expect([p.burstCount, flags.has(DETAIL_SMOKE)]).toEqual([scene.blasts.count, true]);
  const side = scene.blasts.count;
  // It ends: no flame, and its smoke thins away within its seconds, and the row is free.
  scene.blasts.end(1, clock + 600);
  frame("medium", 30, clock + 700);
  expect([scene.blasts.flames, scene.blasts.count > 0, scene.blasts.count < side + 1, scene.blasts.trails]).toEqual([0, true, true, 1]);
  frame("medium", 30, clock + 600 + TRAIL_SECONDS * 1000 + 50);
  expect([scene.blasts.count, scene.blasts.trails]).toEqual([0, 0]);

  // The one who fired sees down the path: fewer puffs than from the side at the same age.
  clock += 60000;
  frame("medium", 21, clock);
  fly(2, 0, 1, clock);
  for (let ms = 16; ms <= 600; ms += 16) {
    tail(2, 0, 1, clock, clock + ms);
    frame("medium", 21, clock + ms);
  }
  expect([scene.blasts.count > 2, scene.blasts.count < side * 0.7]).toEqual([true, true]);
  // A glow of light with no surface keeps it seen far off.
  const q = view.scene.packet;
  let glows = 0;
  for (let n = q.burstFirst; n < q.burstFirst + q.burstCount; n++) if (((q.detailWords[n * DETAIL_FLOATS + DETAIL.misc]! >>> 8) & 255) === DETAIL_GLOW) glows++;
  expect(glows).toBeGreaterThan(0);
  scene.blasts.end(2, clock + 600);

  // Every row flying at once: the smoke of all of them is held to its cards, and one round too many takes a row.
  clock += 60000;
  frame("medium", 60, clock);
  for (let k = 0; k < MAX_TRAILS + 3; k++) scene.blasts.fly(100 + k, X - 40 + (k % 8), y + (k >> 3), Z - 30, 6, 0, 60, 2, 0.9, clock);
  expect(scene.blasts.trails).toBe(MAX_TRAILS);
  for (let ms = 100; ms <= 900; ms += 100) {
    frame("medium", 60, clock + ms);
    let smoke = 0;
    const r = view.scene.packet;
    for (let n = r.burstFirst; n < r.burstFirst + r.burstCount; n++) if (((r.detailWords[n * DETAIL_FLOATS + DETAIL.misc]! >>> 8) & 255) === DETAIL_SMOKE) smoke++;
    expect(smoke).toBeLessThanOrEqual(MAX_TRAIL_CARDS);
  }
  for (let k = 0; k < MAX_TRAILS + 3; k++) scene.blasts.end(100 + k, clock + 900);
  frame("medium", 60, clock + 900 + TRAIL_SECONDS * 1000 + 50);
  void cam;
});

test("what burns makes no objects in the steady state: twelve rockets and eight blasts a second, three hundred frames", () => {
  const { scene, cam } = view;
  clock += 60000;
  const p = frame("medium", 40, clock);
  const [draws, transient, details] = [p.drawCount, p.transientCount, p.detailCount];
  const y = hf.heightAt(X, Z) + 2;
  const born = new Float64Array(12);
  const turn = (f: number): void => {
    const now = clock + f * (1000 / 60);
    for (let k = 0; k < 12; k++) {
      // Each flies 2.5 s and ends, and another leaves in its place.
      if (f === 0 || now - born[k]! > 2500) {
        if (f > 0) scene.blasts.end(k, now);
        born[k] = now;
        scene.blasts.fly(k, X - 30 + k * 5, y, Z - 20, 3, 1, 60, 2, 0.9, now);
      }
      const t = (now - born[k]!) / 1000;
      scene.blasts.at(k, X - 30 + k * 5 + 3 * t, y + t - t * t, Z - 20 + 60 * t, 0.05, 0.016, 0.998);
    }
    if (f % 8 === 0) scene.blasts.burst(ROCKET, X + ((f * 7) % 40) - 20, hf.heightAt(X, Z), Z + ((f * 3) % 30), 0, 1, 0, 7.5, SURFACES[(f >> 3) % 6]!, f % 5, f * 2654435761, now);
    // The frame's own rows are kept, and the blasts' put after them again.
    p.drawCount = draws;
    p.transientCount = transient;
    p.detailCount = details;
    scene.blasts.cards(cam, now);
    scene.blasts.write(p);
    scene.blasts.draw(p, cam, now);
  };
  for (let f = 0; f < 600; f++) turn(f);
  Bun.gc(true);
  const before = heapStats().objectCount;
  let [flames, alight, cards] = [0, 0, 0];
  for (let f = 600; f < 900; f++) {
    turn(f);
    flames = Math.max(flames, scene.blasts.flames);
    alight = Math.max(alight, scene.blasts.alight);
    cards = Math.max(cards, scene.blasts.count);
  }
  Bun.gc(true);
  // A handful is the engine's own noise; a frame's worth of anything would be hundreds.
  expect(heapStats().objectCount - before).toBeLessThan(40);
  expect([flames > 6, alight > 4, cards > 50]).toEqual([true, true, true]);
  for (let k = 0; k < 12; k++) scene.blasts.end(k, clock + 20000);
});

test("a page prices what burns by leaving it out: no fire, no smoke of a rocket, and none of what a blast threw up", () => {
  const { scene } = view;
  expect(effectsOff("bursts,haze").has("bursts")).toBe(true);
  clock += 60000;
  frame("medium", 16, clock);
  scene.blasts.burst(ROCKET, X, hf.heightAt(X, Z), Z, 0, 1, 0, 7.5, SURFACE_GROUND, 0, 9, clock);
  scene.blasts.fly(5, X - 5, hf.heightAt(X, Z) + 2, Z - 2, 60, 0, 0, 2, 0.9, clock);
  scene.blasts.at(5, X + 13, hf.heightAt(X, Z) + 2, Z - 2, 1, 0, 0);
  const p = frame("medium", 16, clock + 300);
  const sized = (): number => {
    let n = 0;
    for (let k = 0; k < p.detailOwn; k++) if (Math.hypot(p.details[k * DETAIL_FLOATS + DETAIL.along]!, p.details[k * DETAIL_FLOATS + DETAIL.along + 1]!, p.details[k * DETAIL_FLOATS + DETAIL.along + 2]!) > 0) n++;
    return n;
  };
  const drawn = (): number => [...Array(p.drawCount).keys()].filter((d) => (p.drawFlags[d]! & (DRAW_FIRE | DRAW_DETAILS)) !== 0).reduce((n, d) => n + p.drawInstances[d]!, 0);
  const [particles, instances] = [sized(), drawn()];
  // The blast's lobes and the rocket's flame are a draw each.
  expect([particles > 30, fires(p).length, p.burstCount > 0]).toEqual([true, 2, true]);
  packetWithout(p, effectsOff("haze"));
  expect([sized(), drawn()]).toEqual([particles, instances]);
  packetWithout(p, effectsOff("bursts"));
  expect([sized(), fires(p).every((d) => p.drawInstances[d] === 0), drawn() <= instances - p.burstCount - 2]).toEqual([0, true, true]);
  // Off for a whole run, the scene makes none of it; the blast still stands in its rows, to be drawn when it is on again.
  sceneWithout(scene, effectsOff("bursts"));
  const off = frame("medium", 16, clock + 400);
  expect([scene.bursts, fires(off).length, scene.blasts.count, off.detailOwn]).toEqual([false, 0, 0, 0]);
  sceneWithout(scene, effectsOff(""));
  expect([scene.bursts, fires(frame("medium", 16, clock + 500)).length > 0]).toEqual([true, true]);
  scene.blasts.end(5, clock + 500);
});

test("a blast shakes a view near it, harder the nearer and the larger; the viewer's own launch shakes a little; it rings down, and a setting holds it still", () => {
  expect([blastShake(0, 7.5), blastShake(7.5 * 6, 7.5), blastShake(100, 7.5), blastShake(NaN, 7.5)]).toEqual([1, 0, 0, 0]);
  expect(blastShake(10, 7.5)).toBeGreaterThan(blastShake(20, 7.5));
  expect(blastShake(10, 7.5)).toBeGreaterThan(blastShake(10, 4));
  const shake = new Shake();
  const out = new Float64Array(2);
  expect(shake.ringing(0)).toBe(false);
  shake.add(1, 1000);
  let most = 0;
  for (let ms = 1000; ms < 1000 + SHAKE_MS; ms += 5) {
    shake.turn(ms, SHAKE_MOST, out);
    most = Math.max(most, Math.abs(out[0]!), Math.abs(out[1]!));
    expect(Math.abs(out[0]!)).toBeLessThanOrEqual(SHAKE_MOST);
  }
  expect([most > 0.5 * SHAKE_MOST, shake.ringing(1000 + SHAKE_MS - 1), shake.ringing(1000 + SHAKE_MS)]).toEqual([true, true, false]);
  shake.turn(1000 + SHAKE_MS, SHAKE_MOST, out);
  expect([...out]).toEqual([0, 0]);
  // Several at once sum, and stay within the most.
  for (let k = 0; k < 9; k++) shake.add(1, 5000 + k);
  for (let ms = 5000; ms < 5600; ms += 7) {
    shake.turn(ms, SHAKE_MOST, out);
    expect(Math.max(Math.abs(out[0]!), Math.abs(out[1]!))).toBeLessThanOrEqual(SHAKE_MOST);
  }
  // The blasts tell it: a blast by the eye, and the viewer's own launch alone.
  const a = alone(tierOf("medium"), 10);
  a.blasts.burst(ROCKET, X, a.y, Z, 0, 1, 0, 7.5, SURFACE_GROUND, 0, 1, 2000);
  expect(a.blasts.shake.ringing(2010)).toBe(true);
  const b = alone(tierOf("medium"), 10);
  b.blasts.launch(X, 2, Z, X, 2, Z - 1, 0, 0, 1, 1, false, 2000);
  expect(b.blasts.shake.ringing(2010)).toBe(false);
  b.blasts.launch(X, 2, Z, X, 2, Z - 1, 0, 0, 1, 1, true, 2000);
  expect([b.blasts.shake.ringing(2010), SHAKE_LAUNCH < 0.5]).toEqual([true, true]);
  // A launcher's own particles: a flash at the muzzle, gas from the vent, dust off the ground behind.
  const made = held(b.details).filter((_, k) => k % 11 === 0).map((e) => pack.header.details!.effects[e]!.id.split("/")[1]);
  expect([made.includes("launch_flash"), made.includes("backblast"), made.includes("backblast_dust")]).toEqual([true, true, true]);
  const settings = new Settings();
  const row = SETTING_ROWS.find((r) => r.label === "View shake")!;
  expect([settings.viewShake, row.value(settings)]).toEqual([true, "on"]);
  row.step(settings, 1);
  expect([settings.viewShake, row.value(settings), JSON.parse(settings.interfacePreferences()).viewShake]).toEqual([false, "off", false]);
});

test("effects validate their shapes and blend with premultiplied colour", () => {
  const of = (raw: Record<string, unknown>) => effectOf("t/e", { pictures: ["p"], ...raw }, () => 0);
  expect([of({}).glow, of({}).opacity, of({}).thick, of({ glow: 3, face: "streak", opacity: 0.5 }).face]).toEqual([0, 1, false, "streak"]);
  for (const bad of [{ glow: -1 }, { glow: 16 }, { glow: 2, pass: "cutout" }, { opacity: 0 }, { opacity: 1.2 }, { thick: true, face: "flat" }, { thick: 1 }, { face: "sideways" }]) expect(() => of(bad)).toThrow();
  const flatWave = "o = rippleOf() * covers(1.0);";
  const litWave = `vec4 wave = rippleOf();
#ifdef LIGHT_TARGET
    wave.rgb = ${UNGRADED("wave.rgb * wave.rgb")};
#endif
    o = wave * covers(1.0);`;
  for (const [text, wave] of [[DETAIL_FLAT_FRAGMENT, flatWave], [DETAIL_LIT_FRAGMENT, litWave]] as const) {
    // The ripple supplies light and absorption together. Coverage scales both after any conversion.
    const ripple = `if (vFlags == ${DETAIL_TEK}u) {\n    ${wave}\n    return;\n  }`;
    expect(text).toContain(ripple);
    // A teleporter's sweep is light with a little cover, already times its coverage as the ripple's is.
    const sweep = "    o = vec4(vA * alpha, 0.15 * alpha);\n";
    expect(text).toContain(sweep);
    // The other outputs use weighed, additive light, or black.
    const gives = text.replace(ripple, "").replace(sweep, "").split("\n").filter((line) => /^\s*o = /.test(line));
    expect(gives.length).toBeGreaterThanOrEqual(3);
    for (const line of gives) expect(/o = weighed\(|, 0\.0\);$|o = vec4\(0\.0, ?0\.0, ?0\.0,/.test(line), line).toBe(true);
    expect(text.includes("return vec4(uBlend > 0.5 ? c * a : c, a);")).toBe(true);
  }
  // Blended so, a colour that was drawn straight comes out as it did: weighed and added is the same sum.
  for (const [dst, c, a] of [[0.2, 0.9, 0.35], [0.8, 0.1, 1], [0.5, 0.5, 0], [1, 0.3, 0.004]] as const) expect(c * a + dst * (1 - a)).toBeCloseTo(dst + (c - dst) * a, 12);
  // The shell asks for that blend for a see-through draw of details and for fire, and for no other draw.
  const shell = readFileSync(join(import.meta.dir, "../../client/shell/gl.ts"), "utf8");
  expect(shell.includes("this.set(blend, false, !blend, false, blend);")).toBe(true);
  expect(shell.includes("(this.weighed = weighed) ? gl.ONE : gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE")).toBe(true);
  expect(shell.includes("(flags & DRAW_CUTOUT) !== 0, false, fire);")).toBe(true);
});

/** The effects a blast may ask the details for, by the names its parts have. */
const NAMES = ["blast_flash", "blast_glow", "blast_soot", "blast_smoke", "blast_dust", "blast_debris", "blast_sparks", "scorch", "blast_spray", "splash_drops", "splash_ring", "blast_wisps", "blast_mist", "splash/blast_column", "splash/blast_curtain"];

/** A blast of `look` alone, 12 m off on medium: the colour words of what it made by part, and how many particles it asked for. */
function thrown(look: number, surface: number, radius: number, seed: number, tier: Tier = tierOf("medium")): { made: Map<string, number[]>; asked: number; count: number } {
  const a = alone(tier);
  const name = new Map(NAMES.map((n) => [a.details.effectOf(n.includes("/") ? n : `core:details/${n}`), n.split("/").pop()!]));
  const burst = a.details.burst.bind(a.details);
  let asked = 0;
  a.details.burst = (...args: Parameters<Details["burst"]>): number => {
    asked += args[9] ?? 0;
    return burst(...args);
  };
  a.blasts.burst(look, X, surface === SURFACE_AIR ? a.y + 6 : a.y, Z, 0, 1, 0, radius, surface, 0, seed, 0);
  const made = new Map<string, number[]>(), pool = a.details.pool;
  for (let i = 0; i < pool.count; i++) {
    const n = name.get(pool.effect[i]!) ?? `effect ${pool.effect[i]}`;
    made.set(n, [...(made.get(n) ?? []), pool.colourA[i]!]);
  }
  return { made, asked, count: pool.count };
}
/** A colour word's blue is over its red. */
const cold = (w: number): boolean => ((w >>> 16) & 255) > (w & 255);

test("an energy blast burns nothing: its flash, sparks and dust ring, the flash and sparks cold", () => {
  for (const surface of [SURFACE_GROUND, SURFACE_BUILT, SURFACE_AIR, SURFACE_BODY]) {
    const { made } = thrown(ENERGY, surface, 3, blastSeed(4, X, 0, Z));
    for (const n of ["blast_soot", "blast_smoke", "blast_debris", "blast_wisps", "scorch", "blast_glow"]) expect([surface, n, made.has(n)]).toEqual([surface, n, false]);
    expect([made.has("blast_flash"), made.has("blast_sparks"), made.has("blast_dust")]).toEqual([true, true, surface === SURFACE_GROUND || surface === SURFACE_BUILT]);
    expect([...made.get("blast_flash")!, ...made.get("blast_sparks")!].every(cold)).toBe(true);
  }
  // A plain one burns as it did, in its own warm colours.
  const plain = thrown(PLAIN, SURFACE_GROUND, 3, blastSeed(4, X, 0, Z)).made;
  expect(["blast_smoke", "blast_soot", "blast_debris", "scorch", "blast_glow"].every((n) => plain.has(n))).toBe(true);
  expect([...plain.get("blast_flash")!, ...plain.get("blast_sparks")!].some(cold)).toBe(false);
  // On water it throws up the water's column and curtain, and no smoke.
  const wet = thrown(ENERGY, SURFACE_WATER, 3, blastSeed(4, X, 0, Z)).made;
  expect([wet.has("blast_column"), wet.has("blast_curtain"), wet.has("blast_smoke"), wet.has("blast_soot"), wet.has("blast_dust")]).toEqual([true, true, false, false, false]);
});

test("an energy blast asks for fewer particles than a plain one, and keeps within its tier from 0.5 m to 60 m", () => {
  const SEEDS = [1, 2, 3, 4];
  for (const radius of [0.5, 3, 60]) for (const surface of SURFACES) {
    let energy = 0, plain = 0;
    for (const s of SEEDS) {
      const seed = blastSeed(s, X, surface, Z);
      const e = thrown(ENERGY, surface, radius, seed);
      energy += e.asked;
      plain += thrown(PLAIN, surface, radius, seed).asked;
      expect(e.count).toBeLessThanOrEqual(tierOf("medium").bursts.particles);
    }
    expect([radius, surface, energy < plain]).toEqual([radius, surface, true]);
  }
  // With room on the screen, on the tier with the most, it stays within the tier's particles.
  for (const radius of [0.5, 60]) {
    const ultra = tierOf("ultra"), roomy = { ...ultra, details: { ...ultra.details, share: 1, fill: 1e9 } };
    for (const surface of SURFACES) expect(thrown(ENERGY, surface, radius, 9, roomy).count).toBeLessThanOrEqual(ultra.bursts.particles);
  }
  // At the Tek bolt's 3 m on the ground it makes about half what a plain one does.
  const made = (look: number): number => SEEDS.reduce((n, s) => n + thrown(look, SURFACE_GROUND, 3, blastSeed(s, X, 1, Z)).count, 0);
  expect(made(ENERGY)).toBeLessThan(0.65 * made(PLAIN));
});

test("an energy blast's dust ring ends at its reach, 0.5 m to 60 m", () => {
  const effects = pack.header.details!.effects, dust = effects.findIndex((e) => e.id === "core:details/blast_dust");
  for (const radius of [3, 20]) {
    const a = alone(tierOf("medium"), 14 + radius);
    a.blasts.burst(ENERGY, X, a.y, Z, 0, 1, 0, radius, SURFACE_GROUND, 0, 11, 0);
    const pool = a.details.pool;
    let far = 0;
    for (let t = 0; t < 1.2; t += 1 / 20) {
      a.p.beginFrame();
      a.details.frame(a.p, a.cam, null, [], [], null, hf, a.p.tier, t * 1000);
      for (let i = 0; i < pool.count; i++) if (pool.effect[i] === dust) far = Math.max(far, Math.hypot(pool.x[i]! - X, pool.z[i]! - Z));
    }
    expect([radius, far > 0.8 * radius, far < 1.2 * radius]).toEqual([radius, true, true]);
  }
  // Half a metre still makes its flash and sparks, and no particle of any size is not a number.
  const tiny = alone(tierOf("medium"));
  tiny.blasts.burst(ENERGY, X, tiny.y, Z, 0, 1, 0, 0.5, SURFACE_GROUND, 0, 11, 0);
  expect(tiny.details.pool.count).toBeGreaterThan(2);
  for (let i = 0; i < tiny.details.pool.count; i++) expect(Number.isFinite(tiny.details.pool.size[i]!)).toBe(true);
});

test("an energy blast draws no fire and leaves none, and its light, far glow and shock are cold", () => {
  const { scene } = view;
  clock += 60000;
  frame("high", 14, clock);
  scene.blasts.burst(ENERGY, X, hf.heightAt(X, Z), Z, 0, 1, 0, 3, SURFACE_GROUND, 0, 7, clock);
  for (const ms of [16, 100, 250]) {
    const p = frame("high", 14, clock + ms);
    expect([ms, fires(p).length, leftBurning(p).length, scene.blasts.draws]).toEqual([ms, 0, 0, 0]);
  }
  expect(scene.blasts.alight).toBe(1);
  expect([leftBurning(frame("high", 14, clock + 1500)).length, scene.blasts.alight]).toEqual([0, 0]);
  clock += 60000;

  // Its light: cold at its flash and as it fades; a plain one's warm, as it was.
  const light = (look: number, ms: number): number[] => {
    const a = alone(tierOf("medium"));
    a.blasts.burst(look, X, a.y, Z, 0, 1, 0, 3, SURFACE_GROUND, 0, 7, 0);
    const out: number[] = [];
    a.blasts.light({ add: (_x: number, _y: number, _z: number, l: number, r: number, g: number, b: number) => void out.push(l, r, g, b) } as unknown as FireLights, a.cam, ms);
    return out;
  };
  for (const ms of [0, 200]) {
    const [l, r, , b] = light(ENERGY, ms) as [number, number, number, number];
    expect([ms, l > 0, b > r]).toEqual([ms, true, true]);
  }
  // At its first instant the flash is 60 of its 74 parts of light (FLASH_LIGHT, BALL_LIGHT).
  const white = 60 / 74, [, r, g, b] = light(PLAIN, 0) as [number, number, number, number];
  expect([r, g, b].map((v) => Math.round(v * 1000))).toEqual([1, 0.42 + 0.38 * white, 0.12 + 0.43 * white].map((v) => Math.round(v * 1000)));
  // The shock bends the air about it; no hot air rises over it, as it does over a fireball.
  const air = (look: number): string[] => {
    const a = alone(tierOf("medium"));
    a.blasts.burst(look, X, a.y, Z, 0, 1, 0, 3, SURFACE_GROUND, 0, 7, 0);
    const out: string[] = [];
    a.blasts.waver({ ring: () => void out.push("ring"), over: () => void out.push("over") } as unknown as Mirage, a.cam, 50);
    return out;
  };
  expect([air(ENERGY), air(PLAIN)]).toEqual([["ring"], ["ring", "over"]]);
  // Too far off for its parts, it is one cold card of light.
  const far = alone(tierOf("medium"), BURST_REACH + 30);
  far.blasts.burst(ENERGY, X, far.y, Z, 0, 1, 0, 3, SURFACE_GROUND, 0, 7, 0);
  far.blasts.cards(far.cam, 50);
  far.p.beginFrame();
  far.blasts.write(far.p);
  const misc = far.p.detailWords[DETAIL.misc]!, colour = far.p.detailWords[DETAIL.colourA]!;
  expect([far.p.detailCount, (misc >>> 8) & 255, cold(colour)]).toEqual([1, DETAIL_GLOW, true]);
});
