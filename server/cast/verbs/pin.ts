// pin: a pin on the story's player's map, for its team, where the body stands.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import type { Verb } from "./api.ts";

export const pin: Verb<StepOf<"pin">> = {
  spec: VERB_SPECS.pin,
  run: (b, st, api) => api.outcome(b, st),
};
