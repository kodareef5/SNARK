// set: a word or number kept on the story's player, for a later scene's `if`.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import type { Verb } from "./api.ts";

export const set: Verb<StepOf<"set">> = {
  spec: VERB_SPECS.set,
  run: (b, st, api) => api.outcome(b, st),
};
