import { existsSync, mkdirSync, symlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { SOURCE } from "../art/source.ts";
import type { App } from "../../client/core/app.ts";
import { MODE_GHOST } from "../../shared/sim/character.ts";
import type { Harness } from "../../tests/fixtures/net.ts";

/** Build the review's art from the same installed sources as a client build. */
export function poolAssets(out: string) {
  const source = resolve(out, "sources");
  for (const folder of ["creatures/great_white_shark", "humans/human-bodies", "humans/human-clips",
    "vehicles/boat", "structures/wood", "water", "sky", "details", "world/sand"]) {
    const target = join(source, "core", folder);
    if (existsSync(target)) continue;
    mkdirSync(dirname(target), { recursive: true });
    symlinkSync(join(SOURCE, "core", folder), target, "dir");
  }
  return source;
}

/** Keep the side camera broadside and its operator below the bed, out of the rider's picture. */
export function broadside(h: Harness, app: App, mount: number) {
  const session = app.session, observer = h.ent(session);
  if (mount < 0 || observer < 0) return;
  const { ents } = h.world, x = ents.x[mount]! + 9, z = ents.z[mount]! - 1.5, y = ents.y[mount]! + 1.5;
  ents.mode[observer] = MODE_GHOST; ents.setPosition(observer, x, -12, z);
  for (const b of [session.own, session.ownPrev]) {
    b.mode = MODE_GHOST; b.x = x; b.y = y; b.z = z; b.vx = b.vy = b.vz = 0;
  }
  app.controls.yaw = Math.atan2(-9, 1.5); app.controls.pitch = -.19;
}
