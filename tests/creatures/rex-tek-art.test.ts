import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { writeBones } from "../../client/core/render/characters.ts";
import { sampleClip } from "../../shared/anim/clip.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { solve } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { floor, skin } from "../../tools/art/measure.ts";
import { normalAgainstHeight, readPicture } from "../../tools/pack/image.ts";
import { unpackMeshes, type SourceLod } from "../../tools/pack/write.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";

const asset = fromArt(() => {
  const pack = parsePack(readFileSync(new URL("../../assets/source/core/creatures/rex/rex.snpk", import.meta.url)));
  const meshes = unpackMeshes(pack);
  const body = meshes.find(m => m.id === "core:rex")!;
  const armor = meshes.find(m => m.id === "core:saddle_rex_tek/worn")!;
  return { armor, body, rig: buildRig(pack.header.rigs[0]!, pack.clips)! };
});

function nearestFace(lod: SourceLod, point: number[], axis: number, section?: number): number {
  const p = lod.positions, u = (axis + 1) % 3, v = (axis + 2) % 3;
  let gap = Infinity;
  for (let i = 0; i < lod.indices.length; i += 3) {
    if (section !== undefined && lod.sections![i / 3] !== section) continue;
    const a = 3 * lod.indices[i]!, b = 3 * lod.indices[i + 1]!, c = 3 * lod.indices[i + 2]!;
    const bu = p[b + u]! - p[a + u]!, bv = p[b + v]! - p[a + v]!;
    const cu = p[c + u]! - p[a + u]!, cv = p[c + v]! - p[a + v]!, determinant = bu * cv - bv * cu;
    if (Math.abs(determinant) < 1e-9) continue;
    const du = point[u]! - p[a + u]!, dv = point[v]! - p[a + v]!;
    const s = (du * cv - dv * cu) / determinant, t = (dv * bu - du * bv) / determinant;
    if (s < 0 || t < 0 || s + t > 1) continue;
    gap = Math.min(gap, Math.abs(p[a + axis]! + s * (p[b + axis]! - p[a + axis]!) + t * (p[c + axis]! - p[a + axis]!) - point[axis]!));
  }
  return gap;
}

function socket(name: string): number[] {
  const rig = asset.rig, s = rig.sockets.get(name)!;
  return [s.x, s.y, s.z].map((n, i) => n + rig.rest[s.bone * 3 + i]!);
}

test("the pilot contacts the Rex Tek seat, grips and both footboards", () => {
  const fine = asset.armor.lods[0]!;
  expect(nearestFace(fine, socket("seat"), 1)).toBeLessThan(.012);
  for (const side of ["l", "r"]) {
    expect(nearestFace(fine, socket("sole_" + side), 1)).toBeLessThan(.012);
    const grip = nearestFace(fine, socket("grip_" + side), 0);
    expect(grip).toBeGreaterThan(.018);
    expect(grip).toBeLessThan(.04);
  }
});

test("both Tek pulse sockets meet lit chest-mounted lenses at riding distance", () => {
  const { armor, body, rig } = asset;
  expect(armor.rig).toBe(body.rig);
  const optics = armor.materials!.findIndex(m => m.emissive! > 1);
  const metal = armor.materials!.find(m => m.id === "core:rex/rex_tek_shell")!;
  expect(optics).toBeGreaterThanOrEqual(0);
  expect(armor.materials![optics]!.base).toBe(-1);
  expect(metal.normal).toBeGreaterThanOrEqual(0);
  const medium = armor.lods[2]!;
  expect(medium.joints).toBeDefined();
  for (const side of ["l", "r"]) {
    const name = "tek_muzzle_" + side;
    expect(rig.names[rig.sockets.get(name)!.bone]).toBe("chest");
    expect(nearestFace(medium, socket(name), 2, optics)).toBeLessThan(.002);
    const far = armor.lods.at(-1)!;
    expect(nearestFace(far, socket(name), 2)).toBeLessThan(.012);
  }
});

test("the Rex emitter keeps a dark glazed annulus around each lit aperture", () => {
  const { armor } = asset, near = armor.lods[0]!;
  const glass = armor.materials!.findIndex(m => m.id === "core:rex/rex_tek_glass");
  const light = armor.materials!.findIndex(m => m.emissive! > 1);
  expect(glass).toBeGreaterThanOrEqual(0);
  expect(armor.materials![glass]!.emissive).toBe(0);
  expect(armor.materials![glass]!.mro).toBeGreaterThanOrEqual(0);
  for (const side of ["l", "r"]) {
    const centre = socket("tek_muzzle_" + side);
    expect(nearestFace(near, centre, 2, light)).toBeLessThan(.002);
    expect(nearestFace(near, centre, 2, glass)).toBe(Infinity);
    const ring = [centre[0]! + .078, centre[1]!, centre[2]!];
    expect(nearestFace(near, ring, 2, glass)).toBeLessThan(.015);
    expect(nearestFace(near, ring, 2, light)).toBe(Infinity);
  }
});

test("the Rex plate normals follow their pressed details in both directions", () => {
  const folder = join(import.meta.dir, "../../assets/source/core/creatures/rex/tex");
  const finish = (file: string) => readPicture(join(folder, "tek_" + file + ".png"));
  const alignment = normalAgainstHeight(finish("normal"), finish("height"));
  expect(Math.min(alignment.x, alignment.y)).toBeGreaterThan(.97);
});

test("the Rex breastplate clears the walking feet and the jaw guard articulates", () => {
  const { armor, rig } = asset, fine = armor.lods[0]!;
  const joints = new Set(fine.bones!);
  for (const name of ["skull", "jaw", "neck_2", "spine", "chest", "pelvis"]) {
    expect(joints.has(rig.names.indexOf(name))).toBe(true);
  }
  for (const name of ["toes_l", "metatarsus_l", "shank_l", "humerus_r", "forearm_r"]) {
    expect(joints.has(rig.names.indexOf(name))).toBe(false);
  }
  sampleClip(rig.clips.get("walk")!, 18, rig.a);
  solve(rig, rig.a, rig.solved);
  const matrices = new Float32Array(12 * rig.bones), points = new Float64Array(fine.positions.length);
  writeBones(matrices, 0, rig.solved, rig.rest, null, 0, 0, 0, 0);
  skin(fine, matrices, points);
  expect(floor(points)).toBeGreaterThan(1.65);
});

test("the visor covers both bony brows and leaves a sightline to each eye", () => {
  const shell = asset.armor.lods[0]!, skull = asset.body.lods[0]!;
  for (const side of [-1, 1]) {
    const brow = [2 * side, 5.54, 4.57], eye = [2 * side, 5.218, 4.59];
    const clearance = nearestFace(skull, brow, 0) - nearestFace(shell, brow, 0);
    expect(clearance).toBeGreaterThan(.025);
    expect(clearance).toBeLessThan(.10);
    expect(nearestFace(skull, eye, 0)).toBeFinite();
    expect(nearestFace(shell, eye, 0)).toBe(Infinity);
  }
});

test("the distant Rex keeps the split brow and the high points of its armor", () => {
  const { armor } = asset, fine = armor.lods[0]!, far = armor.lods.at(-1)!;
  expect(nearestFace(far, [0, 5.8, 3.96], 1)).toBeGreaterThan(.4);
  for (const x of [-.41, .41]) expect(nearestFace(far, [x, 5.8, 3.96], 1)).toBeLessThan(.18);

  function ridge(lod: SourceLod, x: number, z: number): number {
    let high = -Infinity;
    for (let i = 0; i < lod.positions.length; i += 3) {
      if (Math.abs(lod.positions[i]! - x) < .2 && Math.abs(lod.positions[i+2]! - z) < .2) {
        high = Math.max(high, lod.positions[i+1]!);
      }
    }
    return high;
  }
  for (const [x,z] of [[.79,-1.45], [.70,1.36], [.44,3.52]] as const) {
    expect(Math.abs(ridge(fine, x, z) - ridge(far, x, z))).toBeLessThan(.12);
  }
});
