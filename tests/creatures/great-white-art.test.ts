// The fitted animal, its marine tack and its original UV pigment as they are shipped.
import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { findAssets } from "../../tools/art/assets.ts";
import { Pose, sampleClip } from "../../shared/anim/clip.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { Solved, boneToModel, solve } from "../../shared/anim/skeleton.ts";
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
  expect(far.indices.length / 3).toBeLessThan(200);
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

test("the armor wraps both flanks, the keel and the articulated tail cuff", () => {
  const suit = asset.tek.lods[0]!, skin = asset.body.lods[0]!;
  for (const z of [-1.49, -.47, .18]) {
    const side = intersections(suit, 0, [0,1.18,z]), trunk = intersections(skin, 0, [0,1.18,z]);
    expect(trunk[0] - side[0]).toBeGreaterThan(.004);
    expect(side[1] - trunk[1]).toBeGreaterThan(.004);
    expect(side[1] - trunk[1]).toBeLessThan(.07);
  }
  for (const z of [-1.16, -.14, .51, 1.39]) {
    const p = [.042,1,z], belly = intersections(skin,1,p)[0] - intersections(suit,1,p)[0];
    expect(belly).toBeGreaterThan(.005);
    expect(belly).toBeLessThan(.075);
  }
  const far = asset.tek.lods.at(-1)!, tail = asset.rig.names.indexOf("tail_3");
  expect(far.positions.some((z,i) => i%3 === 2 && z < -1.96 && far.bones![Math.floor(i/3)] === tail)).toBe(true);
});

test("the lower jaw guard and tail cuff travel with the skin in motion", () => {
  const {rig, body, tek} = asset;
  function nearest(level: SourceLod, target: ArrayLike<number>): number {
    let best = Infinity, index = -1;
    for (let i = 0; i < level.positions.length; i += 3) {
      const d = (level.positions[i]! - target[0]!)**2 + (level.positions[i+1]! - target[1]!)**2 + (level.positions[i+2]! - target[2]!)**2;
      if (d < best) { best = d; index = i/3; }
    }
    return index;
  }
  const pose = new Pose(rig.bones), solved = new Solved(rig.bones);
  function posed(lod: SourceLod, vertex: number): number[] {
    const point = [0,0,0], offset = new Float64Array(3);
    for (let j=0; j<4; j++) {
      const b = lod.joints![4*vertex+j]!, w = lod.weights![4*vertex+j]!;
      if (!w) continue;
      boneToModel(solved,b,lod.positions[3*vertex]! - rig.rest[3*b]!,lod.positions[3*vertex+1]! - rig.rest[3*b+1]!,lod.positions[3*vertex+2]! - rig.rest[3*b+2]!, offset);
      for (let k=0; k<3; k++) point[k]! += w*offset[k]!;
    }
    return point;
  }
  for (const witness of [
    { point:[.11,.84,2.04], clip:"attack", frame:13 },
    { point:[.064,1.19,-1.87], clip:"swim_sprint", frame:6 },
  ]) {
    const suit = tek.lods[0]!, skin = body.lods[0]!, panel = nearest(suit,witness.point);
    const at = suit.positions.subarray(3*panel,3*panel+3), under = nearest(skin,at);
    sampleClip(rig.clips.get(witness.clip)!,witness.frame,pose); solve(rig,pose,solved);
    const armor = posed(suit,panel), flesh = posed(skin,under);
    expect(Math.hypot(...armor.map((v,k) => v-at[k]!))).toBeGreaterThan(.075);
    expect(Math.hypot(...armor.map((v,k) => v-flesh[k]!))).toBeLessThan(.06);
  }
});

test("the public art carries the wearable's PBR inputs and metallic finishes", async () => {
  const release = new Set(readFileSync(new URL("../../distribution/source-files.txt",import.meta.url),"utf8").trimEnd().split("\n"));
  const source = (await findAssets(fileURLToPath(folder)))[0]!;
  if (source.spec.kind!=="creature") throw new Error("Expected a shark creature");
  const shell = source.spec.worn!.find(w => w.object==="saddle_tek")!.materials!.tek_shark_shell!;
  if (typeof shell.packed!=="string") throw new Error("Expected a packed metallic map");
  for (const path of [shell.base,shell.normal,shell.packed]) {
    expect(release.has("assets/source/core/creatures/great_white_shark/"+path)).toBe(true);
  }
  const orm = decodePng(readFileSync(new URL(shell.packed,folder)));
  function finish(tile: number) {
    const x = Math.floor(((tile%4)+.5)*orm.width/4), y = Math.floor((1.5-Math.floor(tile/4))*orm.height/2);
    return orm.data.subarray(3*(y*orm.width+x),3*(y*orm.width+x)+3);
  }
  const titanium = finish(3), satin = finish(6), glass = finish(7);
  expect(Math.min(titanium[2]!,satin[2]!)).toBeGreaterThan(220);
  expect(Math.max(finish(1)[2]!,finish(2)[2]!,finish(4)[2]!,glass[2]!)).toBeLessThan(12);
  expect(glass[1]!).toBeLessThan(Math.min(titanium[1]!,satin[1]!) - 35);
  expect(finish(4)[1]!).toBeGreaterThan(glass[1]! + 100);
});
