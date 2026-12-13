// A survivor in the whole flight suit for a test of its led trips (server/led-suit.ts), and places to send it.

import type { ClientSession } from "../../client/core/session.ts";
import { dress } from "../../server/commands/combat.ts";
import { writeMap, type MapStatic } from "../../shared/world/mapfile.ts";
import { camp, record, type Camp, type CampOptions, type Place } from "../kit/kit.ts";
import { flatMap } from "./map.ts";
import type { Harness } from "./net.ts";

const QUARTER = 16384;
const PIECES = ["hat", "shirt", "gloves", "pants", "boots"];

/** Walls 3 m wide, stacked `tall` high: a wall `wide` metres long through (x, z), across the way north, or along it with `yaw` a quarter. */
export function wall(x: number, z: number, wide: number, tall: number, yaw = 0): MapStatic[] {
  const out: MapStatic[] = [];
  for (let o = -wide / 2 + 1.5; o < wide / 2; o += 3) for (let k = 0; k < tall; k++) out.push({ kind: "core:wall", x: yaw ? x : x + o, y: 1.5 + 3 * k, z: yaw ? z + o : z, yaw });
  return out;
}

/** Four walls `side` metres long and `tall` pieces high round (128, z), with no way in on foot. */
export function walls(z: number, side: number, tall: number): MapStatic[] {
  return [...wall(128, z + side / 2, side, tall), ...wall(128, z - side / 2, side, tall), ...wall(128 - side / 2, z, side, tall, QUARTER), ...wall(128 + side / 2, z, side, tall, QUARTER)];
}

/** Builds four walls 6 m long round (x, z) in a running world, with no way through on foot. */
export function shutIn(h: Harness, x: number, z: number): void {
  const kind = h.reg.index.get("core:wall")!;
  const all = [...wall(x, z + 3, 6, 1), ...wall(x, z - 3, 6, 1), ...wall(x - 3, z, 6, 1, QUARTER), ...wall(x + 3, z, 6, 1, QUARTER)];
  for (const s of all) h.world.structs.add(kind, s.x, s.y, s.z, s.yaw, 0, 1000);
}

/** A hut 6 m square round (x, z), its roof at 3 m, with no wall on one side: "s" for the south, "e" for the east. */
export function hut(x: number, z: number, door: "s" | "e"): MapStatic[] {
  const out = [...wall(x, z + 3, 6, 1), ...wall(x - 3, z, 6, 1, QUARTER), ...(door === "s" ? wall(x + 3, z, 6, 1, QUARTER) : wall(x, z - 3, 6, 1))];
  for (const a of [-1.5, 1.5]) for (const b of [-1.5, 1.5]) out.push({ kind: "core:ceiling", x: x + a, y: 3.1, z: z + b, yaw: 0 });
  return out;
}

/** Flat ground 256 m on a side with `statics`, the survivor at (128, z). */
export function ground(statics: MapStatic[], z = 40): Place {
  const map = writeMap(flatMap(4, { id: "test:suit-trip", statics }));
  return { map, at: () => ({ x: 128, z }) };
}

/** The survivor at (128, 60), and (128, z) walled in `tall` pieces high, `side` metres square. */
export function walledIn(z: number, side: number, tall: number): Place {
  return ground(walls(z, side, tall), 60);
}

/** Dresses a survivor in the whole suit by the server's own hands: no console, so no wait on a slow link. */
export function suitUp(h: Harness, s: ClientSession): void {
  const rec = record(h, s);
  for (const piece of PIECES) if (!dress(h.host, rec, h.reg.index.get(`core:meridian_${piece}`)!)) throw new Error(`${s.name} could not wear the suit's ${piece}`);
  h.host.refreshBody(rec);
  h.run(200);
}

/** A camp whose survivor wears the whole flight suit, with no wild creatures about. */
export function suitedCamp(o: CampOptions = {}): Camp {
  const made = camp({ ...o, host: { wild: false, ...o.host } });
  suitUp(made.h, made.ada);
  return made;
}
