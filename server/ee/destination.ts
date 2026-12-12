import { groundStands, groundUnder } from "../../shared/world/collide.ts";
import type { EePlace } from "../../shared/world/ee-places.ts";
import type { Client } from "../game.ts";
import { LED_REACH } from "../led.ts";
import { placeFree } from "../place.ts";
import type { ServerWorld } from "../world.ts";
import type { Assignment } from "./work.ts";

/** Finish within reach of the terminal. The player decides whether to use it. */
export function destination(world: ServerWorld, c: Client, site: EePlace, fly: boolean): Assignment | null {
  const { x, z, label } = site;
  const trip = { mode: "trip" as const, label, x, z, fly, landmark: true };
  if (site.deck !== undefined) return { ...trip, y: site.deck, reach: 2.8 };
  const { ents, reg, hf } = world, p = reg.tamedMove[ents.kind[c.ent]!]!;
  const start = Math.atan2(ents.x[c.ent]! - x, ents.z[c.ent]! - z);
  // A ship's origin can be in deep water and an orb's centre inside the building.
  const step = site.shore ? 8 : 3;
  for (let r = site.radius ? site.radius + 3 : 0; r <= (site.shore ? 384 : 96); r += step) {
    const samples = r ? 32 : 1;
    for (let k = 0; k < samples; k++) {
      const angle = start + (k % 2 ? k + 1 : -k) * Math.PI / samples;
      const px = x + r * Math.sin(angle), pz = z + r * Math.cos(angle);
      if (px < 2 || pz < 2 || px > hf.sizeX - 2 || pz > hf.sizeZ - 2) continue;
      const y = groundUnder(hf, px, pz, p.radius);
      if (!groundStands(p.slopeCos) || y < hf.waterTop(px, y, pz) + .2 || !placeFree(world, px, y + .05, pz, p.radius, p.height)) continue;
      return { ...trip, x: px, y, z: pz, reach: LED_REACH };
    }
  }
  return null;
}
