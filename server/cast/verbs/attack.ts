// attack: a scripted fight with another role's body, the story's player or the culprit (the stage's fight).

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import type { Verb } from "./api.ts";

export const attack: Verb<StepOf<"attack">> = {
  spec: VERB_SPECS.attack,
  run(b, st, api) {
    api.fight(b, st.target);
  },
};
