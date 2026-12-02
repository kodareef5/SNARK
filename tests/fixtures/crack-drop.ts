// A crack in flat ground and bodies dropped into it, for the tests of where a falling body goes limp.

import { makeHandle } from "../../shared/ids.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "./map.ts";
import { Harness } from "./net.ts";
import { corePack } from "./pack.ts";

/** A world of flat ground with a crack one sample wide along Z at x = 64, its two faces meeting 15 m down. */
export function notch(): Harness {
  const map = flatMap(2), side = Math.sqrt(map.heights.length), pack = corePack();
  for (let z = 10; z <= 54; z++) map.heights[z * side + 32] = Math.round((-15 - map.minY) / map.stepY);
  return new Harness({}, 1, 60, { dev: true, map: writeMap(map), clips: pack.clips, rigs: pack.header.rigs });
}

/**
 * Kills a creature of `species` in the air at (x, y, z), over the crack unless `x` is given: an ordinary death, or one
 * by a blow (`impact`) that throws it. Returns its body.
 */
export function kill(h: Harness, species: string, z: number, impact: boolean, x = 64.2, y = 5) {
  const a = h.world.ents, e = h.host.spawnCreature(`core:${species}`, 8, 8, 1);
  a.setPosition(e, x, y, z); a.flags[e] = a.flags[e]! & ~F_GROUNDED;
  const rec = h.host.records.byPid.get(a.pid[e]!)!;
  h.host.items.mint(rec, h.reg.index.get("core:fiber")!, 7);
  h.host.survival.hurt(rec, 1e6, 0, undefined, impact ? {
    victimPid: rec.pid, victimHandle: makeHandle(e, a.gen[e]!), vx: .2, vy: -2, vz: 0, wx: 0, wy: 1, wz: 0,
  } : undefined);
  return [...h.host.corpses.bodies.values()].at(-1)!;
}
