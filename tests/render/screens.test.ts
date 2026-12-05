// The screens on props (client/core/render/screens.ts): the faces in reach, in view and turned to the eye, nearest
// first and as many as a frame keeps, from the tables the client holds and else from the map's statics; and their quads.
import { expect, test } from "bun:test";
import { heapStats } from "bun:jsc";
import { BILLBOARD_FACE } from "../../content/street.ts";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { Screens } from "../../client/core/render/passes/screens.ts";
import { FACE, FACE_FLOATS, FACE_LED, FACE_TOP, FACE_TOP_BEFORE, FramePacket, MAX_FACES } from "../../client/core/render/packet.ts";
import { fitPicture } from "../../client/core/admin/screens-faces.ts";
import { pictureCrop } from "../../client/core/render/picture-crop.ts";
import { FACE_LIFT, FaceFinder, writeFace, type FaceShow } from "../../client/core/render/screens.ts";
import { FaceScreens } from "../../client/core/video/faces.ts";
import type { ScreenFace } from "../../shared/video/face.ts";
import { CityStatics } from "../../shared/world/city.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { coreRegistry } from "../fixtures/world.ts";

import { SOURCE_CHANNEL, SOURCE_OFF, sourceWord } from "../../shared/video/source.ts";

const BILLBOARD: ScreenFace = { type: "billboard", face: [-7.4, 7.4, 9.55, 14.4, 1.55], led: true };
const TV: ScreenFace = { type: "tv", face: [-0.5, 0.5, 0.6, 1.2, 0.05] };
/** Kinds: 1 a billboard, 2 a TV, 3 a bare billboard with no face. */
const FACES: (ScreenFace | null)[] = [null, BILLBOARD, TV, null];
const DIMS = { chunksX: 40, chunksZ: 40 };
const half = Float32Array.of(0, 7.5, 0.6, 7.5);
const REACH = tierOf("high").screens;

const store = (): StructureStore => new StructureStore(DIMS, half, half, half);
/** A camera at (x, 2, z) looking along +z. */
function eye(x = 1280, z = 1000): Camera {
  const cam = new Camera();
  [cam.x, cam.y, cam.z, cam.aspect] = [x, 2, z, 16 / 9];
  cam.update();
  return cam;
}
/** Its face toward a camera on the −z side: its +z turned to −z. */
const FACING = 32768;

test("the face player is requested once in reach and can retry after a failure", async () => {
  const s = store(), screens = new Screens(FACES), cam = eye();
  let tries = 0;
  const load = async (): Promise<FaceScreens> => {
    if (++tries === 1) throw new Error("offline");
    return new FaceScreens();
  };
  screens.finder.find({ structs: s }, cam, REACH);
  screens.request(load, 10);
  expect(tries).toBe(0);
  s.add(2, 1280, 0, 1040, FACING, 0, 1);
  screens.finder.find({ structs: s }, cam, REACH);
  screens.request(load, 20);
  screens.request(load, 20);
  await Promise.resolve();
  screens.request(load, 25);
  expect(tries).toBe(1);
  screens.request(load, 6000);
  await Promise.resolve();
  screens.request(load, 12000);
  expect(tries).toBe(2);
});

test("faces are found in their type's reach, in view and turned to the eye, nearest first", () => {
  const s = store(), finder = new FaceFinder(FACES), cam = eye();
  s.add(1, 1280, 0, 1300, FACING, 0, 1);
  s.add(1, 1290, 0, 1760, FACING, 0, 1);
  s.add(1, 1280, 0, 1900, FACING, 0, 1);
  // Turned away, behind the eye, and a TV past 60 m.
  s.add(1, 1300, 0, 1200, 0, 0, 1);
  s.add(1, 1280, 0, 800, FACING, 0, 1);
  s.add(2, 1281, 0, 1080, FACING, 0, 1);
  s.add(2, 1280, 0, 1040, FACING, 0, 1);
  const list = finder.find({ structs: s }, cam, REACH);
  expect(list.count).toBe(3);
  expect(Array.from(list.kind.subarray(0, list.count))).toEqual([2, 1, 1]);
  expect(Array.from(list.z.subarray(0, list.count))).toEqual([1040, 1300, 1760]);
  expect(list.distance[0]!).toBeLessThan(list.distance[1]!);
  // The farthest fades out over the last tenth of its reach.
  expect(list.fade[1]!).toBe(1);
  expect(list.fade[2]!).toBeGreaterThan(0);
  expect(list.fade[2]!).toBeLessThan(1);
  // Nothing at all where the tier draws none, nor where no kind has a face.
  expect(finder.find({ structs: s }, cam, { reach: 0, near: 0, count: 0 }).count).toBe(0);
  expect(new FaceFinder([null, null]).any).toBe(false);
});

test("a frame keeps the nearest of many, and counts them all", () => {
  const s = store(), finder = new FaceFinder(FACES), cam = eye();
  for (let k = 0; k < 40; k++) s.add(1, 1280 + (k % 5) * 40 - 80, 0, 1100 + (39 - k) * 15, FACING, 0, 1);
  const list = finder.find({ structs: s }, cam, REACH);
  expect([list.count, list.seen]).toEqual([MAX_FACES, 40]);
  const d = Array.from(list.distance.subarray(0, list.count));
  expect(d).toEqual([...d].sort((a, b) => a - b));
  expect(Math.max(...d)).toBeLessThan(Math.hypot(80, 13, 1100 + 32 * 15 - 1000));
});

test("map billboards use registry kinds and keep their original chunk slots", () => {
  const reg = coreRegistry();
  const billboard = "core:zzstreet_billboard", bare = "core:zzstreet_billboard_bare";
  const placed = (kind: string, z: number) => ({ kind, x: 1280, y: 0, z, yaw: FACING });
  const statics = new CityStatics(DIMS, [placed(billboard, 1300), placed(bare, 1600), placed(billboard, 1601)], reg);
  const structs = new StructureStore(DIMS, reg.halfX, reg.halfY, reg.halfZ);
  const finder = new FaceFinder(reg.screenFace), cam = eye();
  const world = { structs, statics };
  const first = finder.find(world, cam, REACH);
  const kind = reg.index.get(billboard)!;
  expect(statics.bentKind[0]).toBe(kind);
  expect(kind).not.toBe(0);
  expect(Array.from(first.kind.subarray(0, first.count))).toEqual([kind, kind]);
  expect(Array.from(first.z.subarray(0, first.count))).toEqual([1300, 1601]);

  structs.add(reg.index.get(bare)!, 1280, 0, 1300, FACING, 0, 1);
  const list = finder.find(world, cam, REACH);
  const chunk = Math.floor(1601 / 64) * DIMS.chunksX + 20;
  const ref = chunk * 65536 + 1;
  expect([list.count, list.z[0], list.ref[0]]).toEqual([1, 1601, ref]);
  structs.add(reg.index.get(bare)!, 1280, 0, 1600, FACING, 0, 1);
  structs.add(kind, 1280, 0, 1601, FACING, 0, 1);
  const held = finder.find(world, cam, REACH);
  expect([held.count, held.kind[0], held.ref[0]]).toEqual([1, kind, ref]);
});

test("finding faces frame after frame makes nothing", () => {
  const s = store(), finder = new FaceFinder(FACES), cam = eye(), p = new FramePacket(), faces = new FaceScreens();
  for (let k = 0; k < 40; k++) s.add(1 + (k % 2), 1280 + (k % 5) * 10 - 20, 0, 1010 + k * 10, FACING, 0, 1);
  const view = { states: [], tick: 0, now: 0, option: true, pixel: cam.fovY / 1080, count: 32, layers: 16, video: 2, fps: 30, artIdle: true };
  const frame = (n: number): void => {
    p.beginFrame();
    cam.yaw = Math.sin(n / 50) * 0.2;
    cam.update();
    const list = finder.find({ structs: s }, cam, REACH);
    faces.step(list, FACES, { ...view, now: n * 16 }, p);
    for (let i = 0; i < list.count; i++) writeFace(p, list, i, FACES[list.kind[i]!]!, cam, faces.shows[i]!, 1);
  };
  for (let n = 0; n < 300; n++) frame(n);
  Bun.gc(true);
  const before = heapStats().objectCount;
  for (let n = 300; n < 900; n++) frame(n);
  Bun.gc(true);
  // The view's copy above is the test's own: one a frame.
  expect(heapStats().objectCount - before).toBeLessThan(40);
});

test("a quad lies on its face, a little toward the eye, turned as its structure is", () => {
  const s = store(), finder = new FaceFinder(FACES), cam = eye(), p = new FramePacket();
  s.add(1, 1280, 0, 1300, FACING, 0, 1);
  const list = finder.find({ structs: s }, cam, REACH);
  const show: FaceShow = { layer: 3, before: -1, wipe: 1, crop: Float64Array.of(1, 0.5, 0, 0.25), cropBefore: Float64Array.of(1, 1, 0, 0), mean: 0xff102030, meanBefore: 0, top: 5, topBefore: 2 };
  writeFace(p, list, 0, BILLBOARD, cam, show, 1.5);
  const f = p.faces;
  // Turned round, its left is at +x and its face 1.55 m toward the eye.
  expect(f[FACE.corner]!).toBeCloseTo(7.4, 4);
  expect(f[FACE.corner + 1]!).toBeCloseTo(9.55 - 2, 4);
  expect(f[FACE.corner + 2]!).toBeCloseTo(300 - 1.55 - FACE_LIFT, 4);
  expect([f[FACE.across]!, f[FACE.across + 2]!].map((v) => Math.round(v * 100) / 100 + 0)).toEqual([-14.8, 0]);
  expect(f[FACE.up + 1]!).toBeCloseTo(4.85, 4);
  expect([f[FACE.layer], f[FACE.before], f[FACE.wipe], f[FACE.bright], f[FACE.crop + 1], f[FACE.crop + 3]]).toEqual([3, -1, 1, 1.5, 0.5, 0.25]);
  expect([p.faceWords[FACE.flags], p.faceWords[FACE.mean], p.faceCount]).toEqual([FACE_LED | (5 << FACE_TOP) | (2 << FACE_TOP_BEFORE), 0xff102030, 1]);
  expect(FACE_FLOATS).toBe(24);
});

test("a picture fills its face cropped, or fits it whole with bars, keeping its own shape", () => {
  const out = new Float64Array(4), r = (): number[] => Array.from(out, (v) => Math.round(v * 1000) / 1000 + 0);
  const billboard = 14.8 / 4.85, wide = 16 / 9;
  // A 16:9 picture filling a billboard about 3:1 keeps its middle rows; fitted, the face runs past its sides.
  pictureCrop(wide, billboard, true, out);
  expect(r()).toEqual([1, 0.583, 0, 0.209]);
  pictureCrop(wide, billboard, false, out);
  expect(r()).toEqual([1.716, 1, -0.358, 0]);
  // A wide ad keeps its edges on a TV even with fill selected.
  pictureCrop(3, wide, true, out);
  expect(r()).toEqual([1, 1.688, 0, -0.344]);
  pictureCrop(3, wide, false, out);
  expect(r()).toEqual([1, 1.688, 0, -0.344]);
  // The Screens page's preview reads the same crop.
  for (const fill of [true, false]) {
    const m = fitPicture(wide, billboard, fill);
    expect([m.sx, m.sy, m.ox, m.oy]).toEqual(Array.from(pictureCrop(wide, billboard, fill, out)));
  }
});

test("the billboard's static carries an LED face on its road side, and its bare form none", () => {
  const reg = coreRegistry();
  const face = reg.screenFace[reg.index.get("core:zzstreet_billboard")!];
  expect(face).toEqual(BILLBOARD_FACE);
  expect(reg.screenFace[reg.index.get("core:zzstreet_billboard_bare")!]).toBeNull();
  // Every size's face has the first's proportions, so one picture fits them all, and each bare form has none.
  const wide = (f: readonly number[]): number => (f[1]! - f[0]!) / (f[3]! - f[2]!);
  for (const board of ["_low", "_mid", "_small", "_tall", "_grand"]) {
    const scaled = reg.screenFace[reg.index.get(`core:zzstreet_billboard${board}`)!]!;
    expect([board, scaled.type, scaled.led, Math.abs(wide(scaled.face) - wide(face!.face)) < 1e-9]).toEqual([board, "billboard", true, true]);
    expect(reg.screenFace[reg.index.get(`core:zzstreet_billboard${board}_bare`)!]).toBeNull();
  }
});

test("a small billboard is drawn as far as its size carries: a face under half as wide, under half as far", () => {
  const small: ScreenFace = { type: "billboard", face: [-3.07, 3.07, 3.45, 5.26, 0.115], led: true };
  const s = store(), finder = new FaceFinder([null, BILLBOARD, small]), cam = eye();
  const far = REACH.reach * 0.6;
  s.add(1, 1280, 0, 1000 + far, FACING, 0, 1);
  s.add(2, 1300, 0, 1000 + far, FACING, 0, 1);
  // At six tenths of the reach the large one is drawn and the small one is not.
  let list = finder.find({ structs: s }, cam, REACH);
  expect(Array.from(list.kind.subarray(0, list.count))).toEqual([1]);
  // Within its own share of the reach the small one is drawn too.
  s.add(2, 1300, 0, 1000 + REACH.reach * 0.3, FACING, 0, 1);
  list = finder.find({ structs: s }, cam, REACH);
  expect(Array.from(list.kind.subarray(0, list.count))).toEqual([2, 1]);
});

test("a face keeps its tuning as nearer sets move ahead and an off set drops out", () => {
  const s = store(), finder = new FaceFinder(FACES), cam = eye();
  const far = s.add(2, 1280, 0, 1030, FACING, 0, 1);
  const near = s.add(2, 1280, 0, 1020, FACING, 0, 1);
  const tuned = sourceWord(SOURCE_CHANNEL, 0xffffffff);
  s.setScreenSource(far, tuned);
  let list = finder.find({ structs: s }, cam, REACH);
  expect([...list.source.slice(0, list.count)]).toEqual([0, tuned]);
  s.setScreenSource(near, SOURCE_OFF);
  list = finder.find({ structs: s }, cam, REACH);
  expect([list.count, list.seen, list.source[0], list.ref[0]]).toEqual([1, 1, tuned, far]);
});
