import type { RenderWorld } from "../core/render/scene.ts";
import { FACE_HIGH, FACE_WIDE } from "../core/render/packet.ts";
import { FeedMapChanges } from "../core/video/feed-map.ts";
import type { FeedStage } from "../core/video/feed-stage.ts";
import type { FeedReply, FeedRequest } from "./feed-worker.ts";

/** The worker draws at most one view ahead. The last completed bitmap stays valid between frames. */
export async function createFeedStage(world: RenderWorld, hour: () => number): Promise<FeedStage<HTMLCanvasElement>> {
  const picture = document.createElement("canvas");
  picture.width = FACE_WIDE;
  picture.height = FACE_HIGH;
  const canvas = picture.getContext("bitmaprenderer");
  if (!canvas) throw Error("The feed requires a bitmap canvas");
  const worker = new Worker("feed-worker.js", { type: "module" });
  const changes = new FeedMapChanges(world);
  let busy = false,
    stopped = false,
    reply: FeedReply | null = null;
  const send = (request: FeedRequest) => worker.postMessage(request);
  const dispose = () => {
    if (stopped) return;
    stopped = true;
    worker.terminate();
    reply?.picture?.close();
    reply = null;
    canvas.transferFromImageBitmap(null);
  };
  worker.onerror = dispose;
  worker.onmessage = (e: MessageEvent<FeedReply>) => {
    busy = false;
    reply?.picture?.close();
    reply = e.data;
    if (reply.error) dispose();
  };
  send({ open: world.mapId ?? "" });
  return {
    picture,
    dispose,
    step(view) {
      if (stopped) return false;
      let drawn = false;
      if (reply?.picture) {
        const from = reply.view!;
        // A late frame from before a cut must never replace the new camera's picture.
        if (
          from.look === view.look &&
          Math.hypot(from.x - view.x, from.z - view.z) < view.ground / 4 &&
          Math.abs(Math.log(from.ground / view.ground)) < 0.5
        ) {
          canvas.transferFromImageBitmap(reply.picture);
          drawn = true;
        } else reply.picture.close();
        reply = null;
      }
      if (!busy) {
        busy = true;
        send({ view: { ...view }, hour: hour(), rows: changes.take(world, view) });
      }
      return drawn;
    },
  };
}
