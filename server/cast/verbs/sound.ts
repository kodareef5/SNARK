// sound: an animal gives its own call where it stands, a roar or a squawk by its species, and stands a moment.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import type { Verb } from "./api.ts";

export const sound: Verb<StepOf<"sound">> = {
  spec: VERB_SPECS.sound,
  words: () => "calling out",
  run(b, _st, api) {
    if (!b.begun) {
      api.bodies.beast?.sound(b.pid);
      api.hold(b, 1.5);
    }
    if (api.tick >= b.until) api.advance(b);
  },
};
