// notice: a line to the story's player alone.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import type { Verb } from "./api.ts";

export const notice: Verb<StepOf<"notice">> = {
  spec: VERB_SPECS.notice,
  run: (b, st, api) => api.outcome(b, st),
};
