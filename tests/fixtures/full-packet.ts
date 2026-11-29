// A scene whose frame is filled to its last draw before any pass draws: the first row puts a draw of one particle again
// and again until the packet refuses one, as a Vegas street full of pieces does. What a pass holds room for (Draws.hold)
// is all that is left.

import { PASS_NEAR } from "../../client/core/render/packet.ts";
import type { PassRow } from "../../client/core/render/pass.ts";
import type { Scene } from "../../client/core/render/scene.ts";

/** Fills each frame of `scene` first; call the returned function to stop. */
export function fillFirst(scene: Scene): () => void {
  const rows = (scene as unknown as { passes: PassRow[] }).passes;
  const row: PassRow = ["filler", {
    draw: (f) => {
      const p = f.packet, was = p.dropped;
      while (p.dropped === was) f.put.drawDetails(0, 1, 0, 1 << PASS_NEAR);
    },
  }];
  rows.unshift(row);
  scene.time(null, -1);
  return () => {
    rows.splice(rows.indexOf(row), 1);
    scene.time(null, -1);
  };
}
