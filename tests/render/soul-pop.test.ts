// The soul ball's pop (client/core/render/soul-pop.ts): its flash, ring and sparks are detail effects that parse and
// burst, smaller as the ball shuts, and its cyan light is whole at once, gone within its life, and none on low poly.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TIERS, tierOf } from "../../client/core/assets/tiers.ts";
import { Details } from "../../client/core/details/details.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { FireLights } from "../../client/core/render/fire-lights.ts";
import { FIRES_AT, FramePacket } from "../../client/core/render/packet.ts";
import { POP_COLOUR, POP_EFFECTS, POP_LIGHT, POP_SECONDS, SHUT_EFFECTS, SHUT_SECONDS, soulPop, soulPopLight } from "../../client/core/render/soul-pop.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { effectOf } from "../../shared/pack/details.ts";
import { buildProvingHeightfield } from "../../shared/world/proving.ts";
import { SOURCE } from "../../tools/art/source.ts";
import { corePack } from "../fixtures/pack.ts";

const reg = compileContent(CORE_CONTENT).registry!;
const pack = corePack();
const hf = buildProvingHeightfield();
const [X, Z] = [236, 372];

/** The details alone, an eye 4 m from (X, Z) on `tier`, a frame in so they know it. */
function details(tier = tierOf("medium")): { d: Details; y: number } {
  const d = new Details(reg, pack.header.details, pack.palette, () => null);
  const p = new FramePacket();
  p.tier = tier;
  const cam = new Camera();
  [cam.x, cam.y, cam.z] = [X, hf.heightAt(X, Z - 4) + 1.7, Z - 4];
  cam.update();
  p.beginFrame();
  d.frame(p, cam, null, [], [], null, hf, tier, 0);
  return { d, y: hf.heightAt(X, Z) + 1 };
}

test("the pop's flash, ring and sparks are in the pack, glow and parse from their sheet", () => {
  const raw = JSON.parse(readFileSync(join(SOURCE, "core/details/blasts.json"), "utf8")) as Record<string, Record<string, unknown>>;
  const pictureOf = (name: string): number => pack.header.details!.pictures.findIndex((p) => p.id === `core:details/${name}`);
  for (const id of POP_EFFECTS) {
    const e = pack.header.details!.effects.find((x) => x.id === id);
    expect([id, e !== undefined]).toEqual([id, true]);
    expect(e!.glow).toBeGreaterThan(2);
    expect(e!.lit).toBe(false);
    expect(effectOf(id, raw[id.slice("core:details/".length)]!, pictureOf)).toEqual(e!);
  }
  // The flash is gone in about a tenth of a second; the ring spreads flat.
  const flash = pack.header.details!.effects.find((x) => x.id === POP_EFFECTS[0])!;
  const ring = pack.header.details!.effects.find((x) => x.id === POP_EFFECTS[1])!;
  expect(flash.life[1]).toBeLessThanOrEqual(0.1);
  expect([ring.shape, ring.up]).toEqual(["ring", 0]);
});

test("the pop bursts its three effects, and the shut's is fewer and smaller", () => {
  const open = details(), shut = details();
  const made = soulPop(open.d, X, open.y, Z, 9, 1, false);
  expect(made).toBeGreaterThan(10);
  const effects = new Set(Array.from(open.d.pool.effect.subarray(0, open.d.pool.count)));
  for (const id of POP_EFFECTS) expect(effects.has(open.d.effectOf(id))).toBe(true);
  const fewer = soulPop(shut.d, X, shut.y, Z, 9, 1, true);
  expect(fewer).toBeGreaterThan(0);
  expect(fewer).toBeLessThan(made);
  const largest = (d: Details): number => Math.max(...Array.from(d.pool.size.subarray(0, d.pool.count)));
  expect(largest(shut.d)).toBeLessThan(largest(open.d));
  // The same seed makes the same pop.
  const again = details();
  soulPop(again.d, X, again.y, Z, 9, 1, false);
  expect(Array.from(again.d.pool.x.subarray(0, again.d.pool.count))).toEqual(Array.from(open.d.pool.x.subarray(0, open.d.pool.count)));
});

test("the pop's light is whole at once and gone within its life", () => {
  const high = tierOf("high"), lights = new FireLights(), frame = new Float32Array(FIRES_AT + 64);
  // A frame before it, so the light comes into a running scene.
  lights.begin();
  lights.write(frame, high.fires.lights, 0);
  lights.begin();
  expect(soulPopLight(lights, high, 0, 0, 3, 0)).toBe(true);
  lights.write(frame, high.fires.lights, 33);
  expect(frame[FIRES_AT + 4]).toBeCloseTo(POP_LIGHT * POP_COLOUR[0], 4);
  expect(frame[FIRES_AT + 6]).toBeCloseTo(POP_LIGHT * POP_COLOUR[2], 4);
  // Fading through its life, and none at its end, opening or shutting.
  lights.begin();
  expect(soulPopLight(lights, high, 0, 0, 3, POP_SECONDS / 2)).toBe(true);
  expect(lights.count).toBe(1);
  for (const [age, shut] of [[POP_SECONDS, false], [SHUT_SECONDS, true], [-0.01, false]] as const) {
    lights.begin();
    expect(soulPopLight(lights, high, 0, 0, 3, age, shut)).toBe(false);
    expect(lights.count).toBe(0);
  }
});

test("a tier with no fire lights is given no light", () => {
  for (const tier of TIERS) {
    const lights = new FireLights();
    lights.begin();
    const gave = soulPopLight(lights, tier, 0, 0, 3, 0);
    expect([tier.name, gave]).toEqual([tier.name, tier.lit && tier.fires.lights > 0]);
  }
  expect(soulPopLight(new FireLights(), tierOf("lowpoly"), 0, 0, 3, 0)).toBe(false);
});

test("the shut's ring is gone within four ticks, and a release's shut is a smaller ring alone", () => {
  const ring = pack.header.details!.effects.find((x) => x.id === SHUT_EFFECTS[1])!;
  expect(ring.life[1] * TICK_RATE).toBeLessThanOrEqual(4);
  expect([ring.shape, ring.up]).toEqual(["ring", 0]);
  const keep = details(), release = details();
  soulPop(keep.d, X, keep.y, Z, 9, 1, true);
  const made = soulPop(release.d, X, release.y, Z, 9, 1, true, true);
  expect(made).toBeGreaterThan(0);
  const effects = new Set(Array.from(release.d.pool.effect.subarray(0, release.d.pool.count)));
  expect([...effects]).toEqual([release.d.effectOf(SHUT_EFFECTS[1])]);
  const largest = (d: Details): number => Math.max(...Array.from(d.pool.size.subarray(0, d.pool.count)));
  expect(largest(release.d)).toBeLessThan(largest(keep.d));
});
