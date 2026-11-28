// say: says a line of a kind, and gives it a moment.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import type { Verb } from "./api.ts";

export const say: Verb<StepOf<"say">> = {
  spec: VERB_SPECS.say,
  words: (st) => `saying a ${st.line} line`,
  run(b, st, api) {
    if (!b.begun) {
      api.speak(b, st.line);
      b.until = api.tick + Math.round(1.2 * api.world.rate);
      b.begun = true;
    }
    if (api.tick >= b.until) api.advance(b);
  },
};
