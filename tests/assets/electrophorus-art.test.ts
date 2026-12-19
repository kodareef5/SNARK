import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { ELECTROPHORUS, ELECTROPHORUS_REGIONS } from "../../content/creatures/electrophorus.ts";
import { sampleClip } from "../../shared/anim/clip.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { boneToModel, rayZones, solve } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { REGION_BASE } from "../../shared/pack/palette.ts";
import { SOURCE } from "../../tools/art/source.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";

const species = ELECTROPHORUS.find(d => d.type === "species")!;
const eel = fromArt(() => {
  const pack = parsePack(readFileSync(SOURCE + "/core/creatures/electrophorus/electrophorus.snpk"));
  const rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
  const body = unpackMeshes(pack).find(m => m.id === species.mesh)!;
  function pose(name: string, frame: number) {
    sampleClip(rig.clips.get(name)!, frame, rig.a);
    solve(rig, rig.a, rig.solved);
  }
  function joint(name: string, axis: number) {
    return rig.solved.pos[3 * rig.names.indexOf(name) + axis]!;
  }
  function socket(name: string) {
    const s = rig.sockets.get(name)!;
    const p = new Float64Array(3);
    boneToModel(rig.solved, s.bone, s.x, s.y, s.z, p);
    return p;
  }
  return { rig, body, pose, joint, socket };
});

test("the stroke travels back and strengthens at speed while the head stays level", () => {
  const { pose, joint } = eel;
  pose("swim", 0);
  expect(joint("spine_6", 0)).toBeGreaterThan(.11);
  expect(joint("spine_10", 0)).toBeLessThan(.02);
  pose("swim", 7);
  const crest = joint("spine_10", 0);
  expect(crest).toBeGreaterThan(.15);
  expect(joint("spine_6", 0)).toBeLessThan(.06);
  expect(joint("spine_16", 0)).toBeLessThan(-.125);
  pose("swim_sprint", 3);
  expect(joint("spine_10", 0)).toBeGreaterThan(crest * 1.15);
  expect(Math.abs(joint("head", 0))).toBeLessThan(.03);
});

test("the tail takes a hit where it bends and leaves the water behind it clear", () => {
  const { pose, rig, joint } = eel;
  pose("swim", 7);
  const x = joint("spine_16", 0), z = joint("spine_16", 2);
  expect(rayZones(rig, rig.solved, x, 1, z, 0, -1, 0, 2)).toBeTruthy();
  pose("swim", 22);
  expect(rayZones(rig, rig.solved, x, 1, z, 0, -1, 0, 2)).toBeFalsy();
  expect(rayZones(rig, rig.solved, -x, 1, z, 0, -1, 0, 2)).toBeTruthy();
});

test("the eel draws back, opens its jaw and discharges within reach", () => {
  const { pose, socket } = eel;
  const primary = species.combat!.primary!;
  pose("swim_idle", 0);
  const closed = socket("head")[1]! - socket("mouth")[1]!;
  pose(primary.clip, 7);
  const braced = socket(primary.socket)[2]!;
  for (const frame of [primary.lands, primary.through]) {
    pose(primary.clip, frame);
    const pulse = socket(primary.socket);
    expect(pulse[2]!).toBeGreaterThan(braced + .09);
    expect(Math.hypot(pulse[0]!, pulse[2]!) + primary.radius).toBeLessThan(primary.reach);
    expect(pulse[2]! + primary.radius).toBeGreaterThanOrEqual(species.combat!.ai!.primary!.distance);
    expect(socket("head")[1]! - socket("mouth")[1]!).toBeGreaterThan(closed + .04);
  }
});

test("the mantle, stripe and fins keep independent dyes on the distant eel", () => {
  const { body, rig } = eel;
  expect(species.regions).toEqual(ELECTROPHORUS_REGIONS);
  expect(body.materials).toHaveLength(1);
  const material = body.materials![0]!;
  expect(material.glowRegion).toBe(5);
  expect(material.emissive).toBeGreaterThan(0);
  for (const role of ["mask", "mask2"] as const) expect(body.textures![material[role]]!.role).toBe(role);
  const far = body.lods[body.flat!]!;
  for (const [i, region] of ELECTROPHORUS_REGIONS.entries()) {
    expect(far.colors.includes(REGION_BASE + i), region.name).toBe(true);
  }
  expect(far.bones!.includes(rig.names.indexOf("spine_16"))).toBe(true);
  expect(body.lods[0]!.indices.length / 3).toBeLessThanOrEqual(3500);
  expect(body.lods.at(-1)!.indices.length / 3).toBeLessThan(60);
});

test("the eel rolls onto the bed without sinking through it", () => {
  const { pose, body, rig } = eel;
  const skin = body.lods[0]!;
  const p = new Float64Array(3);
  const end = rig.clips.get("death")!.frames - 1;
  for (const frame of [32, end]) {
    pose("death", frame);
    let low = Infinity;
    for (let at = 0, v = 0; at < skin.positions.length; at += 3, v++) {
      let y = 0;
      for (let k = v * 4; k < v * 4 + 4; k++) {
        const bone = skin.joints![k]!, rest = 3 * bone;
        boneToModel(rig.solved, bone, skin.positions[at]! - rig.rest[rest]!,
          skin.positions[at + 1]! - rig.rest[rest + 1]!, skin.positions[at + 2]! - rig.rest[rest + 2]!, p);
        y += p[1]! * skin.weights![k]!;
      }
      low = Math.min(low, y);
    }
    expect(low).toBeGreaterThanOrEqual(0);
    if (frame === end) expect(low).toBeLessThan(.015);
  }
});
