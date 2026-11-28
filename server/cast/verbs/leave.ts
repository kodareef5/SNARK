// leave: off toward where no player is, gone once none can see it. It never runs out of time.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import type { Verb } from "./api.ts";

export const leave: Verb<StepOf<"leave">> = {
  spec: VERB_SPECS.leave,
  moves: true,
  over: () => false,
  run(b, st, api) {
    api.leave(b, st.pace);
  },
};
