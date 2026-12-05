import { readFileSync } from "node:fs";
import { parsePack } from "../../shared/pack/pack.ts";
import { boneToModel, solve } from "../../shared/anim/skeleton.ts";
import { expect } from "bun:test";
import { Pose, type Clip } from "../../shared/anim/clip.ts";
import { aquaticRotation, CreatureAnim, creaturePose } from "../../shared/anim/creature.ts";
import { AnimState, blendPitch, CUE_LAND, CUE_STARTLE, CUE_TORPOR } from "../../shared/anim/pose.ts";
import { buildRigs } from "../../shared/anim/rigs.ts";
import { MODE_SWIM, MODE_WALK } from "../../shared/sim/character.ts";
import { test } from "../fixtures/needs-art.ts";
import { corePack } from "../fixtures/pack.ts";

function fixture(waterReactions: boolean): CreatureAnim {
  const pack = corePack(), source = buildRigs(pack.header.rigs, pack.clips).get("core:raptor")!;
  const clip = (id: string, y: number, loop = false): Clip => {
    const frames = 42, pose = new Pose(source.bones), rot = new Float32Array(frames * pose.rot.length), root = new Float32Array(frames * 3);
    for (let f = 0; f < frames; f++) { rot.set(pose.rot, f * pose.rot.length); root[f * 3 + 1] = y; }
    return { id, bones: source.bones, frames, loop, rot, root };
  };
  const clips = new Map<string, Clip>();
  for (const name of ["idle", "swim", "swim_idle"]) clips.set(name, clip(name, .6, true));
  for (const name of ["startled", "land", "torpor_idle", "torpor_out", "fall"]) clips.set(name, clip(name, -.5));
  if (waterReactions) for (const name of ["startled_swim", "land_swim", "torpor_out_swim"]) clips.set(name, clip(name, .8));
  return new CreatureAnim({ ...source, clips, strides: new Map() }, 4, 2);
}


test("the pitch steps between snapshots turn the nose and its muzzle together", () => {
  const pack = parsePack(readFileSync(new URL("../../assets/source/core/creatures/great_white_shark/great_white_shark.snpk", import.meta.url)));
  const rig = buildRigs(pack.header.rigs, pack.clips).get("core:great_white_shark")!;
  const anim = new CreatureAnim(rig, 4.8, 3.2, undefined, true, true), st = new AnimState();
  const muzzle = rig.sockets.get("plasma_l")!;
  expect(muzzle).toBeDefined();
  const point = new Float64Array(3), heights: number[] = [];
  st.mode = MODE_WALK; st.grounded = false; st.speed = 12; st.pitch = 1;
  const before = st.pack(); st.pitch = 3; const after = st.pack();
  for (const fraction of [0, .25, .5, .75, 1]) {
    st.pitch = blendPitch(before, after, fraction);
    creaturePose(anim, st, 17, rig.a); solve(rig, rig.a, rig.solved);
    boneToModel(rig.solved, muzzle.bone, muzzle.x, muzzle.y, muzzle.z, point);
    heights.push(point[1]!);
  }
  expect(heights[2]!).toBeCloseTo((heights[0]! + heights[4]!) * .5, 2);
  for (let i = 1; i < heights.length; i++) expect(heights[i]! - heights[i - 1]!).toBeGreaterThan(.02);
});

test("equal swim gait speeds keep a level body and a finite surge pitch", () => {
  const rig = fixture(false).rig, clips = new Map(rig.clips), strides = new Map(rig.strides);
  const swim = clips.get("swim")!;
  for (const name of ["swim_sprint", "swim_surge"]) {
    clips.set(name, swim); strides.set(name, swim.frames / 5);
  }
  const shared = new CreatureAnim({ ...rig, clips, strides }, 4, 3.2, undefined, true, true);
  const st = new AnimState(), q = new Float64Array(4);
  st.mode = MODE_SWIM; st.grounded = false;
  st.setMotion(0, 5.6, 0, 0, 2, true);
  expect(aquaticRotation(shared, st, q)).toBe(false);
  st.setMotion(0, 5.6, 0, 0, 2, true, 8192);
  expect(aquaticRotation(shared, st, q)).toBe(true);
  expect(Array.from(q).every(Number.isFinite)).toBe(true);
  st.setMotion(0, 5.6, 0, 0, 2, true);
  expect(aquaticRotation(shared, st, q)).toBe(false);
});

test("awake swimming never falls back to ground startle, landing or get-up poses", () => {
  const a = fixture(false), st = new AnimState(), out = new Pose(a.rig.bones);
  st.mode = MODE_SWIM; st.grounded = false; st.cueStart = 100;
  for (const cue of [CUE_STARTLE, CUE_LAND, CUE_TORPOR]) {
    st.cue = cue;
    for (let age = 0; age < 65; age += .5) {
      creaturePose(a, st, 100 + age, out);
      expect(out.root[1]).toBeCloseTo(.6, 6);
    }
  }
  // The same cues still play their ground reactions when standing on land.
  st.mode = new AnimState().mode; st.grounded = true;
  for (const cue of [CUE_STARTLE, CUE_LAND, CUE_TORPOR]) {
    st.cue = cue;
    creaturePose(a, st, 112, out);
    expect(out.root[1]).toBeCloseTo(-.5, 6);
  }
});

test("authored swimming reactions blend from and back to the raised swimming pose", () => {
  const a = fixture(true), st = new AnimState(), out = new Pose(a.rig.bones);
  st.mode = MODE_SWIM; st.grounded = false; st.cueStart = 100;
  for (const cue of [CUE_STARTLE, CUE_LAND, CUE_TORPOR]) {
    st.cue = cue;
    for (let age = 0; age < 65; age += .5) {
      creaturePose(a, st, 100 + age, out);
      expect(out.root[1]).toBeGreaterThanOrEqual(.6 - 1e-6);
      expect(out.root[1]).toBeLessThanOrEqual(.8 + 1e-6);
      if (age === 12) expect(out.root[1]).toBeCloseTo(.8, 6);
      if (age === 60) expect(out.root[1]).toBeCloseTo(.6, 6);
    }
  }
});
