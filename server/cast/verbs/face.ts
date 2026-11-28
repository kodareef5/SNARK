// face: stands and turns to a target for a moment.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import type { Verb } from "./api.ts";

export const face: Verb<StepOf<"face">> = {
  spec: VERB_SPECS.face,
  run(b, st, api) {
    if (!b.begun) {
      const t = api.target(b, st.to);
      api.stand(b);
      api.bodies.face(b.pid, t.x, t.z);
      b.until = api.tick + Math.round(0.6 * api.world.rate);
      b.begun = true;
    }
    if (api.tick >= b.until) api.advance(b);
  },
};
