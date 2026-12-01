import { expect, test } from "bun:test";
import { census, trianglesOf } from "../../client/core/debug/census.ts";
import { DRAW_RANGED, FramePacket, TRANSIENT_BUFFER } from "../../client/core/render/packet.ts";

test("a flat draw of a whole level counts its level's triangles, not the index count another frame left", () => {
  const p = new FramePacket();
  const tris = [[5524, 592, 170, 42]];
  // Row 0: a flat body draw at level 3, whose index column still holds a textured draw's count from an earlier frame.
  p.drawMesh[0] = 0;
  p.drawLod[0] = 3;
  p.drawFlags[0] = 0;
  p.drawIndexCount[0] = 14106;
  p.drawInstances[0] = 24;
  p.drawBuffer[0] = TRANSIENT_BUFFER;
  // Row 1: a ranged draw, which writes its own count.
  p.drawMesh[1] = 0;
  p.drawLod[1] = 0;
  p.drawFlags[1] = DRAW_RANGED;
  p.drawIndexCount[1] = 300;
  p.drawInstances[1] = 1;
  p.drawBuffer[1] = TRANSIENT_BUFFER;
  p.drawCount = 2;
  expect([trianglesOf(p, 0, tris), trianglesOf(p, 1, tris)]).toEqual([42, 100]);
  expect(census(p, 0, tris, String).largest.map((d) => d.triangles)).toEqual([42 * 24, 100]);
});
