import { expect, test } from "bun:test";
import { makeBase, makeBaseWork, type BaseJob, type BaseSource } from "../../client/core/render/base-bake.ts";
import { BASES_CODE } from "../../client/core/render/base-load.ts";
import { baseBuffers } from "../../client/core/render/base-work.ts";
import { BaseDraws } from "../../client/core/render/base-draw.ts";
import { HeldTops } from "../../client/core/render/blocks.ts";
import { BaseUploads } from "../../client/core/render/base-upload.ts";
import { ThreadedCityMaker, type CityThread } from "../../client/core/render/citymake.ts";
import { FramePacket, InstanceWriter } from "../../client/core/render/packet.ts";
import { FIT_WALL, FIT_CLASS_SHIFT, FrameTable, PIECE_FRAMED, pieceWord, writePiece } from "../../client/core/render/piece-fit.ts";
import { BASE_FACE_GLSL, BASE_REGION, PIECE_END, PIECE_GLSL, PIECE_PLACE, baseWord, pieceMade, pieceShown, pieceWear } from "../../client/core/render/pieces.ts";
import { INSTANCE_BYTES, VERTEX_BYTES } from "../../shared/pack/pack.ts";
import { REGION_BASE } from "../../shared/pack/palette.ts";
import { HALF_SIDE_M } from "../../shared/world/lattice/forms.ts";
import { decodeSurface, encodeSurface } from "../../tools/pack/surface.ts";

import { tierOf, type Tier } from "../../client/core/assets/tiers.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { isBaseSlot } from "../../client/core/render/base-mesh.ts";
import "../../client/core/render/city-late.ts";
import { Scene } from "../../client/core/render/scene.ts";
import { QUIET_MS, REMAKE_MS } from "../../client/core/render/nearcity.ts";
import { PROGRAMS, UNIT } from "../../client/core/render/programs.ts";
import { BaseStates } from "../../client/core/render/base-states.ts";
import { STRUCT_UNITS } from "../../shared/coords.ts";
import { CLS_EDGE, CLS_SQUARE } from "../../shared/world/lattice/module.ts";
import { ALL_FORMS } from "../../content/building/forms.ts";
import { STONE } from "../../tools/pack/pieces/stone.ts";
import { trimShapes, tierShapes } from "../../tools/pack/pieces/tier.ts";
import { boxBase, layBase } from "../../tools/bench/base.ts";
import { farMesh } from "../../tools/pack/build.ts";
import { piecesPack } from "../../tools/pieces/joints.ts";
import { PICK_STRUCTURE, Rasterizer } from "../../tools/snap/raster.ts";
import { baseAt, putAt } from "../fixtures/trims.ts";
import { flatWorld, type TestWorld } from "../fixtures/world.ts";

function bakeJob(): BaseJob {
  const verts = new Uint8Array(8 + 3 * VERTEX_BYTES), view = new DataView(verts.buffer);
  const positions = [[-32767, 0, 0], [32767, 0, 0], [0, 32767, 32767]];
  for (let i = 0; i < positions.length; i++) {
    view.setUint16(i * 2, i, true);
    for (let k = 0; k < 3; k++) view.setInt16(8 + i * 8 + 2 * k, positions[i]![k]!, true);
    verts[8 + i * 8 + 6] = REGION_BASE;
  }
  const flat: BaseSource = {
    mesh: 23, level: 0, center: [0, 0, 0], half: [HALF_SIDE_M, 1, 0.1], uv: [0, 0, 1, 1],
    data: verts, indexCount: 3, indexBytes: 2, surface: new Uint8Array(0), sections: [],
  };
  const surface = encodeSurface(Float32Array.of(0, 1, 1, 1, 0, 0), Float32Array.of(1, 0, 0, 1, 0, 0, 1, 0, 0), Float32Array.of(0, 0, 1, -1, 0, 0, 1, -1, 0, 0, 1, -1));
  const frames = new FrameTable(), yaw = 8192, slot = frames.add(yaw), word = pieceWord(slot, yaw, 0);
  const data = new Uint8Array(3 * INSTANCE_BYTES), writer = new InstanceWriter(data);
  for (let i = 0; i < 3; i++) {
    writer.set(i, 4, 2 + i, 3, 0, 17 + i);
    writePiece(data, i, word, i + 1, PIECE_FRAMED, (FIT_WALL << FIT_CLASS_SHIFT) | 2);
  }
  return {
    id: 12, cells: 2, frameYaw: yaw, sources: [flat, { ...flat, mesh: 42, sections: [19, 0, 3], surface }],
    source: Uint16Array.of(0, 1, 0), slots: Uint16Array.of(65534, 97, 97), blocks: Uint16Array.of(3, 0, 1), data, axes: frames.axes,
  };
}

test("a frame keeps its fitted pieces, colours and textured faces in cell order", () => {
  const job = bakeJob(), made = makeBase(job);
  expect(made.groups.map(g => [g.material, g.inside, Array.from(g.first)])).toEqual([
    [-1, false, [0, 0, 3]], [19, false, [3, 6, 6]], [-1, true, [6, 6, 9]],
  ]);
  expect(made.shellEnd).toBe(6);
  expect(new Uint16Array(made.data.buffer, 0, 9)).toEqual(Uint16Array.of(6, 7, 8, 3, 4, 5, 0, 1, 2));
  const offset = 20, view = new DataView(made.data.buffer), keys = new Uint32Array(made.piece.buffer);
  for (let i = 0; i < 3; i++) {
    const v = i * 3;
    expect(keys[v]! & 65535).toBe(job.slots[i]!);
    expect(keys[v]! & BASE_REGION).toBe(BASE_REGION);
    expect(pieceMade(new Uint8Array(4), new Float32Array(9), 0, keys[v]!)).toBe(i + 1);
    expect(made.data[offset + v * 8 + 6]).toBe(17 + i);
  }
  const normal = decodeSurface(made.surface.subarray(3 * 12, 6 * 12)), source = decodeSurface(job.sources[1]!.surface);
  expect(normal.uvs).toEqual(source.uvs);
  expect(normal.tangents[3]).toBe(-1);
  expect(normal.normals[0]).toBeCloseTo(1, 2);
  const x = (v: number): number => made.bounds.center[0]! + made.bounds.half[0]! * view.getInt16(offset + v * 8, true) / 32767;
  const localX = (4 - 3) / Math.sqrt(2);
  expect(x(0)).toBeCloseTo(localX - HALF_SIDE_M, 2);
  expect(x(1)).toBeCloseTo(localX + HALF_SIDE_M - 0.1, 2);
});

test("a base starts drawing after both buffers arrive and can cancel part way", () => {
  const made = makeBase(bakeJob()), uploads = new BaseUploads<number>(), p = new FramePacket();
  const ready: number[] = [], spent: number[] = [];
  const budget = { left: 64, spend: (bytes: number) => void spent.push(bytes) };
  uploads.add(1, 100, made, 1);
  uploads.step(p, budget, n => ready.push(n));
  expect(spent).toEqual([64]);
  expect(p.assetUploads[0]!.data.length + made.piece.length).toBe(64);
  expect(ready).toEqual([]);
  uploads.cancel(1);
  uploads.add(1, 102, made, 2);
  p.beginFrame();
  uploads.step(p, budget, n => ready.push(n));
  expect(p.assetDrops).toEqual([101, 100]);
  expect(p.assetUploads.every(u => u.slot === 102)).toBe(true);
  budget.left = made.data.length + made.piece.length - 64;
  p.beginFrame();
  uploads.step(p, budget, n => ready.push(n));
  expect(ready).toEqual([]);
  budget.left = made.surface.length;
  p.beginFrame();
  uploads.step(p, budget, n => ready.push(n));
  expect(p.assetUploads[0]!.of).toBe(102);
  expect(ready).toEqual([2]);
  expect(uploads.bytes).toBe(0);
});

test("a city worker makes the page's mesh bytes and keeps the pack levels", () => {
  const added: number[] = [], levels: BaseSource[] = [];
  const thread: CityThread = {
    onmessage: null,
    postMessage(m, transfer = []) {
      const work = structuredClone(m, { transfer });
      if ("base" in work) {
        added.push(work.base.added.length);
        thread.onmessage!({ data: makeBaseWork(work.base, levels) });
      }
    },
  };
  const maker = new ThreadedCityMaker(() => thread, 1);
  const first = { ...bakeJob(), shadow: Int32Array.of(0, -1, 1) }, expected = makeBase(first);
  expect(expected.indexCount).toBe(15);
  expect(expected.piece.byteLength / 4).toBe(12);
  expect(expected.shadow?.map(g => Array.from(g.first))).toEqual([[9, 9, 12], [12, 12, 15]]);
  maker.base(first);
  expect(maker.based()).toEqual(expected);
  const second = { ...bakeJob(), sources: first.sources, shadow: Int32Array.of(0, -1, 1) };
  maker.base(second);
  expect(maker.based()).toEqual(expected);
  expect(added).toEqual([2, 0]);
  expect(first.sources[0]!.data.length).toBeGreaterThan(0);
});

const baseForms = { wall: ALL_FORMS.wall, foundation: ALL_FORMS.foundation, ceiling: ALL_FORMS.ceiling };
const basePack = piecesPack([farMesh(), ...tierShapes(STONE, baseForms), ...trimShapes(STONE)]);
const width = 120, height = 80;

function baseView(w: TestWorld, merge: boolean, tier: Tier = tierOf("lowpoly")) {
  const scene = new Scene(w, w.reg, basePack);
  scene.baseMesh = merge;
  scene.lazyLayout = false;
  scene.layOutMs = Infinity;
  scene.assets.tier = tier;
  scene.viewHeight = height;
  const cam = new Camera(), raster = new Rasterizer(width, height, basePack, w.hf);
  Object.assign(cam, { aspect: width / height, fovY: 0.19, x: 149, y: 12, z: 215, yaw: Math.PI, pitch: -0.064 });
  const frame = (picture = false, elapsed = 17): FramePacket => {
    scene.now += elapsed;
    const packet = scene.build(cam, null);
    if (picture) {
      packet.tileCount = 0;
      raster.render(packet);
    } else raster.take(packet);
    return packet;
  };
  const settle = (): FramePacket => {
    frame();
    frame(false, REMAKE_MS + QUIET_MS + 1);
    frame();
    return frame();
  };
  return { scene, cam, raster, frame, settle };
}

function hasMesh(packet: FramePacket): boolean {
  return packet.drawSlot.subarray(0, packet.drawCount).some(isBaseSlot);
}

function baseYard() {
  const w = flatWorld(8);
  const f = baseAt(w.structs, 146, 6, 145, 3095);
  const put = (id: string, cls: number, u: number, v: number, dir = 0): number =>
    putAt(w.structs, w.reg, f, `core:${id}_stone`, cls, [u, 0, 0, v], dir, 0);
  put("foundation", CLS_SQUARE, 0, 0);
  const wall = put("wall", CLS_EDGE, 0, 0);
  put("wall", CLS_EDGE, 0, 0, 3);
  const door = put("door", CLS_EDGE, 4, 0);
  return { w, f, wall, door };
}

/** Each visible colour must lie within a pixel of the same colour in the other view. */
function missingPixels(a: Rasterizer, b: Rasterizer): number {
  let missing = 0;
  for (let i = 0; i < a.pickKind.length; i++) {
    if (a.pickKind[i] !== PICK_STRUCTURE) continue;
    const x = i % width, y = Math.floor(i / width);
    let found = false;
    for (let row = Math.max(0, y - 1); row <= Math.min(height - 1, y + 1) && !found; row++) {
      for (let col = Math.max(0, x - 1); col <= Math.min(width - 1, x + 1); col++) {
        const j = row * width + col;
        if (b.pickKind[j] !== PICK_STRUCTURE) continue;
        found = [0, 1, 2].every((c) => Math.abs(a.color[i * 4 + c]! - b.color[j * 4 + c]!) <= 1);
        if (found) break;
      }
    }
    if (!found) missing++;
  }
  return missing;
}

test("a turned base and its trims keep their colours and outline within a pixel", () => {
  const { w } = baseYard();
  const made = baseView(w, true), original = baseView(w, false);
  made.settle();
  original.settle();
  expect(hasMesh(made.frame(true))).toBe(true);
  expect(hasMesh(original.frame(true))).toBe(false);
  expect(original.raster.pickKind.filter(k => k === PICK_STRUCTURE).length).toBeGreaterThan(300);
  expect([missingPixels(made.raster, original.raster), missingPixels(original.raster, made.raster)]).toEqual([0, 0]);
});

test("a base draws by its instances until its code comes, then by its mesh", () => {
  const { w } = baseYard();
  const code = BASES_CODE.late;
  BASES_CODE.late = null;
  try {
    const early = baseView(w, true), original = baseView(w, false);
    early.settle();
    original.settle();
    expect(hasMesh(early.frame(true))).toBe(false);
    original.frame(true);
    expect([missingPixels(early.raster, original.raster), missingPixels(original.raster, early.raster)]).toEqual([0, 0]);
    BASES_CODE.late = code;
    early.settle();
    expect(hasMesh(early.frame(true))).toBe(true);
  } finally {
    BASES_CODE.late = code;
  }
});

test("chunks laid before the bases' code are laid again one a frame, with plates", () => {
  const w = flatWorld(8);
  for (const x of [146, 210, 274]) {
    const f = baseAt(w.structs, x, 6, 145, 0);
    putAt(w.structs, w.reg, f, "core:foundation_stone", CLS_SQUARE, [0, 0, 0, 0], 0, 0);
    putAt(w.structs, w.reg, f, "core:wall_stone", CLS_EDGE, [0, 0, 0, 0], 0, 0);
  }
  const code = BASES_CODE.late;
  BASES_CODE.late = null;
  try {
    const view = baseView(w, true);
    view.scene.layOutMs = 0;
    const batches = () => [...view.scene.batches.values()];
    const roomless = (): number => batches().filter((b) => !b.sized && b.rooms === null).length;
    for (let f = 0; f < 4; f++) view.frame();
    expect([batches().length, roomless(), batches().filter((b) => b.plates.length > 0).length]).toEqual([3, 3, 0]);
    expect(batches().some(b => b.trimAt)).toBe(false);
    BASES_CODE.late = code;
    expect([0, 1, 2].map(() => (view.frame(), roomless()))).toEqual([2, 1, 0]);
    expect(batches().filter((b) => b.plates.length > 0).length).toBe(3);
    expect(batches().every(b => b.trimAt)).toBe(true);
  } finally {
    BASES_CODE.late = code;
  }
});

test("a merged wall darkens when hit and vanishes in the frame it goes", () => {
  const { w, wall } = baseYard();
  const made = baseView(w, true), original = baseView(w, false);
  made.settle();
  original.settle();
  original.frame(true);
  const covered = Array.from(original.raster.pickId, (id, i) => id === wall && original.raster.pickKind[i] === PICK_STRUCTURE ? i : -1).filter(i => i >= 0);
  expect(covered.length).toBeGreaterThan(20);
  const brightness = () => covered.reduce((sum, i) => sum + made.raster.color[i * 4]!, 0);
  expect(hasMesh(made.frame(true))).toBe(true);
  const full = brightness();
  w.structs.damage(wall, w.reg.maxHp[w.kind("core:wall_stone")]! * 0.8);
  const hit = made.frame(true);
  expect(hasMesh(hit)).toBe(true);
  expect(hit.assetUploads.some(u => isBaseSlot(u.slot))).toBe(false);
  expect(brightness()).toBeLessThan(full * 0.95);
  w.structs.remove(wall);
  const gone = made.frame(true);
  original.frame(true);
  expect(hasMesh(gone)).toBe(true);
  expect(gone.assetUploads.some(u => isBaseSlot(u.slot))).toBe(false);
  expect([missingPixels(made.raster, original.raster), missingPixels(original.raster, made.raster)]).toEqual([0, 0]);
  const slot = gone.drawSlot.subarray(0, gone.drawCount).find(isBaseSlot)!;
  expect(made.frame(false, QUIET_MS - 1).assetUploads.some(u => isBaseSlot(u.slot))).toBe(false);
  made.frame(false, REMAKE_MS);
  const settled = made.frame();
  expect(hasMesh(settled)).toBe(true);
  expect(settled.drawSlot.subarray(0, settled.drawCount).includes(slot)).toBe(false);
});

test("a refused surface gives the frame back to its instances until the retry", () => {
  const { w } = baseYard();
  const made = baseView(w, true), original = baseView(w, false);
  const full = made.settle(), slot = full.drawSlot.subarray(0, full.drawCount).find(isBaseSlot)!;
  expect(slot).toBeGreaterThan(0);
  made.scene.refused(slot + 1);
  const fallback = made.frame(true);
  expect(hasMesh(fallback)).toBe(false);
  expect(fallback.assetDrops).toContain(slot);
  original.settle();
  original.frame(true);
  expect(missingPixels(original.raster, made.raster)).toBe(0);
  made.frame(false, QUIET_MS + 1);
  expect(hasMesh(made.frame())).toBe(true);
});

test("a door swaps its instance while its walls keep their mesh", () => {
  const { w, door } = baseYard();
  const made = baseView(w, true);
  made.settle();
  const shut = w.kind("core:door_stone"), open = w.reg.opens[shut]!;
  const wallSlot = made.scene.packet.drawSlot.subarray(0, made.scene.packet.drawCount).find(isBaseSlot)!;
  const drawDoor = (kind: number, elapsed = 17): void => {
    const packet = made.frame(false, elapsed);
    expect(packet.drawSlot.subarray(0, packet.drawCount)).toContain(wallSlot);
    expect(packet.assetUploads.some(u => isBaseSlot(u.slot))).toBe(false);
    const draws = Array.from({ length: packet.drawCount }, (_, d) => d);
    expect(draws.some(d => packet.drawBuffer[d] === Math.floor(door / 65536) && basePack.header.meshes[packet.drawMesh[d]!]!.id === w.reg.defs[kind]!.id)).toBe(true);
  };
  drawDoor(shut);
  w.structs.swap(door, open);
  drawDoor(open);
  drawDoor(open, REMAKE_MS + QUIET_MS + 1);
  drawDoor(open);
});

test("moving a base carries its mesh without sending new vertices", () => {
  const { w, f } = baseYard();
  const neighbour = baseAt(w.structs, 152, 6, 146, 0);
  putAt(w.structs, w.reg, neighbour, "core:wall_stone", CLS_EDGE, [0, 0, 0, 0], 0, 0);
  const made = baseView(w, true);
  made.settle();
  const p = made.frame(true);
  const origins = new Map<number, number>();
  for (let d = 0; d < p.drawCount; d++) if (isBaseSlot(p.drawSlot[d]!)) origins.set(p.drawSlot[d]!, p.drawOffset[3 * d]!);
  expect(origins.size).toBe(2);
  const first = made.raster.pickKind.slice();
  expect(w.structs.slideFrame(f.gid, f.ox + 3 * STRUCT_UNITS, f.oy, f.oz, f.yaw)).toBe(true);
  const next = made.frame(true);
  const shifts = [];
  for (const [slot, x] of origins) {
    const moved = next.drawSlot.subarray(0, next.drawCount).indexOf(slot);
    expect(moved).toBeGreaterThanOrEqual(0);
    shifts.push(next.drawOffset[3 * moved]! - x);
  }
  expect(next.assetUploads.some(u => isBaseSlot(u.slot))).toBe(false);
  expect(shifts.sort((a, b) => a - b)).toEqual([0, 3]);
  expect(made.raster.pickKind.filter((k, i) => k !== first[i]).length).toBeGreaterThan(30);
});

test("a large base takes fewer draws and casters when its cells settle", () => {
  const w = flatWorld(8);
  layBase(w.structs, boxBase(w.reg, "stone", 128.5, 0, 128.5, 14, 3, 2000), 1, k => w.reg.maxHp[k]!);
  const counts = (merge: boolean) => {
    const view = baseView(w, merge, tierOf("ultra"));
    Object.assign(view.cam, { x: 150, y: 9, z: 235, fovY: Math.PI / 3, pitch: 0 });
    view.settle();
    const p = view.frame();
    expect(hasMesh(p)).toBe(merge);
    expect([p.dropped, p.casterDropped]).toEqual([0, 0]);
    let casts = 0;
    for (const bits of p.casterCascades.subarray(0, p.casterCount)) {
      for (let m = bits; m !== 0; m &= m - 1) casts++;
    }
    return { draws: p.drawCount, casts };
  };
  const before = counts(false), after = counts(true);
  expect(after.draws).toBeLessThanOrEqual(before.draws / 2);
  expect(after.casts).toBeGreaterThan(0);
  expect(after.casts).toBeLessThanOrEqual(before.casts / 2);
});

test("base slots with the same low bits keep separate states and return their rows", () => {
  const packet = new FramePacket(), states = new BaseStates(packet);
  const chunk = 1, buffer = 123;
  expect(states.take(chunk, 65535)).toBe(true);
  states.bind(chunk, buffer);
  const low = 4094, high = 65534, row = packet.pieceRowOf.get(buffer)! * 9;
  states.set(chunk, low, true, 1, 0);
  states.set(chunk, high, true, 3, 0);
  states.flush();
  const shown = (s: number): boolean => pieceShown(packet.pieces, packet.pieceRows, row, baseWord(s));
  const wear = (s: number): number => pieceWear(packet.pieces, packet.pieceRows, row, baseWord(s));
  expect([shown(low), shown(high), wear(low), wear(high)]).toEqual([true, true, 1, 3]);
  expect(packet.pieceUploads).toBe(2);
  packet.beginFrame();
  states.set(chunk, high, false, 3, 0);
  states.flush();
  expect([shown(low), shown(high), packet.pieceUploads]).toEqual([true, false, 1]);
  states.release(chunk);
  expect(packet.pieceRowOf.has(buffer)).toBe(false);
  expect(states.take(chunk + 1, 65535)).toBe(true);
  states.bind(chunk + 1, buffer);
  expect(pieceShown(packet.pieces, packet.pieceRows, packet.pieceRowOf.get(buffer)! * 9, baseWord(low))).toBe(false);
});

test("a cell near the camera keeps its pieces as instances", () => {
  const { w } = baseYard();
  const view = baseView(w, true);
  Object.assign(view.cam, { x: 149, y: 9, z: 153, pitch: -0.1, fovY: 1 });
  view.settle();
  const p = view.frame(true);
  expect(hasMesh(p)).toBe(false);
  expect(p.drawCount).toBeGreaterThan(1);
  expect(view.raster.pickKind.filter(k => k === PICK_STRUCTURE).length).toBeGreaterThan(10);
});

test("a server hide disables a merged box for colour and shadow until its reveal", () => {
  const w = flatWorld(8), kind = w.kind("core:storage_box");
  const ref = w.structs.add(kind, 149, 7, 145, 0, 1, w.reg.maxHp[kind]!);
  w.structs.add(kind, 152, 7, 145, 0, 1, w.reg.maxHp[kind]!);
  const chunk = Math.floor(ref / 65536), slot = ref & 65535;
  const t = w.structs.chunks[chunk]!, view = baseView(w, true);
  const p = view.settle();
  const d = p.drawSlot.subarray(0, p.drawCount).findIndex(isBaseSlot);
  expect(d).toBeGreaterThanOrEqual(0);
  const buffer = p.drawBuffer[d]!;
  const shown = () => pieceShown(p.pieces, p.pieceRows, p.pieceRowOf.get(buffer)! * 9, baseWord(slot));
  expect(shown()).toBe(true);
  t.conceal(slot);
  view.frame(true);
  expect(hasMesh(p)).toBe(true);
  expect([shown(), t.kind[slot]]).toEqual([false, kind]);
  w.structs.put(chunk, slot, kind, 149, 7, 145, 0, 1, w.reg.maxHp[kind]!, t.version);
  view.settle();
  expect(shown()).toBe(true);
});

test("a storage box gives back its mesh and state row after the camera leaves", () => {
  const w = flatWorld(8), kind = w.kind("core:storage_box");
  w.structs.add(kind, 149, 7, 145, 0, 1, w.reg.maxHp[kind]!);
  const view = baseView(w, true);
  const ready = view.settle();
  const draw = ready.drawSlot.subarray(0, ready.drawCount).findIndex(isBaseSlot);
  expect(draw).toBeGreaterThanOrEqual(0);
  const buffer = ready.drawBuffer[draw]!, slot = ready.drawSlot[draw]!;
  view.cam.x += 1000;
  view.frame(false, REMAKE_MS + QUIET_MS);
  expect(ready.pieceRowOf.has(buffer)).toBe(false);
  expect(view.frame().assetDrops).toContain(slot);
  view.cam.x -= 1000;
  expect(hasMesh(view.frame())).toBe(false);
  expect(hasMesh(view.frame())).toBe(true);
});

test("a new graphics context receives the mesh and the state that draws it", () => {
  const { w } = baseYard();
  const view = baseView(w, true);
  view.settle();
  const before = view.frame(true);
  expect(hasMesh(before)).toBe(true);
  const picture = view.raster.color.slice();
  view.scene.resetUploads();
  const next = view.frame();
  const raster = new Rasterizer(width, height, basePack, w.hf);
  next.tileCount = 0;
  expect(next.pieceUploads).toBeGreaterThan(0);
  expect(hasMesh(next)).toBe(true);
  raster.render(next);
  expect(raster.color).toEqual(picture);
});


test("base colours and shadows both read the owner's slot before drawing", () => {
  const tier = tierOf("high");
  const flat = PROGRAMS.flat!(tier, "bc"), surface = PROGRAMS.surfaceWhole!(tier, "bc");
  for (const program of [flat, surface, PROGRAMS.depth!(tier, "bc")]) {
    expect(program.samplers.uPieces).toBe(UNIT.pieces);
    expect(program.vertex).toContain(PIECE_GLSL);
    expect(program.vertex).toContain(PIECE_PLACE);
    expect(program.vertex.indexOf(PIECE_END)).toBeGreaterThan(program.vertex.lastIndexOf("uViewProj * vec4(p, 1.0)"));
  }
  expect(flat.vertex).toContain(BASE_FACE_GLSL);
  expect(flat.vertex).toContain("vOwn = basePoint()");
  expect(surface.vertex).toContain("base ? piece.gba : iRegA.xyz");
  expect(surface.vertex).toContain("if (base) vWheel.w = -float((piece.r >>");
});

test("a closed base leaves its inside out of the merged draws", () => {
  const w = flatWorld(8);
  layBase(w.structs, boxBase(w.reg, "stone", 142, 0, 138, 4, 2, 97), 1, k => w.reg.maxHp[k]!);
  const closed = baseView(w, true), whole = baseView(w, true);
  whole.scene.finder!.find = () => false;
  for (const view of [closed, whole]) {
    view.settle();
    expect(hasMesh(view.frame(true))).toBe(true);
  }
  expect(closed.scene.packet.triangles).toBeLessThan(whole.scene.packet.triangles);
  expect([missingPixels(closed.raster, whole.raster), missingPixels(whole.raster, closed.raster)]).toEqual([0, 0]);
});

test("a hidden cell splits a base draw when the next frame still has room", () => {
  const w = flatWorld(2), scene = new Scene(w, w.reg, basePack), cam = new Camera();
  cam.update();
  const job = bakeJob(), places = new InstanceWriter(job.data);
  for (let i = 0; i < 3; i++) places.set(i, (i - 1) * 18, 0, 0, 0, 10);
  const made = makeBase({ ...job, cells: 3, frameYaw: 0, blocks: Uint16Array.of(0, 1, 2), source: Uint16Array.of(0, 0, 0) });
  const { packet, put, hiding } = scene, draws = new BaseDraws(packet, put, scene.casting, scene.assets);
  const ranges = (room: number) => {
    packet.beginFrame();
    put.begin();
    put.hold(put.limit - room);
    hiding.begin(cam);
    draws.begin();
    draws.draw(made, 100, 1, 0, 0, 0, 50, 0, cam, true, 100, Uint8Array.of(1, 1, 1));
    draws.draw(made, 200, 2, 0, 6, 0, 55, 0, cam, true, 100, Uint8Array.of(0, 0, 1));
    expect([packet.drawCount, put.kept]).toEqual([0, 2]);
    // The wall covers the middle cell of the first frame.
    hiding.box(0, 0, 20, 3, 5, 0.2, 1, 0);
    hiding.end();
    put.kept = 0;
    draws.finish(hiding);
    expect(packet.dropped).toBe(0);
    return Array.from({ length: packet.drawCount }, (_, i) => [packet.drawSlot[i], packet.drawFirstIndex[i], packet.drawIndexCount[i]]);
  };
  expect(ranges(3)).toEqual([[100, 0, 3], [100, 6, 3], [200, 6, 3]]);
  expect(ranges(2)).toEqual([[100, 0, 9], [200, 6, 3]]);
});

test("waiting for a city worker keeps instances until the same mesh arrives", () => {
  const { w, wall } = baseYard();
  const replies: (() => void)[] = [], levels: BaseSource[] = [];
  const thread: CityThread = {
    onmessage: null,
    postMessage(message, transfer = []) {
      const request = structuredClone(message, { transfer });
      if ("base" in request) replies.push(() => {
        const made = makeBaseWork(request.base, levels);
        thread.onmessage!({ data: structuredClone(made, { transfer: baseBuffers(made) }) });
      });
    },
  };
  const tops = { tops: new HeldTops(w.dims), maker: new ThreadedCityMaker(() => thread, 1) };
  const workerWorld = { ...w, tops };
  const here = baseView(w, true), there = baseView(workerWorld, true);
  const sent = (p: FramePacket) => p.assetUploads.filter(u => isBaseSlot(u.slot)).map(u => ({
    surface: u.of !== undefined, data: u.data, piece: u.piece, bounds: u.bounds, indexCount: u.indexCount, indexBytes: u.indexBytes,
  }));
  here.frame();
  here.frame(false, REMAKE_MS);
  const expected = sent(here.frame());
  expect(expected.length).toBe(2);
  expect(expected[0]!.piece!.length).toBeGreaterThan(0);
  expect(expected[1]!.data.length).toBeGreaterThan(0);

  there.settle();
  const waiting = there.frame(true);
  expect(replies.length).toBe(1);
  expect(hasMesh(waiting)).toBe(false);
  expect(there.raster.pickId).toContain(wall);
  replies.shift()!();
  const ready = there.frame(true);
  expect(hasMesh(ready)).toBe(true);
  expect(sent(ready)).toEqual(expected);
});
