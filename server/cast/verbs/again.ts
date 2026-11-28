// again: back to step `from` a number of times, rolled once per body, then on.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import type { Verb } from "./api.ts";

export const again: Verb<StepOf<"again">> = {
  spec: VERB_SPECS.again,
  run(b, st, api) {
    const s = b.story!, part = b.part!;
    const loops = (part.loops ??= {});
    loops[part.step] ??= Math.round(api.rng.range(st.times[0], st.times[1]));
    if (loops[part.step]! <= 0) return api.advance(b);
    loops[part.step]!--;
    const sc = api.cast.scenes.get(s.scene)!;
    part.step = api.next(sc, s, part, st.from - 1);
    part.since = api.tick;
    b.begun = false;
    b.until = 0;
  },
};
