// drop: lets an item it carries fall at its feet in a bag, all of it unless a number is given.

import { VERB_SPECS, type StepOf } from "../../../shared/cast/verbs.ts";
import type { Verb } from "./api.ts";

export const drop: Verb<StepOf<"drop">> = {
  spec: VERB_SPECS.drop,
  words: (st) => `dropping ${st.item}`,
  run(b, st, api) {
    const bag = api.bodies.carry;
    if (!b.begun) {
      const have = bag?.count(b.pid, st.item) ?? 0, n = Math.min(st.n ?? have, have);
      if (bag && n > 0) {
        api.bodies.hold(b.pid, null);
        bag.drop(b.pid, st.item, n);
      }
      api.hold(b, 0.6);
    }
    if (api.tick >= b.until) api.advance(b);
  },
};
