import { expect, test } from "bun:test";
import { join } from "node:path";
import { Pose, sampleClip, type Clip } from "../../shared/anim/clip.ts";
import { B_FOOT_L, B_HIPS, HUMAN, HUMAN_BONES } from "../../shared/anim/human.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { gap, joint } from "../../tools/art/measure.ts";
import { convertHumanClips } from "../../tools/pack/anim.ts";
import { checkReach, fitContacts, plantedDrift } from "../../tools/pack/contacts.ts";
import { readGltf } from "../../tools/pack/gltf.ts";
import { artTest } from "../fixtures/needs-art.ts";

const raw = new URL("../../assets/raw/", import.meta.url).pathname;

test("a footprint stays put as the hips move across it", () => {
  const frames = 11, pose = new Pose(HUMAN_BONES);
  const slide: Clip = { id: "slide", frames, bones: HUMAN_BONES, loop: false, root: new Float32Array(frames * 3), rot: new Float32Array(frames * HUMAN_BONES * 4) };
  for (let f = 0; f < frames; f++) {
    slide.rot.set(pose.rot, f * HUMAN_BONES * 4);
    slide.root[f * 3] = .009 * f;
  }
  const fitted = fitContacts(slide, {});
  expect(plantedDrift(slide)).toBeGreaterThan(.08);
  expect(plantedDrift(fitted, slide)).toBeLessThan(.005);
  expect(slide.root[1]).toBe(0);
  expect(() => checkReach({ ...fitted, root: fitted.root.map(v => v + 2) })).toThrow("hit capsules");
});

artTest("a lying body meets its support on entry and exit", () => {
  const g = readGltf(join(raw, "quaternius/animation-library-2/UAL2_Standard.glb"));
  const row = { source: "LayToIdle", id: "exit", fit: { lying: true } };
  const [exit, enter] = convertHumanClips(g, [row, { ...row, id: "enter", reverse: true }]).clips;
  const pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
  sampleClip(exit!, 0, pose);
  solve(HUMAN, pose, solved);
  const foot = joint(solved, B_FOOT_L);
  expect(joint(solved, B_HIPS)[1]).toBeCloseTo(.13, 2);
  sampleClip(enter!, enter!.frames - 1, pose);
  solve(HUMAN, pose, solved);
  expect(gap(foot, joint(solved, B_FOOT_L))).toBeLessThan(.0001);
});

artTest("the Mesh2Motion spear contact samples the chosen source frame", () => {
  const g = readGltf(join(raw, "mesh2motion/human/spear-thrust.glb"));
  const base = { source: "Spear_Thrust", id: "spear", fit: {} };
  const [take, timed] = convertHumanClips(g, [base, { ...base, strike: 13 }], { Head: "head" }).clips;
  expect(timed!.frames).toBe(16);
  const src = new Pose(HUMAN_BONES), dst = new Pose(HUMAN_BONES);
  sampleClip(take!, 13, src);
  sampleClip(timed!, 5, dst);
  expect(dst.root).toEqual(src.root);
  expect(dst.rot).toEqual(src.rot);
  expect(() => convertHumanClips(g, [{ ...base, gait: true }], { Head: "head" })).toThrow("gait");
});

artTest("a raw take outside the shot bounds stays available for audition", () => {
  const g = readGltf(join(raw, "quaternius/animation-library/UAL1_Standard.glb"));
  const rows = [{ source: "Death01", id: "death" }];
  expect(() => convertHumanClips(g, rows)).toThrow("hit capsules");
  expect(convertHumanClips(g, rows, {}, false).clips[0]!.frames).toBeGreaterThan(1);
});

artTest("a lower seat takes the hips down while the feet stay on the floor", () => {
  const g = readGltf(join(raw, "quaternius/animation-library/UAL1_Standard.glb"));
  const source = { source: "Sitting_Enter", id: "sit", fit: {} };
  const [chair, bed] = convertHumanClips(g, [source, { ...source, fit: { seat: .375 } }]).clips;
  const pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
  const frame = chair!.frames - 1;
  sampleClip(chair!, frame, pose);
  solve(HUMAN, pose, solved);
  const foot = joint(solved, B_FOOT_L);
  expect(solved.pos[B_HIPS * 3 + 1]!).toBeGreaterThan(.52);
  sampleClip(bed!, frame, pose);
  solve(HUMAN, pose, solved);
  expect(solved.pos[B_HIPS * 3 + 1]!).toBeCloseTo(.442, 3);
  expect(gap(joint(solved, B_FOOT_L), foot)).toBeLessThan(.012);
  expect(bed!.root[1]).toBe(chair!.root[1]);
});
