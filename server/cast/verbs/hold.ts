// hold: takes an item it carries into its hand.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import type { Verb } from "./api.ts";

export const hold: Verb<StepOf<"hold">> = {
  spec: VERB_SPECS.hold,
  run(b, st, api) {
    if (!b.begun) {
      api.bodies.hold(b.pid, st.item);
      b.until = api.tick + Math.round(0.8 * api.world.rate);
      b.begun = true;
    }
    if (api.tick >= b.until) api.advance(b);
  },
};
