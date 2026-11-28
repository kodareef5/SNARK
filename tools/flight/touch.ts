// What a flown craft touched in the lab, by kind and by speed: something built (a piece, a node, the ground), a craft
// (a vehicle) or a body (a creature, a person), each counted under 1.5 m/s, to 4, and over 4, with the worst. A contact
// is put down to the nearest body or craft within reach of the flyer when it begins, else to what is built.

import type { Pilot } from "../../shared/flight/pilot.ts";
import { F_ALIVE } from "../../shared/sim/entities.ts";
import type { ServerWorld } from "../../server/world.ts";

/** Speeds that part the bands, metres a second. */
const SOFT = 1.5, HARD = 4;
/** Metres beyond the two radii within which another entity is what was touched. */
const REACH = 0.4;

export interface Touched {
  built: number[];
  craft: number[];
  body: number[];
  worst: { built: number; craft: number; body: number };
}

const kept = new WeakMap<object, Touched>();

/** Counts what `pilot`'s flyer `e`, of radius `r` and height `h`, touches from now on; `skip` is one of its own (a rider's board). */
export function watchTouches(pilot: Pilot<never, never> | { contact: ((speed: number) => void) | null }, world: ServerWorld, e: number, r: number, h: number, skip = -1): void {
  const t: Touched = { built: [0, 0, 0], craft: [0, 0, 0], body: [0, 0, 0], worst: { built: 0, craft: 0, body: 0 } };
  kept.set(pilot, t);
  (pilot as { contact: ((speed: number) => void) | null }).contact = (speed) => {
    const ents = world.ents, reg = world.reg, x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!;
    let what: "built" | "craft" | "body" = "built", near = Infinity;
    for (let o = 0; o < ents.cap; o++) {
      if (o === e || o === skip || (ents.flags[o]! & F_ALIVE) === 0) continue;
      const p = reg.move[ents.kind[o]!];
      const ro = p ? p.radius : 1, ho = p ? p.height : 2;
      const d = Math.hypot(ents.x[o]! - x, ents.z[o]! - z) - r - ro;
      if (d > REACH || ents.y[o]! > y + h + REACH || y > ents.y[o]! + ho + REACH || d >= near) continue;
      near = d;
      what = reg.vehicle[ents.kind[o]!] ? "craft" : "body";
    }
    t[what][speed < SOFT ? 0 : speed <= HARD ? 1 : 2]!++;
    if (speed > t.worst[what]) t.worst[what] = Math.round(speed * 100) / 100;
  };
}

/** What the flyer watched by `pilot` touched, or nothing where it was not watched. */
export function touchesOf(pilot: object): Touched | undefined {
  return kept.get(pilot);
}
