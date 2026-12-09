// Bareback riding for the tests of its rules (planning/workstreams/bareback.md), on stand-ins until a species of the
// game's has seats of its own. Here a Raptor and a Pteranodon have seats and no saddle is made for them, and a Parasaur
// has seats and keeps its saddle. Every other creature is the core's. Ids and indices are the core's.

import { CORE_CONTENT } from "../../content/core.ts";
import type { Def } from "../../shared/content/defs.ts";
import { compileContent, type Registry } from "../../shared/content/registry.ts";
import type { Seat } from "../../shared/sim/seats.ts";

/** The Raptor's: the rider on the rig's `seat` socket, and a passenger behind on no socket. */
export const RAPTOR_SEATS: readonly Seat[] = [
  { id: "rider", driver: true, socket: "seat", anchor: [0, 1.233, 0.326], entry: [1.2, 0, 0.326] },
  { id: "passenger", anchor: [0, 1.2, -0.35], entry: [-1.2, 0, -0.35] },
];

/** The Pteranodon's: the one seat its saddle had. */
export const PTERANODON_SEATS: readonly Seat[] = [{ id: "rider", driver: true, socket: "seat", anchor: [0, 1, -0.2], entry: [1.35, 0, -0.2] }];

/** The Parasaur's own: the rider with hands and feet on its rig's sockets, and a passenger its saddle has no seat for. */
export const PARASAUR_SEATS: readonly Seat[] = [
  { id: "rider", driver: true, socket: "seat", anchor: [0, 3.038, -0.06], entry: [1.7, 0, -0.06], rider: { hands: ["grip_l", "grip_r"], feet: ["rest_l", "rest_r"] } },
  { id: "passenger", anchor: [0, 2.9, -0.9], entry: [-1.7, 0, -0.9] },
];

const SEATS: Readonly<Record<string, readonly Seat[]>> = { "core:raptor": RAPTOR_SEATS, "core:pteranodon": PTERANODON_SEATS, "core:parasaur": PARASAUR_SEATS };
/** The saddles that are plain items here, so that nothing fits their species. */
const UNMADE = new Set(["core:saddle_raptor", "core:saddle_pteranodon"]);

/** The core content with the stand-ins' seats, and their saddles no saddles. */
export function barebackContent(): Def[] {
  return CORE_CONTENT.map((d): Def => {
    if (d.type === "species" && SEATS[d.id]) return { ...d, seats: SEATS[d.id]! };
    // The Parasaur's saddle seats its rider alone, whatever the game's comes to seat.
    if (d.type === "item" && d.id === "core:saddle_parasaur" && d.saddle) return { ...d, saddle: { ...d.saddle, seats: d.saddle.seats.filter((s) => s.driver) } };
    if (d.type !== "item" || !UNMADE.has(d.id)) return d;
    const { saddle: _, ...plain } = d;
    return { ...plain, class: "resource" };
  });
}

let compiled: Registry | null = null;

/** The registry of `barebackContent`, compiled once. */
export function barebackRegistry(): Registry {
  if (compiled) return compiled;
  const { registry, errors } = compileContent(barebackContent());
  if (!registry) throw new Error(`the bareback stand-ins do not compile: ${errors.join("; ")}`);
  return (compiled = registry);
}
