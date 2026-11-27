// add: a number kept on the story's player, raised or lowered.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import type { Verb } from "./api.ts";

export const add: Verb<StepOf<"add">> = {
  spec: VERB_SPECS.add,
  run: (b, st, api) => api.outcome(b, st),
};
