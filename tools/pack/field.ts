// The shell a field is drawn on (client/core/render/passes/fields.ts): a ball of radius 1, made here and drawn flat. The
// field program sizes it, turns it inside out for an eye within, and lights each pixel from where it is on the ball.

import { ball } from "./fire.ts";
import type { SourceMesh } from "./write.ts";

/** The id the pass finds. Each level's error is how far its flattest face stands in from the ball. */
export function fieldMeshes(): SourceMesh[] {
  // 5,120, 1,280 and 320 triangles.
  return [{ id: "core:field_shell", lods: [ball(4, 0), ball(3, 0.0032), ball(2, 0.0128)] }];
}
