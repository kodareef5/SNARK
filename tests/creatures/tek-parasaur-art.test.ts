// Distinctive shell features and the ground the mechanical feet and clutches actually reach.
import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { writeBones } from "../../client/core/render/characters.ts";
import { Pose, sampleClip } from "../../shared/anim/clip.ts";
import { B_LOWER_LEG_L, HUMAN, HUMAN_BONES } from "../../shared/anim/human.ts";
import { defaultLook, lookScales } from "../../shared/anim/look.ts";
import { createMountMotion, mountPose } from "../../shared/anim/mount.ts";
import { fitRiderControls, RIDER_TARGET_FLOATS } from "../../shared/anim/rider-controls.ts";
import { RiderSoles } from "../../shared/anim/rider-soles.ts";
import { riderTargets, seatFrame } from "../../shared/anim/seat.ts";
import { Ragdoll } from "../../shared/anim/ragdoll.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { REGION_BASE } from "../../shared/pack/palette.ts";
import { TERRAIN_CELL } from "../../shared/world/heightfield.ts";
import { skin } from "../../tools/art/measure.ts";
import { unpackMeshes, type SourceLod } from "../../tools/pack/write.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";
import { coreRegistry, flatWorld } from "../fixtures/world.ts";

const body = fromArt(() => {
  const native = (name: string) => parsePack(readFileSync(new URL(`../../assets/source/core/creatures/${name}/${name}.snpk`, import.meta.url)));
  const parent = native("parasaur"), tek = native("tek_parasaur");
  return { mesh: unpackMeshes(tek).find(m => m.id === "core:tek_parasaur")!, rig: buildRig(parent.header.rigs[0]!, parent.clips)! };
});

function sectionEdges(lod: SourceLod, height: number, z: number): [number, number] {
  const p = lod.positions;
  let left = Infinity, right = -Infinity;
  for (let i = 0; i < lod.indices.length; i += 3) {
    const a = 3 * lod.indices[i]!, b = 3 * lod.indices[i + 1]!, c = 3 * lod.indices[i + 2]!;
    const by = p[b + 1]! - p[a + 1]!, bz = p[b + 2]! - p[a + 2]!;
    const cy = p[c + 1]! - p[a + 1]!, cz = p[c + 2]! - p[a + 2]!, determinant = by * cz - cy * bz;
    if (Math.abs(determinant) < 1e-9) continue;
    const y0 = height - p[a + 1]!, z0 = z - p[a + 2]!;
    const u = (y0 * cz - z0 * cy) / determinant, v = (z0 * by - y0 * bz) / determinant;
    if (u < 0 || v < 0 || u + v > 1) continue;
    const x = p[a]! + u * (p[b]! - p[a]!) + v * (p[c]! - p[a]!);
    left = Math.min(left, x);
    right = Math.max(right, x);
  }
  return right < left ? [0, 0] : [left, right];
}

function sectionWidth(lod: SourceLod, height: number, z: number): number {
  const [left, right] = sectionEdges(lod, height, z);
  return right - left;
}

test("the metal bill flares and the crest has a clear window between its rails", () => {
  const fine = body.mesh.lods[0]!;
  expect(sectionWidth(fine, 2.617, 2.995)).toBeGreaterThan(.29);
  expect(sectionWidth(fine, 3.151, 1.50)).toBeGreaterThan(.08);
  expect(sectionWidth(fine, 3.216, 1.50)).toBe(0);
  expect(sectionWidth(fine, 3.307, 1.50)).toBeGreaterThan(.10);
});

test("the last textured and flat chassis retain moving hands, feet, bill and optics", () => {
  const { mesh, rig } = body;
  const lastPaint = mesh.lods[mesh.flat! - 1]!, far = mesh.lods.at(-1)!;
  expect(lastPaint.uvs).toBeDefined();
  expect(new Set(lastPaint.sections).size).toBe(2);
  expect(far.uvs).toBeUndefined();
  for (const lod of [lastPaint, far]) {
    const joints = new Set(lod.bones);
    for (const name of ["jaw", "crest_tip", "manus_l", "manus_r", "toes_l", "toes_r"]) expect(joints.has(rig.names.indexOf(name))).toBe(true);
  }
  for (let slot = 0; slot < 5; slot++) expect(far.colors.includes(REGION_BASE + slot)).toBe(true);
});

test("mounted boots and calves clear both sides of the metal stirrup recess", () => {
  const { rig, mesh } = body, reg = coreRegistry();
  const seat = reg.saddleSeats[reg.index.get("core:saddle_parasaur")!]![0]!;
  const human = parsePack(readFileSync(new URL("../../assets/source/core/humans/human-bodies/human-bodies.snpk", import.meta.url)));
  const survivor = human.header.rigs.find(r => r.id === "human_m")!, pieces = unpackMeshes(human);
  const prefix = "core:human_m/armor/hide/";
  const frame = new Float64Array(12), targets = new Float64Array(RIDER_TARGET_FLOATS);
  const rest = Float32Array.from(survivor.rest), look = defaultLook(), scale = new Float32Array(3 * HUMAN_BONES);
  const pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
  solve(rig, new Pose(rig.bones), rig.solved);
  seatFrame(rig.solved, rig.sockets.get(seat.socket!)!, 0, 0, 0, 0, frame);
  expect(riderTargets(rig, rig.solved, seat, targets)).toBe(true);
  lookScales(look, scale, rest);
  mountPose(createMountMotion(), { role: "ride", tick: 17, startTick: 0, durationTicks: 1 }, pose);
  solve(HUMAN, pose, solved, rest, scale);
  const boot = survivor.soles!.find(s => s.mesh === prefix + "feet")!;
  const soles = new RiderSoles().update(boot.points, rest, look);
  fitRiderControls(pose, solved, rest, scale, targets, false, undefined, soles);
  const matrices = new Float32Array(12 * HUMAN_BONES);
  writeBones(matrices, 0, solved, rest, scale, frame[0]!, frame[1]!, frame[2]!, 0);
  const knee = solved.pos[B_LOWER_LEG_L * 3 + 1]! + frame[1]!;
  for (const part of ["feet", "legs"]) {
    const worn = pieces.find(m => m.id === prefix + part)!.lods[0]!;
    const points = new Float64Array(worn.positions.length);
    skin(worn, matrices, points);
    // Take the innermost actual boot or calf vertex in each square of its side profile.
    const inward = new Map<string, number>();
    for (let i = 0; i < points.length; i += 3) {
      const x = points[i]!, y = points[i + 1]!, z = points[i + 2]!;
      if (y > knee - .025) continue;
      const cell = [Math.sign(x), Math.floor(y / .03), Math.floor(z / .03)].join("/");
      const previous = inward.get(cell);
      if (previous === undefined || Math.abs(x) < Math.abs(points[previous]!)) inward.set(cell, i);
    }
    expect(inward.size).toBeGreaterThan(30);
    let nearest = Infinity;
    for (const i of inward.values()) {
      const x = points[i]!, [left, right] = sectionEdges(mesh.lods[0]!, points[i + 1]!, points[i + 2]!);
      nearest = Math.min(nearest, x < 0 ? left - x : x - right);
    }
    expect(nearest).toBeGreaterThan(part === "feet" ? .004 : .025);
  }
});

function clearance(matrices: Float32Array, slope = 0): number {
  const lod = body.mesh.lods[0]!, p = lod.positions;
  let minimum = Infinity;
  for (let i = 0; i < lod.bones!.length; i++) {
    let height = 0;
    for (let k = 0; k < (lod.joints ? 4 : 1); k++) {
      const b = 12 * (lod.joints?.[4 * i + k] ?? lod.bones![i]!);
      let projected = matrices[b + 7]! - slope * matrices[b + 3]!;
      for (let c = 0; c < 3; c++) projected += (matrices[b + 4 + c]! - slope * matrices[b + c]!) * p[i * 3 + c]!;
      height += projected * (lod.weights?.[4 * i + k] ?? 1);
    }
    minimum = Math.min(minimum, height);
  }
  return minimum;
}

test("a sleeping Tek foot meets the ground and the folded hip clears a cross-slope", () => {
  const { rig } = body, matrices = new Float32Array(12 * rig.bones);
  const pose = (clip: string, tick: number, target = rig.solved) => {
    sampleClip(rig.clips.get(clip)!, tick, rig.a);
    solve(rig, rig.a, target);
  };
  pose("torpor_idle", 20);
  writeBones(matrices, 0, rig.solved, rig.rest, null, 0, 0, 0, 0);
  expect(Math.abs(clearance(matrices))).toBeLessThan(.02);
  const slope = .35, yaw = 3 * Math.PI / 4, world = flatWorld(), death = rig.ragdoll!;
  for (let j = 0; j < world.hf.nz; j++) for (let i = 0; i < world.hf.nx; i++) world.hf.setSample(i, j, (i * TERRAIN_CELL - 64) * slope);
  const fall = new Ragdoll(rig, death), before = new Solved(rig.bones);
  pose("death", death.limp - 1, before);
  pose("death", death.limp);
  fall.start(rig.solved, before, 64, 0, 64, yaw, 1);
  let step = 0;
  while (step < 300 && fall.step(world, 1 / 60)) step++;
  expect(step).toBeLessThan(300);
  fall.pose(rig.solved);
  writeBones(matrices, 0, rig.solved, rig.rest, null, 0, 0, 0, yaw);
  expect(Math.abs(clearance(matrices, slope))).toBeLessThan(.061);
});
