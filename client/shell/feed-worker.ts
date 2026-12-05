import { chunkCount } from "../../shared/coords.ts";
import { BitReader } from "../../shared/net/codec.ts";
import { parseManifest } from "../../shared/pack/manifest.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { nodeLayers } from "../../shared/world/mapfile.ts";
import { FarStore } from "../core/farcells.ts";
import { fetchBytes, fetchContent, fetchJson, fetchText, nextTask, withLandmarks } from "../core/fetched.ts";
import { GoneStore } from "../core/gonelists.ts";
import { ROAD_REACH, type Centre } from "../core/map-want.ts";
import { MapLoader } from "../core/mapload.ts";
import { NodeChanges } from "../core/render/farnodes.ts";
import { FACE_HIGH, FACE_WIDE } from "../core/render/packet.ts";
import type { RenderWorld } from "../core/render/scene.ts";
import { giveSky } from "../core/render/sky.ts";
import { skyCentre } from "../core/sky-view.ts";
import type { FeedMapRow } from "../core/video/feed-map.ts";
import type { FeedView } from "../core/video/feed-stage.ts";
import { createFeedRenderer } from "./feed-renderer.ts";

type FrameRequest = { view: FeedView; hour: number; rows: FeedMapRow[] };
export type FeedRequest = { open: string } | FrameRequest;
export type FeedReply = { picture?: ImageBitmap; view?: FeedView; error?: string };

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const empty = () => false;

/** Immutable map parts use the same named URLs and browser cache as the joined page. */
async function open(mapId: string) {
  const [media, core, map] = await Promise.all([
    fetchJson(fetch, "entry-media.json") as Promise<{ content: string; sky: string; boot: string }>,
    fetchText(fetch, "assets/manifest.json").then(parseManifest),
    fetch("map.json")
      .then((r) => r.json())
      .then((m: { head: string }) => MapLoader.start(fetch, m.head, { wait, pause: nextTask(new MessageChannel()) })),
  ]);
  const { hf, head, tops, nodes } = map.staged;
  if (mapId !== head.id) throw Error("The feed map changed");
  const [registry, boot, sky] = await Promise.all([fetchContent(fetch, media.content), fetchBytes(fetch, media.boot), fetchBytes(fetch, media.sky)]);
  const { reg, manifest, pack } = await withLandmarks(fetch, map.staged.content, registry, core, parsePack(new Uint8Array(boot)));
  giveSky(new Uint8Array(sky));
  const source = nodeLayers(head.dims, hf, reg, nodes),
    changes = new NodeChanges(head.dims);
  const statics = map.held.follow(reg),
    cells = new FarStore(),
    lists = new GoneStore();
  const gone = new Map<number, readonly number[]>();
  lists.changed = new Uint32Array(chunkCount(head.dims));
  const world: Omit<RenderWorld, "structs"> = {
    dims: head.dims,
    hf,
    mapId,
    landmarks: head.landmarks ?? undefined,
    city: { statics, complete: empty },
    tops: { tops },
    far: { cells, lists, complete: empty },
    farNodes: source ? { nodes: source, held: empty, gone: (c) => gone.get(c), changes, city: () => statics, ground: hf } : undefined,
  };
  const surface = new OffscreenCanvas(FACE_WIDE, FACE_HIGH);
  let waiting = true,
    hour = 0,
    centre: Centre | null = null,
    following: Promise<void> | undefined;
  const stage = await createFeedRenderer(surface, world, reg, pack, manifest, () => hour);
  const body = { x: 0, z: 0, vx: 0, vz: 0 };
  const reader = new BitReader();
  return async (request: FrameRequest): Promise<ImageBitmap | undefined> => {
    const v = request.view;
    hour = request.hour;
    for (const row of request.rows) {
      if (row.far) {
        reader.reset(row.far);
        cells.read(reader, head.dims);
      }
      if (row.gone) {
        lists.lists.set(row.chunk, row.gone);
        lists.changed[row.chunk] = ++lists.version;
      }
      if (row.nodes) {
        gone.set(row.chunk, row.nodes);
        changes.touch(row.chunk);
      }
    }
    const want = skyCentre(v.x, v.z, v.ground, FACE_WIDE / FACE_HIGH);
    if (!centre || Math.hypot(v.x - centre.x, v.z - centre.z) > 32 || Math.abs(want.reach.overview - centre.reach.overview) > 32) {
      waiting = true;
      centre = want;
      body.x = v.x;
      body.z = v.z;
      // The body centre always asks for ROAD_REACH of ground, whose overview must arrive first.
      following ??= map.follow(() => body, { want: () => ({ view: ROAD_REACH, statics: 0, eye: centre }) });
      await following;
      map.look();
    }
    if (waiting) {
      waiting = !map.progress().settled;
      if (waiting) return;
    }
    if (!stage.step(v)) return;
    return surface.transferToImageBitmap();
  };
}

let active: ReturnType<typeof open> | undefined;
self.onmessage = async (e: MessageEvent<FeedRequest>) => {
  try {
    if ("open" in e.data) {
      active = open(e.data.open);
      await active;
    } else {
      const draw = await active;
      const picture = await draw?.(e.data);
      const result: FeedReply = { picture, view: e.data.view };
      postMessage(result, { transfer: picture ? [picture] : [] });
    }
  } catch (e) {
    postMessage({ error: e instanceof Error ? e.message : String(e) } satisfies FeedReply);
  }
};
