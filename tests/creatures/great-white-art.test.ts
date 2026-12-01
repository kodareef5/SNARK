// The fitted animal, its marine tack and its original UV pigment as they are shipped.
import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { buildRig } from "../../shared/anim/rigs.ts";
import { boneToModel, solve } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { decodePng } from "../../tools/pack/image.ts";
import { unpackMeshes, type SourceLod } from "../../tools/pack/write.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";

const folder = new URL("../../assets/source/core/creatures/great_white_shark/", import.meta.url);
const asset = fromArt(() => {
  const pack = parsePack(readFileSync(new URL("great_white_shark.snpk", folder)));
  const meshes = unpackMeshes(pack);
  const rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
  return { body: meshes.find(m => m.id === "core:great_white_shark")!,
    saddle: meshes.find(m => m.id === "core:saddle_great_white_shark/worn")!,
    tek: meshes.find(m => m.id === "core:saddle_great_white_shark_tek/worn")!, rig };
});

function intersections(lod: SourceLod, axis: number, point: ArrayLike<number>): [number, number] {
  const p = lod.positions, u = (axis + 1) % 3, v = (axis + 2) % 3;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < lod.indices.length; i += 3) {
    const a = 3 * lod.indices[i]!, b = 3 * lod.indices[i + 1]!, c = 3 * lod.indices[i + 2]!;
    const bu = p[b + u]! - p[a + u]!, bv = p[b + v]! - p[a + v]!;
    const cu = p[c + u]! - p[a + u]!, cv = p[c + v]! - p[a + v]!, d = bu * cv - bv * cu;
    if (Math.abs(d) < 1e-9) continue;
    const du = point[u]! - p[a + u]!, dv = point[v]! - p[a + v]!;
    const s = (du * cv - dv * cu) / d, t = (dv * bu - du * bv) / d;
    if (s < 0 || t < 0 || s + t > 1) continue;
    const value = p[a + axis]! + s * (p[b + axis]! - p[a + axis]!) + t * (p[c + axis]! - p[a + axis]!);
    lo = Math.min(lo, value);
    hi = Math.max(hi, value);
  }
  return [lo, hi];
}

function socket(name: string): Float64Array {
  const { rig } = asset, s = rig.sockets.get(name)!;
  const p = new Float64Array(3);
  boneToModel(rig.solved, s.bone, s.x, s.y, s.z, p);
  return p;
}

test("the shark keeps separate weighted jaws, fins and a lunate tail at distance", () => {
  const { rig, body } = asset;
  const fine = body.lods[0]!, far = body.lods.at(-1)!;
  expect(fine.uvs?.length).toBe(fine.positions.length / 3 * 2);
  expect(fine.weights?.length).toBe(fine.positions.length / 3 * 4);
  for (const joint of ["skull", "jaw", "pectoral_l", "pectoral_r", "caudal_upper", "caudal_lower"]) {
    const bone = rig.names.indexOf(joint);
    expect(bone).toBeGreaterThanOrEqual(0);
    expect(fine.bones!.includes(bone)).toBe(true);
  }
  const len = (level: SourceLod, axis: number) => {
    const c = level.positions.filter((_, i) => i % 3 === axis);
    return Math.max(...c) - Math.min(...c);
  };
  expect(len(fine, 2)).toBeGreaterThan(5.3);
  expect(len(fine, 0)).toBeGreaterThan(2.8);
  expect(len(far, 2)).toBeGreaterThan(len(fine, 2) * .985);
  expect(len(far, 0)).toBeGreaterThan(len(fine, 0) * .83);
  expect(len(far, 1)).toBeGreaterThan(len(fine, 1) * .97);
  const tips = (lod: SourceLod) => {
    let dorsal = 0, lower = Infinity;
    for (let i = 0; i < lod.positions.length; i += 3) {
      const x = lod.positions[i]!, y = lod.positions[i+1]!, z = lod.positions[i+2]!;
      if (Math.abs(x) < .17 && z > -.05 && z < .59) dorsal = Math.max(dorsal, y);
      if (z < -2.10) lower = Math.min(lower, y);
    }
    return [dorsal, lower];
  };
  const [dorsal, lower] = tips(far);
  expect(dorsal).toBeGreaterThan(2.05);
  expect(lower).toBeLessThan(.73);
});

test("the seat, both upright handles and both boot decks meet the riding sockets", () => {
  const { rig, body, saddle } = asset;
  solve(rig, rig.a, rig.solved);
  const fine = saddle.lods[0]!, skin = body.lods[0]!, at = socket("seat");
  expect(Math.abs(intersections(fine, 1, at)[1] - at[1]!)).toBeLessThan(.005);
  expect(at[1]! - intersections(skin, 1, at)[1]).toBeGreaterThan(.10);
  for (const side of ["l", "r"]) {
    const grip = socket("grip_" + side), foot = socket("sole_" + side), sign = Math.sign(grip[0]!);
    const outside = (level: SourceLod, p: Float64Array) => intersections(level, 0, p)[sign > 0 ? 1 : 0];
    expect(Math.abs(Math.abs(outside(fine, grip) - grip[0]!) - .019)).toBeLessThan(.002);
    expect(Math.abs(intersections(fine, 1, foot)[1] - foot[1]!)).toBeLessThan(.002);
    expect((foot[0]! - outside(skin, foot)) * sign).toBeGreaterThan(.075);
    const heel = foot.slice();
    heel[2]! -= .105;
    expect((heel[0]! - outside(skin, heel)) * sign).toBeGreaterThan(.065);
  }
});

test("the original countershading survives the four editable pigment regions", () => {
  const map = (role: string) => decodePng(readFileSync(new URL("tex/skin_" + role + ".png", folder)));
  const first = map("mask"), second = map("mask2"), base = map("base"), packed = map("mro");
  const counts = [0, 0, 0, 0], luma = [0, 0, 0, 0];
  let minimumRoughness = 255, maximumRoughness = 0, maximumMetal = 0;
  for (let y = 0; y < first.height; y += 8) for (let x = 0; x < first.width; x += 8) {
    const i = 3 * (y * first.width + x), c = 3 * (y * 2 * base.width + 2 * x);
    const weights = [first.data[i]!, first.data[i + 1]!, first.data[i + 2]!, second.data[i]!];
    const strongest = Math.max(...weights);
    if (strongest < 124) continue;
    const zone = weights.indexOf(strongest);
    counts[zone]!++;
    luma[zone]! += (base.data[c]! + 2 * base.data[c + 1]! + base.data[c + 2]!) / 4;
    minimumRoughness = Math.min(minimumRoughness, packed.data[i + 1]!);
    maximumRoughness = Math.max(maximumRoughness, packed.data[i + 1]!);
    maximumMetal = Math.max(maximumMetal, packed.data[i + 2]!);
  }
  expect(maximumMetal).toBe(0);
  expect(Math.min(...counts)).toBeGreaterThan(180);
  expect(luma[2]! / counts[2]!).toBeGreaterThan(luma[0]! / counts[0]! + 26);
  expect(maximumRoughness - minimumRoughness).toBeGreaterThan(30);
});

test("the Tek shark saddle seats the same pilot and lights both projector rims", () => {
  const { rig, saddle, tek } = asset;
  solve(rig, rig.a, rig.solved);
  const fine = tek.lods[0]!, basic = saddle.lods[0]!;
  expect(tek.rig).toBe(saddle.rig);
  expect(tek.lods.length).toBe(saddle.lods.length);
  const far = tek.lods.at(-1)!;
  expect(far.indices.length / 3).toBeLessThan(120);
  const silhouette: number[] = [];
  for (let i = 0; i < far.positions.length; i += 3) {
    const x = far.positions[i]!, y = far.positions[i+1]!, z = far.positions[i+2]!;
    if (z > 1.68 && y > 1.1 && y < 1.39 && Math.abs(x) > .43) silhouette.push(Math.sign(x));
    if (z > 2.17) silhouette.push(0);
  }
  expect(new Set(silhouette)).toEqual(new Set([-1, 0, 1]));
  const optics = tek.materials!.find(m => m.id.endsWith("/tek_shark_optic"))!;
  const shell = tek.materials!.find(m => m.id.endsWith("/tek_shark_shell"))!;
  expect(optics.emissive).toBeGreaterThan(1);
  expect(optics.base).toBe(-1);
  expect([shell.base,shell.normal,shell.mro].every(t => t >= 0)).toBe(true);
  const seat = socket("seat");
  expect(intersections(fine, 1, seat)[1]).toBeCloseTo(intersections(basic, 1, seat)[1], 3);
  for (const side of ["l", "r"]) {
    const sole = socket("sole_" + side), grip = socket("grip_" + side), tip = socket("plasma_" + side);
    const outside = Math.sign(grip[0]!) > 0 ? 1 : 0;
    expect(intersections(fine, 1, sole)[1]).toBeCloseTo(intersections(basic, 1, sole)[1], 3);
    expect(intersections(fine, 0, grip)[outside]).toBeCloseTo(intersections(basic, 0, grip)[outside], 3);
    const rim = tip.slice();
    rim[0] = rim[0]! + Math.sign(tip[0]!) * .074;
    expect(intersections(fine, 2, rim)[1]).toBeCloseTo(tip[2]!, 3);
    const recess = tip[2]! - intersections(fine, 2, tip)[1];
    expect(recess).toBeGreaterThan(.004);
    expect(recess).toBeLessThan(.020);
  }
});
