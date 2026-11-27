// luck: good or bad luck on the story's player for a while; a roll leans its way.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import type { Verb } from "./api.ts";

export const luck: Verb<StepOf<"luck">> = {
  spec: VERB_SPECS.luck,
  run: (b, st, api) => api.outcome(b, st),
};
