// take: items taken from the story's player, all or none; one who lacks them raises lacks:<item>.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import type { Verb } from "./api.ts";

export const take: Verb<StepOf<"take">> = {
  spec: VERB_SPECS.take,
  words: (st) => `asking for ${st.item}`,
  run: (b, st, api) => api.outcome(b, st),
};
