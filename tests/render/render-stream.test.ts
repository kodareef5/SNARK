// A scene whose levels arrive over a slow link: no frame draws what the card lacks, and the last is the whole pack's
// picture. Apart from render.test.ts, whose frames it would wait behind, so the two run side by side.

import { expect } from "bun:test";
import { DRAW_RANGED, type FramePacket } from "../../client/core/render/packet.ts";
import { provingView } from "../../tools/snap.ts";
import { test } from "../fixtures/needs-art.ts";

// A tree can arrive as one flat mesh and later split its two-sided leaves into a separate run.
function batches(p: FramePacket): string[] {
  const rows: string[] = [];
  for (let i = 0; i < p.drawCount; i++) {
    if ((p.drawFlags[i]! & DRAW_RANGED) !== 0 && p.drawFirstIndex[i] !== 0) continue;
    rows.push([p.drawMesh[i], p.drawBuffer[i], p.drawFirst[i], p.drawInstances[i], p.drawPass[i]].join("/"));
  }
  return rows.sort();
}

test("a scene whose levels stream never draws what the card lacks, and ends with the picture the whole pack gives", () => {
  const [whole, stream] = [provingView(320, 180), provingView(320, 180, { latencyMs: 150, bytesPerSecond: 300e3 })];
  for (const view of [whole, stream]) {
    // Two metres from the survivor, so its head's finest level is wanted (it was 3 m, past where the head's own error asks).
    view.cam.yaw = 0;
    view.cam.x = view.remote.x[0]!;
    view.cam.y = view.remote.y[0]! + 1.5;
    view.cam.z = view.remote.z[0]! - 2;
  }
  whole.render();
  const first = stream.render();
  // The first frame has the boot pack alone: every body part at its coarsest, and nothing left out. MakeHuman's head
  // at its first flat level is past what the boot file holds of a finer level (split.ts HELD_LEVEL_BYTES), so its last.
  const head = stream.pack.meshIndex.get("core:human_m/head")!;
  const level = (p: typeof first): number => p.drawLod[[...Array(p.drawCount).keys()].find((i) => p.drawMesh[i] === head)!]!;
  expect([level(first), first.skipped]).toEqual([3, 0]);
  expect(batches(first)).toEqual(batches(whole.scene.packet));
  expect(stream.raster.color).not.toEqual(whole.raster.color);
  const initial = first.assetUploads.length, residency = stream.scene.assets.residency;
  let uploads = initial;
  // The rasterizer throws at a draw of anything not uploaded, so each of these frames is a check.
  for (let ms = 100; ms <= 6000; ms += 100) {
    stream.port!.advance(ms);
    stream.scene.now = ms;
    const packet = stream.render();
    uploads += packet.assetUploads.length;
    if (!packet.assetUploads.length && !residency.flying && !residency.waiting && stream.scene.characters.faces.idle) break;
  }
  expect([level(stream.scene.packet), residency.flying, residency.waiting]).toEqual([0, 0, 0]);
  expect(uploads).toBeGreaterThan(initial + 4);
  expect(stream.scene.packet.drawCount).toBe(whole.scene.packet.drawCount);
  expect(stream.raster.color).toEqual(whole.raster.color);
});
