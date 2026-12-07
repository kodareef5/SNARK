import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Pose, sampleClip } from "../../shared/anim/clip.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { Solved, solve, type Skeleton } from "../../shared/anim/skeleton.ts";
import { quatMul } from "../../shared/math/quat.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { artModule } from "../../tools/art/source.ts";
import type { CreatureAsset } from "../../tools/art/spec.ts";
import { artTest } from "../fixtures/needs-art.ts";

const species = new URL("../../assets/source/core/creatures/tek_stego/", import.meta.url);
const bind: { names: string[]; heads: number[][]; standingHeads: number[][]; lengths: number[]; parent: number[]; templates: Record<string, string> } =
  JSON.parse(readFileSync(new URL("bind.json", species), "utf8"));
const plan: { fore: number[][]; hind: number[][] } = JSON.parse(readFileSync(new URL("landmarks.json", species), "utf8"));
const layout: { plates: { bone: string; parent: string }[] } = JSON.parse(readFileSync(new URL("layout.json", species), "utf8"));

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

artTest("idle carries the laid-out plate pivots and the gait keeps its scan links", async () => {
  const native = parsePack(readFileSync(new URL("../stego/stego.snpk", species)));
  const donor = buildRig(native.header.rigs[0]!, native.clips)!;
  for (const name of donor.names) expect(bind.names).toContain(name);
  const rest = Float32Array.from(bind.heads.flat());
  const tek: Skeleton = { ...donor, bones: bind.names.length, names: bind.names, parent: Int8Array.from(bind.parent), rest };
  const asset = (await artModule("core/creatures/tek_stego/asset.ts")).default as CreatureAsset;
  const rebuilt = asset.makeClips!("core:tek_stego", bind.names);
  const clip = (name: string) => rebuilt.clips.find(c => c.id === "core:tek_stego/" + name)!;
  const pose = new Pose(bind.names.length), frame = new Solved(bind.names.length);
  sampleClip(clip("idle"), 0, pose);
  solve(tek, pose, frame, rest);
  for (const plate of layout.plates) {
    const index = bind.names.indexOf(plate.bone);
    expect(bind.names[bind.parent[index]!]).toBe(plate.parent);
    expect(Math.hypot(...bind.standingHeads[index]!.map((v, axis) => v - frame.pos[3 * index + axis]!))).toBeLessThan(.0001);
  }
  sampleClip(clip("run"), 4.25, pose);
  solve(tek, pose, frame, rest);
  const upper = bind.names.indexOf("fore_upper_r"), knee = bind.names.indexOf("fore_lower_r");
  expect(Math.hypot(...[0, 1, 2].map(k => frame.pos[3 * upper + k]! - frame.pos[3 * knee + k]!))).toBeCloseTo(bind.lengths[upper]!, 5);
  expect(rebuilt.strides.run).toBeCloseTo(2.40, 2);
  // A mode turns each plate as it turns the Stego plate it copies, and every other joint as the Stego's.
  const mode = clip("plate_heavy"), donorMode = donor.clips.get("plate_heavy")!;
  for (const [i, name] of bind.names.entries()) {
    const from = donor.names.indexOf(bind.templates[name] ?? name);
    expect(Array.from(mode.rot.slice(i * 4, i * 4 + 4))).toEqual(Array.from(donorMode.rot.slice(from * 4, from * 4 + 4)));
  }
  const counterTurn = (swing: typeof mode, names: readonly string[]) => {
    const neck = ["neck_1", "neck_2", "neck_3"].map(name => 4 * names.indexOf(name)), turned = new Pose(names.length);
    sampleClip(swing, 21, turned);
    const combined = new Float64Array([0, 0, 0, 1]);
    for (const i of neck) quatMul(combined, 0, combined, 0, turned.rot, i);
    return { total: combined, first: Math.abs(turned.rot[neck[0]! + 1]!) };
  };
  const original = counterTurn(donor.clips.get("attack")!, donor.names), fitted = counterTurn(clip("attack"), bind.names);
  expect(fitted.first).toBeLessThan(.2 * original.first);
  expect(Math.abs(fitted.total.reduce((sum, x, i) => sum + x * original.total[i]!, 0))).toBeCloseTo(1, 5);
  const action = clip("impale_hold"), donorAction = donor.clips.get("impale_hold")!;
  const tail = bind.names.indexOf("tail_3"), donorTail = donor.names.indexOf("tail_3");
  expect(action.rot.slice(tail * 4, tail * 4 + 4)).toEqual(donorAction.rot.slice(donorTail * 4, donorTail * 4 + 4));
});
