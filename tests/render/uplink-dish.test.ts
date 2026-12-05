// The uplink's dish must fit its budget and its collision shape, and power must light only its lamps.

import { expect, test } from "bun:test";
import { UPLINK } from "../../content/items/uplink.ts";
import { FACE_PLAIN } from "../../client/core/render/piece-fit.ts";
import type { ShapeDef } from "../../shared/content/defs.ts";
import { tekColour } from "../../tools/pack/pieces/tek.ts";
import { UPLINK_MESH, UPLINK_MESH_LIT, uplinkMeshes } from "../../tools/pack/uplink.ts";
import { corePack } from "../fixtures/pack.ts";

const [dark, lit] = uplinkMeshes();
const shape = UPLINK.find((d): d is ShapeDef => d.type === "shape")!;

test("the dish fits its budget at every level of detail and is in the core pack", () => {
  for (const mesh of [dark!, lit!]) {
    const tris = mesh.lods.map((l) => l.indices.length / 3);
    expect(tris.length).toBe(4);
    [6000, 1600, 420, 96].forEach((budget, k) => expect(tris[k]!).toBeLessThanOrEqual(budget));
    expect(tris).toEqual([...tris].sort((a, b) => b - a));
    for (const l of mesh.lods) expect(l.bones!.every((b) => b === FACE_PLAIN)).toBe(true);
  }
  for (const id of [UPLINK_MESH, UPLINK_MESH_LIT]) expect(corePack().meshIndex.has(id)).toBe(true);
});

test("every corner of every level lies inside the collision shape's boxes", () => {
  dark!.lods.forEach((l, level) => {
    const outside: number[] = [];
    for (let v = 0; v < l.positions.length; v += 3) {
      const inside = shape.boxes.some((b) => [0, 1, 2].every((a) => Math.abs(l.positions[v + a]! - b.at[a]!) <= b.half[a]! + 1e-4));
      if (!inside) outside.push(v / 3);
    }
    expect([level, outside]).toEqual([level, []]);
  });
});

test("power lights only the status ring and the panel's edge", () => {
  dark!.lods.forEach((l, k) => {
    const m = lit!.lods[k]!;
    expect(Array.from(m.positions)).toEqual(Array.from(l.positions));
    expect(Array.from(m.indices)).toEqual(Array.from(l.indices));
    const swaps = new Set<string>();
    for (let v = 0; v < l.colors.length; v++) if (l.colors[v] !== m.colors[v]) swaps.add(`${l.colors[v]}>${m.colors[v]}`);
    expect([...swaps]).toEqual([`${tekColour("membrane")}>${tekColour("emitter")}`]);
  });
});
