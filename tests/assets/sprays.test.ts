import { expect, test } from "bun:test";
import { FrameBudget } from "../../client/core/render/budget.ts";
import { Casting } from "../../client/core/render/casting.ts";
import { Draws } from "../../client/core/render/draws.ts";
import { DRAW_CUTOUT, DRAW_RANGED, DRAW_TEXTURED, DRAW_TWO_SIDED, FramePacket, texturedFlags } from "../../client/core/render/packet.ts";
import { MATERIAL_CUTOUT, MATERIAL_LEAF_SHADER, MATERIAL_TWO_SIDED, parsePack, type PackMaterial } from "../../shared/pack/pack.ts";
import { measureSurface } from "../../tools/art/check.ts";
import { comparePixels } from "../../tools/trees/compare.ts";
import { shadedLeaves, sprayMaterial } from "../../tools/trees/variants.ts";
import { boxMesh, buildPack } from "../../tools/pack/write.ts";
import { rankSprays } from "../../tools/pack/sprays.ts";

test("the silhouette score distinguishes filled holes from missing leaves", () => {
  const a = Uint8Array.of(0, 1, 0, 1, 1, 0);
  const b = Uint8Array.of(0, 1, 1, 1, 0, 0);
  expect(comparePixels(a, b)).toEqual({ overlap: 0.5, lost: 1, added: 1 });
  expect(() => comparePixels(new Uint8Array(6), b)).toThrow("no tree");
});

test("both sides draw and cast while a spray waits for its texture", () => {
  let ready = false;
  const p = new FramePacket();
  const materials = [{ flags: 0 }, sprayMaterial({ id: "oak_leaves", flags: MATERIAL_CUTOUT } as PackMaterial)];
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

test("the shader trial reuses the exact geometry and textures", () => {
  const m: PackMaterial = { id: "core:trees/oak_leaves", base: 0, normal: -1, mro: -1, mask: -1, mask2: -1, tint: [1, 1, 1], grey: 1, cutoff: 0.5, span: 1, emissive: 0, flags: MATERIAL_CUTOUT };
  const face = card(0, 0, 0, 0);
  const lod = { positions: Float32Array.from(face.positions.slice(0, 12)), indices: Uint32Array.from(face.indices.slice(0, 6)), colors: new Uint8Array(4), uvs: Float32Array.of(0, 0, 1, 0, 1, 1, 0, 1), normals: Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1) };
  const original = buildPack([{ id: "core:oak", lods: [lod], flat: 1, materials: [sprayMaterial(m)], textures: [{ id: "leaf", top: 256, role: "base" }] }], new Uint8Array(1024));
  const c = parsePack(original), d = parsePack(shadedLeaves(original));
  expect(d.blob).toEqual(c.blob);
  expect(d.header.textures).toEqual(c.header.textures);
  expect(d.header.materials![0]!.flags).toBe(c.header.materials![0]!.flags | MATERIAL_LEAF_SHADER);
});

test("only a two-sided leaf spray can be open next to a closed crown", () => {
  const base = { id: "core:trees/oak_leaves", flags: MATERIAL_CUTOUT } as PackMaterial;
  const leaf = sprayMaterial(base);
  expect(leaf.id).not.toBe(base.id);
  expect(base.flags).toBe(MATERIAL_CUTOUT);
  const both = DRAW_CUTOUT | DRAW_TWO_SIDED;
  expect(texturedFlags(leaf.flags) & both).toBe(both);
  const head = boxMesh([1, 1, 1], 7);
  const front = card(3, 0, 0, head.positions.length / 3);
  const indices = Uint32Array.from([...head.indices, ...front.indices.slice(0, 6)]);
  const lod = { ...head, positions: Float32Array.from([...head.positions, ...front.positions]), indices, sections: new Uint8Array(indices.length / 3).fill(1, -2) };
  expect(measureSurface(lod, [base, leaf]).holes).toBe(0);
  expect(measureSurface(lod, [base, { ...leaf, flags: leaf.flags & ~MATERIAL_TWO_SIDED }]).holes).toBe(1);
  lod.sections[0] = 1;
  expect(measureSurface(lod, [base, leaf]).holes).toBe(1);
});

/** A card a metre square at (x, y, z) facing +z, both sides, as four corners and four triangles from `first`. */
function card(x: number, y: number, z: number, first: number): { positions: number[]; indices: number[] } {
  const positions = [x - 0.5, y - 0.5, z, x + 0.5, y - 0.5, z, x + 0.5, y + 0.5, z, x - 0.5, y + 0.5, z];
  // Each side has corners of its own, as the leaf cards do.
  const back = positions.slice();
  const [a, b, c, d] = [first, first + 1, first + 2, first + 3];
  const [e, f, g, h] = [first + 4, first + 5, first + 6, first + 7];
  return { positions: [...positions, ...back], indices: [a, b, c, a, c, d, e, g, f, e, h, g] };
}

test("a crown's cut-out triangles are put best seen first: outside its opaque heads before inside them", () => {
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
    at += 8;
  }
  const idx = Uint32Array.from(indices);
  const opaque = head.indices.length;
  rankSprays(Float32Array.from(positions), idx, [0, 0, opaque, 1, opaque, indices.length - opaque], (m) => m === 1);
  // The card in the open comes first, whole; the one inside the head last.
  const order = [0, 1, 2].map((k) => Array.from(idx.subarray(opaque + k * 12, opaque + k * 12 + 12)));
  expect(order[0]).toEqual(indices.slice(firsts[1]!, firsts[1]! + 12));
  expect(order[2]).toEqual(indices.slice(firsts[0]!, firsts[0]! + 12));
  // The opaque run is as it was, and every triangle is still there once.
  expect(Array.from(idx.subarray(0, opaque))).toEqual(Array.from(head.indices));
  expect([...idx].sort((a, b) => a - b)).toEqual([...indices].sort((a, b) => a - b));
});

test("an open spray keeps the rim, UVs and crown normals of its closed front", () => {
  const run = Bun.spawnSync(["python3", "-B", "-c", `
import broadleaf as bl
from kit import Mesh, UP
def leaf(trial):
    bl.TRIAL = trial
    m = Mesh(True)
    bl.card(m, "oak_leaves", 0, (0, 0, 0), UP, (0, 0, 1), 1, lambda p: UP)
    return m
def corners(m):
    return {(m.points[i], uv, n) for ids, _, uvs, normals in m.faces for i, uv, n in zip(ids, uvs, normals)}
closed, one = leaf(""), leaf("B")
assert one.triangles() * 2 + 2 == closed.triangles()
assert corners(one) <= corners(closed)
assert set(one.points) == {p for p in closed.points if p[2] == 0}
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
full, trial = head(0), head(bl.HEAD_LEVELS[0]["rings"])
assert trial.triangles() < full.triangles() / 2
for k in range(c.scallops[0]):
    peak = c.point(heads.SEAM, c.peak(k, c.scallops[0]))
    assert all(min(dist(peak, p) for p in m.points) < 1e-9 for m in [full, trial])
edges = Counter((trial.points[f[i-1]], trial.points[f[i]]) for f, *_ in trial.faces for i in range(3))
assert all(count == edges[b, a] == 1 for (a, b), count in edges.items())
`], { cwd: "assets/source/core/nodes/trees", env: { ...process.env, SNARK_TREE_TRIAL: "C" }, stderr: "pipe" });
  expect(run.exitCode, run.stderr.toString()).toBe(0);
});
