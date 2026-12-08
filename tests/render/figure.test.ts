// A stat sheet's figure (client/core/render/figure-late.ts): the survivor or the open tame posed on a stage of its own,
// its draws after the world's, lit the same at any hour, dressed as its subject is, and a phone's still drawn until a
// picture of it has landed. The survivor's armour and clothes on it are in garments-drawn.test.ts, which has the art.

import { expect, test } from "bun:test";
import { FIGURE } from "../../client/core/figure-load.ts";
import "../../client/core/render/figure-late.ts";
import { DRAW_SKINNED, FRAME, LAMP_AT, ROOF_AT, TRANSIENT_BUFFER, type FramePacket } from "../../client/core/render/packet.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { FIGURE_SURVIVOR, FIGURE_TAME, type FigureAsk } from "../../client/core/ui/nodes.ts";
import { defaultLook } from "../../shared/anim/look.ts";
import type { Registry } from "../../shared/content/registry.ts";
import { hashBytes } from "../../shared/hash.ts";
import { GEAR_SLOTS, Inventory } from "../../shared/sim/items.ts";
import { Rasterizer } from "../../tools/snap/raster.ts";
import { TUBE_SADDLE, sceneWorld } from "../fixtures/sceneworld.ts";
import { TUBE } from "../fixtures/textured.ts";

const W = 120, H = 160;

const ask = (subject: number, more: Partial<FigureAsk> = {}): FigureAsk => ({ subject, key: 1, dial: 2, w: W, h: H, turn: 0, still: false, turner: null, ...more });

/** The session the survivor's figure is dressed from, a default look and `inv`, with the box of tame `tame` open. */
function sessionOf(reg: Registry, inv: Inventory, tame: number): ClientSession {
  return { ownKind: reg.index.get("core:survivor")!, ownLook: defaultLook(), ownHairFrom: -1, hairRate: 0, tickClock: 0, inventory: inv, registry: reg, subject: { id: tame } } as unknown as ClientSession;
}

/** The small scene world with a tube tame ahead, in its saddle unless `bare`, and a rasterizer the figure's size. */
function staged(bare = false) {
  const w = sceneWorld();
  const n = w.place(TUBE, 34, 26, { colors: [8, 7, 14, 6], yaw: Math.PI / 2, ...(bare ? {} : { saddle: TUBE_SADDLE }) });
  FIGURE.session = sessionOf(w.reg, new Inventory(20 + GEAR_SLOTS, 20), w.remote.id[n]!);
  FIGURE.scale = 1;
  const raster = new Rasterizer(W, H, w.pack, w.hf, w.manifest);
  /** `n` frames with the sheet asking `ask`; the last. */
  const frames = (a: FigureAsk | null, count = 1): FramePacket => {
    let p!: FramePacket;
    for (let k = 0; k < count; k++) {
      w.scene.figure = a;
      p = w.frame(100, false);
      raster.take(p);
    }
    return p;
  };
  /** The figure of `p` rasterized: its pixels. */
  const picture = (p: FramePacket): Uint8ClampedArray => {
    raster.drawFigure(p);
    return Uint8ClampedArray.from(raster.color);
  };
  return { w, frames, picture };
}

/** The world's draws, bones, instances and frame block, hashed. */
function digest(p: FramePacket): number[] {
  let h = 0;
  const add = (a: ArrayBufferView & { BYTES_PER_ELEMENT: number }, n: number): void => void (h = hashBytes(new Uint8Array(a.buffer, a.byteOffset, n * a.BYTES_PER_ELEMENT), h));
  for (const a of [p.drawMesh, p.drawLod, p.drawFlags, p.drawFirst, p.drawInstances, p.drawPass]) add(a, p.drawCount);
  add(p.frame, p.frame.length);
  return [h >>> 0, p.drawCount, p.triangles, p.boneCount, p.transientCount];
}

/** The meshes a figure's draws are of, by id. */
const meshesOf = (p: FramePacket, ids: readonly { id: string }[]): string[] => {
  const f = p.figure!, out = new Set<string>();
  for (let d = f.from; d < f.to; d++) out.add(ids[p.drawMesh[d]!]!.id);
  return [...out].sort();
};

test("a figure's draws come after the world's, which are the same as with none", () => {
  const without = staged().frames(null, 8);
  const p = staged().frames(ask(FIGURE_SURVIVOR), 8), f = p.figure!;
  expect([p.drawCount, p.triangles]).toEqual([without.drawCount, without.triangles]);
  expect(f.from).toBe(p.drawCount);
  expect(f.to).toBeGreaterThan(f.from);
  expect(f.triangles).toBeGreaterThan(0);
  for (let d = f.from; d < f.to; d++) {
    expect(p.drawBuffer[d]).toBe(TRANSIENT_BUFFER);
    expect(p.drawFlags[d]! & DRAW_SKINNED).toBe(DRAW_SKINNED);
  }
});

test("with no sheet asking, the frame is the one drawn before the figure's code came", () => {
  const code = FIGURE.code;
  FIGURE.code = null;
  const before = digest(staged().frames(null, 6));
  FIGURE.code = code;
  const p = staged().frames(null, 6);
  expect(p.figure).toBeNull();
  expect(digest(p)).toEqual(before);
});

test("the figure is lit the same at noon and at midnight, with no roof, lamp or haze", () => {
  const s = staged();
  s.w.scene.hour = 12;
  let p = s.frames(ask(FIGURE_SURVIVOR), 8);
  const block = Float32Array.from(p.figure!.frame), noon = s.picture(p), world = p.frame[FRAME.exposure];
  s.w.scene.hour = 0;
  p = s.frames(ask(FIGURE_SURVIVOR), 2);
  expect(p.frame[FRAME.exposure]).not.toBe(world);
  // The lanes of its light; the made materials' lanes move with the clock, not the hour.
  expect(p.figure!.frame.subarray(0, FRAME.levels + 1)).toEqual(block.subarray(0, FRAME.levels + 1));
  expect(s.picture(p)).toEqual(noon);
  for (const lane of [ROOF_AT + 3, LAMP_AT + 3, FRAME.haze]) expect(block[lane]).toBe(0);
  expect(block[FRAME.exposure]).toBe(1);
});

test("the open tame's figure wears its saddle", () => {
  for (const bare of [false, true]) {
    const s = staged(bare);
    const meshes = meshesOf(s.frames(ask(FIGURE_TAME), 8), s.w.manifest.meshes);
    expect(meshes).toEqual(bare ? [TUBE] : [TUBE, `${TUBE_SADDLE}/worn`]);
  }
});

test("a rasterized figure stands in the middle of a clear picture, and a half turn shows another side", () => {
  const s = staged();
  const front = s.picture(s.frames(ask(FIGURE_SURVIVOR), 8));
  let covered = 0, sumX = 0;
  for (let at = 0; at < W * H; at++) {
    if (front[at * 4 + 3] === 0) continue;
    covered++;
    sumX += at % W;
  }
  expect(covered / (W * H)).toBeGreaterThan(0.05);
  expect(covered / (W * H)).toBeLessThan(0.6);
  expect(Math.abs(sumX / covered / W - 0.5)).toBeLessThan(0.1);
  for (const corner of [0, W - 1, (H - 1) * W, H * W - 1]) expect(front[corner * 4 + 3]).toBe(0);
  const back = s.picture(s.frames(ask(FIGURE_SURVIVOR, { turn: 0.5 }), 2));
  let changed = 0;
  for (let at = 0; at < W * H; at++) if (Math.abs(back[at * 4]! - front[at * 4]!) + Math.abs(back[at * 4 + 3]! - front[at * 4 + 3]!) > 24) changed++;
  expect(changed / covered).toBeGreaterThan(0.05);
});

test("a still is drawn until a picture of it has landed, and again once it changes", () => {
  const s = staged();
  const still = ask(FIGURE_SURVIVOR, { still: true });
  /** The shell's part: the picture drawn lands, as figure-target.ts copies it in. */
  const land = (p: FramePacket): void => {
    const f = p.figure!;
    if (f.to === f.from) return;
    f.image.stamp = f.stamp;
    f.image.version++;
  };
  let p = s.frames(still);
  expect(p.figure!.to).toBeGreaterThan(p.figure!.from);
  for (let k = 0; k < 4; k++) {
    land(p);
    p = s.frames(still);
  }
  expect(p.figure!.to).toBe(p.figure!.from);
  expect(s.frames(still, 3).figure!.to).toBe(p.figure!.from);
  // A finger turning it draws it live again; a desktop's is drawn every frame.
  p = s.frames(ask(FIGURE_SURVIVOR, { still: true, turn: 0.25 }));
  expect(p.figure!.to).toBeGreaterThan(p.figure!.from);
  for (let k = 0; k < 4; k++) expect(s.frames(ask(FIGURE_SURVIVOR)).figure!.to).toBeGreaterThan(p.figure!.from);
});
