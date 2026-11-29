import { expect, test } from "bun:test";
import { buildRig, type Rig } from "../../shared/anim/rigs.ts";
import { boneToModel, solve } from "../../shared/anim/skeleton.ts";
import { sampleClip } from "../../shared/anim/clip.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { findAssets } from "../../tools/art/assets.ts";
import { SOURCE } from "../../tools/art/source.ts";

async function body(name: string) {
  const pack = parsePack(await Bun.file(`${SOURCE}/core/creatures/${name}/${name}.snpk`).bytes());
  const mesh = pack.header.meshes.find(m => m.id === "core:" + name)!;
  const rig = buildRig(pack.header.rigs[mesh.rig!]!, pack.clips)!;
  return { pack, mesh, rig };
}

const adult = await body("pitbull");
const pup = await body("pitbull_pup");

function point(rig: Rig, action: string, phase: number, at: string): Float64Array {
  const clip = rig.clips.get(action)!;
  sampleClip(clip, Math.round((clip.frames - 1) * phase), rig.a);
  solve(rig, rig.a, rig.solved);
  const socket = rig.sockets.get(at)!;
  const position = new Float64Array(3);
  boneToModel(rig.solved, socket.bone, socket.x, socket.y, socket.z, position);
  return position;
}

test("the two canine bodies load with their own paint, bind pose and four soles", async () => {
  const ids = (await findAssets()).map(a => a.id);
  expect(ids).toContain("core:pitbull");
  expect(ids).toContain("core:pitbull_pup");
  expect(pup.rig.names).toEqual(adult.rig.names);
  expect(pup.rig.parent).toEqual(adult.rig.parent);
  for (const { pack, mesh, rig } of [adult, pup]) {
    expect(mesh.skeleton).toBe("canine");
    expect(mesh.lods.length).toBeGreaterThan(mesh.flat!);
    expect(mesh.flat!).toBeGreaterThan(0);
    expect(pack.header.textures?.some(t => t.role === "base")).toBe(true);
    expect(rig.ground?.legs.length).toBe(4);
    expect(Math.abs(mesh.center[1] - mesh.half[1])).toBeLessThan(.006);
    expect(mesh.half[1] * 2).toBeCloseTo(.7, 1);
  }
  const high = (rig: Rig, bone: string) => rig.rest[rig.names.indexOf(bone)*3+1]!;
  const width = (rig: Rig) => rig.rest[rig.names.indexOf("b_LeftEye")*3]!;
  expect(high(pup.rig,"b_LeftUpperArm")).toBeLessThan(high(adult.rig,"b_LeftUpperArm")*.9);
  expect(width(pup.rig)).toBeGreaterThan(width(adult.rig)*1.12);
});

test("the dog lowers its mouth for fetch and its back for a sit", () => {
  for (const { rig } of [adult, pup]) {
    const jaw = rig.names.indexOf("b_Jaw");
    expect(rig.sockets.get("mouth")?.bone).toBe(jaw);
    expect(rig.names[rig.parent[jaw]!]).toBe("b_Head");
    const idle = point(rig, "idle", 0, "mouth");
    const bite = point(rig, "fetch", .5, "mouth");
    expect(bite[1]!).toBeLessThan(idle[1]! - .13);
    expect(point(rig, "sit", .5, "pack")[1]!).toBeLessThan(point(rig, "idle", 0, "pack")[1]!);
    expect(point(rig, "recover", 0, "mouth")[1]!).toBeLessThan(idle[1]! - .18);
    expect(rig.clips.get("alert")!.id).toContain("alert");
    expect(rig.clips.get("call")!.id).toContain("call");
    expect(rig.clips.get("pet")!.loop).toBe(false);
    expect(rig.clips.get("carry")!.loop).toBe(true);
  }
});
