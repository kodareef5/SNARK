import { expect } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { writeBones } from "../../client/core/render/characters.ts";
import { BONE_FLOATS } from "../../client/core/render/packet.ts";
import { Pose, sampleClip } from "../../shared/anim/clip.ts";
import { CHAINS, emoteClipId, emoteOf } from "../../shared/anim/emotes.ts";
import { B_HIPS, HUMAN, HUMAN_BONES, SLOT_LEGS } from "../../shared/anim/human.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import type { StructureDef } from "../../shared/content/defs.ts";
import { BODY_REACH } from "../../shared/anim/zones.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { bodiesOf, lowest } from "../../tools/art/audition.ts";
import { skin } from "../../tools/art/measure.ts";
import { artModule } from "../../tools/art/source.ts";
import type { HumanClipsAsset } from "../../tools/art/spec.ts";
import { convertHumanClips } from "../../tools/pack/anim.ts";
import { clipReach, plantedDrift } from "../../tools/pack/contacts.ts";
import { readGltf } from "../../tools/pack/gltf.ts";
import { coreRegistry } from "../fixtures/world.ts";
import { artTest } from "../fixtures/needs-art.ts";

const assets = new URL("../../assets/", import.meta.url).pathname;

artTest("the plain motion sources match their pins and convert on the survivor rig", () => {
  const dir = join(assets, "raw/mesh2motion");
  const pins = (name: string) => readFileSync(join(dir, name), "utf8").trim().split("\n").map(line => line.split("  "));
  const plain = pins("SHA256SUMS");
  expect(plain.map(([, path]) => path)).toEqual(pins("UPSTREAM-SHA256SUMS").map(([, path]) => path));
  for (const [hash, path] of plain) {
    const file = join(dir, path!);
    expect(createHash("sha256").update(readFileSync(file)).digest("hex")).toBe(hash!);
    const g = readGltf(file);
    expect(g.json.buffers).toHaveLength(1);
    expect(g.json.buffers![0]!.uri).toBeUndefined();
    expect(g.json.bufferViews!.every(v => v.buffer === 0)).toBe(true);
    const specs = g.json.animations!.map(a => ({ source: a.name!, id: a.name! }));
    const made = convertHumanClips(g, specs, { Head: "head" }, false);
    expect(made.warnings).toEqual([]);
    expect(made.clips).toHaveLength(specs.length);
    for (const take of made.clips) expect(take.root.every(Number.isFinite) && take.rot.every(Number.isFinite)).toBe(true);
  }
});

artTest("fitted takes keep their footprints and clear both survivor skins", async () => {
  const spec = (await artModule("core/humans/human-clips/asset.ts")).default as HumanClipsAsset;
  const bodies = bodiesOf(parsePack(readFileSync(join(assets, "source/core/humans/human-bodies/human-bodies.snpk"))));
  for (const lib of spec.libraries) {
    const g = readGltf(join(assets, "raw", lib.raw));
    for (const row of lib.clips.filter(row => row.fit)) {
      const [raw, fitted] = convertHumanClips(g, [{ ...row, fit: undefined }, row], lib.joints).clips;
      expect(clipReach(fitted!)).toBeLessThanOrEqual(BODY_REACH);
      for (const body of bodies) {
        const label = `${row.id} on ${body.rig.id}`;
        expect(lowest(body, fitted!, 0), label).toBeGreaterThanOrEqual(-.022);
        expect(plantedDrift(fitted!, raw!, body.rig.rest), label).toBeLessThan(.025);
      }
    }
  }
});

artTest("the skinned hips meet the simple bed in every seated hold", () => {
  const humans = join(assets, "source/core/humans");
  const bodies = bodiesOf(parsePack(readFileSync(join(humans, "human-bodies/human-bodies.snpk"))));
  const { clips } = parsePack(readFileSync(join(humans, "human-clips/human-clips.snpk")));
  const registry = coreRegistry(), bed = registry.defs[registry.index.get("core:bed")!] as StructureDef;
  const top = bed.half[1] + bed.rest![1], edge = bed.sitEdge!;
  const pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
  sampleClip(clips.clips[clips.index.get(emoteClipId("edge_idle"))!]!, 0, pose);
  solve(HUMAN, pose, solved);
  const origin = edge - solved.pos[B_HIPS * 3 + 2]!;
  const bones = new Float32Array(HUMAN_BONES * BONE_FLOATS);
  for (const n of CHAINS.edge.holds) {
    const clip = clips.clips[clips.index.get(emoteClipId(emoteOf(n)!.id))!]!;
    for (const body of bodies) {
      const mesh = body.parts[SLOT_LEGS]![0]!, vertices = new Float64Array(mesh.positions.length);
      let high = -Infinity, low = Infinity;
      for (let f = 0; f < clip.frames; f++) {
        body.poser.set(clip, f);
        writeBones(bones, 0, body.rig.solved, body.rig.rest, null, 0, 0, 0, 0);
        skin(mesh, bones, vertices);
        let contact = Infinity;
        for (let i = 0; i < vertices.length; i += 3) {
          const depth = origin + vertices[i + 2]! - edge;
          if (Math.abs(vertices[i]!) <= .2 && depth >= -.16 && depth <= .075) contact = Math.min(contact, vertices[i + 1]!);
        }
        high = Math.max(high, contact - top);
        low = Math.min(low, contact - top);
      }
      const label = `${clip.id} on ${body.rig.id}`;
      expect(high, label).toBeLessThan(.006);
      expect(low, label).toBeGreaterThan(-.006);
    }
  }
});
