import { expect, test } from "bun:test";
import { Camera } from "../../client/core/render/camera.ts";
import { DETAIL, DETAIL_FLOATS, DETAIL_MATRIX, FramePacket, MAX_DETAILS } from "../../client/core/render/packet.ts";
import { panelLines, READOUTS, TekReadouts } from "../../client/core/render/tek-readouts.ts";
import { flatWorld } from "../fixtures/world.ts";

function setup() {
  const w = flatWorld(), cam = new Camera(), panels = new TekReadouts(w.reg);
  cam.x = 32; cam.y = 1; cam.z = 28; cam.update();
  const kind = w.kind("core:tek_vault");
  const add = (z: number) => w.structs.add(kind, 32, 1, z, 0, 1, w.reg.maxHp[kind]!);
  const row = { kind, slots: 1750, used: 1248, kinds: 37, item: 0, total: 0 };
  return { w, cam, panels, add, row };
}

test("the vault counts slots and kinds while the drum counts units", () => {
  const { w, row } = setup();
  expect(panelLines(w.reg, row, true)).toEqual(["1,248 / 1,750", "37 TYPES", "502 FREE"]);
  expect(panelLines(w.reg, { ...row, used: 1750, kinds: 1 }, true)).toEqual(["1,750 / 1,750", "1 TYPE", "FULL"]);
  expect(panelLines(w.reg, { ...row, item: w.kind("core:ingot"), total: 170935 }, false)).toEqual(["METAL INGOT", "170,935"]);
  expect(panelLines(w.reg, { ...row, used: 0, kinds: 0 }, false)).toEqual(["EMPTY", "READY"]);
});

test("only nearby front faces with current access carry readings", () => {
  const { w, cam, panels, add, row } = setup(), ref = add(32);
  const visible = new Map([[ref, row]]);
  const build = () => panels.build(w.structs, visible, 1, cam, 10, 1080);
  build();
  expect(panels.count).toBeGreaterThan(0);
  cam.z = 34; cam.yaw = Math.PI; cam.update();
  build();
  expect(panels.count).toBe(0);
  cam.z = 18; cam.yaw = 0; cam.update();
  build();
  expect(panels.count).toBe(0);
  cam.z = 28; cam.update();
  build();
  expect(panels.count).toBeGreaterThan(0);
  panels.build(w.structs, undefined, 2, cam, 30, 1080);
  expect(panels.count).toBe(0);
});

test("the nearest panel survives the cap and its tilted screen updates in place", () => {
  const { w, cam, panels, add, row } = setup(), p = new FramePacket();
  const visible = new Map([[add(38), row]]);
  const build = (version: number, time: number) => panels.build(w.structs, visible, version, cam, time, 1080);
  build(1, 0);
  const count = panels.count;
  expect(count).toBeGreaterThan(0);
  for (let i = READOUTS; i > 0; i--) visible.set(add(30 + i*.6), row);
  build(2, 1);
  expect(panels.count).toBe(READOUTS * count);
  panels.write(p);
  expect(p.detailCount).toBe(panels.count);
  expect(p.details[2]!).toBeLessThan(8);
  const near = (READOUTS-1) * count * DETAIL_FLOATS;
  expect(p.details[near+2]!).toBeCloseTo(2.47, 1);
  expect(p.details[near+5]!).toBeGreaterThan(0);
  expect((p.detailWords[near+DETAIL.misc]! >> 8) & 255).toBe(DETAIL_MATRIX);
  for (const ref of visible.keys()) visible.set(ref, { ...row, used: 1699 });
  build(3, 100);
  const pulsing = panels.count;
  build(3, 1000);
  expect(pulsing - panels.count).toBe(READOUTS);
  p.detailCount = MAX_DETAILS - 1;
  panels.write(p);
  expect(p.detailCount).toBe(MAX_DETAILS - 1);
});

test("a deck lifts the readout with the storage glass", () => {
  const { w, cam, panels, add, row } = setup(), ref = add(32), p = new FramePacket();
  const visible = new Map([[ref, row]]);
  panels.build(w.structs, visible, 1, cam, 0, 1080, p);
  panels.write(p);
  const first = p.details.slice(0, 9);
  w.structs.chunks[ref >>> 16]!.deckId = new Map([[ref & 65535, 7]]);
  p.deckPose.set(7, Float32Array.of(1,0,0,0, 0,1,0,0, 0,0,1,0, 0,.18,0,1));
  p.detailCount = 0;
  panels.build(w.structs, visible, 1, cam, 20, 1080, p);
  panels.write(p);
  expect(p.details[1]).toBeCloseTo(first[1]! + .18, 5);
  expect(p.details.slice(3, 9)).toEqual(first.slice(3));
});
