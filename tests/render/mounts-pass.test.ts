// The turrets' heads (client/core/render/passes/mounts.ts): each turret in view gets its head, one skinned draw for a
// mesh at a level however many there are, each head on its own ring and gun bones, aimed where its aim says; low poly
// draws the coarsest level rigid; the reach's sphere is one draw more; and a frame of a hundred makes nothing new.

import { expect, test } from "bun:test";
import { heapStats } from "bun:jsc";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { BONE_FLOATS, DRAW_BLEND, DRAW_EMISSIVE, DRAW_SKINNED, type FramePacket } from "../../client/core/render/packet.ts";
import { MOUNT_RANGE_MESH as PASS_RANGE, MountPass, type HeadAim } from "../../client/core/render/passes/mounts.ts";
import { Scene } from "../../client/core/render/scene.ts";
import type { StructureDef } from "../../shared/content/kinds/structures.ts";
import { Heightfield, TERRAIN_CELL } from "../../shared/world/heightfield.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { INSTANCE_BYTES } from "../../shared/pack/pack.ts";
import { MOUNT_RANGE_MESH, headTriangles, turretMeshes } from "../../tools/pack/turrets.ts";
import { corePack } from "../fixtures/pack.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry();
const AUTO = reg.index.get("core:turret_auto")!;
const facet = (reg.defs[AUTO] as StructureDef).mount!;
const head = corePack().meshIndex.get(facet.head)!;
const sphere = corePack().meshIndex.get(MOUNT_RANGE_MESH)!;

/** Where the first of a line of `n` turrets stands across: the line is centred on x 512. */
const x0 = (n: number): number => 512 - (Math.min(n, 20) - 1) * 0.9;

/** A flat map with rows of `n` auto turrets 25 metres ahead of a camera at (512, 3, 485) looking north. */
function line(n: number): { scene: Scene; pass: MountPass; cam: Camera; refs: number[] } {
  const dims = { chunksX: 16, chunksZ: 16 };
  const hf = new Heightfield(dims, TERRAIN_CELL, -32, 1 / 64);
  hf.heights.fill(32 * 64);
  const structs = new StructureStore(dims, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts);
  const refs: number[] = [];
  for (let k = 0; k < n; k++) refs.push(structs.add(AUTO, x0(n) + (k % 20) * 1.8, 0.45, 510 + Math.floor(k / 20) * 2, 0, 0, 3000));
  const scene = new Scene({ dims, hf, structs }, reg, corePack());
  const pass = new MountPass(reg, scene.assets);
  scene.mountPass = pass;
  const cam = new Camera();
  [cam.x, cam.y, cam.z, cam.yaw, cam.pitch] = [512, 3, 485, 0, -0.08];
  cam.update();
  return { scene, pass, cam, refs };
}

const heads = (p: FramePacket, mesh = head): { draws: number; instances: number; skinned: boolean } => {
  let draws = 0, instances = 0, skinned = true;
  for (let d = 0; d < p.drawCount; d++) if (p.drawMesh[d] === mesh) {
    draws++;
    instances += p.drawInstances[d]!;
    skinned &&= (p.drawFlags[d]! & DRAW_SKINNED) !== 0;
  }
  return { draws, instances, skinned };
};

test("the pack holds the three heads at about 400, 120 and 40 triangles, and the reach's sphere", () => {
  for (const levels of headTriangles()) {
    expect(levels.length).toBe(3);
    expect(Math.abs(levels[0]! - 400)).toBeLessThan(90);
    expect(Math.abs(levels[1]! - 120)).toBeLessThan(30);
    expect(Math.abs(levels[2]! - 40)).toBeLessThan(10);
  }
  for (const id of ["core:turret_auto_head", "core:turret_heavy_head", "core:turret_tek_head", MOUNT_RANGE_MESH]) expect(corePack().meshIndex.has(id)).toBe(true);
  expect(PASS_RANGE).toBe(MOUNT_RANGE_MESH);
});

test("a hundred heads in view are a few skinned draws, two bones each; low poly draws them rigid at the coarsest", () => {
  const { scene, pass, cam } = line(100);
  for (const name of ["medium", "high", "ultra"]) {
    scene.assets.tier = tierOf(name);
    for (let f = 0; f < 3; f++) scene.build(cam, null);
    const p = scene.build(cam, null), h = heads(p);
    expect([name, h.instances, h.skinned]).toEqual([name, 100, true]);
    expect(h.draws).toBeLessThanOrEqual(3);
    expect(pass.draws).toBe(h.draws);
  }
  scene.assets.tier = tierOf("lowpoly");
  scene.build(cam, null);
  const p = scene.build(cam, null), h = heads(p);
  expect([h.instances, h.draws, h.skinned]).toEqual([100, 1, false]);
  for (let d = 0; d < p.drawCount; d++) if (p.drawMesh[d] === head) expect(p.drawLod[d]).toBe(corePack().header.meshes[head]!.lods.length - 1);
});

test("a head's gun points where its aim says, its barrel ending at the muzzle", () => {
  const { scene, pass, cam, refs } = line(1);
  scene.assets.tier = tierOf("high");
  const aims = new Map<number, HeadAim>([[refs[0]!, { yaw: Math.PI / 2, pitch: 0.3 }]]);
  pass.aims = aims;
  const p = scene.build(cam, null);
  let first = -1;
  for (let d = 0; d < p.drawCount; d++) if (p.drawMesh[d] === head) first = new DataView(p.transient.buffer, p.transient.byteOffset).getUint16(p.drawFirst[d]! * INSTANCE_BYTES + 12, true);
  expect(first).toBeGreaterThanOrEqual(0);
  // The muzzle in the head's frame is ahead of the trunnion, as high over the pivot as the muzzle is.
  const up = facet.muzzle[1] - facet.pivot[1], ahead = facet.muzzle[2] - facet.pivot[2];
  const b = (first + 1) * BONE_FLOATS, m = p.bones;
  const at = (v: number[]): number[] => [0, 1, 2].map((r) => m[b + r * 4]! * v[0]! + m[b + r * 4 + 1]! * v[1]! + m[b + r * 4 + 2]! * v[2]! + m[b + r * 4 + 3]!);
  const pivot = [x0(1) - cam.x, 0.45 + facet.pivot[1] - cam.y, 510 - cam.z];
  const tip = at([0, up, ahead]);
  const want = [pivot[0]! + ahead * Math.cos(0.3), pivot[1]! + up + ahead * Math.sin(0.3), pivot[2]!];
  for (let k = 0; k < 3; k++) expect(tip[k]!).toBeCloseTo(want[k]!, 2);
  // The ring turns but does not pitch: its bone keeps the vertical.
  expect(m[(first) * BONE_FLOATS + 5]).toBeCloseTo(1, 6);
});

test("the reach shown is one draw of light on a wire sphere, sized by its bone", () => {
  const { scene, pass, cam } = line(1);
  scene.assets.tier = tierOf("high");
  [pass.range.x, pass.range.y, pass.range.z, pass.range.r] = [512, 33, 510, 53];
  const p = scene.build(cam, null), h = heads(p, sphere);
  expect([h.draws, h.instances]).toEqual([1, 1]);
  for (let d = 0; d < p.drawCount; d++) if (p.drawMesh[d] === sphere) expect(p.drawFlags[d]! & (DRAW_BLEND | DRAW_EMISSIVE)).toBe(DRAW_BLEND | DRAW_EMISSIVE);
  // Lines, not a skin: the wire covers a few hundredths of its sphere.
  const lod = turretMeshes().find((m) => m.id === MOUNT_RANGE_MESH)!.lods[0]!, at = lod.positions, ix = lod.indices;
  let area = 0;
  for (let k = 0; k < ix.length; k += 3) {
    const [a, b, c] = [ix[k]! * 3, ix[k + 1]! * 3, ix[k + 2]! * 3];
    const u = [at[b]! - at[a]!, at[b + 1]! - at[a + 1]!, at[b + 2]! - at[a + 2]!], v = [at[c]! - at[a]!, at[c + 1]! - at[a + 1]!, at[c + 2]! - at[a + 2]!];
    area += Math.hypot(u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!) / 2;
  }
  // Each face is there both ways round.
  const wire = area / 2 / (4 * Math.PI);
  expect(wire).toBeGreaterThan(0.01);
  expect(wire).toBeLessThan(0.06);
  pass.range.r = 0;
  expect(heads(scene.build(cam, null), sphere).draws).toBe(0);
});

test("frames of a hundred heads turning make nothing new", () => {
  const { scene, pass, cam, refs } = line(100);
  scene.assets.tier = tierOf("high");
  const aims = new Map<number, HeadAim>(refs.map((r) => [r, { yaw: 0, pitch: 0 }]));
  pass.aims = aims;
  const turn = (f: number): void => {
    for (const a of aims.values()) {
      a.yaw = Math.sin(f * 0.05);
      a.pitch = 0.2 * Math.cos(f * 0.07);
    }
    scene.build(cam, null);
  };
  for (let f = 0; f < 200; f++) turn(f);
  Bun.gc(true);
  const before = heapStats().objectCount;
  for (let f = 200; f < 500; f++) turn(f);
  Bun.gc(true);
  expect(heapStats().objectCount - before).toBeLessThan(40);
});
