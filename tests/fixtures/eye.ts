// An eye away from its body for tests (server/remote-eye.ts): a view from the sky held over a point, as the uplink's
// will be, or with other flags, as the drone's are.

import type { EyeSource } from "../../server/remote-eye.ts";
import { chunkAt } from "../../shared/coords.ts";
import type { Harness } from "./net.ts";

export interface TestEye extends EyeSource {
  /** Where the eye is: move it by setting these. */
  readonly at: { x: number; y: number; z: number };
}

/** An eye over (x, y, z) looking straight down, which keeps its body's chunks and leads the feeds. */
export function skyEye(h: Harness, at: { x: number; y: number; z: number }, more: Partial<EyeSource> = {}): TestEye {
  const spot = { ...at };
  return {
    name: "sky",
    at: spot,
    chunk: () => chunkAt(h.world.dims, spot.x, spot.z),
    eye: () => ({ x: spot.x, y: spot.y, z: spot.z, yaw: 0, pitch: -Math.PI / 2 }),
    input: () => false,
    keepBody: true,
    sky: true,
    feeds: true,
    ...more,
  };
}
