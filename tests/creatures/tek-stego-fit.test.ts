import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Pose, sampleClip } from "../../shared/anim/clip.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { quatMul } from "../../shared/math/quat.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { artModule } from "../../tools/art/source.ts";
import type { CreatureAsset } from "../../tools/art/spec.ts";
import { artTest } from "../fixtures/needs-art.ts";

const species = new URL("../../assets/source/core/creatures/tek_stego/", import.meta.url);
const bind: { names: string[]; heads: number[][]; standingHeads: number[][]; lengths: number[]; parent: number[] } =
  JSON.parse(readFileSync(new URL("bind.json", species), "utf8"));
const plan: { fore: number[][]; hind: number[][] } = JSON.parse(readFileSync(new URL("landmarks.json", species), "utf8"));
const plates: { plates: { bone: string; parent: string; base: number[] }[] } = JSON.parse(readFileSync(new URL("plates.json", species), "utf8"));

test("each leg link measures its paired landmarks and both sides agree", () => {
  for (const end of ["hind", "fore"] as const) {
    for (const [j, part] of ["upper", "lower", "foot"].entries()) {
      const a = plan[end][j]!, b = plan[end][j + 1]!;
      const measured = Math.hypot(...b.map((v, axis) => v - a[axis]!));
      for (const side of ["l", "r"]) {
        const i = bind.names.indexOf(`${end}_${part}_${side}`);
        expect(bind.lengths[i]).toBeCloseTo(measured, 6);
      }
    }
  }
});

artTest("idle carries the accepted plate pivots and the gait keeps its scan links", async () => {
  const native = parsePack(readFileSync(new URL("../stego/stego.snpk", species)));
  const donor = buildRig(native.header.rigs[0]!, native.clips)!;
  expect(bind.names).toEqual([...donor.names]);
  expect(bind.parent).toEqual([...donor.parent]);
  const asset = (await artModule("core/creatures/tek_stego/asset.ts")).default as CreatureAsset;
  const rebuilt = asset.makeClips!("core:tek_stego", bind.names);
  const clip = (name: string) => rebuilt.clips.find(c => c.id === "core:tek_stego/" + name)!;
  const rest = Float32Array.from(bind.heads.flat());
  const pose = new Pose(bind.names.length), frame = new Solved(bind.names.length);
  sampleClip(clip("idle"), 0, pose);
  solve(donor, pose, frame, rest);
  for (const plate of plates.plates) {
    const index = bind.names.indexOf(plate.bone);
    expect(bind.names[donor.parent[index]!]).toBe(plate.parent);
    expect(Math.hypot(...plate.base.map((v, axis) => v - frame.pos[3 * index + axis]!))).toBeLessThan(.0001);
  }
  sampleClip(clip("run"), 4.25, pose);
  solve(donor, pose, frame, rest);
  const upper = bind.names.indexOf("fore_upper_r"), knee = bind.names.indexOf("fore_lower_r");
  expect(Math.hypot(...[0, 1, 2].map(k => frame.pos[3 * upper + k]! - frame.pos[3 * knee + k]!))).toBeCloseTo(bind.lengths[upper]!, 5);
  expect(rebuilt.strides.run).toBeCloseTo(2.40, 2);
  const mode = clip("plate_heavy"), donorMode = donor.clips.get("plate_heavy")!;
  expect(mode.rot).toEqual(donorMode.rot);
  const neck = ["neck_1", "neck_2", "neck_3"].map(name => 4 * bind.names.indexOf(name));
  const counterTurn = (swing: typeof mode) => {
    sampleClip(swing, 21, pose);
    const combined = new Float64Array([0, 0, 0, 1]);
    for (const i of neck) quatMul(combined, 0, combined, 0, pose.rot, i);
    return { total: combined, first: Math.abs(pose.rot[neck[0]! + 1]!) };
  };
  const original = counterTurn(donor.clips.get("attack")!), fitted = counterTurn(clip("attack"));
  expect(fitted.first).toBeLessThan(.2 * original.first);
  expect(Math.abs(fitted.total.reduce((sum, x, i) => sum + x * original.total[i]!, 0))).toBeCloseTo(1, 5);
  const action = clip("impale_hold"), donorAction = donor.clips.get("impale_hold")!, tail = bind.names.indexOf("tail_3");
  expect(action.rot.slice(tail * 4, tail * 4 + 4)).toEqual(donorAction.rot.slice(tail * 4, tail * 4 + 4));
});
