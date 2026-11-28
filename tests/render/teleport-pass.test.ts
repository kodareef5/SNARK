// A teleport as it is drawn (client/core/render/passes/teleports.ts), from messages made here and no server: the draws
// and particles each end takes by tier, four teleports drawn and a fifth not, nothing made frame to frame, low poly's
// rings and flashes alone, and the bodies' squash and stretch in the rows they write.

import { expect, test } from "bun:test";
import { heapStats } from "bun:jsc";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { BONE_FLOATS, DETAIL, DETAIL_FLOATS, DETAIL_GLOW, DRAW_DETAILS } from "../../client/core/render/packet.ts";
import type { Frame } from "../../client/core/render/pass.ts";
import { PARTICLES, SHOWS_DRAWN, TeleportPass } from "../../client/core/render/passes/teleports.ts";
import { STREAK, Shows, stretchAt } from "../../client/core/teleport/show.ts";
import "../../client/core/teleport-late.ts";
import { TELEPORT_CODE } from "../../client/core/teleport/part.ts";
import { TP_BEGIN, TP_GO, TP_LOCK, TP_LOOK_PAD, teleportMessage } from "../../shared/net/teleport.ts";
import { provingView, type ProvingView } from "../../tools/snap.ts";
import { fillFirst } from "../fixtures/full-packet.ts";

const AT = 10_000;
const R = 6;

/** Teleport `id` from a pad `ahead` metres before the eye to one 40 m beyond it, with `bodies` survivors listed on it. */
function begin(shows: Shows, view: ProvingView, id: number, ahead: number, side: number, bodies: number[]): void {
  const m = teleportMessage(), hf = view.hf, x = 256 + side, z = 240 + ahead;
  m.op = TP_BEGIN; m.id = id; m.look = TP_LOOK_PAD; m.at = AT; m.charge = 120; m.count = bodies.length; m.radius = R; m.name = "Far";
  Object.assign(m.from, { x, y: hf.heightAt(x, z), z, yaw: 0 });
  Object.assign(m.to, { x, y: hf.heightAt(x, z + 40), z: z + 40, yaw: 0 });
  shows.read(m, AT - 120);
  m.op = TP_LOCK;
  m.ids.push(...bodies);
  shows.read(m, AT - 18);
}

function go(shows: Shows, id: number, went: boolean[]): void {
  const m = teleportMessage();
  m.op = TP_GO; m.id = id;
  m.went.push(...went);
  shows.read(m, AT);
}

/** A survivor at (x, z) on the proving ground, in the view's bodies. */
function stand(view: ProvingView, id: number, x: number, z: number): void {
  const r = view.remote, n = r.count++;
  r.id[n] = id; r.kind[n] = view.reg.index.get("core:survivor")!;
  r.x[n] = x; r.y[n] = view.hf.heightAt(x, z); r.z[n] = z; r.yaw[n] = 0;
  r.flags[n] = 1; r.anim[n] = 0; r.cue[n] = 0; r.emote[n] = 0; r.seat[n] = 0; r.hasLook[n] = 0;
}

/** A view with `pads` teleports before the eye, two survivors on each near pad; the pass handed to its scene. */
function setUp(pads: number, tier: string): { view: ProvingView; pass: TeleportPass; shows: Shows } {
  const view = provingView(480, 270);
  view.scene.assets.tier = tierOf(tier);
  view.remote.count = 0;
  const shows = new Shows();
  for (let k = 0; k < pads; k++) {
    const side = (k - (pads - 1) / 2) * 16, ahead = 22 + k * 6, x = 256 + side, z = 240 + ahead;
    stand(view, 1000 + k * 2, x - 1, z);
    stand(view, 1001 + k * 2, x + 1.5, z + 1);
    begin(shows, view, k + 1, ahead, side, [1000 + k * 2, 1001 + k * 2]);
  }
  const pass = new TeleportPass(view.scene.assets, view.reg, shows);
  view.scene.teleportPass = pass;
  view.scene.characters.stretch = pass.stretchRows;
  view.cam.yaw = 0;
  view.cam.pitch = -0.2;
  return { view, pass, shows };
}

/** The draws a frame at tick `t` takes, with the pass and without. */
function draws(view: ProvingView, pass: TeleportPass, t: number): { with: number; without: number } {
  const { scene, cam, remote } = view;
  pass.tick = pass.ownTick = remote.tick = t;
  scene.teleportPass = null;
  scene.now += 1000 / 30;
  const without = scene.build(cam, remote).drawCount;
  scene.teleportPass = pass;
  scene.now += 1000 / 30;
  return { with: scene.build(cam, remote).drawCount, without };
}

test("the show's code hands itself to the first frame's part", () => {
  expect(TELEPORT_CODE.make?.()).toBeDefined();
});

test("each end takes at most 4 draws and its tier's particles, one teleport and four", () => {
  const lines: string[] = [];
  for (const tier of ["medium", "high", "ultra"]) {
    for (const pads of [1, 4]) {
      const { view, pass } = setUp(pads, tier);
      let most = 0;
      for (const u of [-100, -18, -10, -5, -2, 0.5, 1, 3, 5, 18]) {
        const d = draws(view, pass, AT + u);
        most = Math.max(most, d.with - d.without);
        expect(pass.particles).toBeLessThanOrEqual(PARTICLES[tierOf(tier).name] * 2 * pads);
        lines.push(`${tier} ${pads} at ${u}: ${d.with - d.without} draws, ${pass.particles} particles, ${pass.cards.count} cards, ${pass.flashing} flashes`);
      }
      expect(most).toBeLessThanOrEqual(4 * 2 * pads);
      expect(most).toBeLessThanOrEqual(32);
    }
  }
  // Motes rise on the higher tiers while it charges.
  expect(lines.some((l) => l.startsWith("ultra 1 at -10") && !l.includes(" 0 particles"))).toBe(true);
  if (process.env.TELEPORT_LINES) console.log(lines.join("\n"));
});

test("four teleports are drawn, the nearest, and a fifth is not", () => {
  const { view, pass } = setUp(5, "high");
  draws(view, pass, AT - 10);
  expect(pass.drawnCount).toBe(SHOWS_DRAWN);
  // The fifth is the farthest: the last begun, 46 m ahead.
  expect([...pass.drawn.subarray(0, pass.drawnCount)].sort()).toEqual([0, 1, 2, 3]);
});

test("low poly draws the rings and the flashes alone: no particles, no column, only glow", () => {
  const { view, pass } = setUp(1, "lowpoly");
  for (const u of [-100, -10, -2, 1, 5]) {
    draws(view, pass, AT + u);
    expect(pass.particles).toBe(0);
    const w = pass.cards.w;
    for (let n = 0; n < pass.cards.count; n++) expect((w[n * DETAIL_FLOATS + DETAIL.misc]! >>> 8) & 255).toBe(DETAIL_GLOW);
    expect(pass.cards.count).toBeLessThanOrEqual(2 * (32 + 32));
  }
  draws(view, pass, AT - 2);
  expect(pass.flashing).toBe(2);
});

test("the pass makes nothing frame to frame", () => {
  const { view, pass, shows } = setUp(4, "ultra");
  for (let k = 1; k <= 4; k++) go(shows, k, [true, false]);
  const frame = { cam: view.cam, remote: view.remote, own: null, skip: -1, tier: tierOf("ultra"), packet: view.scene.packet, viewHeight: 270, put: { hold: () => {} } } as unknown as Frame;
  const s = new Float32Array(2);
  let cards = 0;
  // Over the whole show, from the begin to past its end, a half tick a frame.
  const run = (): void => {
    for (let k = 0; k < 340; k++) {
      pass.tick = pass.ownTick = AT - 130 + k * 0.5;
      pass.update(frame);
      view.scene.packet.detailCount = 0;
      pass.cards.write(view.scene.packet);
      pass.cards.passes(view.cam);
      pass.stretchOf(1000, s);
      cards = Math.max(cards, pass.cards.count);
    }
  };
  run();
  Bun.gc(true);
  const before = heapStats().objectCount;
  run();
  Bun.gc(true);
  expect(heapStats().objectCount - before).toBeLessThan(40);
  expect(cards).toBeGreaterThan(200);
});

test("a body squashes, streaks up to the move, and comes down past rest at the far end", () => {
  const out = new Float32Array(2);
  expect(stretchAt(-7, 0.5, true, true, out)).toBe(false);
  stretchAt(-4, 0.5, true, true, out);
  expect(out[0]!).toBeLessThan(0.9);
  expect(out[1]!).toBeGreaterThan(1);
  stretchAt(-0.01, 0.5, true, true, out);
  expect(out[0]!).toBeGreaterThan(1 + STREAK * 0.95);
  expect(out[1]!).toBeLessThan(0.7);
  // The far end starts where the near one stopped, and goes past rest into a squash.
  stretchAt(0, 0.5, true, true, out);
  expect(out[0]!).toBeCloseTo(1 + STREAK, 5);
  stretchAt(1.6, 0.5, true, true, out);
  expect(out[0]!).toBeLessThan(0.85);
  stretchAt(15.9, 0.5, true, true, out);
  expect(Math.abs(out[0]! - 1)).toBeLessThan(0.02);
  // One that stays does not come down at the far end.
  expect(stretchAt(1, 0.5, true, false, out)).toBe(false);
  // Two bodies are not in step.
  const a = new Float32Array(2);
  stretchAt(-4.3, 0.1, true, true, out);
  stretchAt(-4.3, 0.9, true, true, a);
  expect(Math.abs(out[0]! - a[0]!)).toBeGreaterThan(0.01);
});

test("a listed body's rows stand taller in its streak, and a stayer's do not come down", () => {
  const { view, pass, shows } = setUp(1, "high");
  const head = (t: number): number => {
    const { scene, cam, remote } = view;
    pass.tick = pass.ownTick = remote.tick = t;
    scene.now += 1000 / 30;
    const p = scene.build(cam, remote);
    // The highest bone row of the frame: the streaking body's head.
    let top = -Infinity;
    for (let b = 0; b < p.boneCount; b++) top = Math.max(top, p.bones[b * BONE_FLOATS + 7]!);
    return top + cam.y;
  };
  const rest = head(AT - 30), streak = head(AT - 0.5);
  expect(streak - rest).toBeGreaterThan(1);
  // The second stays: past the move only the first, now at the far pad, is scaled, and it comes down below its rest.
  go(shows, 1, [true, false]);
  view.remote.z[0] = view.remote.z[0]! + 40;
  view.remote.y[0] = view.hf.heightAt(view.remote.x[0]!, view.remote.z[0]!);
  const out = new Float32Array(2);
  head(AT + 1.6);
  expect(pass.stretchOf(1001, out)).toBe(false);
  expect(pass.stretchOf(1000, out)).toBe(true);
  expect(out[0]!).toBeLessThan(1);
});

test("a frame full to its last draw still draws the teleport's light, which held room for it", () => {
  const { view, pass } = setUp(1, "high");
  const stop = fillFirst(view.scene);
  const { scene, cam, remote } = view;
  pass.tick = pass.ownTick = remote.tick = AT - 1;
  scene.now += 1000 / 30;
  const p = scene.build(cam, remote);
  stop();
  expect(p.dropped).toBeGreaterThan(0);
  expect(pass.cards.count).toBeGreaterThan(0);
  // Every other card's draw was left out, and the filler's are of one card: the draw of many is the teleport's.
  let cards = 0;
  for (let d = 0; d < p.drawCount; d++) if ((p.drawFlags[d]! & DRAW_DETAILS) !== 0) cards = Math.max(cards, p.drawInstances[d]!);
  expect(cards).toBeGreaterThanOrEqual(pass.cards.count);
});
