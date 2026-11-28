// serve: stands at the place and serves the head of its queue every few seconds (the spot's), for the step's time.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import type { Verb } from "./api.ts";

export const serve: Verb<StepOf<"serve">> = {
  spec: VERB_SPECS.serve,
  run(b, st, api) {
    const tick = api.tick, s = b.story!;
    const q = api.queueAt(s), spot = api.cast.spots.all[s.spot];
    if (!b.begun) {
      api.hold(b, api.rng.range(st.s[0], st.s[1]));
      b.tx = tick;
      b.begun = true;
    }
    const every = (spot?.queue?.serve ?? 8) * api.world.rate;
    if (tick - b.tx >= every && q.length) {
      b.tx = tick;
      const head = q.serve();
      for (const o of api.byPid.values()) if (o.c.id === head) o.served = true;
    }
    if (tick >= b.until) api.advance(b);
  },
};
