// The transfer field on both pads, including the silhouettes and shadows it cuts.

import { expect, test } from "bun:test";
import { heapStats } from "bun:jsc";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { DETAIL, DETAIL_FLOATS, DETAIL_GLOW, DETAIL_SWEEP, DRAW_DETAILS, DRAW_SKINNED } from "../../client/core/render/packet.ts";
import type { Frame } from "../../client/core/render/pass.ts";
import { SHOWS_DRAWN, TeleportPass } from "../../client/core/render/passes/teleports.ts";
import { ARRIVAL_TICKS, DEPARTURE_TICKS, Shows, sweepHeight } from "../../client/core/teleport/show.ts";
import "../../client/core/teleport-late.ts";
import { TELEPORT_CODE } from "../../client/core/teleport/part.ts";
import { TP_BEGIN, TP_CANCEL, TP_GO, TP_LOCK, TP_LOOK_PAD, teleportMessage } from "../../shared/net/teleport.ts";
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
  const pass = new TeleportPass(shows);
  view.scene.teleportPass = pass;
  view.cam.yaw = 0;
  view.cam.pitch = -0.2;
  return { view, pass, shows };
}

/** The draws a frame at tick `t` takes, with the pass and without. */
function draws(view: ProvingView, pass: TeleportPass, t: number): { with: number; without: number } {
  const { scene, cam, remote } = view;
  pass.tick = remote.tick = t;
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

test("four lenses light at each pad and a single sheet moves through each end", () => {
  for (const tier of ["lowpoly", "medium", "high", "ultra"]) {
    const { view, pass, shows } = setUp(1, tier);
    go(shows, 1, [true, false]);
    const flags = (): number[] => Array.from({ length: pass.cards.count }, (_, n) =>
      (pass.cards.w[n * DETAIL_FLOATS + DETAIL.misc]! >>> 8) & 255);
    draws(view, pass, AT - 60);
    expect(flags()).toEqual(Array(8).fill(DETAIL_GLOW));
    for (const u of [-11, -7, -2, 2, 7, 11]) {
      draws(view, pass, AT + u);
      const kinds = flags();
      expect(kinds.filter((f) => f === DETAIL_SWEEP)).toHaveLength(1);
      const o = kinds.indexOf(DETAIL_SWEEP) * DETAIL_FLOATS;
      const end = u < 0 ? shows.list[0]!.from : shows.list[0]!.to;
      const height = sweepHeight(u < 0 ? 1 + u / DEPARTURE_TICKS : 1 - u / ARRIVAL_TICKS);
      expect(pass.cards.f[o + 1]! + view.cam.y - end.y).toBeCloseTo(height, 4);
    }
    draws(view, pass, AT + ARRIVAL_TICKS + 1);
    expect(pass.cards.count).toBe(0);
  }
});

test("four teleports are drawn, the nearest, and a fifth is not", () => {
  const { view, pass } = setUp(5, "high");
  draws(view, pass, AT - 10);
  expect(pass.drawnCount).toBe(SHOWS_DRAWN);
  // The fifth is the farthest: the last begun, 46 m ahead.
  expect([...pass.drawn.subarray(0, pass.drawnCount)].sort()).toEqual([0, 1, 2, 3]);
});

test("the pass makes nothing frame to frame", () => {
  const { view, pass, shows } = setUp(4, "ultra");
  for (let k = 1; k <= 4; k++) go(shows, k, [true, false]);
  const frame = { cam: view.cam, remote: view.remote, own: null, skip: -1, tier: tierOf("ultra"), packet: view.scene.packet, viewHeight: 270, put: { hold: () => {} } } as unknown as Frame;
  let cards = 0;
  // Over the whole show, from the begin to past its end, a half tick a frame.
  const run = (): void => {
    for (let k = 0; k < 340; k++) {
      pass.tick = AT - 130 + k * 0.5;
      pass.update(frame);
      view.scene.packet.detailCount = 0;
      pass.cards.write(view.scene.packet);
      pass.cards.passes(view.cam);
      pass.group(1000, 0, 0, 20);
      cards = Math.max(cards, pass.cards.count);
    }
  };
  run();
  Bun.gc(true);
  const before = heapStats().objectCount;
  run();
  Bun.gc(true);
  expect(heapStats().objectCount - before).toBeLessThan(40);
  expect(cards).toBeGreaterThan(32);
});

test("the field cuts traveller pixels while a bystander stays whole", () => {
  const { view, shows, pass } = setUp(1, "lowpoly");
  const { scene, cam, remote, raster } = view;
  const source = shows.list[0]!.from;
  cam.x = source.x;
  cam.y = source.y + 1.8;
  cam.z = source.z - 8;
  cam.pitch = -0.10;
  remote.y[0] = remote.y[1] = source.y;
  const lock = teleportMessage();
  lock.op = TP_LOCK;
  lock.id = 1;
  lock.ids.push(1000);
  shows.read(lock, AT - 18);
  const pixels = (u: number): number[] => {
    pass.tick = remote.tick = AT + u;
    scene.now += 1000 / 30;
    const p = scene.build(cam, remote);
    raster.render(p);
    return [1000, 1001].map((id) => raster.pickId.reduce((n, picked) => n + Number(picked === id), 0));
  };
  pixels(-60);
  const rest = pixels(-40), part = pixels(-9), gone = pixels(-1);
  expect(rest[0]!).toBeGreaterThan(20);
  expect(part[0]!).toBeGreaterThan(0);
  expect(part[0]!).toBeLessThan(rest[0]!);
  expect(gone[0]).toBe(0);
  expect(rest[1]!).toBeGreaterThan(20);
  expect(gone[1]!).toBeGreaterThan(rest[1]! * 0.9);
  go(shows, 1, [true]);
  const far = shows.list[0]!.to;
  far.x = source.x + 18;
  far.z = source.z;
  far.y = view.hf.heightAt(far.x, far.z);
  cam.x = far.x;
  remote.x[0] = far.x;
  remote.y[0] = far.y;
  remote.z[0] = far.z;
  cam.y = far.y + 1.8;
  cam.z = far.z - 8;
  expect(pixels(0)[0]).toBe(0);
  const emerging = pixels(9)[0]!;
  expect(emerging).toBeGreaterThan(0);
  expect(pixels(16)[0]!).toBeGreaterThan(emerging);
});

test("a mount, its rider and their shadows meet one plane", () => {
  const { view, shows, pass } = setUp(1, "high");
  const r = view.remote;
  r.kind[0] = view.reg.index.get("core:rex")!;
  r.x[1] = r.x[0]!;
  r.y[1] = r.y[0]!;
  r.z[1] = r.z[0]!;
  r.seat[1] = r.id[0]! + 1;
  draws(view, pass, AT - 9);
  const p = view.scene.packet, plane = shows.list[0]!.from.y + sweepHeight(1 - 9 / DEPARTURE_TICKS) - view.cam.y;
  const travellers = new Set<number>();
  let shadowsCut = 0;
  for (let d = 0; d < p.drawCount; d++) {
    if ((p.drawFlags[d]! & DRAW_SKINNED) === 0 || p.drawOffset[d * 3 + 1] !== 1) continue;
    expect(p.drawOffset[d * 3 + 2]!).toBeCloseTo(plane, 4);
    for (let i = p.drawFirst[d]!; i < p.drawFirst[d]! + p.drawInstances[d]!; i++) travellers.add(p.transientIds[i]!);
  }
  for (let e = 0; e < p.casterCount; e++) {
    if ((p.casterFlags[e]! & DRAW_SKINNED) === 0 || p.casterOffset[e * 3 + 1] !== 1) continue;
    expect(p.casterOffset[e * 3 + 2]!).toBeCloseTo(plane, 4);
    shadowsCut++;
  }
  expect([...travellers].sort()).toEqual([1000, 1001]);
  expect(shadowsCut).toBeGreaterThan(0);
});

test("stacked pads follow the traveller's deck and the seat follows its mount", () => {
  const { view, shows, pass } = setUp(1, "high");
  const { from, to } = shows.list[0]!;
  Object.assign(to, { x: from.x, y: from.y + 13, z: from.z });
  const r = view.remote;
  r.seat[1] = r.id[0]! + 1;
  r.kind[0] = view.reg.index.get("core:rex")!;
  const group = (id: number, y: number): number =>
    pass.group(id, from.x - view.cam.x, y - view.cam.y, from.z - view.cam.z);
  go(shows, 1, [true, true]);
  draws(view, pass, AT + 2);
  r.y[0] = from.y;
  expect(group(r.id[0]!, from.y)).toBe(1);
  expect(group(r.id[1]!, from.y + 13)).toBe(1);
  r.y[0] = to.y;
  expect(group(r.id[0]!, to.y)).toBe(2);
  expect(group(r.id[1]!, to.y + 6)).toBe(2);
  expect(group(r.id[0]!, to.y + 30)).toBe(0);
  to.y = from.y;
  draws(view, pass, AT - 2);
  expect(group(r.id[0]!, from.y)).toBe(1);
  draws(view, pass, AT);
  expect(group(r.id[0]!, to.y)).toBe(2);
});

test("a cancelled trip drops its cut immediately while its lenses dim", () => {
  const { view, shows, pass } = setUp(1, "high");
  const cancel = teleportMessage();
  cancel.op = TP_CANCEL;
  cancel.id = 1;
  shows.read(cancel, AT - 10);
  draws(view, pass, AT - 9);
  expect(pass.sweeping).toBe(false);
  expect(pass.cards.count).toBe(8);
  const bright = pass.cards.w[DETAIL.misc]! >>> 16 & 255;
  draws(view, pass, AT - 4);
  expect(pass.cards.w[DETAIL.misc]! >>> 16 & 255).toBeLessThan(bright);
  draws(view, pass, AT);
  expect(pass.cards.count).toBe(0);
});

test("a full frame keeps room for the transfer field", () => {
  const { view, pass } = setUp(1, "high");
  const stop = fillFirst(view.scene);
  const { scene, cam, remote } = view;
  pass.tick = remote.tick = AT - 1;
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
