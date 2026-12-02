// City flights drawn once for training (scenes.ts `city`, which builds a whole city world to draw on): each seed's scene
// as plain data, so a worker needs only the map's own ground and pieces. The judge plays seeds 1 to 60; draw from 1000.
// With --slice, over a slice cut for training (tools/learn/slices.ts) as the game's `flyer city` draws one.
//
//   bun tools/learn/cityroutes.ts 1000 1999 var/learn/starts/city-1000-1999.json
//   bun tools/learn/cityroutes.ts --slice tampa-106-90 1000 1299 var/learn/starts/city-tampa-106-90.json

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { mapHeightfield, placeStatics } from "../../shared/world/mapfile.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { coreRegistry } from "../../tests/fixtures/world.ts";
import { mapOf } from "../flight/lab.ts";
import { cityScene, scene, type Scene } from "../flight/scenes.ts";

/** Draw routes from a prepared map slice, including seeds with no route. */
export function sliceCity(slice: string): (seed: number) => Scene {
  if (!/^[a-z0-9-]+$/.test(slice)) throw new Error("expected a prepared slice name");
  const m: Scene["map"] = { kind: "slice", chunks: 9, slice };
  const map = mapOf({ map: m }), reg = coreRegistry(), hf = mapHeightfield(map);
  const structs = new StructureStore(map.dims, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts);
  placeStatics(map, structs, reg);
  const world = { hf, structs };
  return (seed) => cityScene(world, m, seed);
}

if (import.meta.main) {
  const a = process.argv.slice(2), slice = a[0] === "--slice" ? a[1]! : null, rest = slice ? a.slice(2) : a;
  const from = Number(rest[0]), to = Number(rest[1]), out = rest[2]!;
  if (from < 1000) throw new Error("city seeds under 1000 are the judge's or held out");
  const scenes: Scene[] = [];
  const draw = slice ? sliceCity(slice) : (seed: number) => scene("city", seed);
  for (let seed = from; seed <= to; seed++) {
    const sc = draw(seed);
    if (sc.city && sc.city.none === undefined && sc.gates.length >= 2) scenes.push(sc);
  }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(scenes));
  console.log(`${scenes.length} routes of ${to - from + 1} seeds to ${out}`);
}
