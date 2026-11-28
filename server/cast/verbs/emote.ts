// emote: stands and plays an emote for its seconds (3 unless given), asking again for up to 3 s if refused.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import type { Verb } from "./api.ts";

export const emote: Verb<StepOf<"emote">> = {
  spec: VERB_SPECS.emote,
  words: (st) => `emote ${st.emote}`,
  run(b, st, api) {
    const tick = api.tick;
    if (!b.begun) {
      api.stand(b);
      if (!api.bodies.emote(b.pid, st.emote) && (tick - b.part!.since) / api.world.rate < 3) return;
      b.until = tick + Math.round((st.s ? api.rng.range(st.s[0], st.s[1]) : 3) * api.world.rate);
      b.begun = true;
    }
    if (tick >= b.until) {
      api.bodies.stopEmote(b.pid);
      api.advance(b);
    }
  },
};
