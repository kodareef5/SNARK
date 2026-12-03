// A creature's clips come with its species and not in the boot pack. One met before they have come is drawn at once,
// standing at rest, and from the frame they come is posed as a client that had every clip from the first poses it.

import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { parsePack } from "../../shared/pack/pack.ts";
import { GEAR_WORN } from "../../shared/sim/entities.ts";
import { findAssets } from "../../tools/art/assets.ts";
import { splitPack } from "../../tools/pack/split.ts";
import { buildPack, unpackMeshes } from "../../tools/pack/write.ts";
import { BONE_FLOATS, type FramePacket } from "../../client/core/render/packet.ts";
import { writeBones } from "../../client/core/render/characters.ts";
import { Pose } from "../../shared/anim/clip.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { MODE_FLYER } from "../../shared/sim/character.ts";
import { provingView, type ProvingView } from "../../tools/snap.ts";
import { test } from "../fixtures/needs-art.ts";

const FLYER = "core:pteranodon";
const WALKER = "core:dodo";
/** Frames a tenth of a second apart, and the link's latency. */
const FRAME_MS = 100;
const LATENCY_MS = 250;

/** The pteranodon hovering ahead of the camera, and from frame `walkFrom` on a dodo walking past it, on frame `k`. */
function bodies(v: ProvingView, k: number, walkFrom: number): void {
  const { remote, cam, hf, reg } = v;
  remote.count = 2;
  remote.tick = (k * FRAME_MS * 30) / 1000;
  const st = new AnimState();
  const put = (id: number, kind: string, x: number, y: number, z: number, flags: number): void => {
    const n = remote.count++;
    [remote.id[n], remote.kind[n], remote.x[n], remote.y[n], remote.z[n], remote.yaw[n], remote.flags[n], remote.anim[n]] = [id, reg.index.get(kind)!, x, y, z, 0.3, flags, st.pack()];
  };
  st.mode = MODE_FLYER;
  st.speed = 3;
  put(103, FLYER, cam.x - 1.5, hf.heightAt(cam.x, cam.z) + 4, cam.z + 7, 0);
  if (k < walkFrom) return;
  st.mode = new AnimState().mode;
  st.speed = 2;
  const z = cam.z + 4 + k * 0.12;
  put(104, WALKER, cam.x + 1.5, hf.heightAt(cam.x + 1.5, z), z, 1);
}

function frame(v: ProvingView, k: number, walkFrom: number): FramePacket {
  v.scene.now = k * FRAME_MS;
  v.port?.advance(v.scene.now);
  bodies(v, k, walkFrom);
  return v.scene.build(v.cam, v.remote);
}

const rows = (p: FramePacket): Float32Array => p.bones.slice(0, p.boneCount * BONE_FLOATS);

/** Whether the bones of `p` hold the rows of `kind`'s rig standing at rest where body `n` of `v` is. */
function atRest(v: ProvingView, p: FramePacket, n: number): boolean {
  const rig = v.scene.characters.creature(v.remote.kind[n]!)!.rig;
  const solved = new Solved(rig.bones);
  solve(rig, new Pose(rig.bones), solved);
  const want = new Float32Array(rig.bones * BONE_FLOATS);
  writeBones(want, 0, solved, rig.rest, null, v.remote.x[n]! - p.camX, v.remote.y[n]! - p.camY, v.remote.z[n]! - p.camZ, v.remote.yaw[n]!);
  const got = rows(p);
  for (let at = 0; at + want.length <= got.length; at += BONE_FLOATS) if (want.every((x, i) => x === got[at + i])) return true;
  return false;
}

test("a creature met before its clips have come is drawn at rest, and once they come is posed as a client that had them all along", () => {
  const stream = provingView(64, 36, { latencyMs: LATENCY_MS });
  const assets = stream.scene.assets;
  // Neither creature's clips are in the boot pack: each is a part of its own.
  const parts = [FLYER, WALKER].map((id) => assets.table.skeletons.get(id)!);
  expect(parts.every((c) => c >= 0 && assets.clips(c) === null)).toBe(true);
  const drawnOn = (p: FramePacket): string[] => [...new Set(Array.from({ length: p.drawCount }, (_, d) => assets.table.skeleton[p.drawMesh[d]!]!))].filter((s) => s === "pteranodon" || s === "dodo").sort();
  const seen: Float32Array[] = [];
  let came = -1;
  for (let k = 0; k <= 30; k++) {
    const p = frame(stream, k, 0);
    seen.push(rows(p));
    if (came < 0 && parts.every((c) => assets.clips(c) !== null)) came = k;
    // Both are drawn from the first frame, as the boot pack has their coarsest levels, and stand at rest until their clips come.
    expect(drawnOn(p)).toEqual(["dodo", "pteranodon"]);
    if (came < 0) expect([atRest(stream, p, 2), atRest(stream, p, 3)]).toEqual([true, true]);
  }
  // They were asked for in the frame the two were first drawn, and came the first frame the link's latency allowed.
  expect(came).toBe(Math.ceil(LATENCY_MS / FRAME_MS));

  // From then on every bone is where a client with every clip in its pack puts it. The pteranodon it has drawn from the
  // first frame; the dodo, which walked through the gap, takes up its gait where the server has it, as one first met
  // then does.
  const today = provingView(64, 36);
  for (let k = 0; k <= 30; k++) {
    const p = frame(today, k, came);
    if (k >= came) expect(rows(p)).toEqual(seen[k]!);
    else expect(atRest(today, p, 2)).toBe(false);
  }
});

test("the Tek body and saddle use the same streamed poses as a regular Parasaur", async () => {
  const root = "core:parasaur", id = "core:tek_parasaur";
  const specs = await findAssets();
  const read = (name: string) => parsePack(readFileSync(specs.find(a => a.id === name)!.file));
  const owner = read(root), shell = read(id);
  const whole = buildPack([...unpackMeshes(owner), ...unpackMeshes(shell)], owner.palette, owner.clips.clips, owner.header.rigs);
  const { manifest, files } = splitPack(whole, "animals");
  expect(manifest.clips!.map(c => c.rig)).toEqual([root]);
  const view = provingView(64, 36, { latencyMs: 100 }, { manifest, files: files.map(f => f.bytes) });
  const { assets, characters } = view.scene;
  const normal = view.reg.index.get(root)!, tek = view.reg.index.get(id)!, slot = assets.table.skeletons.get(root)!;
  const worn = "core:saddle_parasaur/worn";
  const body = assets.bind.own(id, "body");
  expect(body).toBe(assets.table.find(id));
  expect(assets.table.rig[body]).toBe(assets.table.rig[assets.table.find(worn)!]);
  expect(assets.bind.id(id, "rig")).toBe(root);
  expect(assets.bind.id(id, "clip", "run")).toBe(root + "/run");
  expect(assets.clips(slot)).toBeNull();
  view.remote.count = 1;
  view.remote.kind[0] = tek; view.remote.id[0] = 42; view.remote.flags[0] = 1;
  view.remote.x[0] = view.cam.x; view.remote.z[0] = view.cam.z + 7;
  view.remote.y[0] = view.hf.heightAt(view.remote.x[0]!, view.remote.z[0]!);
  view.remote.gear[GEAR_WORN] = view.reg.index.get("core:saddle_parasaur")!;
  const drawn = new Set<string>();
  for (let k = 0; k < 8; k++) {
    view.scene.now = k * 100; view.port!.advance(view.scene.now);
    const packet = view.scene.build(view.cam, view.remote);
    for (let d = 0; d < packet.drawCount; d++) drawn.add(manifest.meshes[packet.drawMesh[d]!]?.id ?? "");
  }
  expect(drawn.has(id)).toBe(true);
  expect(drawn.has(worn)).toBe(true);
  expect(assets.clips(slot)).not.toBeNull();
  const a = characters.creature(normal)!, b = characters.creature(tek)!;
  expect(b.rig).toBe(a.rig);
  expect(b.run).toBe(a.run);
  expect(b.turnRight).toBe(a.turnRight);
  expect(b.heavyTurns![1]).toBe(a.heavyTurns![1]);
  expect(b.cornerGaits![1][0]!.clip).toBe(a.cornerGaits![1][0]!.clip);
});

test("a remote Rex switches saddle meshes on its existing clip stream", () => {
  const rex = "core:rex", leather = "core:saddle_rex", tek = "core:saddle_rex_tek";
  const { manifest, files } = splitPack(readFileSync("assets/source/core/creatures/rex/rex.snpk"), "rex");
  const view = provingView(64, 36, { latencyMs: 100 }, { manifest, files: files.map(f => f.bytes) });
  const { assets } = view.scene, { remote, cam } = view;
  const rig = assets.table.skeletons.get(rex)!;
  expect(manifest.clips!.map(part => part.rig)).toEqual([rex]);
  expect(assets.clips(rig)).toBeNull();
  remote.count = 1;
  remote.id[0] = 32;
  remote.kind[0] = view.reg.index.get(rex)!;
  remote.x[0] = cam.x;
  remote.z[0] = cam.z + 9;
  remote.y[0] = view.hf.heightAt(cam.x, remote.z[0]!);
  const gear = [leather + "/worn", tek + "/worn"];
  let now = 0;
  const watch = (saddle: string) => {
    remote.gear[GEAR_WORN] = view.reg.index.get(saddle) ?? 0;
    const shown = new Set<string>();
    for (let frame = 0; frame < 4; frame++) {
      view.scene.now = now += 100;
      view.port!.advance(now);
      const packet = view.scene.build(cam, remote);
      for (let row = 0; row < packet.drawCount; row++) {
        const id = manifest.meshes[packet.drawMesh[row]!]!.id;
        if (id === rex || gear.includes(id)) shown.add(id);
      }
    }
    return [...shown].sort();
  };
  expect(watch(leather)).toEqual([rex, gear[0]!]);
  const clips = assets.clips(rig);
  expect(clips).not.toBeNull();
  expect(watch(tek)).toEqual([rex, gear[1]!]);
  expect(watch("")).toEqual([rex]);
  expect(assets.clips(rig)).toBe(clips);
});
