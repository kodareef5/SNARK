// menace: the story's player's menace up or down, as the city sees it (server/cast/menace.ts).

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import type { Verb } from "./api.ts";

export const menace: Verb<StepOf<"menace">> = {
  spec: VERB_SPECS.menace,
  run: (b, st, api) => api.outcome(b, st),
};
