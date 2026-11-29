// A frame at its cap of draws (packet.ts MAX_DRAWS): a chunk of the near store is drawn whole or not at all, so no piece
// drawn as an instance stands without the mesh of the map's pieces round it (passes/near-store.ts).

import { expect, test } from "bun:test";
import { DRAW_CUTOUT, DRAW_DETAILS, DRAW_RANGED, MAX_DRAWS, PASS_NEAR, TRANSIENT_BUFFER, type FramePacket } from "../../client/core/render/packet.ts";
import type { Pass } from "../../client/core/render/pass.ts";
import { NODE_BUFFERS } from "../../client/core/render/scene.ts";
import { CHUNK_SIZE } from "../../shared/coords.ts";
import { nearClient, smallCity } from "../fixtures/nearclient.ts";
import { coreRegistry } from "../fixtures/world.ts";

test("a chunk at the draw cap is drawn with its mesh or not at all", () => {
  const reg = coreRegistry();
  const w = nearClient(smallCity());
  const { cam, scene, structs, city, hf } = w;
  [cam.x, cam.z] = [4.5 * CHUNK_SIZE, 4.5 * CHUNK_SIZE];
  [cam.y, cam.yaw, cam.pitch] = [hf.heightAt(cam.x, cam.z) + 120, 0.6, -0.7];
  w.follow(cam.x, cam.z);
  // In every chunk held, pieces a tribe built beside the map's, drawn as instances where the map's are its mesh.
  const kinds = ["core:foundation_wood", "core:wall_wood", "core:pillar"].map((id) => reg.index.get(id)!);
  for (const chunk of structs.held) {
    const [x0, z0] = [(chunk % w.dims.chunksX) * CHUNK_SIZE, Math.floor(chunk / w.dims.chunksX) * CHUNK_SIZE];
    kinds.forEach((kind, k) => structs.put(chunk, city.in(chunk) + k, kind, x0 + 6 + 3 * k, 0, z0 + 6, 0, 7, reg.maxHp[kind]!, 2));
  }
  // Draws put in before the near store's, as many as a test asks.
  let filler = 0;
  const waters = (scene as unknown as { waters: Pass }).waters, drawWaters = waters.draw!.bind(waters);
  waters.draw = (f) => {
    drawWaters(f);
    for (let k = 0; k < filler; k++) f.put.drawDetails(0, 1, DRAW_CUTOUT, 1 << PASS_NEAR);
  };
  for (let f = 0; f < 240 && (scene.near!.stats.waiting > 0 || f < 8); f++) w.frame();
  expect(scene.near!.stats.waiting).toBe(0);
  /** Of the near store's chunks, the draws of each one's mesh and of its instances. */
  const drawn = (p: FramePacket): { mesh: Map<number, number>; instances: Map<number, number> } => {
    const mesh = new Map<number, number>(), instances = new Map<number, number>();
    for (let d = 0; d < p.drawCount; d++) {
      const b = p.drawBuffer[d]!, flags = p.drawFlags[d]!;
      if ((flags & DRAW_DETAILS) !== 0 || b === TRANSIENT_BUFFER || b >= NODE_BUFFERS || !scene.batches.has(b)) continue;
      const into = p.drawMesh[d] === scene.near!.mesh && (flags & DRAW_RANGED) !== 0 ? mesh : instances;
      into.set(b, (into.get(b) ?? 0) + 1);
    }
    return { mesh, instances };
  };
  const open = w.frame(), all = open.drawCount, free = drawn(open);
  const both = [...free.mesh.keys()].filter((c) => free.instances.has(c));
  expect([open.dropped, both.length > 10]).toEqual([0, true]);
  const store = [...free.mesh.values(), ...free.instances.values()].reduce((a, b) => a + b, 0);
  // Room for about half of the near store's draws is left.
  filler = MAX_DRAWS - (all - store) - Math.floor(store / 2);
  const p = w.frame(), full = drawn(p);
  expect(p.dropped).toBeGreaterThan(0);
  const stray = [...full.instances.keys()].filter((c) => free.mesh.has(c) && !full.mesh.has(c));
  expect(stray).toEqual([]);
  // Some chunks were drawn with their meshes and some were left out whole.
  const whole = both.filter((c) => full.mesh.has(c)).length, out = both.filter((c) => !full.mesh.has(c) && !full.instances.has(c)).length;
  console.log(`near cap: ${both.length} chunks drawn as a mesh and instances; with room for half their ${store} draws, ${whole} drawn with their mesh, ${out} left out whole, ${p.dropped} draws left out`);
  expect([whole > 0, out > 0]).toEqual([true, true]);
});
