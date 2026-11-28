// The teleporter's pad as the pack draws it (tools/pack/teleporter.ts): four levels within a landmark's budget, the
// boarding ring unbroken at the gather radius on every level, a different finish either side of it, the powered twin lit
// where the unpowered one is cyan metal, and the pad drawn as a piece in the Tek kit's material.

import { expect, test } from "bun:test";
import { PAD } from "../../content/items/teleporter.ts";
import { TEK_INLAY_COLOUR, TEK_RAIL_COLOUR } from "../../content/building/tek-wall.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { DRAW_PIECE } from "../../client/core/render/packet.ts";
import { FACE_PLAIN } from "../../client/core/render/piece-fit.ts";
import { Scene } from "../../client/core/render/scene.ts";
import { REGION_BASE } from "../../shared/pack/palette.ts";
import { Heightfield, TERRAIN_CELL } from "../../shared/world/heightfield.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { tekColour } from "../../tools/pack/pieces/tek.ts";
import { PAD_MESH, PAD_MESH_ON, teleporterMeshes } from "../../tools/pack/teleporter.ts";
import type { SourceLod } from "../../tools/pack/write.ts";
import { corePack } from "../fixtures/pack.ts";
import { coreRegistry } from "../fixtures/world.ts";

const [off, on] = teleporterMeshes();
const LENS = tekColour("lens");
const SOCKET = tekColour("socket");

/** The colour of the highest face looking up over (x, z) of a level, as an eye above sees it. */
function seen(l: SourceLod, x: number, z: number): number {
  const p = l.positions, ix = l.indices;
  let best = -Infinity, colour = -1;
  for (let t = 0; t < ix.length; t += 3) {
    const [a, b, c] = [ix[t]! * 3, ix[t + 1]! * 3, ix[t + 2]! * 3];
    const ux = p[b]! - p[a]!, uz = p[b + 2]! - p[a + 2]!, vx = p[c]! - p[a]!, vz = p[c + 2]! - p[a + 2]!;
    const area = ux * vz - uz * vx;
    // Up-facing triangles go round clockwise in x, z seen from above.
    if (area >= -1e-9) continue;
    const s = ((x - p[a]!) * vz - (z - p[a + 2]!) * vx) / area, r = (ux * (z - p[a + 2]!) - uz * (x - p[a]!)) / area;
    if (s < -1e-6 || r < -1e-6 || s + r > 1 + 1e-6) continue;
    const y = p[a + 1]! + s * (p[b + 1]! - p[a + 1]!) + r * (p[c + 1]! - p[a + 1]!);
    if (y > best) [best, colour] = [y, l.colors[ix[t]!]!];
  }
  return colour;
}

test("four levels of about 6,100, 2,150, 810 and 250 triangles, within a landmark's budget", () => {
  for (const mesh of [off!, on!]) {
    const tris = mesh.lods.map((l) => l.indices.length / 3);
    expect(tris.length).toBe(4);
    [6100, 2150, 810, 250].forEach((want, k) => expect(Math.abs(tris[k]! - want)).toBeLessThan(want * 0.1));
    for (const l of mesh.lods) expect(l.bones!.every((b) => b === FACE_PLAIN)).toBe(true);
  }
  for (const id of [PAD_MESH, PAD_MESH_ON]) expect(corePack().meshIndex.has(id)).toBe(true);
});

test("on every level the ring's line runs unbroken round the gather radius, lit on the powered pad", () => {
  for (const [mesh, line] of [[off!, LENS], [on!, TEK_RAIL_COLOUR]] as const) {
    mesh.lods.forEach((l, level) => {
      const broken: number[] = [];
      for (let k = 0; k < 360; k++) {
        const a = ((k + 0.5) * Math.PI) / 180;
        if (seen(l, Math.sin(a) * PAD.radius, Math.cos(a) * PAD.radius) !== line) broken.push(k);
      }
      expect([mesh.id, level, broken]).toEqual([mesh.id, level, []]);
    });
  }
});

test("inside the ring is the ceramic deck or its glass, outside it the dark bevel, on every level", () => {
  for (const l of on!.lods) {
    for (let k = 0; k < 24; k++) {
      const a = ((k + 0.3) * Math.PI) / 12;
      expect([REGION_BASE, TEK_INLAY_COLOUR]).toContain(seen(l, Math.sin(a) * 6, Math.cos(a) * 6));
      expect(seen(l, Math.sin(a) * 12.55, Math.cos(a) * 12.55)).toBe(SOCKET);
    }
  }
});

test("the powered pad is the unpowered one with its line, lamps, lens and foot lit", () => {
  const lit = new Set<string>();
  off!.lods.forEach((l, k) => {
    const m = on!.lods[k]!;
    expect(Array.from(m.positions)).toEqual(Array.from(l.positions));
    expect(Array.from(m.indices)).toEqual(Array.from(l.indices));
    for (let v = 0; v < l.colors.length; v++) if (l.colors[v] !== m.colors[v]) lit.add(`${l.colors[v]}>${m.colors[v]}`);
  });
  expect([...lit].sort()).toEqual([`${LENS}>${TEK_RAIL_COLOUR}`, `${TEK_INLAY_COLOUR}>${TEK_RAIL_COLOUR}`].sort());
});

test("a pad set in the world is drawn as a piece, so it wears the Tek kit's glass and lamps", () => {
  const reg = coreRegistry();
  const dims = { chunksX: 8, chunksZ: 8 };
  const hf = new Heightfield(dims, TERRAIN_CELL, -32, 1 / 64);
  hf.heights.fill(32 * 64);
  const structs = new StructureStore(dims, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts);
  structs.add(reg.index.get("core:teleporter_large_on")!, 256, PAD.half, 256, 0, 7, 15000);
  const scene = new Scene({ dims, hf, structs }, reg, corePack());
  const cam = new Camera();
  [cam.x, cam.y, cam.z, cam.yaw, cam.pitch] = [256, 8, 226, 0, -0.3];
  cam.update();
  const mesh = corePack().meshIndex.get(PAD_MESH_ON)!;
  let drawn = 0;
  for (let f = 0; f < 4; f++) {
    const p = scene.build(cam, null);
    if (f < 3) continue;
    for (let d = 0; d < p.drawCount; d++) if (p.drawMesh[d] === mesh) {
      drawn++;
      expect(p.drawFlags[d]! & DRAW_PIECE).toBe(DRAW_PIECE);
    }
  }
  expect(drawn).toBeGreaterThan(0);
});
