// sail: takes its boat over the water to as near a target as it comes, ashore at the end where land is beside it, unless
// it stays at the helm. Bound for another role's vessel, it comes alongside, a boat's length off, and follows it if it
// moves off.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import { targetWords, type Verb } from "./api.ts";

/** Metres off another vessel a boat sailing to it stops, and that vessel moves before it is made for again. */
const ALONGSIDE_M = 9, MOVED_M = 12;

interface Alongside {
  /** Where the other was, and the point beside it made for. */
  ox: number;
  oz: number;
  x: number;
  z: number;
}

export const sail: Verb<StepOf<"sail">> = {
  spec: VERB_SPECS.sail,
  moves: true,
  most: 240,
  words: (st) => `sail ${targetWords(st.to)}`,
  run(b, st, api) {
    let t = api.target(b, st.to);
    const car = b.car >= 0 ? api.bodies.car(b.car) : null;
    if (car && typeof st.to === "object" && "role" in st.to) {
      let w = b.begun ? (b.work as Alongside | null) : null;
      if (!w || Math.hypot(t.x - w.ox, t.z - w.oz) > MOVED_M) {
        const d = Math.hypot(t.x - car.x, t.z - car.z) || 1, k = Math.min(1, ALONGSIDE_M / d);
        b.work = w = { ox: t.x, oz: t.z, x: t.x + (car.x - t.x) * k, z: t.z + (car.z - t.z) * k } satisfies Alongside;
        b.begun = true;
      }
      t = { x: w.x, z: w.z };
    }
    api.driveTo(b, t, st.stay ? "stay" : "alight", st.fast);
  },
};
