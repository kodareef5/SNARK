// give: items made for the story's player.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import type { Verb } from "./api.ts";

export const give: Verb<StepOf<"give">> = {
  spec: VERB_SPECS.give,
  words: (st) => `giving ${st.item}`,
  run: (b, st, api) => api.outcome(b, st),
};
