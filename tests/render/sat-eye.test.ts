// The uplink's eye straight down (client/core/render/sat-eye.ts): where it stands for a picture, and that the scene draws
// the whole picture from it while every other view draws as before.

import { expect, test } from "bun:test";
import { skyCentre } from "../../client/core/sky-view.ts";
import { FeedMapChanges } from "../../client/core/video/feed-map.ts";
import { GoneStore } from "../../client/core/gonelists.ts";
import { FarCells, readFar } from "../../shared/world/tactical.ts";
import { BitReader } from "../../shared/net/codec.ts";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { magnification } from "../../client/core/optics.ts";
import { FAR_BUFFER } from "../../client/core/render/far.ts";
import { FRAME, TRANSIENT_BUFFER, type FramePacket } from "../../client/core/render/packet.ts";
import { BASE_FOV, DOWN, EYE_HIGHEST, EYE_LOWEST, EYE_RATIO, EYE_SHADOW, eyeView, satEye } from "../../client/core/render/sat-eye.ts";
import { CHUNK_SIZE } from "../../shared/coords.ts";
import { castle, farWorld, type FarWorld } from "../fixtures/farworld.ts";

const ASPECT = 16 / 9;
const CHUNKS = 16;
const MIDDLE = (CHUNKS * CHUNK_SIZE) / 2;

/** A lit map 1 km a side, a castle sent far in its middle, the eye over it with `ground` metres in the picture's height. */
function overhead(ground: number, eye = true, tier = "medium"): FarWorld {
  const w = farWorld({ chunks: CHUNKS, width: 160, height: 90, tier: tierOf(tier) });
  castle(w, MIDDLE + 20, MIDDLE + 20);
  w.sendAll();
  look(w, ground);
  w.scene.eye = eye;
  return w;
}

function look(w: FarWorld, ground: number): void {
  const e = satEye(ground, ASPECT);
  [w.cam.x, w.cam.y, w.cam.z, w.cam.yaw, w.cam.pitch, w.cam.fovY, w.cam.zoom] = [MIDDLE, e.height, MIDDLE, 0, DOWN, e.fovY, e.zoom];
}

/** The far bases' draws in a frame. */
const bases = (p: FramePacket): number => p.drawBuffer.subarray(0, p.drawCount).filter((b) => b === FAR_BUFFER).length;

test("the eye stands 2.84 times the picture's ground up, from 1 km to 30 km, and its lens frames that ground", () => {
  for (const ground of [40, 200, 1000, 4000, 16000]) {
    const e = satEye(ground, ASPECT);
    expect(e.height).toBe(Math.min(EYE_HIGHEST, Math.max(EYE_LOWEST, EYE_RATIO * ground)));
    expect(2 * e.height * Math.tan(e.fovY / 2)).toBeCloseTo(ground, 6);
    expect(e.zoom).toBeCloseTo(magnification(BASE_FOV, e.fovY), 9);
    expect(e.width).toBeCloseTo(ground * ASPECT, 9);
  }
});

test("from 30 km nothing on the ground in the picture fades or fogs, and the far plane is past it", () => {
  for (const tier of ["medium", "lowpoly"]) {
    const w = overhead(16000, true, tier);
    const p = w.frame();
    const e = satEye(16000, ASPECT);
    const corner = Math.hypot(e.height, (16000 / 2) * Math.hypot(1, ASPECT));
    if (tier === "lowpoly") expect(p.fogStart).toBeGreaterThan(corner);
    else expect(p.frame[FRAME.ends]!).toBeGreaterThan(corner);
    expect(w.cam.far).toBeGreaterThan(corner);
    w.scene.eye = false;
    const off = w.frame();
    expect(tier === "lowpoly" ? off.fogStart : off.frame[FRAME.ends]!).toBeLessThan(corner);
  }
});

test("the eye splits the depth ranges at half its height and never draws the far range at half a side", () => {
  const w = overhead(16000, true, "high");
  expect(w.frame().split).toBeCloseTo(EYE_HIGHEST / 2, 3);
  // At no magnification a camera this high draws its far range at half a side; the eye does not.
  w.cam.zoom = 1;
  expect(w.frame().farHalf).toBe(false);
  w.scene.eye = false;
  expect(w.frame().farHalf).toBe(true);
});

test("the eye draws far bases from 30 km, which a camera without it leaves out", () => {
  const w = overhead(16000);
  for (let k = 0; k < 4; k++) w.frame();
  expect(bases(w.frame())).toBeGreaterThan(0);
  w.scene.eye = false;
  for (let k = 0; k < 4; k++) w.frame();
  expect(bases(w.frame())).toBe(0);
});

test("from 30 km the sea runs past the map's edges on low poly too", () => {
  const sea = (eye: boolean): number => {
    const w = overhead(16000, eye, "lowpoly");
    w.hf.seaLevel = -50;
    const p = w.frame();
    let tiles = 0;
    for (let d = 0; d < p.drawCount; d++) if (p.drawBuffer[d] === TRANSIENT_BUFFER) tiles = Math.max(tiles, p.drawInstances[d]!);
    return tiles;
  };
  // The map is 1 km a side: one of the sea's kilometre tiles.
  expect(sea(false)).toBe(1);
  expect(sea(true)).toBeGreaterThan(100);
});

test("one shadow cascade round the picture's middle under 150 m of height over zoom, none over it", () => {
  const near = overhead(200);
  expect(near.cam.y / near.cam.zoom).toBeLessThan(EYE_SHADOW);
  const p = near.frame();
  const v = eyeView(near.cam.y, near.cam.fovY, ASPECT, near.cam.zoom);
  expect(p.cascadeCount).toBe(1);
  // Its sphere is camera-relative: on the ground straight under the eye, round the whole picture.
  expect(Array.from(p.spheres.subarray(0, 3)).map((n) => Math.round(n))).toEqual([0, -Math.round(near.cam.y), 0]);
  expect(p.spheres[3]!).toBeGreaterThan(v.corner);
  const far = overhead(1000);
  expect(far.cam.y / far.cam.zoom).toBeGreaterThan(EYE_SHADOW);
  expect(far.frame().cascadeCount).toBe(0);
  expect(far.scene.casting.farOnly).toBe(true);
});

test("a scene that drew from the eye draws a ground view after it as one that never did", () => {
  const at = (w: FarWorld, frame: number): FramePacket => {
    w.scene.now = (frame * 1000) / 60;
    return w.scene.build(w.cam, null);
  };
  const had = overhead(200), never = overhead(200, false);
  for (let k = 1; k <= 3; k++) at(had, k);
  had.scene.eye = false;
  const seen: number[][] = [];
  for (const w of [had, never]) {
    w.look(MIDDLE + 20, 6, MIDDLE + 20, 120, 0.4);
    [w.cam.fovY, w.cam.zoom] = [BASE_FOV, 1];
    for (let k = 4; k <= 6; k++) at(w, k);
    const p = at(w, 7);
    seen.push([p.drawCount, p.triangles, p.tileCount, p.split, p.cascadeCount, p.casterCount, p.fogStart, p.fogEnd, ...p.frame]);
  }
  expect(seen[0]).toEqual(seen[1]!);
});

test("the feed sends changed far cells and cleared rows once per view", () => {
  const w = farWorld({ chunks: 16 });
  const lists = new GoneStore();
  lists.changed = new Uint32Array(256);
  const world = { dims: w.dims, far: { ...w.far, lists } };
  const changes = new FeedMapChanges(world), reader = new BitReader(), far = new FarCells();
  const view = { x: 64, z: 64, look: 0, ground: 64 };
  expect(changes.take(world, view)).toEqual([]);
  far.top[0] = 21;
  far.tint[0] = 9;
  w.sendCells(0, far);
  w.sendCells(255, far);
  lists.lists.set(0, Uint16Array.of(3));
  lists.changed[0] = ++lists.version;
  const rows = changes.take(world, view);
  expect(rows.map(r => r.chunk)).toEqual([0]);
  expect(rows[0]!.gone).toEqual(Uint16Array.of(3));
  reader.reset(rows[0]!.far!);
  expect(readFar(reader, far)).toBe(0);
  expect(far.top[0]).toBe(21);
  expect(changes.take(world, view)).toEqual([]);
  w.sendCells(0, new FarCells());
  reader.reset(changes.take(world, view)[0]!.far!);
  readFar(reader, far);
  expect(far.filled).toBe(0);
  expect(far.built).toBe(false);
  expect(changes.take(world, { ...view, x: 992, z: 992 }).map(r => r.chunk)).toEqual([255]);
});

test("the feed requests ground and buildings through the CCTV picture's corners", () => {
  const { reach } = skyCentre(2000, 3000, 560, ASPECT);
  expect(reach.ground).toBeCloseTo(560 * Math.hypot(1, ASPECT) / 2 + CHUNK_SIZE);
  expect(reach.statics).toBe(reach.ground);
  const high = skyCentre(2000, 3000, 16000, ASPECT).reach;
  expect(high.statics).toBe(0);
  expect(high.tops).toBeGreaterThan(16000 / 2);
});
