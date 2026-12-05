// A client's scene over a built map with the eye over a place, and the frames that settle it, for the pictures of the
// uplink's eye (sat.ts) and of the view from the sky (sat-view.ts).

import { FarStore } from "../../client/core/farcells.ts";
import { HeldTops } from "../../client/core/render/blocks.ts";
import type { Camera } from "../../client/core/render/camera.ts";
import { NodeChanges } from "../../client/core/render/farnodes.ts";
import { movingOf } from "../../client/core/render/motion.ts";
import type { FramePacket } from "../../client/core/render/packet.ts";
import type { RemoteSample } from "../../client/core/session.ts";
import { Scene } from "../../client/core/render/scene.ts";
import "../../client/core/render/city-late.ts";
import "../../client/core/effects-late.ts";
import "../../client/core/render/orb-late.ts";
import "../../client/core/render/planted-late.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import { compileContent, withContent } from "../../shared/content/registry.ts";
import { CHUNK_SIZE, chunkAt, chunkCount } from "../../shared/coords.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { MOTION_STEPS, type MotionState } from "../../shared/sim/motion.ts";
import { CityStatics } from "../../shared/world/city.ts";
import { mapHeightfield, mapNodes, type MapFile } from "../../shared/world/mapfile.ts";
import { NodeField } from "../../shared/world/nodes.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { FakeNet } from "../../tests/fixtures/assetnet.ts";
import type { GameFiles } from "./files.ts";

/** Chunks either side of the eye's that the near store holds whole, as a client's (server/game.ts structRadius). */
const RADIUS = 3;

/** What a frame puts on the card that later frames rely on. */
export const moved = (p: FramePacket): number => p.uploads.length + p.drops.length + p.assetUploads.length + p.assetDrops.length + p.texUploads.length + p.texDrops.length + p.pieceUploads + p.faceUploads + p.printUploads;

/** A client's scene on `map` with the eye over (x, z): the chunks round it held whole, the far city and blocks past them. */
export function satScene(map: MapFile, files: GameFiles, x: number, z: number): { scene: Scene; hf: ReturnType<typeof mapHeightfield>; port: FakeNet } {
  const reg = withContent(compileContent(CORE_CONTENT).registry!, map.content?.defs ?? []);
  const { dims } = map;
  const hf = mapHeightfield(map);
  const statics = new CityStatics(dims, map.statics, reg);
  const structs = new StructureStore(dims, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts);
  const held = new Uint8Array(chunkCount(dims));
  const [cx, cz] = [Math.floor(x / CHUNK_SIZE), Math.floor(z / CHUNK_SIZE)];
  for (let j = Math.max(0, cz - RADIUS); j <= Math.min(dims.chunksZ - 1, cz + RADIUS); j++) {
    for (let i = Math.max(0, cx - RADIUS); i <= Math.min(dims.chunksX - 1, cx + RADIUS); i++) {
      const c = j * dims.chunksX + i;
      const t = statics.rows(c), first = t?.from(c) ?? 0;
      for (let s = first; t && s < t.to(c); s++) structs.put(c, s - first, t.kind[s]!, t.x[s]!, t.y[s]!, t.z[s]!, t.yaw[s]!, 0, reg.maxHp[t.kind[s]!]!, 1);
      structs.setVersion(c, 1);
      held[c] = 1;
    }
  }
  const complete = (c: number): boolean => held[c] === 1;
  const tops = new HeldTops(dims);
  if (map.tops) tops.take(map.tops);
  const nodes = new NodeField(dims, reg, mapNodes(map, hf, reg) ?? { perChunk: 0, at: (_c, _i, out) => void (out.kind = 0) });
  nodes.retain(chunkAt(dims, x, z), 4, 1, () => false);
  const states = new Map<number, MotionState>();
  for (const t of movingOf(reg, map.statics)) states.set(t.ref, { from: 0 * MOTION_STEPS, to: 0, at: 0 });
  const port = new FakeNet(files.files.map((f) => f), {});
  const scene = new Scene(
    {
      mapId: map.id, tideEyes: map.tideEyes, ...(map.orbs ? { orbs: map.orbs } : {}), dims, hf, structs, nodes: nodes.store,
      farNodes: { nodes: nodes.source, held: (c: number) => nodes.isLoaded(c), gone: () => undefined, changes: new NodeChanges(dims) },
      motion: { states: () => states, tick: () => 0, statics: () => map.statics },
      far: { cells: new FarStore(), complete }, city: { statics, complete }, ...(map.tops ? { tops: { tops } } : {}),
    },
    reg, parsePack(files.files[0]!), { manifest: files.manifest, port },
  );
  // A picture is the same on a busy machine: everything asked for is made in its frame.
  scene.layOutMs = Infinity;
  if (scene.near) [scene.near.makeMs, scene.near.pieces] = [Infinity, Infinity];
  if (scene.city) scene.city.makeMs = Infinity;
  if (scene.blocks) scene.blocks.here = Infinity;
  return { scene, hf, port };
}

/** Frames until nothing is left to make or put on the card; each is handed to `carry`, the last returned. */
export function settle(scene: Scene, cam: Camera, port: FakeNet, carry: (p: FramePacket, last: boolean) => void, most = 3000, remote: RemoteSample | null = null): FramePacket {
  const r = scene.assets.residency;
  for (let frame = 1; frame <= most; frame++) {
    scene.now += 1000 / 60;
    port.advance(scene.now);
    const p = scene.build(cam, remote);
    const done = frame > 4 && moved(p) === 0 && r.flying === 0 && r.waiting === 0 && (scene.city?.stats.behind ?? 0) === 0 && (scene.city?.stats.made ?? 0) === 0 && (scene.near?.stats.waiting ?? 0) === 0 && (scene.blocks?.stats.made ?? 0) === 0;
    carry(p, done);
    if (done) return p;
  }
  throw new Error(`still filling the card after ${most} frames`);
}

