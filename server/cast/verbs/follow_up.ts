// follow_up: a scene played for the story's player later, maybe with the same person back in it.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import type { Verb } from "./api.ts";

export const follow_up: Verb<StepOf<"follow_up">> = {
  spec: VERB_SPECS.follow_up,
  run: (b, st, api) => api.outcome(b, st),
};
