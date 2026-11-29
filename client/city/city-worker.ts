// Makes far city levels off the page's thread (client/core/render/citymake.ts makeLevel): the busiest tile takes tens of
// milliseconds, which would stop a frame. Each level goes back as soon as it is made, its buffers moved, not copied. The
// far shadow's map is swept here too (client/core/render/farshadow.ts doSweep), and tiles of the city's blocks are made
// (client/core/render/blocks.ts makeBlocks); neither needs anything of the kinds. So are the near city's bands
// (citymake.ts makeBand), each a step of a chunk's mesh that took up to 12 ms on the page.

import { blocksBuffers, makeBlocks, type BlocksJob } from "../core/render/blocks.ts";
import { bandBuffers, buffersOf, makeBand, makeLevel, type BandJob, type CityJob, type CityKinds } from "../core/render/citymake.ts";
import { doSweep, sweepBuffers, type SweepJob } from "../core/render/farshadow.ts";

let kinds: CityKinds | null = null;

self.onmessage = (m: MessageEvent<{ kinds: CityKinds } | { job: CityJob } | { sweep: SweepJob } | { blocks: BlocksJob } | { band: BandJob }>) => {
  if ("band" in m.data) {
    // A band of a near city mesh needs the kinds, which come with the city before any band is asked for.
    if (!kinds) return;
    const made = makeBand(kinds, m.data.band);
    postMessage(made, { transfer: bandBuffers(made) });
  } else if ("blocks" in m.data) {
    const made = makeBlocks(m.data.blocks);
    postMessage(made, { transfer: blocksBuffers(made) });
  } else if ("sweep" in m.data) {
    const made = doSweep(m.data.sweep);
    postMessage(made, { transfer: sweepBuffers(made) });
  } else if ("kinds" in m.data) kinds = m.data.kinds;
  else if (kinds) {
    const made = makeLevel(kinds, m.data.job);
    postMessage(made, { transfer: buffersOf(made) });
  }
};
