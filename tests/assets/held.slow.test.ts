// Every held weapon's muzzle socket against its cooked mesh (tests/fixtures/muzzles.ts). The launcher's mouth is held by
// tests/assets/launcher-art.test.ts.
import { expect } from "bun:test";
import { B_PROP_L, B_PROP_R } from "../../shared/anim/human.ts";
import { heldMeshes, SOCKETS, socketFaults } from "../fixtures/muzzles.ts";
import { test } from "../fixtures/needs-art.ts";

test("every gun's socket lies on its barrel's front rim, and every bow's at its rest", async () => {
  const meshes = await heldMeshes();
  const held = SOCKETS.filter((s) => s.id !== "core:rocket_launcher");
  expect(held.length).toBeGreaterThan(10);
  for (const s of held) {
    const mesh = meshes.get(s.mesh)!;
    expect([s.id, [...new Set(mesh.lods[0]!.bones)]]).toEqual([s.id, [s.hold === "bow" ? B_PROP_L : B_PROP_R]]);
    expect(socketFaults(mesh, s.muzzle, s.hold, s.id)).toEqual([]);
  }
});
