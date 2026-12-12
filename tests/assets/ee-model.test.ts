import { expect, test } from "bun:test";
import { eeFinish, eeSources } from "../../tools/pack/ee-finish.ts";
import { eeMesh } from "../../tools/pack/ee-model.ts";

const maps = eeSources();

function at(slot: number, tile: number, x: number, y: number) {
  const map = maps[slot]!, side = map.top, edge = side / 4;
  const offset = ((Math.floor(tile / 4) * edge + y) * side + tile % 4 * edge + x) * 4;
  return Array.from(map.mips().at(-1)!.subarray(offset, offset + 3));
}

test("Sir. EE keeps the eye and power conduits legible at a distance", () => {
  const base = maps[eeFinish.base]!;
  expect(base.role).toBe("base");
  const mip = base.mips()[6]!;
  const sample = (x: number, y: number) => Array.from(mip.subarray((64 * y + x) * 4, (64 * y + x) * 4 + 3));
  const [gold, , blue] = sample(28, 56);
  expect(gold!).toBeGreaterThan(blue! + 120);
  expect(sample(24, 56)[0]).toBeLessThan(60);
  const strip = sample(40, 40);
  expect(strip[2]!).toBeGreaterThan(2 * strip[0]!);
  expect(strip[1]!).toBeGreaterThan(sample(40, 35)[1]! + 130);
});

test("The metal reflects, the glass is smooth and the vents have relief", () => {
  const { normal, mro } = eeFinish;
  const steel = at(mro, 3, 64, 64), rubber = at(mro, 4, 64, 64);
  expect(steel[2]!).toBeGreaterThan(rubber[2]! + 135);
  expect(at(mro, 12, 64, 64)[1]!).toBeLessThan(steel[1]!);
  const top = at(mro, 9, 64, 73), slot = at(mro, 9, 64, 66);
  expect(top[0]!).toBeGreaterThan(slot[0]! + 80);
  expect(at(normal, 9, 64, 77)[1]!).toBeGreaterThan(at(normal, 9, 64, 68)[1]! + 60);
});

test("The atlas reuses one mip chain per map and keeps solid panels opaque", () => {
  const plate = maps[eeFinish.base]!;
  expect(plate.mips()).toBe(plate.mips());
  expect(plate.mips().at(-1)).toHaveLength(plate.top * plate.top * 4);
  expect(plate.mips()[0]![3]).toBe(255);
  expect(maps[eeFinish.mro]!.role).toBe("mro");
  expect(maps[eeFinish.normal]!.role).toBe("normal");
});

const mesh = eeMesh();

test("Sir. EE keeps his silhouette and moving parts as the fine detail drops", () => {
  let cost = Infinity;
  for (const level of mesh.lods) {
    const { positions, indices, bones } = level;
    expect(indices.length).toBeLessThan(cost);
    cost = indices.length;
    expect(new Set(bones)).toEqual(new Set([0, 1, 2, 3, 4]));
    const furthest = (joint: number, axis: number) => Math.max(...positions.filter((_, i) => i % 3 === axis && bones![Math.floor(i / 3)] === joint));
    expect(furthest(1, 0)).toBeLessThan(0);
    expect(furthest(2, 0)).toBeGreaterThan(.24);
    expect(furthest(4, 2)).toBeGreaterThan(furthest(3, 2));
    expect(furthest(3, 2)).toBeGreaterThan(furthest(0, 2));
  }
  expect(cost).toBeLessThan(mesh.lods[0]!.indices.length / 10);
});

test("Both mirrored shells face out and keep each triangle on one atlas tile", () => {
  expect(mesh.textures?.map(t => t.id)).toEqual(maps.map(t => t.id));
  const [shell, lamp] = mesh.materials!;
  expect(shell!.emissive).toBe(0);
  expect(lamp!.emissive).toBeGreaterThan(0);
  expect(lamp!.base).toBe(shell!.base);
  for (const lod of mesh.lods.slice(0, mesh.flat)) {
    const { positions: p, indices, normals, uvs, sections } = lod;
    const tile = (v: number) => Math.floor(uvs![2 * v]! * 4) + 4 * Math.floor(uvs![2 * v + 1]! * 4);
    expect(new Set(sections)).toEqual(new Set([0, 1]));
    let back = 0, bleed = 0;
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i]!, b = indices[i + 1]!, c = indices[i + 2]!;
      if (tile(a) !== tile(b) || tile(b) !== tile(c)) bleed++;
      const edge = (v: number, axis: number) => p[3 * v + axis]! - p[3 * a + axis]!;
      let outward = 0;
      for (let j = 0; j < 3; j++) {
        const s = (j + 1) % 3, t = (j + 2) % 3;
        outward += normals![3 * a + j]! * (edge(b, s) * edge(c, t) - edge(b, t) * edge(c, s));
      }
      if (!(outward > 0)) back++;
    }
    expect({ back, bleed }).toEqual({ back: 0, bleed: 0 });
  }
});
