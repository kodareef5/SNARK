import type { Registry } from "../../shared/content/registry.ts";
import { placeholderMesh, type Manifest } from "../../shared/pack/manifest.ts";
import type { Pack } from "../../shared/pack/pack.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { WorkerPort } from "../assets/port.ts";
import { WorkerCityMaker } from "../city/maker.ts";
import { Camera } from "../core/render/camera.ts";
import "../core/render/city-late.ts";
import type { CitySource } from "../core/render/farcity.ts";
import { daylight } from "../core/render/laser.ts";
import { FACE_HIGH, FACE_WIDE } from "../core/render/packet.ts";
import { Scene, type RenderWorld } from "../core/render/scene.ts";
import { placeSky, SkyView, SKY_LOOKS } from "../core/sky-view.ts";
import { FEED_TIER } from "../core/video/feed-tier.ts";
import type { FeedStage } from "../core/video/feed-stage.ts";
import { lookFrame } from "../core/visor.ts";
import { GlRenderer } from "./gl.ts";

const nothingHeld = () => false;

/** The feed owns its camera and card resources. It reads terrain and distant rows from the joined world. */
export async function createFeedRenderer<C extends HTMLCanvasElement | OffscreenCanvas>(
  picture: C,
  source: Omit<RenderWorld, "structs">,
  reg: Registry,
  pack: Pack,
  book: Manifest,
  hour: () => number,
): Promise<FeedStage<C>> {
  // Page arrivals replace manifest rows in place. Each residency must learn its own page blobs.
  const manifest: Manifest = {
    ...book,
    materials: book.materials?.slice(),
    textures: book.textures?.slice(),
    meshes: book.meshes.map((m) => (m.page === undefined ? m : placeholderMesh({ ...m, page: m.page, count: m.levels.length }))),
  };
  picture.width = FACE_WIDE;
  picture.height = FACE_HIGH;
  const lifetime = new AbortController();
  const maker = new WorkerCityMaker("city-worker.js", 1, lifetime.signal);
  let city: CitySource | undefined, seen: CitySource | undefined;
  const world: RenderWorld = {
    mapId: source.mapId,
    dims: source.dims,
    hf: source.hf,
    landmarks: source.landmarks,
    structs: new StructureStore(source.dims, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts),
    far: source.far && { ...source.far, complete: nothingHeld },
    farNodes: source.farNodes && { ...source.farNodes, held: nothingHeld },
    tops: source.tops && { ...source.tops, maker },
    get city() {
      if (seen !== source.city) {
        seen = source.city;
        city = seen && { statics: seen.statics, complete: nothingHeld, maker };
      }
      return city;
    },
  };
  picture.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "high-performance" });
  const renderer = new GlRenderer(picture, pack, source.hf, manifest, null, false, undefined, FEED_TIER);
  const port = new WorkerPort(manifest, "assets", FEED_TIER.diskBytes, null);
  const dispose = () => {
    if (lifetime.signal.aborted) return;
    lifetime.abort();
    port.dispose();
    renderer.gl.getExtension("WEBGL_lose_context")?.loseContext();
  };
  try {
    const scene = new Scene(world, reg, pack, { manifest, port });
    scene.assets.tier = FEED_TIER;
    scene.assets.format = renderer.format;
    port.onPictureFailure = () => {
      scene.assets.format = renderer.useRgba();
    };
    scene.eye = true;
    scene.terrain.detail = 0.9;
    scene.viewHeight = scene.canvasHeight = FACE_HIGH;
    scene.canvasWidth = FACE_WIDE;
    const cam = new Camera(),
      sky = new SkyView();
    renderer.warmOn = false;
    return {
      picture,
      dispose,
      step(view) {
        if (lifetime.signal.aborted || renderer.gl.isContextLost() || !renderer.ready(FEED_TIER)) return false;
        sky.x = view.x;
        sky.z = view.z;
        sky.ground = view.ground;
        placeSky(cam, sky, world.hf, FACE_WIDE / FACE_HIGH);
        scene.focusX = view.x;
        scene.focusZ = view.z;
        scene.hour = hour();
        scene.now = performance.now();
        lookFrame(scene.optic, (SKY_LOOKS[view.look] ?? SKY_LOOKS[0]!).optic, daylight(scene.hour));
        const frame = scene.build(cam, null);
        renderer.draw(frame);
        return scene.assets.residency.flying === 0 && scene.assets.residency.waiting === 0 && !scene.city?.stats.unseen && !scene.blocks?.stats.missing;
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
