// rumour: what is said of the story's player here and about, up or down (server/cast/menace.ts).

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import type { Verb } from "./api.ts";

export const rumour: Verb<StepOf<"rumour">> = {
  spec: VERB_SPECS.rumour,
  run: (b, st, api) => api.outcome(b, st),
};
