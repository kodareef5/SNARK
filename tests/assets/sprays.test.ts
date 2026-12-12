import { expect, test } from "bun:test";
import { FrameBudget } from "../../client/core/render/budget.ts";
import { Casting } from "../../client/core/render/casting.ts";
import { Draws } from "../../client/core/render/draws.ts";
import { DRAW_CUTOUT, DRAW_RANGED, DRAW_TEXTURED, DRAW_TWO_SIDED, FramePacket, texturedFlags } from "../../client/core/render/packet.ts";
import { MATERIAL_CUTOUT, MATERIAL_SPRAY, MATERIAL_TWO_SIDED } from "../../shared/pack/pack.ts";
import { measureSurface } from "../../tools/art/check.ts";
import { comparePixels } from "../../tools/trees/compare.ts";
import { defaultPalette } from "../../shared/pack/palette.ts";
import { describe } from "../../tools/art/materials.ts";
import { artModule } from "../../tools/art/source.ts";
import type { MaterialSpec } from "../../tools/art/spec.ts";
import { boxMesh } from "../../tools/pack/write.ts";
import { rankSprays } from "../../tools/pack/sprays.ts";

test("the silhouette score distinguishes filled holes from missing leaves", () => {
  const a = Uint8Array.of(0, 1, 0, 1, 1, 0);
  const b = Uint8Array.of(0, 1, 1, 1, 0, 0);
  expect(comparePixels(a, b)).toEqual({ overlap: 0.5, lost: 1, added: 1 });
  expect(() => comparePixels(new Uint8Array(6), b)).toThrow("no tree");
});

const leaf = (spec: MaterialSpec) => describe({ id: "core:trees/oak_leaves", name: "oak_leaves", dir: ".", spec }, 256, defaultPalette());
const spray = leaf({ spray: true, twoSided: true, cutout: true }).material;

test("only broadleaf sprays share their surface and lighting", async () => {
  const spec = (await artModule("core/nodes/trees/asset.ts")).default;
  const marked = Object.entries<MaterialSpec>(spec.materials).filter(([, m]) => m.spray);
  expect(marked.map(([id]) => id).sort()).toEqual(["fig_leaves", "mangrove_leaves", "oak_leaves"]);
  for (const [, m] of marked) expect(m).toMatchObject({ twoSided: true, cutout: true });
  expect(spray.flags).toBe(MATERIAL_SPRAY | MATERIAL_CUTOUT | MATERIAL_TWO_SIDED);
  expect(leaf({ spray: true, cutout: true }).faults).not.toBeEmpty();
  expect(leaf({ spray: true, twoSided: true }).faults).not.toBeEmpty();
});

test("both sides draw and cast while a spray waits for its texture", () => {
  let ready = false;
  const p = new FramePacket();
  const materials = [{ flags: 0 }, spray];
  const assets = {
    table: { materials, sections: [[[0, 0, 12, 1, 12, 6]]] },
    residency: { slot: () => 0, heldSurface: () => ready, heldBase: () => ready },
    keep() {}, level: () => 0, texturedLevel: () => ready ? 0 : -1,
  } as never;
  const looks = { materialFlags: Uint8Array.from(materials, m => texturedFlags(m.flags)), bentFlags: new Uint32Array(1), trisOfMesh: [[6]] };
  const draw = new Draws(p, assets, new FrameBudget(), { ...looks, flatFlags: new Uint16Array(1), groundFlags: new Uint16Array(1), barkOf: Uint8Array.of(1, 0), treeOf: Uint8Array.of(1) });
  const cast = new Casting(p, assets, null as never, null as never, { ...looks, radiusOfMesh: Float32Array.of(1), foliageOf: Uint16Array.of(1) });
  for (ready of [false, true]) {
    p.beginFrame();
    draw.draw(0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
    cast.cast(0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
    expect([p.drawCount, p.casterCount, p.triangles, p.castTriangles]).toEqual([2, 2, 6, 6]);
    expect(p.drawFlags[0]! & DRAW_TWO_SIDED).toBe(0);
    expect(p.drawFlags[1]).toBe(DRAW_TWO_SIDED | (ready ? DRAW_TEXTURED | DRAW_CUTOUT : DRAW_RANGED));
    expect(p.casterFlags[1]).toBe(DRAW_TWO_SIDED | DRAW_TEXTURED | (ready ? DRAW_CUTOUT : 0));
  }
});

test("only a two-sided leaf spray can be open next to a closed crown", () => {
  const base = leaf({}).material;
  const head = boxMesh([1, 1, 1], 7);
  const front = card(3, 0, 0, head.positions.length / 3);
  const indices = Uint32Array.from([...head.indices, ...front.indices]);
  const lod = { ...head, positions: Float32Array.from([...head.positions, ...front.positions]), indices, sections: new Uint8Array(indices.length / 3).fill(1, -2) };
  expect(measureSurface(lod, [base, spray]).holes).toBe(0);
  expect(measureSurface(lod, [base, { ...spray, flags: spray.flags & ~MATERIAL_TWO_SIDED }]).holes).toBe(1);
  lod.sections[0] = 1;
  expect(measureSurface(lod, [base, spray]).holes).toBe(1);
});

/** A card a metre square at (x, y, z) facing +z. */
function card(x: number, y: number, z: number, first: number): { positions: number[]; indices: number[] } {
  const positions = [x - 0.5, y - 0.5, z, x + 0.5, y - 0.5, z, x + 0.5, y + 0.5, z, x - 0.5, y + 0.5, z];
  const [a, b, c, d] = [first, first + 1, first + 2, first + 3];
  return { positions, indices: [a, b, c, a, c, d] };
}

test("the crown draws exposed sprays before those inside opaque heads", () => {
  // An opaque head 2 m on a side, a card deep inside it, one out in the open beside it, one behind a wall of it.
  const head = boxMesh([1, 1, 1], 7);
  const positions = [...head.positions];
  const indices = [...head.indices];
  let at = positions.length / 3;
  const firsts: number[] = [];
  for (const [x, y, z] of [[0, 0, 0], [3, 0, 0], [0, 0, -1.6]] as const) {
    const c = card(x, y, z, at);
    firsts.push(indices.length);
    positions.push(...c.positions);
    indices.push(...c.indices);
    at += 4;
  }
  const idx = Uint32Array.from(indices);
  const opaque = head.indices.length;
  rankSprays(Float32Array.from(positions), idx, [0, 0, opaque, 1, opaque, indices.length - opaque], (m) => m === 1);
  // The card in the open comes first, whole; the one inside the head last.
  const order = [0, 1, 2].map((k) => Array.from(idx.subarray(opaque + k * 6, opaque + k * 6 + 6)));
  expect(order[0]).toEqual(indices.slice(firsts[1]!, firsts[1]! + 6));
  expect(order[2]).toEqual(indices.slice(firsts[0]!, firsts[0]! + 6));
  // The opaque run is as it was, and every triangle is still there once.
  expect(Array.from(idx.subarray(0, opaque))).toEqual(Array.from(head.indices));
  expect([...idx].sort((a, b) => a - b)).toEqual([...indices].sort((a, b) => a - b));
});

test("a mangrove spray keeps one copy of its outline and crown normals", () => {
  const run = Bun.spawnSync(["python3", "-B", "-c", `
import broadleaf as bl
from kit import Mesh, UP
from layout import leaf_cell
from mangroves import ATLAS
m = Mesh(True)
bl.card(m, ATLAS, 0, (0, 0, 0), UP, (0, 0, 1), 1, lambda p: UP)
rim, triangles = bl.outline(ATLAS, 0, False, None)
assert len(m.points) == len(rim)
assert m.triangles() == len(triangles)
u0, v0, u1, v1 = leaf_cell(0)
for ids, mat, uvs, normals in m.faces:
    assert mat == "mangrove_leaves" and normals == [UP] * 3
    for k, uv in zip(ids, uvs):
        x, y = rim[k]
        assert m.points[k] == (x - 0.5, 0.5 - y, 0.0)
        assert uv == (u0 + x * (u1 - u0), v0 + y * (v1 - v0))
`], { cwd: "assets/source/core/nodes/trees", stderr: "pipe" });
  expect(run.exitCode, run.stderr.toString()).toBe(0);
});

test("a lighter head keeps its reach and a closed seam between the UV discs", () => {
  const run = Bun.spawnSync(["python3", "-B", "-c", `
import broadleaf as bl
import heads
from math import dist
from collections import Counter
from kit import Mesh, UP, rng_for
c = heads.Head((0, 0, 0), UP, (1, 0, 0), 1, 0.7, 0.5, 0, 0, None, UP, None, rng_for("test"))
def head(level):
    m = Mesh(True)
    rect = (0, 0, 1, 1)
    heads.mesh(m, c, level, "oak_crown", rect, rect, lambda p, n: n)
    return m
crown = head(bl.HEAD_LEVELS[0]["rings"])
assert crown.triangles() > head(bl.HEAD_LEVELS[1]["rings"]).triangles()
for k in range(c.scallops[0]):
    peak = c.point(heads.SEAM, c.peak(k, c.scallops[0]))
    assert min(dist(peak, p) for p in crown.points) < 1e-9
edges = Counter((crown.points[f[i-1]], crown.points[f[i]]) for f, *_ in crown.faces for i in range(3))
assert all(count == edges[b, a] == 1 for (a, b), count in edges.items())
`], { cwd: "assets/source/core/nodes/trees", stderr: "pipe" });
  expect(run.exitCode, run.stderr.toString()).toBe(0);
});
