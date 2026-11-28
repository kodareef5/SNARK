// wait: stands where it is for a time in the step's range.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import type { Verb } from "./api.ts";

export const wait: Verb<StepOf<"wait">> = {
  spec: VERB_SPECS.wait,
  run(b, st, api) {
    if (!b.begun) api.hold(b, api.rng.range(st.s[0], st.s[1]));
    if (api.tick >= b.until) api.advance(b);
  },
};
