import { expect, test } from "bun:test";
import { DRAW_CUTOUT, DRAW_RANGED, DRAW_TEXTURED, DRAW_TWO_SIDED, FramePacket, casterKind, groupCasters, markJoins } from "../../client/core/render/packet.ts";
import { FELL_FLOATS } from "../../client/core/render/fell-cut.ts";

/** A caster row whose every column says which it was: its first index is `id` 30s, and the rest is made from its `run`, the level it draws a run of. */
function put(p: FramePacket, id: number, flags: number, cascades: number, run = id): void {
  const c = p.casterCount++;
  p.casterMesh[c] = run;
  p.casterLod[c] = id % 7;
  p.casterSlot[c] = 1000 + run;
  p.casterBuffer[c] = 2000 + run;
  p.casterFirst[c] = 3000 + run;
  p.casterInstances[c] = 1 + (run % 5);
  p.casterOffset.set([run, run * 2, run * 3], c * 3);
  p.casterFlags[c] = flags;
  p.casterMaterial[c] = (flags & DRAW_CUTOUT) !== 0 ? 40 + run : 0;
  p.casterFirstIndex[c] = id * 30;
  p.casterIndexCount[c] = 30;
  p.casterCascades[c] = cascades;
  p.casterFell.fill(0, c * FELL_FLOATS, (c + 1) * FELL_FLOATS);
  p.casterFell[c * FELL_FLOATS + 3] = run;
}

const row = (p: FramePacket, c: number) => [p.casterFirstIndex[c]! / 30, p.casterMesh[c], p.casterLod[c], p.casterSlot[c], p.casterBuffer[c], p.casterFirst[c], p.casterInstances[c], ...p.casterOffset.slice(c * 3, c * 3 + 3), p.casterFlags[c], p.casterMaterial[c], p.casterFirstIndex[c], p.casterIndexCount[c], p.casterCascades[c], ...p.casterFell.slice(c * FELL_FLOATS, (c + 1) * FELL_FLOATS)];
const rows = (p: FramePacket) => Array.from({ length: p.casterCount }, (_, c) => row(p, c));

test("each cascade's casters come grouped by program and culling, every row whole and in its order within its group, so the shadow pass changes each at most four times", () => {
  const p = new FramePacket();
  const kinds = [0, DRAW_CUTOUT, DRAW_TWO_SIDED, 0, DRAW_CUTOUT | DRAW_TWO_SIDED, DRAW_CUTOUT, 0, DRAW_TWO_SIDED, DRAW_CUTOUT, 0];
  kinds.forEach((f, i) => put(p, i, f | DRAW_TEXTURED | DRAW_RANGED, 1 + (i % 3)));
  const before = rows(p);
  groupCasters(p);
  const after = rows(p);
  expect(p.casterCount).toBe(kinds.length);
  // The same rows, each whole, by its mesh.
  expect([...after].sort((a, b) => a[0]! - b[0]!)).toEqual(before);
  const order = after.map((r) => r[0]!);
  const groups = order.map((id) => casterKind(kinds[id]!));
  expect(groups).toEqual([...groups].sort((a, b) => a - b));
  for (let k = 0; k < 4; k++) {
    const mine = order.filter((id) => casterKind(kinds[id]!) === k);
    expect(mine).toEqual([...mine].sort((a, b) => a - b));
  }
  // In each cascade, the program and the culling change at most three times.
  for (let bit = 1; bit <= 2; bit <<= 1) {
    const seen = order.filter((id) => ((1 + (id % 3)) & bit) !== 0).map((id) => casterKind(kinds[id]!));
    expect(seen.filter((k, i) => i > 0 && k !== seen[i - 1]).length).toBeLessThanOrEqual(3);
  }
});

test("a joined run stays one run when the list is grouped, and a list grouped already is left as it is", () => {
  const p = new FramePacket();
  // Rows 1 to 3 are one level's runs of indices, cut out, with a whole caster and a two-sided one between them and after.
  put(p, 0, DRAW_TEXTURED | DRAW_RANGED, 1);
  put(p, 1, DRAW_CUTOUT | DRAW_TEXTURED | DRAW_RANGED, 1, 50);
  put(p, 2, DRAW_CUTOUT | DRAW_TEXTURED | DRAW_RANGED, 2, 50);
  put(p, 3, DRAW_CUTOUT | DRAW_TEXTURED | DRAW_RANGED, 1, 50);
  put(p, 4, DRAW_TWO_SIDED | DRAW_TEXTURED | DRAW_RANGED, 1);
  put(p, 5, DRAW_TEXTURED | DRAW_RANGED, 3);
  markJoins(p);
  const joinedBefore = [...p.casterJoined.slice(0, p.casterCount)].reduce((a, b) => a + b, 0);
  groupCasters(p);
  markJoins(p);
  expect(rows(p).map((r) => r[0])).toEqual([0, 5, 4, 1, 2, 3]);
  expect([...p.casterJoined.slice(0, p.casterCount)]).toEqual([0, 0, 0, 0, 1, 1]);
  expect(joinedBefore).toBe(2);
  const grouped = rows(p);
  groupCasters(p);
  expect(rows(p)).toEqual(grouped);
});
